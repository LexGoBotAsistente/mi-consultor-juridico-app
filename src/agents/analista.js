'use strict';
// AGENTE ANALISTA JURÍDICO.
// Organiza los hechos, formula el problema jurídico, detecta información faltante
// y propone preguntas para el cliente. No redacta ni cita normas.
const ai = require('../ai');

// Datos mínimos por tipo de documento: [campo, pregunta para el cliente].
const REQUIRED = {
  peticion: [['destinatario', '¿A qué entidad o persona va dirigida la petición?'], ['solicitud', '¿Qué solicita exactamente?'],
    ['direccion_notificacion', '¿En qué dirección o correo quiere recibir la respuesta?'], ['nombre', '¿Cuál es su nombre completo?'], ['documento', '¿Cuál es su número de documento?']],
  tutela: [['accionado', '¿Contra quién se dirige la tutela?'], ['pretensiones', '¿Qué le pide al juez que ordene?'],
    ['fecha_vulneracion', '¿En qué fecha ocurrió la última actuación u omisión que le afecta?'], ['otro_medio_judicial', '¿Existe otro proceso o mecanismo judicial para su caso?'],
    ['nombre', '¿Cuál es su nombre completo?'], ['documento', '¿Cuál es su número de documento?']],
  recurso: [['acto', '¿Qué decisión, resolución o providencia quiere controvertir (número y fecha)?'], ['autoridad', '¿Qué autoridad la expidió?'],
    ['fecha_notificacion', '¿En qué fecha le notificaron la decisión?'], ['inconformidad', '¿Por qué no está de acuerdo con la decisión?'],
    ['nombre', '¿Cuál es su nombre completo?'], ['documento', '¿Cuál es su número de documento?']],
  contrato: [['tipo_contrato', '¿Qué tipo de contrato necesita?'], ['parte_b_nombre', '¿Quién es la otra parte del contrato?'], ['objeto', '¿Cuál es el objeto del contrato?'],
    ['valor', '¿Cuál es el precio o valor?'], ['plazo', '¿Cuál es la duración?']],
  revision_contrato: [['texto_contrato', 'Copie el texto completo del contrato.'], ['rol_cliente', '¿Qué parte es usted en el contrato?'], ['preocupaciones', '¿Qué le preocupa del contrato?']],
  notarial: [['tramite', '¿Qué trámite notarial necesita?'], ['nombre', '¿Cuál es su nombre completo?'], ['documento', '¿Cuál es su número de documento?'], ['ciudad', '¿En qué ciudad hará el trámite?']],
  general: [['destinatario', '¿A quién va dirigido el documento?'], ['solicitud', '¿Qué resultado espera obtener?'], ['nombre', '¿Cuál es su nombre completo?']],
};

const PROBLEM = {
  peticion: (i) => `Determinar si ${i.destinatario || 'el destinatario'} está obligado a responder de fondo la solicitud del peticionario y dentro de qué término.`,
  tutela: (i) => `Determinar si ${i.accionado || 'el accionado'} vulnera o amenaza derechos fundamentales del accionante y si la tutela es procedente frente a los requisitos de legitimación, inmediatez y subsidiariedad.`,
  recurso: (i) => `Determinar si procede recurso contra ${i.acto || 'la decisión'} de ${i.autoridad || 'la autoridad'}, si está en término y cuáles son los motivos de inconformidad.`,
  contrato: (i) => `Estructurar un contrato equilibrado entre las partes para ${i.objeto || 'el objeto indicado'}, con obligaciones, precio y plazo determinados.`,
  revision_contrato: (i) => `Identificar las cláusulas del contrato que generan riesgos para ${i.rol_cliente || 'el cliente'} antes de firmarlo o ejecutarlo.`,
  notarial: (i) => `Determinar los requisitos y documentos del trámite notarial solicitado (${i.tramite || 'por definir'}) y preparar la minuta.`,
  general: () => 'Identificar la pretensión del cliente, el destinatario competente y el documento adecuado.',
};

const DATE_RX = /\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)(?:\s+de)?\s+(\d{4})\b|\b(\d{4})-(\d{2})-(\d{2})\b/gi;

function organizeFacts(text) {
  const parts = String(text || '').split(/\n+|(?<=[.;])\s+(?=[A-ZÁÉÍÓÚÑ])/).map((s) => s.trim()).filter((s) => s.length > 3);
  return parts.map((t, i) => ({ n: i + 1, hecho: t, fechas: (t.match(DATE_RX) || []) }));
}

function familyOf(documentType) {
  if (documentType === 'peticion' || documentType === 'tutela') return documentType;
  if (String(documentType).startsWith('recurso')) return 'recurso';
  if (['contrato', 'revision_contrato', 'notarial'].includes(documentType)) return documentType;
  return 'general';
}

function analyze({ documentType, input = {}, text = '' }) {
  const fam = familyOf(documentType);
  const hechos = organizeFacts(input.hechos || input.objeto || input.preocupaciones || input.texto_contrato || input.asunto || text);
  const faltantes = REQUIRED[fam].filter(([k]) => !input[k] || (typeof input[k] === 'string' && !input[k].trim())).map(([k, q]) => ({ campo: k, pregunta: q }));
  const contradicciones = [];
  const today = new Date().toISOString().slice(0, 10);
  for (const k of ['fecha_vulneracion', 'fecha_notificacion', 'fecha_radicacion']) {
    if (input[k] && k !== 'fecha_radicacion' && input[k] > today) contradicciones.push(`La fecha indicada en "${k}" (${input[k]}) es posterior a hoy.`);
  }
  if (!hechos.length) contradicciones.push('No se relataron hechos.');
  return {
    familia: fam,
    problema_juridico: PROBLEM[fam](input),
    hechos,
    informacion_faltante: faltantes,
    preguntas: faltantes.map((f) => f.pregunta),
    contradicciones,
    completo: faltantes.length === 0 && contradicciones.length === 0,
  };
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { problema_juridico: { type: 'string' }, preguntas_adicionales: { type: 'array', items: { type: 'string' } }, contradicciones: { type: 'array', items: { type: 'string' } } },
  required: ['problema_juridico', 'preguntas_adicionales', 'contradicciones'],
};

/** Igual que analyze, pero con IA (si existe) para afinar el problema y detectar contradicciones. */
async function analyzeDeep(args) {
  const base = analyze(args);
  if (!ai.aiEnabled()) { ai.logTemplateRun('analista'); return { ...base, generator: 'reglas' }; }
  try {
    const out = await ai.askJSON({
      agent: 'analista', effort: 'medium', maxTokens: 4000,
      system: 'Usted es el AGENTE ANALISTA JURÍDICO. Formule el problema jurídico en una frase, proponga máximo 5 preguntas que falten para redactar el documento y señale contradicciones entre los hechos. No cite normas.',
      user: `Tipo: ${args.documentType}\nDatos: ${JSON.stringify(args.input || {})}\nRelato: ${args.text || ''}`,
      schema: SCHEMA,
    });
    return { ...base, problema_juridico: out.problema_juridico, preguntas: [...base.preguntas, ...out.preguntas_adicionales].slice(0, 10),
      contradicciones: [...base.contradicciones, ...out.contradicciones], completo: base.completo && !out.contradicciones.length, generator: 'ia' };
  } catch { return { ...base, generator: 'reglas' }; }
}

module.exports = { analyze, analyzeDeep, organizeFacts, familyOf, REQUIRED };
