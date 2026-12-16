'use strict';
// AGENTE 25 — ESTRATEGA JURÍDICO (apoyo interno a la abogada).
// Compara rutas posibles para el caso (ventajas, desventajas, tiempo y costo relativos)
// y propone un orden preliminar. Es un INSUMO interno: no se muestra al cliente y la
// decisión es siempre de la abogada.
const db = require('../db');
const especialidades = require('./especialidades');

// Rutas adicionales según el tipo de documento identificado por el Director.
const DOC_ROUTES = {
  peticion: [{ nombre: 'Derecho de petición', ventajas: 'Sin abogado, económico, obliga a responder en término', desventajas: 'Solo obliga a responder, no a conceder', tiempo: 'Semanas', costo: 'Bajo' },
    { nombre: 'Tutela por falta de respuesta', ventajas: 'Rápida si no responden en término', desventajas: 'Solo procede tras vencer el término de respuesta', tiempo: 'Días', costo: 'Bajo' }],
  tutela: [{ nombre: 'Acción de tutela', ventajas: 'Decisión en días', desventajas: 'Subsidiaria: exige inmediatez y ausencia de otro medio eficaz', tiempo: 'Días', costo: 'Bajo' },
    { nombre: 'Derecho de petición previo', ventajas: 'Deja prueba de la solicitud a la entidad', desventajas: 'Agrega tiempo si hay urgencia', tiempo: 'Semanas', costo: 'Bajo' }],
  recurso_administrativo: [{ nombre: 'Recursos de reposición y apelación', ventajas: 'Agotan la vía administrativa y no requieren abogado', desventajas: 'Plazo de diez días', tiempo: 'Semanas', costo: 'Bajo' }],
  reclamacion: [{ nombre: 'Reclamación directa', ventajas: 'Rápida y deja prueba', desventajas: 'Depende de la voluntad del destinatario', tiempo: 'Días', costo: 'Bajo' }],
};
const COST = { Bajo: 0, Medio: 1, Alto: 2 };
const TIME = { 'Días': 0, 'Días o semanas': 1, Semanas: 1, 'Semanas o meses': 2, Meses: 2, 'Meses o años': 3, 'Años': 4 };

// AGENTE 26 — SIMULADOR DE ESCENARIOS: para cada ruta describe qué pasaría si el resultado
// es favorable o desfavorable y cuál sería el siguiente paso. Sin probabilidades ni garantías.
function escenarios(ruta, siguiente, urgent) {
  return {
    si_favorable: `Si ${ruta.nombre.toLowerCase()} da resultado, se verifica que se cumpla lo obtenido y se archiva la prueba en el expediente.`,
    si_desfavorable: siguiente
      ? `Si no da resultado, la siguiente ruta a valorar es: ${siguiente.nombre}.`
      : 'Si no da resultado, la abogada debe estudiar si existen otras acciones (incluida la judicial).',
    si_no_responden: /petici[oó]n|reclamaci[oó]n|recurso/i.test(ruta.nombre)
      ? 'Si no responden dentro del término legal, la abogada valora la tutela o la queja ante el organismo de control.' : null,
    riesgo_de_esperar: urgent ? 'Con urgencia, esperar puede agravar el daño: priorizar medidas rápidas.' : 'Revisar los términos para que no venzan mientras se espera.',
    aviso: 'Escenarios ilustrativos para la abogada. No son probabilidades ni garantizan resultados.',
  };
}

function analyze(caseId) {
  const d = db.get();
  const kase = d.prepare('SELECT id, code, title, area, specialty FROM cases WHERE id = ?').get(caseId);
  if (!kase) throw Object.assign(new Error('Expediente no encontrado.'), { status: 404 });
  const director = require('./director');
  const risk = director.latestRisk(caseId);
  const spec = director.latestSpecialty(caseId);
  const req = d.prepare('SELECT r.summary FROM requests r JOIN cases c ON c.request_id = r.id WHERE c.id = ?').get(caseId);
  const text = req ? req.summary : kase.title;
  const deadlines = d.prepare("SELECT description AS title, due_date FROM deadlines WHERE case_id = ? AND done = 0 ORDER BY due_date LIMIT 5").all(caseId);

  const S = spec && spec.specialty ? especialidades.SPECIALTIES[spec.specialty] : null;
  const topic = S ? especialidades.topicFor(spec.specialty, text) : null;
  const docType = risk ? risk.document_type : 'otro';
  const urgent = Boolean((topic && topic.urgent) || (risk && risk.level === 'alto' && /urgente/i.test(risk.reasons.join(' '))));

  const seen = new Set();
  const rutas = [...(topic ? topic.rutas : []), ...(DOC_ROUTES[docType] || [])].filter((r) => !seen.has(r.nombre) && seen.add(r.nombre));
  // Orden preliminar: con urgencia pesa más el tiempo; sin urgencia, la ruta menos gravosa primero.
  const score = (r) => (urgent ? TIME[r.tiempo] * 2 + COST[r.costo] : COST[r.costo] * 2 + TIME[r.tiempo]);
  rutas.sort((a, b) => (score(a) ?? 9) - (score(b) ?? 9));

  const alertas = [];
  if (urgent) alertas.push('Caso con urgencia: priorizar rutas rápidas y medidas de protección.');
  if (spec && spec.ambiguous) alertas.push('La especialidad no está confirmada: el relato encaja en más de un área.');
  for (const t of (topic ? topic.terminos : [])) alertas.push(t);
  for (const dl of deadlines) alertas.push(`Vencimiento registrado: ${dl.title} (${dl.due_date}).`);
  if (risk && risk.level === 'alto') alertas.push('Riesgo alto: revisión profesional obligatoria antes de entregar cualquier documento.');
  if (spec && spec.specialty === 'conciliacion') alertas.push('El bufete solo facilita acuerdos directos: si la ley exige conciliación previa para demandar, el cliente debe acudir a un centro autorizado.');

  const preguntas = [];
  if (!deadlines.length) preguntas.push('¿Hay fechas de notificación o vencimientos que deban registrarse en el expediente?');
  if (topic && topic.documentos.length) preguntas.push(`¿El cliente ya aportó: ${topic.documentos.slice(0, 3).join(', ')}?`);
  if (rutas.length > 1) preguntas.push('¿El cliente prefiere rapidez o menor costo?');

  const out = {
    expediente: kase.code, especialidad: S ? S.label : 'Sin especialidad confirmada', tema: topic ? topic.label : null,
    tipo_documento: docType, riesgo: risk ? risk.level : null, urgente: urgent,
    rutas: rutas.map((r, k) => ({ orden: k + 1, ...r, escenarios: escenarios(r, rutas[k + 1], urgent) })),
    recomendacion_preliminar: rutas.length
      ? `Orden sugerido para valorar: ${rutas.slice(0, 3).map((r, k) => `${k + 1}) ${r.nombre}`).join('; ')}. La abogada decide la estrategia.`
      : 'No hay rutas comparables registradas para este caso; requiere estudio directo de la abogada.',
    alertas, preguntas_para_abogada: preguntas,
    fuentes: topic ? especialidades.sources(topic.fuentes) : [],
    nota: 'Insumo interno para la abogada. No se comunica al cliente ni reemplaza el criterio profesional.',
    generator: 'reglas',
  };
  director.log({ caseId, step: 'estrategia', agent: 'estratega', detail: { rutas: out.rutas.map((r) => r.nombre), urgente: urgent } });
  return out;
}

module.exports = { analyze, escenarios, DOC_ROUTES };
