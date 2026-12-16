'use strict';
// GESTIÓN DE INCIDENTES DE SEGURIDAD (Fase 7).
// Registra incidentes detectados por el sistema o reportados por el equipo, avisa a la
// administración y guarda el seguimiento: contención, causa, acciones y, si hubo datos
// personales comprometidos, la constancia del reporte a la Superintendencia de Industria
// y Comercio y del aviso a los titulares (Ley 1581 de 2012). La plataforma NO envía el
// reporte a la SIC: lo prepara para que la responsable lo presente por el canal oficial.
const db = require('./db');

const SEVERIDAD = ['baja', 'media', 'alta'];
const ESTADOS = ['abierto', 'en_investigacion', 'contenido', 'cerrado'];

/** Crea un incidente. Con dedupeKey, no repite el mismo incidente automático el mismo día. */
function record({ kind, severity = 'media', title, description, userId = null, dedupeKey = null, personalData = false }) {
  const key = dedupeKey ? `${dedupeKey}:${new Date().toISOString().slice(0, 10)}` : null;
  if (key && db.get().prepare('SELECT 1 FROM security_incidents WHERE dedupe_key = ?').get(key)) return null;
  const id = Number(db.get().prepare(`INSERT INTO security_incidents (kind, severity, title, description, detected_by, reported_by, dedupe_key, affects_personal_data)
    VALUES (?,?,?,?,?,?,?,?)`).run(kind, SEVERIDAD.includes(severity) ? severity : 'media', String(title).slice(0, 200), String(description || '').slice(0, 4000),
    userId ? 'equipo' : 'sistema', userId, key, personalData ? 1 : 0).lastInsertRowid);
  for (const a of db.get().prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all()) {
    db.notify(a.id, `${severity === 'alta' ? 'URGENTE — ' : ''}Incidente de seguridad`, `${title}. Revíselo en Auditoría e integraciones → Incidentes.`);
  }
  db.audit(userId, 'incidente_registrado', 'security_incidents', id, null, kind);
  return id;
}

// ---------- Detección automática ----------
function onAccountLocked(user, ip) {
  return record({ kind: 'bloqueo_cuenta', severity: user.role === 'client' ? 'baja' : 'media', dedupeKey: `bloqueo:${user.id}`,
    title: `Cuenta bloqueada por intentos fallidos (${user.role === 'client' ? 'cliente' : 'equipo'})`,
    description: `Se bloqueó temporalmente el ingreso de la cuenta #${user.id} tras varios intentos fallidos. Última IP: ${ip || 'desconocida'}. Verificar con la persona si fue ella.` });
}
function checkFailedLoginsFromIp(ip) {
  const n = db.get().prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'login_fallido' AND ip = ? AND created_at >= datetime('now', '-15 minutes')").get(ip).n;
  if (n >= 20) return record({ kind: 'intentos_masivos', severity: 'alta', dedupeKey: `ip:${ip}`, title: 'Muchos intentos fallidos de ingreso desde una misma dirección',
    description: `${n} intentos fallidos en 15 minutos desde ${ip}. Posible ataque de contraseñas. Considerar bloquear la IP en el proveedor de hosting.` });
  return null;
}
function checkAccessDenied(userId) {
  if (!userId) return null;
  const n = db.get().prepare("SELECT COUNT(*) n FROM audit_log WHERE action = 'acceso_denegado' AND user_id = ? AND created_at >= datetime('now', '-10 minutes')").get(userId).n;
  if (n >= 10) return record({ kind: 'accesos_denegados', severity: 'media', dedupeKey: `denegado:${userId}`, title: 'Una cuenta intentó muchas veces entrar a secciones sin permiso',
    description: `La cuenta #${userId} tuvo ${n} accesos denegados en 10 minutos. Revisar si es un error de uso o un intento de acceso indebido.` });
  return null;
}

function update(id, b, userId) {
  const i = db.get().prepare('SELECT * FROM security_incidents WHERE id = ?').get(id);
  if (!i) throw Object.assign(new Error('Incidente no encontrado.'), { status: 404 });
  const status = ESTADOS.includes(b.status) ? b.status : i.status;
  const actions = b.actions !== undefined ? String(b.actions).slice(0, 4000) : i.actions;
  const rootCause = b.root_cause !== undefined ? String(b.root_cause).slice(0, 2000) : i.root_cause;
  const personal = b.affects_personal_data !== undefined ? (b.affects_personal_data ? 1 : 0) : i.affects_personal_data;
  if (status === 'cerrado' && (!actions || !rootCause)) throw Object.assign(new Error('Para cerrar el incidente registre la causa y las acciones tomadas.'), { status: 400 });
  if (status === 'cerrado' && personal && (!i.reported_sic_at && !b.reported_sic_at)) throw Object.assign(new Error('El incidente compromete datos personales: registre la fecha del reporte a la SIC antes de cerrarlo.'), { status: 400 });
  const dateOrKeep = (v, old) => (v === undefined ? old : (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? v : null));
  db.get().prepare(`UPDATE security_incidents SET status = ?, actions = ?, root_cause = ?, affects_personal_data = ?, holders_affected = ?, reported_sic_at = ?, notified_holders_at = ?,
    closed_at = ${status === 'cerrado' ? "COALESCE(closed_at, datetime('now'))" : 'NULL'} WHERE id = ?`)
    .run(status, actions, rootCause, personal, b.holders_affected !== undefined ? Number(b.holders_affected) || 0 : i.holders_affected,
      dateOrKeep(b.reported_sic_at, i.reported_sic_at), dateOrKeep(b.notified_holders_at, i.notified_holders_at), id);
  db.audit(userId, 'actualizar_incidente', 'security_incidents', id, null, status);
  return db.get().prepare('SELECT * FROM security_incidents WHERE id = ?').get(id);
}

/** Borrador de informe para la SIC (texto). La responsable lo revisa y lo presenta por el canal oficial. */
function sicDraft(id) {
  const i = db.get().prepare('SELECT * FROM security_incidents WHERE id = ?').get(id);
  if (!i) throw Object.assign(new Error('Incidente no encontrado.'), { status: 404 });
  return `BORRADOR — INFORME DE INCIDENTE DE SEGURIDAD DE DATOS PERSONALES
Responsable del tratamiento: Mi Consultor Jurídico
Incidente No. ${i.id} · Registrado: ${i.created_at} · Severidad: ${i.severity}
Tipo: ${i.kind}
Descripción: ${i.description}
Titulares posiblemente afectados: ${i.holders_affected ?? 'por determinar'}
Causa identificada: ${i.root_cause || 'en investigación'}
Medidas adoptadas: ${i.actions || 'en curso'}
Aviso a los titulares: ${i.notified_holders_at || 'pendiente'}

NOTA: Borrador generado por la plataforma. La abogada verifica el término, el formato y el canal oficial de reporte ante la Superintendencia de Industria y Comercio antes de presentarlo.`;
}

module.exports = { record, onAccountLocked, checkFailedLoginsFromIp, checkAccessDenied, update, sicDraft, ESTADOS, SEVERIDAD };
