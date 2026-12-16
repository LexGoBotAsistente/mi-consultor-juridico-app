'use strict';
// AGENTE 14 — TRÁMITES NOTARIALES.
// Entrega la lista de requisitos y documentos del trámite y un borrador de minuta.
// No cobra ni estima derechos notariales (los fija la autoridad competente) y no
// reemplaza la calificación que hace el notario.
const ai = require('../ai');
const { guard, resolveIds } = require('./citations');

const COMMON_NOTE = 'Los derechos notariales e impuestos los fija la autoridad competente y se pagan directamente en la notaría; esta plataforma no los cobra ni los estima. El notario califica el trámite y puede pedir documentos adicionales.';

const TRAMITES = {
  poder_especial: {
    label: 'Poder especial', riesgo: 'bajo', fuentes: ['D960-1970'],
    requisitos: ['Identificar al poderdante y al apoderado.', 'Determinar con precisión el asunto y las facultades que se otorgan.', 'Firmar ante notario para presentación personal o reconocimiento, cuando el trámite lo exija.'],
    documentos: ['Documento de identidad del poderdante', 'Datos completos del apoderado'],
  },
  declaracion_extraproceso: {
    label: 'Declaración extraproceso (extrajuicio)', riesgo: 'bajo', fuentes: ['D960-1970'],
    requisitos: ['El declarante comparece personalmente ante notario.', 'Declara bajo la gravedad del juramento hechos que le constan.', 'Debe indicarse para qué entidad o finalidad se requiere.'],
    documentos: ['Documento de identidad del declarante'],
  },
  union_marital: {
    label: 'Declaración de unión marital de hecho', riesgo: 'medio', fuentes: ['L979-2005', 'L54-1990', 'D960-1970'],
    requisitos: ['Ambos compañeros comparecen de mutuo acuerdo.', 'Indican la fecha de inicio de la convivencia.', 'Declaran que no existe impedimento legal.'],
    documentos: ['Documentos de identidad', 'Registros civiles de nacimiento', 'Declaraciones de testigos si la notaría las pide'],
  },
  divorcio_mutuo_acuerdo: {
    label: 'Divorcio de mutuo acuerdo ante notario', riesgo: 'alto', fuentes: ['L962-2005-ART34', 'D960-1970'],
    requisitos: ['Acuerdo total de los cónyuges sobre el divorcio.', 'Actuación por medio de abogado.', 'Si hay hijos menores, acuerdo sobre custodia, visitas y alimentos, y concepto del defensor de familia.', 'Acuerdo sobre la liquidación de la sociedad conyugal o su trámite posterior.'],
    documentos: ['Registro civil de matrimonio', 'Registros civiles de nacimiento de los hijos', 'Poder al abogado', 'Acuerdo escrito'],
  },
  sucesion_notarial: {
    label: 'Sucesión ante notario', riesgo: 'alto', fuentes: ['D902-1988', 'CC-1045'],
    requisitos: ['Todos los herederos son capaces o están debidamente representados y actúan de común acuerdo.', 'Actuación por medio de abogado.', 'Inventario y avalúo de bienes y deudas.', 'Publicación del edicto y trámites que exige la notaría.'],
    documentos: ['Registro civil de defunción', 'Registros civiles que prueban el parentesco', 'Certificados de tradición y libertad', 'Poder al abogado', 'Inventario de bienes y deudas'],
  },
  cambio_nombre: {
    label: 'Cambio de nombre', riesgo: 'medio', fuentes: ['D999-1988', 'D960-1970'],
    requisitos: ['Escritura pública ante notario con el nuevo nombre.', 'Posterior corrección en el registro civil de nacimiento y en los documentos de identidad.'],
    documentos: ['Registro civil de nacimiento', 'Documento de identidad'],
  },
  compraventa_inmueble: {
    label: 'Escritura de compraventa de inmueble', riesgo: 'alto', fuentes: ['L1579-2012', 'D960-1970', 'CC-1611'],
    requisitos: ['Estudio de títulos previo.', 'Paz y salvos que exija la notaría.', 'Otorgamiento de la escritura y registro en la Oficina de Registro de Instrumentos Públicos.'],
    documentos: ['Certificado de tradición y libertad', 'Escritura anterior', 'Documentos de identidad', 'Paz y salvo de impuesto predial y de administración'],
  },
};

const ph = (v, label) => (v ? v : `[${label}]`);

function minuta(t, i) {
  const firma = `\n\n_____________________________\n${ph(i.nombre, 'nombre')}\n${ph(i.documento, 'documento')}`;
  if (t === 'poder_especial') {
    return `Señor(a)\n${ph(i.dirigido_a, 'autoridad, entidad o persona ante quien obra el poder')}\nE. S. D.\n\n${ph(i.nombre, 'nombre del poderdante')}, mayor de edad, identificado(a) con ${ph(i.documento, 'documento')}, domiciliado(a) en ${ph(i.ciudad, 'ciudad')}, confiero PODER ESPECIAL, amplio y suficiente a ${ph(i.apoderado_nombre, 'nombre del apoderado')}, identificado(a) con ${ph(i.apoderado_documento, 'documento del apoderado')}, para que en mi nombre y representación ${ph(i.asunto, 'asunto concreto del poder')}.\n\nMi apoderado(a) queda facultado(a) para ${ph(i.facultades, 'facultades expresas: recibir, firmar, radicar, etc.')}.\n\nAtentamente,${firma}\n\nAcepto,\n\n_____________________________\n${ph(i.apoderado_nombre, 'apoderado')}\n${ph(i.apoderado_documento, 'documento')}`;
  }
  if (t === 'declaracion_extraproceso') {
    const hechos = String(i.hechos || '').split(/\n+/).filter(Boolean).map((h, k) => `${k + 1}. ${h.trim()}`).join('\n') || '[Hechos que declara]';
    return `DECLARACIÓN EXTRAPROCESO\n\nEn ${ph(i.ciudad, 'ciudad')}, ante el Notario ${ph(i.notaria, 'número de la notaría')}, compareció ${ph(i.nombre, 'nombre del declarante')}, identificado(a) con ${ph(i.documento, 'documento')}, quien bajo la gravedad del juramento declara:\n\n${hechos}\n\nEsta declaración se rinde con destino a ${ph(i.asunto, 'entidad o finalidad')}.${firma}`;
  }
  // Minuta base: estructura con los puntos que la abogada y la notaría deben completar.
  const T = TRAMITES[t];
  return `MINUTA BASE — ${T.label.toUpperCase()}\n\nCompareciente(s): ${ph(i.nombre, 'nombre')} (${ph(i.documento, 'documento')})${i.otros_comparecientes ? `; ${i.otros_comparecientes}` : ''}.\nNotaría: ${ph(i.notaria, 'notaría')} de ${ph(i.ciudad, 'ciudad')}.\n\nPRIMERO. Objeto: ${T.label}.\nSEGUNDO. Antecedentes: ${ph(i.hechos, 'antecedentes del trámite')}.\nTERCERO. Declaraciones de los comparecientes: [declaraciones que exige el trámite].\nCUARTO. Documentos que se protocolizan: ${T.documentos.join('; ')}.\n\nEsta minuta es un borrador base: debe completarla y revisarla una abogada antes de presentarla a la notaría.`;
}

async function draft(input) {
  const t = TRAMITES[input.tramite] ? input.tramite : 'poder_especial';
  const T = TRAMITES[t];
  let mBody = null, notes = [], generator = 'plantilla';
  if (ai.aiEnabled() && !['poder_especial', 'declaracion_extraproceso'].includes(t)) {
    try {
      const out = await ai.askJSON({
        agent: 'redactor_notarial', effort: 'medium',
        system: `Usted es el AGENTE DE TRÁMITES NOTARIALES (agente 14). Redacte una minuta base para "${T.label}" con [corchetes] para datos faltantes. No cite normas. No estime derechos notariales.`,
        user: JSON.stringify(input),
        schema: { type: 'object', additionalProperties: false, properties: { minuta: { type: 'string' }, observaciones_para_abogado: { type: 'array', items: { type: 'string' } } }, required: ['minuta', 'observaciones_para_abogado'] },
      });
      mBody = out.minuta; notes = out.observaciones_para_abogado; generator = 'ia';
    } catch { mBody = null; }
  }
  if (!mBody) { mBody = minuta(t, input); ai.logTemplateRun('redactor_notarial'); }
  const r = resolveIds(T.fuentes);
  const body = `TRÁMITE NOTARIAL: ${T.label.toUpperCase()}

I. REQUISITOS

${T.requisitos.map((x, k) => `${k + 1}. ${x}`).join('\n')}

II. DOCUMENTOS QUE DEBE LLEVAR

${T.documentos.map((x, k) => `${k + 1}. ${x}`).join('\n')}

III. MINUTA

${mBody}

IV. NOTA

${COMMON_NOTE}`;
  const g = guard(body);
  return {
    analysis: { tipo: 'notarial', tramite: t, tramite_label: T.label, procede: true, riesgo_minimo: T.riesgo, requiere_abogado: ['divorcio_mutuo_acuerdo', 'sucesion_notarial'].includes(t) },
    body: g.text, citations: r.citations, warnings: [...notes, ...g.warnings, ...r.warnings], generator,
  };
}

module.exports = { draft, TRAMITES, COMMON_NOTE };
