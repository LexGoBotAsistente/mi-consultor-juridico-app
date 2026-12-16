'use strict';
// REGISTRO DE CONECTORES EXTERNOS (Fase 7).
// Un conector solo envía datos a un servicio real si se cumplen DOS condiciones:
//   1) sus credenciales están en las variables de entorno del servidor, y
//   2) la administración lo AUTORIZÓ de forma expresa en el panel (con su segundo factor activo).
// Si falta cualquiera de las dos, el conector sigue en modo simulado y todo queda en la bandeja
// de salida con estado "simulado". Nada se conecta por el solo hecho de tener una clave.
const db = require('../db');

const CONECTORES = {
  correo: {
    nombre: 'Correo electrónico (SMTP)',
    para: 'Avisos a clientes y al equipo, recuperación de contraseña, confirmación de correo y comprobantes.',
    vars: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'],
    datos: 'Correo, nombre y el texto del aviso.',
  },
  whatsapp: {
    nombre: 'WhatsApp Business (Cloud API de Meta)',
    para: 'Confirmación y recordatorio de citas, avances del expediente e invitaciones a espacios de diálogo.',
    vars: ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_API_VERSION'],
    datos: 'Número de celular y los datos de la plantilla (fecha, código del expediente, enlace).',
    nota: 'Las plantillas deben estar aprobadas por Meta con los mismos nombres que usa la plataforma (ver la guía de despliegue).',
  },
  pagos: {
    nombre: 'Pasarela de pagos (Wompi)',
    para: 'Cobro en línea de servicios contratados. La plataforma nunca recibe ni guarda datos de tarjetas.',
    vars: ['WOMPI_PUBLIC_KEY', 'WOMPI_INTEGRITY_SECRET', 'WOMPI_EVENTS_SECRET'],
    datos: 'Referencia y valor de la orden; el cliente escribe sus datos de pago en la página de Wompi.',
    nota: 'Las llaves de prueba de Wompi empiezan por pub_test_ y las de producción por pub_prod_.',
  },
  calendario: {
    nombre: 'Google Calendar y Google Meet',
    para: 'Crear las citas en la agenda de la abogada con su enlace de videollamada.',
    vars: ['GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_CALENDAR_ID'],
    datos: 'Fecha, motivo de la cita y correo de los asistentes.',
    nota: 'Para enlaces de Meet con cuenta de servicio se requiere Google Workspace con delegación de dominio (GOOGLE_IMPERSONATE_USER).',
  },
  facturacion: {
    nombre: 'Facturación electrónica (DIAN)',
    para: 'Emitir la factura electrónica de cada pago aprobado.',
    vars: ['EINVOICE_PROVIDER'],
    datos: 'Datos de facturación del cliente y valor pagado.',
    sinAdaptador: true,
    nota: 'Requiere elegir un proveedor tecnológico autorizado por la DIAN; cada uno tiene su propia interfaz. El adaptador se construye cuando usted lo elija.',
  },
  ia: {
    nombre: 'Inteligencia artificial (Claude, de Anthropic)',
    para: 'Redacción de borradores, análisis y orientación. Sin ella, los agentes trabajan con plantillas.',
    vars: ['ANTHROPIC_API_KEY'],
    datos: 'Texto del caso y documentos necesarios para el borrador. Antes de activarlo, verifique que los términos del servicio contratado no usen esos datos para entrenar modelos.',
  },
};

function autorizaciones() {
  try { return JSON.parse(db.get().prepare("SELECT value FROM settings WHERE key = 'integraciones_autorizadas'").get()?.value || '{}'); } catch { return {}; }
}
const configurado = (id) => {
  const c = CONECTORES[id];
  if (id === 'ia') return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
  return c.vars.every((v) => Boolean(process.env[v]));
};
const autorizado = (id) => Boolean(autorizaciones()[id]);
const activo = (id) => Boolean(CONECTORES[id]) && !CONECTORES[id].sinAdaptador && configurado(id) && autorizado(id);

function estado() {
  const auth = autorizaciones();
  return Object.entries(CONECTORES).map(([id, c]) => ({
    id, nombre: c.nombre, para: c.para, datos: c.datos, nota: c.nota || null,
    variables: c.vars.map((v) => ({ nombre: v, presente: Boolean(process.env[v]) })),
    configurado: configurado(id), autorizado: Boolean(auth[id]), autorizacion: auth[id] || null,
    estado: c.sinAdaptador ? 'pendiente_proveedor' : activo(id) ? 'activo' : configurado(id) ? 'configurado_sin_autorizar' : 'simulado',
  }));
}

function autorizar(id, on, user, ip) {
  if (!CONECTORES[id]) throw Object.assign(new Error('Conector no encontrado.'), { status: 404 });
  if (CONECTORES[id].sinAdaptador && on) throw Object.assign(new Error('Este conector necesita primero que se elija el proveedor.'), { status: 409 });
  if (on && !user.totp_enabled) throw Object.assign(new Error('Para autorizar un servicio externo active primero su segundo factor en "Mi seguridad".'), { status: 403 });
  const a = autorizaciones();
  if (on) a[id] = { por: user.full_name || user.email, usuario: user.id, fecha: new Date().toISOString() };
  else delete a[id];
  db.get().prepare("INSERT INTO settings (key, value) VALUES ('integraciones_autorizadas', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(a));
  db.audit(user.id, on ? 'autorizar_integracion' : 'retirar_autorizacion_integracion', 'integraciones', id, ip);
  return estado().find((x) => x.id === id);
}

module.exports = { CONECTORES, estado, activo, configurado, autorizado, autorizar };
