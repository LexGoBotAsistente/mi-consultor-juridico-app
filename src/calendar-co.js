'use strict';
// Días hábiles en Colombia: excluye sábados, domingos y festivos (Ley 51 de 1983,
// "Ley Emiliani", que traslada ciertos festivos al lunes siguiente) y los festivos
// ligados a la Pascua. Es una herramienta de ESTIMACIÓN: el abogado debe confirmar
// el cómputo de términos en cada caso (p. ej. vacancia judicial, horarios de radicación).

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const utc = (y, m, d) => new Date(Date.UTC(y, m - 1, d));

function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(y, month, day);
}
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
const nextMonday = (d) => { const w = d.getUTCDay(); return w === 1 ? d : addDays(d, (8 - w) % 7); };

const cache = new Map();
function holidays(y) {
  if (cache.has(y)) return cache.get(y);
  const fixed = [[1, 1], [5, 1], [7, 20], [8, 7], [12, 8], [12, 25]].map(([m, d]) => utc(y, m, d));
  const moved = [[1, 6], [3, 19], [6, 29], [8, 15], [10, 12], [11, 1], [11, 11]].map(([m, d]) => nextMonday(utc(y, m, d)));
  const e = easter(y);
  const easterBased = [addDays(e, -3), addDays(e, -2), nextMonday(addDays(e, 39)), nextMonday(addDays(e, 60)), nextMonday(addDays(e, 68))];
  const set = new Set([...fixed, ...moved, ...easterBased].map(iso));
  cache.set(y, set);
  return set;
}

function isBusinessDay(d) {
  const w = d.getUTCDay();
  return w !== 0 && w !== 6 && !holidays(d.getUTCFullYear()).has(iso(d));
}

/** Suma `n` días hábiles a partir del día siguiente a `fromIso` (YYYY-MM-DD). */
function addBusinessDays(fromIso, n) {
  const [y, m, d] = fromIso.slice(0, 10).split('-').map(Number);
  let cur = utc(y, m, d);
  let left = n;
  while (left > 0) {
    cur = addDays(cur, 1);
    if (isBusinessDay(cur)) left--;
  }
  return iso(cur);
}

function todayIso() {
  // Fecha en Colombia (UTC-5, sin horario de verano)
  return iso(new Date(Date.now() - 5 * 3600e3));
}

module.exports = { addBusinessDays, holidays, isBusinessDay, todayIso, easter, iso };
