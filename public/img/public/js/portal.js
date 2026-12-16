'use strict';
(async () => {
  const { api, esc, cop, dt, tag, label, formData, flash } = MCJ;
  MCJ.header(); MCJ.chat();
  const user = await MCJ.currentUser();
  if (!user) { sessionStorage.setItem('mcj_next', location.hash); location.href = '/login.html'; return; }
  if (user.role !== 'client') { location.href = '/admin.html'; return; }
  sessionStorage.removeItem('mcj_next');
  const view = document.getElementById('view');
  let dash = null;

  const parseHash = () => { const [tab, q] = location.hash.slice(1).split('?'); return { tab: tab || 'resumen', params: new URLSearchParams(q || '') }; };
  async function loadDash() { dash = await api('/api/me/dashboard'); const u = document.getElementById('unread'); u.textContent = dash.unread; u.classList.toggle('hidden', !dash.unread); }

  const tabs = {
    async resumen() {
      view.innerHTML = `<h2>Hola, ${esc(user.full_name)}</h2>
        <div class="grid c4">
          <div class="kpi"><div class="v">${dash.cases.length}</div><div class="l">Expedientes</div></div>
          <div class="kpi"><div class="v">${dash.appointments.filter((a) => a.status === 'programada').length}</div><div class="l">Citas programadas</div></div>
          <div class="kpi"><div class="v">${dash.orders.filter((o) => o.status === 'pendiente_pago').length}</div><div class="l">Pagos pendientes</div></div>
          <div class="kpi"><div class="v">${dash.unread}</div><div class="l">Notificaciones nuevas</div></div>
        </div>
        <div class="toolbar"><a class="btn gold" href="#solicitar">Solicitar asesoría</a><a class="btn" href="#citas">Agendar reunión</a><a class="btn ghost" href="#pagos">Pagar</a></div>
        <h3>Expedientes recientes</h3>${casesTable(dash.cases.slice(0, 5))}`;
    },

    async solicitar(params) {
      const services = await api('/api/public/services');
      const pre = params.get('servicio') || '';
      view.innerHTML = `<h2>Solicitar asesoría</h2>
        <form class="card" id="req-form">
          <div id="req-msg"></div>
          <label for="svc">Servicio (opcional)</label>
          <select id="svc" name="service_slug"><option value="">No estoy seguro — que el asistente lo identifique</option>${services.map((s) => `<option value="${esc(s.slug)}" ${s.slug === pre ? 'selected' : ''}>${esc(s.name)} — ${cop(s.price_cop)}</option>`).join('')}</select>
          <label for="sum">Describa su situación</label>
          <textarea id="sum" name="summary" required minlength="15" maxlength="4000" placeholder="¿Qué ocurrió? ¿Con quién (persona o entidad)? ¿Desde cuándo? ¿Qué le gustaría lograr?"></textarea>
          ${await MCJInc.locationFields()}
          <p class="help">Al enviar, el Director de Inteligencia Jurídica analiza su caso, abre su expediente digital y le muestra el diagnóstico. Desde el expediente podrá contratar el documento en el nivel que prefiera.</p>
          <p><button class="btn" type="submit">Enviar solicitud</button></p>
        </form>`;
      const f = document.getElementById('req-form');
      f.onsubmit = async (e) => {
        e.preventDefault();
        try { const r = await api('/api/me/requests', { method: 'POST', body: formData(f) }); location.hash = '#expedientes?id=' + r.case.id; }
        catch (err) { flash(document.getElementById('req-msg'), err.message, 'error'); }
      };
    },

    async expedientes(params) {
      const id = params.get('id');
      if (!id) { view.innerHTML = `<h2>Mis expedientes</h2>${casesTable(dash.cases)}`; return; }
      const d = await api('/api/me/cases/' + encodeURIComponent(id));
      const c = d.case;
      view.innerHTML = `<p><a href="#expedientes">← Todos mis expedientes</a></p>
        <h2>${esc(c.code)} · ${esc(c.title)}</h2>
        <p>${tag(c.status)} · Área: ${esc(label(c.area))} · Abogado: ${esc(d.lawyer ? d.lawyer.full_name : 'por asignar')}</p>
        <div class="grid c2">
          <section class="card"><h3>Historial de actuaciones</h3><ul class="timeline">${d.events.map((e) => `<li><time>${dt(e.event_date)}</time>${esc(e.description)}</li>`).join('')}</ul>
            ${d.deadlines.length ? `<h3>Próximos términos</h3><ul>${d.deadlines.map((x) => `<li>${dt(x.due_date)}: ${esc(x.description)}</li>`).join('')}</ul>` : ''}</section>
          <section class="card"><h3>Documentos del expediente</h3>
            <form id="up-form"><div id="up-msg"></div><label for="file">Subir archivo (PDF, Word, JPG o PNG; máx. 10 MB)</label><input type="file" id="file" name="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" required><p><button class="btn sm" type="submit">Subir</button></p></form>
            <ul>${d.documents.map((x) => `<li><a href="/api/files/${x.id}">${esc(x.original_name)}</a> <span class="help">(${esc(label(x.category))}, ${Math.round(x.size / 1024)} KB)</span> <button class="btn sm ghost" type="button" data-lectura="${x.id}">Datos detectados</button><div id="lec-${x.id}"></div></li>`).join('') || '<li class="help">Sin documentos.</li>'}</ul>
          </section>
        </div>
        ${MCJDocs.diagnosis(d.riesgo)}
        <div id="guidance-box"></div>
        <div id="local-box"></div>
        <div id="deleg-box"></div>
        <div id="contracts-box"></div>
        <div id="catalog-box"></div>
        ${d.drafts.filter((x) => !x.contract_id).length ? `<section class="card"><h3>Documentos anteriores</h3><div class="table-wrap"><table><thead><tr><th>Documento</th><th>Estado</th></tr></thead><tbody>${d.drafts.filter((x) => !x.contract_id).map((x) => `<tr><td>${esc(x.title)}</td><td>${esc(x.status_label || x.status)}</td></tr>`).join('')}</tbody></table></div><p class="help">Para descargar un documento se requiere contratarlo y confirmar el pago.</p></section>` : ''}
        <section class="card"><h3>¿Cómo fue su experiencia?</h3><form id="sat-form" class="toolbar"><label for="score">Calificación</label><select id="score" name="score"><option value="5">5 — Excelente</option><option value="4">4</option><option value="3">3</option><option value="2">2</option><option value="1">1 — Deficiente</option></select><input name="comment" placeholder="Comentario (opcional)" maxlength="1000"><button class="btn sm" type="submit">Enviar</button></form><div id="sat-msg"></div></section>`;
      const up = document.getElementById('up-form');
      up.onsubmit = async (e) => { e.preventDefault(); const fd = new FormData(up); try { await api(`/api/me/cases/${c.id}/documents`, { method: 'POST', body: fd }); route(); } catch (err) { flash(document.getElementById('up-msg'), err.message, 'error'); } };
      const refresh = () => route();
      MCJInc.bindReaders(view);
      await MCJEsp.guidanceCard(c.id, document.getElementById('guidance-box')).catch(() => {});
      await MCJInc.localCard(c, document.getElementById('local-box')).catch(() => {});
      await MCJInc.delegatesCard(c, document.getElementById('deleg-box')).catch(() => {});
      await MCJDocs.contractsSection(c, user, document.getElementById('contracts-box'), refresh);
      await MCJDocs.catalogPicker(c, document.getElementById('catalog-box'), refresh);
      const sf = document.getElementById('sat-form');
      sf.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/me/satisfaction', { method: 'POST', body: { ...formData(sf), case_id: c.id } }); flash(document.getElementById('sat-msg'), '¡Gracias por su calificación!', 'ok'); } catch (err) { flash(document.getElementById('sat-msg'), err.message, 'error'); } };
    },

    async citas() {
      const lawyers = await api('/api/appointments/lawyers');
      const today = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
      view.innerHTML = `<h2>Citas virtuales</h2>
        <form class="card" id="appt-form">
          <div id="appt-msg"></div>
          <div class="row">
            <div><label for="lawyer">Abogado</label><select id="lawyer" name="lawyer_id">${lawyers.map((l) => `<option value="${l.id}">${esc(l.full_name)}</option>`).join('')}</select></div>
            <div><label for="date">Fecha</label><input type="date" id="date" min="${today}" value="${today}"></div>
            <div><label for="case">Expediente (opcional)</label><select id="case" name="case_id"><option value="">—</option>${dash.cases.map((c) => `<option value="${c.id}">${esc(c.code)}</option>`).join('')}</select></div>
          </div>
          <label>Horarios disponibles (hora de Colombia)</label><div class="slots" id="slots"></div>
          <label for="reason">Motivo de la consulta</label><textarea id="reason" name="reason" required maxlength="1000"></textarea>
          <p class="help">Recibirá el enlace de Google Meet en su correo y en sus notificaciones. Puede cancelar o reprogramar desde esta página.</p>
          <p><button class="btn" type="submit">Programar reunión</button></p>
        </form>
        <h3>Mis citas</h3>
        <div class="table-wrap"><table><thead><tr><th>Fecha</th><th>Abogado</th><th>Motivo</th><th>Estado</th><th>Enlace</th><th></th></tr></thead><tbody>
        ${dash.appointments.map((a) => `<tr><td>${dt(a.start_at)}</td><td>${esc(a.lawyer)}</td><td>${esc(a.reason)}</td><td>${tag(a.status)}</td><td>${a.status === 'programada' && a.meet_link ? `<a href="${esc(a.meet_link)}" target="_blank" rel="noopener">Unirse</a>` : ''}</td><td>${a.status === 'programada' ? `<button class="btn sm danger" data-cancel="${a.id}">Cancelar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="help">Sin citas.</td></tr>'}
        </tbody></table></div>`;
      let selected = null;
      const loadSlots = async () => {
        const box = document.getElementById('slots'); selected = null;
        const slots = await api(`/api/appointments/slots?lawyer_id=${document.getElementById('lawyer').value}&date=${document.getElementById('date').value}`);
        box.innerHTML = slots.map((s) => `<button type="button" class="btn ghost sm" data-slot="${esc(s)}">${esc(s.slice(11, 16))}</button>`).join('') || '<span class="help">No hay horarios disponibles ese día (fines de semana y festivos no se atiende).</span>';
        box.querySelectorAll('[data-slot]').forEach((b) => (b.onclick = () => { box.querySelectorAll('button').forEach((x) => x.classList.remove('selected')); b.classList.add('selected'); selected = b.dataset.slot; }));
      };
      document.getElementById('lawyer').onchange = loadSlots; document.getElementById('date').onchange = loadSlots; loadSlots();
      const f = document.getElementById('appt-form');
      f.onsubmit = async (e) => {
        e.preventDefault();
        if (!selected) return flash(document.getElementById('appt-msg'), 'Seleccione un horario.', 'warn');
        try { await api('/api/me/appointments', { method: 'POST', body: { ...formData(f), start_at: selected } }); await loadDash(); route(); }
        catch (err) { flash(document.getElementById('appt-msg'), err.message, 'error'); loadSlots(); }
      };
      view.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = async () => { await api('/api/me/appointments/' + b.dataset.cancel, { method: 'DELETE' }); await loadDash(); route(); }));
    },

    async pagos(params) {
      const [services, plans] = await Promise.all([api('/api/public/services'), api('/api/public/plans')]);
      view.innerHTML = `<h2>Pagos y facturas</h2>
        <form class="card" id="pay-form"><h3>Nuevo pago</h3><div id="pay-msg"></div>
          <div class="row"><div><label for="what">Servicio o plan</label><select id="what">
            <optgroup label="Servicios">${services.map((s) => `<option value="s:${esc(s.slug)}">${esc(s.name)} — ${cop(s.price_cop)}</option>`).join('')}</optgroup>
            <optgroup label="Planes y paquetes">${plans.map((p) => `<option value="p:${p.id}" ${params.get('plan') == p.id ? 'selected' : ''}>${esc(p.name)} — ${cop(p.price_cop)}</option>`).join('')}</optgroup></select></div>
          <div><label for="pcase">Expediente (opcional)</label><select id="pcase"><option value="">—</option>${dash.cases.map((c) => `<option value="${c.id}">${esc(c.code)}</option>`).join('')}</select></div></div>
          <p><button class="btn gold" type="submit">Ir a pagar</button></p>
          <p class="help">El pago se realiza en la página segura de la pasarela. Nunca almacenamos los datos de su tarjeta.</p></form>
        <h3>Historial</h3>
        <div class="table-wrap"><table><thead><tr><th>Referencia</th><th>Concepto</th><th class="num">Valor</th><th>Estado</th><th>Factura</th><th></th></tr></thead><tbody>
        ${dash.orders.map((o) => `<tr><td>${esc(o.reference)}</td><td>${esc(o.concept)}</td><td class="num">${cop(o.amount_cop)}</td><td>${tag(o.status)}</td><td>${esc(o.invoice_number || '')}</td><td>${o.status === 'pagada' ? `<a href="/api/me/orders/${o.id}/receipt">Comprobante PDF</a>` : ['pendiente_pago', 'rechazada'].includes(o.status) ? `<button class="btn sm gold" data-pay="${o.id}">Pagar</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="6" class="help">Sin pagos.</td></tr>'}
        </tbody></table></div>`;
      document.getElementById('pay-form').onsubmit = async (e) => {
        e.preventDefault();
        const [k, v] = document.getElementById('what').value.split(':');
        const body = k === 's' ? { service_slug: v } : { plan_id: v };
        const cs = document.getElementById('pcase').value; if (cs) body.case_id = cs;
        try { const r = await api('/api/me/orders', { method: 'POST', body }); location.href = r.pay_url; } catch (err) { flash(document.getElementById('pay-msg'), err.message, 'error'); }
      };
      view.querySelectorAll('[data-pay]').forEach((b) => (b.onclick = async () => { const r = await api(`/api/me/orders/${b.dataset.pay}/pay`); location.href = r.pay_url; }));
    },

    async dialogo() {
      view.innerHTML = `<h2>Centro de diálogo y acuerdos</h2>
        <div class="alert info">Facilitamos el diálogo con la otra parte en una reunión virtual y elaboramos un acuerdo privado o contrato de transacción revisado por abogado. Este servicio no reemplaza la conciliación extrajudicial en derecho ante un centro de conciliación autorizado; si su caso la requiere, le orientaremos.</div>
        <form class="card" id="dlg-form"><div id="dlg-msg"></div>
          <label for="mod">Modalidad</label><select id="mod" name="modality"><option value="dialogo">Diálogo facilitado y acuerdo privado</option><option value="transaccion">Contrato de transacción</option><option value="conciliacion_remitida">Necesito conciliación con centro autorizado (orientación y remisión)</option></select>
          <div class="row"><div><label for="cp">Nombre de la otra parte</label><input id="cp" name="counterpart_name" required maxlength="120"></div>
          <div><label for="cpe">Correo de la otra parte</label><input id="cpe" name="counterpart_email" type="email"></div>
          <div><label for="cpp">Celular de la otra parte</label><input id="cpp" name="counterpart_phone"></div></div>
          <label for="sub">Asunto</label><input id="sub" name="subject" required maxlength="300">
          <label for="fac">Hechos</label><textarea id="fac" name="facts" required></textarea>
          <label for="pro">Propuesta de acuerdo (opcional)</label><textarea id="pro" name="proposal"></textarea>
          <p class="help">La invitación a la otra parte se envía solo después de que un abogado revise la solicitud.</p>
          <p><button class="btn" type="submit">Enviar solicitud</button></p></form>
        <h3>Mis solicitudes</h3>
        <div class="table-wrap"><table><thead><tr><th>Asunto</th><th>Otra parte</th><th>Modalidad</th><th>Estado</th><th>Reunión</th></tr></thead><tbody>
        ${dash.conciliations.map((k) => `<tr><td>${esc(k.subject)}</td><td>${esc(k.counterpart_name)}</td><td>${esc(label(k.modality))}</td><td>${tag(k.status)}</td><td>${k.meet_link ? `${dt(k.meeting_at)} · <a href="${esc(k.meet_link)}" target="_blank" rel="noopener">Unirse</a>` : ''}</td></tr>`).join('') || '<tr><td colspan="5" class="help">Sin solicitudes.</td></tr>'}</tbody></table></div>`;
      const f = document.getElementById('dlg-form');
      f.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/me/conciliations', { method: 'POST', body: formData(f) }); await loadDash(); route(); } catch (err) { flash(document.getElementById('dlg-msg'), err.message, 'error'); } };
    },

    async cuenta() { await MCJInc.accountView(view); },

    async apoyo(params) { await MCJInc.supportView(view, params.get('id')); },

    async mensajes() {
      const msgs = await api('/api/me/messages');
      view.innerHTML = `<h2>Mensajes con el bufete</h2><div class="card"><div class="chat-log" id="mlog">${msgs.map((m) => `<div class="msg ${m.role === 'client' ? 'me' : 'bot'}"><strong>${esc(m.sender)}</strong> · <small>${dt(m.created_at)}</small><br>${esc(m.body)}</div>`).join('') || '<p class="help">Sin mensajes.</p>'}</div>
        <form id="mform" class="chat-form"><label class="skip" for="mbody">Mensaje</label><input id="mbody" name="body" required maxlength="3000" placeholder="Escriba a su abogado..."><button class="btn" type="submit">Enviar</button></form></div>`;
      const f = document.getElementById('mform');
      f.onsubmit = async (e) => { e.preventDefault(); await api('/api/me/messages', { method: 'POST', body: formData(f) }); route(); };
    },

    async notificaciones() {
      const n = await api('/api/me/notifications');
      view.innerHTML = `<h2>Notificaciones</h2>${n.map((x) => `<div class="card"><strong>${esc(x.title)}</strong> ${x.read ? '' : tag('nueva')}<br>${esc(x.body)}<br><small class="help">${dt(x.created_at)}</small></div>`).join('') || '<p class="help">Sin notificaciones.</p>'}`;
      await api('/api/me/notifications/read', { method: 'POST' }); await loadDash();
    },
  };

  function casesTable(rows) {
    return `<div class="table-wrap"><table><thead><tr><th>Código</th><th>Asunto</th><th>Área</th><th>Estado</th><th>Apertura</th></tr></thead><tbody>
      ${rows.map((c) => `<tr><td><a href="#expedientes?id=${c.id}">${esc(c.code)}</a></td><td>${esc(c.title)}</td><td>${esc(label(c.area))}</td><td>${tag(c.status)}</td><td>${dt(c.created_at)}</td></tr>`).join('') || '<tr><td colspan="5" class="help">Aún no tiene expedientes. <a href="#solicitar">Solicite una asesoría</a>.</td></tr>'}</tbody></table></div>`;
  }

  async function route() {
    const { tab, params } = parseHash();
    document.querySelectorAll('.sidebar [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    try { await loadDash(); await (tabs[tab] || tabs.resumen)(params); } catch (e) { view.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; }
  }
  document.querySelectorAll('.sidebar [data-tab]').forEach((b) => (b.onclick = () => { location.hash = '#' + b.dataset.tab; }));
  window.addEventListener('hashchange', route);
  route();
})();
