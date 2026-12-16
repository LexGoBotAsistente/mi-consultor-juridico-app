'use strict';
// Registro técnico (Fase 7). En producción escribe una línea JSON por evento (fácil de leer en
// cualquier hosting). Nunca registra contraseñas, tokens, cuerpos de solicitudes ni direcciones IP
// completas: la IP se recorta para no guardar un dato personal innecesario.
const prod = () => process.env.NODE_ENV === 'production';

function write(level, event, data) {
  if (process.env.LOG_SILENT === '1') return;
  if (prod() || process.env.LOG_JSON === '1') {
    process[level === 'error' ? 'stderr' : 'stdout'].write(JSON.stringify({ t: new Date().toISOString(), nivel: level, evento: event, ...data }) + '\n');
  } else {
    (level === 'error' ? console.error : console.log)(`[${level}] ${event}`, Object.keys(data).length ? data : '');
  }
}
const maskIp = (ip) => String(ip || '').replace(/^::ffff:/, '').replace(/(\d+\.\d+)\.\d+\.\d+$/, '$1.x.x').replace(/^([0-9a-f]+:[0-9a-f]+):.*$/i, '$1::');

// Middleware: una línea por solicitud a /api (método, ruta sin consulta ni ids, estado y duración).
function requests() {
  return (req, res, next) => {
    if (!req.path.startsWith('/api') || (!prod() && process.env.LOG_REQUESTS !== '1')) return next();
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      write(res.statusCode >= 500 ? 'error' : 'info', 'solicitud', { metodo: req.method, ruta: req.path.replace(/\/\d+(?=\/|$)/g, '/:id').replace(/\/[0-9a-f]{16,}(?=\/|$)/gi, '/:token'), estado: res.statusCode, ms: Math.round(ms), ip: maskIp(req.ip) });
    });
    next();
  };
}

module.exports = { info: (e, d = {}) => write('info', e, d), warn: (e, d = {}) => write('warn', e, d), error: (e, d = {}) => write('error', e, d), requests, maskIp };
