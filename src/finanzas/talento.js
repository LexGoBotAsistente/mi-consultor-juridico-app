'use strict';
// AGENTE 3 — HONORARIOS PROFESIONALES y AGENTE 4 — MODALIDADES DE VINCULACIÓN.
// Reglas de protección de la rentabilidad:
// - Un honorario por servicio (A) o un incentivo (D) se causa solo sobre dinero recibido (pago
//   confirmado), salvo que el acuerdo registrado exija además la entrega del trabajo.
// - Una devolución posterior NO descuenta automáticamente un honorario ya causado: se le presenta a
//   la fundadora para que decida.
// - Ningún honorario se paga sin la aprobación de la fundadora; nadie más que ella fija valores.
// - El agente 4 compara modalidades, nunca recomienda una por ser más barata y advierte cuando la
//   realidad de la relación se parece a un contrato de trabajo.
const db = require('../db');
const { fail, str, int, isDate, readSetting, writeSetting, history, runLog, todayIso } = require('./comun');
const contabilidad = require('./contabilidad');
const laboral = require('./laboral');

const MODALIDADES = {
  A: 'Pago por servicio realizado',
  B: 'Honorarios profesionales periódicos',
  C: 'Vinculación laboral',
  D: 'Incentivos o remuneración variable (se combina con A, B o C)',
  E: 'Participación accionaria (solo si la fundadora la habilita)',
};
const REALIDAD = {
  horario_fijo: 'Cumple un horario fijado por la empresa',
  subordinacion: 'Recibe órdenes y supervisión permanente sobre cómo hacer su trabajo',
  exclusividad: 'Se le exige trabajar solo para la empresa',
  herramientas_empresa: 'Trabaja con herramientas, equipos o sede que pone la empresa',
  pago_fijo_periodico: 'Recibe un pago fijo cada periodo sin importar los servicios hechos',
  actividades_permanentes: 'Hace actividades permanentes propias del negocio, no un encargo concreto',
};
const OBLIGACIONES = {
  A: ['Cuenta de cobro o factura por cada pago.', 'Verificar sus aportes a seguridad social como independiente según indique el contador.', 'Retenciones en la fuente según indique el contador.'],
  B: ['Contrato de prestación de servicios con objeto, actividades y valor.', 'Verificar cada mes la planilla de seguridad social antes de pagar (el sistema lo exige).', 'Cuenta de cobro o factura y retenciones según el contador.', 'Sin horario impuesto ni subordinación.'],
  C: ['Contrato de trabajo escrito.', 'Nómina (y nómina electrónica) y planilla de seguridad social cada mes.', 'Prestaciones sociales, vacaciones y dotación cuando aplique.', 'Afiliaciones a salud, pensión, ARL y caja de compensación.'],
  D: ['Reglas escritas: base de cálculo, valor o porcentaje, condición de causación y fecha de pago.', 'El tratamiento contable y laboral lo define el contador.'],
  E: ['Decisión societaria documentada (acta, estatutos, libro de accionistas). Se registra solo en Empresa y accionistas.', 'Nunca como forma ordinaria de pago.'],
};
const FRASE_E = 'AUTORIZO MODALIDAD ACCIONARIA';
const modalidadE = () => readSetting('fin_modalidad_e', { habilitada: false });

const lawyer = (id) => db.get().prepare("SELECT id, full_name, email, active FROM users WHERE id = ? AND role = 'lawyer'").get(id);
const realidadRiesgo = (r) => Object.keys(REALIDAD).filter((k) => r && r[k] === true);

// ---------- Fichas ----------
function fichas() {
  const d = db.get();
  return d.prepare(`SELECT u.id AS user_id, u.full_name, u.active AS cuenta_activa, p.modality, p.since_date, p.agreement_ref, p.agreement_terms, p.accrual, p.monthly_amount, p.salary, p.transport_aid, p.arl_class, p.reality_json, p.active,
      (SELECT COALESCE(SUM(amount_cop),0) FROM fin_fees f WHERE f.user_id = u.id AND f.status IN ('causado','aprobado')) AS por_pagar,
      (SELECT COALESCE(SUM(amount_cop),0) FROM fin_fees f WHERE f.user_id = u.id AND f.status = 'pagado') AS pagado
    FROM users u LEFT JOIN fin_professionals p ON p.user_id = u.id WHERE u.role = 'lawyer' ORDER BY u.full_name`).all()
    .map((r) => { const real = JSON.parse(r.reality_json || '{}'); const ind = realidadRiesgo(real); return { ...r, reality_json: undefined, realidad: real, indicadores_laborales: ind.map((k) => REALIDAD[k]), alerta_realidad: ind.length >= 2 && r.modality && r.modality !== 'C' }; });
}

function guardarFicha(userId, b, user) {
  if (user.role !== 'admin') throw fail(403, 'Solo la fundadora define la vinculación y la remuneración de las profesionales.');
  const l = lawyer(userId);
  if (!l) throw fail(404, 'Abogada no encontrada.');
  const modality = str(b.modality, 1);
  if (!['A', 'B', 'C', 'E'].includes(modality)) throw fail(400, 'Modalidad no válida (A, B, C o E; los incentivos D se agregan aparte).');
  if (modality === 'E' && !modalidadE().habilitada) throw fail(403, 'La modalidad accionaria no está habilitada. Solo usted puede habilitarla, de forma expresa.');
  const since = str(b.since_date, 10), ref = str(b.agreement_ref, 200);
  if (!isDate(since)) throw fail(400, 'Indique desde qué fecha rige el acuerdo.');
  if (ref.length < 3) throw fail(400, 'Indique el documento del acuerdo (contrato, otrosí, acta).');
  const accrual = b.accrual === 'pago_y_entrega' ? 'pago_y_entrega' : 'pago_recibido';
  const monthly = modality === 'B' ? int(b.monthly_amount) : null;
  if (modality === 'B' && !(monthly > 0)) throw fail(400, 'Indique el valor periódico mensual acordado.');
  const salary = modality === 'C' ? int(b.salary) : null;
  if (modality === 'C' && !(salary > 0)) throw fail(400, 'Indique el salario mensual acordado.');
  const arl = modality === 'C' ? (['I', 'II', 'III', 'IV', 'V'].includes(b.arl_class) ? b.arl_class : 'I') : null;
  const reality = Object.fromEntries(Object.keys(REALIDAD).map((k) => [k, b.realidad && b.realidad[k] === true]));
  const prev = db.get().prepare('SELECT * FROM fin_professionals WHERE user_id = ?').get(userId);
  db.get().prepare(`INSERT INTO fin_professionals (user_id, modality, since_date, agreement_ref, agreement_terms, accrual, monthly_amount, salary, transport_aid, arl_class, reality_json, active, updated_by, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET modality = excluded.modality, since_date = excluded.since_date, agreement_ref = excluded.agreement_ref, agreement_terms = excluded.agreement_terms, accrual = excluded.accrual,
      monthly_amount = excluded.monthly_amount, salary = excluded.salary, transport_aid = excluded.transport_aid, arl_class = excluded.arl_class, reality_json = excluded.reality_json, active = excluded.active, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(userId, modality, since, ref, str(b.agreement_terms, 2000), accrual, monthly, salary, modality === 'C' && b.transport_aid === true ? 1 : 0, arl, JSON.stringify(reality), b.active === false ? 0 : 1, user.id);
  db.get().prepare("INSERT INTO fin_approvals (kind, title, detail, entity, entity_id, status, requested_by, decided_by, decided_at) VALUES ('vinculacion', ?, ?, 'fin_professionals', ?, 'aprobada', ?, ?, datetime('now'))")
    .run(`Vinculación de ${l.full_name}: ${MODALIDADES[modality]}`, JSON.stringify({ antes: prev ? { modalidad: prev.modality, valor: prev.monthly_amount || prev.salary } : null, ahora: { modalidad: modality, valor: monthly || salary, acuerdo: ref } }), userId, user.id, user.id);
  const ind = realidadRiesgo(reality);
  return { ok: true, alerta_realidad: ind.length >= 2 && modality !== 'C' ? `Atención: ${ind.length} indicadores de la relación se parecen a un contrato de trabajo (${ind.map((k) => REALIDAD[k].toLowerCase()).join('; ')}). En Colombia prevalece la realidad sobre el nombre del contrato. Revíselo con su abogada laboral y su contador.` : null };
}

function habilitarE(b, user) {
  if (user.role !== 'admin') throw fail(403, 'Solo la fundadora puede habilitar la modalidad accionaria.');
  if (!user.totp_enabled) throw fail(403, 'Debe tener activo el segundo factor.', { codigo: 'configurar_segundo_factor' });
  const on = b.habilitar === true;
  if (on && str(b.confirmacion, 40) !== FRASE_E) throw fail(400, `Para habilitarla escriba exactamente: ${FRASE_E}`);
  const v = { habilitada: on, por: user.full_name, fecha: todayIso() };
  writeSetting('fin_modalidad_e', v);
  return v;
}

// ---------- Reglas de honorarios (A) e incentivos (D) ----------
function reglas() {
  const d = db.get();
  return {
    servicio: d.prepare('SELECT r.*, u.full_name AS profesional, s.name AS servicio FROM fin_fee_rules r LEFT JOIN users u ON u.id = r.user_id LEFT JOIN services s ON s.slug = r.service_slug WHERE r.active = 1 ORDER BY r.id DESC').all(),
    incentivos: d.prepare('SELECT r.*, u.full_name AS profesional, s.name AS servicio FROM fin_incentive_rules r JOIN users u ON u.id = r.user_id LEFT JOIN services s ON s.slug = r.service_slug WHERE r.active = 1 ORDER BY r.id DESC').all(),
  };
}
const valorRegla = (kind, value) => {
  const v = Number(value);
  if (!['valor', 'porcentaje'].includes(kind)) throw fail(400, 'Indique si es un valor fijo o un porcentaje.');
  if (!Number.isFinite(v) || v <= 0) throw fail(400, 'El valor debe ser mayor que cero.');
  if (kind === 'porcentaje' && v > 100) throw fail(400, 'El porcentaje no puede ser mayor que 100.');
  if (kind === 'valor' && !Number.isInteger(v)) throw fail(400, 'El valor en pesos debe ser un número entero.');
  return v;
};
function crearReglaServicio(b, user) {
  if (user.role !== 'admin') throw fail(403, 'Solo la fundadora fija los honorarios.');
  const uid = b.user_id ? int(b.user_id) : null;
  if (uid && !lawyer(uid)) throw fail(400, 'Abogada no válida.');
  const slug = str(b.service_slug, 80) || null;
  if (slug && !db.get().prepare('SELECT 1 FROM services WHERE slug = ?').get(slug)) throw fail(400, 'Servicio no válido.');
  const level = b.level ? int(b.level) : null;
  if (level && ![1, 2, 3].includes(level)) throw fail(400, 'Nivel no válido.');
  const kind = str(b.kind, 20), value = valorRegla(kind, b.value);
  const id = Number(db.get().prepare('INSERT INTO fin_fee_rules (user_id, service_slug, level, kind, value, created_by) VALUES (?,?,?,?,?,?)').run(uid, slug, level, kind, value, user.id).lastInsertRowid);
  db.get().prepare("INSERT INTO fin_approvals (kind, title, detail, entity, entity_id, status, requested_by, decided_by, decided_at) VALUES ('regla_honorario', ?, ?, 'fin_fee_rules', ?, 'aprobada', ?, ?, datetime('now'))")
    .run('Regla de honorario por servicio', JSON.stringify({ profesional: uid, servicio: slug, nivel: level, kind, value }), id, user.id, user.id);
  return { id };
}
function crearIncentivo(b, user) {
  if (user.role !== 'admin') throw fail(403, 'Solo la fundadora define los incentivos.');
  const uid = int(b.user_id);
  if (!lawyer(uid)) throw fail(400, 'Abogada no válida.');
  const base = str(b.base, 30);
  if (!['ingresos_profesional', 'ingresos_servicio'].includes(base)) throw fail(400, 'Base de cálculo no válida.');
  const slug = base === 'ingresos_servicio' ? str(b.service_slug, 80) : null;
  if (base === 'ingresos_servicio' && !db.get().prepare('SELECT 1 FROM services WHERE slug = ?').get(slug)) throw fail(400, 'Indique el servicio de la base de cálculo.');
  const kind = str(b.kind, 20), value = valorRegla(kind, b.value);
  const cond = str(b.condition_text, 500);
  if (cond.length < 10) throw fail(400, 'Describa la condición para que se cause el incentivo.');
  const id = Number(db.get().prepare('INSERT INTO fin_incentive_rules (user_id, base, service_slug, kind, value, condition_text, min_base_cop, payment_terms, accounting_note, created_by) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(uid, base, slug, kind, value, cond, Math.max(0, int(b.min_base_cop) || 0), str(b.payment_terms, 300), str(b.accounting_note, 300), user.id).lastInsertRowid);
  db.get().prepare("INSERT INTO fin_approvals (kind, title, detail, entity, entity_id, status, requested_by, decided_by, decided_at) VALUES ('regla_incentivo', ?, ?, 'fin_incentive_rules', ?, 'aprobada', ?, ?, datetime('now'))")
    .run('Regla de incentivo', JSON.stringify({ profesional: uid, base, servicio: slug, kind, value, condicion: cond }), id, user.id, user.id);
  return { id };
}
function desactivarRegla(tipo, id, user) {
  if (user.role !== 'admin') throw fail(403, 'Solo la fundadora modifica las reglas de remuneración.');
  const t = tipo === 'incentivo' ? 'fin_incentive_rules' : 'fin_fee_rules';
  const r = db.get().prepare(`UPDATE ${t} SET active = 0 WHERE id = ?`).run(int(id));
  if (!r.changes) throw fail(404, 'Regla no encontrada.');
  return { ok: true };
}

// ---------- Agente 3: causación ----------
/** ¿Quién hizo el trabajo pagado en esta orden? Profesional del contrato, abogada que aprobó o abogada del expediente. */
function infoOrden(o) {
  const d = db.get();
  const c = d.prepare('SELECT * FROM contracts WHERE order_id = ? OR id = ? ORDER BY id LIMIT 1').get(o.id, o.contract_id || -1);
  let uid = c && c.professional_id;
  if (!uid && c && c.draft_id) uid = (d.prepare("SELECT lawyer_id FROM professional_reviews WHERE draft_id = ? AND action = 'aprobacion' ORDER BY id DESC LIMIT 1").get(c.draft_id) || {}).lawyer_id;
  const caseId = (c && c.case_id) || o.case_id;
  if (!uid && caseId) uid = (d.prepare('SELECT lawyer_id FROM cases WHERE id = ?').get(caseId) || {}).lawyer_id;
  const entregado = Boolean(c && (c.status === 'entregada' || (c.draft_id && (d.prepare('SELECT delivered_at FROM legal_drafts WHERE id = ?').get(c.draft_id) || {}).delivered_at)));
  return { uid: uid || null, contrato: c || null, nivel: c ? c.level : null, entregado };
}
function reglaPara(uid, slug, level) {
  const rs = db.get().prepare('SELECT * FROM fin_fee_rules WHERE active = 1 AND (user_id IS NULL OR user_id = ?) AND (service_slug IS NULL OR service_slug = ?) AND (level IS NULL OR level = ?)').all(uid, slug || '', level || -1);
  const score = (r) => (r.user_id ? 4 : 0) + (r.service_slug ? 2 : 0) + (r.level ? 1 : 0);
  return rs.sort((a, b) => score(b) - score(a) || b.id - a.id)[0] || null;
}
const montoRegla = (r, base) => (r.kind === 'valor' ? Math.round(r.value) : Math.round((base * r.value) / 100));
const finMes = (p) => { const [y, m] = p.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

function crearHonorario(d, f) {
  const r = d.prepare(`INSERT OR IGNORE INTO fin_fees (user_id, source, source_ref, period, order_id, base_cop, amount_cop, detail) VALUES (?,?,?,?,?,?,?,?)`)
    .run(f.user_id, f.source, f.source_ref, f.period, f.order_id || null, f.base_cop ?? null, f.amount_cop, f.detail);
  if (!r.changes) return false;
  const id = Number(r.lastInsertRowid);
  const name = (d.prepare('SELECT full_name FROM users WHERE id = ?').get(f.user_id) || {}).full_name;
  const ap = Number(d.prepare("INSERT INTO fin_approvals (kind, title, detail, amount_cop, entity, entity_id, requested_by_agent) VALUES ('honorario', ?, ?, ?, 'fin_fees', ?, 'agente_3_honorarios')")
    .run(`${f.source === 'nomina' ? 'Nómina' : f.source === 'incentivo' ? 'Incentivo' : 'Honorario'} de ${name} (${f.period})`, f.detail, f.amount_cop, id).lastInsertRowid);
  d.prepare('UPDATE fin_fees SET approval_id = ? WHERE id = ?').run(ap, id);
  return true;
}

/** Causa los honorarios, la nómina y los incentivos de un periodo (AAAA-MM). Idempotente. */
function causar(period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period || '')) throw fail(400, 'Indique el periodo como AAAA-MM.');
  if (period > todayIso().slice(0, 7)) throw fail(400, 'No se causan honorarios de periodos futuros.');
  contabilidad.sincronizar();
  const d = db.get();
  const hasta = finMes(period);
  const res = { periodo: period, creados: 0, sin_regla: [], esperando_entrega: 0, sin_profesional: 0, pendientes_parametro: [] };
  const perfiles = d.prepare('SELECT p.*, u.full_name FROM fin_professionals p JOIN users u ON u.id = p.user_id WHERE p.active = 1').all();
  const byId = new Map(perfiles.map((p) => [p.user_id, p]));
  d.exec('BEGIN IMMEDIATE');
  try {
    // A: por servicio pagado (incluye periodos anteriores no causados, en su propio periodo).
    const orders = d.prepare(`SELECT o.*, date(COALESCE(o.paid_at, o.created_at), '-5 hours') AS fecha FROM orders o WHERE o.status = 'pagada' AND date(COALESCE(o.paid_at, o.created_at), '-5 hours') <= ?
      AND NOT EXISTS (SELECT 1 FROM fin_fees f WHERE f.source_ref = 'A:orden:' || o.id)`).all(hasta);
    for (const o of orders) {
      const info = infoOrden(o);
      if (!info.uid) { res.sin_profesional++; continue; }
      const p = byId.get(info.uid);
      if (!p || p.modality !== 'A' || o.fecha < p.since_date) continue;
      if (p.accrual === 'pago_y_entrega' && !info.entregado) { res.esperando_entrega++; continue; }
      const r = reglaPara(info.uid, o.service_slug, info.nivel);
      if (!r) { res.sin_regla.push({ orden: o.reference, profesional: p.full_name, servicio: o.service_slug }); continue; }
      if (crearHonorario(d, { user_id: info.uid, source: 'servicio', source_ref: 'A:orden:' + o.id, period: o.fecha.slice(0, 7), order_id: o.id, base_cop: o.amount_cop, amount_cop: montoRegla(r, o.amount_cop),
        detail: `${o.concept} (${o.reference}): ${r.kind === 'valor' ? 'valor fijo' : r.value + ' % de ' + o.amount_cop}` })) res.creados++;
    }
    for (const p of perfiles) {
      if (p.since_date > hasta) continue;
      // B: honorario periódico.
      if (p.modality === 'B' && p.monthly_amount > 0 && crearHonorario(d, { user_id: p.user_id, source: 'periodico', source_ref: `B:${p.user_id}:${period}`, period, amount_cop: p.monthly_amount, detail: `Honorario periódico de ${period} (${p.agreement_ref})` })) res.creados++;
      // C: nómina (salario y auxilio). Los aportes y prestaciones se ven en el costo laboral y el calendario.
      if (p.modality === 'C' && p.salary > 0) {
        let aux = 0;
        if (p.transport_aid) { aux = laboral.setting('auxilio_transporte'); if (aux == null) { res.pendientes_parametro.push(`${p.full_name}: registre el auxilio de transporte en Configuración.`); continue; } }
        if (crearHonorario(d, { user_id: p.user_id, source: 'nomina', source_ref: `C:${p.user_id}:${period}`, period, amount_cop: p.salary + aux, detail: `Nómina de ${period}: salario${aux ? ' más auxilio de transporte' : ''} (${p.agreement_ref})` })) res.creados++;
      }
    }
    // D: incentivos sobre ingresos recibidos del periodo atribuidos a la profesional.
    const ingresos = d.prepare(`SELECT l.amount_cop, l.service_slug, o.* FROM fin_ledger l JOIN orders o ON o.id = l.order_id
      WHERE l.kind = 'ingreso' AND l.source = 'pago_plataforma' AND l.status = 'registrado' AND substr(l.movement_date, 1, 7) = ?`).all(period);
    const atrib = ingresos.map((x) => ({ ...x, uid: infoOrden(x).uid }));
    for (const r of d.prepare('SELECT r.*, u.full_name FROM fin_incentive_rules r JOIN users u ON u.id = r.user_id WHERE r.active = 1').all()) {
      const base = atrib.filter((x) => x.uid === r.user_id && (r.base !== 'ingresos_servicio' || x.service_slug === r.service_slug)).reduce((t, x) => t + x.amount_cop, 0);
      if (base <= 0 || base < r.min_base_cop) continue;
      if (crearHonorario(d, { user_id: r.user_id, source: 'incentivo', source_ref: `D:${r.id}:${period}`, period, base_cop: base, amount_cop: montoRegla(r, base), detail: `Incentivo ${period}: ${r.kind === 'valor' ? 'valor fijo' : r.value + ' %'} sobre ingresos recibidos de ${base}. Condición: ${r.condition_text}` })) res.creados++;
    }
    revisarDevoluciones(d);
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
  runLog('honorarios_profesionales');
  return res;
}

/** Devoluciones sobre servicios con honorario causado: nunca se descuentan solas; se presentan a la fundadora. */
function revisarDevoluciones(d = db.get()) {
  const fees = d.prepare(`SELECT f.id, f.amount_cop, u.full_name, r.number, r.amount_refund FROM fin_fees f JOIN users u ON u.id = f.user_id JOIN contracts c ON c.order_id = f.order_id JOIN refunds r ON r.contract_id = c.id
    WHERE f.refund_review = 0 AND f.status != 'anulado' AND r.status = 'procesada' AND r.amount_refund > 0`).all();
  for (const f of fees) {
    d.prepare('UPDATE fin_fees SET refund_review = 1 WHERE id = ?').run(f.id);
    d.prepare("INSERT INTO fin_approvals (kind, title, detail, amount_cop, entity, entity_id, requested_by_agent) VALUES ('devolucion_honorario', ?, ?, ?, 'fin_fees', ?, 'agente_3_honorarios')")
      .run(`Devolución sobre un servicio con honorario de ${f.full_name}`, `La devolución ${f.number} (${f.amount_refund}) corresponde a un servicio con honorario causado de ${f.amount_cop}. El sistema no lo descuenta automáticamente. Aprobar = mantener el honorario; rechazar = anularlo (si aún no se ha pagado).`, f.amount_cop, f.id);
  }
  return fees.length;
}

function honorarios(q = {}) {
  const where = [], args = [];
  if (q.user_id) { where.push('f.user_id = ?'); args.push(int(q.user_id)); }
  if (['causado', 'aprobado', 'pagado', 'anulado'].includes(q.estado)) { where.push('f.status = ?'); args.push(q.estado); }
  if (/^\d{4}-\d{2}$/.test(q.periodo || '')) { where.push('f.period = ?'); args.push(q.periodo); }
  return db.get().prepare(`SELECT f.*, u.full_name AS profesional, a.status AS aprobacion FROM fin_fees f JOIN users u ON u.id = f.user_id LEFT JOIN fin_approvals a ON a.id = f.approval_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY f.period DESC, f.id DESC LIMIT 1000`).all(...args);
}

/** Registra el pago ya aprobado. Crea el egreso en el libro. */
function registrarPago(id, b, user) {
  const d = db.get();
  const f = d.prepare('SELECT f.*, u.full_name FROM fin_fees f JOIN users u ON u.id = f.user_id WHERE f.id = ?').get(int(id));
  if (!f) throw fail(404, 'Honorario no encontrado.');
  if (f.status !== 'aprobado') throw fail(409, f.status === 'causado' ? 'Este pago aún no tiene la aprobación de la fundadora.' : 'Este honorario no está pendiente de pago.');
  if (d.prepare("SELECT 1 FROM fin_approvals WHERE entity = 'fin_fees' AND entity_id = ? AND kind = 'devolucion_honorario' AND status = 'pendiente'").get(f.id)) throw fail(409, 'Hay una devolución sobre este servicio pendiente de su decisión.');
  const date = str(b.movement_date, 10), doc = str(b.invoice_ref, 80), ss = str(b.social_security_ref, 120);
  if (!isDate(date) || date > todayIso()) throw fail(400, 'Indique la fecha del pago (no futura).');
  if (doc.length < 2) throw fail(400, f.source === 'nomina' ? 'Indique el comprobante de nómina.' : 'Indique la cuenta de cobro o factura.');
  if (f.source === 'periodico' && ss.length < 3) throw fail(400, 'Antes de pagar honorarios periódicos verifique y registre la planilla de seguridad social del periodo.');
  d.exec('BEGIN IMMEDIATE');
  try {
    const lid = Number(d.prepare(`INSERT INTO fin_ledger (kind, category, nature, concept, amount_cop, movement_date, source, source_ref, document_ref, payment_method, approval_status, created_by)
      VALUES ('egreso', ?, ?, ?, ?, ?, 'manual', ?, ?, ?, 'aprobado', ?)`).run(f.source === 'nomina' ? 'nomina' : 'honorarios_profesionales', ['periodico', 'nomina'].includes(f.source) ? 'fijo' : 'variable',
      `${f.source === 'nomina' ? 'Nómina' : f.source === 'incentivo' ? 'Incentivo' : 'Honorario'} ${f.full_name} — ${f.detail}`.slice(0, 300), f.amount_cop, date, 'honorario:' + f.id, doc, str(b.payment_method, 40) || null, user.id).lastInsertRowid);
    history(lid, 'registro', null, { honorario: f.id }, 'Pago de honorario aprobado por la fundadora', user.id);
    d.prepare("UPDATE fin_fees SET status = 'pagado', ledger_id = ?, invoice_ref = ?, social_security_ref = ?, paid_at = datetime('now') WHERE id = ?").run(lid, doc, ss || null, f.id);
    d.exec('COMMIT');
    return { ok: true, ledger_id: lid };
  } catch (e) { d.exec('ROLLBACK'); throw e; }
}

function anularHonorario(id, b, user) {
  if (user.role !== 'admin') throw fail(403, 'Solo la fundadora anula un honorario.');
  const f = db.get().prepare('SELECT * FROM fin_fees WHERE id = ?').get(int(id));
  if (!f) throw fail(404, 'Honorario no encontrado.');
  if (['pagado', 'anulado'].includes(f.status)) throw fail(409, 'Un honorario pagado o anulado no se anula aquí.');
  const reason = str(b.reason, 500);
  if (reason.length < 10) throw fail(400, 'Explique el motivo (mínimo 10 caracteres).');
  db.get().prepare("UPDATE fin_fees SET status = 'anulado', note = ? WHERE id = ?").run(reason, f.id);
  db.get().prepare("UPDATE fin_approvals SET status = 'rechazada', decided_by = ?, decided_at = datetime('now'), decision_note = ? WHERE entity = 'fin_fees' AND entity_id = ? AND status = 'pendiente'").run(user.id, reason, f.id);
  return { ok: true };
}

/** Vista de la propia abogada: solo sus honorarios y su modalidad. */
function misHonorarios(userId) {
  const p = db.get().prepare('SELECT modality, since_date, agreement_ref, accrual, monthly_amount, salary FROM fin_professionals WHERE user_id = ?').get(userId);
  const fees = db.get().prepare('SELECT period, source, detail, amount_cop, status, paid_at, invoice_ref FROM fin_fees WHERE user_id = ? ORDER BY period DESC, id DESC LIMIT 500').all(userId);
  const sum = (st) => fees.filter((f) => st.includes(f.status)).reduce((t, f) => t + f.amount_cop, 0);
  return { ficha: p ? { ...p, modalidad: MODALIDADES[p.modality] } : null, honorarios: fees, por_pagar: sum(['causado', 'aprobado']), pagado: sum(['pagado']),
    nota: 'Los honorarios por servicio se causan cuando el cliente paga (y, si su acuerdo lo dice, cuando se entrega el trabajo). Todo pago requiere la aprobación de la fundadora.' };
}

// ---------- Agente 4: comparación de modalidades ----------
function comparar(b) {
  const n = (v) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : null; };
  const servicios = n(b.servicios_mes), ingreso = n(b.ingreso_promedio_servicio);
  if (servicios == null || ingreso == null) throw fail(400, 'Indique cuántos servicios haría al mes y el ingreso promedio por servicio (puede tomarlos de su historial).');
  const ingresos = Math.round(servicios * ingreso);
  const out = [];
  const fila = (mod, costo, extra = {}) => out.push({ modalidad: mod, nombre: MODALIDADES[mod], costo_mensual: costo, ingresos_generados: ingresos, margen: costo == null ? null : ingresos - costo, obligaciones: OBLIGACIONES[mod], ...extra });
  if (b.honorario_servicio_kind && n(b.honorario_servicio_valor)) {
    const r = { kind: b.honorario_servicio_kind === 'porcentaje' ? 'porcentaje' : 'valor', value: n(b.honorario_servicio_valor) };
    fila('A', Math.round(servicios * montoRegla(r, ingreso)), { riesgos: ['El costo sube y baja con los servicios: protege el flujo de caja.', 'Si en la práctica hay horario y subordinación, puede configurarse una relación laboral.'] });
  } else fila('A', null, { riesgos: ['Indique el honorario por servicio para calcularla.'] });
  if (n(b.honorario_mensual)) fila('B', Math.round(n(b.honorario_mensual)), { riesgos: ['Es un pago fijo aunque haya pocos servicios.', 'Exige verificar la seguridad social cada mes.', 'Riesgo de contrato realidad si hay subordinación.'] });
  else fila('B', null, { riesgos: ['Indique el honorario mensual para calcularla.'] });
  if (n(b.salario)) {
    const c = laboral.costo({ salary: n(b.salario), transport_aid: b.recibe_auxilio === true, arl_class: b.arl_class });
    fila('C', c.total, { costo_incompleto: !c.completo, faltantes: c.faltantes, riesgos: ['Es el costo fijo más alto, pero ordena la relación cuando hay subordinación real.', ...(c.completo ? [] : ['Faltan parámetros del contador: el costo está incompleto.'])] });
  } else fila('C', null, { riesgos: ['Indique el salario para calcularla.'] });
  const ind = realidadRiesgo(b.realidad || {});
  runLog('modalidades_vinculacion');
  return {
    comparacion: out,
    alerta_realidad: ind.length >= 2 ? `Con lo que describe (${ind.map((k) => REALIDAD[k].toLowerCase()).join('; ')}), la relación se parece a un contrato de trabajo. Las modalidades A y B tendrían riesgo aunque cuesten menos.` : null,
    aviso: 'Esta comparación no recomienda una modalidad por ser más barata. En Colombia prevalece la realidad de la relación sobre el nombre del contrato. Valide la decisión con su abogada laboral y su contador. La decisión es suya.',
  };
}

module.exports = { MODALIDADES, REALIDAD, OBLIGACIONES, FRASE_E, modalidadE, habilitarE, fichas, guardarFicha, reglas, crearReglaServicio, crearIncentivo, desactivarRegla, causar, revisarDevoluciones, honorarios, registrarPago, anularHonorario, misHonorarios, comparar, infoOrden };
