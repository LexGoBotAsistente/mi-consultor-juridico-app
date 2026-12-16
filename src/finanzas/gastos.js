'use strict';
// AGENTE 2 — GASTOS Y COSTOS.
// Gastos fijos y variables con soporte, proveedores, costos tecnológicos (incluido el consumo
// real de IA) y alertas de gastos inusuales. Un gasto sin soporte queda marcado como pendiente.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../db');
const { encryptBuffer, decryptBuffer } = require('../security');
const exp = require('../agents/expedientes');
const { fail, str, int, isDate, EGRESOS, INGRESOS_MANUALES, AUTOMATICAS, readSetting, writeSetting, history, runLog, todayIso } = require('./comun');

const proveedorValido = (id) => id == null || Boolean(db.get().prepare('SELECT 1 FROM fin_suppliers WHERE id = ?').get(id));

/** Registra un egreso. Si lo registra el contador, queda pendiente de aprobación de la fundadora. */
function registrarEgreso(b, user) {
  const category = str(b.category, 40), sub = str(b.subcategory, 40) || null, nature = str(b.nature, 10);
  if (!EGRESOS[category]) throw fail(400, 'Categoría de gasto no válida.');
  if (sub && !(EGRESOS[category].sub || []).includes(sub)) throw fail(400, 'Subcategoría no válida para esa categoría.');
  if (!['fijo', 'variable'].includes(nature)) throw fail(400, 'Indique si el gasto es fijo o variable.');
  const amount = int(b.amount_cop), date = str(b.movement_date, 10), concept = str(b.concept, 300);
  if (!concept) throw fail(400, 'Describa el concepto del gasto.');
  if (!amount || amount <= 0) throw fail(400, 'El valor debe ser un número entero mayor que cero.');
  if (!isDate(date) || date > todayIso()) throw fail(400, 'La fecha debe ser válida y no puede ser futura: aquí se registran gastos causados o pagados.');
  const supplier = b.supplier_id != null && b.supplier_id !== '' ? int(b.supplier_id) : null;
  if (!proveedorValido(supplier)) throw fail(400, 'Proveedor no válido.');
  const approval = user.role === 'admin' ? 'aprobado' : 'pendiente';
  return db.tx((d) => {
    const id = Number(d.prepare(`INSERT INTO fin_ledger (kind, category, subcategory, nature, concept, amount_cop, movement_date, source, supplier_id, document_ref, payment_method, approval_status, created_by)
      VALUES ('egreso', ?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?)`).run(category, sub, nature, concept, amount, date, supplier, str(b.document_ref, 80) || null, str(b.payment_method, 40) || null, approval, user.id).lastInsertRowid);
    history(id, 'registro', null, { category, subcategory: sub, amount_cop: amount, movement_date: date }, null, user.id);
    if (approval === 'pendiente') {
      d.prepare(`INSERT INTO fin_approvals (kind, title, detail, amount_cop, entity, entity_id, requested_by) VALUES ('gasto', ?, ?, ?, 'fin_ledger', ?, ?)`)
        .run('Aprobar gasto: ' + concept, `${EGRESOS[category].label}${sub ? ' / ' + sub.replace(/_/g, ' ') : ''} · ${nature} · ${date}`, amount, id, user.id);
    }
    return { id, approval_status: approval };
  });
}

/** Reclasificación (categoría, naturaleza, proveedor, documento). El valor y la fecha no cambian. */
function reclasificar(id, b, user) {
  const m = db.get().prepare('SELECT * FROM fin_ledger WHERE id = ?').get(id);
  if (!m) throw fail(404, 'Movimiento no encontrado.');
  if (m.status !== 'registrado') throw fail(409, 'El movimiento está anulado.');
  if (m.source !== 'manual') throw fail(409, 'Los movimientos sincronizados desde la plataforma no se reclasifican.');
  const reason = str(b.reason, 500);
  if (reason.length < 10) throw fail(400, 'Explique el motivo de la reclasificación (mínimo 10 caracteres).');
  const cats = m.kind === 'egreso' ? EGRESOS : INGRESOS_MANUALES;
  const next = {
    category: b.category !== undefined ? str(b.category, 40) : m.category,
    subcategory: b.subcategory !== undefined ? (str(b.subcategory, 40) || null) : m.subcategory,
    nature: b.nature !== undefined ? str(b.nature, 10) : m.nature,
    supplier_id: b.supplier_id !== undefined ? (b.supplier_id === null || b.supplier_id === '' ? null : int(b.supplier_id)) : m.supplier_id,
    document_ref: b.document_ref !== undefined ? (str(b.document_ref, 80) || null) : m.document_ref,
  };
  if (!cats[next.category]) throw fail(400, 'Categoría no válida.');
  if (next.subcategory && !((cats[next.category].sub) || []).includes(next.subcategory)) throw fail(400, 'Subcategoría no válida.');
  if (!['fijo', 'variable'].includes(next.nature)) throw fail(400, 'Naturaleza no válida.');
  if (!proveedorValido(next.supplier_id)) throw fail(400, 'Proveedor no válido.');
  const before = { category: m.category, subcategory: m.subcategory, nature: m.nature, supplier_id: m.supplier_id, document_ref: m.document_ref };
  db.get().prepare('UPDATE fin_ledger SET category = ?, subcategory = ?, nature = ?, supplier_id = ?, document_ref = ? WHERE id = ?')
    .run(next.category, next.subcategory, next.nature, next.supplier_id, next.document_ref, id);
  history(id, 'reclasificacion', before, next, reason, user.id);
  return next;
}

/** Anulación con motivo (nunca borrado). */
function anular(id, b, user) {
  const m = db.get().prepare('SELECT * FROM fin_ledger WHERE id = ?').get(id);
  if (!m) throw fail(404, 'Movimiento no encontrado.');
  if (m.status === 'anulado') throw fail(409, 'El movimiento ya está anulado.');
  if (m.source !== 'manual' && user.role !== 'admin') throw fail(403, 'Un movimiento sincronizado desde la plataforma solo lo anula la administración.');
  const reason = str(b.reason, 500);
  if (reason.length < 10) throw fail(400, 'Explique el motivo de la anulación (mínimo 10 caracteres).');
  db.tx((d) => {
    d.prepare("UPDATE fin_ledger SET status = 'anulado', annul_reason = ?, annulled_by = ?, annulled_at = datetime('now') WHERE id = ?").run(reason, user.id, id);
    d.prepare("UPDATE fin_approvals SET status = 'rechazada', decision_note = 'Movimiento anulado antes de la decisión', decided_at = datetime('now') WHERE entity = 'fin_ledger' AND entity_id = ? AND status = 'pendiente'").run(id);
    history(id, 'anulacion', { status: m.status }, { status: 'anulado' }, reason, user.id);
  });
  return { ok: true };
}

function adjuntarSoporte(ledgerId, file, user) {
  const m = db.get().prepare('SELECT id FROM fin_ledger WHERE id = ?').get(ledgerId);
  if (!m) throw fail(404, 'Movimiento no encontrado.');
  if (!file || !file.buffer) throw fail(400, 'Adjunte el archivo del soporte.');
  if (!exp.sniffOk(file.mimetype, file.buffer)) throw fail(415, 'Tipo de archivo no permitido. Use PDF, Word o imágenes JPG/PNG.');
  const stored = 'fin-' + crypto.randomBytes(16).toString('hex') + '.bin';
  fs.mkdirSync(exp.STORAGE(), { recursive: true });
  fs.writeFileSync(path.join(exp.STORAGE(), stored), encryptBuffer(file.buffer), { mode: 0o600 });
  const name = path.basename(file.originalname || 'soporte').replace(/[^\w.\-áéíóúñÁÉÍÓÚÑ ]/g, '_').slice(0, 150);
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const id = Number(db.get().prepare('INSERT INTO fin_supports (ledger_id, original_name, stored_name, mime, size, sha256, uploaded_by) VALUES (?,?,?,?,?,?,?)')
    .run(ledgerId, name, stored, file.mimetype, file.buffer.length, sha, user.id).lastInsertRowid);
  history(ledgerId, 'soporte', null, { soporte: id, archivo: name }, null, user.id);
  return { id, original_name: name };
}

function leerSoporte(id) {
  const s = db.get().prepare('SELECT * FROM fin_supports WHERE id = ?').get(id);
  if (!s) throw fail(404, 'Soporte no encontrado.');
  return { meta: s, buffer: decryptBuffer(fs.readFileSync(path.join(exp.STORAGE(), s.stored_name))) };
}

// ---- Proveedores ----
function guardarProveedor(b, user, id = null) {
  const name = str(b.name, 160);
  if (!name) throw fail(400, 'Indique el nombre del proveedor.');
  const v = [name, str(b.tax_id, 30) || null, EGRESOS[str(b.category, 40)] ? str(b.category, 40) : 'otros', str(b.contact, 200) || null, str(b.notes, 500) || null];
  if (id) {
    if (!db.get().prepare('SELECT 1 FROM fin_suppliers WHERE id = ?').get(id)) throw fail(404, 'Proveedor no encontrado.');
    db.get().prepare('UPDATE fin_suppliers SET name = ?, tax_id = ?, category = ?, contact = ?, notes = ?, active = ? WHERE id = ?').run(...v, b.active === false ? 0 : 1, id);
    return id;
  }
  return Number(db.get().prepare('INSERT INTO fin_suppliers (name, tax_id, category, contact, notes, created_by) VALUES (?,?,?,?,?,?)').run(...v, user.id).lastInsertRowid);
}
const proveedores = () => db.get().prepare(`SELECT p.*, (SELECT COALESCE(SUM(amount_cop),0) FROM fin_ledger l WHERE l.supplier_id = p.id AND l.status = 'registrado' AND l.approval_status != 'rechazado') AS total_pagado
  FROM fin_suppliers p ORDER BY p.active DESC, p.name`).all();

/**
 * Alertas de gastos inusuales. Regla fija y explicada (no es una tarifa ni un porcentaje de negocio):
 * un egreso de los últimos 90 días que supera 3 veces la mediana de su categoría en el año anterior,
 * cuando hay al menos 3 registros previos con los que comparar.
 */
function alertasInusuales() {
  const d = db.get();
  const recientes = d.prepare("SELECT id, category, concept, amount_cop, movement_date FROM fin_ledger WHERE kind = 'egreso' AND source = 'manual' AND status = 'registrado' AND movement_date >= date(?, '-90 days')").all(todayIso());
  const out = [];
  for (const g of recientes) {
    const prev = d.prepare("SELECT amount_cop FROM fin_ledger WHERE kind = 'egreso' AND source = 'manual' AND status = 'registrado' AND category = ? AND id != ? AND movement_date BETWEEN date(?, '-365 days') AND ? ORDER BY amount_cop")
      .all(g.category, g.id, g.movement_date, g.movement_date).map((r) => r.amount_cop);
    if (prev.length < 3) continue;
    const mid = Math.floor(prev.length / 2);
    const mediana = prev.length % 2 ? prev[mid] : Math.round((prev[mid - 1] + prev[mid]) / 2);
    if (g.amount_cop > 3 * mediana) out.push({ ...g, mediana_categoria: mediana, veces: Math.round((g.amount_cop / mediana) * 10) / 10 });
  }
  return out;
}

// ---- Costos tecnológicos y consumo de IA ----
// Los precios por millón de tokens y la tasa de cambio los registra la administración o el contador
// con su fuente y fecha. Sin ellos, se muestran los tokens y el costo queda "por configurar".
const PRECIO_CAMPOS = ['entrada_usd_mtok', 'salida_usd_mtok', 'cache_lectura_usd_mtok', 'cache_escritura_usd_mtok', 'trm_cop'];
const preciosIA = () => readSetting('fin_precios_ia', null);
function guardarPreciosIA(b, user) {
  const p = {};
  for (const k of PRECIO_CAMPOS) {
    const n = Number(b[k]);
    if (!Number.isFinite(n) || n < 0) throw fail(400, `Valor no válido para ${k.replace(/_/g, ' ')}.`);
    p[k] = n;
  }
  if (!p.trm_cop) throw fail(400, 'Indique la tasa de cambio (pesos por dólar) con la que se calculará el costo.');
  p.fuente = str(b.fuente, 300);
  if (!p.fuente) throw fail(400, 'Indique la fuente de los precios (por ejemplo, la página oficial de precios del proveedor o la factura).');
  p.fecha = todayIso(); p.registrado_por = user.full_name;
  writeSetting('fin_precios_ia', p);
  return p;
}

function costosTecnologicos({ desde, hasta }) {
  const d = db.get();
  const gastos = d.prepare(`SELECT COALESCE(subcategory, 'sin_subcategoria') AS subcategoria, COUNT(*) n, SUM(amount_cop) total FROM fin_ledger
    WHERE kind = 'egreso' AND category = 'tecnologia' AND status = 'registrado' AND approval_status != 'rechazado' AND movement_date BETWEEN ? AND ? GROUP BY subcategoria ORDER BY total DESC`).all(desde, hasta);
  const ia = d.prepare(`SELECT agent, COUNT(*) ejecuciones, SUM(input_tokens) entrada, SUM(output_tokens) salida, SUM(cache_read_tokens) cache_lectura, SUM(cache_write_tokens) cache_escritura
    FROM agent_runs WHERE generator LIKE 'ia:%' AND date(created_at, '-5 hours') BETWEEN ? AND ? GROUP BY agent ORDER BY salida DESC`).all(desde, hasta);
  const p = preciosIA();
  const costo = (r) => (p ? Math.round(((r.entrada * p.entrada_usd_mtok + r.salida * p.salida_usd_mtok + r.cache_lectura * p.cache_lectura_usd_mtok + r.cache_escritura * p.cache_escritura_usd_mtok) / 1e6) * p.trm_cop) : null);
  const iaRows = ia.map((r) => ({ ...r, costo_estimado_cop: costo(r) }));
  const plantilla = d.prepare("SELECT COUNT(*) n FROM agent_runs WHERE generator NOT LIKE 'ia:%' AND date(created_at, '-5 hours') BETWEEN ? AND ?").get(desde, hasta).n;
  return {
    gastos_tecnologia: gastos, total_gastos_tecnologia: gastos.reduce((s, g) => s + g.total, 0),
    consumo_ia: iaRows, costo_ia_estimado_cop: p ? iaRows.reduce((s, r) => s + r.costo_estimado_cop, 0) : null,
    ejecuciones_sin_ia: plantilla, precios: p,
    nota: p ? 'El costo de IA es una estimación con los precios registrados; el valor real es el de la factura del proveedor (regístrela como gasto de tecnología).' : 'Registre los precios por millón de tokens y la tasa de cambio para estimar el costo de la IA.',
  };
}

function categorias() {
  return { egresos: EGRESOS, ingresos_manuales: INGRESOS_MANUALES, automaticas: AUTOMATICAS };
}

function logRevision() { runLog('gastos_costos'); }

module.exports = { registrarEgreso, reclasificar, anular, adjuntarSoporte, leerSoporte, guardarProveedor, proveedores, alertasInusuales, preciosIA, guardarPreciosIA, costosTecnologicos, categorias, logRevision };
