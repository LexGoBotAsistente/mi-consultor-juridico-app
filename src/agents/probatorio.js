'use strict';
// AGENTE 7 — ANALISTA PROBATORIO (apoyo interno a la abogada).
// Cruza los hechos del relato y las pruebas que suelen necesitarse en la especialidad
// con los documentos que el cliente ya subió (nombre, categoría y lectura automática).
// Nunca afirma que un hecho está "probado": solo indica si hay un documento RELACIONADO
// que la abogada debe valorar, y qué pruebas faltan. No inventa pruebas ni hechos.
const db = require('../db');
const especialidades = require('./especialidades');
const analista = require('./analista');

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'y', 'o', 'que', 'en', 'por', 'para', 'con', 'un', 'una', 'su', 'sus', 'al', 'se', 'si', 'copia', 'documento', 'documentos', 'pruebas', 'prueba']);
const words = (s) => norm(s).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 3 && !STOP.has(w));

// Categorías del gestor de expedientes que suelen soportar cada tipo de prueba.
const CATEGORY_HINTS = [
  [/identidad|cedula|registro civil/, ['identificacion']],
  [/medic|clinic|incapacidad|valoracion/, ['medico']],
  [/contrato|promesa|acuerdo|escritura/, ['contrato']],
  [/respuesta|resolucion|acto|notificacion|radicad|peticion|comparendo/, ['respuesta_entidad', 'actuacion_juridica']],
  [/pago|desprendible|nomina|liquidacion|factura|recibo|consignacion|predial/, ['soporte_pago']],
  [/poder/, ['poder']],
];

function docText(doc, extraction) {
  return norm([doc.original_name, doc.category, extraction ? extraction.extracto : '', extraction ? (extraction.entidades || []).join(' ') : ''].join(' '));
}

function matchDocs(item, docs) {
  const w = words(item);
  const cats = CATEGORY_HINTS.filter(([rx]) => rx.test(norm(item))).flatMap(([, c]) => c);
  return docs.filter((d) => cats.includes(d.category) || w.some((x) => d.text.includes(x))).map((d) => d.original_name);
}

function analyze(caseId) {
  const d = db.get();
  const kase = d.prepare('SELECT id, code, title, request_id FROM cases WHERE id = ?').get(caseId);
  if (!kase) throw Object.assign(new Error('Expediente no encontrado.'), { status: 404 });
  const director = require('./director');
  const lector = require('./lector');
  const req = d.prepare('SELECT summary FROM requests WHERE id = ?').get(kase.request_id ?? -1);
  const relato = req ? req.summary : kase.title;
  const sp = director.latestSpecialty(caseId);
  const topic = sp && sp.specialty ? especialidades.topicFor(sp.specialty, relato) : null;
  const docs = d.prepare('SELECT id, original_name, category FROM case_documents WHERE case_id = ? ORDER BY id').all(caseId)
    .map((x) => { const e = lector.latest(x.id); return { ...x, text: docText(x, e), fechas: e && e.fechas ? e.fechas.map((f) => f.fecha) : [] }; });

  const requeridas = (topic ? topic.documentos : []).map((p) => {
    const rel = matchDocs(p, docs);
    return { prueba: p, estado: rel.length ? 'documento_relacionado' : 'pendiente', documentos: rel };
  });
  const hechos = analista.organizeFacts(relato).map((h) => {
    const rel = docs.filter((x) => words(h.hecho).filter((w) => x.text.includes(w)).length >= 2).map((x) => x.original_name);
    return { n: h.n, hecho: h.hecho, soporte: rel.length ? 'documento_relacionado' : 'sin_documento', documentos: rel };
  });
  const sinUso = docs.filter((x) => !requeridas.some((r) => r.documentos.includes(x.original_name)) && !hechos.some((h) => h.documentos.includes(x.original_name))).map((x) => x.original_name);
  const pendientes = requeridas.filter((r) => r.estado === 'pendiente').map((r) => r.prueba);
  const out = {
    expediente: kase.code, tema: topic ? topic.label : null,
    pruebas_sugeridas: requeridas, hechos, documentos_sin_relacion: sinUso,
    pendientes_para_pedir: pendientes,
    resumen: `${requeridas.length - pendientes.length} de ${requeridas.length} pruebas sugeridas tienen algún documento relacionado; ${hechos.filter((h) => h.soporte === 'sin_documento').length} de ${hechos.length} hechos no tienen documento relacionado.`,
    nota: 'Análisis automático por coincidencias. "Documento relacionado" no significa que el hecho esté probado: la abogada valora cada prueba.',
    generator: 'reglas',
  };
  director.log({ caseId, step: 'analisis_probatorio', agent: 'probatorio', detail: { pendientes: pendientes.length, documentos: docs.length } });
  return out;
}

module.exports = { analyze };
