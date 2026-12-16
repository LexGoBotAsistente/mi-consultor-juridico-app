'use strict';
// Adaptadores de integraciones externas (Fase 7: adaptadores reales listos, apagados por defecto).
// Cada adaptador revisa conectores.activo(id): credenciales presentes Y autorización expresa de la
// administración. Si no está activo, funciona en modo SIMULADO y deja constancia en la tabla
// `outbox` con estado "simulado"; nunca se presenta un envío simulado como real.
// Con el conector activo, los mensajes quedan "pendiente" en la bandeja y el despachador
// (dispatcher.run, cada 30 segundos) los envía y registra "enviado" o el error.
const crypto = require('node:crypto');
const db = require('../db');
const conectores = require('./conectores');

const sec = () => require('../security');
const seal = (obj) => sec().encryptBuffer(Buffer.from(JSON.stringify(obj))).toString('base64');
const unseal = (b64) => JSON.parse(sec().decryptBuffer(Buffer.from(b64, 'base64')).toString());

// ---------------- Google Calendar + Google Meet ----------------
async function googleToken() {
  const sa = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const claims = { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/calendar.events', aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600 };
  if (process.env.GOOGLE_IMPERSONATE_USER) claims.sub = process.env.GOOGLE_IMPERSONATE_USER;
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64(claims)}`;
  const jwt = `${unsigned}.${crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key).toString('base64url')}`;
  const r = await fetch(process.env.GOOGLE_TOKEN_URL || claims.aud, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }) });
  if (!r.ok) throw new Error(`Google token ${r.status}`);
  return (await r.json()).access_token;
}
const calendarApi = () => process.env.GOOGLE_CALENDAR_API || 'https://www.googleapis.com/calendar/v3';

const calendar = {
  configured: () => conectores.activo('calendario'),
  async createEvent({ summary, description, startIso, endIso, attendees }) {
    if (this.configured()) {
      try {
        const token = await googleToken();
        const r = await fetch(`${calendarApi()}/calendars/${encodeURIComponent(process.env.GOOGLE_CALENDAR_ID)}/events?conferenceDataVersion=1&sendUpdates=all`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ summary, description, start: { dateTime: startIso, timeZone: 'America/Bogota' }, end: { dateTime: endIso, timeZone: 'America/Bogota' },
            attendees: (attendees || []).filter(Boolean).map((email) => ({ email })),
            conferenceData: { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: 'hangoutsMeet' } } } }),
        });
        if (!r.ok) throw new Error(`Calendar ${r.status}`);
        const ev = await r.json();
        const meet = ev.hangoutLink || null;
        const id = db.outbox('google_calendar', (attendees || []).join(','), { action: 'create', id: ev.id, summary, startIso, endIso, meet }, 'enviado');
        db.get().prepare("UPDATE outbox SET sent_at = datetime('now'), attempts = 1 WHERE id = ?").run(id);
        return { eventId: ev.id, meetLink: meet, simulated: false };
      } catch (e) {
        db.outbox('google_calendar', (attendees || []).join(','), { action: 'create', summary, startIso, endIso, error: String(e.message).slice(0, 200) }, 'error');
        return { eventId: null, meetLink: null, simulated: false, error: 'No se pudo crear el evento en Google Calendar; la cita quedó registrada en la plataforma.' };
      }
    }
    const id = 'sim-' + crypto.randomBytes(6).toString('hex');
    const meet = `https://meet.google.com/sim-${crypto.randomBytes(3).toString('hex')}`; // enlace simulado
    db.outbox('google_calendar', (attendees || []).join(','), { action: 'create', id, summary, description, startIso, endIso, meet });
    return { eventId: id, meetLink: meet, simulated: true };
  },
  async cancelEvent(eventId) {
    if (this.configured() && eventId && !String(eventId).startsWith('sim-')) {
      try {
        const token = await googleToken();
        const r = await fetch(`${calendarApi()}/calendars/${encodeURIComponent(process.env.GOOGLE_CALENDAR_ID)}/events/${encodeURIComponent(eventId)}?sendUpdates=all`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
        db.outbox('google_calendar', null, { action: 'cancel', eventId }, r.ok ? 'enviado' : 'error');
      } catch (e) { db.outbox('google_calendar', null, { action: 'cancel', eventId, error: String(e.message).slice(0, 200) }, 'error'); }
      return;
    }
    db.outbox('google_calendar', null, { action: 'cancel', eventId });
  },
};

// ---------------- Correo y WhatsApp Business ----------------
const messaging = {
  email(to, subject, text, extra = {}) {
    // Los enlaces de recuperación y de cambio de correo NO quedan visibles en la bandeja: quien la
    // consulte (administración) no debe poder usarlos. El texto completo va cifrado y solo lo usa
    // el despachador; se borra al enviarse.
    const sensitive = ['password_reset', 'email_change'].includes(extra.kind);
    const stored = sensitive ? text.replace(/(reset|correo)=[A-Za-z0-9_-]+/g, '$1=[enlace protegido]') : text;
    const real = conectores.activo('correo');
    db.outbox('email', to, { subject, text: stored, ...extra }, real ? 'pendiente' : 'simulado', real && sensitive ? seal({ text }) : null);
  },
  whatsapp(to, template, params) {
    // Mensajes iniciados por la empresa: solo con plantillas aprobadas por Meta.
    if (!to) return;
    db.outbox('whatsapp', to, { template, params }, conectores.activo('whatsapp') ? 'pendiente' : 'simulado');
  },
};

// ---------------- Pasarela de pagos ----------------
// Flujo: 1) checkout con la referencia de la orden; 2) el proveedor notifica por webhook
// firmado; 3) solo un webhook con firma válida y monto exacto cambia la orden a "pagada".
// Nunca se reciben ni almacenan datos de tarjeta.
const payments = {
  provider: () => (conectores.activo('pagos') ? 'wompi' : 'simulado'),
  secret: () => process.env.PAYMENT_WEBHOOK_SECRET || 'dev-webhook-secret-cambiar',
  checkoutUrl(order) {
    if (this.provider() === 'wompi') {
      const cents = String(order.amount_cop * 100);
      const integrity = crypto.createHash('sha256').update(`${order.reference}${cents}COP${process.env.WOMPI_INTEGRITY_SECRET}`).digest('hex');
      const q = new URLSearchParams({ 'public-key': process.env.WOMPI_PUBLIC_KEY, currency: 'COP', 'amount-in-cents': cents, reference: order.reference, 'signature:integrity': integrity });
      if (process.env.PUBLIC_URL) q.set('redirect-url', `${process.env.PUBLIC_URL}/portal.html#pagos`);
      return `${process.env.WOMPI_CHECKOUT_URL || 'https://checkout.wompi.co/p/'}?${q}`;
    }
    return `/pago-simulado.html?ref=${encodeURIComponent(order.reference)}`;
  },
  // Firma HMAC-SHA256 del cuerpo para el modo simulado (pago-simulado.html).
  sign(rawBody) {
    return crypto.createHmac('sha256', this.secret()).update(rawBody).digest('hex');
  },
  verify(rawBody, signature) {
    if (!signature || typeof signature !== 'string') return false;
    const expected = Buffer.from(this.sign(rawBody), 'hex');
    const got = Buffer.from(signature, 'hex');
    return got.length === expected.length && crypto.timingSafeEqual(got, expected);
  },
  // Verificación de eventos de Wompi: SHA-256 de los valores de signature.properties (dentro de
  // data), más el timestamp, más el secreto de eventos. Se compara con signature.checksum o con
  // la cabecera X-Event-Checksum.
  verifyWompi(evt, headerChecksum) {
    const secret = process.env.WOMPI_EVENTS_SECRET;
    const sig = evt && evt.signature;
    if (!secret || !sig || !Array.isArray(sig.properties) || evt.timestamp === undefined) return false;
    const val = (p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), evt.data);
    const expected = crypto.createHash('sha256').update(sig.properties.map((p) => String(val(p) ?? '')).join('') + String(evt.timestamp) + secret).digest('hex');
    const got = String(headerChecksum || sig.checksum || '').toLowerCase();
    return got.length === expected.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(expected));
  },
};

// ---------------- Facturación electrónica ----------------
const einvoice = {
  configured: () => false, // sin proveedor tecnológico elegido
  issue(order, client) {
    const number = 'SIM-' + String(order.id).padStart(6, '0');
    db.outbox('factura_electronica', client.email, { order: order.reference, amount: order.amount_cop, number });
    return { number, status: 'simulada' };
  },
};

// ---------------- Despachador de la bandeja de salida ----------------
let mailer = null;
function transport() {
  if (!mailer) {
    mailer = require('nodemailer').createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT), secure: Number(process.env.SMTP_PORT) === 465, auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } });
  }
  return mailer;
}
const setTransportForTests = (t) => { mailer = t; };

async function sendWhatsApp(to, template, params) {
  const phone = String(to).replace(/\D/g, '');
  const body = { messaging_product: 'whatsapp', recipient_type: 'individual', to: phone.length === 10 ? '57' + phone : phone, type: 'template',
    template: { name: template, language: { code: process.env.WHATSAPP_TEMPLATE_LANG || 'es' }, components: [{ type: 'body', parameters: Object.values(params || {}).map((v) => ({ type: 'text', text: String(v ?? '').slice(0, 1000) })) }] } };
  const r = await fetch(`${process.env.WHATSAPP_API_BASE || 'https://graph.facebook.com'}/${process.env.WHATSAPP_API_VERSION}/${process.env.WHATSAPP_PHONE_NUMBER_ID}/messages`, {
    method: 'POST', headers: { Authorization: `Bearer ${process.env.WHATSAPP_TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`WhatsApp ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

const MAX_ATTEMPTS = 5;
const dispatcher = {
  async run() {
    const rows = db.get().prepare(`SELECT * FROM outbox WHERE status = 'pendiente' AND attempts < ? ORDER BY id LIMIT 50`).all(MAX_ATTEMPTS);
    const r = { enviados: 0, errores: 0 };
    for (const o of rows) {
      const p = JSON.parse(o.payload_json);
      try {
        if (o.channel === 'email') {
          if (!conectores.activo('correo')) continue;
          const text = o.secret_enc ? unseal(o.secret_enc).text : p.text;
          await transport().sendMail({ from: process.env.SMTP_FROM, to: o.recipient, subject: p.subject, text });
        } else if (o.channel === 'whatsapp') {
          if (!conectores.activo('whatsapp')) continue;
          await sendWhatsApp(o.recipient, p.template, p.params);
        } else continue;
        db.get().prepare("UPDATE outbox SET status = 'enviado', sent_at = datetime('now'), attempts = attempts + 1, last_error = NULL, secret_enc = NULL WHERE id = ?").run(o.id);
        r.enviados++;
      } catch (e) {
        const failed = o.attempts + 1 >= MAX_ATTEMPTS;
        db.get().prepare(`UPDATE outbox SET attempts = attempts + 1, last_error = ?, status = ?${failed ? ', secret_enc = NULL' : ''} WHERE id = ?`).run(String(e.message).slice(0, 300), failed ? 'error' : 'pendiente', o.id);
        r.errores++;
      }
    }
    return r;
  },
};

module.exports = { calendar, messaging, payments, einvoice, dispatcher, conectores, setTransportForTests };
