'use strict';
// AGENTE 2 — Especialista en derechos de petición (art. 23 C.P. y Ley 1755 de 2015).
const ai = require('../ai');
const { guard, resolveIds, librarySubset } = require('./citations');
const { addBusinessDays, todayIso } = require('../calendar-co');

const TYPES = {
  general: { label: 'Petición de interés general o particular', days: 15, src: 'L1755-2015-ART14' },
  documentos: { label: 'Solicitud de documentos o información', days: 10, src: 'L1755-2015-ART14' },
  consulta: { label: 'Consulta a la autoridad en relación con materias a su cargo', days: 30, src: 'L1755-2015-ART14' },
};

function detectType(text) {
  const t = String(text).toLowerCase();
  if (/(copia|copias|documento|informaci[oó]n|certificad|historia cl[ií]nica|expediente)/.test(t)) return 'documentos';
  if (/(consulta|concepto|interpretaci[oó]n|c[oó]mo se aplica)/.test(t)) return 'consulta';
  return 'general';
}

function analyze(input) {
  const tipo = TYPES[input.tipo] ? input.tipo : detectType(`${input.solicitud} ${input.hechos}`);
  const isPrivate = input.destinatario_tipo === 'particular';
  const radicacion = input.fecha_radicacion || todayIso();
  const vence = addBusinessDays(radicacion, TYPES[tipo].days);
  const fundamentos = ['CP-23', 'L1755-2015', 'L1755-2015-ART13', 'L1755-2015-ART14', 'L1755-2015-ART16'];
  if (isPrivate) fundamentos.push('L1755-2015-ART32');
  if (/(datos personales|habeas data|h[aá]beas data|reporte negativo|centrales de riesgo)/i.test(input.hechos + input.solicitud)) fundamentos.push('L1581-2012');
  const alertas = [];
  if (!input.destinatario) alertas.push('Falta identificar con precisión el destinatario (entidad o persona).');
  if (!input.direccion_notificacion) alertas.push('Falta la dirección o correo de notificación del peticionario.');
  if (isPrivate) alertas.push('Petición ante particular: verificar que se trate de uno de los supuestos de la Ley 1755 de 2015 para organizaciones privadas.');
  const posibles_vulneraciones = [];
  if (input.peticion_previa_sin_respuesta) posibles_vulneraciones.push('Posible vulneración del derecho fundamental de petición por falta de respuesta oportuna, de fondo, clara y congruente. Evaluar acción de tutela.');
  return {
    tipo, tipo_label: TYPES[tipo].label, termino_dias_habiles: TYPES[tipo].days,
    fecha_radicacion_estimada: radicacion, vencimiento_estimado: vence,
    nota_terminos: 'Cálculo estimado en días hábiles (excluye fines de semana y festivos nacionales). Debe ser confirmado por el abogado.',
    destinatario_tipo: isPrivate ? 'particular' : 'autoridad',
    fundamentos, alertas, posibles_vulneraciones,
  };
}

function templateDraft(input, a) {
  const city = input.ciudad || '[Ciudad]';
  return `${city}, [fecha]

Señores
${input.destinatario || '[ENTIDAD O PERSONA DESTINATARIA]'}
${input.direccion_destinatario || '[Dirección / correo de radicación]'}
E. S. D.

REFERENCIA: DERECHO DE PETICIÓN — ${a.tipo_label.toUpperCase()}

${input.nombre || '[Nombre completo]'}, identificado(a) con ${input.documento || '[tipo y número de documento]'}, en ejercicio del derecho fundamental de petición consagrado en el artículo 23 de la Constitución Política y regulado por la Ley 1755 de 2015, respetuosamente presento la siguiente petición:

I. HECHOS

${String(input.hechos || '[Relato de los hechos]').split(/\n+/).map((h, i) => `${i + 1}. ${h.trim()}`).join('\n')}

II. PETICIÓN

${String(input.solicitud || '[Lo que se solicita]').split(/\n+/).map((h, i) => `${i + 1}. ${h.trim()}`).join('\n')}

III. FUNDAMENTOS DE DERECHO

El artículo 23 de la Constitución Política reconoce a toda persona el derecho a presentar peticiones respetuosas y a obtener pronta resolución. La Ley 1755 de 2015 establece que, salvo norma especial, las peticiones deben resolverse dentro de los quince (15) días siguientes a su recepción; las de documentos e información, dentro de los diez (10) días; y las consultas, dentro de los treinta (30) días. La respuesta debe ser de fondo, clara, precisa y congruente con lo solicitado.${a.destinatario_tipo === 'particular' ? '\n\nLa petición se dirige a una organización privada con fundamento en lo previsto por la Ley 1755 de 2015 para peticiones ante particulares.' : ''}

IV. ANEXOS

${(input.anexos && input.anexos.length ? input.anexos : ['Copia del documento de identidad']).map((x, i) => `${i + 1}. ${x}`).join('\n')}

V. NOTIFICACIONES

Recibiré respuesta en: ${input.direccion_notificacion || '[dirección física y/o correo electrónico]'}${input.telefono ? `. Teléfono: ${input.telefono}` : ''}.

Atentamente,


_____________________________
${input.nombre || '[Nombre]'}
${input.documento || '[Documento]'}`;
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    cuerpo: { type: 'string', description: 'Texto completo del derecho de petición listo para revisión del abogado.' },
    fuentes_usadas: { type: 'array', items: { type: 'string' }, description: 'IDs de la BIBLIOTECA efectivamente citados.' },
    observaciones_para_abogado: { type: 'array', items: { type: 'string' } },
  },
  required: ['cuerpo', 'fuentes_usadas', 'observaciones_para_abogado'],
};

async function draft(input) {
  const a = analyze(input);
  let body, ids = a.fundamentos, notes = [], generator = 'plantilla';
  if (ai.aiEnabled()) {
    try {
      const lib = librarySubset(['peticion', 'particulares', 'datos', 'terminos']);
      const out = await ai.askJSON({
        agent: 'peticion',
        effort: 'high',
        system: `Usted es el AGENTE ESPECIALISTA EN DERECHOS DE PETICIÓN. Redacte un derecho de petición completo y bien estructurado (encabezado, referencia, identificación, hechos numerados, peticiones numeradas y concretas, fundamentos de derecho, anexos, notificaciones y firma), con base en el ANÁLISIS y los DATOS. Use solo fuentes de la BIBLIOTECA.
BIBLIOTECA: ${JSON.stringify(lib)}`,
        user: `ANÁLISIS: ${JSON.stringify(a)}\n\nDATOS DEL CLIENTE: ${JSON.stringify(input)}`,
        schema: SCHEMA,
      });
      body = out.cuerpo; ids = [...new Set([...a.fundamentos, ...out.fuentes_usadas])]; notes = out.observaciones_para_abogado; generator = 'ia';
    } catch (e) { body = null; }
  }
  if (!body) { body = templateDraft(input, a); ai.logTemplateRun('peticion'); }
  const g = guard(body);
  const r = resolveIds(ids);
  return { analysis: a, body: g.text, citations: r.citations, warnings: [...a.alertas, ...notes, ...g.warnings, ...r.warnings], generator };
}

module.exports = { analyze, draft, detectType };
