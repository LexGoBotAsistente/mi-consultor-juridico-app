'use strict';
// DIRECTOR DE INTELIGENCIA CONTABLE, FINANCIERA Y DE TALENTO PROFESIONAL.
// Revisa la situación económica, arma la lista de pendientes y presenta recomendaciones.
// No contrata, no modifica contratos, no ordena pagos ni compromete recursos: las decisiones son de la fundadora.
const db = require('../db');
const contabilidad = require('./contabilidad');
const gastos = require('./gastos');
const auditor = require('./auditor');
const aprobaciones = require('./aprobaciones');
const accionaria = require('./accionaria');
const { runLog } = require('./comun');

function resumen(periodo) {
  const d = db.get();
  contabilidad.sincronizar();
  const ing = contabilidad.resumen(periodo);
  const egr = d.prepare("SELECT COALESCE(SUM(amount_cop),0) v FROM fin_ledger WHERE kind = 'egreso' AND status = 'registrado' AND approval_status != 'rechazado' AND movement_date BETWEEN ? AND ?").get(periodo.desde, periodo.hasta).v;
  const egrPend = d.prepare("SELECT COALESCE(SUM(amount_cop),0) v FROM fin_ledger WHERE kind = 'egreso' AND status = 'registrado' AND approval_status = 'pendiente' AND movement_date BETWEEN ? AND ?").get(periodo.desde, periodo.hasta).v;
  const porCategoria = d.prepare("SELECT category, nature, SUM(amount_cop) total FROM fin_ledger WHERE kind = 'egreso' AND status = 'registrado' AND approval_status != 'rechazado' AND movement_date BETWEEN ? AND ? GROUP BY category, nature ORDER BY total DESC").all(periodo.desde, periodo.hasta);
  const aud = auditor.revisar();
  const inusuales = gastos.alertasInusuales();
  const acc = accionaria.estado();
  const emp = acc.empresa;
  const pendientes = [];
  for (const x of aud.hallazgos.filter((x) => x.severidad !== 'baja')) pendientes.push({ prioridad: x.severidad, texto: x.descripcion, accion: x.propuesta, area: 'auditoria' });
  const nAp = aprobaciones.pendientes();
  if (nAp) pendientes.push({ prioridad: 'media', texto: `${nAp} solicitud(es) esperan su aprobación.`, accion: 'Revíselas en Aprobaciones.', area: 'aprobaciones' });
  for (const g of inusuales) pendientes.push({ prioridad: 'media', texto: `Gasto inusual: "${g.concept}" es ${g.veces} veces la mediana de su categoría.`, accion: 'Confirme que sea correcto.', area: 'gastos' });
  if (!emp.nit || !emp.razon_social) pendientes.push({ prioridad: 'baja', texto: 'Faltan la razón social o el NIT de la empresa.', accion: 'Complételos en Empresa y accionistas.', area: 'empresa' });
  if (!d.prepare("SELECT 1 FROM users WHERE role = 'contador' AND active = 1").get()) pendientes.push({ prioridad: 'baja', texto: 'No hay una cuenta de contador.', accion: 'Créela en el panel, en Usuarios, roles y permisos (rol Contador).', area: 'equipo' });
  if (!gastos.preciosIA()) pendientes.push({ prioridad: 'baja', texto: 'No están registrados los precios de la IA.', accion: 'Regístrelos en Tecnología e IA para estimar ese costo.', area: 'tecnologia' });

  const al = require('./obligaciones').alertas();
  for (const o of al.proximas) pendientes.push({ prioridad: 'media', texto: `Vence el ${o.due_date}: ${o.title}.`, accion: 'Coordine con el contador.', area: 'calendario' });
  const hon = d.prepare("SELECT COUNT(*) n, COALESCE(SUM(amount_cop),0) v FROM fin_fees WHERE status = 'aprobado'").get();
  if (hon.n) pendientes.push({ prioridad: 'media', texto: `${hon.n} pago(s) a profesionales aprobados por registrar.`, accion: 'Regístrelos en Honorarios con la cuenta de cobro.', area: 'honorarios' });
  const porPagarProf = d.prepare("SELECT COALESCE(SUM(amount_cop),0) v FROM fin_fees WHERE status IN ('causado','aprobado')").get().v;
  const resultado = ing.recibido - egr;
  const recomendaciones = [];
  if (resultado < 0) recomendaciones.push('En este periodo los egresos superan los ingresos recibidos. Antes de asumir pagos fijos nuevos, revise el flujo de caja.');
  if (ing.pagos_sin_factura) recomendaciones.push(`Hay ${ing.pagos_sin_factura} pago(s) recibido(s) sin factura registrada. Pida al contador emitirlas y registrar su número.`);
  if (ing.pendiente_de_cobro) recomendaciones.push(`Hay ${ing.ordenes_pendientes} orden(es) emitida(s) sin pagar. No las cuente como ingreso hasta que se confirmen.`);
  if (aud.hallazgos.some((x) => x.tipo === 'sin_soporte')) recomendaciones.push('Complete los soportes de los gastos: sin soporte, un gasto puede no ser deducible y el auditor lo seguirá señalando.');
  if (acc.porcentaje_fundadora != null && acc.porcentaje_fundadora < 100) recomendaciones.push(`Su participación registrada es del ${acc.porcentaje_fundadora} %. Verifique que corresponda a decisiones suyas documentadas.`);
  if (porPagarProf > 0 && porPagarProf > Math.max(0, resultado)) recomendaciones.push('Lo que se debe a profesionales supera el resultado del periodo. Revise la capacidad de pago antes de aprobar compromisos nuevos.');
  if (!recomendaciones.length) recomendaciones.push('No hay alertas financieras en este periodo.');
  runLog('director_financiero');
  return {
    periodo, ingresos_recibidos: ing.recibido, egresos: egr, egresos_pendientes_aprobacion: egrPend, resultado,
    facturado: ing.facturado, sin_factura: ing.sin_factura, pendiente_de_cobro: ing.pendiente_de_cobro,
    egresos_por_categoria: porCategoria, por_pagar_profesionales: porPagarProf, por_mes: ing.por_mes, hallazgos: aud.hallazgos.length,
    pendientes, recomendaciones, porcentaje_fundadora: acc.porcentaje_fundadora,
    aviso: 'Estas son recomendaciones. El Director no contrata, no ordena pagos ni compromete recursos: las decisiones son suyas. Valide las decisiones contables y tributarias importantes con su contador.',
  };
}

module.exports = { resumen };
