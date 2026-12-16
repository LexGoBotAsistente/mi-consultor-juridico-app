'use strict';
// AGENTE REDACTOR DE RECURSOS.
// Distingue recursos administrativos (Ley 1437 de 2011) y judiciales (Ley 1564 de 2012),
// verifica procedencia y oportunidad, y advierte sobre términos. Los términos son
// estimados en días hábiles y SIEMPRE deben ser confirmados por la abogada.
const ai = require('../ai');
const { guard, resolveIds, librarySubset } = require('./citations');
const { addBusinessDays, todayIso } = require('../calendar-co');

const RULES = {
  administrativo: {
    reposicion: { label: 'Recurso de reposición', days: 10, ante: 'el mismo funcionario que expidió la decisión', src: ['L1437-2011-ART74', 'L1437-2011-ART76', 'L1437-2011-ART77'] },
    apelacion: { label: 'Recurso de apelación', days: 10, ante: 'el inmediato superior administrativo, presentado ante quien expidió la decisión', src: ['L1437-2011-ART74', 'L1437-2011-ART76', 'L1437-2011-ART77'] },
    reposicion_apelacion: { label: 'Recurso de reposición y en subsidio de apelación', days: 10, ante: 'quien expidió la decisión; la apelación la resuelve el inmediato superior', src: ['L1437-2011-ART74', 'L1437-2011-ART76', 'L1437-2011-ART77'] },
    queja: { label: 'Recurso de queja', days: 5, ante: 'el superior del funcionario que rechazó la apelación', src: ['L1437-2011-ART74'] },
  },
  judicial: {
    reposicion: { label: 'Recurso de reposición', days: 3, ante: 'el mismo juez que dictó el auto', src: ['L1564-2012-ART318'] },
    apelacion: { label: 'Recurso de apelación', days: 3, ante: 'el juez que dictó la providencia, para que lo conceda ante el superior', src: ['L1564-2012-ART321', 'L1564-2012-ART322'] },
  },
};

// Actos contra los que no procede recurso administrativo (art. 75 Ley 1437 de 2011).
const NON_APPEALABLE = { general: 'acto de carácter general', tramite: 'acto de trámite', preparatorio: 'acto preparatorio', ejecucion: 'acto de ejecución' };

function analyze(input) {
  const via = input.via === 'judicial' ? 'judicial' : 'administrativo';
  const tipo = RULES[via][input.recurso] ? input.recurso : (via === 'administrativo' ? 'reposicion_apelacion' : 'reposicion');
  const rule = RULES[via][tipo];
  const alertas = [], riesgos = [];
  let procede = true;
  const fundamentos = new Set(via === 'administrativo' ? ['L1437-2011', ...rule.src] : ['L1564-2012', ...rule.src]);

  if (via === 'administrativo' && NON_APPEALABLE[input.acto_tipo]) {
    procede = false; fundamentos.add('L1437-2011-ART75');
    riesgos.push(`Contra un ${NON_APPEALABLE[input.acto_tipo]} no procede recurso, salvo norma expresa. Evaluar otra vía con la abogada.`);
  }
  if (via === 'judicial') {
    riesgos.push('Recurso judicial: la oportunidad es muy corta y en muchos procesos se requiere actuar por medio de abogada (derecho de postulación). Revisión profesional obligatoria.');
    if (input.audiencia) alertas.push('Si la providencia se dictó en audiencia, el recurso debía interponerse en la misma audiencia.');
  }
  let vence = null, dias_restantes = null, en_termino = null;
  if (input.fecha_notificacion) {
    vence = addBusinessDays(input.fecha_notificacion, rule.days);
    const hoy = todayIso();
    en_termino = hoy <= vence;
    dias_restantes = Math.round((new Date(vence) - new Date(hoy)) / 864e5);
    if (!en_termino) { procede = false; riesgos.push(`El término estimado venció el ${vence}. El recurso podría ser rechazado por extemporáneo.`); }
    else if (dias_restantes <= 3) riesgos.push(`El término estimado vence el ${vence}: quedan muy pocos días.`);
  } else alertas.push('Falta la fecha de notificación: sin ella no se puede calcular el término.');
  if (!input.inconformidad) alertas.push('Faltan los motivos concretos de inconformidad: son requisito del recurso.');
  if (input.via === 'judicial' && input.recurso === 'queja') alertas.push('El recurso de queja judicial no está automatizado: requiere a la abogada.');
  alertas.push(`Término estimado: ${rule.days} días hábiles desde la notificación (excluye fines de semana y festivos). Debe confirmarlo la abogada según el procedimiento especial aplicable.`);
  alertas.push('Presentar el recurso fuera de término, ante autoridad equivocada o sin sustentar puede hacer que se rechace y que la decisión quede en firme.');
  return { via, tipo, tipo_label: rule.label, ante: rule.ante, termino_dias_habiles: rule.days, vencimiento_estimado: vence, dias_restantes, en_termino, procede, riesgos, alertas, fundamentos: [...fundamentos] };
}

function templateDraft(input, a) {
  const n = (s) => String(s || '').split(/\n+/).filter(Boolean).map((h, i) => `${i + 1}. ${h.trim()}`).join('\n');
  const law = a.via === 'administrativo' ? 'los artículos 74 y siguientes de la Ley 1437 de 2011' : 'la Ley 1564 de 2012 (Código General del Proceso)';
  return `${input.ciudad || '[Ciudad]'}, [fecha]

Señores
${input.autoridad || '[AUTORIDAD QUE EXPIDIÓ LA DECISIÓN]'}
E. S. D.

REFERENCIA: ${a.tipo_label.toUpperCase()} contra ${input.acto || '[número y fecha de la decisión]'}
${input.radicado ? `Radicado: ${input.radicado}\n` : ''}
${input.nombre || '[Nombre completo]'}, identificado(a) con ${input.documento || '[documento]'}, ${input.calidad || 'en mi calidad de interesado(a)'}, dentro del término legal, interpongo ${a.tipo_label.toLowerCase()} contra la decisión de la referencia, notificada el ${input.fecha_notificacion || '[fecha de notificación]'}, con fundamento en ${law}, por las siguientes razones:

I. DECISIÓN QUE SE CONTROVIERTE

${input.acto || '[Identificación de la decisión]'}${input.resumen_decision ? `: ${input.resumen_decision}` : ''}

II. HECHOS

${n(input.hechos) || '[Hechos]'}

III. MOTIVOS DE INCONFORMIDAD

${n(input.inconformidad) || '[Motivos concretos de inconformidad]'}

IV. SOLICITUD

${n(input.solicitud) || '1. Que se revoque la decisión recurrida.'}

V. PRUEBAS

${(input.pruebas && input.pruebas.length ? input.pruebas : ['[Pruebas que se aportan o solicitan]']).map((x, i) => `${i + 1}. ${x}`).join('\n')}

VI. NOTIFICACIONES

Recibiré notificaciones en: ${input.direccion_notificacion || '[dirección y correo electrónico]'}.

Atentamente,


_____________________________
${input.nombre || '[Nombre]'}
${input.documento || '[Documento]'}`;
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { cuerpo: { type: 'string' }, fuentes_usadas: { type: 'array', items: { type: 'string' } }, observaciones_para_abogado: { type: 'array', items: { type: 'string' } } },
  required: ['cuerpo', 'fuentes_usadas', 'observaciones_para_abogado'],
};

async function draft(input) {
  const a = analyze(input);
  let body, ids = a.fundamentos, notes = [], generator = 'plantilla';
  if (ai.aiEnabled()) {
    try {
      const lib = librarySubset([a.via === 'administrativo' ? 'administrativo' : 'judicial']);
      const out = await ai.askJSON({
        agent: 'recursos', effort: 'high',
        system: `Usted es el AGENTE REDACTOR DE RECURSOS. Redacte el ${a.tipo_label} completo: encabezado, referencia, identificación, decisión recurrida, hechos, motivos concretos de inconformidad, solicitud, pruebas y notificaciones. Use solo fuentes de la BIBLIOTECA.
BIBLIOTECA: ${JSON.stringify(lib)}`,
        user: `ANÁLISIS: ${JSON.stringify(a)}\n\nDATOS: ${JSON.stringify(input)}`,
        schema: SCHEMA,
      });
      body = out.cuerpo; ids = [...new Set([...a.fundamentos, ...out.fuentes_usadas])]; notes = out.observaciones_para_abogado; generator = 'ia';
    } catch { body = null; }
  }
  if (!body) { body = templateDraft(input, a); ai.logTemplateRun('recursos', a.via === 'judicial'); }
  const g = guard(body);
  const r = resolveIds(ids);
  return { analysis: a, body: g.text, citations: r.citations, warnings: [...a.riesgos, ...a.alertas, ...notes, ...g.warnings, ...r.warnings], generator };
}

module.exports = { analyze, draft, RULES };
