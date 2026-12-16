'use strict';
// AGENTE REDACTOR JURÍDICO GENERAL: reclamaciones, solicitudes administrativas,
// conceptos y otros escritos que no tienen un agente especializado.
const ai = require('../ai');
const { guard, resolveIds } = require('./citations');

const TITLES = { reclamacion: 'RECLAMACIÓN', contrato: 'OBSERVACIONES SOBRE EL CONTRATO', concepto: 'SOLICITUD DE CONCEPTO JURÍDICO', otro: 'SOLICITUD' };

function templateDraft(kind, input) {
  const n = (s) => String(s || '').split(/\n+/).filter(Boolean).map((h, i) => `${i + 1}. ${h.trim()}`).join('\n');
  return `${input.ciudad || '[Ciudad]'}, [fecha]

Señores
${input.destinatario || '[DESTINATARIO]'}
${input.direccion_destinatario || '[Dirección / correo]'}

REFERENCIA: ${TITLES[kind] || TITLES.otro}${input.asunto ? ` — ${input.asunto}` : ''}

${input.nombre || '[Nombre completo]'}, identificado(a) con ${input.documento || '[documento]'}, respetuosamente me dirijo a ustedes para exponer lo siguiente:

I. HECHOS

${n(input.hechos) || '[Hechos]'}

II. SOLICITUD

${n(input.solicitud) || '[Lo que se solicita]'}

III. ANEXOS

${(input.anexos && input.anexos.length ? input.anexos : ['[Documentos de soporte]']).map((x, i) => `${i + 1}. ${x}`).join('\n')}

IV. NOTIFICACIONES

Recibiré respuesta en: ${input.direccion_notificacion || '[dirección y correo electrónico]'}.

Atentamente,


_____________________________
${input.nombre || '[Nombre]'}
${input.documento || '[Documento]'}`;
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { cuerpo: { type: 'string' }, observaciones_para_abogado: { type: 'array', items: { type: 'string' } } },
  required: ['cuerpo', 'observaciones_para_abogado'],
};

async function draft(kind, input) {
  let body, notes = [], generator = 'plantilla';
  if (ai.aiEnabled()) {
    try {
      const out = await ai.askJSON({
        agent: 'redactor_general', effort: 'medium',
        system: `Usted es el AGENTE REDACTOR JURÍDICO GENERAL. Redacte un escrito de tipo "${TITLES[kind] || TITLES.otro}" claro, respetuoso y adaptado al destinatario, con hechos numerados, solicitud concreta, anexos y notificaciones. No cite normas: los fundamentos los incorpora la abogada.`,
        user: JSON.stringify(input),
        schema: SCHEMA,
      });
      body = out.cuerpo; notes = out.observaciones_para_abogado; generator = 'ia';
    } catch { body = null; }
  }
  if (!body) { body = templateDraft(kind, input); ai.logTemplateRun('redactor_general'); }
  const g = guard(body);
  return { analysis: { tipo: kind }, body: g.text, citations: resolveIds([]).citations, warnings: [...notes, ...g.warnings], generator };
}

module.exports = { draft, TITLES };
