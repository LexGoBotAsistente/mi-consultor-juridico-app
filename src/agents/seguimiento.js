'use strict';
// AGENTE 32 — SEGUIMIENTO DE CASOS y AGENTE 34 — CALIDAD Y EXPERIENCIA.
// Seguimiento: avisa (una sola vez por motivo) de casos sin movimiento, vencimientos
// próximos, clientes que deben aportar algo y documentos esperando revisión.
// Calidad: invita a calificar al entregar un documento y convierte las calificaciones
// bajas en acciones de mejora para la administración. No cambia estados jurídicos.
const db = require('../db');

const num = (k, def) => { const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k); const n = r ? Number(r.value) : NaN; return Number.isFinite(n) && n > 0 ? n : def; };
const lawyersFor = (c) => (c.lawyer_id ? [c.lawyer_id] : db.get().prepare("SELECT id FROM users WHERE role = 'lawyer' AND active = 1").all().map((x) => x.id));

/** Registra el aviso solo si no se había enviado antes por el mismo motivo. */
function once(caseId, kind, ref) {
  const r = db.get().prepare('INSERT OR IGNORE INTO followup_alerts (case_id, kind, ref) VALUES (?,?,?)').run(caseId, kind, String(ref));
  return r.changes > 0;
}

function pendientes() {
  const d = db.get();
  const dias = num('seguimiento_dias_sin_movimiento', 15);
  return {
    sin_movimiento: d.prepare(`SELECT c.id, c.code, c.title, c.lawyer_id, l.full_name AS abogada, MAX(e.event_date) AS ultimo, CAST(julianday('now') - julianday(MAX(e.event_date)) AS INTEGER) AS dias
      FROM cases c LEFT JOIN case_events e ON e.case_id = c.id LEFT JOIN users l ON l.id = c.lawyer_id WHERE c.status != 'cerrado'
      GROUP BY c.id HAVING ultimo IS NULL OR ultimo <= date('now', '-' || ? || ' days') ORDER BY ultimo`).all(dias),
    vencimientos: d.prepare(`SELECT dl.id, dl.due_date, dl.description, c.id AS case_id, c.code, c.lawyer_id, c.client_id, CAST(julianday(dl.due_date) - julianday(date('now')) AS INTEGER) AS faltan
      FROM deadlines dl JOIN cases c ON c.id = dl.case_id WHERE dl.done = 0 AND dl.due_date <= date('now', '+5 days') ORDER BY dl.due_date`).all(),
    esperando_cliente: d.prepare(`SELECT c.id, c.code, c.client_id, MAX(e.event_date) AS desde FROM cases c JOIN case_events e ON e.case_id = c.id
      WHERE c.status = 'en_espera_cliente' GROUP BY c.id HAVING desde <= date('now', '-7 days')`).all(),
    revision_atrasada: d.prepare(`SELECT ld.id, ld.title, c.id AS case_id, c.code, c.lawyer_id, ld.created_at FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id
      WHERE ld.status = 'en_revision' AND ld.created_at <= datetime('now', '-3 days')`).all(),
    dias_sin_movimiento: dias,
  };
}

function run() {
  const permisos = require('../permisos');
  const out = { sin_movimiento: 0, vencimientos: 0, esperando_cliente: 0, revision_atrasada: 0, encuestas: 0 };
  const p = pendientes();
  const week = new Date().toISOString().slice(0, 10).slice(0, 8) + String(Math.ceil(new Date().getUTCDate() / 7)); // un aviso por semana
  if (permisos.agenteActivo('seguimiento')) {
    for (const c of p.sin_movimiento) if (once(c.id, 'sin_movimiento', week)) {
      for (const l of lawyersFor(c)) db.notify(l, 'Caso sin movimiento', `El expediente ${c.code} no registra actuaciones hace ${c.dias ?? 'más de ' + p.dias_sin_movimiento} días.`);
      out.sin_movimiento++;
    }
    for (const r of p.revision_atrasada) if (once(r.case_id, 'revision_atrasada', r.id)) {
      for (const l of lawyersFor(r)) db.notify(l, 'Documento esperando revisión', `"${r.title}" (${r.code}) lleva más de 3 días en revisión.`);
      out.revision_atrasada++;
    }
    for (const c of p.esperando_cliente) if (once(c.id, 'esperando_cliente', week)) {
      db.notify(c.client_id, 'Su caso está esperando información', `Para avanzar con el expediente ${c.code} necesitamos información o documentos suyos. Revise los mensajes de su portal.`);
      out.esperando_cliente++;
    }
  }
  // Los vencimientos se avisan siempre (no se pueden apagar): a 5 días y a 1 día.
  for (const v of p.vencimientos) {
    const umbral = v.faltan <= 1 ? '1' : '5';
    if (once(v.case_id, 'vencimiento_' + umbral, v.id)) {
      for (const l of lawyersFor(v)) db.notify(l, v.faltan <= 1 ? 'URGENTE: vencimiento' : 'Vencimiento próximo', `${v.description} (${v.code}) vence el ${v.due_date}.`);
      db.notify(v.client_id, 'Fecha importante de su caso', `En su expediente ${v.code} hay una fecha próxima: ${v.description} (${v.due_date}). Su abogada está pendiente.`);
      out.vencimientos++;
    }
  }
  if (permisos.agenteActivo('encuestas')) {
    const entregados = db.get().prepare(`SELECT ld.id, c.id AS case_id, c.code, c.client_id FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id
      WHERE ld.status = 'entregado' AND NOT EXISTS (SELECT 1 FROM satisfaction s WHERE s.case_id = c.id)`).all();
    for (const e of entregados) if (once(e.case_id, 'encuesta', e.id)) {
      db.notify(e.client_id, '¿Cómo fue su experiencia?', `Ya recibió su documento del expediente ${e.code}. Califique el servicio desde su portal: nos ayuda a mejorar.`);
      out.encuestas++;
    }
  }
  return out;
}

/** Calificación baja (1 o 2) → acción de mejora abierta para la administración. */
function onSatisfaction(satId) {
  const s = db.get().prepare('SELECT s.*, c.code FROM satisfaction s LEFT JOIN cases c ON c.id = s.case_id WHERE s.id = ?').get(satId);
  if (!s || s.score > 2) return null;
  const id = Number(db.get().prepare("INSERT INTO improvement_actions (source, satisfaction_id, case_id, description) VALUES ('encuesta', ?, ?, ?)")
    .run(s.id, s.case_id, `Calificación ${s.score}/5${s.code ? ` en ${s.code}` : ''}: ${s.comment || 'sin comentario'}. Revisar con el cliente y definir mejora.`).lastInsertRowid);
  for (const a of db.get().prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all()) db.notify(a.id, 'Calificación baja de un cliente', 'Se abrió una acción de mejora en Calidad.');
  return id;
}

function calidad() {
  const d = db.get();
  return {
    resumen: d.prepare('SELECT COUNT(*) AS respuestas, ROUND(AVG(score), 2) AS promedio, SUM(score >= 4) AS satisfechos, SUM(score <= 2) AS insatisfechos FROM satisfaction').get(),
    distribucion: d.prepare('SELECT score AS calificacion, COUNT(*) AS n FROM satisfaction GROUP BY score ORDER BY score DESC').all(),
    por_abogada: d.prepare(`SELECT COALESCE(l.full_name, 'Sin asignar') AS abogada, COUNT(*) AS respuestas, ROUND(AVG(s.score), 2) AS promedio FROM satisfaction s
      LEFT JOIN cases c ON c.id = s.case_id LEFT JOIN users l ON l.id = c.lawyer_id GROUP BY abogada ORDER BY promedio`).all(),
    por_area: d.prepare(`SELECT COALESCE(c.area, 'general') AS area, COUNT(*) AS respuestas, ROUND(AVG(s.score), 2) AS promedio FROM satisfaction s LEFT JOIN cases c ON c.id = s.case_id GROUP BY area ORDER BY promedio`).all(),
    comentarios: d.prepare("SELECT s.score, s.comment, s.created_at, c.code FROM satisfaction s LEFT JOIN cases c ON c.id = s.case_id WHERE s.comment IS NOT NULL AND s.comment != '' ORDER BY s.id DESC LIMIT 30").all(),
    mejoras: d.prepare('SELECT m.*, c.code, u.full_name AS responsable_nombre FROM improvement_actions m LEFT JOIN cases c ON c.id = m.case_id LEFT JOIN users u ON u.id = m.responsible_id ORDER BY (m.status = \'cerrada\'), m.id DESC').all(),
  };
}

module.exports = { run, pendientes, onSatisfaction, calidad };
