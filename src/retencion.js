'use strict';
// CONSERVACIÓN Y SUPRESIÓN DE DATOS (Fase 7, Ley 1581 de 2012).
// 1) purge(): borra a diario lo que ya no sirve: sesiones vencidas, retos de ingreso,
//    enlaces de recuperación y de cambio de correo vencidos o usados.
// 2) suprimir(): atiende una solicitud de SUPRESIÓN confirmada por la administración.
//    - No procede si hay expedientes activos o pagos pendientes (primero se cierran).
//    - Se CONSERVA, como excepción legal, lo que soporta pagos, contrataciones, devoluciones y
//      documentos entregados (soportes contables y del servicio profesional). El término exacto
//      de conservación lo verifica la abogada; la plataforma no lo fija.
//    - Lo demás se elimina: expedientes sin servicio pagado (con sus archivos), mensajes,
//      conversaciones con el asistente, notificaciones y autorizaciones a familiares.
//    - La cuenta queda anonimizada e inactiva (nombre, correo, documento y teléfono).
//    - Las copias de seguridad cifradas se renuevan solas según BACKUP_KEEP (14 por defecto).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./db');

const STORAGE = () => process.env.STORAGE_DIR || path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'files');

function purge() {
  const d = db.get();
  const r = {
    sesiones: d.prepare("DELETE FROM sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')").run().changes,
    retos_ingreso: d.prepare("DELETE FROM login_challenges WHERE expires_at < datetime('now')").run().changes,
    enlaces_contrasena: d.prepare("DELETE FROM password_resets WHERE expires_at < datetime('now', '-1 day') OR used_at < datetime('now', '-1 day')").run().changes,
    enlaces_correo: d.prepare("DELETE FROM email_changes WHERE expires_at < datetime('now', '-30 days') OR used_at < datetime('now', '-30 days')").run().changes,
  };
  if (Object.values(r).some(Boolean)) db.audit(null, 'depuracion_datos', 'sistema', null, null, JSON.stringify(r));
  return r;
}

/** Qué se eliminaría y qué se conservaría. No modifica nada. */
function plan(userId) {
  const d = db.get();
  const u = d.prepare("SELECT id, full_name, email, role, active FROM users WHERE id = ?").get(userId);
  if (!u) throw Object.assign(new Error('Titular no encontrado.'), { status: 404 });
  if (u.role !== 'client') throw Object.assign(new Error('La supresión desde aquí aplica a cuentas de clientes.'), { status: 400 });
  const cases = d.prepare('SELECT id, code, status FROM cases WHERE client_id = ?').all(userId);
  const bloqueos = [];
  const activos = cases.filter((c) => c.status !== 'cerrado');
  if (activos.length) bloqueos.push(`Hay ${activos.length} expediente(s) activo(s): ${activos.map((c) => c.code).join(', ')}. Ciérrelos primero.`);
  const pend = d.prepare("SELECT COUNT(*) n FROM orders WHERE client_id = ? AND status = 'pendiente_pago'").get(userId).n;
  if (pend) bloqueos.push(`Hay ${pend} pago(s) pendiente(s). Anúlelos o espere su confirmación.`);
  const retained = (c) => {
    const why = [];
    if (d.prepare("SELECT 1 FROM orders WHERE case_id = ? AND status = 'pagada'").get(c.id)) why.push('pagos');
    if (d.prepare('SELECT 1 FROM contracts WHERE case_id = ?').get(c.id)) why.push('contrataciones');
    if (d.prepare("SELECT 1 FROM legal_drafts WHERE case_id = ? AND status = 'entregado'").get(c.id)) why.push('documentos entregados');
    return why;
  };
  const conservar = [], eliminar = [];
  for (const c of cases) { const why = retained(c); (why.length ? conservar : eliminar).push({ id: c.id, code: c.code, motivo: why.join(', ') || null }); }
  const pagosSinCaso = d.prepare("SELECT COUNT(*) n FROM orders WHERE client_id = ? AND status = 'pagada' AND case_id IS NULL").get(userId).n;
  const reembolsos = d.prepare('SELECT COUNT(*) n FROM refunds WHERE client_id = ?').get(userId).n;
  return { titular: { id: u.id, nombre: u.full_name }, bloqueos, expedientes_a_eliminar: eliminar, expedientes_conservados: conservar, pagos_sin_expediente_conservados: pagosSinCaso, devoluciones_conservadas: reembolsos };
}

function suprimir(requestId, adminId, ip) {
  const d = db.get();
  const req = d.prepare('SELECT * FROM data_requests WHERE id = ?').get(requestId);
  if (!req) throw Object.assign(new Error('Solicitud no encontrada.'), { status: 404 });
  if (req.kind !== 'supresion') throw Object.assign(new Error('Esta acción solo aplica a solicitudes de supresión.'), { status: 400 });
  if (['resuelta', 'rechazada'].includes(req.status)) throw Object.assign(new Error('La solicitud ya fue atendida.'), { status: 409 });
  const p = plan(req.user_id);
  if (p.bloqueos.length) throw Object.assign(new Error(p.bloqueos.join(' ')), { status: 409 });
  const files = [];
  const anon = `Titular suprimido #${req.user_id}`;
  db.tx((t) => {
    for (const c of p.expedientes_a_eliminar) {
      for (const f of t.prepare('SELECT stored_name FROM case_documents WHERE case_id = ?').all(c.id)) files.push(f.stored_name);
      t.prepare('UPDATE appointments SET case_id = NULL WHERE case_id = ?').run(c.id);
      t.prepare('UPDATE satisfaction SET case_id = NULL WHERE case_id = ?').run(c.id);
      t.prepare("DELETE FROM orders WHERE case_id = ? AND status != 'pagada'").run(c.id);
      t.prepare('DELETE FROM conciliations WHERE case_id = ?').run(c.id);
      const reqId = t.prepare('SELECT request_id FROM cases WHERE id = ?').get(c.id).request_id;
      t.prepare('DELETE FROM cases WHERE id = ?').run(c.id);
      if (reqId) t.prepare("UPDATE requests SET summary = '[suprimido]' WHERE id = ?").run(reqId);
    }
    t.prepare("UPDATE requests SET summary = '[suprimido]' WHERE client_id = ? AND id NOT IN (SELECT request_id FROM cases WHERE request_id IS NOT NULL)").run(req.user_id);
    t.prepare("UPDATE messages SET body = '[contenido suprimido]' WHERE client_id = ?").run(req.user_id);
    t.prepare("UPDATE chat_logs SET content = '[contenido suprimido]' WHERE user_id = ?").run(req.user_id);
    t.prepare('UPDATE satisfaction SET comment = NULL WHERE client_id = ?').run(req.user_id);
    t.prepare("UPDATE appointments SET reason = '[suprimido]' WHERE client_id = ?").run(req.user_id);
    t.prepare('DELETE FROM notifications WHERE user_id = ?').run(req.user_id);
    t.prepare('DELETE FROM case_delegates WHERE client_id = ? OR delegate_user_id = ?').run(req.user_id, req.user_id);
    t.prepare('DELETE FROM sessions WHERE user_id = ?').run(req.user_id);
    t.prepare(`UPDATE users SET full_name = ?, email = ?, doc_number = NULL, phone = NULL, password_hash = ?, active = 0,
      totp_enabled = 0, totp_secret_enc = NULL, totp_recovery_json = NULL, updated_at = datetime('now') WHERE id = ?`)
      .run(anon, `suprimido-${req.user_id}@anonimo.invalid`, 'x' + crypto.randomBytes(16).toString('hex'), req.user_id);
    const keep = p.expedientes_conservados.length || p.pagos_sin_expediente_conservados || p.devoluciones_conservadas;
    const response = `Sus datos fueron suprimidos y su cuenta quedó anonimizada. Se eliminaron ${p.expedientes_a_eliminar.length} expediente(s) sin servicio pagado, con sus documentos, y el contenido de sus mensajes y conversaciones.`
      + (keep ? ` Por obligación legal se conservan, sin su nombre ni datos de contacto, los soportes de ${p.expedientes_conservados.length} expediente(s) con servicios pagados o documentos entregados y los registros contables de pagos y devoluciones, por el término que la ley exige.` : '');
    t.prepare("UPDATE data_requests SET status = 'resuelta', response = ?, resolved_by = ?, resolved_at = datetime('now') WHERE id = ?").run(response, adminId, requestId);
  });
  let borrados = 0;
  for (const f of files) { try { fs.rmSync(path.join(STORAGE(), path.basename(f))); borrados++; } catch { /* ya no existía */ } }
  db.audit(adminId, 'supresion_datos', 'users', req.user_id, ip, JSON.stringify({ eliminados: p.expedientes_a_eliminar.length, conservados: p.expedientes_conservados.length, archivos: borrados }));
  return { ok: true, ...p, archivos_borrados: borrados };
}

module.exports = { purge, plan, suprimir };
