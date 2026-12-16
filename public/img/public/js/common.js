'use strict';
// Utilidades compartidas: API, encabezado, pie de página y chat del asistente virtual.
const MCJ = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cop = (n) => '$' + Number(n || 0).toLocaleString('es-CO') + ' COP';
  const dt = (s) => { if (!s) return ''; const d = new Date(s.includes('T') || s.length <= 10 ? s : s.replace(' ', 'T') + 'Z'); return isNaN(d) ? s : d.toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'medium', timeStyle: s.length > 10 ? 'short' : undefined }); };
  const label = (s) => String(s || '').replace(/_/g, ' ');
  const tag = (s) => `<span class="tag ${esc(s)}">${esc(label(s))}</span>`;

  async function api(path, opts = {}) {
    const o = { method: opts.method || 'GET', headers: { 'X-Requested-With': 'mcj' }, credentials: 'same-origin' };
    if (opts.body instanceof FormData) o.body = opts.body;
    else if (opts.body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
    const r = await fetch(path, o);
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('json') ? await r.json() : await r.text();
    if (!r.ok) throw new Error((data && data.error) || 'Error ' + r.status);
    return data;
  }

  let me = null;
  async function currentUser() {
    if (me !== null) return me;
    try { me = (await api('/api/auth/me')).user; } catch { me = null; }
    return me;
  }

  function header(active) {
    const el = document.getElementById('site-header');
    if (!el) return;
    el.className = 'site-header';
    el.innerHTML = `<div class="container">
      <a class="brand" href="/"><img src="/img/logo.svg" alt=""><span>Mi Consultor Jurídico<small>Bufete jurídico virtual</small></span></a>
      <nav class="nav" aria-label="Principal">
        <a href="/" ${active === 'home' ? 'aria-current="page"' : ''}>Inicio</a>
        <a href="/servicios.html" ${active === 'servicios' ? 'aria-current="page"' : ''}>Servicios y tarifas</a>
        <a href="/#contacto">Contacto</a>
        <span id="nav-session"></span>
      </nav></div>`;
    currentUser().then((u) => {
      const s = document.getElementById('nav-session');
      if (!u) s.innerHTML = '<a href="/login.html">Portal de clientes</a> <a class="btn gold sm" href="/login.html?registro=1">Crear cuenta</a>';
      else {
        const home = u.role === 'client' ? '/portal.html' : u.role === 'contador' ? '/finanzas.html' : '/admin.html';
        s.innerHTML = `<a href="${home}">${u.role === 'client' ? 'Mi portal' : u.role === 'contador' ? 'Área financiera' : 'Panel del bufete'}</a> <button class="btn ghost sm light" id="logout">Salir</button>`;
        document.getElementById('logout').onclick = async () => { await api('/api/auth/logout', { method: 'POST' }); location.href = '/'; };
      }
    });
  }

  function footer() {
    const el = document.getElementById('site-footer');
    if (!el) return;
    el.className = 'site-footer';
    el.innerHTML = `<div class="container grid c3">
      <div><strong>Mi Consultor Jurídico</strong><p>Servicios jurídicos digitales con atención virtual y supervisión de abogados.</p></div>
      <div><strong>Legal</strong><p><a href="/privacidad.html">Política de tratamiento de datos</a><br><a href="/terminos.html">Términos y condiciones del servicio</a></p></div>
      <div><strong>Aviso</strong><p>El asistente virtual es un sistema de inteligencia artificial. Sus respuestas son orientativas y no constituyen concepto jurídico. Todos los documentos son revisados y aprobados por un abogado antes de su entrega.</p></div>
    </div>`;
  }

  // ---------- Chat del asistente virtual (Agente de recepción) ----------
  function chat() {
    if (document.getElementById('chat-fab')) return;
    const fab = document.createElement('button');
    fab.id = 'chat-fab'; fab.className = 'btn gold chat-fab'; fab.type = 'button';
    fab.setAttribute('aria-expanded', 'false'); fab.setAttribute('aria-controls', 'chat-panel');
    fab.textContent = '💬 Atención virtual 24/7';
    const panel = document.createElement('section');
    panel.id = 'chat-panel'; panel.className = 'chat-panel hidden'; panel.setAttribute('aria-label', 'Chat con el asistente virtual');
    panel.innerHTML = `<div class="chat-head"><img src="/img/logo.svg" alt="" width="30" height="30"><div><strong>Asistente virtual</strong><small>Inteligencia artificial · no es abogado</small></div><button class="x" type="button" aria-label="Cerrar chat">×</button></div>
      <div class="chat-log" id="chat-log" aria-live="polite"></div>
      <form class="chat-form" id="chat-form"><label class="skip" for="chat-input">Mensaje</label><input id="chat-input" autocomplete="off" maxlength="2000" placeholder="Escriba su consulta..." required><button class="btn" type="submit">Enviar</button></form>
      <div class="chat-foot">Orientación preliminar, no constituye concepto jurídico. Al escribir acepta nuestra <a href="/privacidad.html">política de datos</a>.</div>`;
    document.body.append(fab, panel);
    const log = panel.querySelector('#chat-log');
    const add = (text, who) => { const d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = text; log.append(d); log.scrollTop = log.scrollHeight; return d; };
    let conv = sessionStorage.getItem('mcj_conv') || null;
    let greeted = false;
    const toggle = (open) => {
      panel.classList.toggle('hidden', !open); fab.setAttribute('aria-expanded', String(open));
      if (open && !greeted) { greeted = true; add('¡Hola! Soy el asistente virtual de Mi Consultor Jurídico (un sistema de inteligencia artificial). Cuénteme brevemente su situación y le orientaré sobre el servicio adecuado, las tarifas y los siguientes pasos.', 'bot'); }
      if (open) panel.querySelector('#chat-input').focus();
    };
    fab.onclick = () => toggle(panel.classList.contains('hidden'));
    panel.querySelector('.x').onclick = () => toggle(false);
    document.querySelectorAll('[data-open-chat]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); toggle(true); }));
    panel.querySelector('#chat-form').onsubmit = async (e) => {
      e.preventDefault();
      const input = panel.querySelector('#chat-input');
      const text = input.value.trim(); if (!text) return;
      input.value = ''; add(text, 'me');
      const wait = add('Escribiendo…', 'bot');
      try {
        const r = await api('/api/chat', { method: 'POST', body: { text, conversation_id: conv } });
        conv = r.conversation_id; sessionStorage.setItem('mcj_conv', conv);
        wait.textContent = r.reply;
        if (r.service_slug && r.area !== 'general') {
          const a = document.createElement('div'); a.className = 'msg bot';
          a.innerHTML = `<a href="/servicios.html#${esc(r.service_slug)}">Ver servicio</a> · <a href="/login.html?registro=1">Crear cuenta</a> · <a href="/portal.html#citas">Agendar consulta</a>`;
          log.append(a); log.scrollTop = log.scrollHeight;
        }
      } catch (err) { wait.textContent = err.message; }
    };
  }

  function chartBars(container, rows, { labelKey, valueKey, format = (v) => v, title }) {
    // Barras horizontales, una sola serie (sin leyenda), con tooltip y tabla alternativa.
    const W = 560, rowH = 30, left = 130, right = 120, H = rows.length * rowH + 10;
    const max = Math.max(1, ...rows.map((r) => r[valueKey]));
    const bars = rows.map((r, i) => {
      const w = Math.max(2, (r[valueKey] / max) * (W - left - right));
      const y = i * rowH + 6;
      return `<text x="${left - 8}" y="${y + 15}" text-anchor="end">${esc(label(r[labelKey]))}</text>
        <rect class="bar" x="${left}" y="${y + 2}" width="${w}" height="18" rx="4" data-tip="${esc(label(r[labelKey]))}: ${esc(format(r[valueKey]))}"></rect>
        <text x="${left + w + 6}" y="${y + 15}">${esc(format(r[valueKey]))}</text>`;
    }).join('');
    const id = 'tbl' + Math.random().toString(36).slice(2, 8);
    container.innerHTML = rows.length ? `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}"><line class="axis" x1="${left}" y1="0" x2="${left}" y2="${H}"/>${bars}</svg>
      <details><summary class="help">Ver como tabla</summary><table id="${id}"><thead><tr><th>${esc(title)}</th><th class="num">Valor</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(label(r[labelKey]))}</td><td class="num">${esc(format(r[valueKey]))}</td></tr>`).join('')}</tbody></table></details>`
      : '<p class="help">Aún no hay datos.</p>';
    let tip = document.querySelector('.chart-tip');
    if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip hidden'; document.body.append(tip); }
    container.querySelectorAll('rect.bar').forEach((b) => {
      b.addEventListener('mousemove', (e) => { tip.textContent = b.dataset.tip; tip.classList.remove('hidden'); tip.style.left = e.clientX + 12 + 'px'; tip.style.top = e.clientY + 12 + 'px'; });
      b.addEventListener('mouseleave', () => tip.classList.add('hidden'));
    });
  }

  function formData(form) {
    const o = {};
    for (const el of form.elements) {
      if (!el.name) continue;
      if (el.type === 'checkbox') o[el.name] = el.checked;
      else if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; }
      else o[el.name] = el.value;
    }
    return o;
  }

  function flash(el, msg, kind = 'info') { el.innerHTML = `<div class="alert ${kind}" role="status">${esc(msg)}</div>`; }

  return { api, esc, cop, dt, tag, label, header, footer, chat, currentUser, chartBars, formData, flash };
})();
