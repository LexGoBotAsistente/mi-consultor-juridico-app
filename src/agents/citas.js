'use strict';
// AGENTE 4 — Gestor de citas y reuniones virtuales.
const db = require('../db');
const { calendar, messaging } = require('../integrations');
const { isBusinessDay } = require('../calendar-co');

const SLOT_MIN = 60;
const TZ_OFFSET = '-05:00'; // Colombia

function toMin(hhmm) { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; }
const pad = (n) => String(n).padStart(2, '0');

/** Franjas libres de un abogado para una fecha (YYYY-MM-DD), en hora de Colombia. */
function freeSlots(lawyerId, dateIso) {
  const d = new Date(dateIso + 'T12:00:00' + TZ_OFFSET);
  if (!isBusinessDay(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())))) return [];
  const weekday = new Date(dateIso + 'T12:00:00Z').getUTCDay();
  const blocks = db.get().prepare('SELECT start_time, end_time FROM availability WHERE lawyer_id = ? AND weekday = ?').all(lawyerId, weekday);
  const taken = new Set(db.get().prepare("SELECT start_at FROM appointments WHERE lawyer_id = ? AND status = 'programada' AND substr(start_at,1,10) = ?")
    .all(lawyerId, dateIso).map((r) => r.start_at));
  const now = Date.now();
  const out = [];
  for (const b of blocks) {
    for (let m = toMin(b.start_time); m + SLOT_MIN <= toMin(b.end_time); m += SLOT_MIN) {
      const start = `${dateIso}T${pad(Math.floor(m / 60))}:${pad(m % 60)}:00${TZ_OFFSET}`;
      if (!taken.has(start) && new Date(start).getTime() > now + 2 * 3600e3) out.push(start);
    }
  }
  return out;
}

function lawyers(area) {
  const rows = db.get().prepare(`SELECT u.id, u.full_name, lp.areas FROM users u JOIN lawyer_profiles lp ON lp.user_id = u.id
    WHERE u.role = 'lawyer' AND u.active = 1`).all();
  return area ? rows.filter((r) => r.areas.split(',').includes(area)) : rows;
}

function endOf(startIso) {
  return new Date(new Date(startIso).getTime() + SLOT_MIN * 60e3).toISOString();
}

async function book({ clientId, lawyerId, startAt, reason, caseId, kind = 'consulta' }) {
  if (!freeSlots(lawyerId, startAt.slice(0, 10)).includes(startAt)) {
    const e = new Error('La franja seleccionada no está disponible.'); e.status = 409; throw e;
  }
  let id;
  try {
    id = db.tx((d) => Number(d.prepare(`INSERT INTO appointments (client_id, lawyer_id, case_id, start_at, end_at, reason, kind)
      VALUES (?,?,?,?,?,?,?)`).run(clientId, lawyerId, caseId ?? null, startAt, endOf(startAt), reason, kind).lastInsertRowid));
  } catch (err) {
    if (String(err.message).includes('UNIQUE')) { const e = new Error('Otra persona acaba de reservar esa franja. Elija otra.'); e.status = 409; throw e; }
    throw err;
  }
  const client = db.get().prepare('SELECT email, full_name, phone FROM users WHERE id = ?').get(clientId);
  const lawyer = db.get().prepare('SELECT email, full_name FROM users WHERE id = ?').get(lawyerId);
  const ev = await calendar.createEvent({
    summary: `Consulta Mi Consultor Jurídico — ${client.full_name}`,
    description: `Motivo: ${reason}`, startIso: startAt, endIso: endOf(startAt), attendees: [client.email, lawyer.email],
  });
  db.get().prepare('UPDATE appointments SET meet_link = ?, calendar_event_id = ? WHERE id = ?').run(ev.meetLink, ev.eventId, id);
  const when = new Date(startAt).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'full', timeStyle: 'short' });
  db.notify(clientId, 'Cita programada', `Su reunión virtual con ${lawyer.full_name} quedó programada para el ${when}. Enlace: ${ev.meetLink || 'se lo enviaremos por este medio'}`);
  db.notify(lawyerId, 'Nueva cita', `${client.full_name} — ${when}. Motivo: ${reason}`);
  messaging.email(client.email, 'Confirmación de cita', `Su cita quedó programada para el ${when}. Enlace: ${ev.meetLink || 'se lo enviaremos por este medio'}`);
  messaging.whatsapp(client.phone, 'confirmacion_cita', { fecha: when, enlace: ev.meetLink || 'pendiente' });
  return { id, meet_link: ev.meetLink, start_at: startAt };
}

async function cancel(apptId, byUser) {
  const a = db.get().prepare("SELECT * FROM appointments WHERE id = ? AND status = 'programada'").get(apptId);
  if (!a) { const e = new Error('Cita no encontrada.'); e.status = 404; throw e; }
  if (byUser.role === 'client' && a.client_id !== byUser.id) { const e = new Error('Cita no encontrada.'); e.status = 404; throw e; }
  db.get().prepare("UPDATE appointments SET status = 'cancelada' WHERE id = ?").run(apptId);
  if (a.calendar_event_id) await calendar.cancelEvent(a.calendar_event_id);
  db.notify(a.client_id, 'Cita cancelada', `La cita del ${a.start_at.slice(0, 16).replace('T', ' ')} fue cancelada.`);
  db.notify(a.lawyer_id, 'Cita cancelada', `La cita del ${a.start_at.slice(0, 16).replace('T', ' ')} fue cancelada.`);
  return a;
}

async function reschedule(apptId, newStart, byUser) {
  const a = await cancel(apptId, byUser);
  try {
    return await book({ clientId: a.client_id, lawyerId: a.lawyer_id, startAt: newStart, reason: a.reason, caseId: a.case_id, kind: a.kind });
  } catch (e) {
    // Restaurar la cita original si la nueva franja falla
    db.get().prepare("UPDATE appointments SET status = 'programada' WHERE id = ?").run(apptId);
    throw e;
  }
}

/** Recordatorios: citas en las próximas 24 h (para ejecutar periódicamente). */
function sendReminders() {
  const rows = db.get().prepare(`SELECT a.*, u.email, u.phone FROM appointments a JOIN users u ON u.id = a.client_id
    WHERE a.status = 'programada' AND a.reminded_at IS NULL`).all();
  let n = 0;
  const now = Date.now();
  for (const a of rows) {
    const t = new Date(a.start_at).getTime();
    if (t > now && t - now < 24 * 3600e3) {
      messaging.email(a.email, 'Recordatorio de cita', `Le recordamos su cita del ${a.start_at}. Enlace: ${a.meet_link}`);
      messaging.whatsapp(a.phone, 'recordatorio_cita', { fecha: a.start_at, enlace: a.meet_link });
      db.get().prepare("UPDATE appointments SET reminded_at = datetime('now') WHERE id = ?").run(a.id); // un solo recordatorio por cita
      n++;
    }
  }
  return n;
}

module.exports = { freeSlots, lawyers, book, cancel, reschedule, sendReminders };
