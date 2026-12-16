'use strict';
// AGENTE 13 — REDACTOR DE CONTRATOS Y ACUERDOS.
// Dos modos:
//  - elaborar: borrador de contrato a partir de plantillas por tipo.
//  - revisar: concepto de revisión con hallazgos por cláusula (detector de riesgos).
// Todo resultado es un BORRADOR: la abogada revisa y aprueba. No cita normas fuera
// de la biblioteca y no promete resultados.
const ai = require('../ai');
const { guard, resolveIds } = require('./citations');

const TYPES = {
  arrendamiento_vivienda: { label: 'Contrato de arrendamiento de vivienda urbana', a: 'ARRENDADOR', b: 'ARRENDATARIO', fuentes: ['L820-2003', 'CC-1602'], riesgo: 'medio' },
  prestacion_servicios: { label: 'Contrato de prestación de servicios', a: 'CONTRATANTE', b: 'CONTRATISTA', fuentes: ['CC-1495', 'CC-1502', 'CC-1602'], riesgo: 'medio' },
  compraventa_mueble: { label: 'Contrato de compraventa de bien mueble', a: 'VENDEDOR', b: 'COMPRADOR', fuentes: ['CC-1495', 'CC-1502', 'CC-1602'], riesgo: 'medio' },
  confidencialidad: { label: 'Acuerdo de confidencialidad', a: 'PARTE REVELADORA', b: 'PARTE RECEPTORA', fuentes: ['CC-1602'], riesgo: 'medio' },
  promesa_compraventa: { label: 'Promesa de compraventa de inmueble', a: 'PROMITENTE VENDEDOR', b: 'PROMITENTE COMPRADOR', fuentes: ['CC-1611', 'L1579-2012'], riesgo: 'alto' },
  otro: { label: 'Contrato', a: 'PARTE 1', b: 'PARTE 2', fuentes: ['CC-1495', 'CC-1502', 'CC-1602'], riesgo: 'medio' },
};

const n = (s) => String(s || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
const ph = (v, label) => (v ? v : `[${label}]`);

function specificClauses(type, i) {
  switch (type) {
    case 'arrendamiento_vivienda': return [
      ['DESTINACIÓN', `El inmueble ubicado en ${ph(i.inmueble, 'dirección y matrícula inmobiliaria del inmueble')} se destinará exclusivamente a vivienda del ARRENDATARIO y su núcleo familiar.`],
      ['CANON Y REAJUSTE', `El canon mensual es de ${ph(i.valor, 'valor del canon')}, pagadero ${ph(i.forma_pago, 'forma y fecha de pago')}. Su reajuste se hará en los términos y límites que permita la ley aplicable.`],
      ['SERVICIOS PÚBLICOS', 'El pago de los servicios públicos domiciliarios corresponde al ARRENDATARIO durante la tenencia, salvo pacto distinto que conste por escrito.'],
      ['ENTREGA Y RESTITUCIÓN', 'El inmueble se entrega según inventario anexo y se restituirá en el mismo estado, salvo el deterioro por uso normal.'],
    ];
    case 'prestacion_servicios': return [
      ['AUTONOMÍA', 'El CONTRATISTA ejecutará los servicios con autonomía técnica y administrativa, sin subordinación. Este contrato no genera relación laboral.'],
      ['HONORARIOS', `Como contraprestación se pagarán ${ph(i.valor, 'valor de los honorarios')}, ${ph(i.forma_pago, 'forma de pago')}, previa presentación de la cuenta de cobro o factura.`],
      ['ENTREGABLES', `El CONTRATISTA entregará: ${ph(i.entregables || i.objeto, 'entregables')}.`],
    ];
    case 'compraventa_mueble': return [
      ['PRECIO', `El precio es de ${ph(i.valor, 'precio')}, pagadero ${ph(i.forma_pago, 'forma de pago')}.`],
      ['ENTREGA', `El VENDEDOR entregará el bien ${ph(i.lugar_entrega, 'lugar y fecha de entrega')}, libre de gravámenes, embargos y limitaciones.`],
      ['SANEAMIENTO', 'El VENDEDOR responde por el saneamiento por evicción y por vicios ocultos en los términos de la ley.'],
    ];
    case 'confidencialidad': return [
      ['INFORMACIÓN CONFIDENCIAL', 'Es confidencial toda información técnica, comercial, financiera o personal que la PARTE REVELADORA entregue a la PARTE RECEPTORA con ocasión de este acuerdo y que no sea de dominio público.'],
      ['OBLIGACIONES DE LA PARTE RECEPTORA', 'Usar la información solo para el propósito descrito, no divulgarla a terceros sin autorización escrita y devolverla o destruirla al terminar.'],
      ['DATOS PERSONALES', 'Si la información incluye datos personales, las partes los tratarán conforme a la ley de protección de datos personales.'],
      ['DURACIÓN DE LA CONFIDENCIALIDAD', `La obligación de confidencialidad se mantendrá por ${ph(i.plazo, 'plazo de la confidencialidad')} después de terminado el acuerdo.`],
    ];
    case 'promesa_compraventa': return [
      ['INMUEBLE PROMETIDO', `Inmueble ubicado en ${ph(i.inmueble, 'dirección, matrícula inmobiliaria y linderos')}.`],
      ['PRECIO Y FORMA DE PAGO', `El precio es de ${ph(i.valor, 'precio')}, pagadero ${ph(i.forma_pago, 'forma de pago')}.`],
      ['ÉPOCA DE CELEBRACIÓN DEL CONTRATO PROMETIDO', `La escritura pública de compraventa se otorgará el ${ph(i.fecha_escritura, 'fecha')} a las ${ph(i.hora_escritura, 'hora')} en la ${ph(i.notaria, 'notaría')}.`],
      ['ESTADO JURÍDICO', 'El PROMITENTE VENDEDOR declara que el inmueble está libre de gravámenes, embargos, pleitos pendientes y limitaciones al dominio, lo que se verificará con el certificado de tradición y libertad y un estudio de títulos.'],
    ];
    default: return [['CONDICIONES', ph(i.condiciones, 'condiciones del contrato')]];
  }
}

function draftContract(i) {
  const T = TYPES[i.tipo_contrato] || TYPES.otro;
  const clauses = [
    ['OBJETO', ph(i.objeto, 'objeto del contrato')],
    ...specificClauses(i.tipo_contrato, i),
    ['DURACIÓN', `${ph(i.plazo, 'plazo o duración')}${i.fecha_inicio ? `, contado a partir del ${i.fecha_inicio}` : ''}.`],
    ['OBLIGACIONES DE LAS PARTES', `Además de las previstas en la ley, las partes se obligan a: ${n(i.obligaciones).join('; ') || 'cumplir de buena fe lo pactado en este contrato'}.`],
    ...(i.condiciones && i.tipo_contrato !== 'otro' ? [['CONDICIONES ESPECIALES', n(i.condiciones).join(' ')]] : []),
    ['TERMINACIÓN', 'El contrato terminará por el vencimiento del plazo, por mutuo acuerdo o por incumplimiento de cualquiera de las partes, previo aviso escrito.'],
    ['SOLUCIÓN DE CONTROVERSIAS', 'Las diferencias se intentarán resolver primero mediante arreglo directo entre las partes. Si no se logra un acuerdo, podrán acudir a los mecanismos y autoridades que la ley prevea.'],
    ['NOTIFICACIONES', `${T.a}: ${ph(i.parte_a_direccion, 'dirección y correo')}. ${T.b}: ${ph(i.parte_b_direccion, 'dirección y correo')}.`],
  ];
  const ley = T.fuentes.includes('L820-2003') ? '\n\nEste contrato se rige por la Ley 820 de 2003 y las demás normas aplicables.' : '';
  return `${T.label.toUpperCase()}

PARTES

${T.a}: ${ph(i.parte_a_nombre, 'nombre completo')}, identificado(a) con ${ph(i.parte_a_documento, 'documento')}.
${T.b}: ${ph(i.parte_b_nombre, 'nombre completo')}, identificado(a) con ${ph(i.parte_b_documento, 'documento')}.

Las partes celebran el presente contrato, que se regirá por las siguientes cláusulas:

${clauses.map(([t, c], k) => `CLÁUSULA ${k + 1}. ${t}. ${c}`).join('\n\n')}${ley}

En constancia se firma en ${ph(i.ciudad, 'ciudad')}, el [fecha], en dos ejemplares del mismo tenor.

FIRMAS


_____________________________            _____________________________
${T.a}                                   ${T.b}
${ph(i.parte_a_nombre, 'nombre')}                     ${ph(i.parte_b_nombre, 'nombre')}`;
}

// ---------- Revisión: detector de cláusulas de riesgo ----------
const rx = (s) => new RegExp(s, 'i');
const CLAUSE_RULES = [
  { re: rx('(cl[aá]usula penal|penalidad|multa)'), sev: 'medio', msg: 'Cláusula penal o multa.', rec: 'Verificar que el monto sea proporcional y que no se acumule con la indemnización sin pacto expreso.' },
  { re: rx('renunci[ao] a (los |cualquier |todo |toda )?(requerimientos|reclamo|reclamaci[oó]n|derecho|acci[oó]n)'), sev: 'alto', msg: 'Renuncia anticipada a derechos o reclamaciones.', rec: 'Las renuncias anticipadas pueden ser ineficaces o abusivas; la abogada debe evaluar si se eliminan.' },
  { re: rx('(exime|exonera|no ser[aá] responsable|sin responsabilidad alguna)'), sev: 'alto', msg: 'Exoneración o limitación de responsabilidad.', rec: 'Revisar su alcance: no puede cubrir dolo ni culpa grave.' },
  { re: rx('(pr[oó]rroga|renovaci[oó]n) autom[aá]tica'), sev: 'medio', msg: 'Prórroga o renovación automática.', rec: 'Anotar la fecha y forma de aviso para evitar la renovación no deseada.' },
  { re: rx('permanencia m[ií]nima|cl[aá]usula de permanencia'), sev: 'medio', msg: 'Cláusula de permanencia.', rec: 'Verificar el beneficio que la justifica y el valor de la terminación anticipada.' },
  { re: rx('(inter[eé]s(es)? (de )?mora|inter[eé]s(es)? moratorios?|tasa m[aá]xima)'), sev: 'medio', msg: 'Intereses moratorios.', rec: 'Confirmar que no superen los límites legales vigentes.', fuente: 'CCO-884' },
  { re: rx('(unilateral(mente)?|en cualquier momento).{0,60}(terminar|dar por terminado)|(terminar|dar por terminado).{0,60}(unilateral(mente)?|en cualquier momento)'), sev: 'medio', msg: 'Terminación unilateral.', rec: 'Verificar que sea recíproca, con preaviso y sin penalidad desproporcionada.' },
  { re: rx('(tribunal de arbitramento|arbitraje|laudo)'), sev: 'medio', msg: 'Cláusula arbitral.', rec: 'El arbitraje puede ser costoso; evaluar si conviene frente al valor del contrato.' },
  { re: rx('(pagar[eé] en blanco|carta de instrucciones|espacios en blanco)'), sev: 'alto', msg: 'Títulos valores en blanco.', rec: 'Revisar la carta de instrucciones: define cómo pueden llenarse y cobrarse.' },
  { re: rx('(dep[oó]sito|cauci[oó]n) (en dinero|de garant[ií]a)'), sev: 'alto', msg: 'Depósito o caución en dinero.', rec: 'En arrendamiento de vivienda urbana la ley restringe estas exigencias; la abogada debe verificarlo.', fuente: 'L820-2003' },
  { re: rx('(cesi[oó]n|ceder) (del|el|este) contrato'), sev: 'bajo', msg: 'Cesión del contrato.', rec: 'Verificar si requiere autorización previa de la otra parte.' },
  { re: rx('(a perpetuidad|indefinidamente|por tiempo indefinido)'), sev: 'medio', msg: 'Obligación sin límite de tiempo.', rec: 'Evaluar fijar un plazo razonable.' },
];
const MISSING_RULES = [
  { re: rx('(\\$|valor|precio|canon|honorarios|contraprestaci[oó]n)'), sev: 'alto', msg: 'No se identifica el precio o valor del contrato.' },
  { re: rx('(plazo|duraci[oó]n|t[eé]rmino de|vigencia|fecha de terminaci[oó]n)'), sev: 'medio', msg: 'No se identifica el plazo o la duración.' },
  { re: rx('(c\\.?\\s?c\\.?|c[eé]dula|nit|identificad[oa])'), sev: 'medio', msg: 'No se identifican claramente las partes (documento de identidad o NIT).' },
  { re: rx('(objeto|se obliga a|tiene por objeto)'), sev: 'alto', msg: 'No se identifica con claridad el objeto del contrato.' },
];

function reviewContract(text) {
  const t = String(text || '');
  const hallazgos = [];
  for (const r of CLAUSE_RULES) {
    const m = t.match(r.re);
    if (m) {
      const at = Math.max(0, m.index - 80);
      hallazgos.push({ severidad: r.sev, hallazgo: r.msg, recomendacion: r.rec, fragmento: t.slice(at, Math.min(t.length, m.index + m[0].length + 80)).replace(/\s+/g, ' ').trim(), fuente: r.fuente || null });
    }
  }
  for (const r of MISSING_RULES) if (!r.re.test(t)) hallazgos.push({ severidad: r.sev, hallazgo: r.msg, recomendacion: 'Completar antes de firmar.', fragmento: null, fuente: null });
  const order = { alto: 0, medio: 1, bajo: 2 };
  hallazgos.sort((a, b) => order[a.severidad] - order[b.severidad]);
  return hallazgos;
}

function reviewDocument(i, hallazgos) {
  const sev = { alto: 'ALTO', medio: 'MEDIO', bajo: 'BAJO' };
  return `CONCEPTO DE REVISIÓN DE CONTRATO

Solicitante: ${ph(i.nombre, 'nombre')} — ${ph(i.documento, 'documento')}
Contrato revisado: ${i.tipo_contrato && TYPES[i.tipo_contrato] ? TYPES[i.tipo_contrato].label : 'Contrato aportado por el cliente'}
Calidad del cliente en el contrato: ${ph(i.rol_cliente, 'parte que representa el cliente')}

I. RESUMEN

Se revisó el texto aportado por el cliente${i.preocupaciones ? `, con atención a: ${i.preocupaciones}` : ''}. Se identificaron ${hallazgos.length} punto(s) para revisión: ${hallazgos.filter((h) => h.severidad === 'alto').length} de prioridad alta, ${hallazgos.filter((h) => h.severidad === 'medio').length} media y ${hallazgos.filter((h) => h.severidad === 'bajo').length} baja.

II. HALLAZGOS

${hallazgos.map((h, k) => `${k + 1}. [${sev[h.severidad]}] ${h.hallazgo}${h.fragmento ? `\n   Texto: "…${h.fragmento}…"` : ''}`).join('\n\n') || 'No se detectaron cláusulas de riesgo con las reglas automáticas.'}

III. RECOMENDACIONES

${hallazgos.map((h, k) => `${k + 1}. ${h.recomendacion}`).join('\n') || '1. Revisar el contrato completo con la abogada antes de firmarlo.'}

IV. LÍMITES DE ESTA REVISIÓN

Esta revisión se basa únicamente en el texto aportado y en reglas automáticas de detección de riesgos. No sustituye el estudio de una abogada, no verifica la identidad ni la capacidad de las partes y no garantiza un resultado.`;
}

const SCHEMA = { type: 'object', additionalProperties: false, properties: { cuerpo: { type: 'string' }, observaciones_para_abogado: { type: 'array', items: { type: 'string' } } }, required: ['cuerpo', 'observaciones_para_abogado'] };

async function draft(input) {
  const revision = input.modo === 'revisar';
  const T = TYPES[input.tipo_contrato] || TYPES.otro;
  const hallazgos = revision ? reviewContract(input.texto_contrato) : [];
  let body = null, notes = [], generator = 'plantilla';
  if (ai.aiEnabled()) {
    try {
      const out = await ai.askJSON({
        agent: 'redactor_contratos', effort: 'medium',
        system: revision
          ? 'Usted es el REDACTOR DE CONTRATOS (agente 13) en modo REVISIÓN. Redacte un concepto con las secciones I. RESUMEN, II. HALLAZGOS, III. RECOMENDACIONES y IV. LÍMITES DE ESTA REVISIÓN, partiendo de los hallazgos automáticos entregados (puede agregar otros, señalando que son observaciones para la abogada). No cite normas.'
          : `Usted es el REDACTOR DE CONTRATOS (agente 13). Redacte un ${T.label} completo y equilibrado, con secciones PARTES, cláusulas numeradas (incluidas OBJETO y OBLIGACIONES DE LAS PARTES), solución de controversias por arreglo directo y FIRMAS. Use [corchetes] para datos faltantes. No cite normas salvo las referencias exactas: ${T.fuentes.join(', ')}.`,
        user: JSON.stringify(revision ? { ...input, texto_contrato: String(input.texto_contrato).slice(0, 20000), hallazgos } : input),
        schema: SCHEMA,
      });
      body = out.cuerpo; notes = out.observaciones_para_abogado; generator = 'ia';
    } catch { body = null; }
  }
  if (!body) { body = revision ? reviewDocument(input, hallazgos) : draftContract(input); ai.logTemplateRun('redactor_contratos'); }
  const g = guard(body);
  const ids = revision ? [...new Set(hallazgos.map((h) => h.fuente).filter(Boolean))] : T.fuentes;
  const r = resolveIds(ids);
  const altos = hallazgos.filter((h) => h.severidad === 'alto');
  return {
    analysis: {
      tipo: revision ? 'revision_contrato' : 'contrato', tipo_contrato: input.tipo_contrato || 'otro', modo: revision ? 'revisar' : 'elaborar',
      hallazgos, procede: true,
      riesgos: revision ? altos.map((h) => `Revisión: ${h.hallazgo}`) : [],
      riesgo_minimo: revision ? (altos.length ? 'medio' : null) : T.riesgo,
    },
    body: g.text, citations: r.citations, warnings: [...notes, ...g.warnings, ...r.warnings], generator,
  };
}

module.exports = { draft, reviewContract, draftContract, TYPES };
