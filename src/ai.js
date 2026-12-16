'use strict';
// Envoltorio del modelo de IA (Claude, de Anthropic).
// Si no hay credenciales configuradas, los agentes funcionan en "modo plantilla"
// (reglas y plantillas deterministas), de modo que la plataforma opera sin IA externa.
const db = require('./db');

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';
let client = null;

function aiEnabled() {
  if (process.env.AI_DISABLED === '1') return false;
  // Fase 7: además de la clave, la administración debe autorizar el conector de IA.
  return require('./integrations/conectores').activo('ia');
}

function getClient() {
  if (!client) {
    const Anthropic = require('@anthropic-ai/sdk');
    client = new Anthropic();
  }
  return client;
}

// Política común a todos los agentes. Se envía como system prompt.
const BASE_POLICY = `Usted es un agente de inteligencia artificial de "Mi Consultor Jurídico", un bufete virtual colombiano.
Reglas obligatorias:
- Usted NO es abogado ni persona humana; si le preguntan, dígalo con claridad.
- Nunca invente normas, artículos, sentencias ni jurisprudencia. Solo puede citar las fuentes que se le entregan en la BIBLIOTECA, usando su identificador exacto. Si una fuente necesaria no está en la biblioteca, escriba "[FUENTE POR VERIFICAR POR EL ABOGADO]" en lugar de citarla.
- No garantice resultados judiciales ni administrativos.
- Todo documento que usted produce es un BORRADOR sujeto a revisión y aprobación de un abogado del bufete.
- Si detecta urgencia (riesgo para la vida, la salud, la libertad, términos que vencen en pocos días) márquelo para escalar a un abogado humano.
- Escriba en español de Colombia, con tono profesional, cordial y claro.`;

/**
 * Pide al modelo una respuesta JSON que cumpla `schema`.
 * Devuelve el objeto o lanza error. Registra métricas del agente.
 */
async function askJSON({ agent, system, user, schema, maxTokens = 16000, effort = 'medium' }) {
  const t0 = Date.now();
  let ok = 0;
  let usage = {};
  try {
    const c = getClient();
    const response = await c.beta.messages.create({
      model: MODEL,
      max_tokens: maxTokens,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: [{ type: 'text', text: BASE_POLICY + '\n\n' + system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
      output_config: { effort, format: { type: 'json_schema', schema } },
    });
    usage = response.usage || {};
    if (response.stop_reason === 'refusal') throw new Error('El modelo declinó la solicitud.');
    if (response.stop_reason === 'max_tokens') throw new Error('Respuesta incompleta del modelo.');
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const out = JSON.parse(text);
    ok = 1;
    return out;
  } finally {
    // Fase 8: se registran los tokens consumidos para calcular el costo tecnológico real.
    const tk = (v) => (Number.isFinite(v) ? v : 0);
    db.get().prepare('INSERT INTO agent_runs (agent, generator, ok, ms, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens) VALUES (?,?,?,?,?,?,?,?)')
      .run(agent, 'ia:' + MODEL, ok, Date.now() - t0, tk(usage.input_tokens), tk(usage.output_tokens), tk(usage.cache_read_input_tokens), tk(usage.cache_creation_input_tokens));
  }
}

function logTemplateRun(agent, escalated = 0) {
  db.get().prepare('INSERT INTO agent_runs (agent, generator, ok, ms, escalated) VALUES (?,?,?,?,?)').run(agent, 'plantilla', 1, 0, escalated ? 1 : 0);
}

module.exports = { aiEnabled, askJSON, logTemplateRun, MODEL };
