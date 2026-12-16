'use strict';
// AGENTE 6 — Gestor de expedientes y documentación.
// AGENTE 7 — Seguimiento y posventa (notificaciones de avance y satisfacción).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const db = require('../db');
const { encryptBuffer, decryptBuffer } = require('../security');
const { messaging } = require('../integrations');
const { todayIso } = require('../calendar-co');

const STORAGE = () => process.env.STORAGE_DIR || path.join(__dirname, '..', '..', 'data', 'files');

const ALLOWED = {
  'application/pdf': [0x25, 0x50, 0x44, 0x46], // %PDF
  'image/png': [0x89, 0x50, 0x4e, 0x47],
  'image/jpeg': [0xff, 0xd8, 0xff],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': [0x50, 0x4b, 0x03, 0x04], // ZIP
  'application/msword': [0xd0, 0xcf, 0x11, 0xe0],
};

function sniffOk(mime, buf) {
  const sig = ALLOWED[mime];
  return Boolean(sig) && sig.every((b, i) => buf[i] === b);
}

function classify(name) {
  const n = name.toLowerCase();
  if (/(c[eé]dula|identidad|pasaporte|\bcc\b)/.test(n)) return 'identificacion';
  if (/(historia|cl[ií]nica|orden m[eé]dica|f[oó]rmula|incapacidad)/.test(n)) return 'medico';
  if (/(contrato|acuerdo|otros[ií]|promesa)/.test(n)) return 'contrato';
  if (/(respuesta|oficio|radicado|resoluci[oó]n|acto)/.test(n)) return 'respuesta_entidad';
  if (/(desprendible|n[oó]mina|liquidaci[oó]n|pago|factura|recibo)/.test(n)) return 'soporte_pago';
  if (/(poder)/.test(n)) return 'poder';
  if (/(tutela|petici[oó]n|demanda|fallo|sentencia|auto)/.test(n)) return 'actuacion_juridica';
  return 'otro';
}

function caseCode() {
  return 'EXP-' + new Date().getFullYear() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

function createCase({ clientId, title, area, requestId, lawyerId }) {
  const id = Number(db.get().prepare('INSERT INTO cases (client_id, request_id, code, title, area, lawyer_id) VALUES (?,?,?,?,?,?)')
    .run(clientId, requestId ?? null, caseCode(), String(title).slice(0, 200), area || 'general', lawyerId ?? null).lastInsertRowid);
  addEvent(id, 'Apertura del expediente digital.', 'apertura');
  return db.get().prepare('SELECT * FROM cases WHERE id = ?').get(id);
}

function addEvent(caseId, description, kind = 'actuacion', visible = 1, date) {
  db.get().prepare('INSERT INTO case_events (case_id, event_date, kind, description, visible_to_client) VALUES (?,?,?,?,?)')
    .run(caseId, date || todayIso(), kind, String(description).slice(0, 1000), visible ? 1 : 0);
}

function addDeadline(caseId, due, description, basis) {
  db.get().prepare('INSERT INTO deadlines (case_id, due_date, description, basis) VALUES (?,?,?,?)').run(caseId, due, description, basis || null);
}

function saveFile(caseId, userId, file) {
  if (!file || !file.buffer) { const e = new Error('Archivo requerido.'); e.status = 400; throw e; }
  if (!sniffOk(file.mimetype, file.buffer)) { const e = new Error('Tipo de archivo no permitido. Use PDF, Word o imágenes JPG/PNG.'); e.status = 415; throw e; }
  return store(caseId, userId, file.originalname, file.mimetype, file.buffer);
}

/** Guarda cifrado un archivo (subido por el usuario o generado por la plataforma). */
function store(caseId, userId, originalName, mime, buffer, category) {
  const file = { originalname: originalName, mimetype: mime, buffer, size: buffer.length };
  const stored = crypto.randomBytes(16).toString('hex') + '.bin';
  fs.mkdirSync(STORAGE(), { recursive: true });
  fs.writeFileSync(path.join(STORAGE(), stored), encryptBuffer(file.buffer), { mode: 0o600 });
  const safeName = path.basename(file.originalname).replace(/[^\w.\-áéíóúñÁÉÍÓÚÑ ]/g, '_').slice(0, 150);
  const sha = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const id = Number(db.get().prepare(`INSERT INTO case_documents (case_id, uploaded_by, original_name, stored_name, mime, size, category, sha256)
    VALUES (?,?,?,?,?,?,?,?)`).run(caseId, userId, safeName, stored, file.mimetype, file.size, category || classify(safeName), sha).lastInsertRowid);
  addEvent(caseId, `Documento recibido: ${safeName}`, 'documento');
  return db.get().prepare('SELECT id, original_name, mime, size, category, created_at FROM case_documents WHERE id = ?').get(id);
}

function readFile(docRow) {
  return decryptBuffer(fs.readFileSync(path.join(STORAGE(), docRow.stored_name)));
}

/** Alertas de vencimiento: términos que vencen en los próximos `days` días. */
function upcomingDeadlines(days = 5) {
  return db.get().prepare(`SELECT d.*, c.code, c.title, c.client_id, c.lawyer_id FROM deadlines d JOIN cases c ON c.id = d.case_id
    WHERE d.done = 0 AND d.due_date <= date('now', '+' || ? || ' days') ORDER BY d.due_date`).all(days);
}

// ---- Seguimiento / posventa ----
function updateStatus(caseId, status, note, byUser) {
  const c = db.get().prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
  if (!c) { const e = new Error('Expediente no encontrado.'); e.status = 404; throw e; }
  db.get().prepare('UPDATE cases SET status = ? WHERE id = ?').run(status, caseId);
  addEvent(caseId, `Estado actualizado a "${status}". ${note || ''}`.trim(), 'estado');
  const client = db.get().prepare('SELECT email, phone FROM users WHERE id = ?').get(c.client_id);
  db.notify(c.client_id, `Avance en su expediente ${c.code}`, `Estado: ${status}. ${note || ''}`.trim());
  messaging.email(client.email, `Avance en su expediente ${c.code}`, `Estado: ${status}. ${note || ''}`);
  messaging.whatsapp(client.phone, 'avance_expediente', { codigo: c.code, estado: status });
  if (status === 'cerrado') db.notify(c.client_id, '¿Cómo fue su experiencia?', `Califique la atención recibida en el expediente ${c.code} desde su portal.`);
  db.audit(byUser.id, 'case_status', 'cases', caseId, null, status);
}

function pendingDocsReminder(caseId, docs) {
  const c = db.get().prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
  db.notify(c.client_id, 'Documentos pendientes', `Para avanzar en ${c.code} necesitamos: ${docs}`);
  addEvent(caseId, `Se solicitaron documentos al cliente: ${docs}`, 'solicitud_documentos');
}

module.exports = { createCase, addEvent, addDeadline, saveFile, store, readFile, upcomingDeadlines, updateStatus, pendingDocsReminder, classify, sniffOk, STORAGE };
