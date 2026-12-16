'use strict';
// DIRECTOR DE INTELIGENCIA JURÍDICA (DIJ).
// Centro de coordinación: recibe la solicitud, identifica especialidad y tipo de
// documento, clasifica el riesgo, decide qué agentes intervienen y registra cada
// decisión en la bitácora (tabla dij_log).
//
// Reglas que el Director NO puede saltarse:
// - Nunca aprueba un documento: la aprobación profesional solo la registra una abogada.
// - La IA puede SUBIR el nivel de riesgo calculado por reglas, nunca bajarlo.
// - El riesgo alto exige revisión profesional obligatoria.
const db = require('../db');
const ai = require('../ai');
const recepcion = require('./recepcion');
const especialidades = require('./especialidades');

// Tipos de documento que la plataforma reconoce. `agents` = plan de trabajo.
const DOC_TYPES = {
  peticion: { label: 'Derecho de petición', drafter: 'redactor_peticion' },
  tutela: { label: 'Acción de tutela', drafter: 'redactor_tutela' },
  recurso_administrativo: { label: 'Recurso administrativo (reposición, apelación, queja)', drafter: 'redactor_recursos' },
  recurso_judicial: { label: 'Recurso judicial', drafter: 'redactor_recursos' },
  reclamacion: { label: 'Reclamación', drafter: 'redactor_general' },
  contrato: { label: 'Elaboración de contrato', drafter: 'redactor_contratos' },
  revision_contrato: { label: 'Revisión de contrato', drafter: 'redactor_contratos' },
  notarial: { label: 'Trámite notarial (requisitos y minuta)', drafter: 'redactor_notarial' },
  concepto: { label: 'Concepto jurídico', drafter: 'redactor_general' },
  demanda: { label: 'Demanda o actuación en proceso judicial', drafter: null },
  otro: { label: 'Otro escrito jurídico', drafter: 'redactor_general' },
};

const AGENT_LABELS = {
  atencion: 'Atención al Cliente',
  analista: 'Analista Jurídico',
  investigador: 'Investigador Jurídico',
  redactor_general: 'Redactor Jurídico General',
  redactor_peticion: 'Redactor de Derechos de Petición',
  redactor_tutela: 'Redactor de Acciones de Tutela',
  redactor_recursos: 'Redactor de Recursos',
  auditor: 'Auditor Jurídico',
  comercial: 'Gestor Comercial y de Servicios',
  devoluciones: 'Gestor de Devoluciones',
  redactor_contratos: 'Redactor de Contratos y Acuerdos',
  redactor_notarial: 'Agente de Trámites Notariales',
  estratega: 'Estratega Jurídico (apoyo a la abogada)',
  probatorio: 'Analista Probatorio (apoyo a la abogada)',
  segunda_opinion: 'Segunda Opinión (apoyo a la abogada)',
  lector: 'Lector de Documentos',
  ...Object.fromEntries(Object.entries(especialidades.SPECIALTIES).map(([k, v]) => ['especialidad_' + k, v.agent])),
};

const rx = (s) => new RegExp(s, 'i');
const DETECT = [
  ['demanda', rx('\\b(demanda|demandar|proceso (judicial|ejecutivo|verbal|ordinario)|juzgado me notific|contestar (la )?demanda|audiencia (inicial|de juicio))')],
  ['recurso_judicial', rx('(recurso de (apelaci[oó]n|reposici[oó]n|queja|s[uú]plica|casaci[oó]n) contra (la |el )?(sentencia|auto|providencia)|apelar (la )?sentencia|impugnar (el )?fallo|impugnaci[oó]n de (la )?tutela)')],
  ['recurso_administrativo', rx('(recurso de (reposici[oó]n|apelaci[oó]n|queja)|acto administrativo|resoluci[oó]n (n[uú]mero|no\\.|que)|me sancionaron|multa|comparendo|apelar (la )?resoluci[oó]n|impugnar (la )?(resoluci[oó]n|decisi[oó]n))')],
  ['tutela', rx('\\b(tutela|derecho fundamental|derechos fundamentales|m[ií]nimo vital|(niega|niegan|neg[oó]|negaron) (la |el )?(cirug[ií]a|medicamento|tratamiento|cita|quimioterapia|procedimiento)|\\beps\\b)')],
  ['peticion', rx('(derecho de petici[oó]n|\\bpetici[oó]n\\b|(solicitar|pedir|obtener)\\b.{0,40}\\b(copia|informaci[oó]n|certificaci[oó]n)|no me (responden|han respondido|contestan))')],
  ['notarial', rx('(notar[ií]a|escritura p[uú]blica|declaraci[oó]n extra ?(juicio|proceso)|poder (especial|general)|autenticar|cambio de nombre|divorcio (ante notario|notarial)|sucesi[oó]n notarial)')],
  ['revision_contrato', rx('((revisar|revisi[oó]n de|revisen|leer) (un |el |mi |este |su )?contrato|me (hicieron|mandaron|enviaron) (un |el )?contrato|antes de firmar (el |un |este )?contrato)')],
  ['contrato', rx('\\b(contrato|arrendamiento|compraventa|acuerdo de confidencialidad|otros[ií] )')],
  ['reclamacion', rx('\\b(reclamaci[oó]n|reclamo|queja|garant[ií]a|cobro indebido|devoluci[oó]n de (mi )?dinero)')],
  ['concepto', rx('\\b(concepto jur[ií]dico|qu[eé] dice la ley|es legal|puedo legalmente|me pueden)')],
];

function detectDocType(text, serviceSlug) {
  const bySlug = { 'derecho-de-peticion': 'peticion', 'accion-de-tutela': 'tutela', 'contratos-documentos': 'contrato' };
  for (const [type, re] of DETECT) if (re.test(text)) return type;
  return bySlug[serviceSlug] || 'otro';
}

// Señales que elevan el riesgo.
const HIGH_SIGNALS = [
  [rx('(c[aá]ncer|quimioterapia|cirug[ií]a|di[aá]lisis|discapacidad|embarazad|menor de edad|ni[ñn]o|ni[ñn]a|adulto mayor)'), 'Involucra salud o sujetos de especial protección.'],
  [rx('(m[ií]nimo vital|sin ingresos|despido|desalojo|lanzamiento|embargo|privad[oa] de la libertad|capturad|detenid)'), 'Puede afectar de forma importante derechos o medios de subsistencia.'],
  [rx('(vence (hoy|ma[ñn]ana)|t[eé]rmino (vence|est[aá] por vencer)|quedan? (\\d|un|dos|tres) d[ií]as?)'), 'Hay un término próximo a vencer.'],
  [rx('(millones|indemnizaci[oó]n|perjuicios|herencia|sucesi[oó]n|inmueble|hipoteca)'), 'Tiene consecuencias patrimoniales significativas.'],
];
const MEDIUM_SIGNALS = [
  [rx('(negaron|negaci[oó]n|rechaz|sancion|incumpli|controversia|desacuerdo|no estoy de acuerdo|reclam)'), 'Existe una controversia jurídica con el destinatario.'],
  [rx('(obligaci[oó]n|cl[aá]usula|penalidad|multa)'), 'Involucra obligaciones o sanciones relevantes.'],
];

const BASE_LEVEL = {
  peticion: 'bajo', concepto: 'medio', reclamacion: 'medio', contrato: 'medio', revision_contrato: 'medio', notarial: 'bajo',
  recurso_administrativo: 'medio', tutela: 'medio', recurso_judicial: 'alto', demanda: 'alto', otro: 'medio',
};
const ORDER = { bajo: 0, medio: 1, alto: 2 };
const maxLevel = (a, b) => (ORDER[a] >= ORDER[b] ? a : b);

/**
 * Clasifica el riesgo jurídico con reglas explícitas. Devuelve nivel, razones
 * y si la revisión profesional es opcional, recomendada u obligatoria.
 */
function classifyRisk({ documentType, text = '', urgency = 'normal', lifeRisk = false }) {
  const t = String(text);
  const reasons = [];
  let level = BASE_LEVEL[documentType] || 'medio';
  reasons.push(`Tipo de documento: ${(DOC_TYPES[documentType] || DOC_TYPES.otro).label} (nivel base ${level}).`);

  if (documentType === 'peticion') {
    const medium = MEDIUM_SIGNALS.filter(([re]) => re.test(t));
    if (medium.length) { level = maxLevel(level, 'medio'); reasons.push(...medium.map(([, r]) => r)); }
  }
  const high = HIGH_SIGNALS.filter(([re]) => re.test(t));
  if (high.length) {
    reasons.push(...high.map(([, r]) => r));
    // Una sola señal alta en una petición la sube a medio; en los demás documentos, a alto.
    level = maxLevel(level, documentType === 'peticion' && high.length === 1 ? 'medio' : 'alto');
  }
  if (urgency === 'alta' || lifeRisk) { level = 'alto'; reasons.push('La solicitud fue marcada como urgente.'); }
  if (documentType === 'tutela' && level !== 'alto') {
    reasons.push('Toda tutela exige examinar procedencia, inmediatez y subsidiariedad.');
  }
  const professional_review = level === 'alto' ? 'obligatoria' : level === 'medio' ? 'recomendada' : 'opcional';
  return { level, reasons, professional_review };
}

/**
 * Indica si el Nivel 1 (elaboración digital sin revisión de abogada) puede
 * entregarse para un nivel de riesgo, según la política configurada.
 */
function level1Allowed(riskLevel) {
  const row = db.get().prepare("SELECT value FROM settings WHERE key = 'nivel1_entrega_sin_abogada'").get();
  const policy = row ? row.value : 'solo_bajo';
  if (policy === 'ninguno') return false;
  if (riskLevel === 'alto') return false; // §6: el riesgo alto siempre exige revisión profesional.
  if (policy === 'todos') return true;
  return riskLevel === 'bajo';
}

function planAgents(documentType, risk, specialty = null) {
  const type = DOC_TYPES[documentType] || DOC_TYPES.otro;
  const steps = ['atencion', 'analista'];
  if (specialty && especialidades.SPECIALTIES[specialty]) steps.push('especialidad_' + specialty);
  steps.push('investigador');
  if (type.drafter) steps.push(type.drafter);
  steps.push('auditor', 'comercial');
  if (risk.level !== 'bajo') steps.push('estratega');
  return steps.map((a) => ({ agent: a, label: AGENT_LABELS[a] }))
    .concat(risk.professional_review !== 'opcional' ? [{ agent: 'abogada', label: `Abogada (revisión ${risk.professional_review})` }] : []);
}

function log({ caseId = null, requestId = null, step, agent = 'director', detail }) {
  db.get().prepare('INSERT INTO dij_log (case_id, request_id, step, agent, detail_json) VALUES (?,?,?,?,?)')
    .run(caseId, requestId, step, agent, JSON.stringify(detail ?? {}));
}

function saveRisk(caseId, documentType, risk, assessedBy, userId = null) {
  db.get().prepare(`INSERT INTO risk_assessments (case_id, document_type, level, reasons_json, professional_review, assessed_by, user_id)
    VALUES (?,?,?,?,?,?,?)`).run(caseId, documentType, risk.level, JSON.stringify(risk.reasons), risk.professional_review, assessedBy, userId);
}

const AI_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    document_type: { type: 'string', enum: Object.keys(DOC_TYPES) },
    risk_level: { type: 'string', enum: ['bajo', 'medio', 'alto'] },
    reasons: { type: 'array', items: { type: 'string' } },
    missing_information: { type: 'array', items: { type: 'string' } },
    problem_statement: { type: 'string' },
  },
  required: ['document_type', 'risk_level', 'reasons', 'missing_information', 'problem_statement'],
};

/**
 * Análisis inicial de una solicitud. No escribe en la base de datos:
 * devuelve el diagnóstico para que `registerCase` lo registre.
 */
async function assess({ text, serviceSlug = null, requestedType = null }) {
  const intake = recepcion.classifyRules(text);
  let documentType = DOC_TYPES[requestedType] ? requestedType : detectDocType(text, serviceSlug || intake.service_slug);
  let risk = classifyRisk({ documentType, text, urgency: intake.urgency, lifeRisk: intake.life_risk });
  let generator = 'reglas';
  let problem = null, missing = [];

  if (ai.aiEnabled()) {
    try {
      const out = await ai.askJSON({
        agent: 'director', effort: 'medium', maxTokens: 4000,
        system: `Usted es el DIRECTOR DE INTELIGENCIA JURÍDICA. Clasifique la solicitud: tipo de documento, riesgo (bajo, medio o alto) con razones concretas, información faltante y el problema jurídico en una frase.
Riesgo bajo: solicitudes generales, peticiones de información simples, comunicaciones básicas.
Riesgo medio: recursos administrativos, reclamaciones complejas, peticiones con controversia, contratos con obligaciones relevantes.
Riesgo alto: tutelas complejas, recursos con términos estrictos, demandas, procesos judiciales, afectaciones importantes de derechos, consecuencias patrimoniales significativas.
No cite normas.`,
        user: `Tipo solicitado por el cliente: ${requestedType || 'no indicado'}\nRelato:\n${text}`,
        schema: AI_SCHEMA,
      });
      if (!requestedType && out.document_type !== 'otro') documentType = out.document_type;
      const rules = classifyRisk({ documentType, text, urgency: intake.urgency, lifeRisk: intake.life_risk });
      const level = maxLevel(rules.level, out.risk_level); // la IA solo puede subir el riesgo
      risk = {
        level,
        reasons: [...rules.reasons, ...out.reasons.map((r) => `IA: ${r}`)],
        professional_review: level === 'alto' ? 'obligatoria' : level === 'medio' ? 'recomendada' : 'opcional',
      };
      problem = out.problem_statement; missing = out.missing_information; generator = 'ia';
    } catch { /* se conserva la clasificación por reglas */ }
  }
  // Especialidad (agentes 15 a 24). Las especialidades de riesgo base alto (sucesiones,
  // tierras) y los temas urgentes (violencia, restitución) elevan el riesgo; nunca lo bajan.
  const spec = especialidades.classify(text, intake.area);
  if (spec.specialty && spec.basis === 'texto') {
    const S = especialidades.SPECIALTIES[spec.specialty];
    const topic = especialidades.topicFor(spec.specialty, text);
    const reasonsAdd = [];
    if (S.risk === 'alto' && risk.level !== 'alto') reasonsAdd.push(`Especialidad ${S.label}: asunto de riesgo base alto.`);
    if (topic.urgent && risk.level !== 'alto') reasonsAdd.push(`Tema "${topic.label}": requiere atención prioritaria.`);
    if (reasonsAdd.length) risk = { level: 'alto', reasons: [...risk.reasons, ...reasonsAdd], professional_review: 'obligatoria' };
  }
  if (generator === 'reglas') ai.logTemplateRun('director', risk.level === 'alto');

  const viable = documentType !== 'demanda'; // la plataforma no elabora demandas en esta fase
  return {
    area: intake.area, service_slug: intake.service_slug, urgency: intake.urgency, life_risk: intake.life_risk,
    document_type: documentType, document_label: (DOC_TYPES[documentType] || DOC_TYPES.otro).label,
    risk, level1_allowed: level1Allowed(risk.level),
    plan: planAgents(documentType, risk, spec.specialty),
    specialty: spec.specialty, specialty_label: spec.specialty ? especialidades.SPECIALTIES[spec.specialty].label : null,
    specialty_confidence: spec.confidence, specialty_alternatives: spec.alternatives, specialty_ambiguous: spec.ambiguous, specialty_basis: spec.basis,
    viable,
    viability_note: viable ? null : 'Las demandas y actuaciones dentro de procesos judiciales requieren atención directa de una abogada (Nivel 3).',
    problem_statement: problem, missing_information: missing, generator,
  };
}

/** Registra el diagnóstico del Director en el expediente y la bitácora. */
function registerCase(caseId, requestId, a) {
  log({ caseId, requestId, step: 'recepcion', detail: { area: a.area, urgencia: a.urgency, generador: a.generator } });
  log({ caseId, requestId, step: 'clasificacion', detail: { tipo_documento: a.document_type, viable: a.viable, nota: a.viability_note } });
  saveRisk(caseId, a.document_type, a.risk, a.generator === 'ia' ? 'director:ia+reglas' : 'director:reglas');
  log({ caseId, requestId, step: 'riesgo', detail: a.risk });
  saveSpecialty(caseId, { specialty: a.specialty, confidence: a.specialty_confidence || 'ninguna', ambiguous: a.specialty_ambiguous, alternatives: a.specialty_alternatives || [] }, 'director:reglas');
  log({ caseId, requestId, step: 'especialidad', detail: { especialidad: a.specialty, confianza: a.specialty_confidence, alternativas: (a.specialty_alternatives || []).map((x) => x.specialty), base: a.specialty_basis } });
  if (a.specialty_ambiguous) {
    // Regla de la Fase 2: ante dos conclusiones posibles el Director no elige solo; lo eleva a la abogada.
    log({ caseId, requestId, step: 'escalamiento', detail: { motivo: 'Discrepancia de especialidad: el relato encaja en más de un área. La abogada debe confirmar la especialidad.', opciones: [a.specialty, ...(a.specialty_alternatives || []).map((x) => x.specialty)] } });
  }
  log({ caseId, requestId, step: 'asignacion', detail: { agentes: a.plan.map((p) => p.agent) } });
  if (a.risk.professional_review === 'obligatoria') {
    log({ caseId, requestId, step: 'escalamiento', detail: { motivo: 'Riesgo alto: revisión profesional obligatoria antes de presentar el documento como listo.' } });
  }
}

/** Una abogada puede reclasificar el riesgo; queda registrado con su usuario. */
function reclassify(caseId, user, level, reason) {
  if (!ORDER.hasOwnProperty(level)) throw Object.assign(new Error('Nivel de riesgo inválido.'), { status: 400 });
  if (!reason || reason.length < 10) throw Object.assign(new Error('Explique el motivo de la reclasificación.'), { status: 400 });
  const last = latestRisk(caseId);
  const documentType = last ? last.document_type : 'otro';
  const risk = { level, reasons: [`Reclasificado por ${user.full_name}: ${reason}`], professional_review: level === 'alto' ? 'obligatoria' : level === 'medio' ? 'recomendada' : 'opcional' };
  saveRisk(caseId, documentType, risk, 'abogada', user.id);
  log({ caseId, step: 'reclasificacion', agent: 'abogada', detail: { de: last && last.level, a: level, motivo: reason, usuario: user.id } });
  return risk;
}

function saveSpecialty(caseId, sp, assessedBy, userId = null, reason = null) {
  db.get().prepare(`INSERT INTO specialty_assessments (case_id, specialty, confidence, ambiguous, alternatives_json, assessed_by, user_id, reason)
    VALUES (?,?,?,?,?,?,?,?)`).run(caseId, sp.specialty || null, sp.confidence, sp.ambiguous ? 1 : 0, JSON.stringify(sp.alternatives || []), assessedBy, userId, reason);
  db.get().prepare('UPDATE cases SET specialty = ? WHERE id = ?').run(sp.specialty || null, caseId);
}

/** La abogada (o la administración) confirma o cambia la especialidad, con motivo. */
function reclassifySpecialty(caseId, user, specialty, reason) {
  if (!especialidades.SPECIALTIES[specialty]) throw Object.assign(new Error('Especialidad inválida.'), { status: 400 });
  if (!reason || reason.length < 10) throw Object.assign(new Error('Explique el motivo de la reclasificación.'), { status: 400 });
  const last = latestSpecialty(caseId);
  saveSpecialty(caseId, { specialty, confidence: 'confirmada', ambiguous: false, alternatives: [] }, 'abogada', user.id, reason);
  log({ caseId, step: 'reclasificacion_especialidad', agent: user.role === 'lawyer' ? 'abogada' : 'administracion', detail: { de: last && last.specialty, a: specialty, motivo: reason, usuario: user.id } });
  return latestSpecialty(caseId);
}

function latestSpecialty(caseId) {
  const r = db.get().prepare('SELECT * FROM specialty_assessments WHERE case_id = ? ORDER BY id DESC LIMIT 1').get(caseId);
  if (!r) return null;
  const S = especialidades.SPECIALTIES[r.specialty];
  return { specialty: r.specialty, label: S ? S.label : null, agent: S ? S.agent : null, confidence: r.confidence, ambiguous: Boolean(r.ambiguous),
    alternatives: JSON.parse(r.alternatives_json), assessed_by: r.assessed_by, reason: r.reason, created_at: r.created_at };
}

function latestRisk(caseId) {
  const r = db.get().prepare('SELECT * FROM risk_assessments WHERE case_id = ? ORDER BY id DESC LIMIT 1').get(caseId);
  if (!r) return null;
  return { ...r, reasons: JSON.parse(r.reasons_json), level1_allowed: level1Allowed(r.level) };
}

function logFor(caseId) {
  return db.get().prepare('SELECT step, agent, detail_json, created_at FROM dij_log WHERE case_id = ? ORDER BY id').all(caseId)
    .map((r) => ({ step: r.step, agent: r.agent, detail: JSON.parse(r.detail_json), created_at: r.created_at }));
}

// ---------- Coordinación de la elaboración de un documento ----------
// Orden fijo: Analista → Investigador → Redactor especializado → Auditor.
// Cada paso queda en la bitácora. El resultado nunca sale "aprobado": eso solo lo hace una abogada.
const DRAFT_KINDS = {
  peticion: { docType: 'peticion', drafter: () => require('./peticion').draft },
  tutela: { docType: 'tutela', drafter: () => require('./tutela').draft },
  recurso: { docType: null, drafter: () => require('./recursos').draft },
  reclamacion: { docType: 'reclamacion', drafter: () => (input) => require('./redactor-general').draft('reclamacion', input) },
  concepto: { docType: 'concepto', drafter: () => (input) => require('./redactor-general').draft('concepto', input) },
  otro: { docType: 'otro', drafter: () => (input) => require('./redactor-general').draft('otro', input) },
  contrato: { docType: null, drafter: () => require('./contratos').draft },
  notarial: { docType: 'notarial', drafter: () => require('./notarial').draft },
};

async function produceDraft(kase, kind, input) {
  const k = DRAFT_KINDS[kind];
  if (!k) throw Object.assign(new Error('Tipo de documento no válido.'), { status: 400 });
  const documentType = kind === 'recurso' ? (input.via === 'judicial' ? 'recurso_judicial' : 'recurso_administrativo')
    : kind === 'contrato' ? (input.modo === 'revisar' ? 'revision_contrato' : 'contrato') : k.docType;
  const analista = require('./analista'), investigador = require('./investigador'), auditor = require('./auditor');

  const an = await analista.analyzeDeep({ documentType, input });
  log({ caseId: kase.id, step: 'analisis', agent: 'analista', detail: { problema: an.problema_juridico, faltantes: an.informacion_faltante.map((f) => f.campo), contradicciones: an.contradicciones } });

  const inv = investigador.research(documentType);
  log({ caseId: kase.id, step: 'investigacion', agent: 'investigador', detail: { fuentes: inv.fuentes.map((f) => f.id), pendientes: inv.pendientes, consulta_en_linea: false } });

  const drafter = DOC_TYPES[documentType] ? DOC_TYPES[documentType].drafter : 'redactor_general';
  const r = await k.drafter()(input);
  log({ caseId: kase.id, step: 'redaccion', agent: drafter, detail: { generador: r.generator } });

  const auditKind = kind === 'concepto' ? 'otro' : kind === 'contrato' ? documentType : kind;
  const au = auditor.audit({ kind: auditKind, body: r.body, input, analysis: r.analysis, citations: r.citations });
  log({ caseId: kase.id, step: 'auditoria', agent: 'auditor', detail: { resultado: au.resultado, hallazgos: au.hallazgos.length } });

  // Riesgo: el mayor entre el registrado en el expediente y el del documento concreto.
  const text = `${input.hechos || ''} ${input.solicitud || input.pretensiones || input.inconformidad || input.objeto || input.preocupaciones || ''}`;
  let docRisk = classifyRisk({ documentType, text, urgency: r.analysis && r.analysis.escalar_urgente ? 'alta' : 'normal' });
  // Piso de riesgo que fija el redactor especializado (p. ej. promesa de compraventa o sucesión notarial: alto).
  const floor = r.analysis && r.analysis.riesgo_minimo;
  if (floor && ORDER[floor] > ORDER[docRisk.level]) {
    docRisk = { level: floor, reasons: [...docRisk.reasons, `El ${AGENT_LABELS[drafter] || 'redactor'} fija un riesgo mínimo ${floor} para este documento.`], professional_review: floor === 'alto' ? 'obligatoria' : 'recomendada' };
  }
  const prev = latestRisk(kase.id);
  let risk = docRisk;
  if (prev && ORDER[prev.level] > ORDER[docRisk.level]) risk = { level: prev.level, reasons: prev.reasons, professional_review: prev.professional_review };
  if (!prev || prev.level !== risk.level || prev.document_type !== documentType) saveRisk(kase.id, documentType, risk, 'director:documento');
  if (au.bloqueante) log({ caseId: kase.id, step: 'correccion', detail: { orden: 'El Auditor encontró observaciones críticas: el documento pasa a la abogada antes de ofrecerse como listo.' } });

  return { ...r, analyst: an, research: { fuentes: inv.fuentes.length, pendientes: inv.pendientes, advertencias: inv.advertencias }, audit: au, risk, documentType };
}

module.exports = { produceDraft, DRAFT_KINDS, DOC_TYPES, AGENT_LABELS, detectDocType, classifyRisk, level1Allowed, planAgents, assess, registerCase, reclassify, reclassifySpecialty, latestRisk, latestSpecialty, logFor, log };
