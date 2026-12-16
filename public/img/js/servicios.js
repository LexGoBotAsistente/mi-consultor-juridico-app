'use strict';
(async () => {
  MCJ.header('servicios'); MCJ.footer(); MCJ.chat();
  const { esc, cop, api } = MCJ;
  const [services, plans, docs] = await Promise.all([api('/api/public/services'), api('/api/public/plans'), api('/api/public/catalog')]);
  api('/api/public/especialidades').then((es) => { document.getElementById('especialidades').innerHTML = es.map((e) => `<article class="card"><h3>${esc(e.label)}</h3><p>${esc(e.temas.join(' · '))}</p>${e.nota ? `<p class="help">${esc(e.nota)}</p>` : ''}</article>`).join(''); }).catch(() => {});
  document.getElementById('catalog').innerHTML = services.map((s) => `
    <article class="card" id="${esc(s.slug)}">
      <h2>${esc(s.name)}</h2><p>${esc(s.description)}</p>
      <dl><dt>Alcance</dt><dd>${esc(s.scope)}</dd><dt>Requisitos</dt><dd>${esc(s.requirements)}</dd>
      <dt>Documentación necesaria</dt><dd>${esc(s.documents)}</dd><dt>Tiempo estimado</dt><dd>${esc(s.estimated_time)}</dd></dl>
      <p class="price">Tarifa: ${cop(s.price_cop)}</p>
      <p><a class="btn sm" href="/portal.html#solicitar?servicio=${esc(s.slug)}">Solicitar</a> <a class="btn ghost sm" href="/portal.html#citas">Agendar consulta</a></p>
    </article>`).join('');
  document.getElementById('doc-catalog').innerHTML = docs.map((s) => `
    <article class="card" id="${esc(s.slug)}">
      <h3>${esc(s.name)}</h3><p>${esc(s.description)}</p>
      <dl><dt>Alcance</dt><dd>${esc(s.scope)}</dd><dt>Tiempo estimado</dt><dd>${esc(s.estimated_time)}</dd><dt>No incluye</dt><dd>${esc(s.exclusions)}</dd></dl>
      <ul class="levels-list">${s.levels.map((l) => `<li><strong>Nivel ${l.level} · ${esc(l.name)}:</strong> ${l.price_cop ? cop(l.price_cop) : l.level === 3 ? 'cotización individual' : 'tarifa por configurar'}</li>`).join('')}</ul>
      <p><a class="btn sm" href="/portal.html#solicitar">Iniciar solicitud</a></p>
    </article>`).join('') || '<p class="help">Catálogo en preparación.</p>';
  document.getElementById('plans').innerHTML = plans.map((p) => `
    <article class="card"><h3>${esc(p.name)}</h3><p>${esc(p.description)}</p>
    <p class="price">${cop(p.price_cop)} ${p.period === 'mensual' ? '/ mes' : ''}</p>
    <a class="btn sm" href="/portal.html#pagos?plan=${p.id}">Contratar</a></article>`).join('');
  if (location.hash) { const t = document.querySelector(location.hash); if (t) t.scrollIntoView(); }
})();
