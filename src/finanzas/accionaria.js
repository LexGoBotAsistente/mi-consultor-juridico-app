'use strict';
// PROTECCIÓN DE LA PROPIEDAD DE LA EMPRESA.
// La fundadora conserva el 100 % de las acciones salvo decisión expresa suya, documentada.
// - Las acciones nunca se registran como pago de honorarios, salarios, bonificaciones ni comisiones.
// - Ninguna profesional se vuelve accionista de forma automática: no existe ningún proceso que lo haga.
// - Todo cambio exige: cuenta de administración con segundo factor, la frase de autorización,
//   el motivo, el soporte jurídico (acta, contrato, documento de registro) y, si reduce su
//   participación, la aceptación expresa de esa reducción.
const db = require('../db');
const { fail, str, int, isDate, readSetting, writeSetting } = require('./comun');

const FRASE = 'AUTORIZO CAMBIO ACCIONARIO';
const ORIGENES = { aporte_de_capital: 'Aporte de capital', compraventa: 'Compraventa de acciones', donacion: 'Donación', sucesion: 'Sucesión', otro_documentado: 'Otro acto documentado' };
const PROHIBIDOS = ['pago_honorarios', 'honorarios', 'salario', 'bonificacion', 'comision', 'incentivo', 'pago', 'pago_servicios', 'remuneracion'];
const PROTECCIONES = [
  'Usted es la única persona que puede registrar o cambiar la composición accionaria.',
  'Las acciones no se usan como forma ordinaria de pago a profesionales: el sistema rechaza ese origen.',
  'Ninguna abogada se vuelve accionista de forma automática por antigüedad, desempeño o metas.',
  'Cada cambio exige segundo factor, la frase de autorización, el motivo y el soporte jurídico, y queda en un historial que no se puede borrar.',
  'Si un cambio reduce su participación, el sistema se lo advierte y le pide aceptarlo expresamente.',
  'Antes de cualquier cambio, valídelo con su abogada societaria y su contador (Ley 1258 de 2008 y estatutos de la sociedad).',
];

const empresa = () => readSetting('fin_empresa', { razon_social: '', nit: '', tipo_sociedad: 'SAS', constituida: false, acciones_suscritas: null, contador_externo: '', programa_contable: '' });
function guardarEmpresa(b) {
  const e = empresa();
  const next = {
    razon_social: str(b.razon_social, 200), nit: str(b.nit, 30), tipo_sociedad: str(b.tipo_sociedad, 30) || 'SAS', constituida: b.constituida === true,
    acciones_suscritas: e.acciones_suscritas, contador_externo: str(b.contador_externo, 160), programa_contable: str(b.programa_contable, 80),
  };
  writeSetting('fin_empresa', next);
  return next;
}

function estado() {
  const d = db.get();
  const holders = d.prepare('SELECT id, holder_name, holder_doc, is_founder, shares, since_date, legal_support FROM fin_shareholders WHERE active = 1 AND shares > 0 ORDER BY is_founder DESC, shares DESC').all();
  const total = holders.reduce((s, h) => s + h.shares, 0);
  const e = empresa();
  const founder = holders.find((h) => h.is_founder);
  return {
    empresa: e, total_acciones: total,
    accionistas: holders.map((h) => ({ ...h, porcentaje: total ? Math.round((h.shares / total) * 10000) / 100 : 0 })),
    porcentaje_fundadora: founder && total ? Math.round((founder.shares / total) * 10000) / 100 : null,
    consistente: e.acciones_suscritas == null || e.acciones_suscritas === total,
    historial: d.prepare('SELECT e.id, e.event, e.detail_json, e.reason, e.legal_support, e.created_at, u.full_name AS autorizado_por FROM fin_share_events e JOIN users u ON u.id = e.authorized_by ORDER BY e.id DESC').all()
      .map((r) => ({ ...r, detalle: JSON.parse(r.detail_json), detail_json: undefined })),
    protecciones: PROTECCIONES, origenes: ORIGENES, frase: FRASE,
  };
}

function exigir(user, b) {
  if (!user || user.role !== 'admin') throw fail(403, 'Solo la fundadora (administración) puede registrar o cambiar la composición accionaria.');
  if (!user.totp_enabled) throw fail(403, 'Para cambios accionarios debe tener activo el segundo factor de ingreso.', { codigo: 'configurar_segundo_factor' });
  if (str(b.confirmacion, 40) !== FRASE) throw fail(400, `Para confirmar escriba exactamente: ${FRASE}`);
  const reason = str(b.reason, 1000), soporte = str(b.legal_support, 300);
  if (reason.length < 20) throw fail(400, 'Explique el motivo del cambio (mínimo 20 caracteres).');
  if (soporte.length < 5) throw fail(400, 'Indique el soporte jurídico (acta, contrato, libro de registro de accionistas, etc.).');
  return { reason, soporte };
}

function registrar(event, detalle, reason, soporte, user, ip) {
  db.get().prepare('INSERT INTO fin_share_events (event, detail_json, reason, legal_support, authorized_by, ip) VALUES (?,?,?,?,?,?)').run(event, JSON.stringify(detalle), reason, soporte, user.id, ip || null);
  db.get().prepare("INSERT INTO fin_approvals (kind, title, detail, entity, status, requested_by, decided_by, decided_at, decision_note) VALUES ('accionaria', ?, ?, 'fin_share_events', 'aprobada', ?, ?, datetime('now'), ?)")
    .run('Composición accionaria: ' + event.replace(/_/g, ' '), JSON.stringify(detalle), user.id, user.id, reason);
  db.audit(user.id, 'accionaria_' + event, 'fin_shareholders', null, ip, JSON.stringify(detalle));
}

/** Registro inicial: la fundadora como titular del 100 %. */
function registrarInicial(b, user, ip) {
  const { reason, soporte } = exigir(user, b);
  if (db.get().prepare('SELECT COUNT(*) n FROM fin_shareholders').get().n) throw fail(409, 'La composición inicial ya está registrada. Use un cambio documentado.');
  const shares = int(b.shares), name = str(b.holder_name, 160), since = str(b.since_date, 10);
  if (!name) throw fail(400, 'Indique el nombre de la titular.');
  if (!shares || shares <= 0) throw fail(400, 'Indique el número de acciones suscritas (entero mayor que cero).');
  if (!isDate(since)) throw fail(400, 'Fecha no válida.');
  db.tx((d) => {
    d.prepare('INSERT INTO fin_shareholders (holder_name, holder_doc, is_founder, shares, since_date, legal_support) VALUES (?,?,1,?,?,?)').run(name, str(b.holder_doc, 30) || null, shares, since, soporte);
    writeSetting('fin_empresa', { ...empresa(), acciones_suscritas: shares });
    registrar('registro_inicial', { titular: name, acciones: shares, porcentaje: 100 }, reason, soporte, user, ip);
  });
  return estado();
}

/**
 * Cambio documentado: emisión de acciones nuevas o transferencia entre titulares.
 * Devuelve una vista previa (sin guardar) cuando b.vista_previa === true.
 */
function cambiar(b, user, ip) {
  const origen = str(b.origen, 40);
  if (PROHIBIDOS.includes(origen)) throw fail(400, 'La plataforma no registra acciones como pago de honorarios, salarios, bonificaciones, comisiones ni incentivos. Para remunerar a una profesional use las modalidades de pago del área de talento.');
  if (!ORIGENES[origen]) throw fail(400, 'Indique el origen documentado del cambio.');
  const tipo = str(b.tipo, 20);
  if (!['emision', 'transferencia'].includes(tipo)) throw fail(400, 'Tipo de cambio no válido (emisión o transferencia).');
  const shares = int(b.shares);
  if (!shares || shares <= 0) throw fail(400, 'Indique el número de acciones (entero mayor que cero).');
  const st = estado();
  if (!st.accionistas.length) throw fail(409, 'Primero registre la composición inicial.');
  const founder = st.accionistas.find((h) => h.is_founder);
  // Destino: titular existente o nuevo.
  const toId = b.to_id ? int(b.to_id) : null;
  const to = toId ? st.accionistas.find((h) => h.id === toId) : null;
  if (toId && !to) throw fail(400, 'Titular de destino no válido.');
  const toName = to ? to.holder_name : str(b.to_name, 160);
  if (!toName) throw fail(400, 'Indique quién recibe las acciones.');
  let fromId = null;
  if (tipo === 'transferencia') {
    fromId = int(b.from_id);
    const from = st.accionistas.find((h) => h.id === fromId);
    if (!from) throw fail(400, 'Titular de origen no válido.');
    if (from.shares < shares) throw fail(400, 'El titular de origen no tiene esas acciones.');
    if (to && to.id === from.id) throw fail(400, 'El origen y el destino son el mismo titular.');
  }
  // Participación de la fundadora después del cambio.
  const total = st.total_acciones + (tipo === 'emision' ? shares : 0);
  let fShares = founder ? founder.shares : 0;
  if (founder && tipo === 'transferencia' && fromId === founder.id) fShares -= shares;
  if (founder && to && to.id === founder.id) fShares += shares;
  const pctDespues = total ? Math.round((fShares / total) * 10000) / 100 : 0;
  const preview = { tipo, origen: ORIGENES[origen], acciones: shares, destino: toName, porcentaje_fundadora_antes: st.porcentaje_fundadora, porcentaje_fundadora_despues: pctDespues, total_acciones_despues: total,
    advertencia: pctDespues < (st.porcentaje_fundadora ?? 100) ? `Con este cambio su participación bajaría del ${st.porcentaje_fundadora} % al ${pctDespues} %. Valide antes con su abogada societaria y su contador.` : null };
  if (b.vista_previa === true) return { vista_previa: preview };
  const { reason, soporte } = exigir(user, b);
  if (preview.advertencia && b.acepto_reduccion !== true) throw fail(400, 'Este cambio reduce su participación. Debe aceptar expresamente la reducción para continuar.', { vista_previa: preview });
  const since = str(b.since_date, 10);
  if (!isDate(since)) throw fail(400, 'Fecha del acto no válida.');
  db.tx((d) => {
    if (tipo === 'transferencia') d.prepare('UPDATE fin_shareholders SET shares = shares - ? WHERE id = ?').run(shares, fromId);
    if (to) d.prepare('UPDATE fin_shareholders SET shares = shares + ? WHERE id = ?').run(shares, to.id);
    else d.prepare('INSERT INTO fin_shareholders (holder_name, holder_doc, is_founder, shares, since_date, legal_support) VALUES (?,?,0,?,?,?)').run(toName, str(b.to_doc, 30) || null, shares, since, soporte);
    if (tipo === 'emision') writeSetting('fin_empresa', { ...empresa(), acciones_suscritas: total });
    registrar(tipo, { ...preview, fecha_acto: since }, reason, soporte, user, ip);
  });
  return estado();
}

module.exports = { estado, empresa, guardarEmpresa, registrarInicial, cambiar, FRASE, PROHIBIDOS };
