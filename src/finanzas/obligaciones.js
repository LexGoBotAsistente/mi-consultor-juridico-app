'use strict';
// AGENTE 7 — CONTROL TRIBUTARIO Y DE NÓMINA.
// Calendario de vencimientos (impuestos, seguridad social, nómina, reportes) que registra el contador
// desde fuentes oficiales, alertas de lo próximo y lo vencido, obligaciones de cada modalidad e
// información del periodo para el contador. No presenta declaraciones ni paga nada.
const db = require('../db');
const { fail, str, int, isDate, runLog, todayIso } = require('./comun');
const talento = require('./talento');

const TIPOS = ['impuesto', 'seguridad_social', 'nomina', 'reporte', 'otro'];

function crear(b, user) {
  const kind = str(b.kind, 20), title = str(b.title, 200), due = str(b.due_date, 10), source = str(b.source, 300);
  if (!TIPOS.includes(kind)) throw fail(400, 'Tipo de obligación no válido.');
  if (title.length < 3) throw fail(400, 'Describa la obligación.');
  if (!isDate(due)) throw fail(400, 'Indique la fecha de vencimiento.');
  if (source.length < 5) throw fail(400, 'Indique la fuente de la fecha (calendario tributario oficial, resolución, etc.).');
  const amount = b.amount_estimate ? int(b.amount_estimate) : null;
  return { id: Number(db.get().prepare('INSERT INTO fin_obligations (kind, title, period, due_date, responsible, amount_estimate, source, created_by) VALUES (?,?,?,?,?,?,?,?)')
    .run(kind, title, str(b.period, 20) || null, due, str(b.responsible, 120) || null, amount && amount > 0 ? amount : null, source, user.id).lastInsertRowid) };
}

function actualizar(id, b) {
  const o = db.get().prepare('SELECT * FROM fin_obligations WHERE id = ?').get(int(id));
  if (!o) throw fail(404, 'Obligación no encontrada.');
  const status = str(b.status, 20);
  if (!['cumplida', 'no_aplica', 'pendiente'].includes(status)) throw fail(400, 'Estado no válido.');
  const ev = str(b.evidence_ref, 200);
  if (status === 'cumplida' && ev.length < 3) throw fail(400, 'Indique el soporte del cumplimiento (número de formulario, planilla o radicado).');
  if (status === 'no_aplica' && ev.length < 3) throw fail(400, 'Explique por qué no aplica.');
  db.get().prepare("UPDATE fin_obligations SET status = ?, evidence_ref = ?, completed_at = CASE WHEN ? = 'pendiente' THEN NULL ELSE datetime('now') END WHERE id = ?").run(status, ev || null, status, o.id);
  return { ok: true };
}

function listar(estado) {
  const w = ['pendiente', 'cumplida', 'no_aplica'].includes(estado) ? 'WHERE status = ?' : '';
  return db.get().prepare(`SELECT * FROM fin_obligations ${w} ORDER BY due_date LIMIT 500`).all(...(w ? [estado] : []));
}

function alertas(dias = 15) {
  const hoy = todayIso();
  const pend = db.get().prepare("SELECT * FROM fin_obligations WHERE status = 'pendiente' AND due_date <= date(?, '+' || ? || ' days') ORDER BY due_date").all(hoy, dias);
  return { vencidas: pend.filter((o) => o.due_date < hoy), proximas: pend.filter((o) => o.due_date >= hoy) };
}

/** Obligaciones que se derivan de cada vinculación activa (recordatorio, no norma). */
function porModalidad() {
  return talento.fichas().filter((f) => f.modality && f.active).map((f) => ({ profesional: f.full_name, modalidad: talento.MODALIDADES[f.modality], obligaciones: talento.OBLIGACIONES[f.modality] }));
}

/** Información del periodo para el contador. */
function informeContador(period) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period || '')) throw fail(400, 'Indique el periodo como AAAA-MM.');
  const d = db.get();
  runLog('control_tributario_nomina');
  return {
    periodo: period,
    ingresos: d.prepare("SELECT category, COUNT(*) n, SUM(amount_cop) total FROM fin_ledger WHERE kind = 'ingreso' AND status = 'registrado' AND substr(movement_date,1,7) = ? GROUP BY category").all(period),
    egresos: d.prepare("SELECT category, nature, COUNT(*) n, SUM(amount_cop) total FROM fin_ledger WHERE kind = 'egreso' AND status = 'registrado' AND approval_status != 'rechazado' AND substr(movement_date,1,7) = ? GROUP BY category, nature").all(period),
    sin_soporte: d.prepare("SELECT COUNT(*) n FROM fin_ledger l WHERE source = 'manual' AND status = 'registrado' AND substr(movement_date,1,7) = ? AND NOT EXISTS (SELECT 1 FROM fin_supports s WHERE s.ledger_id = l.id)").get(period).n,
    pagos_sin_factura: d.prepare("SELECT COUNT(*) n, COALESCE(SUM(amount_cop),0) total FROM orders WHERE status = 'pagada' AND (invoice_number IS NULL OR invoice_number = '') AND substr(date(COALESCE(paid_at, created_at), '-5 hours'),1,7) = ?").get(period),
    honorarios: d.prepare('SELECT u.full_name AS profesional, f.source, f.status, COUNT(*) n, SUM(f.amount_cop) total FROM fin_fees f JOIN users u ON u.id = f.user_id WHERE f.period = ? GROUP BY f.user_id, f.source, f.status').all(period),
    obligaciones: d.prepare("SELECT kind, title, due_date, status, evidence_ref FROM fin_obligations WHERE period = ? OR substr(due_date,1,7) = ? ORDER BY due_date").all(period, period),
    por_modalidad: porModalidad(),
  };
}

module.exports = { TIPOS, crear, actualizar, listar, alertas, porModalidad, informeContador };
