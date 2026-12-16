'use strict';
// AGENTE 27 — SEGUNDA OPINIÓN.
// Revisa el expediente de forma independiente a los agentes que trabajaron en él y
// señala discrepancias para la abogada. No decide ni corrige nada por sí mismo.
const db = require('../db');
const especialidades = require('./especialidades');

// Tipos de documento esperables por especialidad (si el documento no encaja, se señala).
const EXPECTED_DOCS = {
  familia: ['peticion', 'tutela', 'concepto', 'notarial', 'otro'], sucesiones: ['notarial', 'concepto', 'peticion', 'otro'],
  civil: ['reclamacion', 'contrato', 'revision_contrato', 'concepto', 'otro', 'peticion'], inmobiliario: ['contrato', 'revision_contrato', 'notarial', 'reclamacion', 'peticion', 'concepto', 'otro'],
  laboral: ['peticion', 'tutela', 'reclamacion', 'concepto', 'otro'], administrativo: ['peticion', 'recurso_administrativo', 'tutela', 'otro'],
  empresarial: ['contrato', 'revision_contrato', 'concepto', 'otro', 'peticion'], consumidor: ['reclamacion', 'peticion', 'recurso_administrativo', 'otro'],
  rural: ['peticion', 'tutela', 'otro', 'concepto'], conciliacion: ['contrato', 'otro', 'concepto'], comunitario: ['peticion', 'tutela', 'otro', 'concepto'],
};
const ORDER = { bajo: 0, medio: 1, alto: 2 };

function review(caseId) {
  const d = db.get();
  const kase = d.prepare('SELECT id, code FROM cases WHERE id = ?').get(caseId);
  if (!kase) throw Object.assign(new Error('Expediente no encontrado.'), { status: 404 });
  const director = require('./director');
  const sp = director.latestSpecialty(caseId);
  const risks = d.prepare('SELECT level, assessed_by, document_type, created_at FROM risk_assessments WHERE case_id = ? ORDER BY id').all(caseId);
  const drafts = d.prepare('SELECT id, kind, title, status, audit_json, risk_level, analysis_json FROM legal_drafts WHERE case_id = ?').all(caseId);
  const guide = d.prepare('SELECT status FROM specialty_guidance WHERE case_id = ? ORDER BY id DESC LIMIT 1').get(caseId);
  const req = d.prepare('SELECT r.summary FROM requests r JOIN cases c ON c.request_id = r.id WHERE c.id = ?').get(caseId);
  const out = [];
  const add = (nivel, hallazgo, sugerencia) => out.push({ nivel, hallazgo, sugerencia });

  // 1. Especialidad: clasificación independiente del relato frente a la registrada.
  if (req) {
    const indep = especialidades.classify(req.summary);
    if (sp && sp.specialty && indep.specialty && indep.specialty !== sp.specialty && sp.confidence !== 'confirmada') {
      add('medio', `El relato también encaja en "${especialidades.SPECIALTIES[indep.specialty].label}", distinta de la especialidad registrada (${sp.label}).`, 'Confirmar la especialidad.');
    }
  }
  if (sp && sp.ambiguous && sp.confidence !== 'confirmada') add('medio', 'La especialidad sigue sin confirmar.', 'Confirmarla en el expediente.');
  // 2. Riesgo: rebajas hechas a mano frente a la clasificación automática.
  const auto = risks.filter((r) => r.assessed_by !== 'abogada');
  const last = risks[risks.length - 1];
  const maxAuto = auto.reduce((m, r) => (ORDER[r.level] > ORDER[m] ? r.level : m), 'bajo');
  if (last && last.assessed_by === 'abogada' && ORDER[last.level] < ORDER[maxAuto]) add('bajo', `El riesgo fue reclasificado a "${last.level}" por debajo de la clasificación automática ("${maxAuto}").`, 'Verificar que el motivo quede documentado.');
  // 3. Documentos frente a la especialidad, auditoría y estado.
  for (const dr of drafts) {
    const docType = dr.kind === 'recurso' ? 'recurso_administrativo' : dr.kind === 'contrato' ? (JSON.parse(dr.analysis_json || '{}').tipo === 'revision_contrato' ? 'revision_contrato' : 'contrato') : dr.kind;
    if (sp && sp.specialty && EXPECTED_DOCS[sp.specialty] && !EXPECTED_DOCS[sp.specialty].includes(docType)) add('medio', `"${dr.title}" no es un documento habitual para la especialidad ${sp.label}.`, 'Confirmar que el documento es la vía adecuada.');
    const audit = JSON.parse(dr.audit_json || '{}');
    if (audit.bloqueante && ['aprobado', 'entregado'].includes(dr.status)) add('alto', `"${dr.title}" fue aprobado con observaciones críticas del Auditor.`, 'Confirmar que las observaciones se resolvieron.');
    const an = JSON.parse(dr.analysis_json || '{}');
    if (an.recomendacion === 'no_recomendada' && !['rechazado', 'improcedente'].includes(dr.status)) add('alto', `El análisis de "${dr.title}" no recomienda presentarlo.`, 'Revisar alternativas con el cliente.');
    if (dr.risk_level && last && ORDER[dr.risk_level] < ORDER[last.level]) add('bajo', `"${dr.title}" se generó con riesgo "${dr.risk_level}", menor al riesgo actual del caso ("${last.level}").`, 'Revisar si el documento requiere revisión profesional.');
  }
  // 4. Orientación sin revisar en un caso con documentos ya aprobados.
  if (guide && guide.status === 'generada' && drafts.some((x) => ['aprobado', 'entregado'].includes(x.status))) add('bajo', 'La orientación de especialidad del cliente no ha sido revisada, aunque ya hay documentos aprobados.', 'Revisarla para que el cliente reciba un mensaje coherente.');

  const nivel = { alto: 0, medio: 1, bajo: 2 };
  out.sort((a, b) => nivel[a.nivel] - nivel[b.nivel]);
  director.log({ caseId, step: 'segunda_opinion', agent: 'segunda_opinion', detail: { discrepancias: out.length } });
  return { expediente: kase.code, discrepancias: out, resultado: out.length ? 'con_discrepancias' : 'sin_discrepancias',
    nota: 'Evaluación independiente por reglas. Señala discrepancias para la abogada; no decide ni corrige.' };
}

module.exports = { review, EXPECTED_DOCS };
