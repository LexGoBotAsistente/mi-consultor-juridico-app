'use strict';
// AGENTE AUDITOR JURÍDICO.
// Revisa cada borrador antes de la vista previa. Detecta normas no autorizadas,
// secciones vacías, datos sin completar y contradicciones. Su resultado es una
// auditoría automatizada: NO equivale a una revisión ni a una aprobación profesional.
const ai = require('../ai');
const { keysIn, guard } = require('./citations');
const db = require('../db');

const SECTIONS = {
  peticion: ['HECHOS', 'PETICIÓN', 'NOTIFICACIONES'],
  tutela: ['HECHOS', 'PRETENSIONES', 'JURAMENTO', 'NOTIFICACIONES'],
  recurso: ['HECHOS', 'MOTIVOS DE INCONFORMIDAD', 'SOLICITUD', 'NOTIFICACIONES'],
  reclamacion: ['HECHOS', 'SOLICITUD', 'NOTIFICACIONES'],
  otro: ['HECHOS', 'SOLICITUD'],
  contrato: ['PARTES', 'OBJETO', 'OBLIGACIONES', 'FIRMAS'],
  revision_contrato: ['RESUMEN', 'HALLAZGOS', 'RECOMENDACIONES'],
  notarial: ['REQUISITOS', 'MINUTA'],
};

function audit({ kind, body, input = {}, analysis = {}, citations = [] }) {
  const findings = [];
  const add = (severidad, mensaje) => findings.push({ severidad, mensaje });
  const text = String(body || '');
  const upper = text.toUpperCase();

  // 1. Normas o jurisprudencia que no están en la biblioteca.
  const g = guard(text);
  if (g.text !== text) add('critico', 'El borrador contiene citas que no están en la biblioteca normativa.');
  if (text.includes('[FUENTE POR VERIFICAR POR EL ABOGADO]')) add('alto', 'Hay fundamentos marcados como "fuente por verificar": la abogada debe completarlos o eliminarlos.');
  // 2. Fuentes citadas y su estado.
  const pend = citations.filter((c) => c.status === 'pendiente_verificacion').length;
  if (pend) add('medio', `${pend} fuente(s) citada(s) siguen pendientes de verificación por una abogada.`);
  const derogadas = db.get().prepare("SELECT reference FROM legal_library WHERE status = 'derogada'").all().filter((r) => [...keysIn(r.reference).keys()].some((k) => keysIn(text).has(k)));
  for (const d of derogadas) add('critico', `Se cita ${d.reference}, registrada como derogada.`);
  // 3. Secciones obligatorias.
  for (const s of SECTIONS[kind] || SECTIONS.otro) if (!upper.includes(s)) add('alto', `Falta la sección "${s}".`);
  // 4. Datos sin completar.
  const placeholders = [...new Set(text.match(/\[[^\]\n]{3,80}\]/g) || [])].filter((p) => p !== '[FUENTE POR VERIFICAR POR EL ABOGADO]' && p !== '[fecha]');
  if (placeholders.length) add('alto', `Faltan datos por completar: ${placeholders.slice(0, 8).join(', ')}${placeholders.length > 8 ? '…' : ''}.`);
  // 5. Coherencia con los datos del cliente.
  if (input.nombre && !text.includes(input.nombre)) add('medio', 'El nombre del cliente no aparece en el documento.');
  const target = input.destinatario || input.accionado || input.autoridad;
  if (target && !text.includes(target)) add('medio', 'El destinatario indicado por el cliente no aparece en el documento.');
  // 6. Análisis de procedencia.
  if (analysis.procede === false) add('critico', 'El análisis indica que el documento posiblemente no procede (por ejemplo, término vencido o acto no recurrible).');
  if (analysis.recomendacion === 'no_recomendada') add('critico', 'El análisis no recomienda presentar este documento; revisar alternativas con la abogada.');
  for (const r of analysis.riesgos || []) add('medio', r);
  // 7. Garantías de resultado prohibidas.
  if (/(garantiz|con seguridad ganar|éxito asegurado|exito asegurado)/i.test(text)) add('alto', 'El documento promete o garantiza un resultado.');

  const order = { critico: 0, alto: 1, medio: 2 };
  findings.sort((a, b) => order[a.severidad] - order[b.severidad]);
  const blocking = findings.filter((f) => f.severidad === 'critico').length;
  ai.logTemplateRun('auditor', blocking > 0);
  return {
    resultado: blocking ? 'con_observaciones_criticas' : findings.length ? 'con_observaciones' : 'sin_observaciones',
    hallazgos: findings,
    bloqueante: blocking > 0,
    nota: 'Auditoría automatizada. No reemplaza la revisión de una abogada.',
  };
}

module.exports = { audit, SECTIONS };
