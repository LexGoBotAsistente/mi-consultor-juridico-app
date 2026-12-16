'use strict';
// ENTREGA DE DOCUMENTOS: vista previa, correcciones, pago y descarga.
// Todas las reglas se aplican en el servidor; la interfaz solo refleja `actions`.
//
// Un cliente obtiene el documento final solo si:
//   1. la contratación vinculada está PAGADA (pago verificado por firma de la pasarela), y
//   2. el documento no requiere abogada (Nivel 1 permitido por riesgo y auditoría sin hallazgos
//      críticos), o una abogada lo APROBÓ.
const db = require('../db');
const director = require('./director');
const exp = require('./expedientes');
const docs = require('../documents');
const { messaging } = require('../integrations');

const fail = (status, message) => Object.assign(new Error(message), { status });
const setting = (k) => (db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k) || {}).value;

const STATUS_LABEL = {
  generado: 'Documento generado por inteligencia artificial',
  en_revision: 'Documento pendiente de revisión por abogada',
  revisado: 'Documento revisado por abogada (con observaciones)',
  aprobado: 'Documento aprobado profesionalmente',
  rechazado: 'Documento devuelto para ajustes',
  improcedente: 'Documento declarado no procedente por la abogada',
  entregado: 'Documento entregado',
};

function draftRow(id) {
  const d = db.get().prepare(`SELECT ld.*, c.client_id, c.code, c.lawyer_id, u.full_name AS reviewer_name FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id
    LEFT JOIN users u ON u.id = ld.reviewer_id WHERE ld.id = ?`).get(id);
  if (!d) throw fail(404, 'Documento no encontrado.');
  return d;
}

function contractOf(d) {
  if (!d.contract_id) return null;
  return db.get().prepare('SELECT c.*, o.status AS order_status, o.reference AS order_reference FROM contracts c LEFT JOIN orders o ON o.id = c.order_id WHERE c.id = ?').get(d.contract_id);
}

function needsProfessional(d, k) {
  const audit = JSON.parse(d.audit_json || '{}');
  if (!k) return true;
  if (k.level >= 2) return true;
  if (!director.level1Allowed(d.risk_level || k.risk_level)) return true;
  return Boolean(audit.bloqueante);
}

/** Estado de entrega y botones habilitados. Única fuente de verdad para servidor e interfaz. */
function state(draftId) {
  const d = draftRow(draftId);
  const k = contractOf(d);
  const paid = Boolean(k && k.order_status === 'pagada');
  const pro = needsProfessional(d, k);
  const approved = ['aprobado', 'entregado'].includes(d.status) && d.reviewer_id != null;
  const blocked = ['rechazado', 'improcedente'].includes(d.status);
  const reasons = [];
  if (!k) reasons.push('El documento no está vinculado a una contratación.');
  else if (!paid) reasons.push('El pago aún no ha sido confirmado por la pasarela.');
  if (pro && !approved) reasons.push('Requiere revisión y aprobación de una abogada.');
  if (blocked) reasons.push(STATUS_LABEL[d.status] + '.');
  const canDeliver = Boolean(k) && paid && !blocked && (pro ? approved : ['generado', 'entregado'].includes(d.status));
  let used = 0, included = 0;
  if (k) {
    used = k.corrections_used;
    included = Number((JSON.parse(k.terms_json).conditions || {}).corrections_included ?? 1);
  }
  return {
    draft_id: d.id, status: d.status, status_label: STATUS_LABEL[d.status], version: d.version, level: k ? k.level : null,
    contract: k ? { id: k.id, number: k.number, status: k.status, order_reference: k.order_reference, order_status: k.order_status, price_cop: k.price_cop } : null,
    professional_review_required: pro, reviewed_by: approved ? d.reviewer_name : null, reviewed_at: approved ? d.reviewed_at : null,
    paid, delivered_at: d.delivered_at, corrections: { used, included },
    actions: {
      preview: !blocked,
      request_correction: Boolean(k) && !blocked && d.status !== 'entregado' && used < included,
      pay: Boolean(k) && !paid && k.status === 'aceptada',
      download_docx: canDeliver, download_pdf: canDeliver, send_email: canDeliver,
    },
    reasons: canDeliver ? [] : reasons,
  };
}

function assertClientOwns(d, user) {
  if (d.client_id !== user.id) throw fail(404, 'Documento no encontrado.');
}

function legend(d, st) {
  if (st.professional_review_required) return `APROBADO POR ABOGADA (${d.reviewer_name}, ${String(d.reviewed_at).slice(0, 10)})`;
  return 'DOCUMENTO GENERADO CON INTELIGENCIA ARTIFICIAL — SIN REVISIÓN DE ABOGADA';
}

/** Vista previa con marca de agua: nunca es el documento final. */
function preview(draftId, user, isStaff) {
  const d = draftRow(draftId);
  if (!isStaff) assertClientOwns(d, user);
  const st = state(draftId);
  if (!st.actions.preview) throw fail(409, st.status_label);
  const mark = '— VISTA PREVIA · SIN VALIDEZ · NO DESCARGABLE —';
  const lines = d.body.split('\n');
  const body = lines.map((l, i) => (i > 0 && i % 12 === 0 ? `${mark}\n${l}` : l)).join('\n');
  db.audit(user.id, 'vista_previa', 'legal_drafts', d.id, null);
  return { title: d.title, watermark: mark, body: `${mark}\n\n${body}\n\n${mark}`, state: st, audit: isStaff ? JSON.parse(d.audit_json || 'null') : undefined };
}

async function finalFiles(d, st, userId) {
  if (d.final_docx_id && d.final_pdf_id) return;
  const payload = { title: d.title, body: d.body, firm: setting('firm_name'), label: legend(d, st) };
  const docx = await docs.toDocx(payload);
  const pdf = await docs.toPdf(payload);
  const base = `${d.code}-${d.kind}-${d.id}-v${d.version}`;
  const a = exp.store(d.case_id, userId, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', docx, 'documento_final');
  const b = exp.store(d.case_id, userId, `${base}.pdf`, 'application/pdf', pdf, 'documento_final');
  db.tx((x) => {
    x.prepare("UPDATE legal_drafts SET final_docx_id = ?, final_pdf_id = ?, delivered_at = datetime('now'), status = 'entregado' WHERE id = ?").run(a.id, b.id, d.id);
    if (d.contract_id) x.prepare("UPDATE contracts SET status = 'entregada' WHERE id = ?").run(d.contract_id);
  });
  exp.addEvent(d.case_id, `Documento final "${d.title}" (versión ${d.version}) generado y entregado.`, 'entrega');
  director.log({ caseId: d.case_id, step: 'entrega', detail: { draft: d.id, version: d.version, legend: payload.label } });
}

/** Descarga final (cliente) o de trabajo (equipo). */
async function download(draftId, user, isStaff, format) {
  let d = draftRow(draftId);
  if (isStaff) {
    const payload = { title: d.title, body: d.body, firm: setting('firm_name'), label: d.status === 'entregado' ? null : 'COPIA DE TRABAJO — ' + STATUS_LABEL[d.status].toUpperCase() };
    return { buffer: format === 'pdf' ? await docs.toPdf(payload) : await docs.toDocx(payload), name: `${d.code}-${d.kind}-${d.id}-trabajo.${format}` };
  }
  assertClientOwns(d, user);
  const st = state(draftId);
  if (!st.actions[`download_${format}`]) throw fail(403, st.reasons.join(' ') || 'Documento no disponible para descarga.');
  await finalFiles(d, st, user.id);
  d = draftRow(draftId);
  const row = db.get().prepare('SELECT * FROM case_documents WHERE id = ?').get(format === 'pdf' ? d.final_pdf_id : d.final_docx_id);
  return { buffer: exp.readFile(row), name: row.original_name };
}

async function sendEmail(draftId, user) {
  const d = draftRow(draftId);
  assertClientOwns(d, user);
  const st = state(draftId);
  if (!st.actions.send_email) throw fail(403, st.reasons.join(' ') || 'Documento no disponible.');
  await finalFiles(d, st, user.id);
  const fresh = draftRow(draftId);
  messaging.email(user.email, `Su documento: ${d.title}`, `Adjuntamos su documento "${d.title}" (expediente ${d.code}).`, { attachments: [fresh.final_pdf_id, fresh.final_docx_id] });
  db.audit(user.id, 'enviar_documento_correo', 'legal_drafts', d.id, null);
  return { ok: true, simulated: true, note: 'Envío registrado. El correo real se activará cuando se conecte el proveedor de correo.' };
}

/** Guarda una versión del documento. */
function saveVersion(draftId, body, author, userId, reason) {
  return db.tx((x) => {
    const v = (x.prepare('SELECT MAX(version) AS v FROM draft_versions WHERE draft_id = ?').get(draftId).v || 0) + 1;
    x.prepare('INSERT INTO draft_versions (draft_id, version, body, author, user_id, reason) VALUES (?,?,?,?,?,?)').run(draftId, v, body, author, userId ?? null, reason);
    x.prepare('UPDATE legal_drafts SET version = ?, body = ? WHERE id = ?').run(v, body, draftId);
    return v;
  });
}

function versions(draftId) {
  return db.get().prepare('SELECT v.version, v.author, v.reason, v.created_at, u.full_name AS user_name FROM draft_versions v LEFT JOIN users u ON u.id = v.user_id WHERE draft_id = ? ORDER BY version').all(draftId);
}

/** Pago confirmado de una contratación: el documento avanza según su nivel. */
function onContractPaid(contractId) {
  const k = db.get().prepare('SELECT * FROM contracts WHERE id = ?').get(contractId);
  if (!k) return;
  db.get().prepare("UPDATE contracts SET status = 'pagada' WHERE id = ? AND status = 'aceptada'").run(contractId);
  director.log({ caseId: k.case_id, step: 'pago_confirmado', agent: 'comercial', detail: { contrato: contractId } });
  if (!k.draft_id) return;
  const d = draftRow(k.draft_id);
  if (d.status === 'generado' && needsProfessional(d, { ...k })) {
    db.get().prepare("UPDATE legal_drafts SET status = 'en_revision' WHERE id = ?").run(d.id);
    db.get().prepare("UPDATE contracts SET status = 'en_revision' WHERE id = ?").run(contractId);
    const reviewers = d.lawyer_id ? [d.lawyer_id] : db.get().prepare("SELECT id FROM users WHERE role = 'lawyer' AND active = 1").all().map((r) => r.id);
    for (const l of reviewers) db.notify(l, 'Revisión profesional contratada', `${d.title} (${d.code}) — Nivel ${k.level}.`);
  } else if (d.status === 'generado') {
    db.notify(d.client_id, 'Documento disponible', `Su pago fue confirmado. Ya puede descargar "${d.title}".`);
  }
}

module.exports = { state, preview, download, sendEmail, saveVersion, versions, onContractPaid, STATUS_LABEL, needsProfessional };
