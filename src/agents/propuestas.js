'use strict';
// AGENTE 33 — COMERCIAL: PROPUESTAS.
// El área comercial arma una propuesta para un cliente con servicios del catálogo o planes.
// Los precios salen SIEMPRE del catálogo configurado por la administración: si un servicio
// o nivel no tiene precio ("por configurar"), no se puede incluir. La propuesta queda
// congelada al enviarse; el cliente la acepta o la rechaza expresamente. Aceptar no cobra
// nada por sí solo: el área comercial abre después la contratación o el cobro.
const db = require('../db');

const fail = (status, msg) => Object.assign(new Error(msg), { status });
const number = () => `PROP-${new Date().getFullYear()}-${String(db.get().prepare('SELECT COUNT(*) n FROM proposals').get().n + 1).padStart(4, '0')}`;

/** Resuelve cada ítem contra el catálogo vigente. items: [{tipo:'servicio', id, nivel} | {tipo:'plan', id}] */
function priceItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > 15) throw fail(400, 'Agregue entre 1 y 15 servicios a la propuesta.');
  const d = db.get();
  return items.map((it) => {
    if (it.tipo === 'plan') {
      const p = d.prepare('SELECT id, name, description, price_cop, period FROM plans WHERE id = ? AND active = 1').get(Number(it.id));
      if (!p) throw fail(400, 'Uno de los planes no existe o está inactivo.');
      if (!p.price_cop) throw fail(400, `El plan "${p.name}" no tiene precio configurado.`);
      return { tipo: 'plan', id: p.id, nombre: p.name, detalle: `${p.description} (${p.period})`, precio_cop: p.price_cop };
    }
    const s = d.prepare('SELECT * FROM services WHERE id = ? AND active = 1').get(Number(it.id));
    if (!s) throw fail(400, 'Uno de los servicios no existe o está inactivo.');
    const nivel = Number(it.nivel);
    if (![1, 2, 3].includes(nivel) || !String(s.levels || '').split(',').map(Number).includes(nivel)) throw fail(400, `El servicio "${s.name}" no ofrece el nivel ${it.nivel}.`);
    const precio = s['price_level' + nivel];
    if (!precio) throw fail(400, `El nivel ${nivel} de "${s.name}" está "por configurar": la administración debe fijar el precio antes de proponerlo.`);
    return { tipo: 'servicio', id: s.id, nombre: s.name, nivel, detalle: s.scope, precio_cop: precio };
  });
}

function create({ clientId, title, items, validityDays, notes, userId }) {
  const c = db.get().prepare("SELECT id FROM users WHERE id = ? AND role = 'client' AND active = 1").get(Number(clientId));
  if (!c) throw fail(400, 'Seleccione un cliente activo.');
  const priced = priceItems(items);
  const days = Math.min(Math.max(Number(validityDays) || 15, 1), 90);
  const total = priced.reduce((a, x) => a + x.precio_cop, 0);
  const id = Number(db.get().prepare(`INSERT INTO proposals (number, client_id, created_by, title, items_json, total_cop, valid_until, notes)
    VALUES (?,?,?,?,?,?, date('now', '+' || ? || ' days'), ?)`).run(number(), c.id, userId, String(title || 'Propuesta de servicios jurídicos').slice(0, 200), JSON.stringify(priced), total, days, String(notes || '').slice(0, 2000)).lastInsertRowid);
  db.audit(userId, 'crear_propuesta', 'proposals', id, null, String(total));
  return get(id);
}

function get(id) {
  const p = db.get().prepare('SELECT p.*, u.full_name AS cliente, u.email AS cliente_email FROM proposals p JOIN users u ON u.id = p.client_id WHERE p.id = ?').get(id);
  if (!p) return null;
  const vencida = p.status === 'enviada' && p.valid_until < new Date().toISOString().slice(0, 10);
  return { ...p, items: JSON.parse(p.items_json), status: vencida ? 'vencida' : p.status };
}

function send(id, userId) {
  const p = get(id);
  if (!p || p.status !== 'borrador') throw fail(409, 'Solo se envían propuestas en borrador.');
  db.get().prepare("UPDATE proposals SET status = 'enviada', sent_at = datetime('now') WHERE id = ?").run(id);
  db.notify(p.client_id, 'Nueva propuesta de servicios', `Tiene una propuesta (${p.number}) por revisar en Mi cuenta → Propuestas. Vigente hasta ${p.valid_until}.`);
  require('../integrations').messaging.email(p.cliente_email, `Propuesta ${p.number} — Mi Consultor Jurídico`, `Puede revisarla y responderla desde su portal. Vigente hasta ${p.valid_until}.`, { kind: 'propuesta' });
  db.audit(userId, 'enviar_propuesta', 'proposals', id);
  return get(id);
}

function decide(id, clientId, accept, ip, reason) {
  const p = get(id);
  if (!p || p.client_id !== clientId || p.status === 'borrador') throw fail(404, 'Propuesta no encontrada.');
  if (p.status === 'vencida') throw fail(409, 'La propuesta venció. Pida una nueva al área comercial.');
  if (p.status !== 'enviada') throw fail(409, 'La propuesta ya fue respondida.');
  if (accept && reason !== true) throw fail(400, 'Debe aceptar expresamente la propuesta.');
  db.get().prepare("UPDATE proposals SET status = ?, decided_at = datetime('now'), decision_ip = ? WHERE id = ?").run(accept ? 'aceptada' : 'rechazada', ip || null, id);
  db.audit(clientId, accept ? 'aceptar_propuesta' : 'rechazar_propuesta', 'proposals', id, ip);
  const notifyTo = db.get().prepare("SELECT id FROM users WHERE id = ? OR (role IN ('sales','admin') AND active = 1)").all(p.created_by);
  for (const u of notifyTo) db.notify(u.id, accept ? 'Propuesta aceptada' : 'Propuesta rechazada', `${p.cliente} ${accept ? 'aceptó' : 'rechazó'} la propuesta ${p.number}.`);
  return get(id);
}

module.exports = { create, get, send, decide, priceItems };
