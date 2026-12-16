'use strict';
// AGENTE 3 — Especialista en acciones de tutela (art. 86 C.P. y Decreto 2591 de 1991).
const ai = require('../ai');
const { guard, resolveIds, librarySubset } = require('./citations');
const { todayIso } = require('../calendar-co');

const RIGHTS = [
  { id: 'salud', label: 'Salud', words: ['eps', 'salud', 'médic', 'medic', 'cirug', 'tratamiento', 'medicamento', 'hospital', 'cita médica', 'examen', 'terapia'], src: ['CP-48-49', 'CCONST-T760-2008'] },
  { id: 'vida', label: 'Vida digna', words: ['vida', 'grave', 'riesgo de muerte', 'enfermedad catastrófica', 'cáncer', 'cancer'], src: [] },
  { id: 'seguridad_social', label: 'Seguridad social', words: ['pensión', 'pension', 'incapacidad', 'arl', 'colpensiones'], src: ['CP-48-49'] },
  { id: 'minimo_vital', label: 'Mínimo vital', words: ['mínimo vital', 'minimo vital', 'sin ingresos', 'no tengo con qué', 'salario', 'mesadas', 'pago de incapacidad'], src: [] },
  { id: 'peticion', label: 'Petición', words: ['derecho de petición', 'derecho de peticion', 'no me respond', 'no han respondido', 'sin respuesta'], src: ['CP-23', 'L1755-2015-ART14'] },
  { id: 'debido_proceso', label: 'Debido proceso', words: ['debido proceso', 'sin notificar', 'no me notificaron', 'sanción', 'sancion', 'proceso disciplinario', 'sin defensa'], src: ['CP-29'] },
  { id: 'habeas_data', label: 'Hábeas data', words: ['datacrédito', 'datacredito', 'reporte negativo', 'centrales de riesgo', 'datos personales'], src: ['L1581-2012'] },
  { id: 'educacion', label: 'Educación', words: ['colegio', 'universidad', 'matrícula', 'matricula', 'educación', 'educacion', 'cupo escolar'], src: [] },
  { id: 'trabajo', label: 'Trabajo / estabilidad laboral reforzada', words: ['despido', 'embarazada', 'fuero', 'estabilidad', 'discapacidad'], src: [] },
  { id: 'igualdad', label: 'Igualdad', words: ['discrimina', 'igualdad', 'trato diferente'], src: [] },
];

function monthsBetween(a, b) {
  const d1 = new Date(a), d2 = new Date(b);
  return (d2 - d1) / (30.44 * 864e5);
}

function analyze(input) {
  const text = `${input.hechos} ${input.pretensiones || ''}`.toLowerCase();
  const derechos = RIGHTS.filter((r) => r.words.some((w) => text.includes(w)));
  const fundamentos = new Set(['CP-86', 'D2591-1991', 'D2591-1991-ART14', 'D2591-1991-ART10', 'D2591-1991-ART6', 'D2591-1991-ART37']);
  derechos.forEach((d) => d.src.forEach((s) => fundamentos.add(s)));
  const alertas = [];
  const riesgos = [];

  // Legitimación por activa
  let activa = 'El accionante actúa en nombre propio como titular de los derechos.';
  if (input.actua_como === 'agente_oficioso') {
    activa = 'Actuación como agente oficioso: debe manifestarse y acreditarse que el titular no está en condiciones de promover su propia defensa.';
    alertas.push('Agencia oficiosa: verificar y exponer en el escrito por qué el titular no puede actuar directamente.');
  } else if (input.actua_como === 'representante') {
    activa = 'Actuación por medio de representante: anexar poder o prueba de la representación (p. ej. padre o madre de menor, representante legal).';
  }
  // Legitimación por pasiva
  let pasiva = 'Accionado: autoridad pública.';
  if (input.accionado_tipo === 'particular') {
    pasiva = 'Accionado: particular. Procede solo en los casos del art. 42 del Decreto 2591 de 1991 (p. ej. prestadores de servicios públicos como salud o educación, subordinación o indefensión).';
    fundamentos.add('D2591-1991-ART42');
    alertas.push('Tutela contra particular: confirmar el supuesto de procedencia del art. 42 del Decreto 2591 de 1991.');
  }
  // Subsidiariedad
  let subsidiariedad = 'Pendiente de valorar por el abogado.';
  if (input.otro_medio_judicial === 'si') {
    subsidiariedad = 'Existe otro medio de defensa judicial: la tutela solo procedería como mecanismo transitorio para evitar un perjuicio irremediable, o si el otro medio no es idóneo ni eficaz en el caso concreto.';
    riesgos.push('Riesgo de improcedencia por subsidiariedad.');
  } else if (input.otro_medio_judicial === 'no') {
    subsidiariedad = 'Según la información del cliente, no existe otro medio de defensa judicial idóneo y eficaz.';
  }
  if (derechos.some((d) => d.id === 'peticion') && !input.peticion_previa) {
    alertas.push('Si se alega vulneración del derecho de petición, debe acreditarse la petición radicada y el vencimiento del término de respuesta.');
  }
  // Inmediatez
  let inmediatez = 'Indique la fecha de la última actuación u omisión vulneradora.';
  if (input.fecha_vulneracion) {
    const m = monthsBetween(input.fecha_vulneracion, todayIso());
    fundamentos.add('CCONST-SU961-1999');
    if (m > 6) {
      inmediatez = `Han transcurrido aproximadamente ${Math.round(m)} meses desde la vulneración. Debe justificarse la razonabilidad del plazo o la permanencia/actualidad de la vulneración.`;
      riesgos.push('Riesgo de improcedencia por inmediatez: plazo superior a seis meses (criterio orientador de la jurisprudencia, no regla fija).');
    } else {
      inmediatez = `Han transcurrido aproximadamente ${Math.max(0, Math.round(m))} mes(es) desde la vulneración: plazo en principio razonable.`;
    }
  }
  const urgente = Boolean(input.urgente) || /(cirug|quimioterap|urgent|riesgo de muerte|c[aá]ncer|sin medicamento)/.test(text);
  if (urgente) fundamentos.add('D2591-1991-ART7');
  if (!derechos.length) alertas.push('No fue posible identificar automáticamente los derechos fundamentales. El abogado debe precisarlos.');
  if (input.tutela_previa === 'si') riesgos.push('Existe tutela previa: riesgo de temeridad. Verificar identidad de hechos, partes y pretensiones.');

  // No recomendar la tutela automáticamente: si hay causales claras de improcedencia, se ofrecen alternativas.
  const alternativas = [];
  let recomendacion = riesgos.length ? 'presentar_con_riesgos' : 'presentar';
  if ((input.otro_medio_judicial === 'si' && !urgente) || input.tutela_previa === 'si') recomendacion = 'no_recomendada';
  if (derechos.some((d) => d.id === 'peticion') && !input.peticion_previa) {
    alternativas.push('Presentar primero un derecho de petición y esperar el término de respuesta.');
  }
  if (input.otro_medio_judicial === 'si') alternativas.push('Acudir al mecanismo judicial ordinario disponible, con asesoría de una abogada.');
  if (derechos.some((d) => d.id === 'salud')) alternativas.push('Presentar queja o reclamo ante la EPS y, si no responde, ante la Superintendencia Nacional de Salud.');
  if (recomendacion !== 'presentar') alternativas.push('Contratar una consulta con abogada (Nivel 3) para definir la estrategia.');

  const procedencia = riesgos.length === 0 ? 'Procedencia preliminar favorable (sujeta a revisión del abogado).'
    : 'Procedencia con riesgos que el abogado debe valorar antes de presentar la acción.';
  return {
    derechos: derechos.map((d) => d.label), legitimacion_activa: activa, legitimacion_pasiva: pasiva,
    subsidiariedad, inmediatez, medida_provisional_sugerida: urgente, procedencia, riesgos, alertas,
    fundamentos: [...fundamentos],
    escalar_urgente: urgente,
    recomendacion, alternativas,
  };
}

function templateDraft(input, a) {
  const n = (s) => String(s || '').split(/\n+/).filter(Boolean).map((h, i) => `${i + 1}. ${h.trim()}`).join('\n');
  return `Señor(a)
JUEZ (REPARTO)
${input.ciudad || '[Ciudad]'}
E. S. D.

REFERENCIA: ACCIÓN DE TUTELA
ACCIONANTE: ${input.nombre || '[Nombre]'}${input.actua_como === 'agente_oficioso' ? ` como agente oficioso de ${input.titular || '[titular]'}` : ''}
ACCIONADO: ${input.accionado || '[Entidad o particular accionado]'}
DERECHOS INVOCADOS: ${a.derechos.length ? a.derechos.join(', ') : '[Derechos fundamentales]'}

${input.nombre || '[Nombre]'}, identificado(a) con ${input.documento || '[documento]'}, actuando ${input.actua_como === 'agente_oficioso' ? 'como agente oficioso' : input.actua_como === 'representante' ? 'como representante' : 'en nombre propio'}, interpongo ACCIÓN DE TUTELA conforme al artículo 86 de la Constitución Política y el Decreto 2591 de 1991, contra ${input.accionado || '[accionado]'}, por los siguientes:

I. HECHOS

${n(input.hechos) || '[Hechos en orden cronológico]'}

II. DERECHOS FUNDAMENTALES VULNERADOS O AMENAZADOS

${a.derechos.length ? a.derechos.map((d, i) => `${i + 1}. Derecho a la ${d.toLowerCase()}.`).join('\n') : '[Precisar]'}

III. PROCEDENCIA DE LA ACCIÓN

1. Legitimación en la causa por activa: ${a.legitimacion_activa}
2. Legitimación en la causa por pasiva: ${a.legitimacion_pasiva}
3. Subsidiariedad: ${a.subsidiariedad}
4. Inmediatez: ${a.inmediatez}

IV. FUNDAMENTOS DE DERECHO

La acción de tutela, consagrada en el artículo 86 de la Constitución Política y reglamentada por el Decreto 2591 de 1991, permite a toda persona reclamar ante los jueces la protección inmediata de sus derechos fundamentales cuando resulten vulnerados o amenazados por la acción u omisión de cualquier autoridad pública o, en los casos previstos, de particulares.
[El abogado debe desarrollar aquí el fundamento específico de cada derecho, con la jurisprudencia verificada de la biblioteca.]

V. PRETENSIONES

${n(input.pretensiones) || '1. Tutelar los derechos fundamentales invocados.\n2. Ordenar al accionado que, en el término de cuarenta y ocho (48) horas, [acción concreta].'}
${a.medida_provisional_sugerida ? `
VI. SOLICITUD DE MEDIDA PROVISIONAL

Con fundamento en el artículo 7 del Decreto 2591 de 1991, solicito ordenar de manera inmediata ${input.medida_provisional || '[medida concreta]'}, por cuanto ${input.urgencia_motivo || '[exponer la urgencia y el perjuicio que se causaría de no adoptarse]'}.
` : ''}
VII. PRUEBAS

${n((input.pruebas || []).join('\n')) || '1. [Relacionar pruebas documentales]'}

VIII. JURAMENTO

Bajo la gravedad del juramento manifiesto que no he presentado otra acción de tutela respecto de los mismos hechos y derechos (art. 37 del Decreto 2591 de 1991).

IX. ANEXOS

1. Los documentos relacionados como pruebas.
2. Copia del documento de identidad.

X. NOTIFICACIONES

Accionante: ${input.direccion_notificacion || '[dirección y correo electrónico]'}
Accionado: ${input.direccion_accionado || '[dirección y correo de notificaciones judiciales]'}

Atentamente,


_____________________________
${input.nombre || '[Nombre]'}
${input.documento || '[Documento]'}`;
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    cuerpo: { type: 'string' },
    fuentes_usadas: { type: 'array', items: { type: 'string' } },
    observaciones_para_abogado: { type: 'array', items: { type: 'string' } },
  },
  required: ['cuerpo', 'fuentes_usadas', 'observaciones_para_abogado'],
};

async function draft(input) {
  const a = analyze(input);
  let body, ids = a.fundamentos, notes = [], generator = 'plantilla';
  if (ai.aiEnabled()) {
    try {
      const lib = librarySubset(['tutela', 'peticion', 'salud', 'seguridad_social', 'datos', 'subsidiariedad', 'inmediatez', 'medidas', 'legitimacion', 'particulares', 'juramento']);
      const out = await ai.askJSON({
        agent: 'tutela',
        effort: 'high',
        system: `Usted es el AGENTE ESPECIALISTA EN ACCIONES DE TUTELA. Con base en el ANÁLISIS DE PROCEDENCIA y los DATOS, redacte el escrito de tutela completo: encabezado, partes, hechos numerados y cronológicos, derechos vulnerados, procedencia (legitimación activa y pasiva, subsidiariedad, inmediatez), fundamentos de derecho, pretensiones concretas, medida provisional (solo si el análisis la sugiere), pruebas, juramento (art. 37 Decreto 2591 de 1991), anexos y notificaciones.
Use exclusivamente fuentes de la BIBLIOTECA. No cite ninguna sentencia que no esté en ella.
BIBLIOTECA: ${JSON.stringify(lib)}`,
        user: `ANÁLISIS: ${JSON.stringify(a)}\n\nDATOS: ${JSON.stringify(input)}`,
        schema: SCHEMA,
      });
      body = out.cuerpo; ids = [...new Set([...a.fundamentos, ...out.fuentes_usadas])]; notes = out.observaciones_para_abogado; generator = 'ia';
    } catch (e) { body = null; }
  }
  if (!body) { body = templateDraft(input, a); ai.logTemplateRun('tutela', a.escalar_urgente); }
  const g = guard(body);
  const r = resolveIds(ids);
  return { analysis: a, body: g.text, citations: r.citations, warnings: [...a.riesgos, ...a.alertas, ...notes, ...g.warnings, ...r.warnings], generator };
}

module.exports = { analyze, draft };
