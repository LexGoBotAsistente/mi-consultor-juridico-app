'use strict';
// Portal del cliente — cobertura nacional y ruta local (agentes 36 y 39) y lectura de
// documentos (agente 29). No se muestran direcciones ni teléfonos locales sin verificar.
const MCJInc = (() => {
  const { api, esc, flash, formData } = MCJ;
  let terr = null;
  const territorio = async () => (terr = terr || await api('/api/public/territorio'));

  async function locationFields(c = {}) {
    const t = await territorio();
    return `<fieldset class="plain"><legend>¿Dónde está usted? (para indicarle las autoridades de su municipio)</legend><div class="row">
      <div><label for="dep">Departamento</label><select id="dep" name="departamento"><option value="">Seleccione…</option>${t.departamentos.map((d) => `<option ${d === c.departamento ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></div>
      <div><label for="mun">Municipio</label><input id="mun" name="municipio" maxlength="80" autocomplete="address-level2" value="${esc(c.municipio || '')}"></div>
      <div><label for="zona">Zona</label><select id="zona" name="zona"><option value="">Prefiero no decir</option><option value="urbana" ${c.zona === 'urbana' ? 'selected' : ''}>Urbana (casco urbano)</option><option value="rural" ${c.zona === 'rural' ? 'selected' : ''}>Rural (vereda o corregimiento)</option></select></div>
    </div></fieldset>`;
  }

  async function localCard(c, box) {
    const r = await api(`/api/me/cases/${c.id}/ruta-local`);
    const where = r.ubicacion ? `${r.ubicacion.municipio ? esc(r.ubicacion.municipio) + ', ' : ''}${esc(r.ubicacion.departamento)}${r.ubicacion.zona ? ' · zona ' + esc(r.ubicacion.zona) : ''}` : 'Ubicación no indicada';
    box.innerHTML = `<section class="card"><h3>¿A dónde acudir en su municipio?</h3><p class="help">${where}</p>
      ${r.completa ? '' : `<form id="loc-form"><div id="loc-msg"></div>${await locationFields(c)}<p><button class="btn sm" type="submit">Guardar ubicación</button></p></form>`}
      <ul>${r.autoridades.map((a) => `<li><strong>${esc(a.nombre)}</strong>: ${esc(a.que_hace)}</li>`).join('')}${r.otras_entidades.map((x) => `<li><strong>${esc(x)}</strong></li>`).join('')}</ul>
      <p class="help">${esc(r.como_encontrar)}</p>
      ${r.rural ? `<h4>Si vive en zona rural</h4><ul>${r.rural.consejos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
      <h4>Líneas nacionales gratuitas</h4><ul>${r.lineas.map((l) => `<li><strong><a href="tel:${esc(l.numero)}">${esc(l.numero)}</a></strong> — ${esc(l.nombre)}. ${esc(l.cuando)}</li>`).join('')}</ul>
      <p class="help">${esc(r.aviso)}</p></section>`;
    const f = box.querySelector('#loc-form');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/me/cases/${c.id}/ubicacion`, { method: 'PUT', body: formData(f) }); Object.assign(c, formData(f)); await localCard(c, box); }
      catch (err) { flash(box.querySelector('#loc-msg'), err.message, 'error'); }
    };
  }

  function bindReaders(root) {
    root.querySelectorAll('[data-lectura]').forEach((b) => { b.onclick = async () => {
      const out = document.getElementById('lec-' + b.dataset.lectura);
      const r = await api(`/api/documents/${b.dataset.lectura}/lectura`);
      if (!r.fechas) { out.innerHTML = `<p class="help">${esc(r.nota)}</p>`; return; }
      const li = (t, xs) => (xs.length ? `<li><strong>${t}:</strong> ${xs.map(esc).join('; ')}</li>` : '');
      out.innerHTML = `<ul class="help">${li('Fechas encontradas', r.fechas.map((f) => f.fecha))}${li('Radicados', r.radicados)}${li('Valores', r.valores)}${li('Entidades', r.entidades)}${li('Plazos mencionados', r.terminos_mencionados)}</ul>
        <p class="help">Lectura automática: puede tener errores. Su abogada confirma las fechas y los plazos.</p>`;
    }; });
  }

  // Apoyo de familiar autorizado (agente 35).
  async function delegatesCard(c, box) {
    const rows = await api(`/api/me/cases/${c.id}/delegados`);
    box.innerHTML = `<details class="card"><summary><strong>Autorizar a un familiar o persona de confianza</strong></summary>
      <p>Si alguien le ayuda con sus trámites, puede autorizarle a <strong>consultar</strong> este expediente desde su propia cuenta. Esa persona solo podrá ver el estado, las actuaciones, los plazos y la orientación. No podrá descargar documentos, pagar, contratar ni actuar en su nombre. Puede quitar el permiso cuando quiera.</p>
      <ul>${rows.map((r) => `<li>${esc(r.nombre)} (${esc(r.parentesco)}) — ${r.status === 'activa' ? `autorizada <button class="btn sm ghost" type="button" data-revoke="${r.id}">Quitar permiso</button>` : 'permiso retirado'}</li>`).join('') || '<li class="help">No hay personas autorizadas.</li>'}</ul>
      <form id="del-form"><div id="del-msg"></div><div class="row">
        <div><label for="del-email">Correo de la cuenta de la persona</label><input id="del-email" name="email" type="email" required autocomplete="off"></div>
        <div><label for="del-par">Parentesco o relación</label><input id="del-par" name="parentesco" required maxlength="60" placeholder="Hija, hijo, sobrino, vecina…"></div></div>
        <label class="check"><input type="checkbox" id="del-ok" required> Autorizo a esta persona a consultar mi expediente en modo de solo lectura. Sé que puedo retirar el permiso en cualquier momento (Ley 1581 de 2012).</label>
        <p class="help">La persona debe crear primero su propia cuenta en la plataforma con ese correo.</p>
        <p><button class="btn sm" type="submit">Autorizar</button></p></form></details>`;
    const f = box.querySelector('#del-form');
    f.onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/me/cases/${c.id}/delegados`, { method: 'POST', body: { ...formData(f), acepto: box.querySelector('#del-ok').checked } }); await delegatesCard(c, box); box.querySelector('details').open = true; }
      catch (err) { flash(box.querySelector('#del-msg'), err.message, 'error'); }
    };
    box.querySelectorAll('[data-revoke]').forEach((b) => { b.onclick = async () => { await api(`/api/me/delegados/${b.dataset.revoke}`, { method: 'DELETE' }); await delegatesCard(c, box); box.querySelector('details').open = true; }; });
  }

  async function supportView(view, id) {
    const list = (xs) => (xs && xs.length ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="help">—</p>');
    if (!id) {
      const rows = await api('/api/me/apoyo');
      view.innerHTML = `<h2>Apoyo familiar</h2><p>Aquí aparecen los expedientes de otras personas que le autorizaron a consultarlos. Para autorizar a alguien a ver un expediente suyo, abra el expediente en "Mis expedientes".</p>
        <ul>${rows.map((r) => `<li><a href="#apoyo?id=${r.id}">${esc(r.code)} · ${esc(r.title)}</a> — titular: ${esc(r.titular)} (${esc(r.parentesco)})</li>`).join('') || '<li class="help">Nadie le ha autorizado todavía.</li>'}</ul>`;
      return;
    }
    const d = await api('/api/me/apoyo/' + encodeURIComponent(id));
    view.innerHTML = `<p><a href="#apoyo">← Volver</a></p><h2>${esc(d.case.code)} · ${esc(d.case.title)}</h2>
      <div class="alert info">${esc(d.nota)} Titular: ${esc(d.titular)}.</div>
      <div class="grid c2"><section class="card"><h3>Actuaciones</h3><ul class="timeline">${d.events.map((e) => `<li><time>${MCJ.dt(e.event_date)}</time>${esc(e.description)}</li>`).join('')}</ul>
        ${d.deadlines.length ? `<h3>Próximos plazos</h3><ul>${d.deadlines.map((x) => `<li>${MCJ.dt(x.due_date)}: ${esc(x.description)}</li>`).join('')}</ul>` : ''}</section>
      <section class="card"><h3>Documentos</h3>${list(d.documentos.map((x) => x.original_name))}<h3>Escritos jurídicos</h3>${list(d.borradores.map((x) => `${x.title} — ${x.estado}`))}</section></div>
      ${d.orientacion ? `<section class="card"><h3>Orientación: ${esc(d.orientacion.tema)}</h3><ol>${d.orientacion.pasos.map((p, i) => `<li>${esc(p)}${d.orientacion.avance.some((a) => a.kind === 'paso' && a.idx === i) ? ' <strong>(hecho)</strong>' : ''}</li>`).join('')}</ol></section>` : ''}
      <section class="card"><h3>Dónde acudir</h3><ul>${d.ruta_local.autoridades.map((a) => `<li><strong>${esc(a.nombre)}</strong>: ${esc(a.que_hace)}</li>`).join('')}</ul></section>`;
  }

  // Mi cuenta (agente 30, gestor de clientes): datos, contraseña, historial y derechos sobre los datos.
  async function accountView(view) {
    const [p, h, sol, props] = await Promise.all([api('/api/me/profile'), api('/api/me/historial'), api('/api/me/solicitud-datos'), api('/api/me/propuestas')]);
    const { cop, dt, tag, label } = MCJ;
    const tbl = (head, rows) => `<div class="table-wrap"><table><thead><tr>${head.map((x) => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${head.length}" class="help">Sin registros.</td></tr>`}</tbody></table></div>`;
    view.innerHTML = `<h2>Mi cuenta</h2>
      <div class="grid c2">
        <form class="card" id="pf"><h3>Mis datos</h3><div id="pf-msg"></div>
          <p class="help">Correo de ingreso: <strong>${esc(p.email)}</strong> (puede cambiarlo en "Seguridad de mi cuenta").</p>
          <label for="pf-name">Nombre completo o razón social</label><input id="pf-name" name="full_name" required maxlength="120" value="${esc(p.full_name)}" autocomplete="name">
          <div class="row"><div><label for="pf-dt">Tipo de documento</label><select id="pf-dt" name="doc_type">${['CC', 'CE', 'NIT', 'PA', 'TI'].map((x) => `<option ${x === p.doc_type ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
          <div><label for="pf-dn">Número</label><input id="pf-dn" name="doc_number" maxlength="30" value="${esc(p.doc_number || '')}"></div></div>
          <label for="pf-ph">Celular / WhatsApp</label><input id="pf-ph" name="phone" maxlength="40" value="${esc(p.phone || '')}" autocomplete="tel">
          <p><button class="btn sm" type="submit">Guardar mis datos</button></p></form>
        <form class="card" id="pw"><h3>Cambiar contraseña</h3><div id="pw-msg"></div>
          <label for="pw-a">Contraseña actual</label><input id="pw-a" type="password" autocomplete="current-password" required>
          <label for="pw-n">Nueva contraseña</label><input id="pw-n" type="password" autocomplete="new-password" required minlength="10">
          <p class="help">Mínimo 10 caracteres, con letras y números. Se cerrará la sesión en sus otros dispositivos.</p>
          <p><button class="btn sm" type="submit">Cambiar contraseña</button></p></form>
      </div>
      ${props.length ? `<section class="card"><h3>Propuestas recibidas</h3><div id="pr-msg"></div>${props.map((x) => `<details ${x.status === 'enviada' ? 'open' : ''}><summary><strong>${esc(x.number)}</strong> · ${esc(x.title)} · ${cop(x.total_cop)} · ${tag(x.status)}</summary>
        <ul>${x.items.map((i) => `<li>${esc(i.nombre)}${i.nivel ? ` (Nivel ${i.nivel})` : ''}: ${cop(i.precio_cop)}<br><span class="help">${esc(i.detalle || '')}</span></li>`).join('')}</ul>
        ${x.notes ? `<p>${esc(x.notes)}</p>` : ''}<p class="help">Vigente hasta ${dt(x.valid_until)}. Aceptar la propuesta no genera cobros automáticos: el equipo le contactará para formalizar la contratación.</p>
        ${x.status === 'enviada' ? `<label class="check"><input type="checkbox" id="pr-ok-${x.id}"> Acepto la propuesta ${esc(x.number)} con los servicios y valores indicados.</label><p><button class="btn sm" data-pr-ok="${x.id}">Aceptar</button> <button class="btn sm ghost" data-pr-no="${x.id}">No me interesa</button></p>` : ''}</details>`).join('')}</section>` : ''}
      <section class="card"><h3>Historial de servicios contratados</h3>
        ${tbl(['Número', 'Servicio', 'Nivel', 'Valor', 'Estado', 'Expediente', 'Fecha'], h.contrataciones.map((k) => `<tr><td>${esc(k.number)}</td><td>${esc(k.servicio)}</td><td>${k.level}</td><td>${k.price_cop ? cop(k.price_cop) : '—'}</td><td>${tag(k.status)}</td><td>${esc(k.expediente)}</td><td>${dt(k.created_at)}</td></tr>`))}
        <h4>Pagos</h4>${tbl(['Referencia', 'Concepto', 'Valor', 'Estado', 'Pagado'], h.pagos.map((o) => `<tr><td>${esc(o.reference)}</td><td>${esc(o.concept)}</td><td>${cop(o.amount_cop)}</td><td>${tag(o.status)}</td><td>${dt(o.paid_at)}</td></tr>`))}
        <h4>Documentos entregados</h4>${tbl(['Documento', 'Expediente', 'Entregado'], h.documentos_entregados.map((x) => `<tr><td>${esc(x.title)}</td><td>${esc(x.expediente)}</td><td>${dt(x.delivered_at)}</td></tr>`))}
        <h4>Citas</h4>${tbl(['Fecha', 'Motivo', 'Estado'], h.citas.map((x) => `<tr><td>${dt(x.start_at)}</td><td>${esc(x.reason)}</td><td>${tag(x.status)}</td></tr>`))}</section>
      <section class="card" id="seg-box"></section>
      <section class="card"><h3>Mis datos personales (Ley 1581 de 2012)</h3>
        <p>Usted puede conocer, actualizar, rectificar y pedir la supresión de sus datos, o revocar la autorización. Autorizó el tratamiento el ${dt(p.data_consent_at)} (versión ${esc(p.data_consent_version || '—')}).</p>
        <p><a class="btn sm ghost" href="/api/me/datos" download>Descargar mis datos (archivo JSON)</a></p>
        <form id="dr"><div id="dr-msg"></div><div class="row"><div><label for="dr-t">Tipo de solicitud</label><select id="dr-t" name="tipo"><option value="rectificacion">Rectificar un dato</option><option value="supresion">Suprimir mis datos</option><option value="revocatoria">Revocar la autorización</option><option value="otra">Otra</option></select></div></div>
          <label for="dr-d">Explique su solicitud</label><textarea id="dr-d" name="detalle" required minlength="10" maxlength="2000"></textarea>
          <p class="help">La supresión no aplica a la información que la ley obliga a conservar (por ejemplo, facturas). La administración le responderá por este medio.</p>
          <p><button class="btn sm" type="submit">Enviar solicitud</button></p></form>
        ${sol.length ? `<h4>Mis solicitudes</h4><ul>${sol.map((x) => `<li>${esc(label(x.kind))} — ${tag(x.status)} ${x.response ? '· ' + esc(x.response) : ''}</li>`).join('')}</ul>` : ''}</section>`;
    await MCJSeg.render(document.getElementById('seg-box'));
    const prMsg = () => document.getElementById('pr-msg');
    view.querySelectorAll('[data-pr-ok]').forEach((b) => (b.onclick = async () => { try { await api(`/api/me/propuestas/${b.dataset.prOk}/decision`, { method: 'POST', body: { decision: 'aceptar', acepto: document.getElementById('pr-ok-' + b.dataset.prOk).checked } }); await accountView(view); } catch (err) { flash(prMsg(), err.message, 'error'); } }));
    view.querySelectorAll('[data-pr-no]').forEach((b) => (b.onclick = async () => { try { await api(`/api/me/propuestas/${b.dataset.prNo}/decision`, { method: 'POST', body: { decision: 'rechazar' } }); await accountView(view); } catch (err) { flash(prMsg(), err.message, 'error'); } }));
    const pf = document.getElementById('pf');
    pf.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/me/profile', { method: 'PUT', body: formData(pf) }); flash(document.getElementById('pf-msg'), 'Datos actualizados.', 'ok'); } catch (err) { flash(document.getElementById('pf-msg'), err.message, 'error'); } };
    const pw = document.getElementById('pw');
    pw.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/me/password', { method: 'POST', body: { actual: document.getElementById('pw-a').value, nueva: document.getElementById('pw-n').value } }); pw.reset(); flash(document.getElementById('pw-msg'), 'Contraseña actualizada.', 'ok'); } catch (err) { flash(document.getElementById('pw-msg'), err.message, 'error'); } };
    const dr = document.getElementById('dr');
    dr.onsubmit = async (e) => { e.preventDefault(); try { const r = await api('/api/me/solicitud-datos', { method: 'POST', body: formData(dr) }); flash(document.getElementById('dr-msg'), r.mensaje, 'ok'); dr.reset(); } catch (err) { flash(document.getElementById('dr-msg'), err.message, 'error'); } };
  }

  return { locationFields, localCard, bindReaders, delegatesCard, supportView, accountView };
})();
