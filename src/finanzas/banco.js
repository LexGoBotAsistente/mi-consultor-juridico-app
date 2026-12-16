'use strict';
// CONCILIACIÓN BANCARIA (agente 1 con el auditor).
// Se importa el extracto en CSV (fecha; descripción; valor, con egresos en negativo). Cada línea se
// cruza con un movimiento del libro del mismo valor y tipo, con fecha a ±3 días, solo si hay un
// único candidato. Lo demás queda para revisión de una persona. Reimportar no duplica líneas.
const crypto = require('node:crypto');
const db = require('../db');
const { fail, str, int, isDate, runLog } = require('./comun');

function parseMonto(s) {
  let t = String(s || '').replace(/[$\sCOP]/gi, '');
  const neg = /^\(.*\)$/.test(t) || t.startsWith('-');
  t = t.replace(/[()\-+]/g, '');
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/[.,](?=\d{3}(\D|$))/g, '');
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.round(neg ? -n : n);
}
function parseFecha(s) {
  const t = String(s || '').trim();
  if (isDate(t)) return t;
  const m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (m) { const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; return isDate(iso) ? iso : null; }
  return null;
}
function splitLine(line, sep) {
  const out = []; let cur = '', q = false;
  for (const ch of line) {
    if (ch === '"') q = !q;
    else if (ch === sep && !q) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

function importar(csv, account, user) {
  const text = String(csv || '').replace(/^﻿/, '');
  if (!text.trim()) throw fail(400, 'Pegue o cargue el contenido del extracto en CSV.');
  if (text.length > 2_000_000) throw fail(413, 'El extracto es demasiado grande.');
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const sep = (lines[0].match(/;/g) || []).length >= (lines[0].match(/,/g) || []).length ? ';' : ',';
  const acc = str(account, 60) || 'principal';
  const seen = new Map();
  let nuevas = 0, repetidas = 0; const errores = [];
  const ins = db.get().prepare('INSERT OR IGNORE INTO fin_bank_lines (fingerprint, account, line_date, description, amount_cop, imported_by) VALUES (?,?,?,?,?,?)');
  lines.forEach((l, i) => {
    const [f, desc, val] = splitLine(l, sep);
    const date = parseFecha(f), amount = parseMonto(val);
    if (!date || amount == null || amount === 0) { if (i > 0 || parseFecha(f)) errores.push(`Línea ${i + 1}: no se reconoce la fecha o el valor.`); return; }
    const key = `${acc}|${date}|${desc}|${amount}`;
    const k = (seen.get(key) || 0) + 1; seen.set(key, k);
    const fp = crypto.createHash('sha256').update(key + '|' + k).digest('hex');
    if (ins.run(fp, acc, date, str(desc, 300) || '(sin descripción)', amount, user.id).changes) nuevas++; else repetidas++;
  });
  const auto = conciliarAuto();
  return { nuevas, repetidas, conciliadas_automaticamente: auto, errores: errores.slice(0, 20) };
}

function conciliarAuto() {
  const d = db.get();
  let n = 0;
  for (const b of d.prepare("SELECT * FROM fin_bank_lines WHERE match_status = 'pendiente'").all()) {
    const kind = b.amount_cop > 0 ? 'ingreso' : 'egreso';
    const c = d.prepare(`SELECT id FROM fin_ledger l WHERE l.kind = ? AND l.amount_cop = ? AND l.status = 'registrado' AND l.approval_status != 'rechazado'
      AND l.movement_date BETWEEN date(?, '-3 days') AND date(?, '+3 days') AND NOT EXISTS (SELECT 1 FROM fin_bank_lines x WHERE x.ledger_id = l.id)`).all(kind, Math.abs(b.amount_cop), b.line_date, b.line_date);
    if (c.length === 1) { d.prepare("UPDATE fin_bank_lines SET ledger_id = ?, match_status = 'conciliada', note = 'Cruce automático' WHERE id = ?").run(c[0].id, b.id); n++; }
  }
  if (n) runLog('conciliacion_bancaria');
  return n;
}

function conciliarManual(id, b) {
  const d = db.get();
  const line = d.prepare('SELECT * FROM fin_bank_lines WHERE id = ?').get(int(id));
  if (!line) throw fail(404, 'Línea no encontrada.');
  if (b.ignorar === true) {
    const note = str(b.note, 300);
    if (note.length < 5) throw fail(400, 'Explique por qué la línea no corresponde a un movimiento del libro.');
    d.prepare("UPDATE fin_bank_lines SET match_status = 'ignorada', ledger_id = NULL, note = ? WHERE id = ?").run(note, line.id);
    return { ok: true };
  }
  const l = d.prepare("SELECT * FROM fin_ledger WHERE id = ? AND status = 'registrado'").get(int(b.ledger_id));
  if (!l) throw fail(400, 'Movimiento del libro no válido.');
  if (l.amount_cop !== Math.abs(line.amount_cop) || (line.amount_cop > 0) !== (l.kind === 'ingreso')) throw fail(400, 'El valor o el tipo no coinciden con la línea del extracto.');
  if (d.prepare('SELECT 1 FROM fin_bank_lines WHERE ledger_id = ? AND id != ?').get(l.id, line.id)) throw fail(409, 'Ese movimiento ya está conciliado con otra línea.');
  d.prepare("UPDATE fin_bank_lines SET ledger_id = ?, match_status = 'conciliada', note = ? WHERE id = ?").run(l.id, str(b.note, 300) || 'Cruce manual', line.id);
  return { ok: true };
}

function estado({ desde, hasta }) {
  const d = db.get();
  const lineas = d.prepare("SELECT b.*, l.concept AS movimiento FROM fin_bank_lines b LEFT JOIN fin_ledger l ON l.id = b.ledger_id WHERE b.line_date BETWEEN ? AND ? ORDER BY b.match_status = 'pendiente' DESC, b.line_date DESC LIMIT 1000").all(desde, hasta);
  const sinExtracto = d.prepare(`SELECT l.id, l.kind, l.concept, l.amount_cop, l.movement_date FROM fin_ledger l WHERE l.status = 'registrado' AND l.approval_status != 'rechazado' AND l.movement_date BETWEEN ? AND ?
    AND NOT EXISTS (SELECT 1 FROM fin_bank_lines b WHERE b.ledger_id = l.id) ORDER BY l.movement_date DESC LIMIT 500`).all(desde, hasta);
  const c = (s) => lineas.filter((x) => x.match_status === s).length;
  return { lineas, conciliadas: c('conciliada'), pendientes: c('pendiente'), ignoradas: c('ignorada'), movimientos_sin_extracto: sinExtracto,
    nota: 'Una línea pendiente es dinero que se movió en el banco y no está en el libro (o al revés). Revíselas con el contador.' };
}

module.exports = { importar, conciliarAuto, conciliarManual, estado, parseMonto, parseFecha };
