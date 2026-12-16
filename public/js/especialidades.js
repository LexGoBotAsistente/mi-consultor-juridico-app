'use strict';
// Portal del cliente — orientación de la especialidad (agentes 15 a 24) y calculadora
// laboral. El contenido lo genera y controla el servidor; aquí solo se muestra.
const MCJEsp = (() => {
  const { api, esc, cop, dt, formData, flash } = MCJ;
  const list = (xs) => (xs && xs.length ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="help">—</p>');

  function calculator() {
    return `<details class="card"><summary><strong>Calculadora de liquidación laboral (estimación)</strong></summary><div id="calc-msg"></div>
      <form id="calc"><div class="row">
        <div><label for="cs">Salario mensual (COP)</label><input id="cs" name="salario" type="number" min="1" required></div>
        <div><label for="ci">Fecha de inicio</label><input id="ci" name="fecha_inicio" type="date" required></div>
        <div><label for="cf">Fecha de terminación</label><input id="cf" name="fecha_fin" type="date" required></div></div>
        <div class="row"><div><label for="ct">Tipo de contrato</label><select id="ct" name="tipo_contrato"><option value="indefinido">Término indefinido</option><option value="fijo">Término fijo</option><option value="obra">Obra o labor</option></select></div>
        <div><label for="cx">¿Cómo terminó?</label><select id="cx" name="terminacion"><option value="sin_justa_causa">Despido sin justa causa</option><option value="justa_causa">Despido con justa causa</option><option value="renuncia">Renuncia</option><option value="vencimiento">Vencimiento del plazo</option></select></div>
        <div><label for="cv">Días de vacaciones ya disfrutados</label><input id="cv" name="dias_vacaciones_disfrutados" type="number" min="0" value="0"></div></div>
        <label class="check"><input type="checkbox" id="ca"> Recibía auxilio de transporte</label>
        <p><button class="btn sm" type="submit">Calcular</button></p></form><div id="calc-out"></div></details>`;
  }

  function bindCalculator(box) {
    const f = box.querySelector('#calc'); if (!f) return;
    f.onsubmit = async (e) => {
      e.preventDefault();
      const b = formData(f); b.recibe_auxilio = box.querySelector('#ca').checked; b.salario = Number(b.salario);
      try {
        const r = await api('/api/tools/liquidacion', { method: 'POST', body: b });
        box.querySelector('#calc-out').innerHTML = `<div class="table-wrap"><table><thead><tr><th>Concepto</th><th class="num">Días</th><th class="num">Valor estimado</th></tr></thead><tbody>
          ${r.conceptos.map((c) => `<tr><td>${esc(c.concepto)}</td><td class="num">${c.dias}</td><td class="num">${cop(c.valor)}</td></tr>`).join('')}
          <tr><td><strong>Total estimado</strong></td><td></td><td class="num"><strong>${cop(r.total)}</strong></td></tr></tbody></table></div>
          <div class="alert warn">${r.advertencias.map(esc).join('<br>')}</div>`;
      } catch (err) { flash(box.querySelector('#calc-msg'), err.message, 'error'); }
    };
  }

  async function guidanceCard(caseId, box) {
    const g = await api(`/api/me/cases/${caseId}/orientacion`);
    if (!g.disponible) { box.innerHTML = `<section class="card"><h3>Orientación por especialidad</h3><p class="help">${esc(g.mensaje)}</p></section>`; return; }
    const reviewed = g.status === 'revisada';
    // Acompañamiento en trámites (agente 39): el cliente marca lo que ya hizo.
    let avance = g.avance || [];
    const isDone = (kind, i) => avance.some((a) => a.kind === kind && a.idx === i);
    const progress = (kind, total) => `${avance.filter((a) => a.kind === kind).length} de ${total} ${kind === 'paso' ? 'pasos cumplidos' : 'documentos reunidos'}`;
    const checks = (kind, xs) => (xs && xs.length ? `<ol class="checklist">${xs.map((x, i) => `<li><label class="check"><input type="checkbox" data-kind="${kind}" data-idx="${i}" ${isDone(kind, i) ? 'checked' : ''}> ${esc(x)}</label></li>`).join('')}</ol>` : '<p class="help">—</p>');
    box.innerHTML = `<section class="card"><h3>Orientación: ${esc(g.especialidad_label)} — ${esc(g.tema_label)}</h3>
      <p class="help">${esc(g.agente)} (agente ${g.numero_agente})${g.especialidad_pendiente_confirmacion ? ' · Especialidad pendiente de confirmación por una abogada' : ''}</p>
      ${reviewed ? `<div class="alert ok">Revisada por ${esc(g.revisada_por)} · ${dt(g.revisada_en)}${g.notas_abogada ? ` · Nota de la abogada: ${esc(g.notas_abogada)}` : ''}</div>`
        : '<div class="alert warn">Orientación inicial generada por inteligencia artificial. No es asesoría profesional y aún no la ha revisado una abogada.</div>'}
      ${g.urgente ? '<div class="alert error">Su caso puede ser urgente. Si hay riesgo para su vida o su integridad, llame al 123.</div>' : ''}
      ${g.nota ? `<p class="help">${esc(g.nota)}</p>` : ''}
      ${g.explicacion ? `<p>${esc(g.explicacion)}</p>` : ''}
      <div class="grid c2">
        <div><h4>Pasos sugeridos</h4><p class="help" id="g-prog" aria-live="polite">${progress('paso', g.pasos.length)}</p>${checks('paso', g.pasos)}<h4>Ante quién</h4>${list(g.autoridades)}</div>
        <div><h4>Documentos que conviene reunir</h4><p class="help" id="g-progd" aria-live="polite">${progress('documento', g.documentos.length)}</p>${checks('documento', g.documentos)}${g.terminos.length ? `<h4>Plazos y advertencias</h4>${list(g.terminos)}` : ''}<h4>Cuándo necesita una abogada</h4>${list(g.cuando_abogada)}</div>
      </div>
      <details><summary>Normas de referencia (${g.fuentes.length})</summary><ul>${g.fuentes.map((f) => `<li><strong>${esc(f.referencia)}</strong>: ${esc(f.resumen)} <span class="help">(${esc(f.nota)})</span></li>`).join('')}</ul></details>
      <p class="help">${g.advertencias.map(esc).join(' ')}</p></section>
      ${g.calculadora ? calculator() : ''}`;
    bindCalculator(box);
    box.querySelectorAll('input[data-kind]').forEach((cb) => { cb.onchange = async () => {
      try {
        const r = await api(`/api/me/cases/${caseId}/orientacion/avance`, { method: 'POST', body: { kind: cb.dataset.kind, idx: Number(cb.dataset.idx), hecho: cb.checked } });
        avance = r.avance;
        box.querySelector('#g-prog').textContent = progress('paso', r.total_pasos);
        box.querySelector('#g-progd').textContent = progress('documento', r.total_documentos);
      } catch { cb.checked = !cb.checked; }
    }; });
  }

  return { guidanceCard };
})();
