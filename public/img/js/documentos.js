'use strict';
// Portal del cliente — contratación de documentos por niveles, vista previa, correcciones,
// pago, descarga y devoluciones (Fase 3). Todas las reglas se validan en el servidor:
// esta interfaz solo refleja el estado y los botones que el servidor habilita.
const MCJDocs = (() => {
  const { api, esc, cop, dt, tag, formData, flash } = MCJ;
  const RISK = { bajo: 'Riesgo bajo', medio: 'Riesgo medio', alto: 'Riesgo alto' };
  const REVIEW = { opcional: 'Revisión de abogada opcional', recomendada: 'Revisión de abogada recomendada', obligatoria: 'Revisión de abogada obligatoria' };
  const CONTRACT = { cotizacion_pendiente: 'Cotización en preparación', ofertada: 'Cotización lista para aceptar', aceptada: 'Contratado (pendiente de pago)', pagada: 'Pagado', en_revision: 'En revisión por abogada', entregada: 'Entregado', cancelada: 'Cancelado', improcedente: 'No procedente' };

  function diagnosis(r) {
    if (!r) return '';
    return `<section class="card"><h3>Diagnóstico del Director de Inteligencia Jurídica</h3>
      <p><span class="tag risk-${esc(r.level)}">${esc(RISK[r.level])}</span> · ${esc(REVIEW[r.professional_review])}</p>
      <ul>${r.reasons.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      ${r.level === 'alto' ? '<div class="alert warn">Por el riesgo de su caso, el documento solo se entrega después de la revisión y aprobación de una abogada.</div>' : ''}
      <p class="help">Clasificación automática preliminar. Una abogada puede ajustarla.</p></section>`;
  }

  // ---------- Oferta por niveles y contratación ----------
  async function catalogPicker(c, box, onDone) {
    const catalog = await api('/api/public/catalog');
    box.innerHTML = `<section class="card"><h3>Contratar un documento</h3><div id="of-msg"></div>
      <label for="of-doc">Documento</label><select id="of-doc">${catalog.map((s) => `<option value="${esc(s.slug)}">${esc(s.name)}</option>`).join('')}</select>
      <p><button class="btn" id="of-see">Ver niveles y precios</button></p><div id="of-box"></div></section>`;
    box.querySelector('#of-see').onclick = () => showOffer(c, box.querySelector('#of-doc').value, box.querySelector('#of-box'), onDone);
  }

  async function showOffer(c, slug, box, onDone) {
    const o = await api(`/api/me/cases/${c.id}/offer/${encodeURIComponent(slug)}`);
    const cond = o.conditions;
    box.innerHTML = `<h4>${esc(o.service.name)}</h4><p>${esc(o.service.description)}</p>
      ${o.risk_notice ? `<div class="alert warn">${esc(o.risk_notice)}</div>` : ''}
      <div class="grid c3 levels">${o.levels.map((l) => `<div class="card level ${l.available || l.individual_quote ? '' : 'off'} ${l.recommended ? 'rec' : ''}">
        <h4>${esc(l.name)} ${l.recommended ? '<span class="tag ok">Recomendado</span>' : ''}</h4>
        <p class="price">${l.price_cop ? cop(l.price_cop) : l.individual_quote ? 'Cotización individual' : 'Tarifa por configurar'}</p>
        <p><strong>${l.professional_review ? 'Incluye revisión individual de una abogada' : 'NO incluye revisión individual de una abogada'}</strong></p>
        <details><summary>Qué incluye y qué no</summary><ul>${l.includes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><p><strong>No incluye:</strong></p><ul>${l.excludes.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>
        ${l.available || l.individual_quote ? `<label class="check"><input type="checkbox" data-acc="${l.level}"> Leí y acepto las condiciones de este nivel</label><button class="btn sm" data-lvl="${l.level}">${l.individual_quote && !l.price_cop ? 'Solicitar cotización' : 'Contratar este nivel'}</button>` : `<p class="help">${esc(l.reason || 'No disponible')}</p>`}
      </div>`).join('')}</div>
      <details class="card" open><summary><strong>Condiciones del servicio (léalas antes de contratar)</strong></summary>
        <dl><dt>Plazo estimado</dt><dd>${esc(o.service.estimated_time)}</dd><dt>Requisitos</dt><dd>${esc(o.service.requirements)}</dd>
        <dt>Pago</dt><dd>${esc(cond.payment)}</dd><dt>Correcciones</dt><dd>${esc(cond.corrections)} Incluidas: ${esc(cond.corrections_included)}.</dd>
        <dt>Cancelación</dt><dd>${esc(cond.cancellation)}</dd><dt>Devoluciones</dt><dd>${esc(cond.refunds).replace(/\n/g, '<br>')}</dd>
        ${cond.work_breakdown && cond.work_breakdown.length ? `<dt>Desglose del valor del trabajo</dt><dd>${cond.work_breakdown.map((b) => `${esc(b.actividad)}: ${esc(b.porcentaje)} %`).join(' · ')}</dd>` : ''}
        <dt>Datos personales</dt><dd>${esc(cond.data)}</dd><dt>Resultado</dt><dd>${esc(cond.no_guarantee)}</dd></dl></details>`;
    box.querySelectorAll('[data-lvl]').forEach((b) => (b.onclick = async () => {
      const ok = box.querySelector(`[data-acc="${b.dataset.lvl}"]`).checked;
      const msg = document.getElementById('of-msg');
      if (!ok) return flash(msg, 'Debe aceptar expresamente las condiciones.', 'warn');
      try { await api(`/api/me/cases/${c.id}/contracts`, { method: 'POST', body: { slug, level: Number(b.dataset.lvl), accepted: true } }); onDone(); }
      catch (e) { flash(msg, e.message, 'error'); }
    }));
  }

  // ---------- Formularios de datos por tipo de documento ----------
  const F = {
    id: (u) => `<div class="row"><div><label>Su nombre</label><input name="nombre" value="${esc(u.full_name)}" required></div><div><label>Documento</label><input name="documento" placeholder="CC 123..." required></div><div><label>Ciudad</label><input name="ciudad"></div></div>`,
    notif: '<div class="row"><div><label>Dirección o correo para notificaciones</label><input name="direccion_notificacion" required></div></div>',
  };
  const FORMS = {
    peticion: (u) => `${F.id(u)}
      <div class="row"><div><label>Destinatario (entidad o persona)</label><input name="destinatario" required></div><div><label>Tipo de destinatario</label><select name="destinatario_tipo"><option value="autoridad">Autoridad / entidad pública</option><option value="particular">Particular / empresa privada</option></select></div><div><label>Dirección o correo del destinatario</label><input name="direccion_destinatario"></div></div>
      <label>Tipo de petición</label><select name="tipo"><option value="">Que el agente lo determine</option><option value="general">Interés general o particular (15 días)</option><option value="documentos">Documentos o información (10 días)</option><option value="consulta">Consulta (30 días)</option></select>
      <label>Hechos (uno por línea)</label><textarea name="hechos" required></textarea><label>¿Qué solicita? (una por línea)</label><textarea name="solicitud" required></textarea>
      ${F.notif}<label class="check"><input type="checkbox" name="peticion_previa_sin_respuesta"> Ya presenté una petición y no obtuve respuesta</label>`,
    tutela: (u) => `${F.id(u)}
      <div class="row"><div><label>¿Actúa como?</label><select name="actua_como"><option value="propio">En nombre propio</option><option value="representante">Representante</option><option value="agente_oficioso">Agente oficioso</option></select></div><div><label>Titular del derecho (si no es usted)</label><input name="titular"></div></div>
      <div class="row"><div><label>Accionado</label><input name="accionado" required></div><div><label>Tipo de accionado</label><select name="accionado_tipo"><option value="autoridad">Autoridad pública</option><option value="particular">Particular (EPS, colegio, empresa…)</option></select></div><div><label>Fecha de la vulneración</label><input type="date" name="fecha_vulneracion"></div></div>
      <label>Hechos en orden cronológico (uno por línea)</label><textarea name="hechos" required></textarea><label>¿Qué le pide al juez?</label><textarea name="pretensiones"></textarea>
      <div class="row"><div><label>¿Existe otro proceso judicial para su caso?</label><select name="otro_medio_judicial"><option value="no_se">No sé</option><option value="no">No</option><option value="si">Sí</option></select></div><div><label>¿Presentó otra tutela por lo mismo?</label><select name="tutela_previa"><option value="no">No</option><option value="si">Sí</option></select></div></div>
      <label class="check"><input type="checkbox" name="peticion_previa"> Presenté derecho de petición previo</label><label class="check"><input type="checkbox" name="urgente"> Es urgente</label>
      <label>Si es urgente, ¿qué medida necesita y por qué?</label><textarea name="urgencia_motivo"></textarea>${F.notif}`,
    recurso: (u) => `${F.id(u)}
      <div class="row"><div><label>Vía</label><select name="via"><option value="administrativo">Administrativa (entidad pública)</option><option value="judicial">Judicial (juzgado)</option></select></div><div><label>Recurso</label><select name="recurso"><option value="reposicion_apelacion">Reposición y en subsidio apelación</option><option value="reposicion">Reposición</option><option value="apelacion">Apelación</option><option value="queja">Queja</option></select></div><div><label>Fecha de notificación</label><input type="date" name="fecha_notificacion" required></div></div>
      <div class="row"><div><label>Decisión que controvierte (número y fecha)</label><input name="acto" required></div><div><label>Autoridad que la expidió</label><input name="autoridad" required></div><div><label>Radicado (si existe)</label><input name="radicado"></div></div>
      <label>Hechos</label><textarea name="hechos" required></textarea><label>¿Por qué no está de acuerdo?</label><textarea name="inconformidad" required></textarea><label>¿Qué pide?</label><textarea name="solicitud"></textarea>${F.notif}`,
    contrato: (u) => `${F.id(u)}
      <label>Tipo de contrato</label><select name="tipo_contrato"><option value="prestacion_servicios">Prestación de servicios</option><option value="arrendamiento_vivienda">Arrendamiento de vivienda urbana</option><option value="compraventa_mueble">Compraventa de bien mueble</option><option value="confidencialidad">Acuerdo de confidencialidad</option><option value="promesa_compraventa">Promesa de compraventa de inmueble</option><option value="otro">Otro</option></select>
      <p class="help">Usted figura como primera parte. Indique los datos de la otra parte.</p>
      <div class="row"><div><label>Nombre de la otra parte</label><input name="parte_b_nombre" required></div><div><label>Documento o NIT de la otra parte</label><input name="parte_b_documento"></div><div><label>Dirección o correo de la otra parte</label><input name="parte_b_direccion"></div></div>
      <label>Objeto del contrato</label><textarea name="objeto" required></textarea>
      <div class="row"><div><label>Precio, canon u honorarios</label><input name="valor"></div><div><label>Forma de pago</label><input name="forma_pago"></div><div><label>Duración</label><input name="plazo"></div></div>
      <div class="row"><div><label>Inmueble (solo arrendamiento o promesa)</label><input name="inmueble"></div><div><label>Su dirección o correo</label><input name="parte_a_direccion"></div></div>
      <label>Obligaciones especiales (una por línea)</label><textarea name="obligaciones"></textarea><label>Otras condiciones</label><textarea name="condiciones"></textarea>`,
    revision: (u) => `${F.id(u)}
      <div class="row"><div><label>¿Qué parte es usted en el contrato?</label><input name="rol_cliente" placeholder="Ej.: arrendatario, contratista" required></div></div>
      <label>Texto completo del contrato</label><textarea name="texto_contrato" rows="12" required></textarea>
      <label>¿Qué le preocupa del contrato?</label><textarea name="preocupaciones"></textarea>`,
    notarial: (u) => `${F.id(u)}
      <label>Trámite</label><select name="tramite" required><option value="poder_especial">Poder especial</option><option value="declaracion_extraproceso">Declaración extraproceso</option><option value="union_marital">Unión marital de hecho</option><option value="divorcio_mutuo_acuerdo">Divorcio de mutuo acuerdo</option><option value="sucesion_notarial">Sucesión ante notario</option><option value="cambio_nombre">Cambio de nombre</option><option value="compraventa_inmueble">Escritura de compraventa de inmueble</option></select>
      <div class="row"><div><label>Notaría (si ya la eligió)</label><input name="notaria"></div><div><label>Otros comparecientes</label><input name="otros_comparecientes"></div></div>
      <div class="row"><div><label>Apoderado (solo poder)</label><input name="apoderado_nombre"></div><div><label>Documento del apoderado</label><input name="apoderado_documento"></div><div><label>Ante quién obra el poder</label><input name="dirigido_a"></div></div>
      <label>Asunto o finalidad</label><textarea name="asunto"></textarea><label>Facultades del apoderado (solo poder)</label><input name="facultades"><label>Hechos o antecedentes</label><textarea name="hechos"></textarea>
      <p class="help">Los derechos notariales los fija la autoridad competente y se pagan en la notaría; no están incluidos en este servicio.</p>`,
    general: (u) => `${F.id(u)}
      <div class="row"><div><label>Destinatario</label><input name="destinatario" required></div><div><label>Dirección o correo del destinatario</label><input name="direccion_destinatario"></div><div><label>Asunto</label><input name="asunto"></div></div>
      <label>Hechos</label><textarea name="hechos" required></textarea><label>¿Qué solicita?</label><textarea name="solicitud" required></textarea>${F.notif}`,
  };

  function dataForm(k, user, box, onDone) {
    const kind = ['peticion', 'tutela', 'recurso', 'contrato', 'notarial'].includes(k.document_type) ? k.document_type : k.document_type === 'revision_contrato' ? 'revision' : 'general';
    box.innerHTML = `<form class="card" id="df"><h4>Datos para elaborar: ${esc(k.service_name)}</h4><div id="df-msg"></div>${FORMS[kind](user)}
      <p><button class="btn" type="submit">Elaborar documento</button></p>
      <p class="notice-ai">El Director de Inteligencia Jurídica coordina a los agentes (analista, investigador, redactor y auditor). Primero verá una vista previa; la descarga se habilita según su nivel y el pago confirmado.</p></form>`;
    const f = box.querySelector('#df');
    f.onsubmit = async (e) => {
      e.preventDefault(); const msg = box.querySelector('#df-msg');
      flash(msg, 'Elaborando… puede tardar unos segundos.', 'info');
      try { const r = await api(`/api/me/contracts/${k.id}/draft`, { method: 'POST', body: formData(f) }); onDone(r); } catch (err) { flash(msg, err.message, 'error'); }
    };
  }

  // ---------- Documento: los seis botones del flujo de entrega ----------
  async function documentCard(k, box, refresh) {
    const st = await api(`/api/me/drafts/${k.draft_id}/state`);
    const A = st.actions;
    const btn = (id, text, on, cls = 'ghost') => `<button class="btn sm ${cls}" id="${id}-${k.id}" ${on ? '' : 'disabled'}>${text}</button>`;
    box.innerHTML = `<p><strong>${esc(st.status_label)}</strong> · Versión ${st.version} ${st.reviewed_by ? `· Aprobado por ${esc(st.reviewed_by)} el ${dt(st.reviewed_at)}` : ''}</p>
      <div class="toolbar doc-actions">
        ${btn('pv', 'VISTA PREVIA', A.preview)}${btn('cr', 'SOLICITAR CORRECCIÓN', A.request_correction)}${btn('pay', 'PAGAR Y OBTENER DOCUMENTO', A.pay, 'gold')}
        ${A.download_docx ? `<a class="btn sm" href="/api/drafts/${k.draft_id}/download?format=docx">DESCARGAR WORD</a>` : btn('dw', 'DESCARGAR WORD', false)}
        ${A.download_pdf ? `<a class="btn sm" href="/api/drafts/${k.draft_id}/download?format=pdf">DESCARGAR PDF</a>` : btn('dp', 'DESCARGAR PDF', false)}
        ${btn('em', 'ENVIAR POR CORREO', A.send_email)}
      </div>
      ${st.reasons.length ? `<p class="help">${st.reasons.map(esc).join(' ')}</p>` : ''}
      <p class="help">Correcciones usadas: ${st.corrections.used} de ${st.corrections.included}.</p>
      ${k.level === 1 && k.status === 'aceptada' ? `<p><button class="btn sm ghost" id="up-${k.id}">Agregar revisión profesional de una abogada</button></p>` : ''}
      ${['pagada', 'entregada', 'en_revision'].includes(k.status) ? `<p><button class="btn sm ghost" id="rf-${k.id}">Solicitar devolución</button></p>` : ''}
      <div id="doc-extra-${k.id}"></div>`;
    const extra = box.querySelector(`#doc-extra-${k.id}`);
    const on = (id, fn) => { const el = box.querySelector(`#${id}-${k.id}`); if (el) el.onclick = fn; };
    on('pv', async () => { const p = await api(`/api/me/drafts/${k.draft_id}/preview`); extra.innerHTML = `<div class="preview" aria-label="Vista previa con marca de agua"><pre>${esc(p.body)}</pre></div>`; });
    on('cr', () => {
      extra.innerHTML = `<form class="card" id="cf-${k.id}"><label>¿Qué debe corregirse?</label><textarea name="note" required></textarea><label>Hechos corregidos (opcional; reemplaza los anteriores)</label><textarea name="hechos"></textarea><p class="help">Cambiar el destinatario o el tipo de documento requiere una nueva contratación.</p><p><button class="btn sm">Enviar corrección</button></p><div id="cm-${k.id}"></div></form>`;
      const f = extra.querySelector('form');
      f.onsubmit = async (e) => { e.preventDefault(); const v = formData(f); const changes = v.hechos ? { hechos: v.hechos } : {};
        try { await api(`/api/me/drafts/${k.draft_id}/corrections`, { method: 'POST', body: { note: v.note, changes } }); refresh(); } catch (err) { flash(extra.querySelector(`#cm-${k.id}`), err.message, 'error'); } };
    });
    on('pay', async () => { const r = await api(`/api/me/orders/${k.order_id}/pay`); location.href = r.pay_url; });
    on('em', async () => { try { const r = await api(`/api/me/drafts/${k.draft_id}/email`, { method: 'POST' }); flash(extra, r.note, 'ok'); } catch (err) { flash(extra, err.message, 'error'); } });
    on('up', () => {
      extra.innerHTML = `<div class="card"><p>Se cancelará la contratación actual (aún sin pagar) y se contratará el Nivel 2, con revisión individual de una abogada, al precio vigente. Se conserva el mismo documento.</p>
        <label class="check"><input type="checkbox" id="ua-${k.id}"> Acepto el precio y las condiciones del Nivel 2</label><button class="btn sm" id="ub-${k.id}">Confirmar</button><div id="um-${k.id}"></div></div>`;
      extra.querySelector(`#ub-${k.id}`).onclick = async () => {
        try { await api(`/api/me/contracts/${k.id}/upgrade`, { method: 'POST', body: { accepted: extra.querySelector(`#ua-${k.id}`).checked } }); refresh(); } catch (err) { flash(extra.querySelector(`#um-${k.id}`), err.message, 'error'); }
      };
    });
    on('rf', () => {
      extra.innerHTML = `<form class="card" id="rq-${k.id}"><label>Motivo de la solicitud de devolución</label><textarea name="reason" required minlength="10"></textarea><p class="help">Una abogada revisará su solicitud y le presentará las alternativas según la política de devoluciones aceptada.</p><p><button class="btn sm">Enviar solicitud</button></p></form>`;
      const f = extra.querySelector('form');
      f.onsubmit = async (e) => { e.preventDefault(); try { await api(`/api/me/contracts/${k.id}/refund`, { method: 'POST', body: formData(f) }); refresh(); } catch (err) { flash(extra, err.message, 'error'); } };
    });
  }

  // ---------- Contrataciones del expediente ----------
  async function contractsSection(c, user, box, refresh) {
    const [all, refunds] = await Promise.all([api('/api/me/contracts'), api('/api/me/refunds')]);
    const mine = all.filter((k) => k.case_id === c.id && k.status !== 'cancelada');
    box.innerHTML = `<section class="card"><h3>Documentos contratados</h3>${mine.length ? mine.map((k) => `<div class="card contract" id="k-${k.id}">
        <p><strong>${esc(k.service_name)}</strong> · Nivel ${k.level} · ${k.price_cop ? cop(k.price_cop) : 'por cotizar'} · ${esc(CONTRACT[k.status] || k.status)} · ${esc(k.number)}</p>
        <div id="kbody-${k.id}"></div></div>`).join('') : '<p class="help">Aún no ha contratado documentos para este expediente.</p>'}
      ${refunds.filter((r) => r.case_id === c.id).map((r) => refundHtml(r)).join('')}</section>`;
    for (const k of mine) {
      const kb = box.querySelector(`#kbody-${k.id}`);
      if (k.status === 'ofertada') {
        kb.innerHTML = `<p>Cotización: <strong>${cop(k.price_cop)}</strong></p><label class="check"><input type="checkbox" id="qa-${k.id}"> Acepto la cotización y las condiciones</label><button class="btn sm" id="qb-${k.id}">Aceptar cotización</button>`;
        kb.querySelector(`#qb-${k.id}`).onclick = async () => { try { await api(`/api/me/contracts/${k.id}/accept-quote`, { method: 'POST', body: { accepted: kb.querySelector(`#qa-${k.id}`).checked } }); refresh(); } catch (e) { flash(kb, e.message, 'error'); } };
      } else if (k.status === 'cotizacion_pendiente') kb.innerHTML = '<p class="help">La administración preparará su cotización individual y le notificará.</p>';
      else if (!k.draft_id && ['aceptada', 'pagada'].includes(k.status)) {
        kb.innerHTML = '<button class="btn sm">Ingresar datos y elaborar documento</button><div></div>';
        kb.querySelector('button').onclick = () => dataForm(k, user, kb.querySelector('div'), refresh);
      } else if (k.draft_id) await documentCard(k, kb, refresh);
    }
    box.querySelectorAll('[data-rdec]').forEach((b) => (b.onclick = async () => {
      const [id, choice, acc] = b.dataset.rdec.split(':');
      try { await api(`/api/me/refunds/${id}/decision`, { method: 'POST', body: { choice, accepted: acc === '1' } }); refresh(); } catch (e) { flash(box.querySelector('section'), e.message, 'error'); }
    }));
  }

  function refundHtml(r) {
    const head = `<p><strong>Solicitud ${esc(r.number)}</strong> · ${tag(r.status)} · Valor pagado ${cop(r.price_paid)}</p>`;
    if (r.status !== 'propuesta') return `<div class="card">${head}${r.amount_refund != null ? `<p>Valor a devolver: ${cop(r.amount_refund)}</p>` : ''}${r.receipt ? `<p>Comprobante: ${esc(r.receipt)}</p>` : ''}</div>`;
    return `<div class="card">${head}<p><strong>Causa:</strong> ${esc(r.cause_label)}</p><p><strong>Informe de la abogada:</strong> ${esc(r.lawyer_report)}</p>
      <p><strong>Valor que corresponde devolver:</strong> ${cop(r.amount_refund)}</p>${(r.deductions.notes || []).map((n) => `<p class="help">${esc(n)}</p>`).join('')}
      <p>Elija libremente una alternativa (no está obligado a aceptar bonos ni saldos):</p>
      <div class="toolbar">${r.alternatives.map((a) => `<button class="btn sm" data-rdec="${r.id}:${a.key}:1">${esc(a.label)}</button>`).join('')}<button class="btn sm ghost" data-rdec="${r.id}::0">No acepto la propuesta</button></div></div>`;
  }

  return { diagnosis, catalogPicker, contractsSection };
})();
