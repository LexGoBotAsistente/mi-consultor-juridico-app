'use strict';
// AGENTE 5 — Facturación y cobranzas.
const crypto = require('node:crypto');
const db = require('../db');
const { payments, einvoice, messaging } = require('../integrations');

function newReference() {
  return 'MCJ-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(4).toString('hex').toUpperCase();
}

/** Cotización a partir de un servicio o plan del catálogo (tarifas aprobadas por la administración). */
function quote({ clientId, serviceSlug, planId, caseId, quantity = 1 }) {
  let concept, amount, slug = null;
  if (serviceSlug) {
    const s = db.get().prepare('SELECT * FROM services WHERE slug = ? AND active = 1').get(serviceSlug);
    if (!s) { const e = new Error('Servicio no encontrado.'); e.status = 404; throw e; }
    if (s.kind === 'documento') { const e = new Error('Los documentos se contratan por niveles desde el expediente.'); e.status = 400; throw e; }
    concept = s.name; amount = s.price_cop * Math.max(1, Math.min(20, Number(quantity) || 1)); slug = s.slug;
  } else if (planId) {
    const p = db.get().prepare('SELECT * FROM plans WHERE id = ? AND active = 1').get(planId);
    if (!p) { const e = new Error('Plan no encontrado.'); e.status = 404; throw e; }
    concept = `${p.name} (${p.period})`; amount = p.price_cop;
  } else { const e = new Error('Indique un servicio o plan.'); e.status = 400; throw e; }
  const ref = newReference();
  const id = Number(db.get().prepare(`INSERT INTO orders (client_id, case_id, reference, concept, service_slug, amount_cop, status)
    VALUES (?,?,?,?,?,?, 'pendiente_pago')`).run(clientId, caseId ?? null, ref, concept, slug, amount).lastInsertRowid);
  return db.get().prepare('SELECT * FROM orders WHERE id = ?').get(id);
}

function customCharge({ clientId, concept, amount, caseId }) {
  const a = Math.round(Number(amount));
  if (!concept || !(a > 0)) { const e = new Error('Concepto y valor son obligatorios.'); e.status = 400; throw e; }
  const id = Number(db.get().prepare(`INSERT INTO orders (client_id, case_id, reference, concept, amount_cop, status) VALUES (?,?,?,?,?, 'pendiente_pago')`)
    .run(clientId, caseId ?? null, newReference(), String(concept).slice(0, 200), a).lastInsertRowid);
  return db.get().prepare('SELECT * FROM orders WHERE id = ?').get(id);
}

function paymentLink(order) {
  return payments.checkoutUrl(order);
}

/**
 * Procesa la notificación del proveedor. SOLO aquí una orden pasa a "pagada".
 * Idempotente por (proveedor, event_id). Verifica firma y monto.
 */
function handleWebhook(rawBody, signature) {
  const ok = payments.verify(rawBody, signature);
  let evt;
  try { evt = JSON.parse(rawBody); } catch { return { status: 400, body: { error: 'JSON inválido' } }; }
  // El webhook genérico solo atiende el modo simulado; con Wompi activo se usa /api/webhooks/wompi.
  return applyPaymentEvent({ provider: 'simulado', eventId: String(evt.event_id || evt.id || ''), reference: evt.reference, amountCop: Number(evt.amount_cop), status: evt.status, txId: evt.transaction_id, raw: rawBody, ok: ok && payments.provider() === 'simulado' });
}

// Eventos de Wompi (transaction.updated). Monto en centavos; solo COP.
function handleWompi(rawBody, headerChecksum) {
  let evt;
  try { evt = JSON.parse(rawBody); } catch { return { status: 400, body: { error: 'JSON inválido' } }; }
  const t = (evt.data && evt.data.transaction) || {};
  const ok = payments.provider() === 'wompi' && payments.verifyWompi(evt, headerChecksum) && t.currency === 'COP';
  if (ok && evt.event !== 'transaction.updated') return { status: 200, body: { ok: true, ignorado: true } };
  const cents = Number(t.amount_in_cents);
  return applyPaymentEvent({ provider: 'wompi', eventId: `${t.id}:${t.status}`, reference: t.reference, amountCop: cents % 100 === 0 ? cents / 100 : NaN, status: t.status, txId: t.id, raw: rawBody, ok });
}

function applyPaymentEvent({ provider, eventId, reference, amountCop, status, txId, raw, ok }) {
  const order = db.get().prepare('SELECT * FROM orders WHERE reference = ?').get(String(reference || ''));
  try {
    db.get().prepare('INSERT INTO payment_events (order_id, provider, event_id, status, raw_json, signature_ok) VALUES (?,?,?,?,?,?)')
      // Un evento con firma inválida nunca ocupa el identificador del evento real (evita que alguien
      // "envenene" un id para que el pago legítimo se tome luego como duplicado).
      .run(order ? order.id : null, provider, ok && eventId ? eventId : 'invalido:' + crypto.randomUUID(), String(status || ''), raw.slice(0, 5000), ok ? 1 : 0);
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return { status: 200, body: { ok: true, duplicate: true } };
    throw e;
  }
  if (!ok) { db.audit(null, 'webhook_firma_invalida', 'orders', reference, null, provider); return { status: 401, body: { error: 'Firma inválida' } }; }
  if (!order) return { status: 404, body: { error: 'Orden no encontrada' } };
  if (amountCop !== order.amount_cop) {
    db.audit(null, 'webhook_monto_no_coincide', 'orders', order.id, null, `${amountCop} != ${order.amount_cop}`);
    return { status: 422, body: { error: 'Monto no coincide' } };
  }
  if (order.status === 'anulada') {
    db.audit(null, 'webhook_orden_anulada', 'orders', order.id, null, String(status));
    return { status: 409, body: { error: 'La orden fue anulada; el pago debe revertirse en la pasarela.' } };
  }
  if (status === 'APPROVED' && order.status !== 'pagada') {
    const client = db.get().prepare('SELECT id, email, phone, full_name FROM users WHERE id = ?').get(order.client_id);
    const inv = einvoice.issue(order, client);
    db.get().prepare(`UPDATE orders SET status = 'pagada', provider = ?, provider_tx_id = ?, paid_at = datetime('now'), invoice_number = ?, invoice_status = ? WHERE id = ?`)
      .run(provider, String(txId || eventId), inv.number, inv.status, order.id);
    db.notify(order.client_id, 'Pago recibido', `Recibimos su pago de $${order.amount_cop.toLocaleString('es-CO')} por "${order.concept}". Referencia ${order.reference}.`);
    messaging.email(client.email, 'Comprobante de pago', `Pago aprobado. Referencia ${order.reference}. Factura ${inv.number}.`);
    if (order.contract_id) require('./entrega').onContractPaid(order.contract_id);
  } else if (['DECLINED', 'ERROR', 'VOIDED'].includes(status) && order.status !== 'pagada') {
    db.get().prepare("UPDATE orders SET status = 'rechazada' WHERE id = ?").run(order.id);
    db.notify(order.client_id, 'Pago no aprobado', `El pago de la referencia ${order.reference} no fue aprobado. Puede intentarlo de nuevo.`);
  }
  return { status: 200, body: { ok: true } };
}

function sendPendingReminders() {
  const rows = db.get().prepare(`SELECT o.*, u.email, u.phone FROM orders o JOIN users u ON u.id = o.client_id
    WHERE o.status = 'pendiente_pago' AND o.created_at < datetime('now', '-3 days')`).all();
  for (const o of rows) {
    db.notify(o.client_id, 'Pago pendiente', `Tiene un pago pendiente por "${o.concept}" (ref. ${o.reference}).`);
    messaging.email(o.email, 'Recordatorio de pago pendiente', `Referencia ${o.reference}.`);
  }
  return rows.length;
}

function financialReport() {
  const d = db.get();
  return {
    recaudado: d.prepare("SELECT COALESCE(SUM(amount_cop),0) AS v FROM orders WHERE status = 'pagada'").get().v,
    por_cobrar: d.prepare("SELECT COALESCE(SUM(amount_cop),0) AS v FROM orders WHERE status = 'pendiente_pago'").get().v,
    por_mes: d.prepare(`SELECT substr(paid_at,1,7) AS mes, SUM(amount_cop) AS total, COUNT(*) AS n FROM orders WHERE status = 'pagada' GROUP BY mes ORDER BY mes`).all(),
    por_servicio: d.prepare(`SELECT concept, SUM(amount_cop) AS total, COUNT(*) AS n FROM orders WHERE status = 'pagada' GROUP BY concept ORDER BY total DESC`).all(),
    devoluciones: d.prepare("SELECT COALESCE(SUM(amount_refund),0) AS v FROM refunds WHERE status = 'procesada'").get().v,
    pagos_simulados: (d.prepare("SELECT value FROM settings WHERE key = 'payment_provider'").get() || {}).value === 'simulado',
  };
}

module.exports = { quote, customCharge, paymentLink, handleWebhook, handleWompi, sendPendingReminders, financialReport };
