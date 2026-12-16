'use strict';
// Guardián de citas: impide que un borrador contenga normas o sentencias que no
// estén en la biblioteca normativa del bufete.
const db = require('../db');

const PATTERNS = [
  /\b(SU|T|C)\s*-\s*(\d{1,4})(?:\s*\/\s*|\s+de\s+|\s+)((?:19|20)\d{2}|\d{2})\b/g,
  /\bLey\s+(\d{1,5})\s+de\s+((?:19|20)\d{2})\b/gi,
  /\bDecreto(?:\s+Ley)?\s+(\d{1,5})\s+de\s+((?:19|20)\d{2})\b/gi,
];

function normYear(y) {
  if (!y) return '';
  if (y.length === 4) return y;
  const n = Number(y);
  return String(n > 50 ? 1900 + n : 2000 + n);
}

function keysIn(text) {
  const keys = new Map();
  const t = String(text || '');
  let m;
  const r0 = new RegExp(PATTERNS[0]);
  while ((m = r0.exec(t))) keys.set(`${m[1].toUpperCase()}-${Number(m[2])}-${normYear(m[3])}`, m[0]);
  const r1 = new RegExp(PATTERNS[1]);
  while ((m = r1.exec(t))) keys.set(`LEY-${Number(m[1])}-${m[2]}`, m[0]);
  const r2 = new RegExp(PATTERNS[2]);
  while ((m = r2.exec(t))) keys.set(`DEC-${Number(m[1])}-${m[2]}`, m[0]);
  return keys;
}

function libraryKeys() {
  const rows = db.get().prepare("SELECT id, title, reference, status FROM legal_library WHERE status != 'derogada'").all();
  const allowed = new Set();
  for (const r of rows) for (const k of keysIn(r.title + ' ' + r.reference).keys()) allowed.add(k);
  return { allowed, rows };
}

/**
 * Revisa un texto. Elimina citas no autorizadas y devuelve advertencias.
 * @returns {{ text: string, warnings: string[] }}
 */
function guard(text) {
  const { allowed } = libraryKeys();
  const warnings = [];
  let out = String(text || '');
  for (const [key, raw] of keysIn(out)) {
    if (!allowed.has(key)) {
      warnings.push(`Se eliminó la cita "${raw}" porque no está en la biblioteca normativa verificable del bufete. El abogado debe confirmar si procede incluirla.`);
      out = out.split(raw).join('[FUENTE POR VERIFICAR POR EL ABOGADO]');
    }
  }
  return { text: out, warnings };
}

/** Valida una lista de IDs de biblioteca y devuelve las fuentes con su estado. */
function resolveIds(ids) {
  const st = db.get().prepare('SELECT id, reference, status, source_url FROM legal_library WHERE id = ?');
  const found = [], warnings = [];
  for (const id of [...new Set(ids || [])]) {
    const row = st.get(String(id));
    if (!row) warnings.push(`El identificador de fuente "${id}" no existe en la biblioteca y fue descartado.`);
    else {
      found.push(row);
      if (row.status !== 'verificada') warnings.push(`La fuente ${row.reference} está pendiente de verificación por un abogado (vigencia y texto).`);
    }
  }
  return { citations: found, warnings };
}

function librarySubset(topics) {
  const rows = db.get().prepare("SELECT id, reference, summary, topics, status FROM legal_library WHERE status != 'derogada'").all();
  return rows.filter((r) => topics.some((t) => r.topics.split(',').includes(t)));
}

module.exports = { guard, resolveIds, librarySubset, keysIn };
