'use strict';
// AGENTE GESTOR COMERCIAL Y DE SERVICIOS.
// Presenta la oferta por niveles, registra la aceptación de condiciones (congeladas)
// y crea la orden de pago. No fija precios: usa los configurados por la administración.
const crypto = require('node:crypto');
const db = require('../db');
const director = require('./director');

const TERMS_VERSION = 'condiciones-v1';
const fail = (status, message) => Object.assign(new Error(message), { status });

const LEVELS = {
  1: {
    name: 'Nivel 1 · Elaboración digital',
    includes: ['Recopilación de información', 'Análisis inicial', 'Identificación del documento adecuado', 'Consulta de fuentes de la biblioteca normativa',
      'Elaboración del documento', 'Revisión automatizada de coherencia', 'Vista previa', 'Correcciones dentro del alcance contratado', 'Descarga en Word y PDF después de confirmar el pago'],
    excludes: ['NO incluye revisión individual de una abogada', 'Radicación, representación y seguimiento'],
    professional_review: false,
  },
  2: {
    name: 'Nivel 2 · Elaboración y revisión profesional',
    includes: ['Todo lo del Nivel 1', 'Revisión individual de una abogada', 'Verificación de hechos y fundamentos', 'Revisión de solicitudes, pretensiones y pruebas',
      'Identificación de riesgos', 'Correcciones jurídicas', 'Aprobación profesional cuando el documento sea viable', 'Entrega de la versión final'],
    excludes: ['Radicación, representación y seguimiento'],
    professional_review: true,
  },
  3: {
    name: 'Nivel 3 · Servicio jurídico integral',
    includes: ['Estudio completo del caso', 'Revisión de documentos y pruebas', 'Concepto y estrategia jurídica', 'Elaboración de documentos', 'Revisión profesional',
      'Asesoría individual', 'Preparación de trámites', 'Representación o radicación solo si se contrata expresamente y se cumplen los requisitos legales', 'Seguimiento cuando esté incluido'],
    excludes: ['Lo que no quede expresamente incluido en la cotización individual'],
    professional_review: true,
    individual_quote: true,
  },
};

const DATA_NOTICE = 'Sus datos personales se tratan conforme a la Ley 1581 de 2012 y la política de privacidad publicada en /privacidad.html. No se usan para entrenar ni compartir modelos sin su autorización.';
const CANCEL_TERMS = 'Puede cancelar antes del inicio del trabajo con devolución del 100 % cuando corresponda. Después de iniciado, aplica la política de devolución según el trabajo efectivamente realizado.';

function service(slug) {
  const s = db.get().prepare("SELECT * FROM services WHERE slug = ? AND active = 1 AND kind = 'documento'").get(slug);
  if (!s) throw fail(404, 'Documento no encontrado en el catálogo.');
  return s;
}

/** Oferta comercial de un documento para un expediente, según el riesgo registrado. */
function offer(caseId, slug) {
  const s = service(slug);
  let risk = director.latestRisk(caseId) || { level: 'medio', reasons: ['Sin clasificación previa.'], professional_review: 'recomendada' };
  // El riesgo de la oferta no puede ser menor que el riesgo base del documento elegido.
  const docType = s.document_type === 'recurso' ? 'recurso_administrativo' : s.document_type;
  const base = director.classifyRisk({ documentType: docType });
  if (['bajo', 'medio', 'alto'].indexOf(base.level) > ['bajo', 'medio', 'alto'].indexOf(risk.level)) {
    risk = { level: base.level, professional_review: base.professional_review, reasons: [...(risk.reasons || []), `El documento elegido (${s.name}) tiene riesgo base ${base.level}.`] };
  }
  const enabled = s.levels.split(',').map(Number);
  const levels = [1, 2, 3].map((n) => {
    const L = LEVELS[n];
    const price = s[`price_level${n}`];
    let available = enabled.includes(n), reason = available ? null : 'Este documento no se ofrece en este nivel.';
    if (available && n === 1 && !director.level1Allowed(risk.level)) {
      available = false;
      reason = risk.level === 'alto' ? 'Por el riesgo alto del caso se exige revisión profesional (Nivel 2 o 3).' : `Por el riesgo ${risk.level} del caso se requiere revisión profesional.`;
    }
    if (available && n < 3 && !price) { available = false; reason = 'Tarifa por configurar por la administración.'; }
    return {
      level: n, name: L.name, price_cop: n === 3 ? price || null : price || null, individual_quote: Boolean(L.individual_quote) && !price,
      includes: L.includes, excludes: [...L.excludes, ...(s.exclusions ? [s.exclusions] : [])], professional_review: L.professional_review,
      recommended: (risk.professional_review === 'opcional' && n === 1) || (risk.professional_review !== 'opcional' && n === 2),
      available, reason,
    };
  });
  return {
    service: { slug: s.slug, name: s.name, description: s.description, scope: s.scope, estimated_time: s.estimated_time, requirements: s.requirements },
    risk: { level: risk.level, professional_review: risk.professional_review, reasons: (risk.reasons || []).filter((r) => !String(r).startsWith('IA:')) },
    risk_notice: risk.professional_review === 'opcional' ? null : risk.level === 'alto'
      ? 'Riesgo alto: la revisión profesional es obligatoria antes de presentar el documento como listo para uso.'
      : 'Riesgo medio: se recomienda revisión profesional. El servicio digital básico no sustituye la asesoría de una abogada.',
    levels,
    conditions: { payment: s.payment_terms, corrections: s.correction_terms, corrections_included: s.corrections_included, work_breakdown: JSON.parse(s.work_breakdown || '[]'), cancellation: CANCEL_TERMS, refunds: s.refund_policy, data: DATA_NOTICE,
      no_guarantee: 'El cliente paga por el servicio que contrata, no por la promesa de ganar un proceso.' },
    terms_version: TERMS_VERSION,
  };
}

function newNumber() {
  return 'CT-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
}

/**
 * El cliente acepta un nivel. Se congela una copia exacta de lo que vio (precio y condiciones).
 * Nivel con precio → orden pendiente de pago. Nivel 3 sin precio → cotización individual pendiente.
 */
function accept({ clientId, caseId, slug, level, accepted, ip }) {
  if (accepted !== true) throw fail(400, 'Debe aceptar expresamente las condiciones del servicio.');
  const o = offer(caseId, slug);
  const L = o.levels.find((l) => l.level === Number(level));
  if (!L) throw fail(400, 'Nivel no válido.');
  if (!L.available && !(L.level === 3 && L.individual_quote)) throw fail(409, L.reason || 'Nivel no disponible.');
  const s = service(slug);
  const snapshot = { service: o.service, level: L, conditions: o.conditions, risk: o.risk, risk_notice: o.risk_notice };
  return db.tx((d) => {
    const quotePending = L.level === 3 && !L.price_cop;
    const id = Number(d.prepare(`INSERT INTO contracts (number, client_id, case_id, service_id, level, price_cop, terms_version, terms_json, risk_level, status, accepted_at, accepted_ip)
      VALUES (?,?,?,?,?,?,?,?,?,?, ${quotePending ? 'NULL' : "datetime('now')"}, ?)`)
      .run(newNumber(), clientId, caseId, s.id, L.level, L.price_cop, o.terms_version, JSON.stringify(snapshot), o.risk.level, quotePending ? 'cotizacion_pendiente' : 'aceptada', quotePending ? null : ip || null).lastInsertRowid);
    if (!quotePending) createOrder(d, id);
    director.log({ caseId, step: 'contratacion', agent: 'comercial', detail: { contrato: id, nivel: L.level, precio: L.price_cop, estado: quotePending ? 'cotizacion_pendiente' : 'aceptada' } });
    db.audit(clientId, quotePending ? 'solicitar_cotizacion' : 'aceptar_condiciones', 'contracts', id, ip, `nivel ${L.level}`);
    return get(id);
  });
}

function createOrder(d, contractId) {
  const c = d.prepare('SELECT c.*, s.name AS service_name, s.slug FROM contracts c JOIN services s ON s.id = c.service_id WHERE c.id = ?').get(contractId);
  const ref = 'MCJ-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const oid = Number(d.prepare(`INSERT INTO orders (client_id, case_id, reference, concept, service_slug, amount_cop, status, contract_id) VALUES (?,?,?,?,?,?, 'pendiente_pago', ?)`)
    .run(c.client_id, c.case_id, ref, `${c.service_name} — ${LEVELS[c.level].name} (${c.number})`, c.slug, c.price_cop, contractId).lastInsertRowid);
  d.prepare('UPDATE contracts SET order_id = ? WHERE id = ?').run(oid, contractId);
  return oid;
}

/**
 * Revisión profesional solicitada después de la vista previa y antes del pago (§10):
 * se cancela la contratación de Nivel 1 y se acepta el Nivel 2 al precio vigente,
 * conservando el mismo documento. Después del pago, la revisión se contrata como un
 * servicio nuevo, para no cambiar condiciones ya aceptadas.
 */
function upgrade(contractId, clientId, accepted, ip) {
  if (accepted !== true) throw fail(400, 'Debe aceptar expresamente el precio y las condiciones de la revisión profesional.');
  const k = get(contractId);
  if (!k || k.client_id !== clientId) throw fail(404, 'Contratación no encontrada.');
  if (k.level !== 1) throw fail(409, 'La revisión profesional ya está incluida en su nivel.');
  if (k.status !== 'aceptada' || k.order_status === 'pagada') throw fail(409, 'Después del pago, la revisión profesional se contrata como un servicio nuevo.');
  const o = offer(k.case_id, k.slug);
  const L2 = o.levels.find((l) => l.level === 2);
  if (!L2 || !L2.available) throw fail(409, (L2 && L2.reason) || 'La revisión profesional no está disponible para este documento.');
  const terms = { service: o.service, level: L2, conditions: o.conditions, risk: o.risk, risk_notice: o.risk_notice, upgraded_from: k.number };
  return db.tx((d) => {
    d.prepare("UPDATE contracts SET status = 'cancelada' WHERE id = ?").run(k.id);
    if (k.order_id) d.prepare("UPDATE orders SET status = 'anulada' WHERE id = ? AND status = 'pendiente_pago'").run(k.order_id);
    const id = Number(d.prepare(`INSERT INTO contracts (number, client_id, case_id, service_id, level, price_cop, terms_version, terms_json, risk_level, status, accepted_at, accepted_ip, draft_id, corrections_used)
      VALUES (?,?,?,?,2,?,?,?,?, 'aceptada', datetime('now'), ?, ?, ?)`).run(newNumber(), clientId, k.case_id, k.service_id, L2.price_cop, TERMS_VERSION, JSON.stringify(terms), o.risk.level, ip || null, k.draft_id, k.corrections_used).lastInsertRowid);
    createOrder(d, id);
    if (k.draft_id) d.prepare('UPDATE legal_drafts SET contract_id = ? WHERE id = ?').run(id, k.draft_id);
    director.log({ caseId: k.case_id, step: 'revision_solicitada', agent: 'comercial', detail: { de: k.id, a: id } });
    db.audit(clientId, 'solicitar_revision_profesional', 'contracts', id, ip);
    return get(id);
  });
}

/** Cotización individual (Nivel 3 o revisión posterior): la fija la administración o el área comercial. */
function quoteLevel3(contractId, price, user) {
  const p = Math.round(Number(price));
  if (!(p > 0)) throw fail(400, 'Valor no válido.');
  const c = get(contractId);
  if (!c || c.status !== 'cotizacion_pendiente') throw fail(409, 'La contratación no está pendiente de cotización.');
  const terms = JSON.parse(c.terms_json); terms.level.price_cop = p;
  db.get().prepare("UPDATE contracts SET price_cop = ?, terms_json = ?, status = 'ofertada' WHERE id = ?").run(p, JSON.stringify(terms), contractId);
  director.log({ caseId: c.case_id, step: 'cotizacion', agent: 'comercial', detail: { contrato: contractId, precio: p, por: user.id } });
  db.notify(c.client_id, 'Cotización lista', `Su cotización del servicio integral (${c.number}) está lista para su revisión y aceptación.`);
  return get(contractId);
}

/** El cliente acepta una cotización individual (Nivel 3). */
function acceptQuote(contractId, clientId, accepted, ip) {
  if (accepted !== true) throw fail(400, 'Debe aceptar expresamente la cotización.');
  const c = get(contractId);
  if (!c || c.client_id !== clientId) throw fail(404, 'Contratación no encontrada.');
  if (c.status !== 'ofertada') throw fail(409, 'No hay una cotización pendiente de aceptación.');
  return db.tx((d) => {
    d.prepare("UPDATE contracts SET status = 'aceptada', accepted_at = datetime('now'), accepted_ip = ? WHERE id = ?").run(ip || null, contractId);
    createOrder(d, contractId);
    db.audit(clientId, 'aceptar_cotizacion', 'contracts', contractId, ip);
    return get(contractId);
  });
}

function get(id) {
  return db.get().prepare('SELECT c.*, s.name AS service_name, s.slug, s.document_type, o.reference AS order_reference, o.status AS order_status FROM contracts c JOIN services s ON s.id = c.service_id LEFT JOIN orders o ON o.id = c.order_id WHERE c.id = ?').get(id);
}

module.exports = { offer, accept, upgrade, quoteLevel3, acceptQuote, get, LEVELS, TERMS_VERSION };
