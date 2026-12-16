'use strict';
// ACCESO INCLUSIVO — se carga en todas las páginas.
// Agente 38 (accesibilidad digital): tamaño de letra, alto contraste, enlace para saltar
//   al contenido y foco visible. Agente 35 (adulto mayor): modo sencillo y glosario en
//   lenguaje claro. Agente 37 (atención por voz): lectura en voz alta y dictado.
// Las preferencias se guardan solo en este navegador (localStorage); no se envían al servidor.
// La lectura en voz alta usa la voz del propio dispositivo. El dictado usa el reconocimiento
// de voz del navegador, que en algunos navegadores procesa el audio en servidores del
// proveedor del navegador: por eso se pide aceptación expresa antes de activarlo.
const MCJA11y = (() => {
  const KEY = 'mcj_accesibilidad';
  const SIZES = ['Normal', 'Grande', 'Muy grande', 'Extra grande'];
  const load = () => { try { return { size: 0, contrast: false, simple: false, dictado_ok: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { size: 0, contrast: false, simple: false, dictado_ok: false }; } };
  let prefs = load();
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* navegador sin almacenamiento */ } };

  function apply() {
    const h = document.documentElement;
    for (let i = 1; i < SIZES.length; i++) h.classList.toggle('a11y-size-' + i, prefs.size === i);
    h.classList.toggle('a11y-contrast', prefs.contrast);
    h.classList.toggle('a11y-simple', prefs.simple);
  }

  // Glosario en lenguaje claro (definiciones generales, no son asesoría).
  const GLOSARIO = [
    ['Acción de tutela', 'Solicitud a un juez para proteger rápidamente un derecho fundamental (salud, vida, petición, entre otros).'],
    ['Derecho de petición', 'Carta o solicitud a una entidad o empresa que está obligada a responderle dentro de un plazo.'],
    ['Expediente', 'Carpeta con todos los documentos y actuaciones de su caso.'],
    ['Radicado', 'Número que le dan a su documento cuando lo entrega. Guárdelo: sirve para hacer seguimiento.'],
    ['Término o plazo', 'Tiempo que tiene una persona o entidad para hacer algo. Si vence, se pueden perder oportunidades.'],
    ['Días hábiles', 'Días de lunes a viernes, sin contar festivos.'],
    ['Notificación', 'Momento en que le informan oficialmente una decisión. Desde ahí suelen empezar a correr los plazos.'],
    ['Recurso', 'Forma de pedir que una decisión se revise o se cambie.'],
    ['Demanda', 'Documento con el que se inicia un proceso ante un juez.'],
    ['Accionado o demandado', 'La persona o entidad contra la que se presenta la tutela o la demanda.'],
    ['Poder', 'Documento con el que usted autoriza a otra persona (por ejemplo, una abogada) para actuar por usted.'],
    ['Escritura pública', 'Documento hecho ante notario, por ejemplo para comprar una casa.'],
    ['Certificado de tradición y libertad', 'Documento que muestra quién es el dueño de un inmueble y su historia.'],
    ['Liquidación', 'Pago de lo que se le debe al trabajador cuando termina el contrato (cesantías, prima, vacaciones, etc.).'],
    ['Conciliación', 'Reunión para llegar a un acuerdo con ayuda de un tercero. Aquí solo facilitamos acuerdos directos entre las partes.'],
    ['Personería', 'Oficina del municipio que orienta gratis a las personas sobre sus derechos.'],
    ['Comisaría de Familia', 'Oficina del municipio que atiende casos de violencia en la familia.'],
    ['Jurisprudencia', 'Decisiones de los jueces y altas cortes que sirven de guía para casos parecidos.'],
  ];

  // ---------- Voz ----------
  const canSpeak = () => 'speechSynthesis' in window;
  function readText() {
    const sel = String(window.getSelection ? window.getSelection() : '').trim();
    if (sel) return sel;
    const main = document.querySelector('main') || document.body;
    return main.innerText.replace(/\s+/g, ' ').trim().slice(0, 6000);
  }
  function speak(status) {
    if (!canSpeak()) { status('Su navegador no permite la lectura en voz alta.'); return; }
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(readText());
    u.lang = 'es-CO';
    const v = speechSynthesis.getVoices().find((x) => /^es(-|_)CO/i.test(x.lang)) || speechSynthesis.getVoices().find((x) => /^es/i.test(x.lang));
    if (v) u.voice = v;
    u.rate = prefs.simple ? 0.9 : 1;
    u.onend = () => status('Lectura terminada.');
    speechSynthesis.speak(u);
    status('Leyendo en voz alta… Seleccione un texto antes para leer solo esa parte.');
  }
  const stop = (status) => { if (canSpeak()) speechSynthesis.cancel(); status('Lectura detenida.'); };

  let lastField = null;
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (t && (t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && ['text', 'search', ''].includes(t.type))) && !t.closest('#a11y-panel')) lastField = t;
  });
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function dictate(status, btn) {
    if (!Recognition) { status('Su navegador no permite el dictado por voz. Puede usar el micrófono del teclado de su celular.'); return; }
    if (!prefs.dictado_ok) { status('Para usar el dictado, primero lea el aviso y marque la casilla de aceptación.'); return; }
    if (!lastField) { status('Primero toque o haga clic en el campo donde quiere escribir y luego vuelva a pulsar "Dictar".'); return; }
    if (rec) { rec.stop(); return; }
    rec = new Recognition();
    rec.lang = 'es-CO'; rec.interimResults = false; rec.continuous = false;
    const field = lastField;
    rec.onresult = (ev) => {
      const text = Array.from(ev.results).map((r) => r[0].transcript).join(' ');
      field.value = (field.value ? field.value.replace(/\s*$/, ' ') : '') + text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      status('Texto agregado. Revíselo antes de enviar.');
    };
    rec.onerror = () => status('No se pudo usar el micrófono. Revise los permisos del navegador.');
    rec.onend = () => { rec = null; btn.textContent = '🎤 Dictar'; btn.setAttribute('aria-pressed', 'false'); };
    rec.start();
    btn.textContent = '⏹ Detener dictado'; btn.setAttribute('aria-pressed', 'true');
    status('Escuchando… hable claro y cerca del micrófono.');
  }

  // ---------- Interfaz ----------
  function skipLink() {
    if (document.querySelector('a.skip[href^="#"]')) return;
    const main = document.querySelector('main');
    if (!main) return;
    if (!main.id) main.id = 'contenido';
    if (!main.hasAttribute('tabindex')) main.setAttribute('tabindex', '-1');
    const a = document.createElement('a');
    a.href = '#' + main.id; a.className = 'skip skip-main'; a.textContent = 'Saltar al contenido principal';
    a.onclick = (e) => { e.preventDefault(); main.focus(); };
    document.body.prepend(a);
  }

  function panel() {
    if (document.getElementById('a11y-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'a11y-fab'; fab.type = 'button'; fab.className = 'btn a11y-fab';
    fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'a11y-panel');
    fab.textContent = 'Aa Accesibilidad';
    const p = document.createElement('section');
    p.id = 'a11y-panel'; p.className = 'a11y-panel hidden'; p.setAttribute('aria-label', 'Opciones de accesibilidad');
    p.innerHTML = `<div class="a11y-head"><strong>Opciones de accesibilidad</strong><button type="button" class="x" aria-label="Cerrar opciones de accesibilidad">×</button></div>
      <p class="a11y-row"><span id="a11y-size-label">Tamaño de letra: ${SIZES[prefs.size]}</span>
        <button type="button" class="btn sm ghost" id="a11y-minus" aria-label="A− reducir tamaño de letra">A−</button>
        <button type="button" class="btn sm ghost" id="a11y-plus" aria-label="A+ aumentar tamaño de letra">A+</button></p>
      <label class="check"><input type="checkbox" id="a11y-contrast" ${prefs.contrast ? 'checked' : ''}> Alto contraste</label>
      <label class="check"><input type="checkbox" id="a11y-simple" ${prefs.simple ? 'checked' : ''}> Modo sencillo (letra y botones grandes, una sola columna)</label>
      <h4>Voz</h4>
      <p class="a11y-row"><button type="button" class="btn sm" id="a11y-read">🔊 Leer en voz alta</button> <button type="button" class="btn sm ghost" id="a11y-stop">Detener</button></p>
      <p class="a11y-row"><button type="button" class="btn sm" id="a11y-dict" aria-pressed="false">🎤 Dictar</button></p>
      <details><summary>Aviso sobre el dictado por voz</summary><p class="help">El dictado usa el reconocimiento de voz de su navegador. En algunos navegadores el audio se envía a los servidores del proveedor del navegador (por ejemplo, Google en Chrome) para convertirlo en texto. Mi Consultor Jurídico no graba ni guarda su voz. Si no está de acuerdo, no active el dictado y escriba el texto.</p>
        <label class="check"><input type="checkbox" id="a11y-dict-ok" ${prefs.dictado_ok ? 'checked' : ''}> Entiendo y acepto usar el dictado por voz</label></details>
      <details><summary>Palabras jurídicas explicadas</summary><dl class="glossary">${GLOSARIO.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join('')}</dl></details>
      <p class="help" id="a11y-status" role="status" aria-live="polite"></p>`;
    document.body.append(fab, p);
    const $ = (id) => p.querySelector('#' + id);
    const status = (m) => { $('a11y-status').textContent = m; };
    const toggle = (open) => { p.classList.toggle('hidden', !open); fab.setAttribute('aria-expanded', String(open)); if (open) $('a11y-minus').focus(); else fab.focus(); };
    fab.onclick = () => toggle(p.classList.contains('hidden'));
    p.querySelector('.x').onclick = () => toggle(false);
    p.addEventListener('keydown', (e) => { if (e.key === 'Escape') toggle(false); });
    const setSize = (n) => { prefs.size = Math.max(0, Math.min(SIZES.length - 1, n)); save(); apply(); $('a11y-size-label').textContent = 'Tamaño de letra: ' + SIZES[prefs.size]; };
    $('a11y-minus').onclick = () => setSize(prefs.size - 1);
    $('a11y-plus').onclick = () => setSize(prefs.size + 1);
    $('a11y-contrast').onchange = (e) => { prefs.contrast = e.target.checked; save(); apply(); };
    $('a11y-simple').onchange = (e) => { prefs.simple = e.target.checked; if (prefs.simple && prefs.size < 1) prefs.size = 1; save(); apply(); setSize(prefs.size); };
    $('a11y-read').onclick = () => speak(status);
    $('a11y-stop').onclick = () => stop(status);
    $('a11y-dict-ok').onchange = (e) => { prefs.dictado_ok = e.target.checked; save(); status(prefs.dictado_ok ? 'Dictado habilitado en este navegador.' : 'Dictado deshabilitado.'); };
    // Al tocar "Dictar" el campo activo pierde el foco; por eso se recuerda el último campo de texto.
    $('a11y-dict').onclick = (e) => dictate(status, e.currentTarget);
  }

  apply();
  const init = () => { skipLink(); panel(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  return { apply, GLOSARIO };
})();
