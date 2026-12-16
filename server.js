'use strict';
const { createApp } = require('./src/app');
const config = require('./src/config');
const log = require('./src/log');
const citas = require('./src/agents/citas');
const fact = require('./src/agents/facturacion');

// 1) Validar la configuración: en producción no arranca con faltantes o valores de desarrollo.
const cfg = config.check();
for (const a of cfg.avisos) log.warn('configuracion', { aviso: a });
if (!cfg.ok) {
  for (const e of cfg.errores) log.error('configuracion', { error: e });
  log.error('arranque_detenido', { motivo: 'Configuración incompleta. Revise docs/DESPLIEGUE.md.' });
  process.exit(1);
}

const port = Number(process.env.PORT) || 3000;
const server = createApp().listen(port, () => log.info('servidor_iniciado', { puerto: port, entorno: process.env.NODE_ENV || 'desarrollo' }));

// 2) Tareas periódicas. Cada una aislada: un error no detiene las demás.
const safe = (name, fn) => async () => { try { await fn(); } catch (e) { log.error('tarea_fallida', { tarea: name, error: e.message }); } };
const timers = [
  setInterval(safe('recordatorios', () => { citas.sendReminders(); fact.sendPendingReminders(); require('./src/agents/seguimiento').run(); require('./src/retencion').purge(); require('./src/finanzas/contabilidad').sincronizar(); }), 6 * 3600e3),
  setInterval(safe('copia_seguridad', () => require('./src/backup').run()), 24 * 3600e3),
  setInterval(safe('despachador', () => require('./src/integrations').dispatcher.run()), 30e3),
];
timers.forEach((t) => t.unref());

// 3) Cierre ordenado: deja de recibir conexiones, termina las que están en curso y cierra la base.
let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  log.info('cierre_solicitado', { senal: signal });
  timers.forEach(clearInterval);
  server.close(() => {
    try { require('./src/db').get().close(); } catch { /* ya cerrada */ }
    log.info('cierre_completo', {});
    process.exit(0);
  });
  setTimeout(() => { log.warn('cierre_forzado', {}); process.exit(1); }, 15e3).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (e) => log.error('promesa_no_controlada', { error: String(e && e.message || e) }));
