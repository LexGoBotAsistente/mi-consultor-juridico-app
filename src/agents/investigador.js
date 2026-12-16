'use strict';
// AGENTE INVESTIGADOR JURÍDICO.
// Trabaja SOLO con la biblioteca normativa interna. No consulta fuentes oficiales en
// línea (esa conexión no existe todavía) y por eso nunca afirma que verificó la vigencia:
// informa el estado registrado por una abogada (verificada, pendiente o derogada) y
// el enlace oficial para comprobarla.
const db = require('../db');

const TOPICS = {
  peticion: ['peticion', 'particulares', 'datos', 'terminos'],
  tutela: ['tutela', 'salud', 'seguridad_social', 'subsidiariedad', 'inmediatez', 'medidas', 'legitimacion', 'particulares', 'juramento', 'peticion'],
  recurso_administrativo: ['administrativo'],
  recurso_judicial: ['judicial'],
  reclamacion: ['peticion', 'datos'],
  contrato: ['civil', 'electronico'],
  concepto: [],
  otro: [],
};

const STATUS_NOTE = {
  verificada: 'Verificada por una abogada del bufete.',
  pendiente_verificacion: 'PENDIENTE: una abogada debe confirmar texto y vigencia en la fuente oficial antes de usarla como verificada.',
  derogada: 'DEROGADA o sustituida según registro de la abogada: no debe citarse.',
};

function research(documentType) {
  const topics = TOPICS[documentType] || [];
  const rows = db.get().prepare('SELECT id, kind, reference, summary, topics, status, source_url, verified_at FROM legal_library ORDER BY kind, id').all()
    .filter((r) => topics.some((t) => r.topics.split(',').includes(t)));
  const fuentes = rows.map((r) => ({ id: r.id, tipo: r.kind, referencia: r.reference, resumen: r.summary, estado: r.status, nota: STATUS_NOTE[r.status], fuente_oficial: r.source_url, verificada_en: r.verified_at }));
  const usables = fuentes.filter((f) => f.estado !== 'derogada');
  const pendientes = usables.filter((f) => f.estado === 'pendiente_verificacion').length;
  const advertencias = [];
  if (!usables.length) advertencias.push('La biblioteca no tiene fuentes para este tipo de documento. Una abogada debe incorporarlas antes de redactar fundamentos.');
  if (pendientes) advertencias.push(`${pendientes} fuente(s) siguen pendientes de verificación por una abogada.`);
  advertencias.push('La consulta en línea a fuentes oficiales (SUIN-Juriscol, Secretaría del Senado, Corte Constitucional) aún no está conectada: la vigencia la confirma la abogada.');
  return { fuentes: usables, derogadas: fuentes.filter((f) => f.estado === 'derogada').map((f) => f.referencia), pendientes, advertencias, consulta_en_linea: false };
}

module.exports = { research, TOPICS };
