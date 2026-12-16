'use strict';
// Centro de Diálogo y Acuerdos Virtual.
// IMPORTANTE (Ley 2220 de 2022): la conciliación extrajudicial en derecho con efectos de
// cosa juzgada y mérito ejecutivo solo la pueden adelantar conciliadores habilitados en
// centros autorizados por el Ministerio de Justicia y del Derecho (u otros funcionarios
// habilitados por la ley). Mientras el bufete no cuente con esa autorización, este módulo
// gestiona: (a) diálogo facilitado entre las partes y (b) acuerdos privados / contratos
// de transacción (Código Civil, art. 2469 y ss.), y (c) remisión a un centro autorizado.
const db = require('../db');
const { calendar, messaging } = require('../integrations');
const { guard, resolveIds } = require('./citations');

const DISCLAIMER = 'Este documento es un acuerdo privado entre las partes. No corresponde a un acta de conciliación extrajudicial en derecho expedida por un centro de conciliación autorizado, por lo que no tiene por sí mismo los efectos de cosa juzgada que la ley otorga a dichas actas.';

function create({ clientId, caseId, counterpart_name, counterpart_email, counterpart_phone, subject, facts, proposal, modality }) {
  if (!counterpart_name || !subject || !facts) { const e = new Error('Contraparte, asunto y hechos son obligatorios.'); e.status = 400; throw e; }
  const mod = ['dialogo', 'transaccion', 'conciliacion_remitida'].includes(modality) ? modality : 'dialogo';
  const id = Number(db.get().prepare(`INSERT INTO conciliations (client_id, case_id, modality, counterpart_name, counterpart_email, counterpart_phone, subject, facts, proposal)
    VALUES (?,?,?,?,?,?,?,?,?)`).run(clientId, caseId ?? null, mod, counterpart_name, counterpart_email || null, counterpart_phone || null,
    String(subject).slice(0, 300), String(facts).slice(0, 5000), proposal ? String(proposal).slice(0, 3000) : null).lastInsertRowid);
  return db.get().prepare('SELECT * FROM conciliations WHERE id = ?').get(id);
}

/** Invitación a la contraparte: solo se envía cuando un abogado lo aprueba. */
function invite(id) {
  const c = db.get().prepare('SELECT * FROM conciliations WHERE id = ?').get(id);
  const client = db.get().prepare('SELECT full_name FROM users WHERE id = ?').get(c.client_id);
  const text = `Respetado(a) ${c.counterpart_name}: ${client.full_name} le invita, por intermedio de Mi Consultor Jurídico, a un espacio de diálogo virtual sobre: "${c.subject}". La participación es voluntaria. Responda a este mensaje para acordar una fecha.`;
  if (c.counterpart_email) messaging.email(c.counterpart_email, 'Invitación a espacio de diálogo', text);
  if (c.counterpart_phone) messaging.whatsapp(c.counterpart_phone, 'invitacion_dialogo', { texto: text });
  db.get().prepare("UPDATE conciliations SET status = 'invitacion_enviada' WHERE id = ?").run(id);
  return text;
}

async function schedule(id, startIso) {
  const c = db.get().prepare('SELECT * FROM conciliations WHERE id = ?').get(id);
  const client = db.get().prepare('SELECT email FROM users WHERE id = ?').get(c.client_id);
  const end = new Date(new Date(startIso).getTime() + 90 * 60e3).toISOString();
  const ev = await calendar.createEvent({ summary: `Espacio de diálogo: ${c.subject}`, description: 'Reunión facilitada por Mi Consultor Jurídico', startIso, endIso: end,
    attendees: [client.email, c.counterpart_email].filter(Boolean) });
  db.get().prepare("UPDATE conciliations SET meeting_at = ?, meet_link = ?, status = 'reunion_programada' WHERE id = ?").run(startIso, ev.meetLink, id);
  db.notify(c.client_id, 'Reunión de diálogo programada', `Fecha: ${startIso}. Enlace: ${ev.meetLink || 'se lo enviaremos por este medio'}`);
  return ev;
}

function draftAgreement(c, terms) {
  const isTx = c.modality === 'transaccion';
  const body = `${isTx ? 'CONTRATO DE TRANSACCIÓN' : 'ACTA DE ACUERDO PRIVADO'}

Entre los suscritos, ${terms.parte_a || '[Parte A, identificación]'} y ${terms.parte_b || c.counterpart_name + ' [identificación]'}, mayores de edad, quienes actúan en nombre propio, se celebra el presente ${isTx ? 'contrato de transacción, conforme al artículo 2469 del Código Civil' : 'acuerdo privado'}, que se regirá por las siguientes cláusulas, previas estas

CONSIDERACIONES

1. Asunto: ${c.subject}.
2. Antecedentes: ${c.facts}

CLÁUSULAS

PRIMERA. Objeto. ${terms.objeto || '[Objeto del acuerdo]'}
SEGUNDA. Obligaciones de las partes. ${terms.obligaciones || '[Obligaciones concretas, valores, plazos y forma de cumplimiento]'}
TERCERA. Plazo y forma de pago. ${terms.pago || '[Si aplica]'}
CUARTA. Incumplimiento. ${terms.incumplimiento || 'En caso de incumplimiento, la parte cumplida podrá exigir el cumplimiento de lo pactado por las vías legales.'}
QUINTA. ${isTx ? 'Efectos. Las partes declaran que con este contrato terminan extrajudicialmente el litigio pendiente o precaven el litigio eventual descrito, en los términos del artículo 2469 del Código Civil.' : 'Naturaleza. ' + DISCLAIMER}
SEXTA. Mensajes de datos. Las partes aceptan que este documento pueda suscribirse por medios electrónicos de conformidad con la Ley 527 de 1999.

Para constancia se firma el [fecha], en [ciudad].


_____________________________          _____________________________
${terms.parte_a || 'Parte A'}                                  ${terms.parte_b || c.counterpart_name}

Nota: ${DISCLAIMER}`;
  const g = guard(body);
  const r = resolveIds(isTx ? ['CC-2469', 'L527-1999'] : ['L527-1999']);
  return { body: g.text, citations: r.citations, warnings: [...g.warnings, ...r.warnings, 'Verificar capacidad de las partes, que la materia sea transigible y la identificación completa antes de la firma.'] };
}

module.exports = { create, invite, schedule, draftAgreement, DISCLAIMER };
