'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const bcrypt = require('bcryptjs');
const db = require('./db');

const SESSION_DAYS = 7;
const COOKIE = 'mcj_sid';

// ---------- Clave de cifrado de documentos (AES-256-GCM) ----------
let fileKey;
function getFileKey() {
  if (fileKey) return fileKey;
  if (process.env.FILE_ENCRYPTION_KEY) {
    fileKey = Buffer.from(process.env.FILE_ENCRYPTION_KEY, 'base64');
  } else {
    // Solo desarrollo: clave local generada. En producción usar un gestor de secretos (KMS).
    const p = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), '.dev-file-key');
    fs.mkdirSync(path.dirname(p), { recursive: true });
    if (!fs.existsSync(p)) fs.writeFileSync(p, crypto.randomBytes(32).toString('base64'), { mode: 0o600 });
    fileKey = Buffer.from(fs.readFileSync(p, 'utf8'), 'base64');
  }
  if (fileKey.length !== 32) throw new Error('FILE_ENCRYPTION_KEY debe ser de 32 bytes en base64');
  return fileKey;
}

// Huella de la clave de archivos (para derivar la clave de copias en desarrollo; nunca expone la clave).
const encryptionKeyFingerprint = () => crypto.createHash('sha256').update(getFileKey()).digest();

function encryptBuffer(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', getFileKey(), iv);
  const enc = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), enc]);
}

function decryptBuffer(buf) {
  const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), data = buf.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', getFileKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]);
}

// ---------- Contraseñas ----------
function validatePassword(p) {
  if (typeof p !== 'string' || p.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) return 'La contraseña debe combinar letras y números.';
  return null;
}
const hashPassword = (p) => bcrypt.hashSync(p, 12);
const checkPassword = (p, h) => bcrypt.compareSync(p, h);

// ---------- Sesiones ----------
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function createSession(res, userId, req) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  db.get().prepare("INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent, last_seen_at) VALUES (?,?,?,?,?, datetime('now'))")
    .run(sha256(token), userId, expires.toISOString(), req ? String(req.ip || '').slice(0, 64) : null, req ? String(req.headers['user-agent'] || '').slice(0, 200) : null);
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'strict', secure: process.env.NODE_ENV === 'production',
    expires, path: '/',
  });
}

function destroySession(req, res) {
  const t = readCookie(req);
  if (t) db.get().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(t));
  res.clearCookie(COOKIE, { path: '/' });
}

function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return decodeURIComponent(v.join('='));
  }
  return null;
}

function loadUser(req, _res, next) {
  req.user = null;
  const t = readCookie(req);
  if (t) {
    const h = sha256(t);
    const row = db.get().prepare(`SELECT u.id, u.email, u.full_name, u.role, u.is_company, u.phone, u.totp_enabled, s.expires_at, s.last_seen_at
      FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND u.active = 1`).get(h);
    if (row && new Date(row.expires_at) > new Date()) {
      // Actividad de la sesión (como máximo una escritura cada 5 minutos).
      if (!row.last_seen_at || Date.now() - new Date(row.last_seen_at.replace(' ', 'T') + 'Z').getTime() > 300e3) db.get().prepare("UPDATE sessions SET last_seen_at = datetime('now') WHERE token_hash = ?").run(h);
      delete row.expires_at; delete row.last_seen_at;
      row.totp_enabled = Boolean(row.totp_enabled);
      req.user = row;
      req.sessionHash = h;
    }
  }
  next();
}

function requireAuth(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Debe iniciar sesión.' });
    if (roles.length && !roles.includes(req.user.role)) {
      db.audit(req.user.id, 'acceso_denegado', 'ruta', req.originalUrl, req.ip);
      require('./incidentes').checkAccessDenied(req.user.id);
      return res.status(403).json({ error: 'No tiene permisos para esta acción.' });
    }
    next();
  };
}

const isStaff = (u) => u && (u.role === 'lawyer' || u.role === 'admin');
// Puede ver archivos de expedientes: abogada, administración y asistente (no el área comercial).
const canSeeCaseFiles = (u) => u && ['lawyer', 'admin', 'assistant'].includes(u.role);
const isInternal = (u) => u && u.role !== 'client';

// Protección CSRF complementaria a SameSite=Strict: las mutaciones de la API deben
// enviar la cabecera X-Requested-With (los formularios de otros sitios no pueden hacerlo).
function csrfGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path.startsWith('/api/webhooks/')) return next(); // autenticados por firma HMAC
  if (req.get('X-Requested-With') !== 'mcj') return res.status(403).json({ error: 'Solicitud no válida (CSRF).' });
  next();
}

module.exports = {
  encryptBuffer, decryptBuffer, validatePassword, hashPassword, checkPassword,
  createSession, destroySession, loadUser, requireAuth, isStaff, canSeeCaseFiles, isInternal, csrfGuard, sha256, readCookie, encryptionKeyFingerprint,
};
