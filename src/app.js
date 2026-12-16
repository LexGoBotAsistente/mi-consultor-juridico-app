'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const multer = require('multer');

const db = require('./db');
const sec = require('./security');
const recepcion = require('./agents/recepcion');
const peticion = require('./agents/peticion');
const tutela = require('./agents/tutela');
const citas = require('./agents/citas');
const fact = require('./agents/facturacion');
const exp = require('./agents/expedientes');
const conc = require('./agents/conciliacion');
const director = require('./agents/director');
const especialidades = require('./agents/especialidades');
const estratega = require('./agents/estratega');
const lector = require('./agents/lector');
const territorio = require('./agents/territorio');
const segundaOpinion = require('./agents/segunda-opinion');
const probatorio = require('./agents/probatorio');
const permisos = require('./permisos');
const totp = require('./totp');
const incidentes = require('./incidentes');
const retencion = require('./retencion');
const backup = require('./backup');
const seguimiento = require('./agents/seguimiento');
const propuestas = require('./agents/propuestas');
const calculadora = require('./agents/calculadora-laboral');
const comercial = require('./agents/comercial');
const entrega = require('./agents/entrega');
const devol = require('./agents/devoluciones');
const { guard } = require('./agents/citations');
const docs = require('./documents');
const { payments, messaging } = require('./integrations');
const { aiEnabled } = require('./ai');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024, files: 1 } });
const IS_PROD = process.env.NODE_ENV === 'production';

const str = (v, max = 2000) => (v == null ? '' : String(v).trim().slice(0, max));
const int = (v) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? n : null; };
const fail = (status, message) => { const e = new Error(message); e.status = status; return e; };
const setting = (k) => (db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k) || {}).value;

function createApp() {
  db.get();
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'"], styleSrc: ["'self'"], imgSrc: ["'self'", 'data:'], connectSrc: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"] } },
  }));

  app.use(require('./log').requests());
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.get('/', (_req, res) => {
    res.json({
      ok: true,
      servicio: 'mi-consultor-juridico-app',
      salud: '/api/health',
      info: '/api/public/info',
    });
  });
  // Salud (Fase 7): para el balanceador o el hosting. No revela datos ni configuración.
  app.get('/api/health', (_req, res) => res.json({ estado: 'ok' }));
  // Salud (Fase 7): para el balanceador o el hosting. No revela datos ni configuración.
  app.get('/api/health', (_req, res) => res.json({ estado: 'ok' }));
  app.get('/api/ready', (_req, res) => {
    try { db.get().prepare('SELECT 1').get(); res.json({ estado: 'listo' }); } catch { res.status(503).json({ estado: 'base_de_datos_no_disponible' }); }
  });

  // Webhooks necesitan el cuerpo crudo para verificar la firma
  app.post('/api/webhooks/payments', express.raw({ type: '*/*', limit: '100kb' }), (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const out = fact.handleWebhook(raw, req.get('X-Signature'));
    res.status(out.status).json(out.body);
  });
  app.post('/api/webhooks/wompi', express.raw({ type: '*/*', limit: '100kb' }), (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
    const out = fact.handleWompi(raw, req.get('X-Event-Checksum'));
    res.status(out.status).json(out.body);
  });
  app.get('/api/webhooks/whatsapp', (req, res) => {
    if (req.query['hub.mode'] === 'subscribe' && process.env.WHATSAPP_VERIFY_TOKEN && req.query['hub.verify_token'] === process.env.WHATSAPP_VERIFY_TOKEN) return res.send(String(req.query['hub.challenge']));
    res.sendStatus(403);
  });
  app.post('/api/webhooks/whatsapp', express.raw({ type: '*/*', limit: '200kb' }), async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    const secret = process.env.WHATSAPP_APP_SECRET;
    const sig = String(req.get('X-Hub-Signature-256') || '').replace('sha256=', '');
    const expected = secret ? crypto.createHmac('sha256', secret).update(raw).digest('hex') : null;
    if (!expected || sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return res.sendStatus(401);
    res.sendStatus(200); // responder rápido a Meta; procesar después
    try {
      const body = JSON.parse(raw.toString('utf8'));
      for (const entry of body.entry || []) for (const ch of entry.changes || []) for (const m of (ch.value && ch.value.messages) || []) {
        const from = m.from; const text = m.text ? m.text.body : (m.document || m.image ? '[archivo recibido]' : '');
        const conv = 'wa:' + from;
        db.get().prepare("INSERT INTO chat_logs (conversation_id, channel, role, content) VALUES (?, 'whatsapp', 'user', ?)").run(conv, text.slice(0, 4000));
        const r = await recepcion.respond({ text });
        db.get().prepare("INSERT INTO chat_logs (conversation_id, channel, role, content) VALUES (?, 'whatsapp', 'assistant', ?)").run(conv, r.reply);
        messaging.whatsapp(from, 'respuesta_libre', { texto: r.reply });
        if (r.needs_human) db.get().prepare("INSERT INTO requests (channel, area, service_slug, summary, urgency) VALUES ('whatsapp',?,?,?,?)").run(r.area, r.service_slug, `[WhatsApp ${from}] ${text}`.slice(0, 2000), r.urgency);
      }
    } catch (e) { console.error('whatsapp webhook', e.message); }
  });

  app.use(express.json({ limit: '200kb' }));
  // Express 5 deja req.body sin definir cuando no hay cuerpo: se normaliza para evitar errores 500.
  app.use((req, _res, next) => { if (req.body === undefined || req.body === null) req.body = {}; next(); });
  app.use(sec.loadUser);
  app.use('/api', sec.csrfGuard);
  // Permisos por asignación (Fase 6): si la administración lo activa, una abogada solo abre
  // los expedientes asignados a ella o sin abogada. Se aplica a todas las rutas del expediente.
  const caseGate = (lookup) => (req, res, next) => {
    if (!req.user || req.user.role !== 'lawyer' || !permisos.permisos()['lawyer.solo_asignados']) return next();
    const k = lookup(Number.parseInt(req.params.id, 10));
    if (k && !permisos.puedeVerCaso(req.user, k)) { db.audit(req.user.id, 'acceso_denegado', 'ruta', req.originalUrl, req.ip); return res.status(404).json({ error: 'Expediente no encontrado.' }); }
    next();
  };
  const caseById = (id) => db.get().prepare('SELECT id, lawyer_id FROM cases WHERE id = ?').get(id);
  const caseByDraft = (id) => db.get().prepare('SELECT c.id, c.lawyer_id FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id WHERE ld.id = ?').get(id);
  const caseByDoc = (id) => db.get().prepare('SELECT c.id, c.lawyer_id FROM case_documents d JOIN cases c ON c.id = d.case_id WHERE d.id = ?').get(id);
  // Segundo factor obligatorio (si la administración lo exige): sin él, el equipo no entra al panel.
  app.use('/api/admin', (req, res, next) => {
    if (req.user && req.user.role !== 'client' && !req.user.totp_enabled && requires2fa(req.user)) {
      return res.status(403).json({ error: 'Debe activar el segundo factor de ingreso para usar el panel.', codigo: 'configurar_segundo_factor' });
    }
    next();
  });
  app.use('/api/admin/cases/:id', caseGate(caseById));
  app.use('/api/admin/drafts/:id', caseGate(caseByDraft));
  app.use(['/api/admin/documents/:id', '/api/files/:id', '/api/documents/:id'], caseGate(caseByDoc));

  const authLimiter = rateLimit({ windowMs: 15 * 60e3, limit: Number(process.env.AUTH_RATE_LIMIT) || 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados intentos. Intente más tarde.' } });
  const chatLimiter = rateLimit({ windowMs: 60e3, limit: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados mensajes. Espere un momento.' } });

  const a = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  // Permisos por rol (§12): administrador, abogada, asistente, área comercial y cliente.
  const staff = sec.requireAuth('lawyer', 'admin');                        // contenido jurídico
  const admin = sec.requireAuth('admin');
  const internal = sec.requireAuth('lawyer', 'admin', 'assistant', 'sales'); // todo el equipo
  const ops = sec.requireAuth('lawyer', 'admin', 'assistant');               // gestión de casos y agenda
  const sales = sec.requireAuth('admin', 'sales');                          // cobros y cotizaciones
  const salesRead = sec.requireAuth('admin', 'sales', 'lawyer');
  const client = sec.requireAuth('client');

  // ======================= PÚBLICO =======================
  app.get('/api/public/services', (_req, res) => res.json(db.get().prepare("SELECT * FROM services WHERE active = 1 AND kind = 'asesoria' ORDER BY id").all()));
  // Catálogo de documentos por niveles. Un precio vacío se muestra como "por configurar".
  const catalogRow = (s) => ({ id: s.id, slug: s.slug, name: s.name, description: s.description, scope: s.scope, document_type: s.document_type, estimated_time: s.estimated_time,
    requirements: s.requirements, exclusions: s.exclusions, payment_terms: s.payment_terms, correction_terms: s.correction_terms, refund_policy: s.refund_policy,
    levels: s.levels.split(',').map(Number).map((n) => ({ level: n, name: comercial.LEVELS[n].name, price_cop: s[`price_level${n}`] || null })) });
  app.get('/api/public/catalog', (_req, res) => res.json(db.get().prepare("SELECT * FROM services WHERE active = 1 AND kind = 'documento' ORDER BY id").all().map(catalogRow)));
  app.get('/api/public/especialidades', (_req, res) => res.json(especialidades.list()));
  app.get('/api/public/plans', (_req, res) => res.json(db.get().prepare('SELECT * FROM plans WHERE active = 1 ORDER BY price_cop').all()));
  app.get('/api/public/info', (_req, res) => res.json({
    firm_name: setting('firm_name'), contact_email: setting('contact_email'), contact_phone: setting('contact_phone'),
    ai_mode: aiEnabled() ? 'ia' : 'plantilla', payment_provider: payments.provider(),
  }));

  app.post('/api/chat', chatLimiter, a(async (req, res) => {
    const text = str(req.body.text, 2000);
    if (!text) throw fail(400, 'Escriba su mensaje.');
    const conv = /^[\w-]{8,64}$/.test(req.body.conversation_id || '') ? req.body.conversation_id : crypto.randomUUID();
    const history = db.get().prepare('SELECT role, content FROM chat_logs WHERE conversation_id = ? ORDER BY id DESC LIMIT 6').all(conv).reverse();
    const uid = req.user ? req.user.id : null;
    db.get().prepare("INSERT INTO chat_logs (conversation_id, user_id, role, content) VALUES (?,?, 'user', ?)").run(conv, uid, text);
    const r = await recepcion.respond({ text, history });
    db.get().prepare("INSERT INTO chat_logs (conversation_id, user_id, role, content) VALUES (?,?, 'assistant', ?)").run(conv, uid, r.reply);
    if (r.needs_human && req.user && req.user.role === 'client') {
      db.get().prepare("INSERT INTO requests (client_id, channel, area, service_slug, summary, urgency) VALUES (?, 'chat', ?,?,?,?)").run(req.user.id, r.area, r.service_slug, text, r.urgency);
    }
    res.json({ conversation_id: conv, reply: r.reply, area: r.area, service_slug: r.service_slug, urgency: r.urgency, needs_human: r.needs_human, agent: 'Asistente virtual (IA)' });
  }));

  app.post('/api/public/contact', chatLimiter, (req, res) => {
    const name = str(req.body.name, 120), email = str(req.body.email, 160), phone = str(req.body.phone, 40), message = str(req.body.message, 3000);
    if (!name || !(email || phone) || !message) throw fail(400, 'Nombre, un medio de contacto y el mensaje son obligatorios.');
    if (req.body.consent !== true) throw fail(400, 'Debe autorizar el tratamiento de sus datos personales.');
    const c = recepcion.classifyRules(message);
    db.get().prepare("INSERT INTO requests (channel, area, service_slug, summary, urgency) VALUES ('formulario',?,?,?,?)")
      .run(c.area, c.service_slug, `[${name} | ${email} | ${phone}] ${message}`, c.urgency);
    res.json({ ok: true, message: 'Recibimos su solicitud. Un abogado le contactará.' });
  });

  // ======================= AUTENTICACIÓN =======================
  app.post('/api/auth/register', authLimiter, (req, res) => {
    const email = str(req.body.email, 160).toLowerCase(), full_name = str(req.body.full_name, 120);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw fail(400, 'Correo electrónico no válido.');
    if (!full_name) throw fail(400, 'El nombre es obligatorio.');
    const pErr = sec.validatePassword(req.body.password); if (pErr) throw fail(400, pErr);
    if (req.body.consent !== true) throw fail(400, 'Debe autorizar el tratamiento de datos personales (Ley 1581 de 2012) para crear su cuenta.');
    if (db.get().prepare('SELECT 1 FROM users WHERE email = ?').get(email)) throw fail(409, 'Ya existe una cuenta con ese correo.');
    const id = Number(db.get().prepare(`INSERT INTO users (email, password_hash, full_name, doc_type, doc_number, phone, role, is_company, data_consent_version, data_consent_at)
      VALUES (?,?,?,?,?,?, 'client', ?, ?, datetime('now'))`).run(email, sec.hashPassword(req.body.password), full_name, str(req.body.doc_type, 10), str(req.body.doc_number, 30), str(req.body.phone, 40), req.body.is_company ? 1 : 0, setting('privacy_policy_version')).lastInsertRowid);
    db.audit(id, 'registro', 'users', id, req.ip, 'consentimiento ' + setting('privacy_policy_version'));
    sec.createSession(res, id, req);
    res.status(201).json({ ok: true });
  });

  // Ingreso (Fase 7): bloqueo temporal tras 5 intentos fallidos y segundo factor si está activo.
  const MAX_FAILS = 5, LOCK_MIN = 15;
  const finishLogin = (req, res, u) => {
    sec.createSession(res, u.id, req);
    db.get().prepare("UPDATE users SET last_login_at = datetime('now'), failed_logins = 0, locked_until = NULL WHERE id = ?").run(u.id);
    db.audit(u.id, 'login', 'users', u.id, req.ip);
    res.json({ ok: true, role: u.role, configurar_segundo_factor: requires2fa(u) && !u.totp_enabled });
  };
  const registerFail = (req, u) => {
    db.audit(u ? u.id : null, 'login_fallido', 'users', null, req.ip);
    incidentes.checkFailedLoginsFromIp(req.ip);
    if (!u) return;
    const n = (u.failed_logins || 0) + 1;
    if (n >= MAX_FAILS) {
      db.get().prepare(`UPDATE users SET failed_logins = 0, locked_until = datetime('now', '+${LOCK_MIN} minutes') WHERE id = ?`).run(u.id);
      db.audit(u.id, 'cuenta_bloqueada', 'users', u.id, req.ip);
      incidentes.onAccountLocked(u, req.ip);
    } else db.get().prepare('UPDATE users SET failed_logins = ? WHERE id = ?').run(n, u.id);
  };
  const isLocked = (u) => u && u.locked_until && u.locked_until > db.get().prepare("SELECT datetime('now') AS n").get().n;
  const LOCKED_MSG = `Por seguridad, el ingreso a esta cuenta quedó bloqueado ${LOCK_MIN} minutos por varios intentos fallidos. Si olvidó su contraseña, use "¿Olvidó su contraseña?".`;
  // Segundo factor obligatorio según el ajuste de la administración.
  const requires2fa = (u) => {
    if (u.role === 'contador') return true; // Fase 8: el contador siempre usa segundo factor.
    const mode = setting('segundo_factor_obligatorio') || 'no';
    return u.role !== 'client' && (mode === 'equipo' || (mode === 'abogadas_admin' && ['lawyer', 'admin'].includes(u.role)));
  };
  app.post('/api/auth/login', authLimiter, (req, res) => {
    const u = db.get().prepare('SELECT * FROM users WHERE email = ? AND active = 1').get(str(req.body.email, 160).toLowerCase());
    if (isLocked(u)) { db.audit(u.id, 'login_bloqueado', 'users', u.id, req.ip); throw fail(423, LOCKED_MSG); }
    if (!u || !sec.checkPassword(String(req.body.password || ''), u.password_hash)) { registerFail(req, u); throw fail(401, 'Correo o contraseña incorrectos.'); }
    if (u.totp_enabled) {
      const token = require('node:crypto').randomBytes(32).toString('base64url');
      db.get().prepare("DELETE FROM login_challenges WHERE user_id = ? OR expires_at < datetime('now')").run(u.id);
      db.get().prepare("INSERT INTO login_challenges (token_hash, user_id, expires_at) VALUES (?,?, datetime('now', '+5 minutes'))").run(sec.sha256(token), u.id);
      return res.json({ ok: true, segundo_factor: true, reto: token });
    }
    finishLogin(req, res, u);
  });
  app.post('/api/auth/login/segundo-factor', authLimiter, (req, res) => {
    const ch = db.get().prepare("SELECT * FROM login_challenges WHERE token_hash = ? AND expires_at > datetime('now')").get(sec.sha256(str(req.body.reto, 100)));
    if (!ch) throw fail(400, 'El ingreso venció. Escriba de nuevo su correo y contraseña.');
    const u = db.get().prepare('SELECT * FROM users WHERE id = ? AND active = 1').get(ch.user_id);
    if (!u || isLocked(u)) throw fail(423, LOCKED_MSG);
    const codeIn = str(req.body.codigo, 20).toUpperCase();
    let ok = totp.verify(decryptSecret(u), codeIn);
    let usedRecovery = false;
    if (!ok && /^[0-9A-F]{5}-[0-9A-F]{5}$/.test(codeIn)) {
      const codes = JSON.parse(u.totp_recovery_json || '[]');
      const h = sec.sha256(codeIn);
      if (codes.includes(h)) { ok = true; usedRecovery = true; db.get().prepare('UPDATE users SET totp_recovery_json = ? WHERE id = ?').run(JSON.stringify(codes.filter((x) => x !== h)), u.id); }
    }
    if (!ok) {
      const att = ch.attempts + 1;
      if (att >= MAX_FAILS) db.get().prepare('DELETE FROM login_challenges WHERE token_hash = ?').run(ch.token_hash);
      else db.get().prepare('UPDATE login_challenges SET attempts = ? WHERE token_hash = ?').run(att, ch.token_hash);
      registerFail(req, u);
      throw fail(401, 'El código no es correcto.');
    }
    db.get().prepare('DELETE FROM login_challenges WHERE token_hash = ?').run(ch.token_hash);
    if (usedRecovery) { db.audit(u.id, 'uso_codigo_respaldo', 'users', u.id, req.ip); db.notify(u.id, 'Se usó un código de respaldo', 'Ingresó con un código de respaldo. Si no fue usted, cambie su contraseña y avise a la administración.'); }
    finishLogin(req, res, u);
  });
  const decryptSecret = (u) => (u.totp_secret_enc ? sec.decryptBuffer(Buffer.from(u.totp_secret_enc, 'base64')).toString() : '');
  app.post('/api/auth/logout', (req, res) => { sec.destroySession(req, res); res.json({ ok: true }); });
  app.get('/api/auth/me', (req, res) => res.json({ user: req.user ? { ...req.user, configurar_segundo_factor: requires2fa(req.user) && !req.user.totp_enabled } : null }));

  // ---- Segundo factor (TOTP) ----
  const me2 = sec.requireAuth();
  app.post('/api/me/segundo-factor/iniciar', me2, a(async (req, res) => {
    const u = db.get().prepare('SELECT totp_enabled FROM users WHERE id = ?').get(req.user.id);
    if (u.totp_enabled) throw fail(409, 'El segundo factor ya está activo.');
    const secret = totp.newSecret();
    db.get().prepare('UPDATE users SET totp_secret_enc = ? WHERE id = ?').run(sec.encryptBuffer(Buffer.from(secret)).toString('base64'), req.user.id);
    const uri = totp.uri(secret, req.user.email);
    res.json({ secreto: secret, uri, qr: await require('qrcode').toDataURL(uri, { margin: 1, width: 220 }) });
  }));
  app.post('/api/me/segundo-factor/activar', me2, (req, res) => {
    const u = db.get().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (u.totp_enabled) throw fail(409, 'El segundo factor ya está activo.');
    if (!u.totp_secret_enc) throw fail(400, 'Primero inicie la configuración.');
    if (!totp.verify(decryptSecret(u), str(req.body.codigo, 10))) throw fail(400, 'El código no es correcto. Revise la hora de su celular e intente de nuevo.');
    const codes = totp.recoveryCodes();
    db.get().prepare('UPDATE users SET totp_enabled = 1, totp_recovery_json = ? WHERE id = ?').run(JSON.stringify(codes.map((c) => sec.sha256(c))), u.id);
    db.audit(u.id, 'activar_segundo_factor', 'users', u.id, req.ip);
    res.json({ ok: true, codigos_respaldo: codes, nota: 'Guarde estos códigos en un lugar seguro. Cada uno sirve una sola vez si pierde el celular. No se volverán a mostrar.' });
  });
  app.post('/api/me/segundo-factor/desactivar', me2, authLimiter, (req, res) => {
    const u = db.get().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!u.totp_enabled) throw fail(409, 'El segundo factor no está activo.');
    if (requires2fa(u)) throw fail(403, 'Para su rol el segundo factor es obligatorio.');
    if (!sec.checkPassword(String(req.body.password || ''), u.password_hash) || !totp.verify(decryptSecret(u), str(req.body.codigo, 10))) throw fail(400, 'La contraseña o el código no son correctos.');
    db.get().prepare('UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL, totp_recovery_json = NULL WHERE id = ?').run(u.id);
    db.audit(u.id, 'desactivar_segundo_factor', 'users', u.id, req.ip);
    res.json({ ok: true });
  });

  // ---- Sesiones activas ----
  app.get('/api/me/sesiones', me2, (req, res) => res.json(db.get().prepare("SELECT substr(token_hash, 1, 16) AS id, ip, user_agent, created_at, last_seen_at FROM sessions WHERE user_id = ? AND expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') ORDER BY created_at DESC").all(req.user.id)
    .map((x) => ({ ...x, actual: req.sessionHash.startsWith(x.id) }))));
  app.post('/api/me/sesiones/cerrar-otras', me2, (req, res) => {
    const r = db.get().prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, req.sessionHash);
    db.audit(req.user.id, 'cerrar_otras_sesiones', 'users', req.user.id, req.ip, String(r.changes));
    res.json({ ok: true, cerradas: r.changes });
  });
  app.delete('/api/me/sesiones/:id', me2, (req, res) => {
    const id = str(req.params.id, 16);
    if (!/^[0-9a-f]{16}$/.test(id)) throw fail(400, 'Sesión no válida.');
    const r = db.get().prepare("DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 16) = ?").run(req.user.id, id);
    if (!r.changes) throw fail(404, 'Sesión no encontrada.');
    db.audit(req.user.id, 'cerrar_sesion_remota', 'users', req.user.id, req.ip);
    res.json({ ok: true });
  });

  // ---- Cambio de correo con verificación ----
  app.post('/api/me/correo', me2, authLimiter, (req, res) => {
    const nuevo = str(req.body.nuevo, 160).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nuevo)) throw fail(400, 'Correo electrónico no válido.');
    const u = db.get().prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    if (!sec.checkPassword(String(req.body.password || ''), u.password_hash)) throw fail(400, 'La contraseña no es correcta.');
    const msg = { ok: true, mensaje: `Enviamos un enlace de confirmación a ${nuevo}. El cambio se hace cuando lo abra (vale 24 horas).` };
    // Si el correo ya está en uso, la respuesta es la misma (no revela cuentas ajenas) y no se envía nada.
    if (db.get().prepare('SELECT 1 FROM users WHERE email = ?').get(nuevo) || nuevo === u.email) return res.json(msg);
    const token = require('node:crypto').randomBytes(32).toString('base64url');
    db.get().prepare("UPDATE email_changes SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").run(u.id);
    db.get().prepare("INSERT INTO email_changes (user_id, new_email, token_hash, expires_at) VALUES (?,?,?, datetime('now', '+24 hours'))").run(u.id, nuevo, sec.sha256(token));
    messaging.email(nuevo, 'Confirme su nuevo correo — Mi Consultor Jurídico', `Para usar este correo en su cuenta, abra: ${process.env.PUBLIC_URL || ''}/login.html?correo=${token}`, { kind: 'email_change' });
    db.audit(u.id, 'solicitar_cambio_correo', 'users', u.id, req.ip);
    res.json(msg);
  });
  app.post('/api/auth/confirmar-correo', authLimiter, (req, res) => {
    const r = db.get().prepare("SELECT * FROM email_changes WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')").get(sec.sha256(str(req.body.token, 200)));
    if (!r) throw fail(400, 'El enlace no es válido o ya venció.');
    if (db.get().prepare('SELECT 1 FROM users WHERE email = ?').get(r.new_email)) throw fail(409, 'Ese correo ya está en uso.');
    const old = db.get().prepare('SELECT email FROM users WHERE id = ?').get(r.user_id).email;
    db.tx((d) => {
      d.prepare("UPDATE users SET email = ?, updated_at = datetime('now') WHERE id = ?").run(r.new_email, r.user_id);
      d.prepare("UPDATE email_changes SET used_at = datetime('now') WHERE id = ?").run(r.id);
      d.prepare('DELETE FROM sessions WHERE user_id = ?').run(r.user_id);
    });
    messaging.email(old, 'Su correo de ingreso cambió — Mi Consultor Jurídico', 'El correo de su cuenta fue cambiado. Si no fue usted, contáctenos de inmediato.', { kind: 'aviso_seguridad' });
    db.audit(r.user_id, 'cambiar_correo', 'users', r.user_id, req.ip);
    res.json({ ok: true, mensaje: 'Correo actualizado. Inicie sesión con su nuevo correo.' });
  });

  // Recuperación de contraseña (agente 30, gestor de clientes). La respuesta es la misma
  // exista o no la cuenta. El código llega por correo (hoy simulado en la bandeja de salida),
  // vale 30 minutos y un solo uso; al cambiarla se cierran todas las sesiones.
  const recoverLimiter = rateLimit({ windowMs: 15 * 60e3, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Demasiados intentos. Intente más tarde.' } });
  app.post('/api/auth/recover', recoverLimiter, (req, res) => {
    const u = db.get().prepare('SELECT id, email, full_name FROM users WHERE email = ? AND active = 1').get(str(req.body.email, 160).toLowerCase());
    if (u) {
      const token = require('node:crypto').randomBytes(32).toString('base64url');
      db.get().prepare("UPDATE password_resets SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").run(u.id);
      db.get().prepare("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?,?, datetime('now', '+30 minutes'))").run(u.id, sec.sha256(token));
      messaging.email(u.email, 'Recuperación de contraseña — Mi Consultor Jurídico',
        `Hola ${u.full_name}. Para crear una nueva contraseña abra este enlace en los próximos 30 minutos: ${process.env.PUBLIC_URL || ''}/login.html?reset=${token}\nSi usted no lo pidió, ignore este mensaje: su contraseña no cambia.`, { kind: 'password_reset' });
      db.audit(u.id, 'solicitar_recuperacion', 'users', u.id, req.ip);
    }
    res.json({ ok: true, mensaje: 'Si el correo está registrado, le enviamos un enlace para crear una nueva contraseña. Revise su bandeja de entrada.' });
  });
  app.post('/api/auth/reset', recoverLimiter, (req, res) => {
    const r = db.get().prepare("SELECT * FROM password_resets WHERE token_hash = ? AND used_at IS NULL AND expires_at > datetime('now')").get(sec.sha256(str(req.body.token, 200)));
    if (!r) throw fail(400, 'El enlace no es válido o ya venció. Solicite uno nuevo.');
    const pErr = sec.validatePassword(req.body.password); if (pErr) throw fail(400, pErr);
    db.tx((d) => {
      d.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(sec.hashPassword(req.body.password), r.user_id);
      d.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE id = ?").run(r.id);
      d.prepare('DELETE FROM sessions WHERE user_id = ?').run(r.user_id);
    });
    db.audit(r.user_id, 'restablecer_contrasena', 'users', r.user_id, req.ip);
    db.notify(r.user_id, 'Contraseña actualizada', 'Su contraseña se cambió. Si no fue usted, contáctenos de inmediato.');
    res.json({ ok: true });
  });

  // Mi cuenta: datos personales, contraseña, historial y derechos sobre los datos (Ley 1581 de 2012).
  const me = sec.requireAuth();
  app.get('/api/me/profile', me, (req, res) => res.json(db.get().prepare('SELECT id, email, full_name, doc_type, doc_number, phone, is_company, role, data_consent_version, data_consent_at, created_at, updated_at FROM users WHERE id = ?').get(req.user.id)));
  app.put('/api/me/profile', me, (req, res) => {
    const b = req.body; const full_name = str(b.full_name, 120);
    if (full_name.length < 3) throw fail(400, 'Escriba su nombre completo.');
    const docType = ['CC', 'CE', 'NIT', 'PA', 'TI'].includes(b.doc_type) ? b.doc_type : null;
    const before = db.get().prepare('SELECT full_name, doc_type, doc_number, phone FROM users WHERE id = ?').get(req.user.id);
    db.get().prepare("UPDATE users SET full_name = ?, doc_type = ?, doc_number = ?, phone = ?, updated_at = datetime('now') WHERE id = ?").run(full_name, docType, str(b.doc_number, 30) || null, str(b.phone, 40) || null, req.user.id);
    const changed = Object.keys(before).filter((k) => String(before[k] ?? '') !== String({ full_name, doc_type: docType, doc_number: str(b.doc_number, 30) || null, phone: str(b.phone, 40) || null }[k] ?? ''));
    db.audit(req.user.id, 'actualizar_datos', 'users', req.user.id, req.ip, changed.join(','));
    res.json({ ok: true, cambios: changed });
  });
  app.post('/api/me/password', me, authLimiter, (req, res) => {
    const u = db.get().prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
    if (!sec.checkPassword(String(req.body.actual || ''), u.password_hash)) throw fail(400, 'La contraseña actual no es correcta.');
    const pErr = sec.validatePassword(req.body.nueva); if (pErr) throw fail(400, pErr);
    db.get().prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(sec.hashPassword(req.body.nueva), req.user.id);
    // Cierra las demás sesiones (otros dispositivos) y conserva la actual.
    const tok = sec.readCookie(req);
    db.get().prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(req.user.id, tok ? sec.sha256(tok) : '');
    db.audit(req.user.id, 'cambiar_contrasena', 'users', req.user.id, req.ip);
    res.json({ ok: true });
  });
  // Historial de servicios contratados del cliente.
  app.get('/api/me/historial', client, (req, res) => {
    const d = db.get(), id = req.user.id;
    res.json({
      expedientes: d.prepare('SELECT id, code, title, status, created_at FROM cases WHERE client_id = ? ORDER BY id DESC').all(id),
      contrataciones: d.prepare(`SELECT k.id, k.number, s.name AS servicio, k.level, k.price_cop, k.status, k.created_at, c.code AS expediente FROM contracts k JOIN services s ON s.id = k.service_id JOIN cases c ON c.id = k.case_id WHERE k.client_id = ? ORDER BY k.id DESC`).all(id),
      pagos: d.prepare("SELECT reference, concept, amount_cop, status, paid_at, invoice_number FROM orders WHERE client_id = ? ORDER BY id DESC").all(id),
      documentos_entregados: d.prepare("SELECT ld.title, ld.delivered_at, c.code AS expediente FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id WHERE c.client_id = ? AND ld.status = 'entregado' ORDER BY ld.delivered_at DESC").all(id),
      citas: d.prepare('SELECT start_at, reason, status FROM appointments WHERE client_id = ? ORDER BY start_at DESC').all(id),
    });
  });
  // Descargar mis datos (derecho de acceso). No incluye archivos cifrados: se descargan desde cada expediente.
  app.get('/api/me/datos', client, (req, res) => {
    const d = db.get(), id = req.user.id;
    const data = {
      generado: new Date().toISOString(), titular: d.prepare('SELECT email, full_name, doc_type, doc_number, phone, is_company, data_consent_version, data_consent_at, created_at FROM users WHERE id = ?').get(id),
      solicitudes: d.prepare('SELECT channel, area, summary, status, created_at FROM requests WHERE client_id = ?').all(id),
      expedientes: d.prepare('SELECT code, title, area, status, departamento, municipio, created_at FROM cases WHERE client_id = ?').all(id),
      documentos_subidos: d.prepare('SELECT d.original_name, d.category, d.created_at FROM case_documents d JOIN cases c ON c.id = d.case_id WHERE c.client_id = ?').all(id),
      contrataciones: d.prepare('SELECT number, level, price_cop, status, created_at FROM contracts WHERE client_id = ?').all(id),
      pagos: d.prepare('SELECT reference, concept, amount_cop, status, paid_at FROM orders WHERE client_id = ?').all(id),
      citas: d.prepare('SELECT start_at, reason, status FROM appointments WHERE client_id = ?').all(id),
      mensajes: d.prepare('SELECT u.full_name AS remitente, m.body, m.created_at FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.client_id = ?').all(id),
      personas_autorizadas: d.prepare('SELECT u.full_name, cd.relationship, cd.status, cd.created_at FROM case_delegates cd JOIN users u ON u.id = cd.delegate_user_id WHERE cd.client_id = ?').all(id),
      solicitudes_sobre_datos: d.prepare('SELECT kind, detail, status, response, created_at FROM data_requests WHERE user_id = ?').all(id),
    };
    db.audit(id, 'descargar_mis_datos', 'users', id, req.ip);
    res.set('Content-Disposition', 'attachment; filename="mis-datos-mi-consultor-juridico.json"');
    res.json(data);
  });
  app.post('/api/me/solicitud-datos', client, (req, res) => {
    const kind = ['rectificacion', 'supresion', 'revocatoria', 'otra'].includes(req.body.tipo) ? req.body.tipo : null;
    if (!kind) throw fail(400, 'Seleccione el tipo de solicitud.');
    const detail = str(req.body.detalle, 2000);
    if (detail.length < 10) throw fail(400, 'Explique brevemente su solicitud.');
    const id = Number(db.get().prepare('INSERT INTO data_requests (user_id, kind, detail) VALUES (?,?,?)').run(req.user.id, kind, detail).lastInsertRowid);
    db.audit(req.user.id, 'solicitud_datos', 'data_requests', id, req.ip, kind);
    for (const a of db.get().prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1").all()) db.notify(a.id, 'Solicitud sobre datos personales', `Un titular presentó una solicitud de ${kind}. Atiéndala en Configuración → Solicitudes sobre datos.`);
    res.status(201).json({ id, mensaje: 'Recibimos su solicitud. La administración le responderá por este medio.' });
  });
  app.get('/api/me/propuestas', client, (req, res) => res.json(db.get().prepare("SELECT id FROM proposals WHERE client_id = ? AND status != 'borrador' ORDER BY id DESC").all(req.user.id).map((r) => {
    const p = propuestas.get(r.id); delete p.decision_ip; delete p.created_by; return p;
  })));
  app.post('/api/me/propuestas/:id/decision', client, (req, res) => res.json(propuestas.decide(int(req.params.id), req.user.id, req.body.acepto === true || req.body.decision === 'aceptar', req.ip, req.body.acepto === true)));
  app.get('/api/me/solicitud-datos', client, (req, res) => res.json(db.get().prepare('SELECT id, kind, detail, status, response, created_at, resolved_at FROM data_requests WHERE user_id = ? ORDER BY id DESC').all(req.user.id)));

  // ======================= PORTAL DEL CLIENTE =======================
  const ownCase = (req) => {
    const c = db.get().prepare('SELECT * FROM cases WHERE id = ? AND client_id = ?').get(int(req.params.id), req.user.id);
    if (!c) throw fail(404, 'Expediente no encontrado.');
    return c;
  };

  app.get('/api/me/dashboard', client, (req, res) => {
    const d = db.get(), id = req.user.id;
    res.json({
      cases: d.prepare('SELECT id, code, title, area, status, created_at FROM cases WHERE client_id = ? ORDER BY id DESC').all(id),
      requests: d.prepare('SELECT id, area, summary, status, urgency, created_at FROM requests WHERE client_id = ? ORDER BY id DESC LIMIT 20').all(id),
      appointments: d.prepare(`SELECT a.id, a.start_at, a.reason, a.status, a.meet_link, u.full_name AS lawyer FROM appointments a JOIN users u ON u.id = a.lawyer_id
        WHERE a.client_id = ? ORDER BY a.start_at DESC LIMIT 20`).all(id),
      orders: d.prepare('SELECT id, reference, concept, amount_cop, status, paid_at, invoice_number, created_at FROM orders WHERE client_id = ? ORDER BY id DESC').all(id),
      unread: d.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND read = 0').get(id).n,
      conciliations: d.prepare('SELECT id, subject, counterpart_name, modality, status, meeting_at, meet_link FROM conciliations WHERE client_id = ? ORDER BY id DESC').all(id),
    });
  });

  // Vista para el cliente del diagnóstico del Director (sin detalles internos).
  const clientAssessment = (a) => ({
    tipo_documento: a.document_type, documento: a.document_label, riesgo: a.risk.level,
    razones: a.risk.reasons.filter((r) => !r.startsWith('IA:')), revision_profesional: a.risk.professional_review,
    nivel1_disponible: a.level1_allowed, viable: a.viable, nota: a.viability_note, informacion_faltante: a.missing_information,
  });

  // El Director analiza el relato ANTES de abrir el expediente (pasos 2 a 5 del flujo de contratación).
  app.post('/api/me/assess', client, a(async (req, res) => {
    const text = str(req.body.summary, 4000);
    if (text.length < 15) throw fail(400, 'Describa su necesidad con un poco más de detalle.');
    const r = await director.assess({ text, serviceSlug: str(req.body.service_slug, 60) || null, requestedType: str(req.body.document_type, 40) || null });
    res.json(clientAssessment(r));
  }));

  app.post('/api/me/requests', client, a(async (req, res) => {
    const summary = str(req.body.summary, 4000);
    if (summary.length < 15) throw fail(400, 'Describa su necesidad con un poco más de detalle.');
    const dij = await director.assess({ text: summary, serviceSlug: str(req.body.service_slug, 60) || null, requestedType: str(req.body.document_type, 40) || null });
    const slug = str(req.body.service_slug, 60) || dij.service_slug;
    const svc = db.get().prepare('SELECT area, name FROM services WHERE slug = ?').get(slug);
    const area = svc ? svc.area : dij.area;
    const urgency = dij.urgency;
    const lawyer = citas.lawyers(area)[0] || citas.lawyers()[0];
    const rid = Number(db.get().prepare("INSERT INTO requests (client_id, channel, area, service_slug, summary, urgency, assigned_lawyer_id, status) VALUES (?, 'portal', ?,?,?,?,?, 'en_estudio')")
      .run(req.user.id, area, slug, summary, urgency, lawyer ? lawyer.id : null).lastInsertRowid);
    const kase = exp.createCase({ clientId: req.user.id, title: (svc ? svc.name : dij.document_label) + ' — ' + summary.slice(0, 60), area, requestId: rid, lawyerId: lawyer ? lawyer.id : null });
    director.registerCase(kase.id, rid, dij);
    saveLocation(kase.id, req.body);
    exp.addEvent(kase.id, `El Director de Inteligencia Jurídica clasificó la solicitud como "${dij.document_label}" con riesgo ${dij.risk.level}.`, 'clasificacion');
    if (lawyer) db.notify(lawyer.id, urgency === 'alta' ? 'URGENTE: nueva solicitud' : `Nueva solicitud (riesgo ${dij.risk.level})`, `${req.user.full_name}: ${summary.slice(0, 200)}`);
    db.notify(req.user.id, 'Solicitud recibida', `Abrimos su expediente ${kase.code}. Puede subir documentos y le informaremos los avances.`);
    res.status(201).json({ request_id: rid, case: kase, urgency, diagnostico: clientAssessment(dij) });
  }));

  app.get('/api/me/cases/:id', client, (req, res) => {
    const c = ownCase(req), d = db.get();
    res.json({
      case: c,
      lawyer: c.lawyer_id ? d.prepare('SELECT full_name FROM users WHERE id = ?').get(c.lawyer_id) : null,
      events: d.prepare('SELECT event_date, kind, description FROM case_events WHERE case_id = ? AND visible_to_client = 1 ORDER BY event_date DESC, id DESC').all(c.id),
      documents: d.prepare('SELECT id, original_name, mime, size, category, created_at FROM case_documents WHERE case_id = ? ORDER BY id DESC').all(c.id),
      drafts: d.prepare(`SELECT ld.id, ld.kind, ld.title, ld.status, ld.version, ld.created_at, ld.reviewed_at, ld.delivered_at, ld.contract_id,
        CASE WHEN ld.status IN ('revisado','aprobado','entregado') THEN u.full_name END AS reviewer, CASE WHEN ld.status IN ('revisado','aprobado') OR (ld.status = 'entregado' AND ld.reviewer_id IS NOT NULL) THEN ld.review_notes END AS review_notes
        FROM legal_drafts ld LEFT JOIN users u ON u.id = ld.reviewer_id WHERE ld.case_id = ? ORDER BY ld.id DESC`).all(c.id).map((r) => ({ ...r, status_label: entrega.STATUS_LABEL[r.status] })),
      deadlines: d.prepare('SELECT due_date, description FROM deadlines WHERE case_id = ? AND done = 0 ORDER BY due_date').all(c.id),
      riesgo: (({ level, reasons, professional_review, level1_allowed } = {}) => level ? { level, reasons: reasons.filter((r) => !r.startsWith('IA:')), professional_review, level1_allowed } : null)(director.latestRisk(c.id) || {}),
      especialidad: (({ specialty, label, agent, confidence, ambiguous } = {}) => specialty ? { specialty, label, agent, confirmada: confidence === 'confirmada', pendiente_confirmacion: Boolean(ambiguous) } : null)(director.latestSpecialty(c.id) || {}),
    });
  });

  // Cobertura nacional: ubicación del caso y ruta local (agentes 36 y 39).
  function saveLocation(caseId, b) {
    const dep = territorio.validDepartamento(str(b.departamento, 60));
    if (b.departamento && !dep) throw fail(400, 'Seleccione un departamento de la lista.');
    if (!dep) return;
    const zona = ['urbana', 'rural'].includes(b.zona) ? b.zona : null;
    db.get().prepare('UPDATE cases SET departamento = ?, municipio = ?, zona = ? WHERE id = ?').run(dep, territorio.cleanMunicipio(b.municipio) || null, zona, caseId);
  }
  async function localRoute(c) {
    const sp = director.latestSpecialty(c.id);
    const specialty = sp && sp.specialty;
    let topicAutoridades = [];
    if (specialty) {
      const req0 = db.get().prepare('SELECT summary FROM requests WHERE id = ?').get(c.request_id ?? -1);
      const t = especialidades.topicFor(specialty, req0 ? req0.summary : c.title);
      topicAutoridades = t ? t.autoridades : [];
    }
    return territorio.rutaLocal({ specialty, departamento: c.departamento, municipio: c.municipio, zona: c.zona, topicAutoridades });
  }
  app.put('/api/me/cases/:id/ubicacion', client, (req, res) => {
    const c = ownCase(req);
    if (!req.body.departamento) throw fail(400, 'Seleccione un departamento de la lista.');
    saveLocation(c.id, req.body);
    db.audit(req.user.id, 'actualizar_ubicacion', 'cases', c.id, req.ip);
    res.json({ ok: true });
  });
  app.get('/api/me/cases/:id/ruta-local', client, a(async (req, res) => res.json(await localRoute(ownCase(req)))));
  app.get('/api/admin/cases/:id/ruta-local', ops, a(async (req, res) => {
    const c = db.get().prepare('SELECT * FROM cases WHERE id = ?').get(int(req.params.id));
    if (!c) throw fail(404, 'Expediente no encontrado.');
    res.json(await localRoute(c));
  }));
  // Apoyo de familiar autorizado (agente 35). La persona autorizada debe tener cuenta propia;
  // ve el expediente en modo lectura: estado, actuaciones visibles, términos y orientación.
  // No descarga documentos, no contrata, no paga y no envía mensajes en nombre del cliente.
  const CONSENT = (nombre, codigo) => `Autorizo a ${nombre} a consultar, en modo de solo lectura, la información de mi expediente ${codigo} en Mi Consultor Jurídico (estado, actuaciones, términos y orientación). No podrá descargar documentos, contratar ni actuar en mi nombre. Puedo revocar esta autorización en cualquier momento. Tratamiento de datos conforme a la Ley 1581 de 2012 y la política de datos de la plataforma.`;
  app.post('/api/me/cases/:id/delegados', client, (req, res) => {
    const c = ownCase(req);
    if (req.body.acepto !== true) throw fail(400, 'Debe aceptar la autorización para continuar.');
    const relationship = str(req.body.parentesco, 60);
    if (relationship.length < 3) throw fail(400, 'Indique el parentesco o la relación con la persona.');
    const email = str(req.body.email, 200).toLowerCase();
    const u = db.get().prepare("SELECT id, full_name, role, active FROM users WHERE lower(email) = ?").get(email);
    // Mismo mensaje exista o no la cuenta, para no revelar qué correos están registrados.
    if (!u || u.role !== 'client' || !u.active || u.id === req.user.id) throw fail(400, 'No pudimos autorizar ese correo. La persona debe crear primero su propia cuenta de cliente con ese correo.');
    if (db.get().prepare("SELECT 1 FROM case_delegates WHERE case_id = ? AND delegate_user_id = ? AND status = 'activa'").get(c.id, u.id)) throw fail(409, 'Esa persona ya está autorizada en este expediente.');
    const text = CONSENT(u.full_name, c.code);
    const id = Number(db.get().prepare('INSERT INTO case_delegates (case_id, client_id, delegate_user_id, relationship, consent_text) VALUES (?,?,?,?,?)').run(c.id, req.user.id, u.id, relationship, text).lastInsertRowid);
    db.audit(req.user.id, 'autorizar_familiar', 'case_delegates', id, req.ip, relationship);
    exp.addEvent(c.id, `El cliente autorizó a una persona de apoyo (${relationship}) a consultar el expediente en modo lectura.`, 'actuacion', 1);
    db.notify(u.id, 'Autorización para consultar un expediente', `${req.user.full_name} le autorizó a consultar el expediente ${c.code} en modo lectura.`);
    res.status(201).json({ id, nombre: u.full_name, parentesco: relationship, autorizacion: text });
  });
  app.get('/api/me/cases/:id/delegados', client, (req, res) => {
    const c = ownCase(req);
    res.json(db.get().prepare('SELECT cd.id, u.full_name AS nombre, cd.relationship AS parentesco, cd.status, cd.created_at, cd.revoked_at FROM case_delegates cd JOIN users u ON u.id = cd.delegate_user_id WHERE cd.case_id = ? ORDER BY cd.id DESC').all(c.id));
  });
  app.delete('/api/me/delegados/:id', client, (req, res) => {
    const r = db.get().prepare("UPDATE case_delegates SET status = 'revocada', revoked_at = datetime('now') WHERE id = ? AND client_id = ? AND status = 'activa'").run(int(req.params.id), req.user.id);
    if (!r.changes) throw fail(404, 'Autorización no encontrada.');
    const cd = db.get().prepare('SELECT case_id, delegate_user_id FROM case_delegates WHERE id = ?').get(int(req.params.id));
    db.audit(req.user.id, 'revocar_familiar', 'case_delegates', int(req.params.id), req.ip);
    exp.addEvent(cd.case_id, 'El cliente revocó la autorización de una persona de apoyo.', 'actuacion', 1);
    db.notify(cd.delegate_user_id, 'Autorización revocada', 'Ya no tiene acceso de consulta a un expediente que le habían autorizado.');
    res.json({ ok: true });
  });
  // Vista de la persona autorizada: solo lectura y solo mientras la autorización esté activa.
  const delegatedCase = (req) => {
    const c = db.get().prepare(`SELECT c.*, cd.relationship, u.full_name AS titular FROM case_delegates cd JOIN cases c ON c.id = cd.case_id JOIN users u ON u.id = c.client_id
      WHERE cd.case_id = ? AND cd.delegate_user_id = ? AND cd.status = 'activa'`).get(int(req.params.id), req.user.id);
    if (!c) throw fail(404, 'Expediente no encontrado.');
    return c;
  };
  app.get('/api/me/apoyo', client, (req, res) => {
    res.json(db.get().prepare(`SELECT c.id, c.code, c.title, c.status, u.full_name AS titular, cd.relationship AS parentesco FROM case_delegates cd JOIN cases c ON c.id = cd.case_id JOIN users u ON u.id = c.client_id
      WHERE cd.delegate_user_id = ? AND cd.status = 'activa' ORDER BY c.id DESC`).all(req.user.id));
  });
  app.get('/api/me/apoyo/:id', client, a(async (req, res) => {
    const c = delegatedCase(req), d = db.get();
    db.audit(req.user.id, 'consultar_como_apoyo', 'cases', c.id, req.ip);
    const g = await caseGuidance(c.id).catch(() => null);
    res.json({
      solo_lectura: true, titular: c.titular, parentesco: c.relationship,
      case: { id: c.id, code: c.code, title: c.title, status: c.status, area: c.area },
      events: d.prepare('SELECT event_date, kind, description FROM case_events WHERE case_id = ? AND visible_to_client = 1 ORDER BY event_date DESC, id DESC').all(c.id),
      deadlines: d.prepare('SELECT due_date, description FROM deadlines WHERE case_id = ? AND done = 0 ORDER BY due_date').all(c.id),
      documentos: d.prepare('SELECT original_name, created_at FROM case_documents WHERE case_id = ? ORDER BY id DESC').all(c.id),
      borradores: d.prepare('SELECT title, status FROM legal_drafts WHERE case_id = ? ORDER BY id DESC').all(c.id).map((x) => ({ title: x.title, estado: entrega.STATUS_LABEL[x.status] || x.status })),
      orientacion: g ? { tema: g.tema_label, pasos: g.pasos, documentos: g.documentos, avance: g.avance } : null,
      ruta_local: await localRoute(c),
      nota: 'Consulta de apoyo en modo lectura. Las decisiones, pagos y descargas solo los hace el titular del expediente.',
    });
  }));
  app.get('/api/public/territorio', (req, res) => res.json({ departamentos: territorio.DEPARTAMENTOS, lineas: territorio.LINEAS }));

  // Orientación de la especialidad (agentes 15 a 24). Se genera una vez por especialidad
  // y se conserva; si la abogada la revisó, el cliente ve su nombre y sus notas.
  async function caseGuidance(caseId, regenerate = false) {
    const d = db.get();
    const sp = director.latestSpecialty(caseId);
    if (!sp || !sp.specialty) return null;
    let g = d.prepare('SELECT * FROM specialty_guidance WHERE case_id = ? AND specialty = ? ORDER BY id DESC LIMIT 1').get(caseId, sp.specialty);
    if (!g || regenerate) {
      const req0 = d.prepare('SELECT r.summary FROM requests r JOIN cases c ON c.request_id = r.id WHERE c.id = ?').get(caseId);
      const content = await especialidades.guidance({ specialty: sp.specialty, text: req0 ? req0.summary : '' });
      const id = Number(d.prepare('INSERT INTO specialty_guidance (case_id, specialty, content_json, generator) VALUES (?,?,?,?)').run(caseId, sp.specialty, JSON.stringify(content), content.generator).lastInsertRowid);
      director.log({ caseId, step: 'orientacion', agent: 'especialidad_' + sp.specialty, detail: { tema: content.tema, generador: content.generator, fuentes: content.fuentes.map((f) => f.id) } });
      g = d.prepare('SELECT * FROM specialty_guidance WHERE id = ?').get(id);
    }
    const reviewer = g.reviewer_id ? d.prepare('SELECT full_name FROM users WHERE id = ?').get(g.reviewer_id) : null;
    return { id: g.id, status: g.status, ...JSON.parse(g.content_json), revisada_por: reviewer ? reviewer.full_name : null, revisada_en: g.reviewed_at, notas_abogada: g.review_notes,
      especialidad_pendiente_confirmacion: sp.ambiguous, created_at: g.created_at,
      avance: d.prepare('SELECT kind, idx, done_at FROM guidance_checks WHERE guidance_id = ? ORDER BY kind, idx').all(g.id) };
  }
  // Acompañamiento en trámites (agente 39): el cliente marca pasos y documentos como hechos.
  app.post('/api/me/cases/:id/orientacion/avance', client, a(async (req, res) => {
    const c = ownCase(req);
    const g = await caseGuidance(c.id);
    if (!g) throw fail(404, 'Aún no hay orientación para este caso.');
    const kind = req.body.kind === 'documento' ? 'documento' : 'paso';
    const list = kind === 'paso' ? g.pasos : g.documentos;
    const idx = int(req.body.idx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= (list || []).length) throw fail(400, 'Paso no válido.');
    const d = db.get();
    if (req.body.hecho === false) d.prepare('DELETE FROM guidance_checks WHERE guidance_id = ? AND kind = ? AND idx = ?').run(g.id, kind, idx);
    else d.prepare('INSERT OR IGNORE INTO guidance_checks (guidance_id, kind, idx, user_id) VALUES (?,?,?,?)').run(g.id, kind, idx, req.user.id);
    const avance = d.prepare('SELECT kind, idx, done_at FROM guidance_checks WHERE guidance_id = ? ORDER BY kind, idx').all(g.id);
    if (avance.filter((x) => x.kind === 'paso').length === g.pasos.length && req.body.hecho !== false) exp.addEvent(c.id, 'El cliente marcó como cumplidos todos los pasos de la orientación.', 'actuacion', 1);
    res.json({ avance, total_pasos: g.pasos.length, total_documentos: (g.documentos || []).length });
  }));
  app.get('/api/me/cases/:id/orientacion', client, a(async (req, res) => {
    const c = ownCase(req);
    const g = await caseGuidance(c.id);
    if (!g) return res.json({ disponible: false, mensaje: 'Una abogada revisará su caso para asignarle la especialidad adecuada.' });
    res.json({ disponible: true, ...g });
  }));
  // Calculadora laboral (estimación). Disponible para cualquier usuario con sesión.
  app.post('/api/tools/liquidacion', sec.requireAuth(), (req, res) => {
    const b = req.body;
    res.json(calculadora.calcular({ salario: b.salario, fecha_inicio: str(b.fecha_inicio, 10), fecha_fin: str(b.fecha_fin, 10), recibe_auxilio: b.recibe_auxilio === true,
      auxilio_valor: b.auxilio_valor, tipo_contrato: ['indefinido', 'fijo', 'obra'].includes(b.tipo_contrato) ? b.tipo_contrato : 'indefinido',
      terminacion: ['sin_justa_causa', 'justa_causa', 'renuncia', 'vencimiento'].includes(b.terminacion) ? b.terminacion : 'renuncia',
      dias_vacaciones_disfrutados: Number(b.dias_vacaciones_disfrutados) || 0, salario_integral: b.salario_integral === true }));
  });

  app.post('/api/me/cases/:id/documents', client, upload.single('file'), (req, res) => {
    const c = ownCase(req);
    const doc = exp.saveFile(c.id, req.user.id, req.file);
    if (c.lawyer_id) db.notify(c.lawyer_id, 'Nuevo documento', `${req.user.full_name} subió "${doc.original_name}" al expediente ${c.code}.`);
    db.audit(req.user.id, 'subir_documento', 'case_documents', doc.id, req.ip);
    if (permisos.agenteActivo('lector')) lector.extract(doc.id).catch(() => {}); // lectura automática en segundo plano (agente 29)
    res.status(201).json(doc);
  });

  const KIND_LABEL = { peticion: 'derecho de petición', tutela: 'acción de tutela', recurso: 'recurso', reclamacion: 'reclamación', concepto: 'concepto jurídico', otro: 'escrito jurídico', contrato: 'contrato', notarial: 'trámite notarial' };
  async function generateDraft(kase, kind, input, user, contract = null) {
    const r = await director.produceDraft(kase, kind, input);
    const title = kind === 'peticion' ? `Derecho de petición — ${input.destinatario || 'destinatario'}`
      : kind === 'tutela' ? `Acción de tutela contra ${input.accionado || 'accionado'}`
      : kind === 'recurso' ? `${r.analysis.tipo_label} contra ${input.acto || 'la decisión'}`
      : kind === 'contrato' ? (input.modo === 'revisar' ? `Revisión de contrato${input.rol_cliente ? ` (${input.rol_cliente})` : ''}` : `${(require('./agents/contratos').TYPES[input.tipo_contrato] || { label: 'Contrato' }).label} — ${input.parte_b_nombre || 'otra parte'}`)
      : kind === 'notarial' ? `Trámite notarial: ${r.analysis.tramite_label}`
      : `${KIND_LABEL[kind][0].toUpperCase() + KIND_LABEL[kind].slice(1)} — ${input.destinatario || input.asunto || 'destinatario'}`;
    // Con contratación: nace como "generado por IA" y avanza al pagarse. Sin contratación (flujo anterior): pasa directo a revisión.
    const status = contract ? 'generado' : 'en_revision';
    const id = Number(db.get().prepare(`INSERT INTO legal_drafts (case_id, kind, title, input_json, analysis_json, body, citations_json, warnings_json, generator, audit_json, risk_level, status, contract_id, version)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,0)`).run(kase.id, kind, title.slice(0, 200), JSON.stringify(input), JSON.stringify({ ...r.analysis, analista: r.analyst, investigacion: r.research }), r.body,
      JSON.stringify(r.citations), JSON.stringify(r.warnings), r.generator, JSON.stringify(r.audit), r.risk.level, status, contract ? contract.id : null).lastInsertRowid);
    entrega.saveVersion(id, r.body, `agente:${r.generator}`, null, 'Versión inicial generada por el Director y sus agentes');
    if (contract) {
      db.get().prepare('UPDATE contracts SET draft_id = ? WHERE id = ?').run(id, contract.id);
      if (contract.status === 'pagada') entrega.onContractPaid(contract.id);
    }
    exp.addEvent(kase.id, `Borrador de ${KIND_LABEL[kind]} generado por inteligencia artificial y revisado por el Auditor automático (${r.audit.resultado.replace(/_/g, ' ')}).${contract ? ' Disponible en vista previa.' : ' Pendiente de revisión.'}`, 'borrador');
    const reviewers = kase.lawyer_id ? [kase.lawyer_id] : citas.lawyers().map((l) => l.id);
    const urgent = (kind === 'tutela' && r.analysis.escalar_urgente) || r.risk.level === 'alto';
    if (!contract || urgent) for (const l of reviewers) db.notify(l, `${urgent ? 'URGENTE — ' : ''}Borrador ${contract ? 'generado' : 'pendiente de revisión'}`, `${title} (${kase.code})`);
    if (kind === 'tutela' && r.analysis.escalar_urgente) db.get().prepare("UPDATE requests SET urgency = 'alta' WHERE id = ?").run(kase.request_id ?? -1);
    db.audit(user.id, 'generar_borrador', 'legal_drafts', id, null, kind);
    return { id, status: db.get().prepare('SELECT status FROM legal_drafts WHERE id = ?').get(id).status, analysis: r.analysis, warnings: r.warnings, generator: r.generator, audit: r.audit, risk: r.risk.level,
      preguntas: r.analyst.preguntas, recomendacion: r.analysis.recomendacion, alternativas: r.analysis.alternativas };
  }

  const peticionInput = (b) => ({
    nombre: str(b.nombre, 120), documento: str(b.documento, 60), ciudad: str(b.ciudad, 60), destinatario: str(b.destinatario, 200),
    destinatario_tipo: b.destinatario_tipo === 'particular' ? 'particular' : 'autoridad', direccion_destinatario: str(b.direccion_destinatario, 200),
    tipo: str(b.tipo, 20), hechos: str(b.hechos, 6000), solicitud: str(b.solicitud, 3000), anexos: Array.isArray(b.anexos) ? b.anexos.map((x) => str(x, 200)).slice(0, 20) : [],
    direccion_notificacion: str(b.direccion_notificacion, 200), telefono: str(b.telefono, 40), peticion_previa_sin_respuesta: Boolean(b.peticion_previa_sin_respuesta),
    fecha_radicacion: /^\d{4}-\d{2}-\d{2}$/.test(b.fecha_radicacion || '') ? b.fecha_radicacion : undefined,
  });
  const tutelaInput = (b) => ({
    nombre: str(b.nombre, 120), documento: str(b.documento, 60), ciudad: str(b.ciudad, 60), accionado: str(b.accionado, 200),
    accionado_tipo: b.accionado_tipo === 'particular' ? 'particular' : 'autoridad', actua_como: ['propio', 'agente_oficioso', 'representante'].includes(b.actua_como) ? b.actua_como : 'propio',
    titular: str(b.titular, 120), hechos: str(b.hechos, 8000), pretensiones: str(b.pretensiones, 3000), pruebas: Array.isArray(b.pruebas) ? b.pruebas.map((x) => str(x, 200)).slice(0, 30) : [],
    otro_medio_judicial: ['si', 'no', 'no_se'].includes(b.otro_medio_judicial) ? b.otro_medio_judicial : 'no_se', peticion_previa: Boolean(b.peticion_previa),
    tutela_previa: b.tutela_previa === 'si' ? 'si' : 'no', fecha_vulneracion: /^\d{4}-\d{2}-\d{2}$/.test(b.fecha_vulneracion || '') ? b.fecha_vulneracion : '',
    urgente: Boolean(b.urgente), medida_provisional: str(b.medida_provisional, 1000), urgencia_motivo: str(b.urgencia_motivo, 1000),
    direccion_notificacion: str(b.direccion_notificacion, 200), direccion_accionado: str(b.direccion_accionado, 200),
  });

  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : '');
  const list = (v, n = 30) => (Array.isArray(v) ? v.map((x) => str(x, 200)).slice(0, n) : []);
  const recursoInput = (b) => ({
    nombre: str(b.nombre, 120), documento: str(b.documento, 60), ciudad: str(b.ciudad, 60), calidad: str(b.calidad, 200),
    via: b.via === 'judicial' ? 'judicial' : 'administrativo', recurso: str(b.recurso, 30), acto: str(b.acto, 300), acto_tipo: str(b.acto_tipo, 20),
    resumen_decision: str(b.resumen_decision, 2000), autoridad: str(b.autoridad, 200), radicado: str(b.radicado, 80), fecha_notificacion: date(b.fecha_notificacion),
    audiencia: Boolean(b.audiencia), hechos: str(b.hechos, 6000), inconformidad: str(b.inconformidad, 6000), solicitud: str(b.solicitud, 3000),
    pruebas: list(b.pruebas), direccion_notificacion: str(b.direccion_notificacion, 200),
  });
  const generalInput = (b) => ({
    nombre: str(b.nombre, 120), documento: str(b.documento, 60), ciudad: str(b.ciudad, 60), destinatario: str(b.destinatario, 200),
    direccion_destinatario: str(b.direccion_destinatario, 200), asunto: str(b.asunto, 200), hechos: str(b.hechos, 6000), solicitud: str(b.solicitud, 3000),
    anexos: list(b.anexos, 20), direccion_notificacion: str(b.direccion_notificacion, 200),
  });
  // Agente 13 (contratos): elaboración o revisión, según el servicio contratado.
  const CONTRACT_TYPES = ['arrendamiento_vivienda', 'prestacion_servicios', 'compraventa_mueble', 'confidencialidad', 'promesa_compraventa', 'otro'];
  const contratoInput = (b) => {
    const i = {
      modo: b.modo === 'revisar' ? 'revisar' : 'elaborar', tipo_contrato: CONTRACT_TYPES.includes(b.tipo_contrato) ? b.tipo_contrato : 'otro',
      nombre: str(b.nombre, 120), documento: str(b.documento, 60), ciudad: str(b.ciudad, 60),
      parte_a_nombre: str(b.parte_a_nombre, 160), parte_a_documento: str(b.parte_a_documento, 60), parte_a_direccion: str(b.parte_a_direccion, 200),
      parte_b_nombre: str(b.parte_b_nombre, 160), parte_b_documento: str(b.parte_b_documento, 60), parte_b_direccion: str(b.parte_b_direccion, 200),
      objeto: str(b.objeto, 3000), valor: str(b.valor, 200), forma_pago: str(b.forma_pago, 500), plazo: str(b.plazo, 200), fecha_inicio: date(b.fecha_inicio),
      inmueble: str(b.inmueble, 500), obligaciones: str(b.obligaciones, 3000), condiciones: str(b.condiciones, 3000), entregables: str(b.entregables, 2000),
      lugar_entrega: str(b.lugar_entrega, 300), fecha_escritura: date(b.fecha_escritura), hora_escritura: str(b.hora_escritura, 20), notaria: str(b.notaria, 120),
      texto_contrato: str(b.texto_contrato, 40000), rol_cliente: str(b.rol_cliente, 120), preocupaciones: str(b.preocupaciones, 3000),
    };
    // Si el cliente no indicó la primera parte, se asume que es él.
    if (i.modo === 'elaborar' && !i.parte_a_nombre) { i.parte_a_nombre = i.nombre; i.parte_a_documento = i.parte_a_documento || i.documento; }
    return i;
  };
  // Agente 14 (trámites notariales).
  const notarialInput = (b) => ({
    tramite: Object.keys(require('./agents/notarial').TRAMITES).includes(b.tramite) ? b.tramite : '',
    nombre: str(b.nombre, 120), documento: str(b.documento, 60), ciudad: str(b.ciudad, 60), notaria: str(b.notaria, 120),
    apoderado_nombre: str(b.apoderado_nombre, 160), apoderado_documento: str(b.apoderado_documento, 60), dirigido_a: str(b.dirigido_a, 200),
    asunto: str(b.asunto, 1000), facultades: str(b.facultades, 1000), hechos: str(b.hechos, 6000), otros_comparecientes: str(b.otros_comparecientes, 500),
  });
  const buildInput = (kind, b) => {
    if (kind === 'contrato') return contratoInput(b);
    if (kind === 'notarial') return notarialInput(b);
    if (kind === 'peticion') return peticionInput(b);
    if (kind === 'tutela') return tutelaInput(b);
    if (kind === 'recurso') return recursoInput(b);
    if (['reclamacion', 'concepto', 'otro'].includes(kind)) return generalInput(b);
    throw fail(400, 'Tipo de documento no válido.');
  };
  const REQUIRED_INPUT = { peticion: ['hechos', 'solicitud'], tutela: ['hechos', 'accionado'], recurso: ['acto', 'autoridad', 'inconformidad'], reclamacion: ['hechos', 'solicitud'], concepto: ['hechos', 'solicitud'], otro: ['hechos', 'solicitud'], notarial: ['tramite', 'nombre', 'documento'] };
  const requiredFor = (kind, input) => (kind === 'contrato' ? (input.modo === 'revisar' ? ['texto_contrato'] : ['objeto', 'parte_b_nombre']) : REQUIRED_INPUT[kind]);
  app.post('/api/me/cases/:id/escritos/:kind', client, a(async (req, res) => {
    const c = ownCase(req); const kind = req.params.kind; const input = buildInput(kind, req.body);
    const missing = requiredFor(kind, input).filter((k) => !input[k]);
    if (missing.length) throw fail(400, `Faltan datos obligatorios: ${missing.join(', ')}.`);
    res.status(201).json(await generateDraft(c, kind, input, req.user));
  }));

  // Oferta comercial y contratación (flujo §7, pasos 5 a 8).
  app.get('/api/me/cases/:id/offer/:slug', client, (req, res) => { const c = ownCase(req); res.json(comercial.offer(c.id, str(req.params.slug, 60))); });
  app.post('/api/me/cases/:id/contracts', client, (req, res) => {
    const c = ownCase(req);
    res.status(201).json(comercial.accept({ clientId: req.user.id, caseId: c.id, slug: str(req.body.slug, 60), level: int(req.body.level), accepted: req.body.accepted === true, ip: req.ip }));
  });
  app.get('/api/me/contracts', client, (req, res) => res.json(db.get().prepare(`SELECT c.id, c.number, c.case_id, c.level, c.price_cop, c.status, c.accepted_at, c.draft_id, c.order_id, s.name AS service_name, s.document_type, o.reference AS order_reference, o.status AS order_status
    FROM contracts c JOIN services s ON s.id = c.service_id LEFT JOIN orders o ON o.id = c.order_id WHERE c.client_id = ? ORDER BY c.id DESC`).all(req.user.id)));
  app.get('/api/me/contracts/:id', client, (req, res) => {
    const c = comercial.get(int(req.params.id));
    if (!c || c.client_id !== req.user.id) throw fail(404, 'Contratación no encontrada.');
    res.json({ ...c, terms: JSON.parse(c.terms_json), terms_json: undefined, accepted_ip: undefined });
  });
  const ownContract = (req) => {
    const k = comercial.get(int(req.params.id));
    if (!k || k.client_id !== req.user.id) throw fail(404, 'Contratación no encontrada.');
    return k;
  };
  // Paso 9: el Director elabora el borrador de la contratación aceptada.
  const KIND_BY_DOC = { peticion: 'peticion', tutela: 'tutela', recurso: 'recurso', reclamacion: 'reclamacion', concepto: 'concepto', otro: 'otro', contrato: 'contrato', revision_contrato: 'contrato', notarial: 'notarial' };
  app.post('/api/me/contracts/:id/draft', client, a(async (req, res) => {
    const k = ownContract(req);
    if (!['aceptada', 'pagada'].includes(k.status)) throw fail(409, 'La contratación debe estar aceptada.');
    if (k.draft_id) throw fail(409, 'Esta contratación ya tiene un documento. Use "Solicitar corrección".');
    const kind = KIND_BY_DOC[k.document_type] || 'otro';
    const input = buildInput(kind, kind === 'contrato' ? { ...req.body, modo: k.document_type === 'revision_contrato' ? 'revisar' : 'elaborar' } : req.body);
    const missing = requiredFor(kind, input).filter((f) => !input[f]);
    if (missing.length) throw fail(400, `Faltan datos obligatorios: ${missing.join(', ')}.`);
    const kase = db.get().prepare('SELECT * FROM cases WHERE id = ?').get(k.case_id);
    const r = await generateDraft(kase, kind, input, req.user, k);
    res.status(201).json({ ...r, state: entrega.state(r.id) });
  }));

  // Vista previa, estado de entrega, correcciones y envío por correo.
  const ownDraft = (req) => {
    const d = db.get().prepare('SELECT ld.id, c.client_id FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id WHERE ld.id = ?').get(int(req.params.id));
    if (!d || d.client_id !== req.user.id) throw fail(404, 'Documento no encontrado.');
    return d.id;
  };
  app.get('/api/me/drafts/:id/state', client, (req, res) => res.json(entrega.state(ownDraft(req))));
  app.get('/api/me/drafts/:id/preview', client, (req, res) => res.json(entrega.preview(ownDraft(req), req.user, false)));
  app.post('/api/me/drafts/:id/email', client, a(async (req, res) => res.json(await entrega.sendEmail(ownDraft(req), req.user))));
  const PROTECTED = ['destinatario', 'accionado', 'autoridad', 'acto', 'via', 'recurso', 'tipo', 'modo', 'tipo_contrato', 'parte_a_nombre', 'parte_b_nombre', 'tramite'];
  app.post('/api/me/drafts/:id/corrections', client, a(async (req, res) => {
    const id = ownDraft(req); const st = entrega.state(id);
    if (!st.actions.request_correction) throw fail(409, st.corrections.used >= st.corrections.included ? 'Ya usó las correcciones incluidas en su servicio.' : 'El documento no admite correcciones en su estado actual.');
    const note = str(req.body.note, 2000); if (note.length < 5) throw fail(400, 'Describa la corrección que necesita.');
    const d = db.get().prepare('SELECT ld.*, c.lawyer_id FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id WHERE ld.id = ?').get(id);
    const prev = JSON.parse(d.input_json);
    const changes = req.body.changes && typeof req.body.changes === 'object' ? req.body.changes : {};
    const merged = buildInput(d.kind, { ...prev, ...changes });
    const changedProtected = PROTECTED.filter((f) => f in changes && String(merged[f] ?? '') !== String(prev[f] ?? ''));
    if (changedProtected.length) throw fail(409, `Cambiar ${changedProtected.join(', ')} está fuera del alcance contratado y requiere una nueva contratación.`);
    const cid = Number(db.get().prepare('INSERT INTO draft_corrections (draft_id, contract_id, requested_by, note, changes_json) VALUES (?,?,?,?,?)').run(id, d.contract_id, req.user.id, note, JSON.stringify(changes)).lastInsertRowid);
    db.get().prepare('UPDATE contracts SET corrections_used = corrections_used + 1 WHERE id = ?').run(d.contract_id);
    if (!st.professional_review_required) {
      const kase = db.get().prepare('SELECT * FROM cases WHERE id = ?').get(d.case_id);
      const r = await director.produceDraft(kase, d.kind, merged);
      db.get().prepare('UPDATE legal_drafts SET input_json = ?, audit_json = ?, citations_json = ?, warnings_json = ? WHERE id = ?').run(JSON.stringify(merged), JSON.stringify(r.audit), JSON.stringify(r.citations), JSON.stringify(r.warnings), id);
      entrega.saveVersion(id, r.body, `agente:${r.generator}`, req.user.id, `Corrección solicitada por el cliente: ${note}`);
      db.get().prepare("UPDATE draft_corrections SET status = 'aplicada' WHERE id = ?").run(cid);
    } else {
      if (d.status === 'aprobado') db.get().prepare("UPDATE legal_drafts SET status = 'en_revision' WHERE id = ?").run(id);
      const reviewers = d.lawyer_id ? [d.lawyer_id] : citas.lawyers().map((l) => l.id);
      for (const l of reviewers) db.notify(l, 'Corrección solicitada', `${d.title}: ${note.slice(0, 200)}`);
    }
    db.audit(req.user.id, 'solicitar_correccion', 'legal_drafts', id, req.ip);
    res.status(201).json({ correction_id: cid, state: entrega.state(id) });
  }));

  app.post('/api/me/contracts/:id/refund', client, (req, res) => res.status(201).json(devol.view(devol.request(int(req.params.id), req.user, str(req.body.reason, 2000)))));
  app.get('/api/me/refunds', client, (req, res) => res.json(db.get().prepare('SELECT id FROM refunds WHERE client_id = ? ORDER BY id DESC').all(req.user.id)
    .map((r) => { const v = devol.view(devol.get(r.id)); delete v.lawyer_id; delete v.approved_by; return v; })));
  app.post('/api/me/refunds/:id/decision', client, (req, res) => res.json(devol.view(devol.decide(int(req.params.id), req.user, str(req.body.choice, 40), req.body.accepted))));
  app.post('/api/me/contracts/:id/upgrade', client, (req, res) => res.status(201).json(comercial.upgrade(int(req.params.id), req.user.id, req.body.accepted === true, req.ip)));
  app.post('/api/me/contracts/:id/accept-quote', client, (req, res) => res.json(comercial.acceptQuote(int(req.params.id), req.user.id, req.body.accepted === true, req.ip)));

  app.post('/api/me/cases/:id/peticion', client, a(async (req, res) => {
    const c = ownCase(req); const input = peticionInput(req.body);
    if (!input.hechos || !input.solicitud) throw fail(400, 'Los hechos y la solicitud son obligatorios.');
    res.status(201).json(await generateDraft(c, 'peticion', input, req.user));
  }));
  app.post('/api/me/cases/:id/tutela', client, a(async (req, res) => {
    const c = ownCase(req); const input = tutelaInput(req.body);
    if (!input.hechos || !input.accionado) throw fail(400, 'Los hechos y el accionado son obligatorios.');
    res.status(201).json(await generateDraft(c, 'tutela', input, req.user));
  }));

  // Lector de documentos (agente 29): el cliente ve la lectura de los suyos; el equipo, todas.
  app.get('/api/documents/:id/lectura', sec.requireAuth(), (req, res) => {
    const doc = db.get().prepare('SELECT d.id, c.client_id FROM case_documents d JOIN cases c ON c.id = d.case_id WHERE d.id = ?').get(int(req.params.id));
    if (!doc || (!sec.canSeeCaseFiles(req.user) && doc.client_id !== req.user.id)) throw fail(404, 'Documento no encontrado.');
    const r = lector.latest(doc.id);
    res.json(r || { method: 'pendiente', nota: 'El documento aún no ha sido leído.' });
  });

  // Descarga de documentos de expediente: el cliente solo los suyos; el equipo, todos.
  app.get('/api/files/:id', sec.requireAuth(), (req, res) => {
    const doc = db.get().prepare('SELECT d.*, c.client_id FROM case_documents d JOIN cases c ON c.id = d.case_id WHERE d.id = ?').get(int(req.params.id));
    if (!doc || (!sec.canSeeCaseFiles(req.user) && doc.client_id !== req.user.id)) throw fail(404, 'Documento no encontrado.');
    db.audit(req.user.id, 'descargar_documento', 'case_documents', doc.id, req.ip);
    res.set('Content-Type', doc.mime);
    res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(doc.original_name)}`);
    res.send(exp.readFile(doc));
  });

  // Descarga: el cliente solo con pago confirmado y, si corresponde, aprobación de abogada (control en el servidor).
  app.get('/api/drafts/:id/download', sec.requireAuth(), a(async (req, res) => {
    const format = req.query.format === 'pdf' ? 'pdf' : 'docx';
    const staffUser = sec.isStaff(req.user);
    if (!staffUser && req.user.role !== 'client') throw fail(403, 'Sin permiso.');
    const f = await entrega.download(int(req.params.id), req.user, staffUser, format);
    db.audit(req.user.id, staffUser ? 'descargar_copia_trabajo' : 'descargar_documento_final', 'legal_drafts', req.params.id, req.ip, format);
    res.set('Content-Type', format === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.send(f.buffer);
  }));

  // Pagos del cliente
  app.post('/api/me/orders', client, (req, res) => {
    const caseId = req.body.case_id ? int(req.body.case_id) : null;
    if (caseId && !db.get().prepare('SELECT 1 FROM cases WHERE id = ? AND client_id = ?').get(caseId, req.user.id)) throw fail(404, 'Expediente no encontrado.');
    const o = fact.quote({ clientId: req.user.id, serviceSlug: str(req.body.service_slug, 60) || null, planId: int(req.body.plan_id), caseId });
    res.status(201).json({ order: o, pay_url: fact.paymentLink(o) });
  });
  app.get('/api/me/orders/:id/pay', client, (req, res) => {
    const o = db.get().prepare("SELECT * FROM orders WHERE id = ? AND client_id = ?").get(int(req.params.id), req.user.id);
    if (!o) throw fail(404, 'Orden no encontrada.');
    if (o.status === 'pagada') throw fail(409, 'Esta orden ya está pagada.');
    if (o.status === 'anulada') throw fail(409, 'Esta orden fue anulada.');
    if (o.status === 'rechazada') db.get().prepare("UPDATE orders SET status = 'pendiente_pago' WHERE id = ?").run(o.id);
    res.json({ pay_url: fact.paymentLink(o), order: o });
  });
  app.get('/api/me/orders/by-ref/:ref', client, (req, res) => {
    const o = db.get().prepare('SELECT id, reference, concept, amount_cop, status, case_id FROM orders WHERE reference = ? AND client_id = ?').get(str(req.params.ref, 60), req.user.id);
    if (!o) throw fail(404, 'Orden no encontrada.');
    res.json(o);
  });
  app.get('/api/me/orders/:id/receipt', client, a(async (req, res) => {
    const o = db.get().prepare("SELECT * FROM orders WHERE id = ? AND client_id = ? AND status = 'pagada'").get(int(req.params.id), req.user.id);
    if (!o) throw fail(404, 'Comprobante no disponible.');
    const body = `COMPROBANTE DE PAGO\n\nReferencia: ${o.reference}\nCliente: ${req.user.full_name}\nConcepto: ${o.concept}\nValor: $${o.amount_cop.toLocaleString('es-CO')} COP\nFecha de pago: ${o.paid_at}\nMedio: ${o.provider}\nTransacción: ${o.provider_tx_id}\nFactura electrónica: ${o.invoice_number} (${o.invoice_status})\n\nEste comprobante no reemplaza la factura electrónica.`;
    const buf = await docs.toPdf({ title: 'Comprobante ' + o.reference, body, firm: setting('firm_name'), draft: false });
    res.set('Content-Type', 'application/pdf');
    res.set('Content-Disposition', `attachment; filename="comprobante-${o.reference}.pdf"`);
    res.send(buf);
  }));
  // Simulador de pasarela (solo fuera de producción y con proveedor "simulado").
  app.post('/api/payments/simulate', client, (req, res) => {
    if (IS_PROD || payments.provider() !== 'simulado') throw fail(404, 'No disponible.');
    const o = db.get().prepare('SELECT * FROM orders WHERE reference = ? AND client_id = ?').get(str(req.body.reference, 60), req.user.id);
    if (!o) throw fail(404, 'Orden no encontrada.');
    const raw = JSON.stringify({ event_id: crypto.randomUUID(), reference: o.reference, amount_cop: o.amount_cop, status: req.body.outcome === 'decline' ? 'DECLINED' : 'APPROVED', transaction_id: 'SIM-' + crypto.randomBytes(5).toString('hex') });
    const out = fact.handleWebhook(raw, payments.sign(raw));
    res.status(out.status).json(out.body);
  });

  // Citas
  app.get('/api/appointments/lawyers', sec.requireAuth(), (req, res) => res.json(citas.lawyers(str(req.query.area, 30) || null).map(({ id, full_name }) => ({ id, full_name }))));
  app.get('/api/appointments/slots', sec.requireAuth(), (req, res) => {
    const date = str(req.query.date, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw fail(400, 'Fecha no válida.');
    res.json(citas.freeSlots(int(req.query.lawyer_id), date));
  });
  app.post('/api/me/appointments', client, a(async (req, res) => {
    const reason = str(req.body.reason, 1000);
    if (!reason) throw fail(400, 'Indique el motivo de la consulta.');
    const caseId = req.body.case_id ? int(req.body.case_id) : null;
    if (caseId && !db.get().prepare('SELECT 1 FROM cases WHERE id = ? AND client_id = ?').get(caseId, req.user.id)) throw fail(404, 'Expediente no encontrado.');
    const lawyerId = int(req.body.lawyer_id);
    if (!citas.lawyers().some((l) => l.id === lawyerId)) throw fail(400, 'Abogado no válido.');
    res.status(201).json(await citas.book({ clientId: req.user.id, lawyerId, startAt: str(req.body.start_at, 40), reason, caseId }));
  }));
  app.delete('/api/me/appointments/:id', client, a(async (req, res) => { await citas.cancel(int(req.params.id), req.user); res.json({ ok: true }); }));
  app.post('/api/me/appointments/:id/reschedule', client, a(async (req, res) => res.json(await citas.reschedule(int(req.params.id), str(req.body.start_at, 40), req.user))));

  // Notificaciones, mensajes, satisfacción
  app.get('/api/me/notifications', sec.requireAuth(), (req, res) => res.json(db.get().prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 50').all(req.user.id)));
  app.post('/api/me/notifications/read', sec.requireAuth(), (req, res) => { db.get().prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id); res.json({ ok: true }); });
  app.get('/api/me/messages', client, (req, res) => res.json(db.get().prepare(`SELECT m.body, m.created_at, u.full_name AS sender, u.role FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.client_id = ? ORDER BY m.id`).all(req.user.id)));
  app.post('/api/me/messages', client, (req, res) => {
    const body = str(req.body.body, 3000); if (!body) throw fail(400, 'Mensaje vacío.');
    db.get().prepare('INSERT INTO messages (client_id, sender_id, body) VALUES (?,?,?)').run(req.user.id, req.user.id, body);
    for (const l of citas.lawyers()) db.notify(l.id, 'Mensaje de cliente', `${req.user.full_name}: ${body.slice(0, 150)}`);
    res.status(201).json({ ok: true });
  });
  app.post('/api/me/satisfaction', client, (req, res) => {
    const score = int(req.body.score); if (!(score >= 1 && score <= 5)) throw fail(400, 'Calificación de 1 a 5.');
    const own = db.get().prepare('SELECT id FROM cases WHERE id = ? AND client_id = ?').get(int(req.body.case_id), req.user.id);
    const sid = Number(db.get().prepare('INSERT INTO satisfaction (client_id, case_id, score, comment) VALUES (?,?,?,?)').run(req.user.id, own ? own.id : null, score, str(req.body.comment, 1000)).lastInsertRowid);
    seguimiento.onSatisfaction(sid);
    res.status(201).json({ ok: true });
  });

  // Centro de diálogo y acuerdos
  app.post('/api/me/conciliations', client, (req, res) => {
    const b = req.body;
    const c = conc.create({ clientId: req.user.id, caseId: null, counterpart_name: str(b.counterpart_name, 120), counterpart_email: str(b.counterpart_email, 160), counterpart_phone: str(b.counterpart_phone, 40), subject: str(b.subject, 300), facts: str(b.facts, 5000), proposal: str(b.proposal, 3000), modality: b.modality });
    const kase = exp.createCase({ clientId: req.user.id, title: 'Diálogo y acuerdos — ' + c.subject.slice(0, 80), area: 'conciliacion', lawyerId: (citas.lawyers()[0] || {}).id });
    db.get().prepare('UPDATE conciliations SET case_id = ? WHERE id = ?').run(kase.id, c.id);
    for (const l of citas.lawyers()) db.notify(l.id, 'Nueva solicitud de diálogo/acuerdo', c.subject);
    res.status(201).json({ conciliation: c, case: kase, notice: conc.DISCLAIMER });
  });

  // ======================= PANEL DEL BUFETE =======================
  app.get('/api/admin/dashboard', internal, (_req, res) => {
    const d = db.get(); const n = (sql, ...p) => d.prepare(sql).get(...p).n;
    res.json({
      kpis: {
        clientes: n("SELECT COUNT(*) AS n FROM users WHERE role = 'client'"),
        clientes_nuevos_30d: n("SELECT COUNT(*) AS n FROM users WHERE role = 'client' AND created_at >= datetime('now','-30 days')"),
        consultas_pendientes: n("SELECT COUNT(*) AS n FROM requests WHERE status IN ('nueva','en_estudio')"),
        urgentes: n("SELECT COUNT(*) AS n FROM requests WHERE urgency = 'alta' AND status IN ('nueva','en_estudio')"),
        peticiones_elaboradas: n("SELECT COUNT(*) AS n FROM legal_drafts WHERE kind = 'peticion'"),
        tutelas_en_revision: n("SELECT COUNT(*) AS n FROM legal_drafts WHERE kind = 'tutela' AND status = 'en_revision'"),
        borradores_en_revision: n("SELECT COUNT(*) AS n FROM legal_drafts WHERE status = 'en_revision'"),
        reuniones_programadas: n("SELECT COUNT(*) AS n FROM appointments WHERE status = 'programada' AND start_at >= datetime('now')"),
        pagos_recibidos_cop: d.prepare("SELECT COALESCE(SUM(amount_cop),0) AS n FROM orders WHERE status = 'pagada'").get().n,
        pagos_pendientes_cop: d.prepare("SELECT COALESCE(SUM(amount_cop),0) AS n FROM orders WHERE status = 'pendiente_pago'").get().n,
        expedientes_activos: n("SELECT COUNT(*) AS n FROM cases WHERE status != 'cerrado'"),
        servicios_contratados: n("SELECT COUNT(*) AS n FROM orders WHERE status = 'pagada'"),
        satisfaccion_promedio: d.prepare('SELECT ROUND(AVG(score),2) AS n FROM satisfaction').get().n,
        revisiones_pendientes: n("SELECT COUNT(*) AS n FROM legal_drafts WHERE status IN ('en_revision','revisado')"),
        documentos_entregados: n("SELECT COUNT(*) AS n FROM legal_drafts WHERE status = 'entregado'"),
        documentos_improcedentes: n("SELECT COUNT(*) AS n FROM legal_drafts WHERE status = 'improcedente'"),
        cotizaciones_pendientes: n("SELECT COUNT(*) AS n FROM contracts WHERE status = 'cotizacion_pendiente'"),
        devoluciones_en_tramite: n("SELECT COUNT(*) AS n FROM refunds WHERE status IN ('abierta','propuesta','decidida_cliente','autorizada')"),
        devoluciones_procesadas_cop: d.prepare("SELECT COALESCE(SUM(amount_refund),0) AS n FROM refunds WHERE status = 'procesada'").get().n,
      },
      contrataciones_por_nivel: d.prepare("SELECT level AS nivel, COUNT(*) AS n, COALESCE(SUM(CASE WHEN status NOT IN ('cancelada','cotizacion_pendiente','ofertada') THEN price_cop END),0) AS valor FROM contracts GROUP BY level ORDER BY level").all(),
      especialidades: d.prepare("SELECT COALESCE(specialty, 'sin_asignar') AS especialidad, COUNT(*) AS n FROM cases GROUP BY specialty ORDER BY n DESC").all(),
      riesgo: d.prepare('SELECT level AS nivel, COUNT(*) AS n FROM risk_assessments r WHERE id = (SELECT MAX(id) FROM risk_assessments WHERE case_id = r.case_id) GROUP BY level').all(),
      documentos_por_estado: d.prepare('SELECT status AS estado, COUNT(*) AS n FROM legal_drafts GROUP BY status').all(),
      agentes: d.prepare(`SELECT agent, generator, COUNT(*) AS ejecuciones, SUM(ok) AS exitosas, SUM(escalated) AS escaladas, ROUND(AVG(ms)) AS ms_promedio FROM agent_runs GROUP BY agent, generator ORDER BY agent`).all(),
      solicitudes_por_area: d.prepare('SELECT COALESCE(area, \'general\') AS area, COUNT(*) AS n FROM requests GROUP BY area ORDER BY n DESC').all(),
      ingresos_por_mes: fact.financialReport().por_mes,
      vencimientos: exp.upcomingDeadlines(7),
      ai_mode: aiEnabled() ? 'ia' : 'plantilla',
    });
  });

  app.get('/api/admin/clients', internal, (_req, res) => res.json(db.get().prepare(`SELECT id, full_name, email, phone, doc_type, doc_number, is_company, created_at,
    (SELECT COUNT(*) FROM cases c WHERE c.client_id = users.id) AS casos FROM users WHERE role = 'client' ORDER BY id DESC`).all()));
  app.get('/api/admin/requests', permisos.permitir(['lawyer', 'admin', 'assistant'], 'sales.solicitudes'), (_req, res) => res.json(db.get().prepare(`SELECT r.*, u.full_name AS client FROM requests r LEFT JOIN users u ON u.id = r.client_id ORDER BY (r.urgency = 'alta') DESC, r.id DESC LIMIT 200`).all()));
  app.patch('/api/admin/requests/:id', ops, (req, res) => {
    const status = ['nueva', 'en_estudio', 'atendida', 'descartada'].includes(req.body.status) ? req.body.status : null;
    if (!status) throw fail(400, 'Estado no válido.');
    db.get().prepare('UPDATE requests SET status = ? WHERE id = ?').run(status, int(req.params.id));
    db.audit(req.user.id, 'request_status', 'requests', req.params.id, req.ip, status);
    res.json({ ok: true });
  });

  app.get('/api/admin/cases', ops, (req, res) => { const f = permisos.filtroCasos(req.user); res.json(db.get().prepare(`SELECT c.*, u.full_name AS client, l.full_name AS lawyer FROM cases c JOIN users u ON u.id = c.client_id LEFT JOIN users l ON l.id = c.lawyer_id WHERE 1 = 1${f.sql} ORDER BY c.id DESC`).all(...f.params)); });
  app.get('/api/admin/cases/:id', ops, (req, res) => {
    const d = db.get(); const id = int(req.params.id);
    const c = d.prepare('SELECT c.*, u.full_name AS client, u.email AS client_email FROM cases c JOIN users u ON u.id = c.client_id WHERE c.id = ?').get(id);
    if (!c) throw fail(404, 'Expediente no encontrado.');
    db.audit(req.user.id, 'ver_expediente', 'cases', id, req.ip);
    res.json({
      case: c,
      events: d.prepare('SELECT * FROM case_events WHERE case_id = ? ORDER BY event_date DESC, id DESC').all(id),
      documents: d.prepare('SELECT id, original_name, mime, size, category, created_at FROM case_documents WHERE case_id = ?').all(id),
      delegados: d.prepare('SELECT u.full_name AS nombre, cd.relationship AS parentesco, cd.status, cd.created_at, cd.revoked_at FROM case_delegates cd JOIN users u ON u.id = cd.delegate_user_id WHERE cd.case_id = ? ORDER BY cd.id DESC').all(id),
      drafts: d.prepare('SELECT id, kind, title, status, generator, created_at FROM legal_drafts WHERE case_id = ? ORDER BY id DESC').all(id),
      deadlines: d.prepare('SELECT * FROM deadlines WHERE case_id = ? ORDER BY due_date').all(id),
      messages: d.prepare('SELECT m.body, m.created_at, u.full_name AS sender FROM messages m JOIN users u ON u.id = m.sender_id WHERE m.client_id = ? ORDER BY m.id').all(c.client_id),
      risk: director.latestRisk(id),
      specialty: director.latestSpecialty(id),
      director_log: director.logFor(id),
    });
  });
  // Solo una abogada (o administración) puede reclasificar el riesgo; queda en la bitácora.
  app.post('/api/admin/cases/:id/risk', staff, (req, res) => {
    const id = int(req.params.id);
    if (!db.get().prepare('SELECT id FROM cases WHERE id = ?').get(id)) throw fail(404, 'Expediente no encontrado.');
    const r = director.reclassify(id, req.user, str(req.body.level, 10), str(req.body.reason, 1000));
    db.audit(req.user.id, 'reclasificar_riesgo', 'cases', id, req.ip, r.level);
    res.json(r);
  });
  app.post('/api/admin/cases/:id/status', staff, (req, res) => {
    const status = ['abierto', 'en_tramite', 'en_espera_cliente', 'radicado', 'cerrado'].includes(req.body.status) ? req.body.status : null;
    if (!status) throw fail(400, 'Estado no válido.');
    exp.updateStatus(int(req.params.id), status, str(req.body.note, 500), req.user); res.json({ ok: true });
  });
  app.post('/api/admin/cases/:id/events', ops, (req, res) => {
    const date = /^\d{4}-\d{2}-\d{2}$/.test(req.body.date || '') ? req.body.date : undefined;
    exp.addEvent(int(req.params.id), str(req.body.description, 1000), str(req.body.kind, 30) || 'actuacion', req.body.visible !== false, date); res.status(201).json({ ok: true });
  });
  app.post('/api/admin/cases/:id/deadlines', ops, (req, res) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(req.body.due_date || '')) throw fail(400, 'Fecha no válida.');
    exp.addDeadline(int(req.params.id), req.body.due_date, str(req.body.description, 300), str(req.body.basis, 200)); res.status(201).json({ ok: true });
  });
  app.post('/api/admin/cases/:id/request-documents', ops, (req, res) => { exp.pendingDocsReminder(int(req.params.id), str(req.body.documents, 500)); res.json({ ok: true }); });
  app.post('/api/admin/cases/:id/messages', ops, (req, res) => {
    const c = db.get().prepare('SELECT client_id, code FROM cases WHERE id = ?').get(int(req.params.id)); if (!c) throw fail(404, 'No encontrado.');
    const body = str(req.body.body, 3000); if (!body) throw fail(400, 'Mensaje vacío.');
    db.get().prepare('INSERT INTO messages (client_id, sender_id, body) VALUES (?,?,?)').run(c.client_id, req.user.id, body);
    db.notify(c.client_id, 'Nuevo mensaje del bufete', body.slice(0, 200)); res.status(201).json({ ok: true });
  });
  app.post('/api/admin/cases/:id/drafts/:kind', staff, a(async (req, res) => {
    const c = db.get().prepare('SELECT * FROM cases WHERE id = ?').get(int(req.params.id)); if (!c) throw fail(404, 'No encontrado.');
    res.status(201).json(await generateDraft(c, req.params.kind, buildInput(req.params.kind, req.body), req.user));
  }));

  // Revisión humana obligatoria
  app.get('/api/admin/drafts', staff, (req, res) => {
    const st = ['en_revision', 'aprobado', 'rechazado'].includes(req.query.status) ? req.query.status : 'en_revision';
    res.json(db.get().prepare(`SELECT ld.id, ld.kind, ld.title, ld.status, ld.generator, ld.created_at, c.code, u.full_name AS client FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id JOIN users u ON u.id = c.client_id WHERE ld.status = ?${permisos.filtroCasos(req.user).sql} ORDER BY ld.id DESC`).all(st, ...permisos.filtroCasos(req.user).params));
  });
  app.get('/api/admin/drafts/:id', staff, (req, res) => {
    const d = db.get().prepare('SELECT ld.*, c.code FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id WHERE ld.id = ?').get(int(req.params.id));
    if (!d) throw fail(404, 'No encontrado.');
    for (const k of ['input_json', 'analysis_json', 'citations_json', 'warnings_json', 'audit_json']) d[k.replace('_json', '')] = JSON.parse(d[k] || 'null');
    res.json(d);
  });
  app.get('/api/admin/drafts/:id/versions', staff, (req, res) => res.json(entrega.versions(int(req.params.id))));
  app.get('/api/admin/drafts/:id/preview', staff, (req, res) => res.json(entrega.preview(int(req.params.id), req.user, true)));
  app.get('/api/admin/drafts/:id/state', staff, (req, res) => res.json(entrega.state(int(req.params.id))));
  app.patch('/api/admin/drafts/:id', staff, (req, res) => {
    const d = db.get().prepare("SELECT * FROM legal_drafts WHERE id = ? AND status IN ('en_revision','revisado','rechazado')").get(int(req.params.id));
    if (!d) throw fail(409, 'Solo se pueden editar borradores en revisión.');
    const body = str(req.body.body, 60000); if (!body) throw fail(400, 'El documento no puede quedar vacío.');
    // El abogado puede incluir fuentes adicionales; se le advierte si no están en la biblioteca.
    const g = guard(body);
    const warnings = [...JSON.parse(d.warnings_json).filter((w) => !w.startsWith('Cita del abogado')), ...g.warnings.map((w) => 'Cita del abogado fuera de la biblioteca: ' + w)];
    db.get().prepare('UPDATE legal_drafts SET warnings_json = ? WHERE id = ?').run(JSON.stringify(warnings), d.id);
    entrega.saveVersion(d.id, body, 'abogada', req.user.id, str(req.body.reason, 500) || 'Edición de la abogada');
    db.audit(req.user.id, 'editar_borrador', 'legal_drafts', d.id, req.ip);
    res.json({ ok: true, warnings });
  });
  // Revisión profesional: solo una abogada (rol lawyer) puede revisar, aprobar, devolver o declarar improcedente.
  // La administración y la IA nunca registran una aprobación profesional.
  const lawyerOnly = sec.requireAuth('lawyer');
  const reviewable = (id) => {
    const d = db.get().prepare("SELECT ld.*, c.client_id, c.code, c.id AS cid FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id WHERE ld.id = ? AND ld.status IN ('en_revision','revisado')").get(id);
    if (!d) throw fail(409, 'El borrador no está pendiente de revisión.');
    return d;
  };
  const recordReview = (d, user, action, notes) => db.get().prepare('INSERT INTO professional_reviews (draft_id, lawyer_id, action, notes, version) VALUES (?,?,?,?,?)').run(d.id, user.id, action, notes || '', d.version);
  app.post('/api/admin/drafts/:id/review', lawyerOnly, (req, res) => {
    const d = reviewable(int(req.params.id)); const notes = str(req.body.observations, 4000);
    if (notes.length < 10) throw fail(400, 'Registre sus observaciones.');
    db.get().prepare("UPDATE legal_drafts SET status = 'revisado', reviewer_id = ?, review_notes = ?, reviewed_at = datetime('now') WHERE id = ?").run(req.user.id, notes, d.id);
    recordReview(d, req.user, 'observaciones', notes);
    exp.addEvent(d.cid, `La abogada revisó "${d.title}" y registró observaciones.`, 'revision');
    db.notify(d.client_id, 'Observaciones de la abogada', `Su abogada revisó "${d.title}" (${d.code}) y registró observaciones.`);
    db.audit(req.user.id, 'revisar_borrador', 'legal_drafts', d.id, req.ip);
    res.json({ ok: true });
  });
  app.post('/api/admin/drafts/:id/approve', lawyerOnly, (req, res) => {
    const d = reviewable(int(req.params.id));
    if (req.body.confirm_citations !== true || req.body.confirm_review !== true) throw fail(400, 'Debe confirmar que revisó el contenido y verificó la existencia y vigencia de todas las normas y sentencias citadas.');
    const audit = JSON.parse(d.audit_json || '{}');
    if (audit.bloqueante && req.body.confirm_audit !== true) throw fail(400, 'El Auditor encontró observaciones críticas. Confirme que las resolvió antes de aprobar.');
    const notes = str(req.body.notes, 2000);
    db.tx((x) => {
      x.prepare("UPDATE legal_drafts SET status = 'aprobado', reviewer_id = ?, review_notes = ?, reviewed_at = datetime('now') WHERE id = ?").run(req.user.id, notes, d.id);
      if (d.contract_id) {
        x.prepare('UPDATE contracts SET professional_id = ? WHERE id = ?').run(req.user.id, d.contract_id);
        // Revisión terminada: el contrato pagado queda listo para entrega.
        x.prepare("UPDATE contracts SET status = 'pagada' WHERE id = ? AND status = 'en_revision'").run(d.contract_id);
      }
    });
    recordReview(d, req.user, 'aprobacion', notes);
    director.log({ caseId: d.cid, step: 'aprobacion_profesional', agent: 'abogada', detail: { draft: d.id, version: d.version, abogada: req.user.id } });
    const st = entrega.state(d.id);
    exp.addEvent(d.cid, `Documento "${d.title}" revisado y aprobado por ${req.user.full_name}.`, 'aprobacion');
    db.notify(d.client_id, 'Documento aprobado', `"${d.title}" (${d.code}) fue revisado y aprobado por su abogada.${st.actions.download_pdf ? ' Ya puede descargarlo en Word o PDF.' : st.paid ? '' : ' Se habilitará la descarga cuando se confirme el pago.'}`);
    db.audit(req.user.id, 'aprobar_borrador', 'legal_drafts', d.id, req.ip);
    res.json({ ok: true, state: st });
  });
  app.post('/api/admin/drafts/:id/reject', lawyerOnly, (req, res) => {
    const d = reviewable(int(req.params.id)); const notes = str(req.body.notes, 2000);
    db.get().prepare("UPDATE legal_drafts SET status = 'rechazado', reviewer_id = ?, review_notes = ?, reviewed_at = datetime('now') WHERE id = ?").run(req.user.id, notes, d.id);
    recordReview(d, req.user, 'devolucion', notes);
    exp.addEvent(d.case_id, `Borrador "${d.title}" devuelto por la abogada para ajustes.`, 'revision', 0);
    db.audit(req.user.id, 'rechazar_borrador', 'legal_drafts', d.id, req.ip);
    res.json({ ok: true });
  });
  // Un borrador devuelto vuelve a revisión cuando la abogada lo edita y lo reabre.
  app.post('/api/admin/drafts/:id/reopen', lawyerOnly, (req, res) => {
    const r = db.get().prepare("UPDATE legal_drafts SET status = 'en_revision' WHERE id = ? AND status = 'rechazado'").run(int(req.params.id));
    if (!r.changes) throw fail(409, 'Solo se reabren borradores devueltos.');
    db.audit(req.user.id, 'reabrir_borrador', 'legal_drafts', req.params.id, req.ip); res.json({ ok: true });
  });
  // Improcedencia y devoluciones (§9).
  const executedList = (v) => (Array.isArray(v) ? v.map((x) => str(x, 120)).filter(Boolean).slice(0, 20) : []);
  app.post('/api/admin/drafts/:id/improcedente', lawyerOnly, (req, res) => {
    const out = devol.declareImprocedente(int(req.params.id), { cause: str(req.body.cause, 40), report: str(req.body.report, 4000), executed: executedList(req.body.executed) }, req.user);
    db.audit(req.user.id, 'declarar_improcedente', 'legal_drafts', req.params.id, req.ip, req.body.cause);
    res.json({ ...out, refund: out.refund ? devol.view(out.refund) : null });
  });
  app.get('/api/admin/refunds', sec.requireAuth('lawyer', 'admin'), (_req, res) => res.json(db.get().prepare(`SELECT r.id, r.number, r.status, r.cause, r.price_paid, r.amount_refund, r.client_choice, r.origin, r.created_at, u.full_name AS client, c.number AS contract_number
    FROM refunds r JOIN users u ON u.id = r.client_id JOIN contracts c ON c.id = r.contract_id ORDER BY r.id DESC`).all()));
  app.get('/api/admin/refunds/:id', sec.requireAuth('lawyer', 'admin'), (req, res) => res.json(devol.view(devol.get(int(req.params.id)))));
  app.post('/api/admin/refunds/:id/propose', lawyerOnly, (req, res) => {
    const r = devol.propose(int(req.params.id), { cause: str(req.body.cause, 40), report: str(req.body.report, 4000), executed: executedList(req.body.executed) }, req.user);
    db.audit(req.user.id, 'proponer_devolucion', 'refunds', r.id, req.ip, String(r.amount_refund)); res.json(devol.view(r));
  });
  app.post('/api/admin/refunds/:id/authorize', admin, (req, res) => {
    const r = devol.authorize(int(req.params.id), req.user); db.audit(req.user.id, 'autorizar_devolucion', 'refunds', r.id, req.ip, r.status); res.json(devol.view(r));
  });
  app.post('/api/admin/refunds/:id/process', admin, (req, res) => {
    const r = devol.processRefund(int(req.params.id), req.user, str((req.body || {}).receipt, 120)); db.audit(req.user.id, 'procesar_devolucion', 'refunds', r.id, req.ip, r.receipt); res.json(devol.view(r));
  });

  app.get('/api/admin/drafts/:id/reviews', staff, (req, res) => res.json(db.get().prepare('SELECT r.action, r.notes, r.version, r.created_at, u.full_name AS lawyer FROM professional_reviews r JOIN users u ON u.id = r.lawyer_id WHERE r.draft_id = ? ORDER BY r.id').all(int(req.params.id))));

  app.get('/api/admin/appointments', permisos.permitir(['lawyer', 'admin', 'assistant'], 'sales.agenda'), (_req, res) => res.json(db.get().prepare(`SELECT a.*, c.full_name AS client, l.full_name AS lawyer FROM appointments a JOIN users c ON c.id = a.client_id JOIN users l ON l.id = a.lawyer_id ORDER BY a.start_at DESC LIMIT 300`).all()));
  app.delete('/api/admin/appointments/:id', ops, a(async (req, res) => { await citas.cancel(int(req.params.id), req.user); res.json({ ok: true }); }));

  app.get('/api/admin/orders', permisos.permitir(['admin', 'sales', 'lawyer'], 'assistant.pagos'), (_req, res) => res.json(db.get().prepare('SELECT o.*, u.full_name AS client FROM orders o JOIN users u ON u.id = o.client_id ORDER BY o.id DESC LIMIT 500').all()));
  app.post('/api/admin/orders', sales, (req, res) => {
    const clientId = int(req.body.client_id);
    if (!db.get().prepare("SELECT 1 FROM users WHERE id = ? AND role = 'client'").get(clientId)) throw fail(400, 'Cliente no válido.');
    const o = req.body.service_slug || req.body.plan_id
      ? fact.quote({ clientId, serviceSlug: str(req.body.service_slug, 60) || null, planId: int(req.body.plan_id), caseId: int(req.body.case_id) })
      : fact.customCharge({ clientId, concept: str(req.body.concept, 200), amount: req.body.amount_cop, caseId: int(req.body.case_id) });
    db.notify(clientId, 'Nueva orden de pago', `${o.concept}: $${o.amount_cop.toLocaleString('es-CO')}. Puede pagar desde su portal.`);
    db.audit(req.user.id, 'crear_orden', 'orders', o.id, req.ip);
    res.status(201).json(o);
  });
  app.post('/api/admin/orders/:id/void', admin, (req, res) => {
    db.get().prepare("UPDATE orders SET status = 'anulada' WHERE id = ? AND status != 'pagada'").run(int(req.params.id));
    db.audit(req.user.id, 'anular_orden', 'orders', req.params.id, req.ip); res.json({ ok: true });
  });

  app.get('/api/admin/reports/financial', sales, (_req, res) => res.json(fact.financialReport()));
  const csvCell = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  const REPORTS = {
    pagos: "SELECT o.reference, u.full_name AS cliente, o.concept, o.amount_cop, o.status, o.paid_at, o.invoice_number FROM orders o JOIN users u ON u.id = o.client_id ORDER BY o.id",
    clientes: "SELECT id, full_name, email, phone, is_company, created_at FROM users WHERE role = 'client' ORDER BY id",
    expedientes: "SELECT c.code, u.full_name AS cliente, c.title, c.area, c.status, c.created_at FROM cases c JOIN users u ON u.id = c.client_id ORDER BY c.id",
    citas: "SELECT a.start_at, c.full_name AS cliente, l.full_name AS abogado, a.reason, a.status FROM appointments a JOIN users c ON c.id = a.client_id JOIN users l ON l.id = a.lawyer_id ORDER BY a.start_at",
    documentos: "SELECT ld.id, c.code, ld.kind, ld.title, ld.status, ld.generator, ld.created_at, ld.reviewed_at FROM legal_drafts ld JOIN cases c ON c.id = ld.case_id ORDER BY ld.id",
    // Fase 6: informes de gestión.
    carga_abogadas: `SELECT l.full_name AS abogada, SUM(c.status != 'cerrado') AS expedientes_activos, SUM(c.status = 'cerrado') AS expedientes_cerrados,
      (SELECT COUNT(*) FROM legal_drafts ld JOIN cases c2 ON c2.id = ld.case_id WHERE c2.lawyer_id = l.id AND ld.status = 'en_revision') AS documentos_por_revisar,
      (SELECT COUNT(*) FROM legal_drafts ld WHERE ld.reviewer_id = l.id AND ld.status IN ('aprobado','entregado')) AS documentos_aprobados,
      (SELECT COUNT(*) FROM deadlines dl JOIN cases c3 ON c3.id = dl.case_id WHERE c3.lawyer_id = l.id AND dl.done = 0 AND dl.due_date <= date('now', '+7 days')) AS vencimientos_7_dias
      FROM users l LEFT JOIN cases c ON c.lawyer_id = l.id WHERE l.role = 'lawyer' GROUP BY l.id ORDER BY expedientes_activos DESC`,
    especialidades: "SELECT COALESCE(specialty, 'sin_especialidad') AS especialidad, COUNT(*) AS expedientes, SUM(status != 'cerrado') AS activos FROM cases GROUP BY especialidad ORDER BY expedientes DESC",
    territorio: "SELECT COALESCE(departamento, 'Sin indicar') AS departamento, COALESCE(municipio, '') AS municipio, COALESCE(zona, '') AS zona, COUNT(*) AS expedientes FROM cases GROUP BY departamento, municipio, zona ORDER BY expedientes DESC",
    satisfaccion: "SELECT s.created_at, c.code AS expediente, l.full_name AS abogada, s.score AS calificacion, s.comment AS comentario FROM satisfaction s LEFT JOIN cases c ON c.id = s.case_id LEFT JOIN users l ON l.id = c.lawyer_id ORDER BY s.id",
    agentes: "SELECT agent AS agente, COUNT(*) AS intervenciones, COUNT(DISTINCT case_id) AS expedientes, MIN(created_at) AS primera, MAX(created_at) AS ultima FROM dij_log GROUP BY agent ORDER BY intervenciones DESC",
    propuestas: "SELECT p.number, u.full_name AS cliente, p.title, p.total_cop, p.status, p.valid_until, p.sent_at, p.decided_at FROM proposals p JOIN users u ON u.id = p.client_id ORDER BY p.id",
    mejoras: "SELECT m.id, m.source AS origen, c.code AS expediente, m.description AS descripcion, u.full_name AS responsable, m.status, m.result AS resultado, m.created_at, m.closed_at FROM improvement_actions m LEFT JOIN cases c ON c.id = m.case_id LEFT JOIN users u ON u.id = m.responsible_id ORDER BY m.id",
  };
  const REPORT_LABELS = { pagos: 'Pagos', clientes: 'Clientes', expedientes: 'Expedientes', citas: 'Citas', documentos: 'Documentos', carga_abogadas: 'Carga de trabajo por abogada',
    especialidades: 'Expedientes por especialidad', territorio: 'Expedientes por departamento y municipio', satisfaccion: 'Encuestas de satisfacción', agentes: 'Actividad de los agentes',
    propuestas: 'Propuestas comerciales', mejoras: 'Acciones de mejora' };
  // Vista previa de los informes de gestión (mismas consultas que los CSV, máximo 50 filas).
  app.get('/api/admin/reports', permisos.permitir(['admin', 'sales'], 'lawyer.informes', 'assistant.informes'), (req, res) => {
    const k = String(req.query.kind || '');
    if (!k) return res.json(Object.entries(REPORT_LABELS).map(([key, label]) => ({ key, label })));
    if (!REPORTS[k]) throw fail(404, 'Informe no encontrado.');
    res.json({ key: k, label: REPORT_LABELS[k], rows: db.get().prepare(REPORTS[k]).all().slice(0, 50) });
  });
  app.get('/api/admin/reports/:kind.csv', permisos.permitir(['admin', 'sales'], 'lawyer.informes', 'assistant.informes'), (req, res) => {
    const sql = REPORTS[req.params.kind]; if (!sql) throw fail(404, 'Informe no encontrado.');
    const rows = db.get().prepare(sql).all();
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const csv = '﻿' + [cols.map(csvCell).join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\r\n');
    db.audit(req.user.id, 'descargar_informe', 'report', req.params.kind, req.ip);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="informe-${req.params.kind}.csv"`);
    res.send(csv);
  });

  // Biblioteca normativa
  app.get('/api/admin/library', staff, (_req, res) => res.json(db.get().prepare('SELECT * FROM legal_library ORDER BY kind, id').all()));
  app.post('/api/admin/library/:id/status', staff, (req, res) => {
    const st = ['verificada', 'pendiente_verificacion', 'derogada'].includes(req.body.status) ? req.body.status : null;
    if (!st) throw fail(400, 'Estado no válido.');
    db.get().prepare("UPDATE legal_library SET status = ?, verified_by = ?, verified_at = datetime('now') WHERE id = ?").run(st, req.user.id, str(req.params.id, 60));
    db.audit(req.user.id, 'biblioteca_estado', 'legal_library', req.params.id, req.ip, st); res.json({ ok: true });
  });
  app.post('/api/admin/library', staff, (req, res) => {
    const b = req.body; const kinds = ['constitucion', 'ley', 'decreto', 'codigo', 'jurisprudencia'];
    if (!kinds.includes(b.kind) || !str(b.id, 60) || !str(b.reference, 200) || !/^https:\/\//.test(b.source_url || '')) throw fail(400, 'Datos incompletos: tipo, identificador, referencia y URL oficial (https) son obligatorios.');
    db.get().prepare('INSERT INTO legal_library (id, kind, title, reference, summary, topics, source_url) VALUES (?,?,?,?,?,?,?)')
      .run(str(b.id, 60).toUpperCase(), b.kind, str(b.title || b.reference, 200), str(b.reference, 200), str(b.summary, 1500), str(b.topics, 200), str(b.source_url, 300));
    db.audit(req.user.id, 'biblioteca_agregar', 'legal_library', b.id, req.ip); res.status(201).json({ ok: true });
  });

  // Conciliación / diálogo
  app.get('/api/admin/conciliations', ops, (_req, res) => res.json(db.get().prepare('SELECT k.*, u.full_name AS client FROM conciliations k JOIN users u ON u.id = k.client_id ORDER BY k.id DESC').all()));
  app.post('/api/admin/conciliations/:id/invite', ops, (req, res) => { const t = conc.invite(int(req.params.id)); db.audit(req.user.id, 'invitar_contraparte', 'conciliations', req.params.id, req.ip); res.json({ ok: true, text: t }); });
  app.post('/api/admin/conciliations/:id/schedule', ops, a(async (req, res) => res.json(await conc.schedule(int(req.params.id), str(req.body.start_at, 40)))));
  app.post('/api/admin/conciliations/:id/agreement', staff, (req, res) => {
    const k = db.get().prepare('SELECT * FROM conciliations WHERE id = ?').get(int(req.params.id)); if (!k) throw fail(404, 'No encontrado.');
    const terms = Object.fromEntries(['parte_a', 'parte_b', 'objeto', 'obligaciones', 'pago', 'incumplimiento'].map((f) => [f, str(req.body[f], 3000)]));
    const r = conc.draftAgreement(k, terms);
    const id = Number(db.get().prepare(`INSERT INTO legal_drafts (case_id, kind, title, input_json, body, citations_json, warnings_json, generator) VALUES (?, 'acuerdo', ?, ?, ?, ?, ?, 'plantilla')`)
      .run(k.case_id, (k.modality === 'transaccion' ? 'Contrato de transacción — ' : 'Acuerdo privado — ') + k.subject.slice(0, 100), JSON.stringify(terms), r.body, JSON.stringify(r.citations), JSON.stringify(r.warnings)).lastInsertRowid);
    db.get().prepare("UPDATE conciliations SET status = 'acuerdo_en_revision' WHERE id = ?").run(k.id);
    res.status(201).json({ draft_id: id, warnings: r.warnings });
  });

  // Configuración comercial (solo administración)
  app.get('/api/admin/services', internal, (_req, res) => res.json(db.get().prepare('SELECT * FROM services ORDER BY id').all()));
  app.put('/api/admin/services/:id', admin, (req, res) => {
    const b = req.body; const price = int(b.price_cop);
    if (!(price > 0)) throw fail(400, 'Tarifa no válida.');
    db.get().prepare('UPDATE services SET name = ?, description = ?, scope = ?, requirements = ?, documents = ?, estimated_time = ?, price_cop = ?, active = ? WHERE id = ?')
      .run(str(b.name, 200), str(b.description, 2000), str(b.scope, 2000), str(b.requirements, 1000), str(b.documents, 1000), str(b.estimated_time, 100), price, b.active === false ? 0 : 1, int(req.params.id));
    db.audit(req.user.id, 'editar_servicio', 'services', req.params.id, req.ip, `precio ${price}`); res.json({ ok: true });
  });
  // Catálogo por niveles: solo la administración fija precios (null = por configurar).
  const priceOrNull = (v) => { if (v === null || v === undefined || v === '') return null; const n = int(v); if (!(n > 0)) throw fail(400, 'Tarifa no válida.'); return n; };
  const levelsOf = (v) => { const l = String(v || '').split(',').map(Number).filter((n) => [1, 2, 3].includes(n)); if (!l.length) throw fail(400, 'Indique al menos un nivel.'); return [...new Set(l)].sort().join(','); };
  // ---------- Especialidades, estratega y ajustes (fase de Especialidades) ----------
  app.post('/api/admin/cases/:id/specialty', staff, a(async (req, res) => {
    const id = int(req.params.id);
    if (!db.get().prepare('SELECT id FROM cases WHERE id = ?').get(id)) throw fail(404, 'Expediente no encontrado.');
    const sp = director.reclassifySpecialty(id, req.user, str(req.body.specialty, 30), str(req.body.reason, 500));
    db.audit(req.user.id, 'reclasificar_especialidad', 'cases', id, req.ip, sp.specialty);
    await caseGuidance(id); // orientación de la nueva especialidad
    res.json(sp);
  }));
  app.get('/api/admin/cases/:id/orientacion', ops, a(async (req, res) => {
    const id = int(req.params.id);
    if (!db.get().prepare('SELECT id FROM cases WHERE id = ?').get(id)) throw fail(404, 'Expediente no encontrado.');
    res.json((await caseGuidance(id)) || { disponible: false });
  }));
  app.post('/api/admin/cases/:id/orientacion/review', lawyerOnly, a(async (req, res) => {
    const id = int(req.params.id); const g = await caseGuidance(id);
    if (!g) throw fail(404, 'El expediente no tiene orientación de especialidad.');
    const notes = str(req.body.notes, 2000);
    db.get().prepare("UPDATE specialty_guidance SET status = 'revisada', reviewer_id = ?, review_notes = ?, reviewed_at = datetime('now') WHERE id = ?").run(req.user.id, notes || null, g.id);
    director.log({ caseId: id, step: 'revision_orientacion', agent: 'abogada', detail: { orientacion: g.id, usuario: req.user.id } });
    const c = db.get().prepare('SELECT client_id, code FROM cases WHERE id = ?').get(id);
    db.notify(c.client_id, 'Orientación revisada', `Una abogada revisó la orientación de su caso ${c.code}.`);
    db.audit(req.user.id, 'revisar_orientacion', 'specialty_guidance', g.id, req.ip);
    res.json(await caseGuidance(id));
  }));
  // El Estratega es un insumo interno: solo abogadas y administración.
  app.get('/api/admin/cases/:id/estrategia', staff, permisos.exigirAgente('estratega'), (req, res) => res.json(estratega.analyze(int(req.params.id))));
  // Segunda opinión (agente 27): discrepancias para la abogada. Solo equipo jurídico.
  // Analista probatorio (agente 7): pruebas sugeridas, hechos y documentos relacionados. Interno.
  app.get('/api/admin/cases/:id/pruebas', staff, permisos.exigirAgente('probatorio'), (req, res) => res.json(probatorio.analyze(int(req.params.id))));
  app.get('/api/admin/cases/:id/segunda-opinion', staff, permisos.exigirAgente('segunda_opinion'), (req, res) => res.json(segundaOpinion.review(int(req.params.id))));
  app.post('/api/admin/documents/:id/lectura', ops, a(async (req, res) => {
    const r = await lector.extract(int(req.params.id));
    db.audit(req.user.id, 'leer_documento', 'case_documents', int(req.params.id), req.ip);
    res.json(r);
  }));
  app.get('/api/admin/especialidades', internal, (_req, res) => res.json(especialidades.list()));

  const SETTINGS = {
    nivel1_entrega_sin_abogada: (v) => (['solo_bajo', 'todos', 'ninguno'].includes(v) ? v : null),
    smmlv: (v) => (v === '' || v === null ? '' : Number.isInteger(Number(v)) && Number(v) > 0 ? String(Number(v)) : null),
    auxilio_transporte: (v) => (v === '' || v === null ? '' : Number.isInteger(Number(v)) && Number(v) > 0 ? String(Number(v)) : null),
    segundo_factor_obligatorio: (v) => (['no', 'abogadas_admin', 'equipo'].includes(v) ? v : null),
    seguimiento_dias_sin_movimiento: (v) => (v === '' || v === null ? '' : Number.isInteger(Number(v)) && Number(v) >= 3 && Number(v) <= 120 ? String(Number(v)) : null),
  };
  app.get('/api/admin/settings', staff, (_req, res) => res.json(Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, setting(k) ?? '']))));
  app.put('/api/admin/settings', admin, (req, res) => {
    for (const [k, v] of Object.entries(req.body)) {
      if (!SETTINGS[k]) throw fail(400, `Ajuste no permitido: ${k}.`);
      const val = SETTINGS[k](v); if (val === null) throw fail(400, `Valor no válido para ${k}.`);
      if (k === 'segundo_factor_obligatorio' && val !== 'no' && !req.user.totp_enabled) throw fail(400, 'Active primero su propio segundo factor en "Mi seguridad"; así no queda por fuera del panel.');
      const old = setting(k);
      db.get().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, val);
      db.audit(req.user.id, 'cambiar_ajuste', 'settings', k, req.ip, `${old ?? ''}->${val}`);
    }
    res.json(Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, setting(k) ?? ''])));
  });

  app.get('/api/admin/catalog', internal, (_req, res) => res.json(db.get().prepare("SELECT * FROM services WHERE kind = 'documento' ORDER BY id").all()));
  const catalogFields = (b) => [str(b.name, 200), str(b.description, 2000), str(b.scope, 2000), str(b.requirements, 1000), str(b.estimated_time, 100), levelsOf(b.levels),
    priceOrNull(b.price_level1), priceOrNull(b.price_level2), priceOrNull(b.price_level3), str(b.exclusions, 2000), str(b.payment_terms, 2000), str(b.correction_terms, 2000), str(b.refund_policy, 4000), breakdownOf(b.work_breakdown)];
  // Desglose del trabajo: lo único que podría descontarse en una devolución, si el cliente lo aceptó.
  function breakdownOf(v) {
    let list = v; if (typeof v === 'string') { try { list = JSON.parse(v || '[]'); } catch { throw fail(400, 'Desglose no válido.'); } }
    if (!Array.isArray(list)) list = [];
    const out = list.map((x) => ({ actividad: str(x.actividad, 120), porcentaje: Number(x.porcentaje) })).filter((x) => x.actividad);
    if (out.some((x) => !(x.porcentaje > 0 && x.porcentaje <= 100)) || out.reduce((a, x) => a + x.porcentaje, 0) > 100) throw fail(400, 'Los porcentajes del desglose deben sumar como máximo 100.');
    return JSON.stringify(out);
  }
  app.put('/api/admin/catalog/:id', admin, (req, res) => {
    const id = int(req.params.id);
    const before = db.get().prepare("SELECT * FROM services WHERE id = ? AND kind = 'documento'").get(id); if (!before) throw fail(404, 'No encontrado.');
    const f = catalogFields(req.body);
    if (!f[0] || !f[1]) throw fail(400, 'Nombre y descripción son obligatorios.');
    db.get().prepare(`UPDATE services SET name = ?, description = ?, scope = ?, requirements = ?, estimated_time = ?, levels = ?, price_level1 = ?, price_level2 = ?, price_level3 = ?,
      exclusions = ?, payment_terms = ?, correction_terms = ?, refund_policy = ?, work_breakdown = ?, active = ? WHERE id = ?`).run(...f, req.body.active === false ? 0 : 1, id);
    db.audit(req.user.id, 'editar_tarifas', 'services', id, req.ip, `N1 ${before.price_level1}->${f[6]}; N2 ${before.price_level2}->${f[7]}; N3 ${before.price_level3}->${f[8]}`);
    res.json({ ok: true });
  });
  app.post('/api/admin/catalog', admin, (req, res) => {
    const f = catalogFields(req.body); const slug = str(req.body.slug, 60).toLowerCase();
    if (!/^[a-z0-9-]{3,60}$/.test(slug) || !f[0] || !f[1]) throw fail(400, 'Identificador, nombre y descripción son obligatorios.');
    const dt = ['peticion', 'tutela', 'recurso', 'reclamacion', 'concepto', 'otro'].includes(req.body.document_type) ? req.body.document_type : 'otro';
    const r = db.get().prepare(`INSERT INTO services (slug, area, name, description, scope, requirements, documents, estimated_time, levels, price_level1, price_level2, price_level3,
      exclusions, payment_terms, correction_terms, refund_policy, work_breakdown, price_cop, kind, document_type) VALUES (?, 'documentos', ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'documento', ?)`)
      .run(slug, f[0], f[1], f[2], f[3], f[4], f[5], f[6], f[7], f[8], f[9] || '', f[10] || '', f[11] || '', f[12] || '', f[13], dt);
    db.audit(req.user.id, 'crear_servicio', 'services', r.lastInsertRowid, req.ip);
    res.status(201).json({ id: Number(r.lastInsertRowid) });
  });
  app.get('/api/admin/contracts', permisos.permitir(['admin', 'sales', 'lawyer'], 'assistant.pagos'), (_req, res) => res.json(db.get().prepare(`SELECT c.id, c.number, c.case_id, c.level, c.price_cop, c.status, c.risk_level, c.accepted_at, c.draft_id, s.name AS service_name, u.full_name AS client
    FROM contracts c JOIN services s ON s.id = c.service_id JOIN users u ON u.id = c.client_id ORDER BY c.id DESC LIMIT 500`).all()));
  app.post('/api/admin/contracts/:id/quote', sec.requireAuth('admin', 'sales'), (req, res) => {
    const r = comercial.quoteLevel3(int(req.params.id), req.body.price_cop, req.user);
    db.audit(req.user.id, 'cotizar_nivel3', 'contracts', r.id, req.ip, String(r.price_cop)); res.json(r);
  });
  app.get('/api/admin/plans', internal, (_req, res) => res.json(db.get().prepare('SELECT * FROM plans ORDER BY id').all()));
  app.put('/api/admin/plans/:id', admin, (req, res) => {
    const price = int(req.body.price_cop); if (!(price > 0)) throw fail(400, 'Tarifa no válida.');
    db.get().prepare('UPDATE plans SET name = ?, description = ?, price_cop = ?, period = ?, active = ? WHERE id = ?')
      .run(str(req.body.name, 200), str(req.body.description, 2000), price, str(req.body.period, 30) || 'mensual', req.body.active === false ? 0 : 1, int(req.params.id));
    db.audit(req.user.id, 'editar_plan', 'plans', req.params.id, req.ip); res.json({ ok: true });
  });
  app.post('/api/admin/plans', admin, (req, res) => {
    const price = int(req.body.price_cop); if (!(price > 0) || !str(req.body.name)) throw fail(400, 'Datos incompletos.');
    db.get().prepare('INSERT INTO plans (name, kind, description, price_cop, period) VALUES (?,?,?,?,?)').run(str(req.body.name, 200), str(req.body.kind, 40) || 'paquete', str(req.body.description, 2000), price, str(req.body.period, 30) || 'unico');
    res.status(201).json({ ok: true });
  });
  app.post('/api/admin/lawyers', admin, (req, res) => {
    const b = req.body; const email = str(b.email, 160).toLowerCase();
    const pErr = sec.validatePassword(b.password); if (pErr) throw fail(400, pErr);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !str(b.full_name)) throw fail(400, 'Datos incompletos.');
    const id = db.tx((d) => {
      const uid = Number(d.prepare("INSERT INTO users (email, password_hash, full_name, role, data_consent_version, data_consent_at) VALUES (?,?,?, 'lawyer', 'v1', datetime('now'))").run(email, sec.hashPassword(b.password), str(b.full_name, 120)).lastInsertRowid);
      d.prepare('INSERT INTO lawyer_profiles (user_id, tarjeta_profesional, areas) VALUES (?,?,?)').run(uid, str(b.tarjeta_profesional, 40), str(b.areas, 400));
      for (let w = 1; w <= 5; w++) d.prepare('INSERT INTO availability (lawyer_id, weekday, start_time, end_time) VALUES (?,?,?,?)').run(uid, w, '08:00', '17:00');
      return uid;
    });
    db.audit(req.user.id, 'crear_abogado', 'users', id, req.ip); res.status(201).json({ id });
  });
  // Cuentas internas de asistente y área comercial (las abogadas se crean con /api/admin/lawyers).
  app.post('/api/admin/users', admin, (req, res) => {
    const b = req.body; const email = str(b.email, 160).toLowerCase(); const role = str(b.role, 20);
    if (!['assistant', 'sales', 'admin', 'contador'].includes(role)) throw fail(400, 'Rol no válido.');
    const pErr = sec.validatePassword(b.password); if (pErr) throw fail(400, pErr);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !str(b.full_name)) throw fail(400, 'Datos incompletos.');
    let id;
    try { id = Number(db.get().prepare("INSERT INTO users (email, password_hash, full_name, role, data_consent_version, data_consent_at) VALUES (?,?,?,?, 'v1', datetime('now'))").run(email, sec.hashPassword(b.password), str(b.full_name, 120), role).lastInsertRowid); }
    catch (e) { if (String(e.message).includes('UNIQUE')) throw fail(409, 'El correo ya está registrado.'); throw e; }
    db.audit(req.user.id, 'crear_usuario', 'users', id, req.ip, role); res.status(201).json({ id });
  });
  app.get('/api/admin/users', admin, (_req, res) => res.json(db.get().prepare("SELECT u.id, u.email, u.full_name, u.role, u.active, u.created_at, u.last_login_at, u.totp_enabled, u.locked_until, (SELECT COUNT(*) FROM cases c WHERE c.lawyer_id = u.id AND c.status NOT IN ('cerrado','archivado')) AS casos_activos FROM users u WHERE u.role != 'client' ORDER BY u.role, u.id").all()));
  app.post('/api/admin/users/:id/active', admin, (req, res) => {
    const id = int(req.params.id); if (id === req.user.id) throw fail(400, 'No puede desactivar su propia cuenta.');
    db.get().prepare("UPDATE users SET active = ? WHERE id = ? AND role != 'client'").run(req.body.active === false ? 0 : 1, id);
    if (req.body.active === false) db.get().prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.audit(req.user.id, req.body.active === false ? 'desactivar_usuario' : 'activar_usuario', 'users', id, req.ip); res.json({ ok: true });
  });
  app.get('/api/admin/data-requests', admin, (_req, res) => res.json(db.get().prepare('SELECT r.*, u.full_name, u.email FROM data_requests r JOIN users u ON u.id = r.user_id ORDER BY r.id DESC').all()));
  app.post('/api/admin/data-requests/:id', admin, (req, res) => {
    const status = ['en_tramite', 'resuelta', 'rechazada'].includes(req.body.status) ? req.body.status : null;
    const response = str(req.body.response, 2000);
    if (!status || (status !== 'en_tramite' && response.length < 10)) throw fail(400, 'Indique el estado y la respuesta al titular.');
    const r = db.get().prepare('SELECT * FROM data_requests WHERE id = ?').get(int(req.params.id));
    if (!r) throw fail(404, 'Solicitud no encontrada.');
    db.get().prepare(`UPDATE data_requests SET status = ?, response = ?, resolved_by = ?, resolved_at = ${status === 'en_tramite' ? 'NULL' : "datetime('now')"} WHERE id = ?`).run(status, response || null, req.user.id, r.id);
    db.audit(req.user.id, 'atender_solicitud_datos', 'data_requests', r.id, req.ip, status);
    db.notify(r.user_id, 'Respuesta a su solicitud sobre datos', response || 'Su solicitud está en trámite.');
    res.json({ ok: true });
  });
  // ---- Fase 6: permisos configurables, gestión de usuarios y de agentes, asignación ----
  // Permisos ampliados que tiene el usuario actual (para mostrar u ocultar secciones del panel).
  app.get('/api/admin/mis-permisos', internal, (req, res) => res.json(Object.keys(permisos.CATALOGO).filter((k) => permisos.tiene(req.user, k))));
  app.get('/api/admin/permisos', admin, (_req, res) => res.json({ permisos: permisos.permisos(), catalogo: permisos.CATALOGO, fijas: permisos.FIJAS }));
  app.put('/api/admin/permisos', admin, (req, res) => {
    const antes = permisos.permisos();
    const out = permisos.guardarPermisos(req.body || {});
    const cambios = Object.keys(out).filter((k) => out[k] !== antes[k]);
    for (const k of cambios) db.audit(req.user.id, 'cambiar_permiso', 'permisos', k, req.ip, `${antes[k]}->${out[k]}`);
    res.json({ permisos: out });
  });
  app.get('/api/admin/agentes', admin, (_req, res) => {
    const d = db.get();
    const uso = Object.fromEntries(d.prepare("SELECT agent, COUNT(*) AS n, MAX(created_at) AS ultimo FROM dij_log GROUP BY agent").all().map((r) => [r.agent, r]));
    const runs = Object.fromEntries(d.prepare("SELECT agent, COUNT(*) AS n, SUM(ok = 0) AS fallas, SUM(generator = 'ia') AS ia FROM agent_runs GROUP BY agent").all().map((r) => [r.agent, r]));
    const off = permisos.agentesDesactivados();
    const keys = [...new Set([...Object.keys(director.AGENT_LABELS), 'director', ...Object.keys(permisos.AGENTES_OPCIONALES)])];
    res.json(keys.map((k) => ({ clave: k, nombre: k === 'director' ? 'Director de Inteligencia Jurídica' : (director.AGENT_LABELS[k] || permisos.AGENTES_OPCIONALES[k]),
      opcional: Boolean(permisos.AGENTES_OPCIONALES[k]), descripcion_opcion: permisos.AGENTES_OPCIONALES[k] || null, activo: !off.includes(k),
      intervenciones: uso[k] ? uso[k].n : 0, ultima: uso[k] ? uso[k].ultimo : null, ejecuciones_ia: runs[k] ? runs[k].ia : 0, fallas: runs[k] ? runs[k].fallas : 0 })));
  });
  app.put('/api/admin/agentes/:agente', admin, (req, res) => {
    if (typeof req.body.activo !== 'boolean') throw fail(400, 'Indique si el agente queda activo.');
    const off = permisos.configurarAgente(str(req.params.agente, 40), req.body.activo);
    db.audit(req.user.id, req.body.activo ? 'activar_agente' : 'desactivar_agente', 'agentes', req.params.agente, req.ip);
    res.json({ desactivados: off });
  });
  app.post('/api/admin/cases/:id/assign', admin, (req, res) => {
    const c = db.get().prepare('SELECT * FROM cases WHERE id = ?').get(int(req.params.id));
    if (!c) throw fail(404, 'Expediente no encontrado.');
    const l = db.get().prepare("SELECT id, full_name FROM users WHERE id = ? AND role = 'lawyer' AND active = 1").get(int(req.body.lawyer_id));
    if (!l) throw fail(400, 'Seleccione una abogada activa.');
    db.get().prepare('UPDATE cases SET lawyer_id = ? WHERE id = ?').run(l.id, c.id);
    exp.addEvent(c.id, `Expediente asignado a ${l.full_name}.`, 'actuacion', 1);
    db.notify(l.id, 'Expediente asignado', `Se le asignó el expediente ${c.code}.`);
    db.audit(req.user.id, 'asignar_expediente', 'cases', c.id, req.ip, `${c.lawyer_id ?? 'sin'}->${l.id}`);
    res.json({ ok: true });
  });
  app.put('/api/admin/users/:id', admin, (req, res) => {
    const id = int(req.params.id);
    const u = db.get().prepare("SELECT * FROM users WHERE id = ? AND role != 'client'").get(id);
    if (!u) throw fail(404, 'Usuario no encontrado.');
    const full_name = str(req.body.full_name, 120) || u.full_name;
    let role = u.role;
    if (req.body.role && req.body.role !== u.role) {
      // La abogada tiene perfil profesional y agenda propios: no se convierte en otro rol ni viceversa.
      if (u.role === 'lawyer' || !['assistant', 'sales', 'admin', 'contador'].includes(req.body.role)) throw fail(400, 'Ese cambio de rol no está permitido. Cree una cuenta nueva para la abogada.');
      if (id === req.user.id) throw fail(400, 'No puede cambiar su propio rol.');
      if (u.role === 'admin' && db.get().prepare("SELECT COUNT(*) n FROM users WHERE role = 'admin' AND active = 1").get().n <= 1) throw fail(400, 'Debe quedar al menos una cuenta de administración activa.');
      role = req.body.role;
    }
    db.get().prepare("UPDATE users SET full_name = ?, role = ?, updated_at = datetime('now') WHERE id = ?").run(full_name, role, id);
    if (role !== u.role) db.get().prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.audit(req.user.id, 'editar_usuario', 'users', id, req.ip, role !== u.role ? `${u.role}->${role}` : 'datos');
    res.json({ ok: true });
  });
  // Restablecer acceso: la administración nunca ve ni fija la contraseña; se envía un enlace al usuario.
  app.post('/api/admin/users/:id/reset', admin, (req, res) => {
    const u = db.get().prepare('SELECT id, email, full_name FROM users WHERE id = ? AND active = 1').get(int(req.params.id));
    if (!u) throw fail(404, 'Usuario no encontrado o inactivo.');
    const token = require('node:crypto').randomBytes(32).toString('base64url');
    db.get().prepare("UPDATE password_resets SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").run(u.id);
    db.get().prepare("INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES (?,?, datetime('now', '+24 hours'))").run(u.id, sec.sha256(token));
    messaging.email(u.email, 'Restablezca su contraseña — Mi Consultor Jurídico', `Hola ${u.full_name}. La administración solicitó restablecer su acceso. Cree una nueva contraseña en las próximas 24 horas: ${process.env.PUBLIC_URL || ''}/login.html?reset=${token}`, { kind: 'password_reset' });
    db.audit(req.user.id, 'restablecer_acceso', 'users', u.id, req.ip);
    res.json({ ok: true, mensaje: 'Se envió un enlace al correo del usuario (en modo de prueba queda en la bandeja de salida).' });
  });
  // Seguimiento de casos (32), calidad (34) y propuestas comerciales (33).
  app.get('/api/admin/seguimiento', ops, (req, res) => {
    const p = seguimiento.pendientes();
    const ok = (row) => permisos.puedeVerCaso(req.user, { lawyer_id: row.lawyer_id });
    res.json({ ...p, sin_movimiento: p.sin_movimiento.filter(ok), vencimientos: p.vencimientos.filter(ok), revision_atrasada: p.revision_atrasada.filter(ok) });
  });
  app.get('/api/admin/calidad', staff, (_req, res) => res.json(seguimiento.calidad()));
  app.post('/api/admin/mejoras', admin, (req, res) => {
    const description = str(req.body.description, 2000);
    if (description.length < 10) throw fail(400, 'Describa la acción de mejora.');
    const id = Number(db.get().prepare("INSERT INTO improvement_actions (source, description, responsible_id) VALUES (?,?,?)").run(req.body.source === 'queja' ? 'queja' : 'interna', description, int(req.body.responsible_id)).lastInsertRowid);
    db.audit(req.user.id, 'crear_mejora', 'improvement_actions', id, req.ip);
    res.status(201).json({ id });
  });
  app.put('/api/admin/mejoras/:id', admin, (req, res) => {
    const m = db.get().prepare('SELECT * FROM improvement_actions WHERE id = ?').get(int(req.params.id));
    if (!m) throw fail(404, 'Acción no encontrada.');
    const status = ['abierta', 'en_curso', 'cerrada'].includes(req.body.status) ? req.body.status : m.status;
    const result = str(req.body.result, 2000) || m.result;
    if (status === 'cerrada' && !result) throw fail(400, 'Registre el resultado antes de cerrar la acción.');
    const resp = req.body.responsible_id !== undefined ? (db.get().prepare("SELECT id FROM users WHERE id = ? AND role != 'client'").get(int(req.body.responsible_id)) || {}).id ?? null : m.responsible_id;
    db.get().prepare(`UPDATE improvement_actions SET status = ?, result = ?, responsible_id = ?, closed_at = ${status === 'cerrada' ? "datetime('now')" : 'NULL'} WHERE id = ?`).run(status, result, resp, m.id);
    if (resp && resp !== m.responsible_id) db.notify(resp, 'Acción de mejora asignada', m.description.slice(0, 200));
    db.audit(req.user.id, 'actualizar_mejora', 'improvement_actions', m.id, req.ip, status);
    res.json({ ok: true });
  });
  app.get('/api/admin/propuestas', sales, (_req, res) => res.json(db.get().prepare('SELECT p.id FROM proposals p ORDER BY p.id DESC LIMIT 300').all().map((r) => propuestas.get(r.id))));
  app.post('/api/admin/propuestas', sales, (req, res) => res.status(201).json(propuestas.create({ clientId: int(req.body.client_id), title: str(req.body.title, 200), items: req.body.items, validityDays: req.body.validity_days, notes: str(req.body.notes, 2000), userId: req.user.id })));
  app.post('/api/admin/propuestas/:id/send', sales, (req, res) => res.json(propuestas.send(int(req.params.id), req.user.id)));
  app.post('/api/admin/users/:id/segundo-factor/restablecer', admin, (req, res) => {
    const id = int(req.params.id);
    if (id === req.user.id) throw fail(400, 'No puede restablecer su propio segundo factor desde aquí.');
    const r = db.get().prepare('UPDATE users SET totp_enabled = 0, totp_secret_enc = NULL, totp_recovery_json = NULL WHERE id = ?').run(id);
    if (!r.changes) throw fail(404, 'Usuario no encontrado.');
    db.get().prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.audit(req.user.id, 'restablecer_segundo_factor', 'users', id, req.ip);
    db.notify(id, 'Segundo factor restablecido', 'La administración restableció su segundo factor. Configúrelo de nuevo al ingresar.');
    res.json({ ok: true });
  });
  app.post('/api/admin/users/:id/desbloquear', admin, (req, res) => {
    db.get().prepare('UPDATE users SET locked_until = NULL, failed_logins = 0 WHERE id = ?').run(int(req.params.id));
    db.audit(req.user.id, 'desbloquear_cuenta', 'users', int(req.params.id), req.ip);
    res.json({ ok: true });
  });
  // ---- Incidentes de seguridad ----
  app.get('/api/admin/incidentes', admin, (_req, res) => res.json(db.get().prepare("SELECT i.*, u.full_name AS reportado_por FROM security_incidents i LEFT JOIN users u ON u.id = i.reported_by ORDER BY (i.status = 'cerrado'), (i.severity = 'alta') DESC, i.id DESC LIMIT 300").all()));
  // Cualquier persona del equipo puede reportar un incidente (por ejemplo, un celular perdido).
  app.post('/api/admin/incidentes', internal, (req, res) => {
    const title = str(req.body.title, 200), description = str(req.body.description, 4000);
    if (title.length < 5 || description.length < 10) throw fail(400, 'Describa el incidente.');
    const id = incidentes.record({ kind: 'reporte_equipo', severity: req.body.severity, title, description, userId: req.user.id, personalData: req.body.affects_personal_data === true });
    res.status(201).json({ id });
  });
  app.put('/api/admin/incidentes/:id', admin, (req, res) => res.json(incidentes.update(int(req.params.id), req.body || {}, req.user.id)));
  app.get('/api/admin/incidentes/:id/informe-sic', admin, (req, res) => { res.set('Content-Type', 'text/plain; charset=utf-8'); res.set('Content-Disposition', `attachment; filename="borrador-informe-incidente-${int(req.params.id)}.txt"`); res.send(incidentes.sicDraft(int(req.params.id))); });
  app.get('/api/admin/audit', admin, (_req, res) => res.json(db.get().prepare('SELECT a.*, u.email FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 300').all()));
  app.get('/api/admin/outbox', admin, (_req, res) => res.json(db.get().prepare('SELECT * FROM outbox ORDER BY id DESC LIMIT 200').all()));
  // ---- Fase 8: Dirección de Inteligencia Contable, Financiera y de Talento Profesional ----
  require('./finanzas/rutas')(app, { upload });
  app.post('/api/admin/jobs/run', admin, (_req, res) => res.json({ recordatorios_citas: citas.sendReminders(), recordatorios_pagos: fact.sendPendingReminders(), vencimientos: exp.upcomingDeadlines(5).length, seguimiento: seguimiento.run(), depuracion: retencion.purge(), finanzas: require('./finanzas/contabilidad').sincronizar() }));
  app.post('/api/admin/backup', admin, (req, res) => { const b = backup.run(); db.audit(req.user.id, 'copia_manual', 'database', null, req.ip, b.manifest.archivo); res.json({ ok: true, archivo: b.manifest.archivo, conteos: b.manifest.conteos }); });
  // ---- Integraciones reales: estado y autorización expresa ----
  const conectores = require('./integrations/conectores');
  app.get('/api/admin/integraciones', admin, (_req, res) => res.json({ conectores: conectores.estado(), bandeja: db.get().prepare("SELECT status, COUNT(*) n FROM outbox GROUP BY status").all() }));
  app.put('/api/admin/integraciones/:id', admin, (req, res) => {
    const on = req.body.autorizar === true;
    if (on && str(req.body.confirmacion, 20) !== 'AUTORIZO') throw fail(400, 'Para autorizar escriba AUTORIZO. Desde ese momento la plataforma enviará datos reales a este servicio.');
    res.json(conectores.autorizar(str(req.params.id, 30), on, req.user, req.ip));
  });
  app.post('/api/admin/integraciones/despachar', admin, a(async (_req, res) => res.json(await require('./integrations').dispatcher.run())));
  app.get('/api/admin/backups', admin, (_req, res) => res.json(backup.list()));
  app.post('/api/admin/backups/verificar', admin, (req, res) => res.json(backup.verify(req.body && req.body.archivo ? str(req.body.archivo, 120) : undefined)));
  // ---- Supresión de datos (con confirmación expresa de la administración) ----
  app.get('/api/admin/data-requests/:id/supresion', admin, (req, res) => {
    const r = db.get().prepare('SELECT * FROM data_requests WHERE id = ?').get(int(req.params.id));
    if (!r) throw fail(404, 'Solicitud no encontrada.');
    if (r.kind !== 'supresion') throw fail(400, 'Esta acción solo aplica a solicitudes de supresión.');
    res.json(retencion.plan(r.user_id));
  });
  app.post('/api/admin/data-requests/:id/supresion', admin, (req, res) => {
    if (str(req.body.confirmar, 20) !== 'SUPRIMIR') throw fail(400, 'Para confirmar escriba SUPRIMIR. Esta acción no se puede deshacer.');
    const r = retencion.suprimir(int(req.params.id), req.user.id, req.ip);
    const u = db.get().prepare('SELECT user_id FROM data_requests WHERE id = ?').get(int(req.params.id));
    res.json({ ...r, titular: { id: u.user_id } });
  });

  // ======================= ESTÁTICOS Y ERRORES =======================
  app.use(express.static(path.join(__dirname, '..', 'public'), { extensions: ['html'] }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
    if (status >= 500) require('./log').error('error_interno', { ruta: req.path, error: String(err && err.message).slice(0, 300) });
    const body = { error: status >= 500 ? 'Error interno. Intente nuevamente.' : (err.code === 'LIMIT_FILE_SIZE' ? 'El archivo supera 10 MB.' : err.message) };
    // Datos adicionales controlados (código de acción y vista previa de un cambio accionario).
    if (status < 500 && err.codigo) body.codigo = err.codigo;
    if (status < 500 && err.vista_previa) body.vista_previa = err.vista_previa;
    res.status(status).json(body);
  });
  return app;
}

module.exports = { createApp };
