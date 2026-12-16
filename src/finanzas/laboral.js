'use strict';
// PARÁMETROS LEGALES Y COSTO LABORAL (modalidad C).
// Ningún porcentaje viene precargado: el contador registra cada valor con su fuente y su fecha de
// vigencia. El salario mínimo y el auxilio de transporte son los que ya registra la administración
// en Configuración. Si falta un parámetro, el costo se muestra como incompleto, nunca inventado.
const db = require('../db');
const { fail, str, isDate, todayIso } = require('./comun');

const PARAMS = {
  salud_empleador: { label: 'Aporte a salud a cargo del empleador (según su caso; el contador determina si aplica exoneración)', unidad: '%' },
  pension_empleador: { label: 'Aporte a pensión a cargo del empleador', unidad: '%' },
  caja_compensacion: { label: 'Caja de compensación familiar', unidad: '%' },
  icbf: { label: 'ICBF (según su caso; el contador determina si aplica exoneración)', unidad: '%' },
  sena: { label: 'SENA (según su caso; el contador determina si aplica exoneración)', unidad: '%' },
  arl_I: { label: 'ARL riesgo I', unidad: '%' }, arl_II: { label: 'ARL riesgo II', unidad: '%' }, arl_III: { label: 'ARL riesgo III', unidad: '%' },
  arl_IV: { label: 'ARL riesgo IV', unidad: '%' }, arl_V: { label: 'ARL riesgo V', unidad: '%' },
  cesantias: { label: 'Cesantías (provisión mensual sobre salario más auxilio)', unidad: '%' },
  intereses_cesantias: { label: 'Intereses sobre cesantías (porcentaje anual sobre las cesantías)', unidad: '%' },
  prima: { label: 'Prima de servicios (provisión mensual sobre salario más auxilio)', unidad: '%' },
  vacaciones: { label: 'Vacaciones (provisión mensual sobre salario)', unidad: '%' },
  dotacion_mensual: { label: 'Dotación (valor mensual promedio, cuando aplique)', unidad: 'COP' },
};
const setting = (k) => { const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k); const n = r ? Number(String(r.value).replace(/"/g, '')) : NaN; return Number.isFinite(n) && n > 0 ? n : null; };

function vigentes(fecha = todayIso()) {
  const rows = db.get().prepare(`SELECT p.*, u.full_name AS registrado_por FROM fin_parameters p LEFT JOIN users u ON u.id = p.registered_by
    WHERE p.valid_from <= ? AND p.id = (SELECT p2.id FROM fin_parameters p2 WHERE p2.key = p.key AND p2.valid_from <= ? ORDER BY p2.valid_from DESC, p2.id DESC LIMIT 1)`).all(fecha, fecha);
  const out = {};
  for (const r of rows) out[r.key] = r;
  return out;
}

function catalogo() {
  const v = vigentes();
  return { parametros: Object.entries(PARAMS).map(([key, p]) => ({ key, ...p, vigente: v[key] || null })), smmlv: setting('smmlv'), auxilio_transporte: setting('auxilio_transporte'),
    historial: db.get().prepare('SELECT p.key, p.value, p.source, p.valid_from, p.created_at, u.full_name AS registrado_por FROM fin_parameters p LEFT JOIN users u ON u.id = p.registered_by ORDER BY p.id DESC LIMIT 100').all() };
}

function registrar(b, user) {
  const key = str(b.key, 40);
  if (!PARAMS[key]) throw fail(400, 'Parámetro no válido.');
  const value = Number(b.value);
  if (!Number.isFinite(value) || value < 0) throw fail(400, 'El valor debe ser un número mayor o igual a cero.');
  if (PARAMS[key].unidad === '%' && value > 100) throw fail(400, 'Un porcentaje no puede ser mayor que 100.');
  const source = str(b.source, 300);
  if (source.length < 5) throw fail(400, 'Indique la fuente oficial del valor (norma, resolución o publicación).');
  const from = str(b.valid_from, 10);
  if (!isDate(from)) throw fail(400, 'Indique desde qué fecha rige el valor.');
  db.get().prepare('INSERT INTO fin_parameters (key, value, source, valid_from, registered_by) VALUES (?,?,?,?,?)').run(key, value, source, from, user.id);
  return catalogo();
}

/** Costo mensual estimado de una vinculación laboral con los parámetros vigentes. */
function costo({ salary, transport_aid, arl_class }) {
  const s = Math.round(Number(salary));
  if (!Number.isFinite(s) || s <= 0) throw fail(400, 'Indique el salario mensual.');
  const v = vigentes();
  const faltantes = [];
  const pct = (k) => { if (!v[k]) { faltantes.push(k); return null; } return v[k].value / 100; };
  const smmlv = setting('smmlv');
  let aux = 0;
  if (transport_aid) { aux = setting('auxilio_transporte'); if (aux == null) { faltantes.push('auxilio_transporte'); aux = 0; } }
  const comps = [];
  const add = (concepto, factor, base) => comps.push({ concepto, valor: factor == null ? null : Math.round(base * factor) });
  comps.push({ concepto: 'Salario', valor: s });
  if (transport_aid) comps.push({ concepto: 'Auxilio de transporte', valor: setting('auxilio_transporte') });
  add('Salud (empleador)', pct('salud_empleador'), s);
  add('Pensión (empleador)', pct('pension_empleador'), s);
  const arlKey = 'arl_' + (['I', 'II', 'III', 'IV', 'V'].includes(arl_class) ? arl_class : 'I');
  add(`ARL (riesgo ${arlKey.slice(4)})`, pct(arlKey), s);
  add('Caja de compensación', pct('caja_compensacion'), s);
  add('ICBF', pct('icbf'), s);
  add('SENA', pct('sena'), s);
  const fCes = pct('cesantias');
  add('Cesantías', fCes, s + aux);
  const fInt = pct('intereses_cesantias');
  comps.push({ concepto: 'Intereses sobre cesantías', valor: fCes == null || fInt == null ? null : Math.round(((s + aux) * fCes * fInt) / 12) });
  add('Prima de servicios', pct('prima'), s + aux);
  add('Vacaciones', pct('vacaciones'), s);
  if (v.dotacion_mensual) comps.push({ concepto: 'Dotación', valor: Math.round(v.dotacion_mensual.value) });
  const completo = !faltantes.length;
  const advertencias = [];
  if (smmlv && s < smmlv) advertencias.push('El salario registrado es inferior al salario mínimo registrado en Configuración.');
  if (!smmlv) advertencias.push('El salario mínimo no está registrado en Configuración.');
  return { componentes: comps, total: comps.reduce((t, c) => t + (c.valor || 0), 0), completo, faltantes: [...new Set(faltantes)].map((k) => (PARAMS[k] ? PARAMS[k].label : 'Auxilio de transporte (Configuración)')), advertencias,
    nota: completo ? 'Estimación con los parámetros vigentes registrados por el contador. Valídela con él antes de decidir.' : 'Estimación incompleta: faltan parámetros. El total no incluye esos conceptos.' };
}

module.exports = { PARAMS, vigentes, catalogo, registrar, costo, setting };
