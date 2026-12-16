'use strict';
// Utilidades comunes de la Dirección de Inteligencia Contable, Financiera y de Talento Profesional (Fase 8).
const db = require('../db');
const { todayIso } = require('../calendar-co');

const fail = (status, message, extra) => Object.assign(new Error(message), { status }, extra || {});
const str = (v, max = 2000) => (v == null ? '' : String(v).trim().slice(0, max));
const int = (v) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? n : null; };
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));

// Categorías de egresos (agente 2). Las devoluciones solo entran por sincronización.
const EGRESOS = {
  tecnologia: { label: 'Tecnología', sub: ['alojamiento', 'dominio', 'inteligencia_artificial', 'software', 'correo_y_mensajeria', 'pasarela_de_pagos', 'otros'] },
  publicidad: { label: 'Publicidad y mercadeo' },
  honorarios_profesionales: { label: 'Honorarios profesionales' },
  nomina: { label: 'Nómina' },
  seguridad_social: { label: 'Seguridad social y parafiscales' },
  impuestos: { label: 'Impuestos' },
  arriendo: { label: 'Arriendo' },
  servicios_publicos: { label: 'Servicios públicos e internet' },
  bancarios: { label: 'Gastos bancarios' },
  oficina: { label: 'Papelería y oficina' },
  capacitacion: { label: 'Capacitación' },
  otros: { label: 'Otros egresos' },
};
const INGRESOS_MANUALES = {
  servicios_fuera_de_plataforma: { label: 'Servicios cobrados fuera de la plataforma' },
  rendimientos_financieros: { label: 'Rendimientos financieros' },
  otros_ingresos: { label: 'Otros ingresos' },
};
const AUTOMATICAS = { servicios_plataforma: 'Servicios pagados en la plataforma', devoluciones: 'Devoluciones a clientes' };

const readSetting = (k, def) => { const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k); try { return r ? JSON.parse(r.value) : def; } catch { return def; } };
const writeSetting = (k, v) => db.get().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));

/** Periodo de consulta: por defecto, el mes en curso (hora de Colombia). */
function periodo(q = {}) {
  const hoy = todayIso();
  let desde = str(q.desde, 10), hasta = str(q.hasta, 10);
  if (!isDate(desde)) desde = hoy.slice(0, 8) + '01';
  if (!isDate(hasta)) hasta = hoy;
  if (desde > hasta) throw fail(400, 'La fecha inicial no puede ser posterior a la final.');
  return { desde, hasta };
}

function history(ledgerId, action, before, after, reason, userId) {
  db.get().prepare('INSERT INTO fin_ledger_history (ledger_id, action, before_json, after_json, reason, user_id) VALUES (?,?,?,?,?,?)')
    .run(ledgerId, action, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, reason || null, userId ?? null);
}

const runLog = (agent) => db.get().prepare('INSERT INTO agent_runs (agent, generator, ok, ms) VALUES (?,?,?,?)').run(agent, 'reglas', 1, 0);

module.exports = { fail, str, int, isDate, EGRESOS, INGRESOS_MANUALES, AUTOMATICAS, readSetting, writeSetting, periodo, history, runLog, todayIso };
