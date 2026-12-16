'use strict';
// PERMISOS CONFIGURABLES Y GESTIÓN DE AGENTES (Fase 6).
// La base de permisos por rol está en el código (app.js). La administración solo puede
// AMPLIAR algunos accesos de consulta o RESTRINGIR a las abogadas a sus casos asignados.
// Las reglas de seguridad jurídica NO son configurables (ver FIJAS).
const db = require('./db');

const CATALOGO = {
  'lawyer.solo_asignados': { rol: 'lawyer', tipo: 'restriccion', label: 'Las abogadas ven solo los expedientes asignados a ellas (y los que aún no tienen abogada)', defecto: false },
  'lawyer.informes': { rol: 'lawyer', tipo: 'ampliacion', label: 'Las abogadas pueden descargar los informes en CSV', defecto: false },
  'assistant.pagos': { rol: 'assistant', tipo: 'ampliacion', label: 'El asistente jurídico puede consultar pagos y contrataciones', defecto: false },
  'assistant.informes': { rol: 'assistant', tipo: 'ampliacion', label: 'El asistente jurídico puede descargar los informes en CSV', defecto: false },
  'sales.solicitudes': { rol: 'sales', tipo: 'ampliacion', label: 'El área comercial puede consultar las solicitudes recibidas (para hacer seguimiento comercial)', defecto: false },
  'sales.agenda': { rol: 'sales', tipo: 'ampliacion', label: 'El área comercial puede consultar la agenda de citas', defecto: false },
};

const FIJAS = [
  'Solo una abogada (rol abogada) aprueba profesionalmente un documento; ni la administración ni la IA pueden hacerlo.',
  'Ningún cliente ve expedientes, archivos o pagos de otro cliente.',
  'Ningún documento contratado se descarga sin pago confirmado.',
  'El área comercial nunca ve el contenido jurídico de los expedientes.',
  'Solo la administración fija tarifas, autoriza devoluciones y gestiona usuarios.',
  'Toda acción sensible queda en la auditoría.',
];

// Agentes que la administración puede apagar (los demás son obligatorios).
const AGENTES_OPCIONALES = {
  lector: 'Lectura automática de documentos al subirlos (29)',
  estratega: 'Estratega jurídico y simulador de escenarios (25 y 26)',
  segunda_opinion: 'Segunda opinión (27)',
  probatorio: 'Analista probatorio (7)',
  seguimiento: 'Seguimiento de casos: alertas de casos sin movimiento (32)',
  encuestas: 'Invitación automática a la encuesta de satisfacción (34)',
};
const AGENTES_OBLIGATORIOS = ['director', 'analista', 'investigador', 'auditor', 'atencion', 'comercial', 'devoluciones'];

const read = (k, def) => { const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k); try { return r ? JSON.parse(r.value) : def; } catch { return def; } };
const write = (k, v) => db.get().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, JSON.stringify(v));

function permisos() {
  const saved = read('permisos', {});
  return Object.fromEntries(Object.entries(CATALOGO).map(([k, v]) => [k, typeof saved[k] === 'boolean' ? saved[k] : v.defecto]));
}
const tiene = (user, perm) => Boolean(user && CATALOGO[perm] && CATALOGO[perm].rol === user.role && permisos()[perm]);

function guardarPermisos(cambios) {
  const actual = permisos();
  for (const [k, v] of Object.entries(cambios)) {
    if (!CATALOGO[k]) throw Object.assign(new Error(`Permiso no configurable: ${k}.`), { status: 400 });
    if (typeof v !== 'boolean') throw Object.assign(new Error(`Valor no válido para ${k}.`), { status: 400 });
    actual[k] = v;
  }
  write('permisos', actual);
  return actual;
}

/** Middleware: roles base del código + roles a los que la administración amplió el acceso. */
function permitir(baseRoles, ...perms) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Debe iniciar sesión.' });
    if (baseRoles.includes(req.user.role) || perms.some((p) => tiene(req.user, p))) return next();
    db.audit(req.user.id, 'acceso_denegado', 'ruta', req.originalUrl, req.ip);
    return res.status(403).json({ error: 'No tiene permisos para esta acción.' });
  };
}

/** ¿Puede este usuario del equipo abrir este expediente? (regla de asignación) */
function puedeVerCaso(user, kase) {
  if (!user || !kase) return false;
  if (user.role === 'lawyer' && permisos()['lawyer.solo_asignados']) return kase.lawyer_id == null || kase.lawyer_id === user.id;
  return true;
}
/** Filtro SQL para listados de expedientes (alias de la tabla de casos). */
function filtroCasos(user, alias = 'c') {
  if (user && user.role === 'lawyer' && permisos()['lawyer.solo_asignados']) return { sql: ` AND (${alias}.lawyer_id IS NULL OR ${alias}.lawyer_id = ?)`, params: [user.id] };
  return { sql: '', params: [] };
}

const agentesDesactivados = () => read('agentes_desactivados', []);
const agenteActivo = (a) => !agentesDesactivados().includes(a);
function configurarAgente(agente, activo) {
  if (!AGENTES_OPCIONALES[agente]) throw Object.assign(new Error('Ese agente es obligatorio o no existe y no se puede apagar.'), { status: 400 });
  const set = new Set(agentesDesactivados());
  if (activo) set.delete(agente); else set.add(agente);
  write('agentes_desactivados', [...set]);
  return [...set];
}
function exigirAgente(agente) {
  return (req, res, next) => (agenteActivo(agente) ? next() : res.status(409).json({ error: 'Este agente está desactivado por la administración.' }));
}

module.exports = { CATALOGO, FIJAS, AGENTES_OPCIONALES, AGENTES_OBLIGATORIOS, permisos, tiene, guardarPermisos, permitir, puedeVerCaso, filtroCasos, agenteActivo, configurarAgente, exigirAgente, agentesDesactivados };
