'use strict';
// AGENTE 8 — AUDITOR FINANCIERO.
// Revisa el libro, los soportes y la composición accionaria. Solo informa y propone correcciones:
// no modifica ningún registro.
const db = require('../db');
const { runLog } = require('./comun');
const accionaria = require('./accionaria');

function revisar() {
  const d = db.get();
  const h = [];
  const add = (tipo, severidad, descripcion, propuesta, referencias = []) => h.push({ tipo, severidad, descripcion, propuesta, referencias });

  const sinMov = d.prepare("SELECT id, reference, amount_cop FROM orders o WHERE status = 'pagada' AND NOT EXISTS (SELECT 1 FROM fin_ledger l WHERE l.source_ref = 'orden:' || o.id)").all();
  if (sinMov.length) add('pagos_sin_registro', 'alta', `${sinMov.length} pago(s) confirmado(s) aún no están en el libro.`, 'Ejecute la sincronización de pagos.', sinMov.map((o) => o.reference));

  const noPagadas = d.prepare("SELECT l.id, o.reference, o.status FROM fin_ledger l JOIN orders o ON o.id = l.order_id WHERE l.source = 'pago_plataforma' AND l.status = 'registrado' AND o.status != 'pagada'").all();
  if (noPagadas.length) add('ingreso_de_orden_no_pagada', 'alta', `${noPagadas.length} ingreso(s) del libro corresponden a órdenes que ya no figuran como pagadas.`, 'Verifique el estado del pago con la pasarela y, si corresponde, anule el movimiento con el motivo.', noPagadas.map((r) => `Movimiento ${r.id} (${r.reference}: ${r.status})`));

  const montos = d.prepare("SELECT l.id, o.reference, l.amount_cop, o.amount_cop AS orden FROM fin_ledger l JOIN orders o ON o.id = l.order_id WHERE l.status = 'registrado' AND l.amount_cop != o.amount_cop").all();
  if (montos.length) add('monto_distinto', 'alta', `${montos.length} ingreso(s) con valor distinto al de la orden.`, 'Anule el movimiento y registre el valor correcto con su soporte.', montos.map((r) => `Movimiento ${r.id}: ${r.amount_cop} vs orden ${r.reference}: ${r.orden}`));

  const devs = d.prepare("SELECT number FROM refunds r WHERE status = 'procesada' AND amount_refund > 0 AND NOT EXISTS (SELECT 1 FROM fin_ledger l WHERE l.source_ref = 'devolucion:' || r.id)").all();
  if (devs.length) add('devoluciones_sin_registro', 'alta', `${devs.length} devolución(es) procesada(s) no están en el libro.`, 'Ejecute la sincronización.', devs.map((r) => r.number));

  const dups = d.prepare(`SELECT kind, amount_cop, movement_date, COALESCE(CAST(supplier_id AS TEXT), lower(concept)) AS clave, group_concat(id) AS ids, COUNT(*) n FROM fin_ledger
    WHERE source = 'manual' AND status = 'registrado' GROUP BY kind, amount_cop, movement_date, clave HAVING n > 1`).all();
  for (const g of dups) add('posible_duplicado', 'media', `Posible registro duplicado: ${g.n} ${g.kind}s de ${g.amount_cop} el ${g.movement_date}.`, 'Confirme si son pagos distintos; si es un duplicado, anule uno con el motivo.', g.ids.split(',').map((i) => 'Movimiento ' + i));

  const sinSoporte = d.prepare("SELECT id, concept FROM fin_ledger l WHERE source = 'manual' AND status = 'registrado' AND NOT EXISTS (SELECT 1 FROM fin_supports s WHERE s.ledger_id = l.id)").all();
  if (sinSoporte.length) add('sin_soporte', 'media', `${sinSoporte.length} movimiento(s) manual(es) sin soporte adjunto.`, 'Adjunte la factura, cuenta de cobro o comprobante de cada uno.', sinSoporte.slice(0, 30).map((r) => `Movimiento ${r.id}: ${r.concept}`));

  const viejas = d.prepare("SELECT id, title FROM fin_approvals WHERE status = 'pendiente' AND created_at <= datetime('now', '-7 days')").all();
  if (viejas.length) add('aprobaciones_atrasadas', 'media', `${viejas.length} solicitud(es) de aprobación llevan más de 7 días sin decisión.`, 'Revíselas en Aprobaciones.', viejas.map((r) => r.title));

  const rechazados = d.prepare("SELECT id, concept FROM fin_ledger WHERE approval_status = 'rechazado' AND status = 'registrado'").all();
  if (rechazados.length) add('rechazados_sin_anular', 'media', `${rechazados.length} gasto(s) rechazado(s) siguen registrados (no suman en los totales).`, 'El contador debe anularlos con el motivo o aclarar el gasto.', rechazados.map((r) => `Movimiento ${r.id}: ${r.concept}`));

  const sinFactura = d.prepare("SELECT COUNT(*) n FROM orders WHERE status = 'pagada' AND (invoice_number IS NULL OR invoice_number = '')").get().n;
  if (sinFactura) add('pagos_sin_factura', 'baja', `${sinFactura} pago(s) confirmado(s) no tienen número de factura electrónica registrado.`, 'Mientras no haya proveedor de facturación electrónica conectado, el contador debe emitirlas y registrar el número.');

  const acc = accionaria.estado();
  if (!acc.accionistas.length) add('composicion_sin_registrar', 'media', 'La composición accionaria no está registrada.', 'Registre la composición inicial (usted como titular del 100 %) con el soporte de constitución.');
  else if (!acc.consistente) add('composicion_inconsistente', 'alta', `Las acciones registradas (${acc.total_acciones}) no coinciden con las acciones suscritas (${acc.empresa.acciones_suscritas}).`, 'Revise el libro de registro de accionistas con su contador.');

  // ---- Etapa B: talento profesional, calendario y banco ----
  const porPagar = d.prepare("SELECT f.id, u.full_name, f.detail FROM fin_fees f JOIN users u ON u.id = f.user_id WHERE f.status = 'aprobado' AND f.created_at <= datetime('now', '-30 days')").all();
  if (porPagar.length) add('honorarios_aprobados_sin_pago', 'media', `${porPagar.length} honorario(s) aprobado(s) llevan más de 30 días sin registrar su pago.`, 'Confirme si ya se pagaron y registre el pago con la cuenta de cobro, o anúlelos.', porPagar.map((f) => `${f.full_name}: ${f.detail}`));
  const fichas = require('./talento').fichas();
  for (const f of fichas.filter((x) => x.alerta_realidad)) add('riesgo_contrato_realidad', 'alta', `La relación con ${f.full_name} (modalidad ${f.modality}) tiene ${f.indicadores_laborales.length} indicadores propios de un contrato de trabajo.`, 'Revise la vinculación con su abogada laboral y su contador.', f.indicadores_laborales);
  const sinFicha = d.prepare("SELECT DISTINCT u.full_name FROM cases c JOIN users u ON u.id = c.lawyer_id JOIN orders o ON o.case_id = c.id WHERE o.status = 'pagada' AND NOT EXISTS (SELECT 1 FROM fin_professionals p WHERE p.user_id = u.id)").all();
  if (sinFicha.length) add('profesional_sin_ficha', 'baja', `${sinFicha.length} abogada(s) con servicios pagados no tienen ficha de vinculación.`, 'Registre su modalidad y su acuerdo en Equipo profesional.', sinFicha.map((r) => r.full_name));
  const vencidas = d.prepare("SELECT title, due_date FROM fin_obligations WHERE status = 'pendiente' AND due_date < date('now', '-5 hours')").all();
  if (vencidas.length) add('obligaciones_vencidas', 'alta', `${vencidas.length} obligación(es) del calendario están vencidas sin marcarse como cumplidas.`, 'Confirme con el contador si se cumplieron y registre el soporte.', vencidas.map((o) => `${o.title} (${o.due_date})`));
  const banco = d.prepare("SELECT COUNT(*) n FROM fin_bank_lines WHERE match_status = 'pendiente' AND line_date <= date('now', '-15 days')").get().n;
  if (banco) add('extracto_sin_conciliar', 'media', `${banco} línea(s) del extracto bancario llevan más de 15 días sin conciliar.`, 'Concílielas en Conciliación bancaria o explique por qué no corresponden.');

  runLog('auditor_financiero');
  const orden = { alta: 0, media: 1, baja: 2 };
  h.sort((a, b) => orden[a.severidad] - orden[b.severidad]);
  return { hallazgos: h, revisado_en: new Date().toISOString(), nota: 'El auditor solo informa y propone. Ninguna corrección se aplica sin una persona autorizada.' };
}

module.exports = { revisar };
