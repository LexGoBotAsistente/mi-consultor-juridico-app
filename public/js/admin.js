'use strict';
(async () => {
  const { api, esc, cop, dt, tag, label, formData, flash } = MCJ;
  MCJ.header();
  const user = await MCJ.currentUser();
  if (!user) { location.href = '/login.html'; return; }
  if (user.role === 'client') { location.href = '/portal.html'; return; }
  if (user.role === 'contador') { location.href = '/finanzas.html'; return; }
  if (user.role !== 'admin') document.querySelectorAll('[data-admin]').forEach((b) => b.remove());
  // Segundo factor obligatorio pendiente: solo se muestra "Mi seguridad" hasta activarlo.
  if (user.configurar_segundo_factor) { document.querySelectorAll('.sidebar [data-tab]').forEach((b) => { if (b.dataset.tab !== 'seguridad') b.remove(); }); if (location.hash !== '#seguridad') location.hash = '#seguridad'; }
  // Menú por rol: cada perfil ve solo las secciones que el servidor le permite.
  document.querySelectorAll('[data-roles]').forEach((b) => { if (!b.dataset.roles.split(',').includes(user.role)) b.remove(); });
  // Secciones que dependen de permisos que la administración puede ampliar (Fase 6).
  const mine = user.configurar_segundo_factor ? [] : await api('/api/admin/mis-permisos').catch(() => []);
  const NEEDS = { sales: { solicitudes: 'sales.solicitudes', citas: 'sales.agenda' }, assistant: { pagos: 'assistant.pagos', contrataciones: 'assistant.pagos', informes: 'assistant.informes' }, lawyer: { informes: 'lawyer.informes' } };
  for (const [tab, perm] of Object.entries(NEEDS[user.role] || {})) if (!mine.includes(perm)) { const b = document.querySelector(`.sidebar [data-tab="${tab}"]`); if (b) b.remove(); }
  const isLawyer = user.role === 'lawyer', isAdmin = user.role === 'admin';
  const ROLE = { admin: 'Administración', lawyer: 'Abogada', assistant: 'Asistente', sales: 'Área comercial', contador: 'Contador' };
  const view = document.getElementById('view');
  const parseHash = () => { const [tab, q] = location.hash.slice(1).split('?'); return { tab: tab || 'tablero', params: new URLSearchParams(q || '') }; };
  const table = (heads, rows) => `<div class="table-wrap"><table><thead><tr>${heads.map((h) => `<th${h.startsWith('#') ? ' class="num"' : ''}>${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${heads.length}" class="help">Sin registros.</td></tr>`}</tbody></table></div>`;

  const tabs = {
    // Fase 8: el área financiera tiene su propia página (también la usa el contador).
    finanzas() { location.href = '/finanzas.html'; },
    // Fase 8, Etapa B: cada abogada ve solo sus propios honorarios.
    async mishonorarios() {
      const m = await api('/api/mis-honorarios');
      const SRC = { servicio: 'Por servicio', periodico: 'Periódico', nomina: 'Nómina', incentivo: 'Incentivo' };
      view.innerHTML = `<h2>Mis honorarios</h2>
        ${m.ficha ? `<p>Modalidad: <strong>${esc(m.ficha.modalidad)}</strong> desde ${esc(m.ficha.since_date)} (${esc(m.ficha.agreement_ref)}).</p>` : '<div class="alert info">La fundadora aún no ha registrado su vinculación.</div>'}
        <p class="help">${esc(m.nota)}</p>
        <div class="grid c2"><div class="kpi"><div class="v">${cop(m.por_pagar)}</div><div class="l">Por pagar</div></div><div class="kpi"><div class="v">${cop(m.pagado)}</div><div class="l">Pagado</div></div></div>
        ${table(['Periodo', 'Tipo', 'Detalle', '#Valor', 'Estado', 'Pago'], m.honorarios.map((f) => `<tr><td>${esc(f.period)}</td><td>${esc(SRC[f.source])}</td><td>${esc(f.detail)}</td><td class="num">${cop(f.amount_cop)}</td><td>${esc(f.status)}</td><td>${f.paid_at ? dt(f.paid_at) : '—'}</td></tr>`))}`;
    },
    async tablero() {
      const d = await api('/api/admin/dashboard');
      const k = d.kpis;
      const kpi = (v, l) => `<div class="kpi"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`;
      view.innerHTML = `<h2>Tablero del bufete</h2>
        ${d.ai_mode === 'plantilla' ? '<div class="alert info">Los agentes funcionan en <strong>modo plantilla</strong> (sin IA externa). Configure la clave de la API de IA para activar la redacción asistida.</div>' : ''}
        <div class="grid c4">
          ${kpi(k.clientes, 'Clientes registrados')}${kpi(k.clientes_nuevos_30d, 'Clientes nuevos (30 días)')}${kpi(k.consultas_pendientes, 'Consultas pendientes')}${kpi(k.urgentes, 'Urgentes sin atender')}
          ${kpi(k.peticiones_elaboradas, 'Derechos de petición elaborados')}${kpi(k.tutelas_en_revision, 'Tutelas en revisión')}${kpi(k.reuniones_programadas, 'Reuniones programadas')}${kpi(k.expedientes_activos, 'Expedientes activos')}
          ${kpi(cop(k.pagos_recibidos_cop), 'Pagos recibidos')}${kpi(cop(k.pagos_pendientes_cop), 'Pagos pendientes')}${kpi(k.servicios_contratados, 'Servicios contratados')}${kpi(k.satisfaccion_promedio ?? '—', 'Satisfacción promedio (1-5)')}
          ${kpi(k.revisiones_pendientes, 'Revisiones profesionales pendientes')}${kpi(k.documentos_entregados, 'Documentos entregados')}${kpi(k.cotizaciones_pendientes, 'Cotizaciones pendientes')}${kpi(k.devoluciones_en_tramite, 'Devoluciones en trámite')}
        </div>
        <div class="grid c3">
          <section class="card"><h3>Contrataciones por nivel</h3>${table(['Nivel', '#Cantidad', '#Valor'], d.contrataciones_por_nivel.map((r) => `<tr><td>Nivel ${r.nivel}</td><td class="num">${r.n}</td><td class="num">${cop(r.valor)}</td></tr>`))}</section>
          <section class="card"><h3>Expedientes por especialidad</h3>${table(['Especialidad', '#Expedientes'], (d.especialidades || []).map((r) => `<tr><td>${esc(label(r.especialidad))}</td><td class="num">${r.n}</td></tr>`))}</section>
          <section class="card"><h3>Expedientes por riesgo</h3>${table(['Riesgo', '#Expedientes'], d.riesgo.map((r) => `<tr><td>${tag('risk-' + r.nivel).replace('risk-', '')}</td><td class="num">${r.n}</td></tr>`))}</section>
          <section class="card"><h3>Documentos por estado</h3>${table(['Estado', '#Cantidad'], d.documentos_por_estado.map((r) => `<tr><td>${tag(r.estado)}</td><td class="num">${r.n}</td></tr>`))}</section>
        </div>
        <div class="grid c2">
          <section class="card"><h3>Solicitudes por área</h3><div id="ch-areas"></div></section>
          <section class="card"><h3>Ingresos por mes</h3><div id="ch-income"></div></section>
        </div>
        <section class="card"><h3>Vencimientos próximos (7 días)</h3>${table(['Fecha', 'Expediente', 'Descripción', 'Fundamento'], d.vencimientos.map((v) => `<tr><td>${dt(v.due_date)}</td><td><a href="#expedientes?id=${v.case_id}">${esc(v.code)}</a></td><td>${esc(v.description)}</td><td>${esc(v.basis || '')}</td></tr>`))}</section>
        <section class="card"><h3>Rendimiento de los agentes virtuales</h3>${table(['Agente', 'Motor', '#Ejecuciones', '#Exitosas', '#Escaladas a abogado', '#Tiempo prom. (ms)'], d.agentes.map((a) => `<tr><td>${esc(label(a.agent))}</td><td>${esc(a.generator)}</td><td class="num">${a.ejecuciones}</td><td class="num">${a.exitosas}</td><td class="num">${a.escaladas}</td><td class="num">${a.ms_promedio}</td></tr>`))}</section>`;
      MCJ.chartBars(document.getElementById('ch-areas'), d.solicitudes_por_area, { labelKey: 'area', valueKey: 'n', title: 'Área' });
      MCJ.chartBars(document.getElementById('ch-income'), d.ingresos_por_mes, { labelKey: 'mes', valueKey: 'total', format: cop, title: 'Mes' });
    },

    async revision(params) {
      const id = params.get('id');
      if (!id) {
        const st = params.get('estado') || 'en_revision';
        const rows = await api('/api/admin/drafts?status=' + st);
        view.innerHTML = `<h2>Revisión de documentos jurídicos</h2>
          <div class="alert warn">Solo una abogada puede registrar observaciones, aprobar o declarar improcedente un documento. La inteligencia artificial nunca aprueba por sí sola.</div>
          <div class="toolbar">${['en_revision', 'revisado', 'generado', 'aprobado', 'entregado', 'rechazado', 'improcedente'].map((s) => `<a class="btn ${s === st ? '' : 'ghost'} sm" href="#revision?estado=${s}">${esc(label(s))}</a>`).join('')}</div>
          ${table(['Documento', 'Expediente', 'Cliente', 'Motor', 'Fecha', ''], rows.map((r) => `<tr><td>${esc(r.title)}</td><td>${esc(r.code)}</td><td>${esc(r.client)}</td><td>${esc(r.generator)}</td><td>${dt(r.created_at)}</td><td><a class="btn sm" href="#revision?id=${r.id}">Abrir</a></td></tr>`))}`;
        return;
      }
      const d = await api('/api/admin/drafts/' + encodeURIComponent(id));
      const editable = isLawyer && ['en_revision', 'revisado', 'rechazado'].includes(d.status);
      const decidable = isLawyer && ['en_revision', 'revisado'].includes(d.status);
      const [versions, reviews] = await Promise.all([api(`/api/admin/drafts/${d.id}/versions`), api(`/api/admin/drafts/${d.id}/reviews`)]);
      const au = d.audit || { hallazgos: [] };
      const an = d.analysis || {};
      view.innerHTML = `<p><a href="#revision">← Volver</a></p><h2>${esc(d.title)}</h2><p>${tag(d.status)} · ${esc(d.code)} · Motor: ${esc(d.generator)}</p>
        <section class="card"><h3>Auditoría automática ${tag(au.resultado || 'sin_auditoria')}</h3>${au.hallazgos.length ? `<ul>${au.hallazgos.map((h) => `<li>${tag(h.severidad)} ${esc(h.mensaje)}</li>`).join('')}</ul>` : '<p class="help">Sin hallazgos.</p>'}<p class="help">${esc(au.nota || '')}</p></section>
        <div class="grid c2">
          <section class="card"><h3>Análisis del agente</h3>${analysisHtml(d.kind, an)}</section>
          <section class="card"><h3>Advertencias</h3>${(d.warnings || []).length ? `<ul>${d.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="help">Sin advertencias.</p>'}
            <h3>Fuentes citadas (biblioteca)</h3><ul>${(d.citations || []).map((c) => `<li>${esc(c.reference)} ${tag(c.status)} <a href="${esc(c.source_url)}" target="_blank" rel="noopener">fuente oficial</a></li>`).join('') || '<li class="help">Ninguna</li>'}</ul></section>
        </div>
        <section class="card"><h3>Documento</h3><div id="ed-msg"></div>
          <label for="body" class="skip">Texto del documento</label><textarea id="body" class="doc-editor" ${editable ? '' : 'readonly'}>${esc(d.body)}</textarea>
          <div class="toolbar">${editable ? '<button class="btn ghost" id="save">Guardar cambios</button>' : ''}<a class="btn ghost" href="/api/drafts/${d.id}/download?format=docx">Descargar Word</a><a class="btn ghost" href="/api/drafts/${d.id}/download?format=pdf">Descargar PDF</a></div>
        </section>
        <div class="grid c2">
          <section class="card"><h3>Versiones</h3>${table(['Versión', 'Autor', 'Motivo', 'Fecha'], versions.map((v) => `<tr><td>${v.version}</td><td>${esc(v.user_name || v.author)}</td><td>${esc(v.reason)}</td><td>${dt(v.created_at)}</td></tr>`))}</section>
          <section class="card"><h3>Trazabilidad de la revisión profesional</h3>${table(['Acción', 'Abogada', 'Versión', 'Notas', 'Fecha'], reviews.map((r) => `<tr><td>${tag(r.action)}</td><td>${esc(r.lawyer)}</td><td>${r.version}</td><td>${esc(r.notes)}</td><td>${dt(r.created_at)}</td></tr>`))}</section>
        </div>
        ${decidable ? `<section class="card"><h3>Decisión de la abogada</h3>
          <label class="check"><input type="checkbox" id="c1"> Revisé íntegramente el contenido, los hechos y las pretensiones.</label>
          <label class="check"><input type="checkbox" id="c2"> Verifiqué en fuente oficial la existencia y vigencia de todas las normas y sentencias citadas.</label>
          ${au.bloqueante ? '<label class="check"><input type="checkbox" id="c3"> Resolví las observaciones críticas del Auditor.</label>' : ''}
          <label for="notes">Observaciones (quedan registradas y las ve el cliente)</label><textarea id="notes"></textarea>
          <div class="toolbar"><button class="btn ok" id="approve">Aprobar profesionalmente</button><button class="btn ghost" id="observe">Registrar observaciones</button><button class="btn danger" id="reject">Devolver para ajustes</button></div>
          <details><summary>Declarar el documento no procedente</summary><div id="imp-msg"></div>
            <label for="cause">Causa</label><select id="cause"><option value="no_iniciado">Detectado antes de iniciar el trabajo</option><option value="improcedente_tras_estudio">No procede después del estudio jurídico</option><option value="error_plataforma">Error de la plataforma</option><option value="error_profesional">Error profesional</option><option value="informacion_cliente">Falta información o documentación del cliente</option></select>
            <label for="report">Informe de la abogada (motivo)</label><textarea id="report"></textarea>
            <label for="executed">Actividades efectivamente realizadas (una por línea; solo se descuentan si estaban desglosadas y aceptadas)</label><textarea id="executed"></textarea>
            <p><button class="btn danger sm" id="improc">Declarar no procedente y abrir protocolo de devolución</button></p></details></section>`
          : d.status === 'rechazado' && isLawyer ? '<p><button class="btn sm" id="reopen">Reabrir para revisión</button></p>' : `<p class="help">${d.reviewed_at ? `Última revisión el ${dt(d.reviewed_at)}. ${esc(d.review_notes || '')}` : ''}</p>`}`;
      const ro = document.getElementById('reopen'); if (ro) ro.onclick = async () => { await api(`/api/admin/drafts/${d.id}/reopen`, { method: 'POST' }); route(); };
      if (!editable) return;
      const msg = document.getElementById('ed-msg');
      const original = d.body;
      const saveIfChanged = async () => { const v = document.getElementById('body').value; if (v !== original) await api('/api/admin/drafts/' + d.id, { method: 'PATCH', body: { body: v, reason: 'Edición de la abogada' } }); };
      document.getElementById('save').onclick = async () => { try { const r = await api('/api/admin/drafts/' + d.id, { method: 'PATCH', body: { body: document.getElementById('body').value } }); flash(msg, 'Cambios guardados como nueva versión.' + (r.warnings.length ? ' Revise las advertencias.' : ''), 'ok'); } catch (e) { flash(msg, e.message, 'error'); } };
      if (!decidable) return;
      const fail = (e) => { flash(msg, e.message, 'error'); window.scrollTo(0, 0); };
      document.getElementById('approve').onclick = async () => {
        try {
          await saveIfChanged();
          const c3 = document.getElementById('c3');
          await api(`/api/admin/drafts/${d.id}/approve`, { method: 'POST', body: { confirm_review: document.getElementById('c1').checked, confirm_citations: document.getElementById('c2').checked, confirm_audit: c3 ? c3.checked : undefined, notes: document.getElementById('notes').value } });
          location.hash = '#revision';
        } catch (e) { fail(e); }
      };
      document.getElementById('observe').onclick = async () => { try { await saveIfChanged(); await api(`/api/admin/drafts/${d.id}/review`, { method: 'POST', body: { observations: document.getElementById('notes').value } }); route(); } catch (e) { fail(e); } };
      document.getElementById('reject').onclick = async () => { try { await api(`/api/admin/drafts/${d.id}/reject`, { method: 'POST', body: { notes: document.getElementById('notes').value } }); location.hash = '#revision'; } catch (e) { fail(e); } };
      document.getElementById('improc').onclick = async () => {
        try {
          const r = await api(`/api/admin/drafts/${d.id}/improcedente`, { method: 'POST', body: { cause: document.getElementById('cause').value, report: document.getElementById('report').value, executed: document.getElementById('executed').value.split('\n').map((x) => x.trim()).filter(Boolean) } });
          location.hash = r.refund ? '#devoluciones?id=' + r.refund.id : '#revision';
        } catch (e) { flash(document.getElementById('imp-msg'), e.message, 'error'); }
      };
    },

    async solicitudes() {
      const rows = await api('/api/admin/requests');
      view.innerHTML = `<h2>Solicitudes y consultas</h2>${table(['Fecha', 'Canal', 'Cliente', 'Área', 'Urgencia', 'Resumen', 'Estado'], rows.map((r) => `<tr><td>${dt(r.created_at)}</td><td>${esc(r.channel)}</td><td>${esc(r.client || '—')}</td><td>${esc(label(r.area))}</td><td>${tag(r.urgency)}</td><td>${esc(r.summary.slice(0, 220))}</td><td><select data-req="${r.id}">${['nueva', 'en_estudio', 'atendida', 'descartada'].map((s) => `<option ${s === r.status ? 'selected' : ''} value="${s}">${label(s)}</option>`).join('')}</select></td></tr>`))}`;
      view.querySelectorAll('[data-req]').forEach((s) => (s.onchange = () => api('/api/admin/requests/' + s.dataset.req, { method: 'PATCH', body: { status: s.value } })));
    },

    async expedientes(params) {
      const id = params.get('id');
      if (!id) {
        const rows = await api('/api/admin/cases');
        view.innerHTML = `<h2>Expedientes digitales</h2>${table(['Código', 'Cliente', 'Asunto', 'Área', 'Abogado', 'Estado'], rows.map((c) => `<tr><td><a href="#expedientes?id=${c.id}">${esc(c.code)}</a></td><td>${esc(c.client)}</td><td>${esc(c.title)}</td><td>${esc(label(c.area))}</td><td>${esc(c.lawyer || '—')}</td><td>${tag(c.status)}</td></tr>`))}`;
        return;
      }
      const d = await api('/api/admin/cases/' + encodeURIComponent(id));
      const c = d.case;
      const rk = d.risk;
      const especialidadesList = isLawyer || isAdmin ? await api('/api/admin/especialidades') : [];
      view.innerHTML = `<p><a href="#expedientes">← Expedientes</a></p><h2>${esc(c.code)} · ${esc(c.title)}</h2><p>Cliente: ${esc(c.client)} (${esc(c.client_email)}) · ${tag(c.status)} · Ubicación: ${c.departamento ? `${esc(c.municipio || 'municipio sin indicar')}, ${esc(c.departamento)}${c.zona ? ' (' + esc(c.zona) + ')' : ''}` : 'sin indicar'}</p>
        ${isAdmin ? `<p class="toolbar" id="asg"><label for="asg-l">Abogada asignada</label><select id="asg-l"><option value="">Sin asignar</option></select><button class="btn sm ghost" id="asg-b" type="button">Asignar</button></p>` : ''}
        <div class="grid c2">
          <section class="card"><h3>Riesgo jurídico ${rk ? `<span class="tag risk-${esc(rk.level)}">${esc(rk.level)}</span>` : ''}</h3>${rk ? `<p>Revisión profesional: <strong>${esc(rk.professional_review)}</strong> · Documento: ${esc(label(rk.document_type))} · Clasificó: ${esc(rk.assessed_by)}</p><ul>${rk.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="help">Sin clasificación.</p>'}
            ${isLawyer || isAdmin ? `<details><summary>Reclasificar riesgo</summary><div id="rk-msg"></div><div class="row"><div><label for="rkl">Nivel</label><select id="rkl"><option>bajo</option><option>medio</option><option>alto</option></select></div><div><label for="rkr">Motivo</label><input id="rkr"></div></div><p><button class="btn sm" id="rk-save">Guardar</button></p></details>` : ''}</section>
          <section class="card"><h3>Especialidad ${d.specialty && d.specialty.label ? `<span class="tag">${esc(d.specialty.label)}</span>` : '<span class="tag">sin asignar</span>'}</h3>
            ${d.specialty ? `<p>Confianza: <strong>${esc(d.specialty.confidence)}</strong>${d.specialty.ambiguous ? ' · <span class="tag risk-medio">pendiente de confirmar</span>' : ''} · Clasificó: ${esc(d.specialty.assessed_by)}</p>
              ${d.specialty.alternatives.length ? `<p class="help">Alternativas: ${d.specialty.alternatives.map((x) => esc(x.label)).join(', ')}</p>` : ''}${d.specialty.reason ? `<p class="help">Motivo: ${esc(d.specialty.reason)}</p>` : ''}` : ''}
            ${isLawyer || isAdmin ? `<details><summary>Confirmar o cambiar especialidad</summary><div id="sp-msg"></div><div class="row"><div><label for="spl">Especialidad</label><select id="spl">${especialidadesList.map((x) => `<option value="${esc(x.key)}" ${d.specialty && d.specialty.specialty === x.key ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select></div><div><label for="spr">Motivo</label><input id="spr"></div></div><p><button class="btn sm" id="sp-save">Guardar</button></p></details>` : ''}
            <div id="guid-box"></div>
            ${isLawyer || isAdmin ? '<p><button class="btn sm ghost" id="strat">Ver análisis del Estratega (interno)</button> <button class="btn sm ghost" id="so">Pedir segunda opinión (interna)</button> <button class="btn sm ghost" id="prb">Análisis de pruebas (interno)</button></p><div id="strat-box"></div><div id="so-box"></div><div id="prb-box"></div>' : ''}</section>
          <section class="card"><h3>Bitácora del Director de Inteligencia Jurídica</h3><ul class="timeline">${(d.director_log || []).map((l) => `<li><time>${dt(l.created_at)} · ${esc(label(l.agent))}</time><strong>${esc(label(l.step))}</strong> <code>${esc(JSON.stringify(l.detail).slice(0, 240))}</code></li>`).join('') || '<li class="help">Sin registros.</li>'}</ul></section>
        </div>
        <div class="grid c2">
          <section class="card"><h3>Estado y seguimiento</h3><div id="st-msg"></div>
            <div class="row"><div><label for="st">Nuevo estado</label><select id="st">${['abierto', 'en_tramite', 'en_espera_cliente', 'radicado', 'cerrado'].map((s) => `<option ${s === c.status ? 'selected' : ''} value="${s}">${label(s)}</option>`).join('')}</select></div><div><label for="stn">Nota al cliente</label><input id="stn"></div></div>
            <p><button class="btn sm" id="st-save">Actualizar y notificar</button></p>
            <label for="pend">Solicitar documentos pendientes</label><input id="pend" placeholder="p. ej. copia de la cédula, historia clínica"><p><button class="btn sm ghost" id="pend-send">Enviar recordatorio</button></p>
            <h3>Agregar término / vencimiento</h3><div class="row"><div><label for="dd">Fecha</label><input type="date" id="dd"></div><div><label for="ddesc">Descripción</label><input id="ddesc"></div><div><label for="dbasis">Fundamento</label><input id="dbasis"></div></div><p><button class="btn sm ghost" id="dl-add">Agregar</button></p>
            <h3>Términos</h3><ul>${d.deadlines.map((x) => `<li>${dt(x.due_date)} — ${esc(x.description)} ${x.basis ? `<span class="help">(${esc(x.basis)})</span>` : ''}</li>`).join('') || '<li class="help">Sin términos.</li>'}</ul>
          </section>
          <section class="card"><h3>Cronología</h3><div class="row"><div><label for="evd">Fecha</label><input type="date" id="evd"></div><div><label for="evt">Actuación</label><input id="evt"></div></div><label class="check"><input type="checkbox" id="evv" checked> Visible para el cliente</label><p><button class="btn sm ghost" id="ev-add">Agregar actuación</button></p>
            <ul class="timeline">${d.events.map((e) => `<li><time>${dt(e.event_date)} · ${esc(label(e.kind))}${e.visible_to_client ? '' : ' · interna'}</time>${esc(e.description)}</li>`).join('')}</ul></section>
        </div>
        <div class="grid c2">
          <section class="card"><h3>Documentos</h3><ul>${d.documents.map((x) => `<li><a href="/api/files/${x.id}">${esc(x.original_name)}</a> ${tag(x.category)} <button class="btn sm ghost" data-read="${x.id}">Datos detectados</button><div id="rd-${x.id}"></div></li>`).join('') || '<li class="help">Sin documentos.</li>'}</ul>
            ${d.delegados && d.delegados.length ? `<h3>Personas de apoyo autorizadas (solo lectura)</h3><ul>${d.delegados.map((x) => `<li>${esc(x.nombre)} (${esc(x.parentesco)}) ${tag(x.status)}</li>`).join('')}</ul>` : ''}
            <h3>Borradores jurídicos</h3><ul>${d.drafts.map((x) => `<li><a href="#revision?id=${x.id}">${esc(x.title)}</a> ${tag(x.status)}</li>`).join('') || '<li class="help">Sin borradores.</li>'}</ul></section>
          <section class="card"><h3>Mensajes con el cliente</h3><div class="chat-log">${d.messages.map((m) => `<div class="msg bot"><strong>${esc(m.sender)}</strong> · <small>${dt(m.created_at)}</small><br>${esc(m.body)}</div>`).join('') || '<p class="help">Sin mensajes.</p>'}</div>
            <form id="mf" class="chat-form"><input id="mb" required placeholder="Responder al cliente" aria-label="Mensaje"><button class="btn" type="submit">Enviar</button></form></section>
        </div>`;
      const post = (p, b) => api(`/api/admin/cases/${c.id}/${p}`, { method: 'POST', body: b }).then(route).catch((e) => flash(document.getElementById('st-msg'), e.message, 'error'));
      document.getElementById('st-save').onclick = () => post('status', { status: document.getElementById('st').value, note: document.getElementById('stn').value });
      document.getElementById('pend-send').onclick = () => post('request-documents', { documents: document.getElementById('pend').value });
      document.getElementById('dl-add').onclick = () => post('deadlines', { due_date: document.getElementById('dd').value, description: document.getElementById('ddesc').value, basis: document.getElementById('dbasis').value });
      document.getElementById('ev-add').onclick = () => post('events', { date: document.getElementById('evd').value, description: document.getElementById('evt').value, visible: document.getElementById('evv').checked });
      document.getElementById('mf').onsubmit = (e) => { e.preventDefault(); post('messages', { body: document.getElementById('mb').value }); };
      const spb = document.getElementById('sp-save');
      if (spb) spb.onclick = () => api(`/api/admin/cases/${c.id}/specialty`, { method: 'POST', body: { specialty: document.getElementById('spl').value, reason: document.getElementById('spr').value } }).then(route).catch((e) => flash(document.getElementById('sp-msg'), e.message, 'error'));
      const gb = document.getElementById('guid-box');
      api(`/api/admin/cases/${c.id}/orientacion`).then((g) => {
        if (!g || g.disponible === false) return;
        gb.innerHTML = `<details><summary>Orientación entregada al cliente (${esc(g.tema_label)}) ${tag(g.status)}</summary><ol>${g.pasos.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
          <p class="help">Fuentes: ${g.fuentes.map((f) => esc(f.referencia)).join('; ')}</p>${g.revisada_por ? `<p class="help">Revisada por ${esc(g.revisada_por)} el ${dt(g.revisada_en)}. ${esc(g.notas_abogada || '')}</p>` : ''}
          ${isLawyer ? `<div id="gr-msg"></div><label for="grn">Nota para el cliente (opcional)</label><textarea id="grn"></textarea><p><button class="btn sm" id="gr-ok">Marcar orientación como revisada</button></p>` : ''}</details>`;
        const ok = document.getElementById('gr-ok');
        if (ok) ok.onclick = () => api(`/api/admin/cases/${c.id}/orientacion/review`, { method: 'POST', body: { notes: document.getElementById('grn').value } }).then(route).catch((e) => flash(document.getElementById('gr-msg'), e.message, 'error'));
      }).catch(() => {});
      const sb = document.getElementById('strat');
      if (sb) sb.onclick = async () => {
        const e = await api(`/api/admin/cases/${c.id}/estrategia`);
        document.getElementById('strat-box').innerHTML = `<div class="alert info">${esc(e.nota)}</div><p><strong>${esc(e.recomendacion_preliminar)}</strong></p>
          ${table(['#', 'Ruta', 'Ventajas', 'Desventajas', 'Tiempo', 'Costo'], e.rutas.map((r) => `<tr><td>${r.orden}</td><td>${esc(r.nombre)}</td><td>${esc(r.ventajas)}</td><td>${esc(r.desventajas)}</td><td>${esc(r.tiempo)}</td><td>${esc(r.costo)}</td></tr>`))}
          <h4>Escenarios (simulador)</h4>${e.rutas.map((r) => `<details><summary>${esc(r.nombre)}</summary><ul><li>Si sale bien: ${esc(r.escenarios.si_favorable)}</li><li>Si no sale bien: ${esc(r.escenarios.si_desfavorable)}</li>${r.escenarios.si_no_responden ? `<li>Si no responden: ${esc(r.escenarios.si_no_responden)}</li>` : ''}<li>${esc(r.escenarios.riesgo_de_esperar)}</li></ul><p class="help">${esc(r.escenarios.aviso)}</p></details>`).join('')}
          ${e.alertas.length ? `<h4>Alertas</h4><ul>${e.alertas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${e.preguntas_para_abogada.length ? `<h4>Preguntas</h4><ul>${e.preguntas_para_abogada.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}`;
      };
      const so = document.getElementById('so');
      if (so) so.onclick = async () => {
        const r = await api(`/api/admin/cases/${c.id}/segunda-opinion`);
        document.getElementById('so-box').innerHTML = `<div class="alert info">${esc(r.nota)}</div>${r.discrepancias.length
          ? `<ul>${r.discrepancias.map((x) => `<li>${tag(x.nivel)} ${esc(x.hallazgo)} <span class="help">${esc(x.sugerencia)}</span></li>`).join('')}</ul>` : '<p>Sin discrepancias detectadas.</p>'}`;
      };
      const asg = document.getElementById('asg-b');
      if (asg) {
        const ls = (await api('/api/admin/users')).filter((u) => u.role === 'lawyer' && u.active);
        document.getElementById('asg-l').innerHTML = '<option value="">Sin asignar</option>' + ls.map((l) => `<option value="${l.id}" ${l.id === c.lawyer_id ? 'selected' : ''}>${esc(l.full_name)} (${l.casos_activos} casos activos)</option>`).join('');
        asg.onclick = () => post('assign', { lawyer_id: Number(document.getElementById('asg-l').value) });
      }
      const prb = document.getElementById('prb');
      if (prb) prb.onclick = async () => {
        const r = await api(`/api/admin/cases/${c.id}/pruebas`);
        const docs = (xs) => (xs.length ? ` <span class="help">(${xs.map(esc).join(', ')})</span>` : '');
        document.getElementById('prb-box').innerHTML = `<div class="alert info">${esc(r.nota)}</div><p><strong>${esc(r.resumen)}</strong></p>
          <h4>Pruebas sugeridas${r.tema ? ' — ' + esc(r.tema) : ''}</h4><ul>${r.pruebas_sugeridas.map((p) => `<li>${tag(p.estado)} ${esc(p.prueba)}${docs(p.documentos)}</li>`).join('') || '<li class="help">Sin especialidad asignada.</li>'}</ul>
          <h4>Hechos del relato</h4><ol>${r.hechos.map((h) => `<li>${tag(h.soporte)} ${esc(h.hecho)}${docs(h.documentos)}</li>`).join('')}</ol>
          ${r.pendientes_para_pedir.length ? `<p><button class="btn sm" id="prb-ask">Pedir al cliente las pruebas pendientes</button></p>` : ''}`;
        const ask = document.getElementById('prb-ask');
        if (ask) ask.onclick = () => post('request-documents', { documents: r.pendientes_para_pedir.join('; ') });
      };
      view.querySelectorAll('[data-read]').forEach((b) => { b.onclick = async () => {
        const id = b.dataset.read; const box = document.getElementById('rd-' + id);
        let r = await api(`/api/documents/${id}/lectura`);
        if (r.method === 'pendiente' || r.method === 'error') r = await api(`/api/admin/documents/${id}/lectura`, { method: 'POST' });
        const li = (t, xs) => xs && xs.length ? `<li><strong>${t}:</strong> ${xs.map(esc).join('; ')}</li>` : '';
        box.innerHTML = r.nota && !r.fechas ? `<p class="help">${esc(r.nota)}</p>` : `<ul class="help">
          ${li('Fechas', r.fechas.map((f) => f.fecha))}${li('Posibles vencimientos (confirmar antes de registrar)', r.posibles_vencimientos.map((f) => `${f.fecha} — ${f.contexto}`))}
          ${li('Radicados', r.radicados)}${li('Valores', r.valores)}${li('Identificaciones', r.identificaciones)}${li('Entidades', r.entidades)}${li('Términos mencionados', r.terminos_mencionados)}</ul>`;
      }; });
      const rks = document.getElementById('rk-save');
      if (rks) rks.onclick = () => api(`/api/admin/cases/${c.id}/risk`, { method: 'POST', body: { level: document.getElementById('rkl').value, reason: document.getElementById('rkr').value } }).then(route).catch((e) => flash(document.getElementById('rk-msg'), e.message, 'error'));
    },

    async catalogo() {
      const rows = await api('/api/admin/catalog');
      const field = (s, k, lbl, type = 'textarea') => type === 'textarea' ? `<label>${lbl}</label><textarea name="${k}" ${isAdmin ? '' : 'readonly'}>${esc(s[k] ?? '')}</textarea>` : `<div><label>${lbl}</label><input name="${k}" type="${type}" value="${esc(s[k] ?? '')}" ${isAdmin ? '' : 'readonly'} ${type === 'number' ? 'min="1" placeholder="Por configurar"' : ''}></div>`;
      view.innerHTML = `<h2>Catálogo de documentos por niveles</h2><div id="cat-msg"></div>
        <div class="alert info">Los precios vacíos se muestran como "por configurar" y ese nivel no se puede contratar. Solo la administración fija tarifas; cada cambio queda en la auditoría. Las contrataciones ya aceptadas conservan su precio.</div>
        ${rows.map((s) => `<details class="card"><summary><strong>${esc(s.name)}</strong> · Niveles ${esc(s.levels)} · N1 ${s.price_level1 ? cop(s.price_level1) : '—'} · N2 ${s.price_level2 ? cop(s.price_level2) : '—'} · N3 ${s.price_level3 ? cop(s.price_level3) : 'cotización'} ${s.active ? '' : tag('inactivo')}</summary>
          <form data-cat="${s.id}">${field(s, 'name', 'Nombre', 'text')}${field(s, 'description', 'Descripción')}${field(s, 'scope', 'Alcance')}${field(s, 'requirements', 'Requisitos')}
          <div class="row">${field(s, 'levels', 'Niveles ofrecidos (p. ej. 1,2,3)', 'text')}${field(s, 'estimated_time', 'Tiempo estimado', 'text')}</div>
          <div class="row">${field(s, 'price_level1', 'Precio Nivel 1 — elaboración digital (COP)', 'number')}${field(s, 'price_level2', 'Precio Nivel 2 — revisión profesional (COP)', 'number')}${field(s, 'price_level3', 'Precio Nivel 3 — integral (vacío = cotización individual)', 'number')}</div>
          ${field(s, 'exclusions', 'Exclusiones')}${field(s, 'payment_terms', 'Condiciones de pago')}${field(s, 'correction_terms', 'Condiciones de corrección')}${field(s, 'refund_policy', 'Política de devolución')}
          <label>Desglose del valor del trabajo (JSON, p. ej. [{"actividad":"Estudio jurídico","porcentaje":30}]). Vacío = nada descontable en devoluciones.</label><textarea name="work_breakdown" ${isAdmin ? '' : 'readonly'}>${esc(s.work_breakdown)}</textarea>
          ${isAdmin ? `<label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Activo</label><p><button class="btn sm">Guardar</button></p>` : ''}</form></details>`).join('')}`;
      const msg = document.getElementById('cat-msg');
      view.querySelectorAll('[data-cat]').forEach((f) => (f.onsubmit = (e) => {
        e.preventDefault(); const b = formData(f); b.active = f.querySelector('[name=active]').checked;
        api('/api/admin/catalog/' + f.dataset.cat, { method: 'PUT', body: b }).then(() => { flash(msg, 'Guardado.', 'ok'); window.scrollTo(0, 0); }, (er) => { flash(msg, er.message, 'error'); window.scrollTo(0, 0); });
      }));
    },

    async contrataciones() {
      const rows = await api('/api/admin/contracts');
      const canQuote = ['admin', 'sales'].includes(user.role);
      view.innerHTML = `<h2>Contrataciones</h2><div id="ct-msg"></div>${table(['Número', 'Cliente', 'Documento', 'Nivel', 'Riesgo', '#Precio', 'Estado', 'Aceptada', ''], rows.map((k) => `<tr><td>${esc(k.number)}</td><td>${esc(k.client)}</td><td>${esc(k.service_name)}</td><td>${k.level}</td><td><span class="tag risk-${esc(k.risk_level)}">${esc(k.risk_level)}</span></td><td class="num">${k.price_cop ? cop(k.price_cop) : '—'}</td><td>${tag(k.status)}</td><td>${dt(k.accepted_at)}</td>
        <td>${canQuote && k.status === 'cotizacion_pendiente' ? `<input type="number" min="1" id="q${k.id}" placeholder="Valor COP" aria-label="Valor de la cotización"><button class="btn sm" data-q="${k.id}">Enviar cotización</button>` : k.draft_id && user.role !== 'sales' ? `<a href="#revision?id=${k.draft_id}">Documento</a>` : ''}</td></tr>`))}`;
      view.querySelectorAll('[data-q]').forEach((b) => (b.onclick = () => api(`/api/admin/contracts/${b.dataset.q}/quote`, { method: 'POST', body: { price_cop: document.getElementById('q' + b.dataset.q).value } }).then(route).catch((e) => flash(document.getElementById('ct-msg'), e.message, 'error'))));
    },

    async devoluciones(params) {
      const id = params.get('id');
      if (!id) {
        const rows = await api('/api/admin/refunds');
        view.innerHTML = `<h2>Improcedencia y devoluciones</h2><div class="alert info">Ninguna devolución se ejecuta sin el informe de la abogada, la decisión libre del cliente y la autorización de la administración. Mientras la pasarela sea simulada, el reintegro se registra con un comprobante interno marcado como SIMULADO.</div>
          ${table(['Número', 'Cliente', 'Contratación', 'Origen', 'Causa', '#Pagado', '#A devolver', 'Elección', 'Estado', ''], rows.map((r) => `<tr><td>${esc(r.number)}</td><td>${esc(r.client)}</td><td>${esc(r.contract_number)}</td><td>${esc(r.origin)}</td><td>${esc(label(r.cause || 'por clasificar'))}</td><td class="num">${cop(r.price_paid)}</td><td class="num">${r.amount_refund != null ? cop(r.amount_refund) : '—'}</td><td>${esc(label(r.client_choice || ''))}</td><td>${tag(r.status)}</td><td><a class="btn sm" href="#devoluciones?id=${r.id}">Abrir</a></td></tr>`))}`;
        return;
      }
      const r = await api('/api/admin/refunds/' + encodeURIComponent(id));
      view.innerHTML = `<p><a href="#devoluciones">← Devoluciones</a></p><h2>Devolución ${esc(r.number)} ${tag(r.status)}</h2><div id="rf-msg"></div>
        <section class="card"><dl><dt>Contratación</dt><dd>${esc(r.contract_number)} · ${esc(r.service_name)}</dd><dt>Precio pagado</dt><dd>${cop(r.price_paid)}</dd>
          ${r.client_reason ? `<dt>Motivo del cliente</dt><dd>${esc(r.client_reason)}</dd>` : ''}<dt>Causa</dt><dd>${esc(r.cause_label || 'Por clasificar')}</dd><dt>Informe de la abogada</dt><dd>${esc(r.lawyer_report || '—')}</dd>
          <dt>Actividades ejecutadas</dt><dd>${esc(r.activities.join(', ') || '—')}</dd><dt>Descuentos aplicados</dt><dd>${(r.deductions.items || []).map((x) => `${esc(x.actividad)} (${x.porcentaje} %): ${cop(x.valor)}`).join('<br>') || 'Ninguno'}</dd>
          ${(r.deductions.notes || []).map((n) => `<dd class="help">${esc(n)}</dd>`).join('')}<dt>Valor a devolver</dt><dd><strong>${r.amount_refund != null ? cop(r.amount_refund) : '—'}</strong></dd>
          <dt>Alternativas ofrecidas</dt><dd>${r.alternatives.map((a) => esc(a.label)).join(' · ') || '—'}</dd><dt>Decisión del cliente</dt><dd>${r.client_decided_at ? (r.client_accepted ? esc(label(r.client_choice)) : 'Rechazó la propuesta') + ' · ' + dt(r.client_decided_at) : 'Pendiente'}</dd>
          <dt>Autorización</dt><dd>${r.approved_at ? dt(r.approved_at) : 'Pendiente'}</dd><dt>Procesada</dt><dd>${r.processed_at ? dt(r.processed_at) + ' · Comprobante ' + esc(r.receipt) : 'Pendiente'}</dd></dl></section>
        ${isLawyer && ['abierta', 'propuesta'].includes(r.status) ? `<section class="card"><h3>Informe y propuesta (abogada)</h3>
          <label for="cause">Causa</label><select id="cause">${['no_iniciado', 'improcedente_tras_estudio', 'error_plataforma', 'error_profesional', 'informacion_cliente', 'resultado_autoridad'].map((c) => `<option value="${c}" ${c === r.cause ? 'selected' : ''}>${label(c)}</option>`).join('')}</select>
          <label for="report">Informe</label><textarea id="report">${esc(r.lawyer_report || '')}</textarea><label for="executed">Actividades realizadas (una por línea)</label><textarea id="executed">${esc(r.activities.join('\n'))}</textarea>
          <p><button class="btn" id="propose">Registrar propuesta</button></p></section>` : ''}
        ${isAdmin && r.status === 'decidida_cliente' ? '<p><button class="btn ok" id="authorize">Autorizar</button></p>' : ''}
        ${isAdmin && r.status === 'autorizada' ? '<div class="card"><label for="receipt">Comprobante de la pasarela (vacío = registro SIMULADO)</label><input id="receipt"><p><button class="btn ok" id="process">Registrar reintegro</button></p></div>' : ''}`;
      const m = document.getElementById('rf-msg');
      const act = (path, body) => api(`/api/admin/refunds/${r.id}/${path}`, { method: 'POST', body }).then(route).catch((e) => flash(m, e.message, 'error'));
      const pb = document.getElementById('propose'); if (pb) pb.onclick = () => act('propose', { cause: document.getElementById('cause').value, report: document.getElementById('report').value, executed: document.getElementById('executed').value.split('\n').map((x) => x.trim()).filter(Boolean) });
      const ab = document.getElementById('authorize'); if (ab) ab.onclick = () => act('authorize');
      const xb = document.getElementById('process'); if (xb) xb.onclick = () => act('process', { receipt: document.getElementById('receipt').value });
    },

    async usuarios() {
      const [rows, pm] = await Promise.all([api('/api/admin/users'), api('/api/admin/permisos')]);
      view.innerHTML = `<h2>Usuarios internos, roles y permisos</h2><div id="us-msg"></div>
        ${table(['Nombre', 'Correo', 'Rol', 'Estado', 'Segundo factor', '#Casos activos', 'Último ingreso', ''], rows.map((u) => `<tr><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td>
          <td>${u.role === 'lawyer' || u.id === user.id ? esc(ROLE[u.role] || u.role) : `<label class="skip" for="rl-${u.id}">Rol de ${esc(u.full_name)}</label><select id="rl-${u.id}" data-role="${u.id}">${['assistant', 'sales', 'contador', 'admin'].map((r) => `<option value="${r}" ${r === u.role ? 'selected' : ''}>${ROLE[r]}</option>`).join('')}</select>`}</td>
          <td>${u.active ? 'Activo' : 'Inactivo'}${u.locked_until ? `<br><span class="help">Bloqueo temporal</span> <button class="btn sm ghost" data-unlock="${u.id}">Desbloquear</button>` : ''}</td>
          <td>${u.totp_enabled ? `Activo${u.id !== user.id ? ` <button class="btn sm ghost" data-tfa="${u.id}">Restablecer</button>` : ''}` : 'No activo'}</td><td class="num">${u.casos_activos}</td><td>${u.last_login_at ? dt(u.last_login_at) : '—'}</td>
          <td>${u.id !== user.id ? `<button class="btn sm ghost" data-act="${u.id}:${u.active ? 0 : 1}">${u.active ? 'Desactivar' : 'Activar'}</button>` : ''} ${u.active ? `<button class="btn sm ghost" data-reset="${u.id}">Enviar enlace de nueva contraseña</button>` : ''}</td></tr>`))}
        <form class="card" id="nu"><h3>Crear cuenta de asistente, área comercial o administración</h3><div class="row"><div><label for="nu-n">Nombre</label><input id="nu-n" name="full_name" required></div><div><label for="nu-e">Correo</label><input id="nu-e" name="email" type="email" required></div>
          <div><label for="nu-r">Rol</label><select id="nu-r" name="role"><option value="assistant">Asistente</option><option value="sales">Área comercial</option><option value="contador">Contador (solo área financiera)</option><option value="admin">Administración</option></select></div><div><label for="nu-p">Contraseña inicial</label><input id="nu-p" name="password" type="password" required></div></div>
          <p class="help">Las abogadas se registran en Configuración (con tarjeta profesional y agenda).</p><p><button class="btn sm">Crear</button></p></form>
        <section class="card"><h3>Permisos configurables</h3><div id="pm-msg"></div>
          <p class="help">Estos permisos amplían el acceso de consulta de un rol, o restringen a las abogadas a sus casos. Cada cambio queda en la auditoría.</p>
          ${Object.entries(pm.catalogo).map(([k, v]) => `<label class="check"><input type="checkbox" data-perm="${esc(k)}" ${pm.permisos[k] ? 'checked' : ''}> ${esc(v.label)}</label>`).join('')}
          <h4>Reglas fijas (no configurables)</h4><ul>${pm.fijas.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></section>`;
      const m = document.getElementById('us-msg');
      view.querySelectorAll('[data-act]').forEach((b) => (b.onclick = () => { const [id, on] = b.dataset.act.split(':'); api(`/api/admin/users/${id}/active`, { method: 'POST', body: { active: on === '1' } }).then(route).catch((e) => flash(m, e.message, 'error')); }));
      view.querySelectorAll('[data-tfa]').forEach((b) => (b.onclick = () => api(`/api/admin/users/${b.dataset.tfa}/segundo-factor/restablecer`, { method: 'POST' }).then(route).catch((e) => flash(m, e.message, 'error'))));
      view.querySelectorAll('[data-unlock]').forEach((b) => (b.onclick = () => api(`/api/admin/users/${b.dataset.unlock}/desbloquear`, { method: 'POST' }).then(route).catch((e) => flash(m, e.message, 'error'))));
      view.querySelectorAll('[data-reset]').forEach((b) => (b.onclick = () => api(`/api/admin/users/${b.dataset.reset}/reset`, { method: 'POST' }).then((r) => flash(m, r.mensaje, 'ok')).catch((e) => flash(m, e.message, 'error'))));
      view.querySelectorAll('[data-role]').forEach((sel) => (sel.onchange = () => api(`/api/admin/users/${sel.dataset.role}`, { method: 'PUT', body: { role: sel.value } }).then(() => flash(m, 'Rol actualizado. La persona debe iniciar sesión de nuevo.', 'ok')).catch((e) => { flash(m, e.message, 'error'); route(); })));
      view.querySelectorAll('[data-perm]').forEach((cb) => (cb.onchange = () => api('/api/admin/permisos', { method: 'PUT', body: { [cb.dataset.perm]: cb.checked } }).then(() => flash(document.getElementById('pm-msg'), 'Permiso actualizado.', 'ok')).catch((e) => { cb.checked = !cb.checked; flash(document.getElementById('pm-msg'), e.message, 'error'); })));
      const f = document.getElementById('nu'); f.onsubmit = (e) => { e.preventDefault(); api('/api/admin/users', { method: 'POST', body: formData(f) }).then(route).catch((er) => flash(m, er.message, 'error')); };
    },

    async seguimiento() {
      const p = await api('/api/admin/seguimiento');
      const link = (id, code) => `<a href="#expedientes?id=${id}">${esc(code)}</a>`;
      view.innerHTML = `<h2>Seguimiento de casos</h2><p class="help">Agente de seguimiento (32): avisa una sola vez por motivo a la abogada y, cuando corresponde, al cliente. Se ejecuta cada 6 horas.</p>
        <section class="card"><h3>Vencimientos en los próximos 5 días</h3>${table(['Fecha', 'Expediente', 'Descripción', '#Faltan (días)'], p.vencimientos.map((v) => `<tr><td>${dt(v.due_date)}</td><td>${link(v.case_id, v.code)}</td><td>${esc(v.description)}</td><td class="num">${v.faltan}</td></tr>`))}</section>
        <section class="card"><h3>Casos sin movimiento (${p.dias_sin_movimiento} días o más)</h3>${table(['Expediente', 'Asunto', 'Abogada', 'Última actuación', '#Días'], p.sin_movimiento.map((c) => `<tr><td>${link(c.id, c.code)}</td><td>${esc(c.title)}</td><td>${esc(c.abogada || 'Sin asignar')}</td><td>${dt(c.ultimo)}</td><td class="num">${c.dias ?? '—'}</td></tr>`))}</section>
        <section class="card"><h3>Documentos con más de 3 días en revisión</h3>${table(['Documento', 'Expediente', 'Creado'], p.revision_atrasada.map((r) => `<tr><td><a href="#revision?id=${r.id}">${esc(r.title)}</a></td><td>${link(r.case_id, r.code)}</td><td>${dt(r.created_at)}</td></tr>`))}</section>
        <section class="card"><h3>Esperando información del cliente (más de 7 días)</h3>${table(['Expediente', 'Desde'], p.esperando_cliente.map((c) => `<tr><td>${link(c.id, c.code)}</td><td>${dt(c.desde)}</td></tr>`))}</section>`;
    },

    async calidad() {
      const [q, users] = await Promise.all([api('/api/admin/calidad'), isAdmin ? api('/api/admin/users') : Promise.resolve([])]);
      const r = q.resumen;
      view.innerHTML = `<h2>Calidad y experiencia</h2><div id="q-msg"></div>
        <div class="grid c4"><div class="kpi"><div class="v">${r.promedio ?? '—'}</div><div class="l">Promedio (1 a 5)</div></div><div class="kpi"><div class="v">${r.respuestas}</div><div class="l">Encuestas respondidas</div></div>
          <div class="kpi"><div class="v">${r.satisfechos ?? 0}</div><div class="l">Satisfechos (4 y 5)</div></div><div class="kpi"><div class="v">${r.insatisfechos ?? 0}</div><div class="l">Insatisfechos (1 y 2)</div></div></div>
        <div class="grid c2"><section class="card"><h3>Por abogada</h3>${table(['Abogada', '#Respuestas', '#Promedio'], q.por_abogada.map((x) => `<tr><td>${esc(x.abogada)}</td><td class="num">${x.respuestas}</td><td class="num">${x.promedio}</td></tr>`))}</section>
          <section class="card"><h3>Por área</h3>${table(['Área', '#Respuestas', '#Promedio'], q.por_area.map((x) => `<tr><td>${esc(label(x.area))}</td><td class="num">${x.respuestas}</td><td class="num">${x.promedio}</td></tr>`))}</section></div>
        <section class="card"><h3>Comentarios recientes</h3>${table(['Fecha', 'Expediente', '#Calificación', 'Comentario'], q.comentarios.map((x) => `<tr><td>${dt(x.created_at)}</td><td>${esc(x.code || '—')}</td><td class="num">${x.score}</td><td>${esc(x.comment)}</td></tr>`))}</section>
        <section class="card"><h3>Acciones de mejora</h3><p class="help">Las calificaciones de 1 o 2 abren una acción automáticamente.</p>
          ${table(['Origen', 'Expediente', 'Descripción', 'Responsable', 'Estado', 'Resultado', ''], q.mejoras.map((m) => `<tr><td>${esc(m.source)}</td><td>${esc(m.code || '—')}</td><td>${esc(m.description)}</td><td>${esc(m.responsable_nombre || '—')}</td><td>${tag(m.status)}</td><td>${esc(m.result || '')}</td>
            <td>${isAdmin && m.status !== 'cerrada' ? `<details><summary>Actualizar</summary><form data-mej="${m.id}"><label>Responsable</label><select name="responsible_id"><option value="">—</option>${users.filter((u) => u.active).map((u) => `<option value="${u.id}" ${u.id === m.responsible_id ? 'selected' : ''}>${esc(u.full_name)}</option>`).join('')}</select>
              <label>Estado</label><select name="status"><option value="abierta">Abierta</option><option value="en_curso" ${m.status === 'en_curso' ? 'selected' : ''}>En curso</option><option value="cerrada">Cerrada</option></select><label>Resultado</label><textarea name="result">${esc(m.result || '')}</textarea><p><button class="btn sm">Guardar</button></p></form></details>` : ''}</td></tr>`))}
          ${isAdmin ? `<form id="nm"><h4>Nueva acción de mejora</h4><label for="nm-d">Descripción</label><textarea id="nm-d" name="description" required minlength="10"></textarea><label for="nm-s">Origen</label><select id="nm-s" name="source"><option value="interna">Interna</option><option value="queja">Queja de un cliente</option></select><p><button class="btn sm">Crear</button></p></form>` : ''}</section>`;
      const msg = document.getElementById('q-msg');
      view.querySelectorAll('[data-mej]').forEach((f) => (f.onsubmit = (e) => { e.preventDefault(); const b = formData(f); b.responsible_id = b.responsible_id ? Number(b.responsible_id) : null; api('/api/admin/mejoras/' + f.dataset.mej, { method: 'PUT', body: b }).then(route).catch((er) => flash(msg, er.message, 'error')); }));
      const nm = document.getElementById('nm'); if (nm) nm.onsubmit = (e) => { e.preventDefault(); api('/api/admin/mejoras', { method: 'POST', body: formData(nm) }).then(route).catch((er) => flash(msg, er.message, 'error')); };
    },

    async propuestas() {
      const [rows, clients, catalog, plans] = await Promise.all([api('/api/admin/propuestas'), api('/api/admin/clients'), api('/api/admin/catalog'), api('/api/admin/plans')]);
      const opts = [];
      for (const s of catalog.filter((x) => x.active)) for (const n of String(s.levels || '').split(',').map(Number).filter(Boolean)) {
        const p = s['price_level' + n];
        opts.push(p ? `<option value="servicio:${s.id}:${n}">${esc(s.name)} — Nivel ${n} — ${cop(p)}</option>` : `<option disabled>${esc(s.name)} — Nivel ${n} — por configurar</option>`);
      }
      for (const p of plans.filter((x) => x.active)) opts.push(`<option value="plan:${p.id}">${esc(p.name)} — ${cop(p.price_cop)} (${esc(p.period)})</option>`);
      view.innerHTML = `<h2>Propuestas comerciales</h2><div id="pp-msg"></div>
        <p class="help">Agente comercial (33). Los precios se toman del catálogo y de los planes que fija la administración; lo que esté "por configurar" no se puede proponer. Aceptar una propuesta no genera cobros: después se crea la contratación o el cobro.</p>
        ${table(['Número', 'Cliente', 'Título', '#Total', 'Vigencia', 'Estado', ''], rows.map((p) => `<tr><td>${esc(p.number)}</td><td>${esc(p.cliente)}</td><td>${esc(p.title)}</td><td class="num">${cop(p.total_cop)}</td><td>${dt(p.valid_until)}</td><td>${tag(p.status)}</td><td>${p.status === 'borrador' ? `<button class="btn sm" data-send="${p.id}">Enviar al cliente</button>` : ''}</td></tr>`))}
        <form class="card" id="pf"><h3>Nueva propuesta</h3>
          <div class="row"><div><label for="pf-c">Cliente</label><select id="pf-c" name="client_id" required>${clients.map((c) => `<option value="${c.id}">${esc(c.full_name)} (${esc(c.email)})</option>`).join('')}</select></div>
          <div><label for="pf-v">Vigencia (días)</label><input id="pf-v" name="validity_days" type="number" min="1" max="90" value="15"></div></div>
          <label for="pf-t">Título</label><input id="pf-t" name="title" maxlength="200" value="Propuesta de servicios jurídicos">
          <label for="pf-i">Servicios (mantenga Ctrl o Cmd para elegir varios)</label><select id="pf-i" multiple size="8" required>${opts.join('')}</select>
          <label for="pf-n">Notas para el cliente</label><textarea id="pf-n" name="notes" maxlength="2000"></textarea>
          <p><button class="btn sm">Guardar como borrador</button></p></form>`;
      const msg = document.getElementById('pp-msg');
      view.querySelectorAll('[data-send]').forEach((b) => (b.onclick = () => api(`/api/admin/propuestas/${b.dataset.send}/send`, { method: 'POST' }).then(route).catch((e) => flash(msg, e.message, 'error'))));
      const f = document.getElementById('pf');
      f.onsubmit = (e) => {
        e.preventDefault();
        const items = [...document.getElementById('pf-i').selectedOptions].map((o) => { const [tipo, id, nivel] = o.value.split(':'); return { tipo, id: Number(id), nivel: Number(nivel) }; });
        api('/api/admin/propuestas', { method: 'POST', body: { ...formData(f), client_id: Number(f.client_id.value), items } }).then(route).catch((er) => flash(msg, er.message, 'error'));
      };
    },

    async clientes() {
      const rows = await api('/api/admin/clients');
      view.innerHTML = `<h2>Clientes</h2>${table(['Nombre', 'Correo', 'Teléfono', 'Documento', 'Tipo', '#Expedientes', 'Registro'], rows.map((u) => `<tr><td>${esc(u.full_name)}</td><td>${esc(u.email)}</td><td>${esc(u.phone || '')}</td><td>${esc((u.doc_type || '') + ' ' + (u.doc_number || ''))}</td><td>${u.is_company ? 'Empresa' : 'Persona'}</td><td class="num">${u.casos}</td><td>${dt(u.created_at)}</td></tr>`))}`;
    },

    async citas() {
      const rows = await api('/api/admin/appointments');
      view.innerHTML = `<h2>Agenda del bufete</h2><p class="help">Integración con Google Calendar y Meet: modo simulado hasta configurar las credenciales.</p>${table(['Fecha', 'Cliente', 'Abogado', 'Motivo', 'Estado', 'Enlace', ''], rows.map((a) => `<tr><td>${dt(a.start_at)}</td><td>${esc(a.client)}</td><td>${esc(a.lawyer)}</td><td>${esc(a.reason)}</td><td>${tag(a.status)}</td><td>${a.meet_link ? `<a href="${esc(a.meet_link)}" target="_blank" rel="noopener">Meet</a>` : ''}</td><td>${a.status === 'programada' ? `<button class="btn sm danger" data-c="${a.id}">Cancelar</button>` : ''}</td></tr>`))}`;
      view.querySelectorAll('[data-c]').forEach((b) => (b.onclick = async () => { await api('/api/admin/appointments/' + b.dataset.c, { method: 'DELETE' }); route(); }));
    },

    async pagos() {
      const [rows, clients] = await Promise.all([api('/api/admin/orders'), api('/api/admin/clients')]);
      view.innerHTML = `<h2>Pagos, cotizaciones y cuentas por cobrar</h2>
        <form class="card" id="of"><h3>Crear cobro u orden de servicio</h3><div id="of-msg"></div><div class="row">
          <div><label for="oc">Cliente</label><select id="oc" name="client_id">${clients.map((c) => `<option value="${c.id}">${esc(c.full_name)}</option>`).join('')}</select></div>
          <div><label for="ocn">Concepto (honorarios u otro)</label><input id="ocn" name="concept" required></div>
          <div><label for="oa">Valor (COP)</label><input id="oa" name="amount_cop" type="number" min="1" required></div></div>
          <p><button class="btn" type="submit">Crear y notificar al cliente</button></p></form>
        ${table(['Referencia', 'Cliente', 'Concepto', '#Valor', 'Estado', 'Pagada', 'Factura', ''], rows.map((o) => `<tr><td>${esc(o.reference)}</td><td>${esc(o.client)}</td><td>${esc(o.concept)}</td><td class="num">${cop(o.amount_cop)}</td><td>${tag(o.status)}</td><td>${dt(o.paid_at)}</td><td>${esc(o.invoice_number || '')}</td><td>${user.role === 'admin' && o.status !== 'pagada' && o.status !== 'anulada' ? `<button class="btn sm ghost" data-v="${o.id}">Anular</button>` : ''}</td></tr>`))}`;
      const f = document.getElementById('of');
      f.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/admin/orders', { method: 'POST', body: formData(f) }); route(); } catch (err) { flash(document.getElementById('of-msg'), err.message, 'error'); } };
      view.querySelectorAll('[data-v]').forEach((b) => (b.onclick = async () => { await api(`/api/admin/orders/${b.dataset.v}/void`, { method: 'POST' }); route(); }));
    },

    async dialogo() {
      const rows = await api('/api/admin/conciliations');
      view.innerHTML = `<h2>Centro de diálogo y acuerdos</h2>
        <div class="alert warn">Conciliación extrajudicial en derecho (Ley 2220 de 2022): solo la adelantan conciliadores habilitados en centros autorizados. Mientras el bufete no tenga esa autorización, este módulo gestiona diálogo facilitado, acuerdos privados y contratos de transacción, o la remisión a un centro autorizado.</div>
        ${rows.map((k) => `<section class="card"><h3>${esc(k.subject)}</h3><p>${esc(k.client)} ↔ ${esc(k.counterpart_name)} (${esc(k.counterpart_email || '')} ${esc(k.counterpart_phone || '')}) · ${esc(label(k.modality))} · ${tag(k.status)}</p>
          <p>${esc(k.facts)}</p>${k.proposal ? `<p><strong>Propuesta:</strong> ${esc(k.proposal)}</p>` : ''}
          <div class="toolbar"><button class="btn sm" data-inv="${k.id}">Aprobar y enviar invitación</button>
          <input type="datetime-local" id="dt${k.id}" aria-label="Fecha de reunión"><button class="btn sm ghost" data-sch="${k.id}">Programar reunión</button>
          ${k.meet_link ? `<a href="${esc(k.meet_link)}" target="_blank" rel="noopener">Enlace</a>` : ''}</div>
          <details><summary>Generar acuerdo</summary><form data-agr="${k.id}">
            <div class="row"><div><label>Parte A (nombre e identificación)</label><input name="parte_a"></div><div><label>Parte B</label><input name="parte_b" value="${esc(k.counterpart_name)}"></div></div>
            <label>Objeto</label><textarea name="objeto"></textarea><label>Obligaciones</label><textarea name="obligaciones"></textarea><label>Pago</label><input name="pago">
            <p><button class="btn sm" type="submit">Generar borrador para revisión</button></p></form></details></section>`).join('') || '<p class="help">Sin solicitudes.</p>'}`;
      view.querySelectorAll('[data-inv]').forEach((b) => (b.onclick = async () => { await api(`/api/admin/conciliations/${b.dataset.inv}/invite`, { method: 'POST' }); route(); }));
      view.querySelectorAll('[data-sch]').forEach((b) => (b.onclick = async () => { const v = document.getElementById('dt' + b.dataset.sch).value; if (!v) return; await api(`/api/admin/conciliations/${b.dataset.sch}/schedule`, { method: 'POST', body: { start_at: v + ':00-05:00' } }); route(); }));
      view.querySelectorAll('[data-agr]').forEach((f) => (f.onsubmit = async (e) => { e.preventDefault(); const r = await api(`/api/admin/conciliations/${f.dataset.agr}/agreement`, { method: 'POST', body: formData(f) }); location.hash = '#revision?id=' + r.draft_id; }));
    },

    async biblioteca() {
      const rows = await api('/api/admin/library');
      view.innerHTML = `<h2>Biblioteca normativa y jurisprudencial</h2>
        <div class="alert info">Los agentes solo pueden citar fuentes de esta biblioteca; cualquier otra cita se elimina del borrador. Verifique cada fuente contra la publicación oficial y márquela como "verificada".</div>
        ${table(['ID', 'Tipo', 'Referencia', 'Resumen', 'Estado', ''], rows.map((r) => `<tr><td>${esc(r.id)}</td><td>${esc(r.kind)}</td><td><a href="${esc(r.source_url)}" target="_blank" rel="noopener">${esc(r.reference)}</a></td><td>${esc(r.summary)}</td><td>${tag(r.status)}</td><td><select data-lib="${esc(r.id)}">${['pendiente_verificacion', 'verificada', 'derogada'].map((s) => `<option ${s === r.status ? 'selected' : ''} value="${s}">${label(s)}</option>`).join('')}</select></td></tr>`))}
        <form class="card" id="lf"><h3>Agregar fuente</h3><div id="lf-msg"></div><div class="row">
          <div><label>Identificador</label><input name="id" required placeholder="CCONST-T123-2020"></div>
          <div><label>Tipo</label><select name="kind"><option>ley</option><option>decreto</option><option>jurisprudencia</option><option>codigo</option><option>constitucion</option></select></div>
          <div><label>Referencia</label><input name="reference" required placeholder="Corte Constitucional, Sentencia T-123 de 2020"></div></div>
          <label>Resumen</label><textarea name="summary"></textarea>
          <div class="row"><div><label>Temas (separados por coma)</label><input name="topics" placeholder="tutela,salud"></div><div><label>URL oficial (https)</label><input name="source_url" required></div></div>
          <p><button class="btn" type="submit">Agregar</button></p></form>`;
      view.querySelectorAll('[data-lib]').forEach((s) => (s.onchange = () => api(`/api/admin/library/${encodeURIComponent(s.dataset.lib)}/status`, { method: 'POST', body: { status: s.value } }).then(route)));
      const f = document.getElementById('lf');
      f.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/admin/library', { method: 'POST', body: formData(f) }); route(); } catch (err) { flash(document.getElementById('lf-msg'), err.message, 'error'); } };
    },

    async informes(params) {
      const list = await api('/api/admin/reports');
      const fin = isAdmin || user.role === 'sales' ? await api('/api/admin/reports/financial') : null;
      const sel = params.get('ver');
      view.innerHTML = `<h2>Informes</h2>
        ${fin ? `<div class="grid c4"><div class="kpi"><div class="v">${cop(fin.recaudado)}</div><div class="l">Recaudado</div></div><div class="kpi"><div class="v">${cop(fin.por_cobrar)}</div><div class="l">Cuentas por cobrar</div></div></div>
        <section class="card"><h3>Ingresos por servicio</h3><div id="ch-svc"></div></section>` : ''}
        <section class="card"><h3>Informes de gestión</h3><p class="help">"Ver" muestra las primeras 50 filas; "CSV" descarga el informe completo (compatible con Excel).</p>
          ${table(['Informe', ''], list.map((r) => `<tr><td>${esc(r.label)}</td><td><a class="btn sm ghost" href="#informes?ver=${r.key}">Ver</a> <a class="btn sm ghost" href="/api/admin/reports/${r.key}.csv">CSV</a></td></tr>`))}</section>
        <div id="rep-box"></div>`;
      if (fin) MCJ.chartBars(document.getElementById('ch-svc'), fin.por_servicio, { labelKey: 'concept', valueKey: 'total', format: cop, title: 'Servicio' });
      if (sel) {
        const r = await api('/api/admin/reports?kind=' + encodeURIComponent(sel));
        const cols = r.rows.length ? Object.keys(r.rows[0]) : [];
        document.getElementById('rep-box').innerHTML = `<section class="card"><h3>${esc(r.label)}</h3>${table(cols.map(label), r.rows.map((row) => `<tr>${cols.map((c) => `<td>${esc(row[c] ?? '')}</td>`).join('')}</tr>`))}</section>`;
      }
    },

    async config() {
      const [services, plans] = await Promise.all([api('/api/admin/services'), api('/api/admin/plans')]);
      const st = await api('/api/admin/settings');
      view.innerHTML = `<h2>Configuración comercial</h2><div id="cf-msg"></div>
        <form class="card" id="stf"><h3>Ajustes generales</h3><div id="st-msg"></div>
          <label for="n1">Entrega del Nivel 1 (elaboración digital) sin revisión de abogada</label><select id="n1" name="nivel1_entrega_sin_abogada">
            <option value="solo_bajo" ${st.nivel1_entrega_sin_abogada === 'solo_bajo' ? 'selected' : ''}>Solo en casos de riesgo bajo (recomendado)</option>
            <option value="todos" ${st.nivel1_entrega_sin_abogada === 'todos' ? 'selected' : ''}>En riesgo bajo y medio (el riesgo alto siempre exige abogada)</option>
            <option value="ninguno" ${st.nivel1_entrega_sin_abogada === 'ninguno' ? 'selected' : ''}>Nunca: todo documento requiere aprobación de abogada</option></select>
          <div class="row"><div><label for="smm">Salario mínimo mensual vigente (COP)</label><input id="smm" name="smmlv" type="number" min="1" value="${esc(st.smmlv)}" placeholder="Por configurar"></div>
          <div><label for="aux">Auxilio de transporte vigente (COP)</label><input id="aux" name="auxilio_transporte" type="number" min="1" value="${esc(st.auxilio_transporte)}" placeholder="Por configurar"></div></div>
          <p class="help">El salario mínimo y el auxilio de transporte los usa la calculadora laboral. Tome los valores del decreto oficial vigente. Cada cambio queda en la auditoría.</p>
          <label for="sdm">Días sin actuaciones para alertar un caso sin movimiento (3 a 120; vacío = 15)</label><input id="sdm" name="seguimiento_dias_sin_movimiento" type="number" min="3" max="120" value="${esc(st.seguimiento_dias_sin_movimiento)}">
          <label for="sf2">Segundo factor de ingreso obligatorio</label><select id="sf2" name="segundo_factor_obligatorio">
            <option value="no" ${(st.segundo_factor_obligatorio || 'no') === 'no' ? 'selected' : ''}>Opcional para todos</option>
            <option value="abogadas_admin" ${st.segundo_factor_obligatorio === 'abogadas_admin' ? 'selected' : ''}>Obligatorio para abogadas y administración</option>
            <option value="equipo" ${st.segundo_factor_obligatorio === 'equipo' ? 'selected' : ''}>Obligatorio para todo el equipo (recomendado en producción)</option></select>
          <p class="help">Los clientes siempre pueden activarlo de forma voluntaria. Quien deba activarlo solo verá "Mi seguridad" hasta hacerlo.</p>
          <p><button class="btn sm">Guardar ajustes</button></p></form>
        <h3>Servicios de asesoría y tarifas</h3><p class="help">Los documentos por niveles se configuran en "Catálogo por niveles".</p>${services.filter((s) => s.kind !== 'documento').map((s) => `<details class="card"><summary><strong>${esc(s.name)}</strong> — ${cop(s.price_cop)} ${s.active ? '' : tag('inactivo')}</summary><form data-svc="${s.id}">
          <label for="cf1-${s.id}">Nombre</label><input id="cf1-${s.id}" name="name" value="${esc(s.name)}"><label for="cf2-${s.id}">Descripción</label><textarea id="cf2-${s.id}" name="description">${esc(s.description)}</textarea>
          <label for="cf3-${s.id}">Alcance</label><textarea id="cf3-${s.id}" name="scope">${esc(s.scope)}</textarea><div class="row"><div><label for="cf4-${s.id}">Requisitos</label><textarea id="cf4-${s.id}" name="requirements">${esc(s.requirements)}</textarea></div><div><label for="cf5-${s.id}">Documentos</label><textarea id="cf5-${s.id}" name="documents">${esc(s.documents)}</textarea></div></div>
          <div class="row"><div><label for="cf6-${s.id}">Tiempo estimado</label><input id="cf6-${s.id}" name="estimated_time" value="${esc(s.estimated_time)}"></div><div><label for="cf7-${s.id}">Tarifa (COP)</label><input id="cf7-${s.id}" name="price_cop" type="number" min="1" value="${s.price_cop}"></div></div>
          <label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}> Activo</label><p><button class="btn sm" type="submit">Guardar</button></p></form></details>`).join('')}
        <h3>Planes, paquetes y suscripciones</h3>${plans.map((p) => `<details class="card"><summary><strong>${esc(p.name)}</strong> — ${cop(p.price_cop)} (${esc(p.period)})</summary><form data-plan="${p.id}">
          <label for="cf8-${p.id}">Nombre</label><input id="cf8-${p.id}" name="name" value="${esc(p.name)}"><label for="cf9-${p.id}">Descripción</label><textarea id="cf9-${p.id}" name="description">${esc(p.description)}</textarea>
          <div class="row"><div><label for="cf10-${p.id}">Tarifa (COP)</label><input id="cf10-${p.id}" name="price_cop" type="number" value="${p.price_cop}"></div><div><label for="cf11-${p.id}">Periodicidad</label><select id="cf11-${p.id}" name="period">${['unico', 'mensual', 'anual'].map((x) => `<option ${x === p.period ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
          <label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Activo</label><p><button class="btn sm" type="submit">Guardar</button></p></form></details>`).join('')}
        <form class="card" id="np"><h3>Nuevo plan o paquete</h3><div class="row"><div><label for="cf12-${'np'}">Nombre</label><input id="cf12-${'np'}" name="name" required></div><div><label for="cf13-${'np'}">Tipo</label><select id="cf13-${'np'}" name="kind"><option value="paquete">Paquete</option><option value="suscripcion_empresa">Suscripción empresa</option><option value="suscripcion_persona">Suscripción persona</option></select></div><div><label for="cf14-${'np'}">Tarifa</label><input id="cf14-${'np'}" name="price_cop" type="number" required></div><div><label for="cf15-${'np'}">Periodicidad</label><select id="cf15-${'np'}" name="period"><option>unico</option><option>mensual</option><option>anual</option></select></div></div><label for="cf16-${'np'}">Descripción</label><textarea id="cf16-${'np'}" name="description"></textarea><p><button class="btn sm">Crear</button></p></form>
        <form class="card" id="nl"><h3>Registrar abogado</h3><div class="row"><div><label for="cf17-${'nl'}">Nombre</label><input id="cf17-${'nl'}" name="full_name" required></div><div><label for="cf18-${'nl'}">Correo</label><input id="cf18-${'nl'}" name="email" type="email" required></div><div><label for="cf19-${'nl'}">Tarjeta profesional</label><input id="cf19-${'nl'}" name="tarjeta_profesional"></div><div><label for="cf20-${'nl'}">Contraseña inicial</label><input id="cf20-${'nl'}" name="password" type="password" required></div></div>
          <label for="cf21-${'nl'}">Áreas (separadas por coma)</label><input id="cf21-${'nl'}" name="areas" value="constitucional,peticion,tutela,laboral,civil,familia"><p class="help">Disponibilidad inicial: lunes a viernes de 8:00 a 17:00.</p><p><button class="btn sm">Registrar</button></p></form>
        <section class="card" id="ag-box"></section><section class="card" id="dr-box"></section>`;
      const [ags, drs] = await Promise.all([api('/api/admin/agentes'), api('/api/admin/data-requests')]);
      document.getElementById('ag-box').innerHTML = `<h3>Gestión de agentes</h3><div id="ag-msg"></div><p class="help">Los agentes obligatorios (Director, Analista, Investigador, Auditor, Atención, Comercial, Devoluciones y los de especialidad) no se pueden apagar. Los vencimientos se avisan siempre.</p>
        ${table(['Agente', '#Intervenciones', 'Última', 'Estado'], ags.map((a) => `<tr><td>${esc(a.nombre || a.clave)}${a.descripcion_opcion ? `<br><span class="help">${esc(a.descripcion_opcion)}</span>` : ''}</td><td class="num">${a.intervenciones}</td><td>${a.ultima ? dt(a.ultima) : '—'}</td>
          <td>${a.opcional ? `<label class="check"><input type="checkbox" data-agent="${esc(a.clave)}" ${a.activo ? 'checked' : ''}> Activo</label>` : 'Obligatorio'}</td></tr>`))}`;
      view.querySelectorAll('[data-agent]').forEach((cb) => (cb.onchange = () => api('/api/admin/agentes/' + cb.dataset.agent, { method: 'PUT', body: { activo: cb.checked } }).then(() => flash(document.getElementById('ag-msg'), 'Agente actualizado.', 'ok')).catch((e) => { cb.checked = !cb.checked; flash(document.getElementById('ag-msg'), e.message, 'error'); })));
      document.getElementById('dr-box').innerHTML = `<h3>Solicitudes sobre datos personales (Ley 1581 de 2012)</h3><div id="drq-msg"></div><p class="help">Atiéndalas dentro de los términos legales; la abogada verifica el término aplicable. La supresión no borra nada automáticamente: se registra la respuesta y la acción realizada.</p>
        ${table(['Fecha', 'Titular', 'Tipo', 'Detalle', 'Estado', 'Respuesta'], drs.map((r) => `<tr><td>${dt(r.created_at)}</td><td>${esc(r.full_name)}<br><span class="help">${esc(r.email)}</span></td><td>${esc(label(r.kind))}</td><td>${esc(r.detail)}</td><td>${tag(r.status)}</td>
          <td>${['resuelta', 'rechazada'].includes(r.status) ? esc(r.response || '') : `${r.kind === 'supresion' ? `<p><button class="btn sm ghost" type="button" data-sup="${r.id}">Revisar y ejecutar la supresión</button></p><div id="sup-${r.id}"></div>` : ''}<form data-dr="${r.id}"><label class="skip" for="drs-${r.id}">Estado</label><select id="drs-${r.id}" name="status"><option value="en_tramite">En trámite</option><option value="resuelta">Resuelta</option><option value="rechazada">Rechazada</option></select><label class="skip" for="drr-${r.id}">Respuesta</label><textarea id="drr-${r.id}" name="response" placeholder="Respuesta al titular"></textarea><button class="btn sm">Guardar</button></form>`}</td></tr>`))}`;
      view.querySelectorAll('[data-sup]').forEach((b) => (b.onclick = async () => {
        const box = document.getElementById('sup-' + b.dataset.sup);
        try {
          const p = await api(`/api/admin/data-requests/${b.dataset.sup}/supresion`);
          box.innerHTML = `<div class="alert ${p.bloqueos.length ? 'error' : ''}"><p><strong>Supresión de ${esc(p.titular.nombre)}</strong></p>
            ${p.bloqueos.length ? `<ul>${p.bloqueos.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
            <p>Se eliminarán ${p.expedientes_a_eliminar.length} expediente(s) sin servicio pagado (con sus documentos), el contenido de mensajes y conversaciones, notificaciones y autorizaciones a familiares. La cuenta quedará anonimizada e inactiva.</p>
            <p>Se conservarán sin datos de contacto, por obligación legal: ${p.expedientes_conservados.map((c) => `${esc(c.code)} (${esc(c.motivo)})`).join(', ') || 'ningún expediente'}; ${p.pagos_sin_expediente_conservados} pago(s) sin expediente; ${p.devoluciones_conservadas} devolución(es). La abogada verifica el término de conservación.</p>
            ${p.bloqueos.length ? '' : `<label for="supc-${b.dataset.sup}">Esta acción no se puede deshacer. Escriba SUPRIMIR para confirmar</label><input id="supc-${b.dataset.sup}" autocomplete="off"><p><button class="btn sm" type="button" data-supok="${b.dataset.sup}">Ejecutar supresión</button></p>`}</div>`;
          const ok = box.querySelector('[data-supok]');
          if (ok) ok.onclick = () => api(`/api/admin/data-requests/${ok.dataset.supok}/supresion`, { method: 'POST', body: { confirmar: document.getElementById('supc-' + ok.dataset.supok).value } }).then(route).catch((er) => flash(document.getElementById('drq-msg'), er.message, 'error'));
        } catch (er) { flash(document.getElementById('drq-msg'), er.message, 'error'); }
      }));
      view.querySelectorAll('[data-dr]').forEach((f) => (f.onsubmit = (e) => { e.preventDefault(); api('/api/admin/data-requests/' + f.dataset.dr, { method: 'POST', body: formData(f) }).then(route).catch((er) => flash(document.getElementById('drq-msg'), er.message, 'error')); }));
      const msg = document.getElementById('cf-msg');
      const ok = () => { flash(msg, 'Guardado.', 'ok'); window.scrollTo(0, 0); };
      const err = (e) => { flash(msg, e.message, 'error'); window.scrollTo(0, 0); };
      view.querySelectorAll('[data-svc]').forEach((f) => (f.onsubmit = (e) => { e.preventDefault(); api('/api/admin/services/' + f.dataset.svc, { method: 'PUT', body: formData(f) }).then(ok, err); }));
      view.querySelectorAll('[data-plan]').forEach((f) => (f.onsubmit = (e) => { e.preventDefault(); api('/api/admin/plans/' + f.dataset.plan, { method: 'PUT', body: formData(f) }).then(ok, err); }));
      const stf = document.getElementById('stf');
      stf.onsubmit = (e) => { e.preventDefault(); api('/api/admin/settings', { method: 'PUT', body: formData(stf) }).then(() => flash(document.getElementById('st-msg'), 'Ajustes guardados.', 'ok'), (er) => flash(document.getElementById('st-msg'), er.message, 'error')); };
      const np = document.getElementById('np'); np.onsubmit = (e) => { e.preventDefault(); api('/api/admin/plans', { method: 'POST', body: formData(np) }).then(route, err); };
      const nl = document.getElementById('nl'); nl.onsubmit = (e) => { e.preventDefault(); api('/api/admin/lawyers', { method: 'POST', body: formData(nl) }).then(ok, err); };
    },

    async seguridad() {
      view.innerHTML = '<h2>Mi seguridad</h2><section class="card" id="seg-box"></section>';
      await MCJSeg.render(document.getElementById('seg-box'));
    },

    async incidentes() {
      const SEV = { baja: 'Baja', media: 'Media', alta: 'Alta' }, EST = { abierto: 'Abierto', en_investigacion: 'En investigación', contenido: 'Contenido', cerrado: 'Cerrado' };
      const rows = isAdmin ? await api('/api/admin/incidentes') : [];
      view.innerHTML = `<h2>Incidentes de seguridad</h2><div id="in-msg" role="status"></div>
        <form class="card" id="in-new"><h3>Reportar un incidente</h3><p class="help">Por ejemplo: pérdida de un celular o computador con acceso a la plataforma, un correo sospechoso, un documento enviado a quien no correspondía o un acceso que no reconoce. Repórtelo de inmediato.</p>
          <label for="in-t">Qué pasó (resumen)</label><input id="in-t" name="title" required minlength="5" maxlength="200">
          <label for="in-d">Detalle: cuándo, qué información pudo verse afectada y qué hizo</label><textarea id="in-d" name="description" required minlength="10" maxlength="4000"></textarea>
          <div class="row"><div><label for="in-s">Gravedad</label><select id="in-s" name="severity"><option value="baja">Baja</option><option value="media" selected>Media</option><option value="alta">Alta</option></select></div></div>
          <label class="check"><input type="checkbox" id="in-p"> Pudo comprometer datos personales de clientes</label>
          <p><button class="btn sm">Reportar</button></p></form>
        ${isAdmin ? `<h3>Registro de incidentes</h3><p class="help">El sistema registra solo algunos incidentes (cuentas bloqueadas, muchos intentos fallidos desde una misma dirección, muchos accesos denegados). Si un incidente compromete datos personales, la Ley 1581 de 2012 exige informarlo a la Superintendencia de Industria y Comercio: la plataforma prepara un borrador, pero no lo envía. La abogada verifica el término y el canal oficial.</p>
          ${rows.map((i) => `<details class="card" ${i.status !== 'cerrado' ? 'open' : ''}><summary><strong>#${i.id}</strong> · ${esc(i.title)} · Gravedad ${esc(SEV[i.severity])} · ${tag(i.status)} · ${dt(i.created_at)}</summary>
            <p>${esc(i.description)}</p><p class="help">Detectado por: ${i.detected_by === 'sistema' ? 'el sistema' : esc(i.reportado_por || 'el equipo')}.</p>
            <form data-inc="${i.id}"><div class="row"><div><label for="ie-${i.id}">Estado</label><select id="ie-${i.id}" name="status">${Object.entries(EST).map(([k, v]) => `<option value="${k}" ${k === i.status ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
              <div><label for="ih-${i.id}">Titulares posiblemente afectados</label><input id="ih-${i.id}" name="holders_affected" type="number" min="0" value="${i.holders_affected ?? ''}"></div></div>
              <label class="check"><input type="checkbox" name="affects_personal_data" ${i.affects_personal_data ? 'checked' : ''}> Compromete datos personales</label>
              <label for="ic-${i.id}">Causa</label><textarea id="ic-${i.id}" name="root_cause">${esc(i.root_cause || '')}</textarea>
              <label for="ia-${i.id}">Acciones tomadas</label><textarea id="ia-${i.id}" name="actions">${esc(i.actions || '')}</textarea>
              <div class="row"><div><label for="is-${i.id}">Fecha del reporte a la SIC</label><input id="is-${i.id}" name="reported_sic_at" type="date" value="${esc(i.reported_sic_at || '')}"></div>
              <div><label for="it-${i.id}">Fecha del aviso a los titulares</label><input id="it-${i.id}" name="notified_holders_at" type="date" value="${esc(i.notified_holders_at || '')}"></div></div>
              <p><button class="btn sm">Guardar</button> ${i.affects_personal_data ? `<a class="btn sm ghost" href="/api/admin/incidentes/${i.id}/informe-sic" download>Descargar borrador del informe para la SIC</a>` : ''}</p></form></details>`).join('') || '<p class="help">No hay incidentes registrados.</p>'}` : '<p class="help">La administración revisa y da seguimiento a los incidentes reportados.</p>'}`;
      const m = document.getElementById('in-msg');
      const f = document.getElementById('in-new');
      f.onsubmit = (e) => { e.preventDefault(); api('/api/admin/incidentes', { method: 'POST', body: { ...formData(f), affects_personal_data: document.getElementById('in-p').checked } }).then(() => { f.reset(); flash(m, 'Incidente reportado. La administración fue avisada.', 'ok'); if (isAdmin) route(); }).catch((er) => flash(m, er.message, 'error')); };
      view.querySelectorAll('[data-inc]').forEach((fm) => (fm.onsubmit = (e) => { e.preventDefault(); const b = formData(fm); b.affects_personal_data = fm.querySelector('[name=affects_personal_data]').checked; api('/api/admin/incidentes/' + fm.dataset.inc, { method: 'PUT', body: b }).then(route).catch((er) => { flash(m, er.message, 'error'); window.scrollTo(0, 0); }); }));
    },

    async integraciones() {
      const { conectores, bandeja } = await api('/api/admin/integraciones');
      const EST = { simulado: 'Simulado (sin credenciales)', configurado_sin_autorizar: 'Credenciales cargadas, sin autorizar', activo: 'ACTIVO: envía datos reales', pendiente_proveedor: 'Pendiente: falta elegir proveedor' };
      view.innerHTML = `<h2>Integraciones externas</h2><div id="ig-msg" role="status"></div>
        <div class="alert"><p>Ningún servicio externo recibe datos hasta que se cumplan dos condiciones: el equipo técnico carga sus credenciales en el servidor <strong>y</strong> usted lo autoriza aquí escribiendo AUTORIZO. Mientras tanto todo funciona en modo simulado y queda en la bandeja de salida marcado como "simulado".</p>
        <p class="help">Para autorizar necesita tener activo su segundo factor de ingreso. Puede retirar la autorización en cualquier momento.</p></div>
        <p>Bandeja de salida: ${bandeja.map((b) => `${esc(label(b.status))}: ${b.n}`).join(' · ') || 'vacía'}</p>
        ${conectores.map((c) => `<section class="card"><h3>${esc(c.nombre)}</h3><p><strong>Estado:</strong> ${esc(EST[c.estado] || c.estado)}</p>
          <p>${esc(c.para)}</p><p class="help">Datos que se enviarían: ${esc(c.datos)}</p>${c.nota ? `<p class="help">${esc(c.nota)}</p>` : ''}
          <p class="help">Credenciales: ${c.variables.map((v) => `<code>${esc(v.nombre)}</code> ${v.presente ? '(cargada)' : '(falta)'}`).join(', ')}</p>
          ${c.autorizado ? `<p>Autorizado por ${esc(c.autorizacion.por)} el ${dt(c.autorizacion.fecha)}.</p><p><button class="btn sm ghost" data-ig-off="${c.id}">Retirar autorización</button></p>`
            : c.estado === 'pendiente_proveedor' ? '' : `<details><summary>Autorizar este servicio</summary><label for="ig-${c.id}">Escriba AUTORIZO para permitir que la plataforma envíe datos reales a ${esc(c.nombre)}</label><input id="ig-${c.id}" autocomplete="off"><p><button class="btn sm" data-ig-on="${c.id}">Autorizar</button></p>${c.configurado ? '' : '<p class="help">Aunque lo autorice, seguirá simulado hasta que se carguen las credenciales.</p>'}</details>`}</section>`).join('')}`;
      const m = document.getElementById('ig-msg');
      view.querySelectorAll('[data-ig-on]').forEach((b) => (b.onclick = () => api('/api/admin/integraciones/' + b.dataset.igOn, { method: 'PUT', body: { autorizar: true, confirmacion: document.getElementById('ig-' + b.dataset.igOn).value } }).then(route).catch((e) => { flash(m, e.message, 'error'); window.scrollTo(0, 0); })));
      view.querySelectorAll('[data-ig-off]').forEach((b) => (b.onclick = () => api('/api/admin/integraciones/' + b.dataset.igOff, { method: 'PUT', body: { autorizar: false } }).then(route).catch((e) => flash(m, e.message, 'error'))));
    },

    async auditoria() {
      const [audit, outbox, baks] = await Promise.all([api('/api/admin/audit'), api('/api/admin/outbox'), api('/api/admin/backups')]);
      view.innerHTML = `<h2>Auditoría e integraciones</h2><div class="toolbar"><button class="btn sm" id="jobs">Ejecutar recordatorios y depuración ahora</button><span id="jobs-msg"></span></div>
        <section class="card"><h3>Copias de seguridad cifradas</h3><div id="bk-msg" role="status"></div>
          <p class="help">Se hace una copia cifrada cada día y se conservan las últimas 14. La prueba de restauración abre la copia en un espacio aparte, revisa que esté completa y no toca los datos en uso. Para proteger ante la pérdida del servidor, las copias deben guardarse además fuera de él (se define al elegir el hosting).</p>
          <div class="toolbar"><button class="btn sm" id="bk-now">Hacer copia ahora</button> <button class="btn sm ghost" id="bk-test" ${baks.length ? '' : 'disabled'}>Probar restauración de la última copia</button></div>
          ${table(['Copia', 'Fecha', '#Tamaño (KB)', 'Contenido'], baks.slice(0, 5).map((b) => `<tr><td><code>${esc(b.archivo)}</code></td><td>${b.creado ? dt(b.creado) : '—'}</td><td class="num">${Math.round(b.bytes / 1024)}</td><td>${b.conteos ? `${b.conteos.usuarios} usuarios · ${b.conteos.expedientes} expedientes · ${b.conteos.documentos} documentos` : '—'}</td></tr>`))}</section>
        <h3>Bandeja de salida (correo, WhatsApp, Calendar, facturación)</h3><p class="help">Estado "simulado": no se envió a ningún servicio real. "enviado": salió por un conector autorizado.</p>${table(['Fecha', 'Canal', 'Destinatario', 'Contenido', 'Estado'], outbox.map((o) => `<tr><td>${dt(o.created_at)}</td><td>${esc(o.channel)}</td><td>${esc(o.recipient || '')}</td><td><code>${esc(o.payload_json.slice(0, 200))}</code></td><td>${tag(o.status)}</td></tr>`))}
        <h3>Registro de actividades</h3>${table(['Fecha', 'Usuario', 'Acción', 'Entidad', 'IP', 'Detalle'], audit.map((a) => `<tr><td>${dt(a.created_at)}</td><td>${esc(a.email || '—')}</td><td>${esc(a.action)}</td><td>${esc((a.entity || '') + ' ' + (a.entity_id || ''))}</td><td>${esc(a.ip || '')}</td><td>${esc(a.detail || '')}</td></tr>`))}`;
      document.getElementById('jobs').onclick = async () => { const r = await api('/api/admin/jobs/run', { method: 'POST' }); document.getElementById('jobs-msg').textContent = `Citas: ${r.recordatorios_citas} · Pagos: ${r.recordatorios_pagos} · Vencimientos: ${r.vencimientos} · Sesiones vencidas borradas: ${r.depuracion.sesiones}`; };
      const bm = document.getElementById('bk-msg');
      document.getElementById('bk-now').onclick = () => api('/api/admin/backup', { method: 'POST' }).then(route).catch((e) => flash(bm, e.message, 'error'));
      document.getElementById('bk-test').onclick = () => api('/api/admin/backups/verificar', { method: 'POST', body: {} }).then((r) => flash(bm, r.ok ? `Prueba de restauración correcta: ${r.conteos.usuarios} usuarios, ${r.conteos.expedientes} expedientes y ${r.conteos.documentos} documentos; integridad verificada.` : `La prueba encontró problemas: integridad ${r.integridad}, errores de llaves ${r.errores_llaves}, documentos sin archivo ${r.documentos_sin_archivo}.`, r.ok ? 'ok' : 'error')).catch((e) => flash(bm, e.message, 'error'));
    },
  };

  function analysisHtml(kind, a) {
    if (kind === 'peticion') return `<dl><dt>Tipo</dt><dd>${esc(a.tipo_label)}</dd><dt>Destinatario</dt><dd>${esc(a.destinatario_tipo)}</dd><dt>Término</dt><dd>${esc(a.termino_dias_habiles)} días hábiles · vencimiento estimado ${esc(a.vencimiento_estimado)} (si se radica el ${esc(a.fecha_radicacion_estimada)})</dd><dd class="help">${esc(a.nota_terminos)}</dd>${(a.posibles_vulneraciones || []).map((v) => `<dt>Posible vulneración</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
    if (kind === 'tutela') return `<dl><dt>Derechos</dt><dd>${esc((a.derechos || []).join(', ') || '—')}</dd><dt>Legitimación activa</dt><dd>${esc(a.legitimacion_activa)}</dd><dt>Legitimación pasiva</dt><dd>${esc(a.legitimacion_pasiva)}</dd><dt>Subsidiariedad</dt><dd>${esc(a.subsidiariedad)}</dd><dt>Inmediatez</dt><dd>${esc(a.inmediatez)}</dd><dt>Medida provisional</dt><dd>${a.medida_provisional_sugerida ? 'Sugerida' : 'No sugerida'}</dd><dt>Procedencia</dt><dd>${esc(a.procedencia)}</dd></dl>${a.escalar_urgente ? '<div class="alert error">CASO URGENTE</div>' : ''}`;
    return '<p class="help">Acuerdo generado a partir de los términos indicados por el abogado.</p>';
  }

  async function route() {
    const { tab, params } = parseHash();
    document.querySelectorAll('.sidebar [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    try {
      const p = document.getElementById('pending');
      if (p) { const pend = await api('/api/admin/drafts?status=en_revision'); p.textContent = pend.length; p.classList.toggle('hidden', !pend.length); }
      await (tabs[tab] || tabs.tablero)(params);
    } catch (e) { view.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; }
  }
  document.querySelectorAll('.sidebar [data-tab]').forEach((b) => (b.onclick = () => { location.hash = '#' + b.dataset.tab; }));
  window.addEventListener('hashchange', route);
  route();
})();
