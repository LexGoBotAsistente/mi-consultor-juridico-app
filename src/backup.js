'use strict';
// COPIAS DE SEGURIDAD CIFRADAS (Fase 7).
// - La base de datos se copia en caliente (VACUUM INTO) y se cifra con AES-256-GCM usando
//   BACKUP_ENCRYPTION_KEY (32 bytes en base64). Sin esa variable se usa la clave de archivos,
//   lo que solo se admite fuera de producción.
// - Cada copia lleva un manifiesto con su huella SHA-256 y los conteos principales.
// - Los archivos de expedientes ya están cifrados en STORAGE_DIR; se copian (solo los nuevos)
//   a BACKUP_DIR/archivos para que la copia sea completa.
// - verify() hace una PRUEBA DE RESTAURACIÓN: descifra la copia en una carpeta temporal, la abre,
//   revisa su integridad y que todos los documentos registrados existan, y luego la borra.
// Para que la copia sirva ante la pérdida del servidor, BACKUP_DIR debe estar en otro disco o
// sincronizarse con un almacenamiento externo (se define al elegir proveedor de hosting).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const db = require('./db');

const DATA = () => process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DIR = () => process.env.BACKUP_DIR || path.join(DATA(), 'backups');
const STORAGE = () => process.env.STORAGE_DIR || path.join(DATA(), 'files');
const KEEP = () => Number(process.env.BACKUP_KEEP || 14);
const MAGIC = Buffer.from('MCJBAK1');

function key() {
  if (process.env.BACKUP_ENCRYPTION_KEY) {
    const k = Buffer.from(process.env.BACKUP_ENCRYPTION_KEY, 'base64');
    if (k.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY debe ser de 32 bytes en base64');
    return k;
  }
  if (process.env.NODE_ENV === 'production') throw new Error('Falta BACKUP_ENCRYPTION_KEY en producción.');
  return crypto.createHash('sha256').update('mcj-backup-dev').update(require('./security').encryptionKeyFingerprint()).digest();
}
function encrypt(buf) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, iv, c.getAuthTag(), enc]);
}
function decrypt(buf) {
  if (!buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('El archivo no es una copia de Mi Consultor Jurídico.');
  const o = MAGIC.length, iv = buf.subarray(o, o + 12), tag = buf.subarray(o + 12, o + 28);
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(buf.subarray(o + 28)), d.final()]);
}

function counts(d) {
  const n = (t) => { try { return d.prepare(`SELECT COUNT(*) n FROM ${t}`).get().n; } catch { return null; } };
  return { usuarios: n('users'), expedientes: n('cases'), documentos: n('case_documents'), pagos: n('orders'), auditoria: n('audit_log') };
}

function syncFiles() {
  const src = STORAGE(), dst = path.join(DIR(), 'archivos');
  if (!fs.existsSync(src)) return 0;
  fs.mkdirSync(dst, { recursive: true, mode: 0o700 });
  let copied = 0;
  for (const f of fs.readdirSync(src)) {
    const to = path.join(dst, f);
    if (!fs.existsSync(to) && fs.statSync(path.join(src, f)).isFile()) { fs.copyFileSync(path.join(src, f), to); copied++; }
  }
  return copied;
}

function run() {
  fs.mkdirSync(DIR(), { recursive: true, mode: 0o700 });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mcj-bak-')), 'db.sqlite');
  try {
    db.get().prepare('VACUUM INTO ?').run(tmp);
    const plain = fs.readFileSync(tmp);
    const file = path.join(DIR(), `mcj-${stamp}.sqlite.enc`);
    fs.writeFileSync(file, encrypt(plain), { mode: 0o600 });
    const manifest = { archivo: path.basename(file), creado: new Date().toISOString(), sha256: crypto.createHash('sha256').update(plain).digest('hex'), bytes: plain.length, conteos: counts(db.get()) };
    fs.writeFileSync(file + '.json', JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const archivos = syncFiles();
    // Rotación: conserva las últimas KEEP copias (las antiguas sin cifrar de versiones previas también se rotan).
    const all = fs.readdirSync(DIR()).filter((f) => /^mcj-.*\.sqlite(\.enc)?$/.test(f)).sort();
    for (const old of all.slice(0, Math.max(0, all.length - KEEP()))) { fs.rmSync(path.join(DIR(), old), { force: true }); fs.rmSync(path.join(DIR(), old + '.json'), { force: true }); }
    db.audit(null, 'copia_seguridad', 'database', null, null, path.basename(file));
    return { file, manifest, archivos_copiados: archivos };
  } finally { fs.rmSync(path.dirname(tmp), { recursive: true, force: true }); }
}

function list() {
  if (!fs.existsSync(DIR())) return [];
  return fs.readdirSync(DIR()).filter((f) => /^mcj-.*\.sqlite\.enc$/.test(f)).sort().reverse().map((f) => {
    let m = {}; try { m = JSON.parse(fs.readFileSync(path.join(DIR(), f + '.json'), 'utf8')); } catch { /* sin manifiesto */ }
    return { archivo: f, creado: m.creado || null, bytes: fs.statSync(path.join(DIR(), f)).size, conteos: m.conteos || null };
  });
}

/** Restaura una copia a un archivo NUEVO (nunca sobrescribe). Devuelve la ruta. */
function restoreTo(name, dest) {
  if (!/^mcj-[\w-]+\.sqlite\.enc$/.test(name)) throw Object.assign(new Error('Nombre de copia no válido.'), { status: 400 });
  const file = path.join(DIR(), name);
  if (!fs.existsSync(file)) throw Object.assign(new Error('Copia no encontrada.'), { status: 404 });
  if (fs.existsSync(dest)) throw new Error('El destino ya existe: no se sobrescribe nada.');
  const plain = decrypt(fs.readFileSync(file));
  let m = null; try { m = JSON.parse(fs.readFileSync(file + '.json', 'utf8')); } catch { /* sin manifiesto */ }
  if (m && crypto.createHash('sha256').update(plain).digest('hex') !== m.sha256) throw new Error('La huella de la copia no coincide con su manifiesto.');
  fs.writeFileSync(dest, plain, { mode: 0o600 });
  return dest;
}

/** Prueba de restauración sin tocar la base de datos en uso. */
function verify(name) {
  name = name || (list()[0] || {}).archivo;
  if (!name) throw Object.assign(new Error('Todavía no hay copias cifradas.'), { status: 404 });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcj-restore-'));
  try {
    const restored = restoreTo(name, path.join(dir, 'restaurada.sqlite'));
    const d = new DatabaseSync(restored, { readOnly: true });
    try {
      const integrity = d.prepare('PRAGMA integrity_check').get().integrity_check;
      const fk = d.prepare('PRAGMA foreign_key_check').all().length;
      const docs = d.prepare('SELECT stored_name FROM case_documents').all();
      // Fase 8: soportes contables (si la copia ya tiene esa tabla).
      try { docs.push(...d.prepare('SELECT stored_name FROM fin_supports').all()); } catch { /* copia anterior a la Fase 8 */ }
      const faltan = docs.filter((x) => !fs.existsSync(path.join(DIR(), 'archivos', x.stored_name)) && !fs.existsSync(path.join(STORAGE(), x.stored_name))).length;
      const r = { archivo: name, integridad: integrity, errores_llaves: fk, conteos: counts(d), documentos_sin_archivo: faltan, ok: integrity === 'ok' && fk === 0 && faltan === 0 };
      db.audit(null, 'prueba_restauracion', 'database', null, null, `${name}: ${r.ok ? 'correcta' : 'con problemas'}`);
      return r;
    } finally { d.close(); }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

module.exports = { run, list, verify, restoreTo, encrypt, decrypt };
