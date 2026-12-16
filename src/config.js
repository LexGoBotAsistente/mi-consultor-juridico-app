'use strict';
// VALIDACIÓN DE LA CONFIGURACIÓN (Fase 7).
// En producción (NODE_ENV=production) el servidor NO arranca si falta algo obligatorio o si
// queda un valor de desarrollo. Los avisos no detienen el arranque, pero se muestran.
// Nunca se imprimen los valores de las variables, solo sus nombres.

const b64len = (v) => { try { return Buffer.from(v, 'base64').length; } catch { return 0; } };

function check(env = process.env) {
  const errores = [], avisos = [];
  const prod = env.NODE_ENV === 'production';
  const need = (k, msg) => { if (!env[k]) (prod ? errores : avisos).push(`${k}: ${msg}`); };

  need('FILE_ENCRYPTION_KEY', 'clave de 32 bytes en base64 para cifrar los documentos de los expedientes.');
  if (env.FILE_ENCRYPTION_KEY && b64len(env.FILE_ENCRYPTION_KEY) !== 32) errores.push('FILE_ENCRYPTION_KEY: debe ser de 32 bytes en base64.');
  need('BACKUP_ENCRYPTION_KEY', 'clave de 32 bytes en base64, distinta de la de documentos, para cifrar las copias de seguridad.');
  if (env.BACKUP_ENCRYPTION_KEY && b64len(env.BACKUP_ENCRYPTION_KEY) !== 32) errores.push('BACKUP_ENCRYPTION_KEY: debe ser de 32 bytes en base64.');
  if (env.BACKUP_ENCRYPTION_KEY && env.BACKUP_ENCRYPTION_KEY === env.FILE_ENCRYPTION_KEY) errores.push('BACKUP_ENCRYPTION_KEY: debe ser distinta de FILE_ENCRYPTION_KEY.');
  need('ADMIN_PASSWORD', 'contraseña inicial de la administración (se usa solo al crear la base de datos).');
  if (env.ADMIN_PASSWORD && (env.ADMIN_PASSWORD.length < 12 || !/[A-Za-z]/.test(env.ADMIN_PASSWORD) || !/\d/.test(env.ADMIN_PASSWORD))) (prod ? errores : avisos).push('ADMIN_PASSWORD: use al menos 12 caracteres con letras y números.');
  need('PAYMENT_WEBHOOK_SECRET', 'secreto del webhook de pagos simulados; debe existir aunque se use Wompi.');
  if (env.PAYMENT_WEBHOOK_SECRET === 'dev-webhook-secret-cambiar') errores.push('PAYMENT_WEBHOOK_SECRET: no puede ser el valor de desarrollo.');
  need('PUBLIC_URL', 'dirección pública del sitio (https://...), usada en los enlaces de los correos.');
  if (prod && env.PUBLIC_URL && !/^https:\/\//.test(env.PUBLIC_URL)) errores.push('PUBLIC_URL: en producción debe empezar por https://.');
  if (prod && env.AUTH_RATE_LIMIT && Number(env.AUTH_RATE_LIMIT) > 50) errores.push('AUTH_RATE_LIMIT: en producción no debe superar 50 intentos por 15 minutos.');
  if (prod && env.AI_DISABLED !== '1' && !(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN)) avisos.push('IA: sin clave configurada; los agentes trabajarán con plantillas.');
  if (prod && !env.BACKUP_DIR) avisos.push('BACKUP_DIR: las copias quedarán en el mismo disco del servidor; configure un volumen o almacenamiento externo.');
  if (prod && !env.DB_FILE && !env.DATA_DIR) avisos.push('DATA_DIR: defina la carpeta persistente de datos (volumen).');

  // Conectores: si se cargó parte de las credenciales, avisar (no se activan sin autorización).
  const grupos = { correo: ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM'], whatsapp: ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_API_VERSION', 'WHATSAPP_APP_SECRET', 'WHATSAPP_VERIFY_TOKEN'], pagos: ['WOMPI_PUBLIC_KEY', 'WOMPI_INTEGRITY_SECRET', 'WOMPI_EVENTS_SECRET'], calendario: ['GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_CALENDAR_ID'] };
  for (const [g, ks] of Object.entries(grupos)) {
    const some = ks.filter((k) => env[k]);
    if (some.length && some.length < ks.length) avisos.push(`${g}: faltan ${ks.filter((k) => !env[k]).join(', ')}; el conector seguirá simulado.`);
  }
  if (env.WOMPI_PUBLIC_KEY && prod && env.WOMPI_PUBLIC_KEY.startsWith('pub_test_')) avisos.push('WOMPI_PUBLIC_KEY: es una llave de PRUEBAS; los pagos no serán reales.');
  if (env.GOOGLE_SERVICE_ACCOUNT_JSON) { try { const j = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON); if (!j.client_email || !j.private_key) throw new Error(); } catch { errores.push('GOOGLE_SERVICE_ACCOUNT_JSON: no es un JSON de cuenta de servicio válido.'); } }
  return { ok: errores.length === 0, errores, avisos };
}

module.exports = { check };
