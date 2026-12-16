'use strict';
// AGENTE GESTOR DE DEVOLUCIONES — protocolo de improcedencia (§9).
// Reglas:
// - Solo se descuenta el valor de actividades REALIZADAS que estaban DESGLOSADAS en las
//   condiciones aceptadas por el cliente. Lo demás se devuelve.
// - Error de la plataforma o de la profesional: corrección sin costo o devolución del 100 %.
// - Resultado desfavorable ante una autoridad: no genera devolución por sí solo.
// - Nunca se imponen bonos, saldos ni servicios sustitutos: el cliente elige.
// - Ninguna devolución se ejecuta sin informe de la abogada, decisión del cliente y
//   autorización administrativa. El reintegro real depende de la pasarela (hoy simulada).
const crypto = require('node:crypto');
const db = require('../db');
const director = require('./director');

const fail = (status, message) => Object.assign(new Error(message), { status });

const CAUSES = {
  no_iniciado: 'Documento improcedente detectado antes de iniciar el trabajo',
  improcedente_tras_estudio: 'Documento improcedente después del estudio jurídico',
  error_plataforma: 'Improcedencia por error de la plataforma',
  error_profesional: 'Improcedencia por error profesional',
  informacion_cliente: 'Imposibilidad de continuar por falta de información o documentación del cliente',
  resultado_autoridad: 'Documento correctamente elaborado cuyo resultado depende de una autoridad o tercero',
};

const ALTERNATIVES = {
  devolucion: 'Solicitar la devolución del valor que corresponde',
  cambio_servicio: 'Cambiar el servicio por otra alternativa jurídica',
  aplicar_saldo: 'Aplicar el saldo disponible a otro servicio (requiere su autorización)',
  diagnostico: 'Contratar un diagnóstico jurídico alternativo',
  correccion_sin_costo: 'Corrección integral sin costo',
  completar_informacion: 'Entregar la información o documentación faltante para continuar',
};

/** Calcula el valor a devolver. Devuelve también qué se descontó y qué se rechazó y por qué. */
function calculate({ cause, pricePaid, breakdown = [], executed = [] }) {
  const notes = [];
  if (cause === 'no_iniciado' || cause === 'error_plataforma' || cause === 'error_profesional') {
    if (cause !== 'no_iniciado') notes.push('No se traslada al cliente el costo de errores técnicos o profesionales.');
    return { amount: pricePaid, deductions: [], notes };
  }
  if (cause === 'resultado_autoridad') {
    notes.push('El servicio contratado se prestó correctamente: un resultado desfavorable ante una autoridad no genera por sí solo derecho a devolución.');
    return { amount: 0, deductions: [], notes };
  }
  // Casos 2 y 4: solo actividades realizadas y desglosadas en las condiciones aceptadas.
  const deductions = [];
  for (const act of executed) {
    const item = breakdown.find((b) => String(b.actividad).toLowerCase() === String(act).toLowerCase());
    if (!item) { notes.push(`No se descuenta "${act}": no estaba desglosada ni aceptada en las condiciones del servicio.`); continue; }
    deductions.push({ actividad: item.actividad, porcentaje: Number(item.porcentaje), valor: Math.round(pricePaid * Number(item.porcentaje) / 100) });
  }
  const total = Math.min(pricePaid, deductions.reduce((s, d) => s + d.valor, 0));
  if (!breakdown.length) notes.push('Las condiciones aceptadas no incluían un desglose del trabajo: no hay valores descontables.');
  return { amount: pricePaid - total, deductions, notes };
}

function alternativesFor(cause, amount) {
  const list = [];
  if (amount > 0) list.push('devolucion');
  if (cause === 'error_plataforma' || cause === 'error_profesional') list.unshift('correccion_sin_costo');
  if (cause === 'informacion_cliente') list.unshift('completar_informacion');
  if (cause !== 'resultado_autoridad') list.push('cambio_servicio');
  if (amount > 0) list.push('aplicar_saldo');
  list.push('diagnostico');
  return [...new Set(list)].map((k) => ({ key: k, label: ALTERNATIVES[k] }));
}

const number = () => 'DV-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();

function contractFull(id) {
  const k = db.get().prepare('SELECT c.*, o.status AS order_status, o.amount_cop AS paid_amount FROM contracts c LEFT JOIN orders o ON o.id = c.order_id WHERE c.id = ?').get(id);
  if (!k) throw fail(404, 'Contratación no encontrada.');
  return k;
}

function propose(refundId, { cause, report, executed = [] }, lawyer) {
  if (!CAUSES[cause]) throw fail(400, 'Causa no válida.');
  if (!report || report.length < 20) throw fail(400, 'El informe de la abogada es obligatorio y debe explicar el motivo.');
  const r = get(refundId);
  if (!['abierta', 'propuesta'].includes(r.status)) throw fail(409, 'La solicitud ya fue decidida.');
  const k = contractFull(r.contract_id);
  const breakdown = (JSON.parse(k.terms_json).conditions || {}).work_breakdown || [];
  const calc = calculate({ cause, pricePaid: r.price_paid, breakdown, executed });
  const alts = alternativesFor(cause, calc.amount);
  db.get().prepare(`UPDATE refunds SET cause = ?, lawyer_report = ?, lawyer_id = ?, activities_json = ?, deductions_json = ?, amount_refund = ?, alternatives_json = ?, status = 'propuesta' WHERE id = ?`)
    .run(cause, report, lawyer.id, JSON.stringify(executed), JSON.stringify({ items: calc.deductions, notes: calc.notes }), calc.amount, JSON.stringify(alts), refundId);
  director.log({ caseId: k.case_id, step: 'devolucion_propuesta', agent: 'devoluciones', detail: { devolucion: refundId, causa: cause, valor: calc.amount } });
  db.notify(r.client_id, 'Alternativas para su servicio', `Revisamos su servicio (${k.number}). Consulte el informe de la abogada y elija una alternativa.`);
  return get(refundId);
}

/** La abogada declara improcedente el documento: se abre el protocolo con su informe. */
function declareImprocedente(draftId, { cause, report, executed }, lawyer) {
  const d = db.get().prepare('SELECT ld.*, c.client_id FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id WHERE ld.id = ?').get(draftId);
  if (!d) throw fail(404, 'Documento no encontrado.');
  if (['entregado', 'improcedente'].includes(d.status)) throw fail(409, 'El documento ya fue entregado o declarado improcedente.');
  if (cause === 'resultado_autoridad') throw fail(400, 'Esta causa aplica a documentos ya entregados, no a una improcedencia.');
  if (!d.contract_id) throw fail(409, 'El documento no tiene contratación asociada.');
  const k = contractFull(d.contract_id);
  const paid = k.order_status === 'pagada' ? k.paid_amount : 0;
  return db.tx((x) => {
    x.prepare("UPDATE legal_drafts SET status = 'improcedente', reviewer_id = ?, review_notes = ?, reviewed_at = datetime('now') WHERE id = ?").run(lawyer.id, report, d.id);
    x.prepare("UPDATE contracts SET status = 'improcedente' WHERE id = ?").run(k.id);
    x.prepare('INSERT INTO professional_reviews (draft_id, lawyer_id, action, notes, version) VALUES (?,?,?,?,?)').run(d.id, lawyer.id, 'improcedencia', report || '', d.version);
    if (!paid) {
      if (k.order_id) x.prepare("UPDATE orders SET status = 'anulada' WHERE id = ? AND status = 'pendiente_pago'").run(k.order_id);
      db.notify(d.client_id, 'Documento no procedente', 'La abogada determinó que el documento no es jurídicamente procedente. No se realizó ningún cobro; consulte las alternativas en su portal.');
      return { refund: null, note: 'No había pago confirmado: la orden se anuló y no hay valor que devolver.' };
    }
    const id = Number(x.prepare("INSERT INTO refunds (number, contract_id, client_id, origin, price_paid) VALUES (?,?,?, 'abogada', ?)").run(number(), k.id, d.client_id, paid).lastInsertRowid);
    return { refund: propose(id, { cause, report, executed }, lawyer) };
  });
}

/** El cliente solicita una devolución; el equipo la clasifica después. */
function request(contractId, client, reason) {
  const k = contractFull(contractId);
  if (k.client_id !== client.id) throw fail(404, 'Contratación no encontrada.');
  if (k.order_status !== 'pagada') throw fail(409, 'No hay un pago confirmado para esta contratación.');
  if (!reason || reason.length < 10) throw fail(400, 'Explique el motivo de su solicitud.');
  if (db.get().prepare("SELECT 1 FROM refunds WHERE contract_id = ? AND status NOT IN ('procesada','cerrada_sin_devolucion')").get(contractId)) throw fail(409, 'Ya existe una solicitud en trámite para esta contratación.');
  const id = Number(db.get().prepare("INSERT INTO refunds (number, contract_id, client_id, origin, client_reason, price_paid) VALUES (?,?,?, 'cliente', ?, ?)").run(number(), k.id, client.id, reason, k.paid_amount).lastInsertRowid);
  director.log({ caseId: k.case_id, step: 'devolucion_solicitada', agent: 'devoluciones', detail: { devolucion: id } });
  return get(id);
}

/** El cliente elige libremente una alternativa (o rechaza la propuesta). */
function decide(refundId, client, choice, accepted) {
  const r = get(refundId);
  if (r.client_id !== client.id) throw fail(404, 'Solicitud no encontrada.');
  if (r.status !== 'propuesta') throw fail(409, 'No hay una propuesta pendiente de su decisión.');
  if (accepted !== true && accepted !== false) throw fail(400, 'Indique si acepta o rechaza.');
  const alts = JSON.parse(r.alternatives_json).map((a) => a.key);
  if (accepted && !alts.includes(choice)) throw fail(400, 'Alternativa no válida.');
  db.get().prepare("UPDATE refunds SET client_choice = ?, client_accepted = ?, client_decided_at = datetime('now'), status = 'decidida_cliente' WHERE id = ?").run(accepted ? choice : null, accepted ? 1 : 0, refundId);
  db.audit(client.id, accepted ? 'aceptar_alternativa' : 'rechazar_propuesta_devolucion', 'refunds', refundId, null, choice);
  return get(refundId);
}

/** Autorización administrativa: requisito para ejecutar cualquier devolución. */
function authorize(refundId, admin) {
  const r = get(refundId);
  if (r.status !== 'decidida_cliente') throw fail(409, 'Se requiere la decisión del cliente antes de autorizar.');
  if (!r.lawyer_report) throw fail(409, 'Falta el informe de la abogada.');
  const next = r.client_accepted && r.client_choice === 'devolucion' && r.amount_refund > 0 ? 'autorizada' : 'cerrada_sin_devolucion';
  db.get().prepare("UPDATE refunds SET approved_by = ?, approved_at = datetime('now'), status = ? WHERE id = ?").run(admin.id, next, refundId);
  return get(refundId);
}

/** Registra el reintegro. Con la pasarela simulada, el comprobante es interno y así se indica. */
function processRefund(refundId, admin, receipt) {
  const r = get(refundId);
  if (r.status !== 'autorizada') throw fail(409, 'La devolución no está autorizada.');
  const rec = receipt || `SIMULADO-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  db.get().prepare("UPDATE refunds SET processed_at = datetime('now'), receipt = ?, status = 'procesada' WHERE id = ?").run(rec, refundId);
  db.notify(r.client_id, 'Devolución procesada', `Registramos la devolución ${r.number} por $${r.amount_refund.toLocaleString('es-CO')} COP. Comprobante: ${rec}.`);
  return get(refundId);
}

function get(id) {
  const r = db.get().prepare('SELECT r.*, c.number AS contract_number, c.case_id, s.name AS service_name FROM refunds r JOIN contracts c ON c.id = r.contract_id JOIN services s ON s.id = c.service_id WHERE r.id = ?').get(id);
  if (!r) throw fail(404, 'Solicitud no encontrada.');
  return r;
}

const view = (r) => ({ ...r, cause_label: r.cause ? CAUSES[r.cause] : null, alternatives: JSON.parse(r.alternatives_json), deductions: JSON.parse(r.deductions_json), activities: JSON.parse(r.activities_json) });

module.exports = { CAUSES, ALTERNATIVES, calculate, alternativesFor, declareImprocedente, request, propose, decide, authorize, processRefund, get, view };
