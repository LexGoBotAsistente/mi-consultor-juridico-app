'use strict';
// AGENTE 29 — LECTOR DE DOCUMENTOS.
// Extrae el texto de los PDF y Word que se suben al expediente y detecta datos útiles:
// fechas, radicados, valores, números de identificación, entidades y menciones de
// términos. Las fechas se PROPONEN como posibles vencimientos: solo la abogada o la
// asistente los registran (Gestor de términos, agente 28).
// Imágenes (JPG/PNG): sin lectura automática por ahora (no hay OCR instalado).
const db = require('../db');
const exp = require('./expedientes');

const MAX_TEXT = 200000;
const MONTHS = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12 };
const pad = (n) => String(n).padStart(2, '0');
const uniq = (xs, n = 20) => [...new Set(xs)].slice(0, n);

async function textOf(mime, buf) {
  if (mime === 'application/pdf') {
    const { PDFParse } = require('pdf-parse');
    const p = new PDFParse({ data: buf });
    try { return (await p.getText()).text.replace(/^\s*-- \d+ of \d+ --\s*$/gm, ''); } finally { await p.destroy().catch(() => {}); }
  }
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return (await require('mammoth').extractRawText({ buffer: buf })).value;
  }
  return null; // .doc antiguo e imágenes: no se leen automáticamente
}

function findDates(t) {
  const out = [];
  const ctx = (i) => t.slice(Math.max(0, i - 60), i + 60).replace(/\s+/g, ' ').trim();
  for (const m of t.matchAll(/\b(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de)?\s+(\d{4})\b/gi)) {
    out.push({ fecha: `${m[3]}-${pad(MONTHS[m[2].toLowerCase()])}-${pad(m[1])}`, contexto: ctx(m.index) });
  }
  for (const m of t.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) out.push({ fecha: m[0], contexto: ctx(m.index) });
  for (const m of t.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(\d{4})\b/g)) out.push({ fecha: `${m[3]}-${pad(m[2])}-${pad(m[1])}`, contexto: ctx(m.index) });
  const valid = out.filter((d) => { const x = new Date(d.fecha + 'T00:00:00Z'); return !Number.isNaN(x.getTime()) && d.fecha.slice(5, 7) <= '12'; });
  const seen = new Set();
  return valid.filter((d) => !seen.has(d.fecha) && seen.add(d.fecha)).slice(0, 30);
}

function analyzeText(t) {
  const text = String(t || '').slice(0, MAX_TEXT);
  const fechas = findDates(text);
  const relevant = /(notific|vence|plazo|t[eé]rmino|audiencia|radica|fecha l[ií]mite|ejecutoria)/i;
  return {
    caracteres: text.length,
    fechas,
    posibles_vencimientos: fechas.filter((f) => relevant.test(f.contexto)).map((f) => ({ ...f, nota: 'Posible fecha relevante: confirmar antes de registrar un vencimiento.' })),
    radicados: uniq([...text.matchAll(/\b(?:radicado|rad\.?|expediente|proceso)\s*(?:n[o°º]\.?|n[uú]mero)?\s*:?\s*([\w-]{5,30})/gi)].map((m) => m[1]).filter((x) => /\d/.test(x))),
    valores: uniq([...text.matchAll(/\$\s?\d{1,3}(?:[.,]\d{3})+(?:,\d{2})?|\$\s?\d{4,}/g)].map((m) => m[0].replace(/\s/g, ''))),
    identificaciones: uniq([...text.matchAll(/\b(?:C\.?\s?C\.?|c[eé]dula(?: de ciudadan[ií]a)?|NIT)\s*(?:n[o°º]\.?)?\s*:?\s*([\d.\-]{6,15})/gi)].map((m) => m[0].replace(/\s+/g, ' '))),
    entidades: uniq([...text.matchAll(/\b(Alcald[ií]a(?: (?:Mayor|Municipal|Distrital))?(?: de [A-ZÁÉÍÓÚÑ][\wáéíóúñ]+(?: [A-ZÁÉÍÓÚÑ][\wáéíóúñ]+)?)?|Gobernaci[oó]n de [A-ZÁÉÍÓÚÑ][\wáéíóúñ]+|Juzgado [\wáéíóúñ ]{3,60}?(?= de | del |[.,\n])|Superintendencia de [\wáéíóúñ ]{3,40}?(?=[.,\n])|Ministerio de [\wáéíóúñ ]{3,40}?(?=[.,\n])|Comisar[ií]a de Familia|Inspecci[oó]n de (?:Polic[ií]a|Trabajo)|Colpensiones|Registradur[ií]a[\wáéíóúñ ]{0,30}?(?=[.,\n])|Notar[ií]a \w+)/g)].map((m) => m[1].trim())),
    terminos_mencionados: uniq([...text.matchAll(/(?:t[eé]rmino|plazo) de\s+(\w+)\s+\(?(\d+)?\)?\s*d[ií]as(?: h[aá]biles)?/gi)].map((m) => m[0])),
    extracto: text.replace(/\s+/g, ' ').trim().slice(0, 1200),
  };
}

/** Lee un documento del expediente y guarda lo extraído. Nunca crea vencimientos por sí solo. */
async function extract(docId) {
  const d = db.get();
  const doc = d.prepare('SELECT * FROM case_documents WHERE id = ?').get(docId);
  if (!doc) throw Object.assign(new Error('Documento no encontrado.'), { status: 404 });
  let data, method;
  try {
    const t = await textOf(doc.mime, exp.readFile(doc));
    if (t === null) {
      method = 'no_disponible';
      data = { nota: doc.mime.startsWith('image/') ? 'La lectura automática de imágenes (OCR) aún no está disponible. Una persona del equipo debe revisar la imagen.' : 'Este formato no se lee automáticamente. Súbalo en PDF o Word (.docx).' };
    } else if (!t.trim()) {
      method = 'sin_texto';
      data = { nota: 'El PDF no tiene texto seleccionable (puede ser una imagen escaneada). Requiere revisión manual.' };
    } else { method = doc.mime === 'application/pdf' ? 'pdf' : 'docx'; data = analyzeText(t); }
  } catch {
    method = 'error'; data = { nota: 'No fue posible leer el documento. Requiere revisión manual.' };
  }
  d.prepare('INSERT INTO document_extractions (document_id, case_id, method, data_json) VALUES (?,?,?,?)').run(doc.id, doc.case_id, method, JSON.stringify(data));
  require('./director').log({ caseId: doc.case_id, step: 'lectura_documento', agent: 'lector', detail: { documento: doc.id, metodo: method, fechas: (data.fechas || []).length } });
  return latest(doc.id);
}

function latest(docId) {
  const r = db.get().prepare('SELECT * FROM document_extractions WHERE document_id = ? ORDER BY id DESC LIMIT 1').get(docId);
  return r ? { document_id: r.document_id, method: r.method, created_at: r.created_at, ...JSON.parse(r.data_json) } : null;
}

module.exports = { extract, latest, analyzeText, findDates };
