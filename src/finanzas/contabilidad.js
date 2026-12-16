'use strict';
// AGENTE 1 — CONTABILIDAD E INGRESOS.
// Lleva al libro único los pagos confirmados y las devoluciones procesadas (una sola vez cada uno),
// distingue lo facturado de lo recibido y muestra los ingresos pendientes de cobro.
// Solo registra pagos con evidencia en la plataforma; los ingresos externos los registra una persona.
const db = require('../db');
const { fail, str, int, isDate, INGRESOS_MANUALES, history, runLog, todayIso } = require('./comun');

/** Sincroniza pagos y devoluciones. Idempotente: source_ref es único en el libro. */
function sincronizar() {
  const d = db.get();
  const ins = d.prepare(`INSERT OR IGNORE INTO fin_ledger (kind, category, nature, concept, amount_cop, movement_date, source, source_ref, service_slug, order_id, refund_id, document_ref, payment_method)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  let ingresos = 0, devoluciones = 0;
  const orders = d.prepare(`SELECT o.id, o.concept, o.amount_cop, o.service_slug, o.invoice_number, o.provider, date(COALESCE(o.paid_at, o.created_at), '-5 hours') AS fecha
    FROM orders o WHERE o.status = 'pagada' AND NOT EXISTS (SELECT 1 FROM fin_ledger l WHERE l.source_ref = 'orden:' || o.id)`).all();
  for (const o of orders) {
    const r = ins.run('ingreso', 'servicios_plataforma', 'variable', o.concept, o.amount_cop, o.fecha, 'pago_plataforma', 'orden:' + o.id, o.service_slug, o.id, null, o.invoice_number, o.provider);
    if (r.changes) { ingresos++; history(Number(r.lastInsertRowid), 'sincronizacion', null, { orden: o.id }, 'Pago confirmado en la plataforma', null); }
  }
  const refunds = d.prepare(`SELECT r.id, r.number, r.amount_refund, date(r.processed_at, '-5 hours') AS fecha FROM refunds r
    WHERE r.status = 'procesada' AND r.amount_refund > 0 AND NOT EXISTS (SELECT 1 FROM fin_ledger l WHERE l.source_ref = 'devolucion:' || r.id)`).all();
  for (const r of refunds) {
    const x = ins.run('egreso', 'devoluciones', 'variable', 'Devolución ' + r.number, r.amount_refund, r.fecha, 'devolucion', 'devolucion:' + r.id, null, null, r.id, r.number, null);
    if (x.changes) { devoluciones++; history(Number(x.lastInsertRowid), 'sincronizacion', null, { devolucion: r.id }, 'Devolución procesada y autorizada', null); }
  }
  if (ingresos || devoluciones) runLog('contabilidad_ingresos');
  return { ingresos_nuevos: ingresos, devoluciones_nuevas: devoluciones };
}

/** Ingreso recibido fuera de la plataforma (lo registra una persona, con su documento). */
function registrarIngreso(b, user) {
  const category = str(b.category, 40);
  if (!INGRESOS_MANUALES[category]) throw fail(400, 'Categoría de ingreso no válida.');
  const amount = int(b.amount_cop), date = str(b.movement_date, 10), concept = str(b.concept, 300);
  if (!concept) throw fail(400, 'Describa el concepto del ingreso.');
  if (!amount || amount <= 0) throw fail(400, 'El valor debe ser un número entero mayor que cero.');
  if (!isDate(date) || date > todayIso()) throw fail(400, 'La fecha debe ser válida y no puede ser futura: aquí se registran ingresos ya recibidos.');
  const id = Number(db.get().prepare(`INSERT INTO fin_ledger (kind, category, nature, concept, amount_cop, movement_date, source, document_ref, payment_method, created_by)
    VALUES ('ingreso', ?, 'variable', ?, ?, ?, 'manual', ?, ?, ?)`).run(category, concept, amount, date, str(b.document_ref, 80) || null, str(b.payment_method, 40) || null, user.id).lastInsertRowid);
  history(id, 'registro', null, { category, amount_cop: amount, movement_date: date }, null, user.id);
  return id;
}

/** Resumen de ingresos del periodo: recibido, facturado, sin factura y pendiente de cobro. */
function resumen({ desde, hasta }) {
  const d = db.get();
  const vig = "status = 'registrado' AND movement_date BETWEEN ? AND ?";
  const recibido = d.prepare(`SELECT COALESCE(SUM(amount_cop),0) v, COUNT(*) n FROM fin_ledger WHERE kind = 'ingreso' AND ${vig}`).get(desde, hasta);
  const plataforma = d.prepare(`SELECT COALESCE(SUM(amount_cop),0) v FROM fin_ledger WHERE kind = 'ingreso' AND source = 'pago_plataforma' AND ${vig}`).get(desde, hasta).v;
  const porServicio = d.prepare(`SELECT COALESCE(s.name, l.category) AS servicio, COUNT(*) n, SUM(l.amount_cop) total FROM fin_ledger l LEFT JOIN services s ON s.slug = l.service_slug
    WHERE l.kind = 'ingreso' AND l.status = 'registrado' AND l.movement_date BETWEEN ? AND ? GROUP BY servicio ORDER BY total DESC`).all(desde, hasta);
  const porMes = d.prepare(`SELECT substr(movement_date,1,7) mes, SUM(CASE WHEN kind='ingreso' THEN amount_cop ELSE 0 END) ingresos,
    SUM(CASE WHEN kind='egreso' AND approval_status != 'rechazado' THEN amount_cop ELSE 0 END) egresos FROM fin_ledger WHERE ${vig} GROUP BY mes ORDER BY mes`).all(desde, hasta);
  const pagadas = `FROM orders WHERE status = 'pagada' AND date(COALESCE(paid_at, created_at), '-5 hours') BETWEEN ? AND ?`;
  const facturado = d.prepare(`SELECT COALESCE(SUM(amount_cop),0) v, COUNT(*) n ${pagadas} AND invoice_number IS NOT NULL AND invoice_number != ''`).get(desde, hasta);
  const sinFactura = d.prepare(`SELECT COALESCE(SUM(amount_cop),0) v, COUNT(*) n ${pagadas} AND (invoice_number IS NULL OR invoice_number = '')`).get(desde, hasta);
  const pendiente = d.prepare("SELECT COALESCE(SUM(amount_cop),0) v, COUNT(*) n FROM orders WHERE status = 'pendiente_pago'").get();
  return {
    recibido: recibido.v, movimientos: recibido.n, recibido_plataforma: plataforma, recibido_externo: recibido.v - plataforma,
    facturado: facturado.v, pagos_facturados: facturado.n, sin_factura: sinFactura.v, pagos_sin_factura: sinFactura.n,
    pendiente_de_cobro: pendiente.v, ordenes_pendientes: pendiente.n, por_servicio: porServicio, por_mes: porMes,
    nota: 'Recibido = dinero con pago confirmado. Facturado = pagos con número de factura registrado. Pendiente de cobro = órdenes emitidas aún sin pagar (no es ingreso).',
  };
}

module.exports = { sincronizar, registrarIngreso, resumen };
