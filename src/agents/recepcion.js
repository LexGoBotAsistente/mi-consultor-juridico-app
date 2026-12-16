'use strict';
// AGENTE 1 — Recepción y atención al cliente.
const db = require('../db');
const ai = require('../ai');

const AREAS = {
  tutela: ['tutela', 'derecho fundamental', 'derechos fundamentales', 'eps', 'cirugía', 'cirugia', 'medicamento', 'tratamiento', 'negaron la cita', 'mínimo vital', 'minimo vital'],
  peticion: ['derecho de petición', 'derecho de peticion', 'petición', 'peticion', 'no me responden', 'solicitar información', 'solicitar informacion', 'copias de', 'pedir información'],
  laboral: ['despido', 'despidieron', 'liquidación', 'liquidacion', 'empleador', 'salario', 'prestaciones', 'contrato de trabajo', 'acoso laboral', 'vacaciones', 'horas extra'],
  seguridad_social: ['pensión', 'pension', 'incapacidad', 'arl', 'colpensiones', 'fondo de pensiones', 'calificación', 'calificacion', 'semanas cotizadas'],
  familia: ['divorcio', 'alimentos', 'cuota alimentaria', 'custodia', 'visitas', 'unión marital', 'union marital', 'hijo', 'hija', 'separación', 'separacion'],
  inmobiliario: ['arriendo', 'arrendamiento', 'inmueble', 'casa', 'apartamento', 'escritura', 'propiedad horizontal', 'compraventa de inmueble', 'certificado de tradición'],
  comercial: ['sociedad', 'empresa', 's.a.s', 'sas', 'socios', 'factura', 'pagaré', 'pagare', 'letra de cambio', 'cámara de comercio', 'camara de comercio'],
  administrativo: ['acto administrativo', 'resolución', 'resolucion', 'alcaldía', 'alcaldia', 'multa', 'comparendo', 'recurso de reposición', 'recurso de apelación', 'licencia'],
  civil: ['deuda', 'me deben', 'préstamo', 'prestamo', 'contrato', 'daños', 'danos', 'herencia', 'sucesión', 'sucesion', 'responsabilidad civil'],
  conciliacion: ['conciliación', 'conciliacion', 'acuerdo con', 'llegar a un acuerdo', 'diálogo', 'dialogo', 'negociar'],
  empresarial: ['asesoría empresarial', 'plan mensual', 'mi empresa', 'cumplimiento', 'protección de datos de mi empresa'],
  contratos: ['redactar contrato', 'elaborar contrato', 'revisar contrato', 'poder', 'acuerdo de confidencialidad', 'documento jurídico'],
};

const AREA_TO_SERVICE = {
  tutela: 'accion-de-tutela', peticion: 'derecho-de-peticion', laboral: 'derecho-laboral', seguridad_social: 'seguridad-social',
  familia: 'derecho-de-familia', inmobiliario: 'derecho-inmobiliario', comercial: 'derecho-comercial', administrativo: 'derecho-administrativo',
  civil: 'derecho-civil', conciliacion: 'dialogo-y-acuerdos', empresarial: 'asesoria-empresarial', contratos: 'contratos-documentos',
  constitucional: 'derecho-constitucional', general: 'consulta-juridica',
};

const URGENT = ['urgente', 'urgencia', 'vence mañana', 'vence hoy', 'se vence', 'cirugía', 'cirugia', 'quimioterapia', 'cáncer', 'cancer',
  'riesgo de muerte', 'me voy a morir', 'embargo', 'desalojo', 'lanzamiento', 'capturado', 'detenido', 'privado de la libertad', 'violencia', 'amenaza', 'amenazado', 'menor en riesgo'];
const LIFE_RISK = ['suicid', 'quitarme la vida', 'hacerme daño', 'me quiero morir', 'me van a matar', 'me está golpeando', 'me esta golpeando'];

const FAQ = [
  { k: ['horario', 'atienden', 'hora'], a: 'Nuestro asistente virtual atiende las 24 horas. Las reuniones con abogados se programan en la agenda disponible (por defecto, lunes a viernes de 8:00 a. m. a 5:00 p. m.).' },
  { k: ['pagar', 'pago', 'medios de pago', 'tarjeta', 'pse', 'nequi'], a: 'Puede pagar en línea desde su portal de cliente. Usamos pasarelas certificadas: el bufete nunca almacena los datos de su tarjeta.' },
  { k: ['privacidad', 'datos personales', 'confidencial'], a: 'Su información está protegida por el secreto profesional y la Ley 1581 de 2012. Puede leer nuestra política de privacidad en /privacidad.html.' },
  { k: ['eres humano', 'es usted abogado', 'eres abogado', 'eres un robot', 'con quién hablo', 'con quien hablo'], a: 'Soy el asistente virtual de Mi Consultor Jurídico, un agente de inteligencia artificial. No soy abogado. Todos los documentos los revisa y aprueba un abogado del bufete, y puedo remitirle con uno cuando lo necesite.' },
  { k: ['abogado humano', 'hablar con un abogado', 'persona real', 'asesor humano'], a: 'Con gusto. Puede agendar una consulta virtual con un abogado desde el botón "Agendar consulta" o dejarme sus datos y un abogado le contactará.', human: true },
];

const has = (t, list) => list.some((w) => t.includes(w));

function classifyRules(text) {
  const t = ` ${String(text).toLowerCase()} `;
  let best = 'general', bestScore = 0;
  for (const [area, words] of Object.entries(AREAS)) {
    const score = words.reduce((s, w) => s + (t.includes(w) ? 1 : 0), 0);
    if (score > bestScore) { best = area; bestScore = score; }
  }
  const lifeRisk = has(t, LIFE_RISK);
  const urgent = lifeRisk || has(t, URGENT);
  const faq = FAQ.find((f) => has(t, f.k));
  return { area: best, service_slug: AREA_TO_SERVICE[best], urgency: urgent ? 'alta' : 'normal', life_risk: lifeRisk, faq, needs_human: urgent || Boolean(faq && faq.human) };
}

function priceOf(slug) {
  return db.get().prepare('SELECT name, price_cop, estimated_time, kind, price_level1, price_level2, price_level3 FROM services WHERE slug = ? AND active = 1').get(slug);
}

const fmtCOP = (n) => '$' + Number(n).toLocaleString('es-CO') + ' COP';

function templateReply(c) {
  const parts = [];
  if (c.life_risk) {
    parts.push('Si su vida o su integridad están en riesgo en este momento, por favor comuníquese de inmediato con la Línea de Emergencias 123. Si está pasando por un momento muy difícil, también puede llamar a la línea 106 o a la Línea 192 opción 4 para apoyo en salud mental.');
  }
  if (c.faq) parts.push(c.faq.a);
  if (c.area !== 'general' || !c.faq) {
    const s = priceOf(c.service_slug);
    if (c.area === 'general') {
      parts.push('Gracias por escribirnos. Para orientarle mejor, cuénteme brevemente qué ocurrió, con quién (persona o entidad) y desde cuándo.');
    } else if (s) {
      if (s.kind === 'documento') {
        const p = [1, 2, 3].filter((n) => s[`price_level${n}`]).map((n) => `Nivel ${n}: ${fmtCOP(s[`price_level${n}`])}`);
        parts.push(`Por lo que me cuenta, su caso parece corresponder al documento "${s.name}". Se ofrece en niveles (elaboración digital, con revisión de abogada o servicio integral). ${p.length ? 'Tarifas: ' + p.join(' · ') + '.' : 'Las tarifas están por configurar; le informaremos el valor antes de cualquier pago.'}`);
      } else {
        parts.push(`Por lo que me cuenta, su caso parece corresponder al servicio "${s.name}". Tarifa de referencia: ${fmtCOP(s.price_cop)}. Tiempo estimado: ${s.estimated_time}.`);
      }
      parts.push('Para avanzar, cree su cuenta en el portal de clientes y registre la solicitud; un abogado revisará su caso. Esta orientación es preliminar y no constituye un concepto jurídico.');
    }
  }
  if (c.urgency === 'alta') parts.push('He marcado su caso como URGENTE y lo remití a un abogado del bufete para revisión prioritaria.');
  return parts.join('\n\n');
}

const SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    area: { type: 'string', enum: [...Object.keys(AREAS), 'constitucional', 'general'] },
    urgency: { type: 'string', enum: ['normal', 'alta'] },
    needs_human: { type: 'boolean' },
    reply: { type: 'string' },
  },
  required: ['area', 'urgency', 'needs_human', 'reply'],
};

async function respond({ text, history = [] }) {
  const rules = classifyRules(text);
  let result = { ...rules, reply: null, generator: 'plantilla' };
  if (ai.aiEnabled()) {
    try {
      const services = db.get().prepare("SELECT slug, area, name, kind, CASE WHEN kind = 'documento' THEN NULL ELSE price_cop END AS price_cop, price_level1, price_level2, price_level3, estimated_time FROM services WHERE active = 1").all();
      const out = await ai.askJSON({
        agent: 'recepcion',
        effort: 'low',
        maxTokens: 2000,
        system: `Usted es el AGENTE DE RECEPCIÓN. Identifique el área del derecho, la urgencia y si se requiere abogado humano. Responda brevemente (máx. 150 palabras), informe el servicio y la tarifa que aparecen en el CATÁLOGO (si un precio es nulo, diga que la tarifa está por configurar y nunca invente un valor), solicite datos básicos faltantes y nunca dé un concepto jurídico definitivo.
Si la persona expresa riesgo para su vida, indíquele la Línea de Emergencias 123.
CATÁLOGO: ${JSON.stringify(services)}`,
        user: `Historial reciente: ${JSON.stringify(history.slice(-6))}\n\nMensaje del usuario: ${text}`,
        schema: SCHEMA,
      });
      result = { ...result, area: out.area, service_slug: AREA_TO_SERVICE[out.area] || rules.service_slug,
        urgency: rules.urgency === 'alta' ? 'alta' : out.urgency, needs_human: rules.needs_human || out.needs_human, reply: out.reply, generator: 'ia' };
      if (rules.life_risk) result.reply = templateReply({ ...rules, faq: null, area: 'general' }).split('\n\n')[0] + '\n\n' + result.reply;
    } catch (e) {
      result.reply = null; // cae a plantilla
    }
  }
  if (!result.reply) {
    result.reply = templateReply(rules);
    ai.logTemplateRun('recepcion', rules.needs_human);
  }
  return result;
}

module.exports = { respond, classifyRules, AREA_TO_SERVICE };
