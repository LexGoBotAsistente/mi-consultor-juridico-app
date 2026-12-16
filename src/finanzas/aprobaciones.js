'use strict';
// REGISTRO DE APROBACIONES. Las decisiones sobre contratación, honorarios, bonificaciones, pagos,
// presupuestos, gastos, políticas financieras, accionistas y estructura societaria son de la fundadora.
// Los agentes solo crean solicitudes; nadie más que la administración las decide.
const db = require('../db');
const { fail, str, int, history } = require('./comun');

function listar(estado) {
  const where = ['pendiente', 'aprobada', 'rechazada'].includes(estado) ? 'WHERE a.status = ?' : '';
  return db.get().prepare(`SELECT a.*, r.full_name AS solicitado_por, x.full_name AS decidido_por FROM fin_approvals a
    LEFT JOIN users r ON r.id = a.requested_by LEFT JOIN users x ON x.id = a.decided_by ${where} ORDER BY (a.status = 'pendiente') DESC, a.id DESC LIMIT 300`).all(...(where ? [estado] : []));
}

function decidir(id, b, user, ip) {
  if (user.role !== 'admin') throw fail(403, 'Solo la fundadora (administración) decide las aprobaciones.');
  const ap = db.get().prepare('SELECT * FROM fin_approvals WHERE id = ?').get(int(id));
  if (!ap) throw fail(404, 'Solicitud no encontrada.');
  if (ap.status !== 'pendiente') throw fail(409, 'Esta solicitud ya fue decidida.');
  const decision = str(b.decision, 20);
  if (!['aprobada', 'rechazada'].includes(decision)) throw fail(400, 'Decisión no válida.');
  const note = str(b.note, 500);
  if (decision === 'rechazada' && note.length < 5) throw fail(400, 'Indique el motivo del rechazo.');
  db.tx((d) => {
    d.prepare("UPDATE fin_approvals SET status = ?, decided_by = ?, decided_at = datetime('now'), decision_note = ? WHERE id = ?").run(decision, user.id, note || null, ap.id);
    if (ap.entity === 'fin_ledger' && ap.entity_id) {
      const st = decision === 'aprobada' ? 'aprobado' : 'rechazado';
      d.prepare('UPDATE fin_ledger SET approval_status = ? WHERE id = ?').run(st, ap.entity_id);
      history(ap.entity_id, 'decision_' + st, { approval_status: 'pendiente' }, { approval_status: st }, note || null, user.id);
    }
    // Etapa B: honorarios, nómina e incentivos causados.
    if (ap.entity === 'fin_fees' && ap.entity_id) {
      const f = d.prepare('SELECT status FROM fin_fees WHERE id = ?').get(ap.entity_id);
      if (ap.kind === 'honorario' && f && f.status === 'causado') d.prepare('UPDATE fin_fees SET status = ? WHERE id = ?').run(decision === 'aprobada' ? 'aprobado' : 'anulado', ap.entity_id);
      // Devolución sobre un servicio con honorario: aprobar = mantener; rechazar = anular si aún no se pagó.
      if (ap.kind === 'devolucion_honorario' && decision === 'rechazada' && f && f.status !== 'pagado') {
        d.prepare("UPDATE fin_fees SET status = 'anulado', note = ? WHERE id = ?").run('Anulado por devolución: ' + note, ap.entity_id);
        d.prepare("UPDATE fin_approvals SET status = 'rechazada', decided_by = ?, decided_at = datetime('now'), decision_note = 'Anulado por devolución' WHERE entity = 'fin_fees' AND entity_id = ? AND status = 'pendiente' AND id != ?").run(user.id, ap.entity_id, ap.id);
      }
    }
  });
  db.audit(user.id, 'aprobacion_' + decision, 'fin_approvals', ap.id, ip, ap.title);
  return { ok: true };
}

const pendientes = () => db.get().prepare("SELECT COUNT(*) n FROM fin_approvals WHERE status = 'pendiente'").get().n;

module.exports = { listar, decidir, pendientes };
