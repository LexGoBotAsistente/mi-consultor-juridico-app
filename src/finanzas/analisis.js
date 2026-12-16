'use strict';
// ETAPA C — ANÁLISIS Y DECISIONES.
// AGENTE 5 (rentabilidad por servicio), AGENTE 6 (flujo de caja y capacidad de pago),
// SIMULADOR DE TRES ESCENARIOS y AGENTE 9 (planificador de crecimiento).
// Reglas: no se inventan tarifas, porcentajes ni costos. Las políticas (reserva, margen mínimo,
// umbral de capacidad) las fija la fundadora; los costos de pasarela e impuestos estimados los registra
// la administración o el contador con su fuente. Los escenarios se construyen con el historial real o
// con los datos que ella escriba, y cada resultado muestra sus supuestos. Todo lo proyectado se marca así.
const db = require('../db');
const { fail, str, isDate, readSetting, writeSetting, runLog, todayIso } = require('./comun');
const gastos = require('./gastos');
const talento = require('./talento');

// ---------- Políticas y datos de costo ----------
const POL_ADMIN = { reserva_pct: 'Porcentaje de reserva para impuestos y operación', margen_minimo_pct: 'Margen mínimo aceptable por servicio (%)', umbral_capacidad_pct: 'Uso de la capacidad del equipo a partir del cual evaluar una nueva profesional (%)' };
const POL_COSTOS = { comision_pago_pct: 'Comisión de la pasarela de pagos (%)', comision_pago_fijo: 'Comisión fija por transacción (pesos)', impuesto_estimado_pct: 'Impuestos estimados sobre ingresos (%)' };
const politicas = () => readSetting('fin_politicas', {});
function guardarPoliticas(b, user) {
  const p = { ...politicas() };
  const campos = user.role === 'admin' ? { ...POL_ADMIN, ...POL_COSTOS } : POL_COSTOS;
  let cambiosCosto = false;
  for (const k of Object.keys(b)) {
    if (!(k in POL_ADMIN) && !(k in POL_COSTOS)) continue;
    if (!(k in campos)) throw fail(403, 'Las políticas de reserva, margen y capacidad las fija solo la fundadora.');
    if (b[k] === '' || b[k] == null) { delete p[k]; continue; }
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < 0 || (k.endsWith('_pct') && v > 100)) throw fail(400, `Valor no válido para: ${campos[k]}.`);
    p[k] = v;
    if (k in POL_COSTOS) cambiosCosto = true;
  }
  if (cambiosCosto) {
    const f = str(b.fuente_costos, 300);
    if (f.length < 5) throw fail(400, 'Indique la fuente de la comisión o del impuesto estimado (contrato con la pasarela, concepto del contador, etc.).');
    p.fuente_costos = f;
  }
  p.actualizado = todayIso(); p.actualizado_por = user.full_name;
  writeSetting('fin_politicas', p);
  return p;
}
const saldoInicial = () => readSetting('fin_saldo_inicial', null);
function guardarSaldo(b, user) {
  const valor = Number(b.valor), fecha = str(b.fecha, 10), fuente = str(b.fuente, 300);
  if (!Number.isInteger(valor)) throw fail(400, 'Indique el saldo en pesos (número entero; puede ser negativo).');
  if (!isDate(fecha) || fecha > todayIso()) throw fail(400, 'Indique la fecha del saldo (no futura).');
  if (fuente.length < 5) throw fail(400, 'Indique la fuente del saldo (extracto bancario de esa fecha).');
  const s = { valor, fecha, fuente, registrado_por: user.full_name };
  writeSetting('fin_saldo_inicial', s);
  return s;
}

// ---------- Historial mensual ----------
const mesDe = (iso, delta) => { const [y, m] = iso.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + delta, 1)); return d.toISOString().slice(0, 7); };
const EXCL_OPER = "('honorarios_profesionales','nomina','devoluciones')";
function historial(meses = 6) {
  const d = db.get();
  const actual = todayIso().slice(0, 7);
  const out = [];
  for (let i = meses; i >= 0; i--) {
    const mes = mesDe(actual + '-01', -i);
    const ing = d.prepare("SELECT COALESCE(SUM(amount_cop),0) v, SUM(CASE WHEN source = 'pago_plataforma' THEN 1 ELSE 0 END) n FROM fin_ledger WHERE kind = 'ingreso' AND status = 'registrado' AND substr(movement_date,1,7) = ?").get(mes);
    const egr = d.prepare("SELECT COALESCE(SUM(amount_cop),0) v, COALESCE(SUM(CASE WHEN nature = 'fijo' THEN amount_cop ELSE 0 END),0) fijos FROM fin_ledger WHERE kind = 'egreso' AND status = 'registrado' AND approval_status != 'rechazado' AND substr(movement_date,1,7) = ?").get(mes);
    out.push({ mes, completo: mes !== actual, ingresos: ing.v, servicios: ing.n || 0, egresos: egr.v, egresos_fijos: egr.fijos, egresos_variables: egr.v - egr.fijos });
  }
  return out;
}
/** Base de los últimos 3 meses completos con movimiento. */
function base() {
  const h = historial(6).filter((m) => m.completo && (m.ingresos || m.egresos));
  const u = h.slice(-3);
  if (!u.length) return null;
  const avg = (k) => Math.round(u.reduce((t, m) => t + m[k], 0) / u.length);
  const serv = u.map((m) => m.servicios);
  const totS = serv.reduce((a, b) => a + b, 0), totI = u.reduce((t, m) => t + m.ingresos, 0);
  return { meses: u.map((m) => m.mes), ingresos_prom: avg('ingresos'), ingresos_min: Math.min(...u.map((m) => m.ingresos)), egresos_prom: avg('egresos'), egresos_fijos_prom: avg('egresos_fijos'),
    servicios_min: Math.min(...serv), servicios_prom: Math.round(totS / u.length), servicios_max: Math.max(...serv), ticket_prom: totS ? Math.round(totI / totS) : null };
}

// ---------- Agente 5: rentabilidad por servicio ----------
function rentabilidad({ desde, hasta }, filtroServicio = null) {
  const d = db.get();
  const pol = politicas();
  const rows = d.prepare(`SELECT l.service_slug, COALESCE(s.name, 'Sin servicio identificado') AS servicio, COUNT(*) n, SUM(l.amount_cop) ingresos, group_concat(l.order_id) AS ordenes
    FROM fin_ledger l LEFT JOIN services s ON s.slug = l.service_slug WHERE l.kind = 'ingreso' AND l.source = 'pago_plataforma' AND l.status = 'registrado' AND l.movement_date BETWEEN ? AND ? GROUP BY l.service_slug ORDER BY ingresos DESC`).all(desde, hasta);
  const totalN = rows.reduce((t, r) => t + r.n, 0), totalI = rows.reduce((t, r) => t + r.ingresos, 0);
  const oper = d.prepare(`SELECT COALESCE(SUM(amount_cop),0) v FROM fin_ledger WHERE kind = 'egreso' AND status = 'registrado' AND approval_status != 'rechazado' AND nature = 'fijo' AND category NOT IN ${EXCL_OPER} AND movement_date BETWEEN ? AND ?`).get(desde, hasta).v;
  const tec = gastos.costosTecnologicos({ desde, hasta });
  const faltantes = [];
  if (pol.comision_pago_pct == null) faltantes.push('comisión de la pasarela');
  if (pol.impuesto_estimado_pct == null) faltantes.push('impuestos estimados');
  if (tec.costo_ia_estimado_cop == null) faltantes.push('precios de la IA');
  const out = rows.map((r) => {
    const ids = (r.ordenes || '').split(',').filter(Boolean).map(Number);
    const ph = ids.map(() => '?').join(',') || 'NULL';
    const honor = ids.length ? d.prepare(`SELECT COALESCE(SUM(amount_cop),0) v FROM fin_fees WHERE source = 'servicio' AND status != 'anulado' AND order_id IN (${ph})`).get(...ids).v : 0;
    const devol = ids.length ? d.prepare(`SELECT COALESCE(SUM(r.amount_refund),0) v FROM refunds r JOIN contracts c ON c.id = r.contract_id WHERE r.status = 'procesada' AND c.order_id IN (${ph})`).get(...ids).v : 0;
    const comision = pol.comision_pago_pct == null ? null : Math.round((r.ingresos * pol.comision_pago_pct) / 100 + r.n * (pol.comision_pago_fijo || 0));
    const impuestos = pol.impuesto_estimado_pct == null ? null : Math.round((r.ingresos * pol.impuesto_estimado_pct) / 100);
    const ia = tec.costo_ia_estimado_cop == null || !totalN ? null : Math.round((tec.costo_ia_estimado_cop * r.n) / totalN);
    const operacion = totalI ? Math.round((oper * r.ingresos) / totalI) : 0;
    const costos = honor + devol + (comision || 0) + (impuestos || 0) + (ia || 0) + operacion;
    const margen = r.ingresos - costos;
    const pct = r.ingresos ? Math.round((margen / r.ingresos) * 1000) / 10 : null;
    return { service_slug: r.service_slug, servicio: r.servicio, servicios: r.n, ingresos: r.ingresos, honorarios: honor, devoluciones: devol, comision_pago: comision, impuestos_estimados: impuestos, ia_asignada: ia, operacion_asignada: operacion,
      margen, margen_pct: pct, bajo_margen_minimo: pol.margen_minimo_pct != null && pct != null && pct < pol.margen_minimo_pct };
  }).filter((r) => !filtroServicio || r.service_slug === filtroServicio);
  runLog('rentabilidad_servicio');
  return { periodo: { desde, hasta }, servicios: out, margen_minimo_pct: pol.margen_minimo_pct ?? null, faltantes,
    nota: `Margen estimado. Honorarios y devoluciones son reales; la operación fija${tec.costo_ia_estimado_cop != null ? ' y la IA' : ''} se reparten en proporción a ingresos y servicios.${faltantes.length ? ' Faltan datos: ' + faltantes.join(', ') + ' (el margen real puede ser menor).' : ''}` };
}

// ---------- Agente 6: flujo de caja y capacidad de pago ----------
function flujo(horizonte = 3) {
  const d = db.get();
  const pol = politicas();
  const s = saldoInicial();
  let caja = null;
  if (s) {
    const mov = d.prepare("SELECT COALESCE(SUM(CASE WHEN kind='ingreso' THEN amount_cop ELSE -amount_cop END),0) v FROM fin_ledger WHERE status = 'registrado' AND approval_status != 'rechazado' AND movement_date > ?").get(s.fecha).v;
    caja = s.valor + mov;
  }
  const reserva = caja != null && pol.reserva_pct != null ? Math.max(0, Math.round((caja * pol.reserva_pct) / 100)) : null;
  const porPagar = d.prepare("SELECT COALESCE(SUM(amount_cop),0) v FROM fin_fees WHERE status IN ('causado','aprobado')").get().v;
  const oblig = d.prepare("SELECT COALESCE(SUM(amount_estimate),0) v, COUNT(*) n, SUM(CASE WHEN amount_estimate IS NULL THEN 1 ELSE 0 END) sin_valor FROM fin_obligations WHERE status = 'pendiente' AND due_date <= date(?, '+30 days')").get(todayIso());
  const comprometido = porPagar + oblig.v;
  const disponible = caja == null ? null : caja - (reserva || 0) - comprometido;
  const b = base();
  const proyeccion = [];
  if (b) {
    let saldo = caja;
    for (let i = 1; i <= horizonte; i++) {
      const neto = b.ingresos_prom - b.egresos_prom;
      saldo = saldo == null ? null : saldo + neto;
      proyeccion.push({ mes: mesDe(todayIso().slice(0, 7) + '-01', i), ingresos_proyectados: b.ingresos_prom, egresos_proyectados: b.egresos_prom, neto_proyectado: neto, saldo_proyectado: saldo });
    }
  }
  const capacidad = b ? Math.max(0, b.ingresos_min - b.egresos_prom) : null;
  const alertas = [];
  if (!s) alertas.push('Registre el saldo bancario de una fecha (con el extracto) para calcular el efectivo disponible.');
  if (pol.reserva_pct == null) alertas.push('Usted aún no ha fijado el porcentaje de reserva.');
  if (disponible != null && disponible < 0) alertas.push('Alerta de liquidez: después de la reserva y de lo comprometido a 30 días, el efectivo disponible es negativo.');
  if (b && b.ingresos_prom - b.egresos_prom < 0) alertas.push('Con el promedio de los últimos meses, los egresos superan los ingresos: la caja bajaría cada mes.');
  if (capacidad === 0) alertas.push('En el escenario conservador no hay capacidad para asumir un pago fijo nuevo.');
  if (oblig.sin_valor) alertas.push(`${oblig.sin_valor} obligación(es) próximas no tienen valor estimado: no están incluidas en lo comprometido.`);
  runLog('flujo_caja');
  return { saldo_inicial: s, caja_actual: caja, reserva, reserva_pct: pol.reserva_pct ?? null, por_pagar_profesionales: porPagar, obligaciones_30_dias: oblig.v, comprometido, disponible,
    base_historica: b, proyeccion, capacidad_pago_fijo_nuevo: capacidad, alertas,
    nota: 'La caja actual es real (saldo registrado más movimientos del libro). La proyección usa el promedio de los últimos meses completos y es solo una proyección. La capacidad de pago usa el mes de menores ingresos (escenario conservador).' };
}

// ---------- Simulador de tres escenarios ----------
function costoVariableHistorico() {
  // Promedio real del honorario por servicio (A) de los últimos 90 días.
  const r = db.get().prepare("SELECT COUNT(*) n, COALESCE(SUM(amount_cop),0) v FROM fin_fees WHERE source = 'servicio' AND status != 'anulado' AND created_at >= datetime('now', '-90 days')").get();
  return r.n ? Math.round(r.v / r.n) : null;
}
function simular(b = {}) {
  const pol = politicas();
  const h = base();
  const num = (v) => (v === '' || v == null ? null : Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : NaN);
  const supuestos = [];
  const ticket = num(b.ingreso_promedio) ?? (h && h.ticket_prom);
  if (ticket == null || Number.isNaN(ticket)) throw fail(400, 'No hay historial suficiente: escriba el ingreso promedio por servicio.');
  supuestos.push(num(b.ingreso_promedio) != null ? `Ingreso promedio por servicio indicado por usted: ${ticket}.` : `Ingreso promedio por servicio de los meses ${h.meses.join(', ')}: ${ticket}.`);
  const fijos = num(b.costos_fijos) ?? (h && h.egresos_fijos_prom);
  if (fijos == null || Number.isNaN(fijos)) throw fail(400, 'Escriba los costos fijos mensuales (no hay historial).');
  supuestos.push(num(b.costos_fijos) != null ? `Costos fijos mensuales indicados por usted: ${fijos}.` : `Costos fijos mensuales promedio registrados: ${fijos}.`);
  const nuevo = num(b.nuevo_compromiso_fijo) || 0;
  if (nuevo) supuestos.push(`Compromiso fijo nuevo que usted evalúa: ${nuevo} al mes.`);
  let varServ = num(b.costo_variable_por_servicio);
  if (varServ == null) { varServ = costoVariableHistorico() || 0; supuestos.push(varServ ? `Honorario promedio por servicio de los últimos 90 días: ${varServ}.` : 'Sin honorarios por servicio registrados: costo variable por servicio = 0 (escríbalo si lo conoce).'); }
  else supuestos.push(`Costo variable por servicio indicado por usted: ${varServ}.`);
  const pctVar = (pol.comision_pago_pct || 0) + (pol.impuesto_estimado_pct || 0);
  if (pctVar) supuestos.push(`Comisión de pago e impuestos estimados registrados: ${pctVar} % del ingreso${pol.comision_pago_fijo ? ` más ${pol.comision_pago_fijo} por transacción` : ''}.`);
  else supuestos.push('Comisión de pago e impuestos estimados sin registrar: no se incluyen.');
  const esc = {
    conservador: num(b.servicios_conservador) ?? (h && h.servicios_min),
    intermedio: num(b.servicios_intermedio) ?? (h && h.servicios_prom),
    crecimiento: num(b.servicios_crecimiento) ?? (h && h.servicios_max),
  };
  for (const [k, v] of Object.entries(esc)) if (v == null || Number.isNaN(v)) throw fail(400, `Escriba el número de servicios al mes del escenario ${k} (no hay historial).`);
  if (h && (b.servicios_conservador == null || b.servicios_crecimiento == null)) supuestos.push(`Servicios al mes tomados del historial (${h.meses.join(', ')}): mínimo, promedio y máximo.`);
  const reservaPct = pol.reserva_pct;
  const resultado = Object.entries(esc).map(([nombre, n]) => {
    const ingresos = Math.round(n * ticket);
    const variables = Math.round(n * varServ + (ingresos * pctVar) / 100 + n * (pol.comision_pago_fijo || 0));
    const fijosT = fijos + nuevo;
    const res = ingresos - variables - fijosT;
    const reserva = reservaPct == null ? null : Math.max(0, Math.round((ingresos * reservaPct) / 100));
    const margenPct = ingresos ? Math.round((res / ingresos) * 1000) / 10 : null;
    return { escenario: nombre, servicios_mes: n, ingresos, costos_variables: variables, costos_fijos: fijosT, resultado: res, reserva, resultado_despues_reserva: reserva == null ? null : res - reserva, margen_pct: margenPct,
      cumple_margen_minimo: pol.margen_minimo_pct == null || margenPct == null ? null : margenPct >= pol.margen_minimo_pct };
  });
  runLog('simulador_escenarios');
  return { escenarios: resultado, supuestos, limites: ['Es una proyección, no un resultado.', 'No incluye cambios de precios, devoluciones extraordinarias ni estacionalidad.', 'Valide con su contador antes de comprometer recursos.'] };
}

// ---------- Agente 9: planificador de crecimiento ----------
function crecimiento(b = {}) {
  const d = db.get();
  const pol = politicas();
  const h = base();
  const num = (v) => (v === '' || v == null ? null : Number(v));
  const ticket = num(b.ingreso_promedio) ?? (h && h.ticket_prom);
  const fijos = num(b.costos_fijos) ?? (h && h.egresos_fijos_prom);
  const varServ = num(b.costo_variable_por_servicio) ?? costoVariableHistorico() ?? 0;
  const pctVar = (pol.comision_pago_pct || 0) + (pol.impuesto_estimado_pct || 0);
  const contribucion = ticket == null ? null : ticket - varServ - (ticket * pctVar) / 100 - (pol.comision_pago_fijo || 0);
  const pe = (f) => (contribucion > 0 && f != null ? Math.ceil(f / contribucion) : null);
  // Capacidad: servicios por abogada al mes (dato de ella o máximo histórico observado).
  const activas = d.prepare("SELECT COUNT(*) n FROM users u WHERE u.role = 'lawyer' AND u.active = 1 AND NOT EXISTS (SELECT 1 FROM fin_professionals p WHERE p.user_id = u.id AND p.active = 0)").get().n;
  let capPorAbogada = num(b.capacidad_por_abogada);
  let fuenteCap = 'indicada por usted';
  if (capPorAbogada == null) {
    const ords = d.prepare("SELECT o.*, substr(date(COALESCE(o.paid_at, o.created_at), '-5 hours'),1,7) mes FROM orders o WHERE o.status = 'pagada' AND o.paid_at >= datetime('now', '-180 days')").all();
    const cont = {};
    for (const o of ords) { const u = talento.infoOrden(o).uid; if (u) { const k = u + '|' + o.mes; cont[k] = (cont[k] || 0) + 1; } }
    const vals = Object.values(cont);
    capPorAbogada = vals.length ? Math.max(...vals) : null;
    fuenteCap = 'máximo de servicios pagados que una abogada atendió en un mes (últimos 6 meses); es un piso, no un límite real';
  }
  const capacidad = capPorAbogada && activas ? capPorAbogada * activas : null;
  const demanda = num(b.demanda_mes) ?? (h && h.servicios_prom);
  const uso = capacidad && demanda != null ? Math.round((demanda / capacidad) * 1000) / 10 : null;
  const costoNueva = num(b.costo_nueva_profesional);
  const fl = flujo();
  const out = {
    ingreso_promedio: ticket, costos_fijos_mensuales: fijos, costo_variable_por_servicio: varServ, contribucion_por_servicio: contribucion == null ? null : Math.round(contribucion),
    punto_equilibrio_servicios: pe(fijos), abogadas_activas: activas, capacidad_por_abogada: capPorAbogada, fuente_capacidad: capPorAbogada == null ? null : fuenteCap, capacidad_total: capacidad, demanda_mes: demanda, uso_capacidad_pct: uso,
    umbral_capacidad_pct: pol.umbral_capacidad_pct ?? null, capacidad_pago_fijo_nuevo: fl.capacidad_pago_fijo_nuevo,
  };
  const msgs = [];
  if (contribucion != null && contribucion <= 0) msgs.push('Cada servicio cuesta más de lo que deja: revise precios o costos antes de crecer.');
  if (costoNueva) {
    out.nueva_profesional = { costo_mensual: costoNueva, punto_equilibrio_con_ella: pe((fijos || 0) + costoNueva), servicios_adicionales_necesarios: contribucion > 0 ? Math.ceil(costoNueva / contribucion) : null,
      costos_expansion_unicos: num(b.costos_expansion) || 0, cubierta_por_capacidad_de_pago: fl.capacidad_pago_fijo_nuevo == null ? null : fl.capacidad_pago_fijo_nuevo >= costoNueva };
    if (out.nueva_profesional.cubierta_por_capacidad_de_pago === false) msgs.push('Con el escenario conservador, la caja no cubre hoy el costo mensual de otra profesional.');
  }
  if (uso != null && pol.umbral_capacidad_pct != null) {
    if (uso >= pol.umbral_capacidad_pct && (!costoNueva || out.nueva_profesional.cubierta_por_capacidad_de_pago)) msgs.push(`El equipo usa el ${uso} % de su capacidad (su umbral es ${pol.umbral_capacidad_pct} %). Es un buen momento para evaluar otra profesional${costoNueva ? ', y la capacidad de pago lo permite' : ''}.`);
    else if (uso < pol.umbral_capacidad_pct) msgs.push(`El equipo usa el ${uso} % de su capacidad, por debajo de su umbral (${pol.umbral_capacidad_pct} %). Aún no hace falta otra profesional.`);
  } else if (pol.umbral_capacidad_pct == null) msgs.push('Fije su umbral de uso de capacidad para que el planificador le indique el momento de crecer.');
  out.lectura = msgs;
  out.aviso = 'El planificador recomienda un momento; no contrata. La decisión de incorporar a alguien es solo suya.';
  runLog('planificador_crecimiento');
  return out;
}

module.exports = { POL_ADMIN, POL_COSTOS, politicas, guardarPoliticas, saldoInicial, guardarSaldo, historial, base, rentabilidad, flujo, simular, crecimiento };
