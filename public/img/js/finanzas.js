'use strict';
// Dirección de Inteligencia Contable, Financiera y de Talento Profesional (Fase 8, Etapa A).
// La usan la fundadora (administración) y el contador. Solo uso interno.
(async () => {
  const { api, esc, cop, dt, label, flash } = MCJ;
  MCJ.header();
  const user = await MCJ.currentUser();
  if (!user) { location.href = '/login.html'; return; }
  if (!['admin', 'contador'].includes(user.role)) { location.href = user.role === 'client' ? '/portal.html' : '/admin.html'; return; }
  const isAdmin = user.role === 'admin';
  document.querySelectorAll('[data-roles]').forEach((b) => { if (!b.dataset.roles.split(',').includes(user.role)) b.remove(); });
  // El contador debe activar el segundo factor antes de ver información financiera.
  const needs2fa = user.role === 'contador' && !user.totp_enabled;
  if (needs2fa) { document.querySelectorAll('.sidebar [data-tab]').forEach((b) => { if (b.dataset.tab !== 'seguridad') b.remove(); }); if (location.hash !== '#seguridad') location.hash = '#seguridad'; }

  const view = document.getElementById('view');
  const parseHash = () => { const [tab, q] = location.hash.slice(1).split('?'); return { tab: tab || 'resumen', params: new URLSearchParams(q || '') }; };
  const table = (heads, rows) => `<div class="table-wrap" tabindex="0" role="region" aria-label="Tabla (se puede desplazar con el teclado)"><table><thead><tr>${heads.map((h) => `<th${h.startsWith('#') ? ' class="num"' : ''}>${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${heads.length}" class="help">Sin registros.</td></tr>`}</tbody></table></div>`;
  const kpi = (v, l) => `<div class="kpi"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`;
  const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
  let CATS = null;
  const cats = async () => (CATS = CATS || await api('/api/finanzas/categorias'));
  const catLabel = (c) => (CATS && ((CATS.egresos[c] || CATS.ingresos_manuales[c] || {}).label || CATS.automaticas[c])) || label(c);
  const SEV = { alta: 'Alta', media: 'Media', baja: 'Baja' };

  // Filtro de periodo, en una sola fila encima del contenido.
  function periodForm(tab, params, extra = '') {
    return `<form class="toolbar" id="per" aria-label="Periodo">
      <div><label for="per-d">Desde</label><input id="per-d" name="desde" type="date" value="${esc(params.get('desde') || '')}"></div>
      <div><label for="per-h">Hasta</label><input id="per-h" name="hasta" type="date" value="${esc(params.get('hasta') || '')}"></div>${extra}
      <div><button class="btn sm" type="submit">Consultar</button></div></form>`;
  }
  function bindPeriod(tab) {
    const f = document.getElementById('per');
    f.onsubmit = (e) => { e.preventDefault(); location.hash = '#' + tab + '?' + qs(Object.fromEntries(new FormData(f))); };
  }
  const per = (params) => qs({ desde: params.get('desde') || '', hasta: params.get('hasta') || '' });

  const tabs = {
    panel() { location.href = '/admin.html'; },
    async seguridad() { view.innerHTML = '<h2>Mi seguridad</h2><div id="seg-box" class="card"></div>'; await MCJSeg.render(document.getElementById('seg-box')); },

    async resumen(params) {
      const d = await api('/api/finanzas/resumen?' + per(params));
      await cats();
      view.innerHTML = `<h2>Resumen del Director</h2>
        <p class="help">Periodo: ${esc(d.periodo.desde)} a ${esc(d.periodo.hasta)}. Sin fechas, se muestra el mes en curso.</p>
        ${periodForm('resumen', params)}
        <div class="alert info">${esc(d.aviso)}</div>
        <div class="grid c4">${kpi(cop(d.ingresos_recibidos), 'Ingresos recibidos')}${kpi(cop(d.egresos), 'Egresos')}${kpi(cop(d.resultado), 'Ingresos menos egresos')}${kpi(cop(d.pendiente_de_cobro), 'Pendiente de cobro (no es ingreso)')}
          ${kpi(cop(d.facturado), 'Recibido con factura')}${kpi(cop(d.sin_factura), 'Recibido sin factura')}${kpi(cop(d.egresos_pendientes_aprobacion), 'Gastos por aprobar')}${kpi(d.porcentaje_fundadora == null ? 'Por registrar' : d.porcentaje_fundadora + ' %', 'Participación de la fundadora')}</div>
        <div class="grid c2">
          <section class="card"><h3>Pendientes</h3>${d.pendientes.length ? `<ul>${d.pendientes.map((p) => `<li><strong>${esc(SEV[p.prioridad] || p.prioridad)}:</strong> ${esc(p.texto)} <span class="help">${esc(p.accion)}</span></li>`).join('')}</ul>` : '<p>No hay pendientes.</p>'}</section>
          <section class="card"><h3>Recomendaciones</h3><ul>${d.recomendaciones.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></section>
        </div>
        <div class="grid c2">
          <section class="card"><h3>Ingresos por mes</h3><div id="ch-ing"></div></section>
          <section class="card"><h3>Egresos por categoría</h3><div id="ch-egr"></div></section>
        </div>`;
      bindPeriod('resumen');
      MCJ.chartBars(document.getElementById('ch-ing'), d.por_mes, { labelKey: 'mes', valueKey: 'ingresos', format: cop, title: 'Mes' });
      MCJ.chartBars(document.getElementById('ch-egr'), d.egresos_por_categoria.map((r) => ({ c: `${catLabel(r.category)} (${r.nature || 'sin clasificar'})`, total: r.total })), { labelKey: 'c', valueKey: 'total', format: cop, title: 'Categoría' });
    },

    async ingresos(params) {
      const r = await api('/api/finanzas/ingresos?' + per(params));
      await cats();
      view.innerHTML = `<h2>Ingresos (agente de contabilidad e ingresos)</h2>
        ${periodForm('ingresos', params)}
        <p class="help">${esc(r.nota)}</p>
        <div class="grid c4">${kpi(cop(r.recibido), 'Recibido')}${kpi(cop(r.recibido_plataforma), 'Recibido en la plataforma')}${kpi(cop(r.recibido_externo), 'Recibido fuera de la plataforma')}${kpi(cop(r.facturado), `Facturado (${r.pagos_facturados} pagos)`)}
          ${kpi(cop(r.sin_factura), `Sin factura (${r.pagos_sin_factura} pagos)`)}${kpi(cop(r.pendiente_de_cobro), `Pendiente de cobro (${r.ordenes_pendientes} órdenes)`)}</div>
        <section class="card"><h3>Ingresos por servicio</h3><div id="ch-srv"></div></section>
        <section class="card"><h3>Registrar un ingreso recibido fuera de la plataforma</h3><div id="in-msg"></div>
          <form id="in-f" class="grid c3">
            <div><label for="in-c">Categoría</label><select id="in-c" name="category">${Object.entries(CATS.ingresos_manuales).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></div>
            <div><label for="in-k">Concepto</label><input id="in-k" name="concept" required maxlength="300"></div>
            <div><label for="in-v">Valor en pesos</label><input id="in-v" name="amount_cop" type="number" min="1" step="1" required></div>
            <div><label for="in-d">Fecha en que se recibió</label><input id="in-d" name="movement_date" type="date" required></div>
            <div><label for="in-r">Documento (factura, recibo)</label><input id="in-r" name="document_ref" maxlength="80"></div>
            <div><label for="in-m">Medio de pago</label><input id="in-m" name="payment_method" maxlength="40"></div>
            <div><button class="btn" type="submit">Registrar ingreso</button></div>
          </form><p class="help">Después de registrarlo, adjunte el soporte desde Gastos y movimientos.</p></section>
        <p><button class="btn sm ghost" id="sync" type="button">Sincronizar ahora los pagos de la plataforma</button></p>`;
      bindPeriod('ingresos');
      MCJ.chartBars(document.getElementById('ch-srv'), r.por_servicio.map((x) => ({ s: catLabel(x.servicio), total: x.total })), { labelKey: 's', valueKey: 'total', format: cop, title: 'Servicio' });
      const m = document.getElementById('in-msg');
      document.getElementById('in-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/movimientos', { method: 'POST', body: { kind: 'ingreso', ...Object.fromEntries(new FormData(e.target)) } }).then(() => { flash(m, 'Ingreso registrado.', 'ok'); e.target.reset(); }).catch((x) => flash(m, x.message, 'error')); };
      document.getElementById('sync').onclick = () => api('/api/finanzas/sincronizar', { method: 'POST' }).then((x) => { flash(m, `Sincronización hecha: ${x.ingresos_nuevos} ingreso(s) y ${x.devoluciones_nuevas} devolución(es) nuevas.`, 'ok'); }).catch((x) => flash(m, x.message, 'error'));
    },

    async movimientos(params) {
      const id = params.get('id');
      await cats();
      if (id) return detalle(id);
      const f = { tipo: params.get('tipo') || '', estado: params.get('estado') || '', aprobacion: params.get('aprobacion') || '', sin_soporte: params.get('sin_soporte') || '' };
      const [rows, provs] = await Promise.all([api('/api/finanzas/movimientos?' + qs({ desde: params.get('desde') || '', hasta: params.get('hasta') || '', ...f })), api('/api/finanzas/proveedores')]);
      const sel = (name, idv, lbl, opts) => `<div><label for="${idv}">${lbl}</label><select id="${idv}" name="${name}"><option value="">Todos</option>${opts.map(([v, t]) => `<option value="${v}" ${f[name] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></div>`;
      const extra = sel('tipo', 'fl-t', 'Tipo', [['ingreso', 'Ingresos'], ['egreso', 'Egresos']]) + sel('estado', 'fl-e', 'Estado', [['registrado', 'Registrado'], ['anulado', 'Anulado']])
        + sel('aprobacion', 'fl-a', 'Aprobación', [['aprobado', 'Aprobado'], ['pendiente', 'Pendiente'], ['rechazado', 'Rechazado']]) + sel('sin_soporte', 'fl-s', 'Soporte', [['1', 'Sin soporte']]);
      const subs = Object.entries(CATS.egresos).filter(([, v]) => v.sub);
      view.innerHTML = `<h2>Gastos y movimientos (agente de gastos y costos)</h2>
        ${periodForm('movimientos', params, extra)}
        <p><a class="btn sm ghost" href="/api/finanzas/movimientos.csv?${esc(qs({ desde: params.get('desde') || '', hasta: params.get('hasta') || '', ...f }))}">Descargar en CSV</a></p>
        ${table(['Fecha', 'Tipo', 'Categoría', 'Concepto', '#Valor', 'Proveedor', 'Aprobación', 'Estado', '#Soportes', ''], rows.map((r) => `<tr><td>${esc(r.movement_date)}</td><td>${esc(r.kind)}</td><td>${esc(catLabel(r.category))}${r.subcategory ? ' / ' + esc(label(r.subcategory)) : ''}</td><td>${esc(r.concept)}</td><td class="num">${cop(r.amount_cop)}</td><td>${esc(r.proveedor || '—')}</td><td>${esc(r.approval_status)}</td><td>${esc(r.status)}</td><td class="num">${r.source === 'manual' ? r.soportes : '—'}</td><td><a class="btn sm" href="#movimientos?id=${r.id}">Abrir</a></td></tr>`))}
        <section class="card"><h3>Registrar un gasto</h3><div id="eg-msg"></div>
          ${isAdmin ? '' : '<p class="help">Los gastos que registra el contador quedan pendientes hasta que la fundadora los apruebe.</p>'}
          <form id="eg-f" class="grid c3">
            <div><label for="eg-c">Categoría</label><select id="eg-c" name="category">${Object.entries(CATS.egresos).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></div>
            <div><label for="eg-s">Subcategoría (tecnología)</label><select id="eg-s" name="subcategory"><option value="">No aplica</option>${subs.map(([, v]) => v.sub.map((s) => `<option value="${s}">${esc(label(s))}</option>`).join('')).join('')}</select></div>
            <div><label for="eg-n">Naturaleza</label><select id="eg-n" name="nature"><option value="fijo">Fijo (se repite cada periodo)</option><option value="variable">Variable</option></select></div>
            <div><label for="eg-k">Concepto</label><input id="eg-k" name="concept" required maxlength="300"></div>
            <div><label for="eg-v">Valor en pesos</label><input id="eg-v" name="amount_cop" type="number" min="1" step="1" required></div>
            <div><label for="eg-d">Fecha</label><input id="eg-d" name="movement_date" type="date" required></div>
            <div><label for="eg-p">Proveedor</label><select id="eg-p" name="supplier_id"><option value="">Sin proveedor</option>${provs.filter((p) => p.active).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
            <div><label for="eg-r">Número de factura o documento</label><input id="eg-r" name="document_ref" maxlength="80"></div>
            <div><label for="eg-m">Medio de pago</label><input id="eg-m" name="payment_method" maxlength="40"></div>
            <div><button class="btn" type="submit">Registrar gasto</button></div>
          </form></section>`;
      bindPeriod('movimientos');
      const m = document.getElementById('eg-msg');
      document.getElementById('eg-f').onsubmit = (e) => {
        e.preventDefault();
        api('/api/finanzas/movimientos', { method: 'POST', body: { kind: 'egreso', ...Object.fromEntries(new FormData(e.target)) } })
          .then((r) => { location.hash = '#movimientos?id=' + r.id; }).catch((x) => flash(m, x.message, 'error'));
      };
    },

    async proveedores() {
      const rows = await api('/api/finanzas/proveedores');
      await cats();
      view.innerHTML = `<h2>Proveedores</h2><div id="pv-msg"></div>
        ${table(['Proveedor', 'NIT o documento', 'Categoría', 'Contacto', '#Total pagado', 'Estado', ''], rows.map((p) => `<tr><td>${esc(p.name)}</td><td>${esc(p.tax_id || '—')}</td><td>${esc(catLabel(p.category))}</td><td>${esc(p.contact || '—')}</td><td class="num">${cop(p.total_pagado)}</td><td>${p.active ? 'Activo' : 'Inactivo'}</td><td><button class="btn sm ghost" type="button" data-tg="${p.id}">${p.active ? 'Desactivar' : 'Activar'}</button></td></tr>`))}
        <section class="card"><h3>Nuevo proveedor</h3><form id="pv-f" class="grid c3">
          <div><label for="pv-n">Nombre o razón social</label><input id="pv-n" name="name" required maxlength="160"></div>
          <div><label for="pv-t">NIT o documento</label><input id="pv-t" name="tax_id" maxlength="30"></div>
          <div><label for="pv-c">Categoría</label><select id="pv-c" name="category">${Object.entries(CATS.egresos).map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`).join('')}</select></div>
          <div><label for="pv-k">Contacto</label><input id="pv-k" name="contact" maxlength="200"></div>
          <div><label for="pv-o">Notas</label><input id="pv-o" name="notes" maxlength="500"></div>
          <div><button class="btn" type="submit">Guardar proveedor</button></div></form></section>`;
      const m = document.getElementById('pv-msg');
      document.getElementById('pv-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/proveedores', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }).then(() => tabs.proveedores()).catch((x) => flash(m, x.message, 'error')); };
      view.querySelectorAll('[data-tg]').forEach((b) => (b.onclick = () => { const p = rows.find((r) => r.id === Number(b.dataset.tg)); api('/api/finanzas/proveedores/' + p.id, { method: 'PUT', body: { ...p, active: !p.active } }).then(() => tabs.proveedores()).catch((x) => flash(m, x.message, 'error')); }));
    },

    async tecnologia(params) {
      const t = await api('/api/finanzas/tecnologia?' + per(params));
      const p = t.precios || {};
      view.innerHTML = `<h2>Tecnología e inteligencia artificial</h2>
        ${periodForm('tecnologia', params)}
        <div class="grid c3">${kpi(cop(t.total_gastos_tecnologia), 'Gastos de tecnología registrados')}${kpi(t.costo_ia_estimado_cop == null ? 'Por configurar' : cop(t.costo_ia_estimado_cop), 'Costo estimado de la IA')}${kpi(t.ejecuciones_sin_ia, 'Ejecuciones en modo plantilla (sin costo de IA)')}</div>
        <p class="help">${esc(t.nota)}</p>
        <section class="card"><h3>Gastos de tecnología por tipo</h3>${table(['Tipo', '#Registros', '#Total'], t.gastos_tecnologia.map((g) => `<tr><td>${esc(label(g.subcategoria))}</td><td class="num">${g.n}</td><td class="num">${cop(g.total)}</td></tr>`))}</section>
        <section class="card"><h3>Consumo de IA por agente</h3>${table(['Agente', '#Ejecuciones', '#Tokens de entrada', '#Tokens de salida', '#Caché (lectura)', '#Caché (escritura)', '#Costo estimado'], t.consumo_ia.map((r) => `<tr><td>${esc(label(r.agent))}</td><td class="num">${r.ejecuciones}</td><td class="num">${Number(r.entrada).toLocaleString('es-CO')}</td><td class="num">${Number(r.salida).toLocaleString('es-CO')}</td><td class="num">${Number(r.cache_lectura).toLocaleString('es-CO')}</td><td class="num">${Number(r.cache_escritura).toLocaleString('es-CO')}</td><td class="num">${r.costo_estimado_cop == null ? '—' : cop(r.costo_estimado_cop)}</td></tr>`))}</section>
        <section class="card"><h3>Precios de la IA</h3><div id="ia-msg"></div>
          <p class="help">Registre los precios por millón de tokens tal como aparecen en la página oficial del proveedor o en su factura, y la tasa de cambio que usa su contador. ${t.precios ? `Últimos registrados el ${esc(p.fecha)} por ${esc(p.registrado_por)}. Fuente: ${esc(p.fuente)}.` : 'Aún no hay precios registrados.'}</p>
          <form id="ia-f" class="grid c3">
            <div><label for="ia-1">Entrada (USD por millón de tokens)</label><input id="ia-1" name="entrada_usd_mtok" type="number" min="0" step="0.01" value="${esc(p.entrada_usd_mtok ?? '')}" required></div>
            <div><label for="ia-2">Salida (USD por millón de tokens)</label><input id="ia-2" name="salida_usd_mtok" type="number" min="0" step="0.01" value="${esc(p.salida_usd_mtok ?? '')}" required></div>
            <div><label for="ia-3">Lectura de caché (USD por millón)</label><input id="ia-3" name="cache_lectura_usd_mtok" type="number" min="0" step="0.01" value="${esc(p.cache_lectura_usd_mtok ?? '')}" required></div>
            <div><label for="ia-4">Escritura de caché (USD por millón)</label><input id="ia-4" name="cache_escritura_usd_mtok" type="number" min="0" step="0.01" value="${esc(p.cache_escritura_usd_mtok ?? '')}" required></div>
            <div><label for="ia-5">Tasa de cambio (pesos por dólar)</label><input id="ia-5" name="trm_cop" type="number" min="1" step="0.01" value="${esc(p.trm_cop ?? '')}" required></div>
            <div><label for="ia-6">Fuente</label><input id="ia-6" name="fuente" maxlength="300" value="${esc(p.fuente || '')}" required></div>
            <div><button class="btn" type="submit">Guardar precios</button></div></form></section>`;
      bindPeriod('tecnologia');
      document.getElementById('ia-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/parametros/ia', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }).then(() => tabs.tecnologia(params)).catch((x) => flash(document.getElementById('ia-msg'), x.message, 'error')); };
    },

    async auditoria() {
      const a = await api('/api/finanzas/auditoria');
      view.innerHTML = `<h2>Auditoría financiera</h2><div class="alert info">${esc(a.nota)}</div>
        ${table(['Prioridad', 'Hallazgo', 'Propuesta de corrección', 'Referencias'], a.hallazgos.map((h) => `<tr><td>${esc(SEV[h.severidad])}</td><td>${esc(h.descripcion)}</td><td>${esc(h.propuesta)}</td><td>${h.referencias.length ? `<details><summary>${h.referencias.length} referencia(s)</summary><ul>${h.referencias.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></details>` : '—'}</td></tr>`))}
        <p class="help">Revisado: ${dt(a.revisado_en)}.</p>`;
    },

    async aprobaciones(params) {
      const st = params.get('estado') || 'pendiente';
      const rows = await api('/api/finanzas/aprobaciones?estado=' + st);
      view.innerHTML = `<h2>Aprobaciones</h2><div id="ap-msg"></div>
        <p class="help">Las decisiones sobre gastos, pagos, honorarios, contratación, presupuestos, políticas y accionistas son solo de la fundadora. Cada decisión queda registrada.</p>
        <div class="toolbar">${['pendiente', 'aprobada', 'rechazada'].map((s) => `<a class="btn sm ${s === st ? '' : 'ghost'}" href="#aprobaciones?estado=${s}">${esc(label(s))}s</a>`).join('')}</div>
        ${table(['Fecha', 'Solicitud', 'Detalle', '#Valor', 'Solicitado por', 'Estado', isAdmin && st === 'pendiente' ? 'Decisión' : 'Decidido por'], rows.map((r) => `<tr><td>${dt(r.created_at)}</td><td>${esc(r.title)}${r.entity === 'fin_ledger' ? ` <a href="#movimientos?id=${r.entity_id}">ver</a>` : ''}</td><td>${esc(r.detail || '')}</td><td class="num">${r.amount_cop ? cop(r.amount_cop) : '—'}</td><td>${esc(r.solicitado_por || r.requested_by_agent || '—')}</td><td>${esc(r.status)}</td>
          <td>${isAdmin && r.status === 'pendiente' ? `<label for="ap-n-${r.id}">Nota (obligatoria si rechaza)</label><input id="ap-n-${r.id}" maxlength="500"><button class="btn sm" type="button" data-ap="${r.id}" data-d="aprobada">Aprobar</button> <button class="btn sm ghost" type="button" data-ap="${r.id}" data-d="rechazada">Rechazar</button>` : esc(r.decidido_por ? `${r.decidido_por} (${dt(r.decided_at)})${r.decision_note ? ': ' + r.decision_note : ''}` : '—')}</td></tr>`))}`;
      view.querySelectorAll('[data-ap]').forEach((b) => (b.onclick = () => api(`/api/finanzas/aprobaciones/${b.dataset.ap}/decision`, { method: 'POST', body: { decision: b.dataset.d, note: document.getElementById('ap-n-' + b.dataset.ap).value } })
        .then(() => route()).catch((x) => flash(document.getElementById('ap-msg'), x.message, 'error'))));
    },

    async empresa() {
      const s = await api('/api/finanzas/empresa');
      const e = s.empresa;
      const founder = s.accionistas.find((h) => h.is_founder);
      view.innerHTML = `<h2>Empresa y composición accionaria</h2><div id="em-msg"></div>
        <section class="card"><h3>Protección de su propiedad</h3><ul>${s.protecciones.map((p) => `<li>${esc(p)}</li>`).join('')}</ul></section>
        <section class="card"><h3>Composición actual</h3>
          ${s.accionistas.length ? `<p>Su participación: <strong>${esc(s.porcentaje_fundadora)} %</strong>. Acciones registradas: ${esc(s.total_acciones)}${e.acciones_suscritas != null ? ` de ${esc(e.acciones_suscritas)} suscritas` : ''}. ${s.consistente ? '' : '<strong>Hay una diferencia entre las acciones registradas y las suscritas.</strong>'}</p>` : '<p>La composición accionaria aún no está registrada.</p>'}
          ${table(['Titular', 'Documento', '#Acciones', '#Porcentaje', 'Desde', 'Soporte'], s.accionistas.map((h) => `<tr><td>${esc(h.holder_name)}${h.is_founder ? ' (fundadora)' : ''}</td><td>${esc(h.holder_doc || '—')}</td><td class="num">${h.shares}</td><td class="num">${h.porcentaje} %</td><td>${esc(h.since_date)}</td><td>${esc(h.legal_support)}</td></tr>`))}</section>
        ${isAdmin ? `<section class="card"><h3>Datos de la empresa</h3><form id="em-f" class="grid c3">
            <div><label for="em-r">Razón social</label><input id="em-r" name="razon_social" maxlength="200" value="${esc(e.razon_social)}"></div>
            <div><label for="em-n">NIT</label><input id="em-n" name="nit" maxlength="30" value="${esc(e.nit)}"></div>
            <div><label for="em-t">Tipo de sociedad</label><input id="em-t" name="tipo_sociedad" maxlength="30" value="${esc(e.tipo_sociedad)}"></div>
            <div><label for="em-c">Contador externo (nombre)</label><input id="em-c" name="contador_externo" maxlength="160" value="${esc(e.contador_externo)}"></div>
            <div><label for="em-p">Programa contable que usa</label><input id="em-p" name="programa_contable" maxlength="80" value="${esc(e.programa_contable)}"></div>
            <div><label><input type="checkbox" name="constituida" ${e.constituida ? 'checked' : ''}> La sociedad ya está constituida</label></div>
            <div><button class="btn" type="submit">Guardar datos</button></div></form></section>
          ${!user.totp_enabled ? '<div class="alert warn">Para registrar o cambiar la composición accionaria debe activar el segundo factor en Mi seguridad.</div>' : ''}
          ${s.accionistas.length ? cambioForm(s, founder) : inicialForm(s)}` : '<p class="help">Solo la fundadora puede registrar o cambiar la composición accionaria.</p>'}
        <section class="card"><h3>Historial (no se puede borrar)</h3>${table(['Fecha', 'Acto', 'Detalle', 'Motivo', 'Soporte', 'Autorizado por'], s.historial.map((h) => `<tr><td>${dt(h.created_at)}</td><td>${esc(label(h.event))}</td><td>${esc(h.detalle.acciones ?? '')} acciones${h.detalle.destino ? ' a ' + esc(h.detalle.destino) : ''}${h.detalle.porcentaje_fundadora_despues != null ? ` · su participación: ${esc(h.detalle.porcentaje_fundadora_despues)} %` : ''}</td><td>${esc(h.reason)}</td><td>${esc(h.legal_support)}</td><td>${esc(h.autorizado_por)}</td></tr>`))}</section>`;
      const m = document.getElementById('em-msg');
      const err = (x) => flash(m, x.message, 'error');
      const ef = document.getElementById('em-f');
      if (ef) ef.onsubmit = (ev) => { ev.preventDefault(); const b = Object.fromEntries(new FormData(ef)); b.constituida = ef.elements.constituida.checked; api('/api/finanzas/empresa', { method: 'PUT', body: b }).then(() => flash(m, 'Datos guardados.', 'ok')).catch(err); };
      const fi = document.getElementById('ac-ini');
      if (fi) fi.onsubmit = (ev) => { ev.preventDefault(); api('/api/finanzas/accionistas/inicial', { method: 'POST', body: Object.fromEntries(new FormData(fi)) }).then(() => tabs.empresa()).catch(err); };
      const fc = document.getElementById('ac-cam');
      if (fc) {
        const body = () => { const b = Object.fromEntries(new FormData(fc)); b.acepto_reduccion = fc.elements.acepto_reduccion.checked; if (!b.to_id) delete b.to_id; return b; };
        document.getElementById('ac-prev').onclick = () => api('/api/finanzas/accionistas/cambios', { method: 'POST', body: { ...body(), vista_previa: true } })
          .then((r) => { const v = r.vista_previa; document.getElementById('ac-vp').innerHTML = `<div class="alert ${v.advertencia ? 'warn' : 'info'}" role="status">Su participación pasaría del ${esc(v.porcentaje_fundadora_antes)} % al ${esc(v.porcentaje_fundadora_despues)} %. ${esc(v.advertencia || '')}</div>`; }).catch(err);
        fc.onsubmit = (ev) => { ev.preventDefault(); api('/api/finanzas/accionistas/cambios', { method: 'POST', body: body() }).then(() => tabs.empresa()).catch(err); };
      }
    },
  };

  // ---------- Etapa B: talento profesional ----------
  const MOD_SHORT = { A: 'A · por servicio', B: 'B · periódico', C: 'C · laboral', E: 'E · accionaria' };
  Object.assign(tabs, {
    async equipo(params) {
      const t = await api('/api/finanzas/talento');
      const uid = params.get('id');
      if (uid) return fichaForm(t, Number(uid));
      view.innerHTML = `<h2>Equipo profesional</h2><div id="eq-msg"></div>
        <div class="alert info">Las decisiones sobre vinculación, honorarios e incentivos son solo de la fundadora. En Colombia prevalece la realidad de la relación sobre el nombre del contrato.</div>
        ${table(['Abogada', 'Modalidad', 'Acuerdo', 'Causación', '#Por pagar', '#Pagado', 'Alerta', ''], t.fichas.map((f) => `<tr><td>${esc(f.full_name)}</td><td>${f.modality ? esc(MOD_SHORT[f.modality]) : 'Sin ficha'}</td><td>${esc(f.agreement_ref || '—')}</td><td>${f.modality === 'A' ? esc(label(f.accrual)) : '—'}</td><td class="num">${cop(f.por_pagar)}</td><td class="num">${cop(f.pagado)}</td>
          <td>${f.alerta_realidad ? `<strong>Riesgo de contrato realidad</strong> (${f.indicadores_laborales.length} indicadores)` : '—'}</td><td>${isAdmin ? `<a class="btn sm" href="#equipo?id=${f.user_id}">${f.modality ? 'Editar' : 'Crear ficha'}</a>` : ''}</td></tr>`))}
        <section class="card"><h3>Honorarios por servicio (modalidad A)</h3>
          ${table(['Abogada', 'Servicio', 'Nivel', 'Honorario', ''], t.reglas.servicio.map((r) => `<tr><td>${esc(r.profesional || 'Todas')}</td><td>${esc(r.servicio || 'Todos')}</td><td>${r.level || 'Todos'}</td><td>${r.kind === 'valor' ? cop(r.value) : esc(r.value) + ' % del valor recibido'}</td><td>${isAdmin ? `<button class="btn sm ghost" type="button" data-off="servicio:${r.id}">Desactivar</button>` : ''}</td></tr>`))}
          ${isAdmin ? `<form id="rs-f" class="grid c3">
            <div><label for="rs-u">Abogada</label><select id="rs-u" name="user_id"><option value="">Todas</option>${t.fichas.map((f) => `<option value="${f.user_id}">${esc(f.full_name)}</option>`).join('')}</select></div>
            <div><label for="rs-s">Servicio</label><select id="rs-s" name="service_slug"><option value="">Todos</option>${t.servicios.map((s) => `<option value="${esc(s.slug)}">${esc(s.name)}</option>`).join('')}</select></div>
            <div><label for="rs-l">Nivel</label><select id="rs-l" name="level"><option value="">Todos</option><option>1</option><option>2</option><option>3</option></select></div>
            <div><label for="rs-k">Tipo</label><select id="rs-k" name="kind"><option value="valor">Valor fijo en pesos</option><option value="porcentaje">Porcentaje del valor recibido</option></select></div>
            <div><label for="rs-v">Valor</label><input id="rs-v" name="value" type="number" min="0" step="0.01" required></div>
            <div><button class="btn" type="submit">Agregar regla</button></div></form><p class="help">Si hay varias reglas, se usa la más específica (abogada, luego servicio, luego nivel).</p>` : ''}</section>
        <section class="card"><h3>Incentivos (modalidad D)</h3>
          ${table(['Abogada', 'Base', 'Incentivo', 'Condición', 'Pago', ''], t.reglas.incentivos.map((r) => `<tr><td>${esc(r.profesional)}</td><td>${r.base === 'ingresos_servicio' ? 'Ingresos de ' + esc(r.servicio) : 'Ingresos de sus servicios'}${r.min_base_cop ? ' (desde ' + cop(r.min_base_cop) + ')' : ''}</td><td>${r.kind === 'valor' ? cop(r.value) : esc(r.value) + ' %'}</td><td>${esc(r.condition_text)}</td><td>${esc(r.payment_terms || '—')}</td><td>${isAdmin ? `<button class="btn sm ghost" type="button" data-off="incentivo:${r.id}">Desactivar</button>` : ''}</td></tr>`))}
          ${isAdmin ? `<form id="ri-f" class="grid c3">
            <div><label for="ri-u">Abogada</label><select id="ri-u" name="user_id">${t.fichas.map((f) => `<option value="${f.user_id}">${esc(f.full_name)}</option>`).join('')}</select></div>
            <div><label for="ri-b">Base de cálculo</label><select id="ri-b" name="base"><option value="ingresos_profesional">Ingresos recibidos por sus servicios en el mes</option><option value="ingresos_servicio">Ingresos recibidos de un servicio</option></select></div>
            <div><label for="ri-s">Servicio (si aplica)</label><select id="ri-s" name="service_slug"><option value="">No aplica</option>${t.servicios.map((s) => `<option value="${esc(s.slug)}">${esc(s.name)}</option>`).join('')}</select></div>
            <div><label for="ri-k">Tipo</label><select id="ri-k" name="kind"><option value="porcentaje">Porcentaje de la base</option><option value="valor">Valor fijo en pesos</option></select></div>
            <div><label for="ri-v">Valor</label><input id="ri-v" name="value" type="number" min="0" step="0.01" required></div>
            <div><label for="ri-m">Base mínima para causarse (pesos)</label><input id="ri-m" name="min_base_cop" type="number" min="0" step="1"></div>
            <div><label for="ri-c">Condición</label><input id="ri-c" name="condition_text" required maxlength="500"></div>
            <div><label for="ri-p">Fecha o forma de pago</label><input id="ri-p" name="payment_terms" maxlength="300"></div>
            <div><label for="ri-a">Tratamiento contable (lo indica el contador)</label><input id="ri-a" name="accounting_note" maxlength="300"></div>
            <div><button class="btn" type="submit">Agregar incentivo</button></div></form>` : ''}</section>
        <section class="card"><h3>Comparar modalidades</h3><p class="help">Escriba sus propios datos. La comparación no inventa valores ni recomienda una modalidad por ser más barata.</p>
          <form id="cm-f" class="grid c3">
            <div><label for="cm-1">Servicios al mes</label><input id="cm-1" name="servicios_mes" type="number" min="0" step="1" required></div>
            <div><label for="cm-2">Ingreso promedio por servicio (pesos)</label><input id="cm-2" name="ingreso_promedio_servicio" type="number" min="0" step="1" required></div>
            <div><label for="cm-3">A: tipo de honorario</label><select id="cm-3" name="honorario_servicio_kind"><option value="valor">Valor fijo</option><option value="porcentaje">Porcentaje</option></select></div>
            <div><label for="cm-4">A: honorario por servicio</label><input id="cm-4" name="honorario_servicio_valor" type="number" min="0" step="0.01"></div>
            <div><label for="cm-5">B: honorario mensual</label><input id="cm-5" name="honorario_mensual" type="number" min="0" step="1"></div>
            <div><label for="cm-6">C: salario mensual</label><input id="cm-6" name="salario" type="number" min="0" step="1"></div>
            <div><label><input type="checkbox" name="recibe_auxilio"> C: recibe auxilio de transporte</label></div>
            <fieldset><legend>Cómo sería la relación en la práctica</legend>${Object.entries(t.realidad).map(([k, v]) => `<label><input type="checkbox" name="r_${k}"> ${esc(v)}</label>`).join('<br>')}</fieldset>
            <div><button class="btn" type="submit">Comparar</button></div></form><div id="cm-out"></div></section>
        ${isAdmin ? `<section class="card"><h3>Modalidad accionaria (E)</h3><p>Estado: <strong>${t.modalidad_e.habilitada ? 'habilitada' : 'no habilitada'}</strong>. Aunque la habilite, nadie recibe acciones de forma automática: cualquier cambio se registra solo en Empresa y accionistas, con todas sus protecciones.</p>
          <form id="me-f"><label for="me-c">Para ${t.modalidad_e.habilitada ? 'deshabilitarla pulse el botón' : 'habilitarla escriba ' + esc(t.frase_e)}</label><input id="me-c" name="confirmacion" autocomplete="off"> <button class="btn sm ghost" type="submit">${t.modalidad_e.habilitada ? 'Deshabilitar' : 'Habilitar'}</button></form></section>` : ''}`;
      const m = document.getElementById('eq-msg');
      const err = (x) => flash(m, x.message, 'error');
      const body = (f) => Object.fromEntries([...new FormData(f)].filter(([, v]) => v !== ''));
      const rs = document.getElementById('rs-f');
      if (rs) rs.onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/reglas/servicio', { method: 'POST', body: body(rs) }).then(() => tabs.equipo(params)).catch(err); };
      const ri = document.getElementById('ri-f');
      if (ri) ri.onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/reglas/incentivo', { method: 'POST', body: body(ri) }).then(() => tabs.equipo(params)).catch(err); };
      view.querySelectorAll('[data-off]').forEach((b) => (b.onclick = () => { const [tp, id] = b.dataset.off.split(':'); api(`/api/finanzas/reglas/${tp}/${id}`, { method: 'DELETE' }).then(() => tabs.equipo(params)).catch(err); }));
      const me = document.getElementById('me-f');
      if (me) me.onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/modalidad-e', { method: 'PUT', body: { habilitar: !t.modalidad_e.habilitada, confirmacion: me.elements.confirmacion.value } }).then(() => tabs.equipo(params)).catch(err); };
      const cm = document.getElementById('cm-f');
      cm.onsubmit = (e) => {
        e.preventDefault();
        const b = body(cm); b.recibe_auxilio = cm.elements.recibe_auxilio.checked;
        b.realidad = Object.fromEntries(Object.keys(t.realidad).map((k) => [k, cm.elements['r_' + k].checked]));
        api('/api/finanzas/talento/comparar', { method: 'POST', body: b }).then((r) => {
          document.getElementById('cm-out').innerHTML = `<div class="alert info" role="status">${esc(r.aviso)}</div>${r.alerta_realidad ? `<div class="alert warn">${esc(r.alerta_realidad)}</div>` : ''}
            ${table(['Modalidad', '#Costo mensual', '#Ingresos que genera', '#Margen', 'Obligaciones', 'Riesgos'], r.comparacion.map((x) => `<tr><td>${esc(x.nombre)}</td><td class="num">${x.costo_mensual == null ? '—' : cop(x.costo_mensual) + (x.costo_incompleto ? ' (incompleto)' : '')}</td><td class="num">${cop(x.ingresos_generados)}</td><td class="num">${x.margen == null ? '—' : cop(x.margen)}</td><td><ul>${x.obligaciones.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></td><td><ul>${x.riesgos.map((o) => `<li>${esc(o)}</li>`).join('')}</ul></td></tr>`))}`;
        }).catch(err);
      };
    },

    async honorarios(params) {
      const st = params.get('estado') || '';
      const rows = await api('/api/finanzas/honorarios?' + qs({ estado: st }));
      const SRC = { servicio: 'Por servicio', periodico: 'Periódico', nomina: 'Nómina', incentivo: 'Incentivo' };
      view.innerHTML = `<h2>Honorarios, nómina e incentivos</h2><div id="hn-msg"></div>
        <p class="help">Los honorarios por servicio se causan solo sobre pagos confirmados. Cada uno necesita la aprobación de la fundadora (en Aprobaciones) antes de registrar su pago. Una devolución nunca descuenta un honorario automáticamente.</p>
        <form id="cz-f" class="toolbar"><div><label for="cz-p">Periodo a causar</label><input id="cz-p" name="periodo" type="month" required></div><div><button class="btn sm" type="submit">Causar el periodo</button></div></form>
        <div class="toolbar">${[['', 'Todos'], ['causado', 'Por aprobar'], ['aprobado', 'Aprobados por pagar'], ['pagado', 'Pagados'], ['anulado', 'Anulados']].map(([v, t]) => `<a class="btn sm ${v === st ? '' : 'ghost'}" href="#honorarios${v ? '?estado=' + v : ''}">${t}</a>`).join('')}
          <a class="btn sm ghost" href="/api/finanzas/honorarios.csv?${esc(qs({ estado: st }))}">Descargar en CSV</a></div>
        ${table(['Periodo', 'Abogada', 'Tipo', 'Detalle', '#Valor', 'Estado', 'Pago'], rows.map((f) => `<tr><td>${esc(f.period)}</td><td>${esc(f.profesional)}</td><td>${esc(SRC[f.source])}</td><td>${esc(f.detail)}${f.refund_review ? ' <strong>(devolución por decidir)</strong>' : ''}</td><td class="num">${cop(f.amount_cop)}</td><td>${esc(f.status)}</td>
          <td>${f.status === 'aprobado' ? `<details><summary>Registrar pago</summary><form data-pay="${f.id}">
            <label for="pg-d-${f.id}">Fecha</label><input id="pg-d-${f.id}" name="movement_date" type="date" required>
            <label for="pg-i-${f.id}">${f.source === 'nomina' ? 'Comprobante de nómina' : 'Cuenta de cobro o factura'}</label><input id="pg-i-${f.id}" name="invoice_ref" required maxlength="80">
            <label for="pg-s-${f.id}">Planilla de seguridad social${f.source === 'periodico' ? ' (obligatoria)' : ''}</label><input id="pg-s-${f.id}" name="social_security_ref" maxlength="120">
            <label for="pg-m-${f.id}">Medio de pago</label><input id="pg-m-${f.id}" name="payment_method" maxlength="40"><button class="btn sm" type="submit">Registrar</button></form></details>` : f.status === 'pagado' ? esc(f.invoice_ref || '') + ' · ' + dt(f.paid_at) : '—'}</td></tr>`))}`;
      const m = document.getElementById('hn-msg');
      document.getElementById('cz-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/honorarios/causar', { method: 'POST', body: { periodo: e.target.elements.periodo.value } }).then((r) => {
        flash(m, `Periodo ${r.periodo}: ${r.creados} nuevo(s). ${r.sin_regla.length ? r.sin_regla.length + ' servicio(s) sin regla de honorario. ' : ''}${r.esperando_entrega ? r.esperando_entrega + ' esperan la entrega. ' : ''}${r.sin_profesional ? r.sin_profesional + ' pago(s) sin abogada asignada. ' : ''}${r.pendientes_parametro.join(' ')}`, 'ok'); }).catch((x) => flash(m, x.message, 'error')); };
      view.querySelectorAll('[data-pay]').forEach((f) => (f.onsubmit = (e) => { e.preventDefault(); api(`/api/finanzas/honorarios/${f.dataset.pay}/pago`, { method: 'POST', body: Object.fromEntries(new FormData(f)) }).then(() => route()).catch((x) => flash(m, x.message, 'error')); }));
    },

    async parametros() {
      const c = await api('/api/finanzas/parametros');
      view.innerHTML = `<h2>Parámetros laborales</h2><div id="pl-msg"></div>
        <div class="alert info">Ningún porcentaje viene precargado. El contador registra cada valor con su fuente oficial y la fecha desde la que rige. El salario mínimo (${c.smmlv ? cop(c.smmlv) : 'sin registrar'}) y el auxilio de transporte (${c.auxilio_transporte ? cop(c.auxilio_transporte) : 'sin registrar'}) se registran en el panel, en Configuración.</div>
        ${table(['Parámetro', 'Valor vigente', 'Desde', 'Fuente', 'Registrado por'], c.parametros.map((p) => `<tr><td>${esc(p.label)}</td><td>${p.vigente ? esc(p.vigente.value) + (p.unidad === '%' ? ' %' : ' COP') : '<strong>Por registrar</strong>'}</td><td>${p.vigente ? esc(p.vigente.valid_from) : '—'}</td><td>${p.vigente ? esc(p.vigente.source) : '—'}</td><td>${p.vigente ? esc(p.vigente.registrado_por || '') : '—'}</td></tr>`))}
        <section class="card"><h3>Registrar un valor</h3><form id="pl-f" class="grid c3">
          <div><label for="pl-k">Parámetro</label><select id="pl-k" name="key">${c.parametros.map((p) => `<option value="${p.key}">${esc(p.label)}</option>`).join('')}</select></div>
          <div><label for="pl-v">Valor</label><input id="pl-v" name="value" type="number" min="0" step="0.0001" required></div>
          <div><label for="pl-d">Rige desde</label><input id="pl-d" name="valid_from" type="date" required></div>
          <div><label for="pl-s">Fuente oficial</label><input id="pl-s" name="source" required maxlength="300"></div>
          <div><button class="btn" type="submit">Registrar</button></div></form></section>
        <section class="card"><h3>Calcular el costo de una vinculación laboral</h3><form id="cl-f" class="grid c3">
          <div><label for="cl-s">Salario mensual</label><input id="cl-s" name="salary" type="number" min="1" step="1" required></div>
          <div><label for="cl-a">Clase de riesgo ARL</label><select id="cl-a" name="arl_class"><option>I</option><option>II</option><option>III</option><option>IV</option><option>V</option></select></div>
          <div><label><input type="checkbox" name="transport_aid"> Recibe auxilio de transporte</label></div>
          <div><button class="btn" type="submit">Calcular</button></div></form><div id="cl-out"></div></section>`;
      const m = document.getElementById('pl-msg');
      document.getElementById('pl-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/parametros', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }).then(() => tabs.parametros()).catch((x) => flash(m, x.message, 'error')); };
      document.getElementById('cl-f').onsubmit = (e) => {
        e.preventDefault(); const f = e.target;
        api('/api/finanzas/costo-laboral', { method: 'POST', body: { salary: f.elements.salary.value, arl_class: f.elements.arl_class.value, transport_aid: f.elements.transport_aid.checked } }).then((r) => {
          document.getElementById('cl-out').innerHTML = `<div class="alert ${r.completo ? 'info' : 'warn'}" role="status">${esc(r.nota)}${r.faltantes.length ? ' Faltan: ' + esc(r.faltantes.join('; ')) + '.' : ''} ${esc(r.advertencias.join(' '))}</div>
            ${table(['Concepto', '#Valor mensual'], r.componentes.map((x) => `<tr><td>${esc(x.concepto)}</td><td class="num">${x.valor == null ? 'Por registrar' : cop(x.valor)}</td></tr>`))}<p><strong>Total estimado: ${cop(r.total)}</strong></p>`;
        }).catch((x) => flash(m, x.message, 'error'));
      };
    },

    async calendario() {
      const o = await api('/api/finanzas/obligaciones');
      const TIP = { impuesto: 'Impuesto', seguridad_social: 'Seguridad social', nomina: 'Nómina', reporte: 'Reporte', otro: 'Otro' };
      const per0 = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 7);
      view.innerHTML = `<h2>Calendario tributario y de nómina</h2><div id="ob-msg"></div>
        ${o.alertas.vencidas.length ? `<div class="alert error">${o.alertas.vencidas.length} obligación(es) vencida(s) sin marcar como cumplidas.</div>` : ''}
        ${o.alertas.proximas.length ? `<div class="alert warn">${o.alertas.proximas.length} obligación(es) vencen en los próximos 15 días.</div>` : ''}
        ${table(['Vence', 'Tipo', 'Obligación', 'Periodo', 'Responsable', 'Fuente', 'Estado', ''], o.lista.map((x) => `<tr><td>${esc(x.due_date)}</td><td>${esc(TIP[x.kind])}</td><td>${esc(x.title)}</td><td>${esc(x.period || '—')}</td><td>${esc(x.responsible || '—')}</td><td>${esc(x.source)}</td><td>${esc(label(x.status))}${x.evidence_ref ? ': ' + esc(x.evidence_ref) : ''}</td>
          <td>${x.status === 'pendiente' ? `<label for="ev-${x.id}">Soporte o motivo</label><input id="ev-${x.id}" maxlength="200"><button class="btn sm" type="button" data-ob="${x.id}" data-st="cumplida">Cumplida</button> <button class="btn sm ghost" type="button" data-ob="${x.id}" data-st="no_aplica">No aplica</button>` : ''}</td></tr>`))}
        <section class="card"><h3>Nueva obligación</h3><p class="help">Las fechas se toman del calendario tributario oficial o de la norma que corresponda; el sistema no las inventa.</p><form id="ob-f" class="grid c3">
          <div><label for="ob-k">Tipo</label><select id="ob-k" name="kind">${Object.entries(TIP).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
          <div><label for="ob-t">Obligación</label><input id="ob-t" name="title" required maxlength="200"></div>
          <div><label for="ob-p">Periodo</label><input id="ob-p" name="period" maxlength="20" placeholder="AAAA-MM"></div>
          <div><label for="ob-d">Vence</label><input id="ob-d" name="due_date" type="date" required></div>
          <div><label for="ob-r">Responsable</label><input id="ob-r" name="responsible" maxlength="120"></div>
          <div><label for="ob-v">Valor estimado (pesos)</label><input id="ob-v" name="amount_estimate" type="number" min="0" step="1"></div>
          <div><label for="ob-s">Fuente de la fecha</label><input id="ob-s" name="source" required maxlength="300"></div>
          <div><button class="btn" type="submit">Agregar</button></div></form></section>
        <section class="card"><h3>Obligaciones de cada vinculación</h3>${o.por_modalidad.length ? o.por_modalidad.map((p) => `<h4>${esc(p.profesional)}: ${esc(p.modalidad)}</h4><ul>${p.obligaciones.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`).join('') : '<p>Aún no hay fichas de vinculación.</p>'}</section>
        <section class="card"><h3>Información del periodo para el contador</h3><form id="ic-f" class="toolbar"><div><label for="ic-p">Periodo</label><input id="ic-p" name="periodo" type="month" value="${per0}" required></div><div><button class="btn sm" type="submit">Ver</button></div></form><div id="ic-out"></div></section>`;
      const m = document.getElementById('ob-msg');
      document.getElementById('ob-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/obligaciones', { method: 'POST', body: Object.fromEntries([...new FormData(e.target)].filter(([, v]) => v !== '')) }).then(() => tabs.calendario()).catch((x) => flash(m, x.message, 'error')); };
      view.querySelectorAll('[data-ob]').forEach((b) => (b.onclick = () => api('/api/finanzas/obligaciones/' + b.dataset.ob, { method: 'PUT', body: { status: b.dataset.st, evidence_ref: document.getElementById('ev-' + b.dataset.ob).value } }).then(() => tabs.calendario()).catch((x) => flash(m, x.message, 'error'))));
      document.getElementById('ic-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/informe-contador?periodo=' + e.target.elements.periodo.value).then((r) => {
        document.getElementById('ic-out').innerHTML = `<h4>Ingresos</h4>${table(['Categoría', '#Registros', '#Total'], r.ingresos.map((x) => `<tr><td>${esc(catLabel(x.category))}</td><td class="num">${x.n}</td><td class="num">${cop(x.total)}</td></tr>`))}
          <h4>Egresos</h4>${table(['Categoría', 'Naturaleza', '#Registros', '#Total'], r.egresos.map((x) => `<tr><td>${esc(catLabel(x.category))}</td><td>${esc(x.nature || '—')}</td><td class="num">${x.n}</td><td class="num">${cop(x.total)}</td></tr>`))}
          <h4>Pagos a profesionales</h4>${table(['Abogada', 'Tipo', 'Estado', '#Total'], r.honorarios.map((x) => `<tr><td>${esc(x.profesional)}</td><td>${esc(x.source)}</td><td>${esc(x.status)}</td><td class="num">${cop(x.total)}</td></tr>`))}
          <p>Movimientos sin soporte: <strong>${r.sin_soporte}</strong>. Pagos recibidos sin factura: <strong>${r.pagos_sin_factura.n}</strong> (${cop(r.pagos_sin_factura.total)}).</p>`; }).catch((x) => flash(m, x.message, 'error')); };
    },

    async banco(params) {
      const b = await api('/api/finanzas/banco?' + per(params));
      view.innerHTML = `<h2>Conciliación bancaria</h2><div id="bc-msg"></div>
        ${periodForm('banco', params)}
        <p class="help">${esc(b.nota)}</p>
        <div class="grid c4">${kpi(b.conciliadas, 'Líneas conciliadas')}${kpi(b.pendientes, 'Líneas pendientes')}${kpi(b.ignoradas, 'Líneas que no corresponden')}${kpi(b.movimientos_sin_extracto.length, 'Movimientos del libro sin línea en el extracto')}</div>
        <section class="card"><h3>Importar extracto</h3><p class="help">Archivo CSV con tres columnas: fecha, descripción y valor (los egresos en negativo). Volver a importar el mismo extracto no duplica líneas.</p>
          <form id="bc-f" class="grid c3"><div><label for="bc-a">Cuenta</label><input id="bc-a" name="account" maxlength="60" value="principal"></div>
          <div><label for="bc-file">Extracto (CSV)</label><input id="bc-file" name="file" type="file" accept=".csv,text/csv" required></div><div><button class="btn" type="submit">Importar</button></div></form></section>
        ${table(['Fecha', 'Cuenta', 'Descripción', '#Valor', 'Estado', 'Movimiento del libro', ''], b.lineas.map((l) => `<tr><td>${esc(l.line_date)}</td><td>${esc(l.account)}</td><td>${esc(l.description)}</td><td class="num">${cop(l.amount_cop)}</td><td>${esc(l.match_status)}</td><td>${esc(l.movimiento || l.note || '—')}</td>
          <td>${l.match_status === 'pendiente' ? `<label for="bm-${l.id}">Movimiento</label><select id="bm-${l.id}"><option value="">Elija…</option>${b.movimientos_sin_extracto.filter((x) => x.amount_cop === Math.abs(l.amount_cop) && (x.kind === 'ingreso') === (l.amount_cop > 0)).map((x) => `<option value="${x.id}">${esc(x.movement_date)} · ${esc(x.concept)}</option>`).join('')}</select><button class="btn sm" type="button" data-bm="${l.id}">Conciliar</button>
            <label for="bn-${l.id}">O explique por qué no corresponde</label><input id="bn-${l.id}" maxlength="300"><button class="btn sm ghost" type="button" data-bi="${l.id}">No corresponde</button>` : ''}</td></tr>`))}`;
      bindPeriod('banco');
      const m = document.getElementById('bc-msg');
      const err = (x) => flash(m, x.message, 'error');
      document.getElementById('bc-f').onsubmit = (e) => { e.preventDefault(); const fd = new FormData(); fd.append('account', e.target.elements.account.value); fd.append('file', document.getElementById('bc-file').files[0]);
        api('/api/finanzas/banco/importar', { method: 'POST', body: fd }).then((r) => { tabs.banco(params).then(() => flash(document.getElementById('bc-msg'), `${r.nuevas} línea(s) nuevas, ${r.repetidas} ya importadas, ${r.conciliadas_automaticamente} conciliadas automáticamente. ${r.errores.join(' ')}`, 'ok')); }).catch(err); };
      view.querySelectorAll('[data-bm]').forEach((b2) => (b2.onclick = () => api('/api/finanzas/banco/' + b2.dataset.bm, { method: 'POST', body: { ledger_id: document.getElementById('bm-' + b2.dataset.bm).value } }).then(() => tabs.banco(params)).catch(err)));
      view.querySelectorAll('[data-bi]').forEach((b2) => (b2.onclick = () => api('/api/finanzas/banco/' + b2.dataset.bi, { method: 'POST', body: { ignorar: true, note: document.getElementById('bn-' + b2.dataset.bi).value } }).then(() => tabs.banco(params)).catch(err)));
    },
  });

  async function fichaForm(t, uid) {
    const f = t.fichas.find((x) => x.user_id === uid);
    if (!f) { view.innerHTML = '<div class="alert error">Abogada no encontrada.</div>'; return; }
    const mods = Object.entries(t.modalidades).filter(([k]) => k !== 'D' && (k !== 'E' || t.modalidad_e.habilitada));
    view.innerHTML = `<p><a href="#equipo">← Volver al equipo</a></p><h2>Vinculación de ${esc(f.full_name)}</h2><div id="fi-msg"></div>
      <form id="fi-f" class="grid c3">
        <div><label for="fi-m">Modalidad principal</label><select id="fi-m" name="modality">${mods.map(([k, v]) => `<option value="${k}" ${f.modality === k ? 'selected' : ''}>${k} · ${esc(v)}</option>`).join('')}</select></div>
        <div><label for="fi-d">Desde</label><input id="fi-d" name="since_date" type="date" required value="${esc(f.since_date || '')}"></div>
        <div><label for="fi-r">Documento del acuerdo</label><input id="fi-r" name="agreement_ref" required maxlength="200" value="${esc(f.agreement_ref || '')}"></div>
        <div><label for="fi-c">Causación (modalidad A)</label><select id="fi-c" name="accrual"><option value="pago_recibido" ${f.accrual !== 'pago_y_entrega' ? 'selected' : ''}>Cuando el cliente paga</option><option value="pago_y_entrega" ${f.accrual === 'pago_y_entrega' ? 'selected' : ''}>Cuando el cliente paga y se entrega el trabajo</option></select></div>
        <div><label for="fi-b">Valor mensual (modalidad B)</label><input id="fi-b" name="monthly_amount" type="number" min="1" step="1" value="${esc(f.monthly_amount || '')}"></div>
        <div><label for="fi-s">Salario (modalidad C)</label><input id="fi-s" name="salary" type="number" min="1" step="1" value="${esc(f.salary || '')}"></div>
        <div><label for="fi-a">Clase de riesgo ARL (C)</label><select id="fi-a" name="arl_class">${['I', 'II', 'III', 'IV', 'V'].map((c) => `<option ${f.arl_class === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div><label><input type="checkbox" name="transport_aid" ${f.transport_aid ? 'checked' : ''}> Recibe auxilio de transporte (C)</label></div>
        <div><label><input type="checkbox" name="active" ${f.active === 0 ? '' : 'checked'}> Vinculación activa</label></div>
        <div><label for="fi-t">Condiciones del acuerdo</label><textarea id="fi-t" name="agreement_terms" maxlength="2000">${esc(f.agreement_terms || '')}</textarea></div>
        <fieldset><legend>Cómo es la relación en la práctica</legend>${Object.entries(t.realidad).map(([k, v]) => `<label><input type="checkbox" name="r_${k}" ${f.realidad && f.realidad[k] ? 'checked' : ''}> ${esc(v)}</label>`).join('<br>')}</fieldset>
        <div><button class="btn" type="submit">Guardar vinculación</button></div></form>`;
    const fm = document.getElementById('fi-f');
    fm.onsubmit = (e) => {
      e.preventDefault();
      const b = Object.fromEntries([...new FormData(fm)].filter(([k, v]) => v !== '' && !k.startsWith('r_')));
      b.transport_aid = fm.elements.transport_aid.checked; b.active = fm.elements.active.checked;
      b.realidad = Object.fromEntries(Object.keys(t.realidad).map((k) => [k, fm.elements['r_' + k].checked]));
      api('/api/finanzas/talento/' + uid, { method: 'PUT', body: b }).then((r) => { if (r.alerta_realidad) flash(document.getElementById('fi-msg'), r.alerta_realidad, 'warn'); else location.hash = '#equipo'; }).catch((x) => flash(document.getElementById('fi-msg'), x.message, 'error'));
    };
  }

  // ---------- Etapa C: análisis y decisiones ----------
  const pctTxt = (v) => (v == null ? '—' : v + ' %');
  const copN = (v) => (v == null ? 'Por configurar' : cop(v));
  Object.assign(tabs, {
    async panel_fundadora(params) {
      await cats();
      const t = await api('/api/finanzas/talento');
      const q = qs({ desde: params.get('desde') || '', hasta: params.get('hasta') || '', servicio: params.get('servicio') || '', categoria: params.get('categoria') || '' });
      const p = await api('/api/finanzas/panel?' + q);
      const f = p.finanzas_generales, e = p.equipo_profesional, c = p.crecimiento;
      const sel = (name, idv, lbl, opts) => `<div><label for="${idv}">${lbl}</label><select id="${idv}" name="${name}"><option value="">Todos</option>${opts.map(([v, tx]) => `<option value="${esc(v)}" ${params.get(name) === v ? 'selected' : ''}>${esc(tx)}</option>`).join('')}</select></div>`;
      const extra = sel('servicio', 'pf-s', 'Servicio', t.servicios.map((s) => [s.slug, s.name])) + sel('categoria', 'pf-c', 'Categoría de gasto', Object.entries(CATS.egresos).map(([k, v]) => [k, v.label]).concat([['devoluciones', 'Devoluciones']]));
      view.innerHTML = `<h2>Panel de la fundadora</h2>
        <p class="help">Periodo: ${esc(p.periodo.desde)} a ${esc(p.periodo.hasta)}. Sin fechas, se muestra el mes en curso.</p>
        ${periodForm('panel_fundadora', params, extra)}
        <p><a class="btn sm" href="/api/finanzas/informe.pdf?${esc(qs({ desde: p.periodo.desde, hasta: p.periodo.hasta }))}">Descargar informe gerencial (PDF)</a> <a class="btn sm ghost" href="/api/finanzas/informe.csv?${esc(qs({ desde: p.periodo.desde, hasta: p.periodo.hasta }))}">Descargar informe (CSV)</a></p>
        <div class="alert info">${esc(p.aviso)}</div>
        <section class="card"><h3>1. Finanzas generales</h3>
          <div class="grid c4">${kpi(cop(f.ingresos), 'Ingresos recibidos')}${kpi(cop(f.egresos), 'Egresos')}${kpi(cop(f.resultado), 'Resultado')}${kpi(copN(f.disponible), 'Efectivo disponible (después de reserva y compromisos)')}</div>
          ${f.alertas.length ? `<ul>${f.alertas.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
          <div class="grid c2"><div><h4>Ingresos por mes (últimos 6 meses)</h4><div id="pf-ing"></div></div><div><h4>Egresos por mes</h4><div id="pf-egr"></div></div></div>
          <h4>Rentabilidad por servicio (estimada)</h4>
          ${table(['Servicio', '#Servicios', '#Ingresos', '#Margen', '#Margen %', 'Alerta'], f.rentabilidad.servicios.map((s) => `<tr><td>${esc(s.servicio)}</td><td class="num">${s.servicios}</td><td class="num">${cop(s.ingresos)}</td><td class="num">${cop(s.margen)}</td><td class="num">${pctTxt(s.margen_pct)}</td><td>${s.bajo_margen_minimo ? '<strong>Debajo de su margen mínimo</strong>' : '—'}</td></tr>`))}
          <p class="help">${esc(f.rentabilidad.nota)}</p>
          <h4>Egresos por categoría</h4>${table(['Categoría', 'Tipo', 'Naturaleza', '#Registros', '#Total'], f.egresos_detalle.map((x) => `<tr><td>${esc(catLabel(x.category))}</td><td>${esc(label(x.sub) || '—')}</td><td>${esc(x.nature || '—')}</td><td class="num">${x.n}</td><td class="num">${cop(x.total)}</td></tr>`))}</section>
        <section class="card"><h3>2. Equipo profesional</h3>
          ${table(['Abogada', 'Modalidad', '#Por pagar', '#Pagado (total)', 'Alerta'], e.fichas.map((x) => `<tr><td>${esc(x.nombre)}</td><td>${esc(x.modalidad)}</td><td class="num">${cop(x.por_pagar)}</td><td class="num">${cop(x.pagado)}</td><td>${x.alerta_realidad ? '<strong>Riesgo de contrato realidad</strong>' : '—'}</td></tr>`))}
          <h4>Pagos del periodo</h4>${table(['Abogada', 'Tipo', '#Pagado', '#Pendiente'], e.pagos_periodo.map((x) => `<tr><td>${esc(x.profesional)}</td><td>${esc(x.source)}</td><td class="num">${cop(x.pagado)}</td><td class="num">${cop(x.pendiente)}</td></tr>`))}</section>
        <section class="card"><h3>3. Crecimiento</h3>
          <div class="grid c4">${kpi(c.punto_equilibrio_servicios ?? '—', 'Servicios al mes para cubrir costos fijos')}${kpi(pctTxt(c.uso_capacidad_pct), 'Uso de la capacidad del equipo')}${kpi(copN(c.capacidad_pago_fijo_nuevo), 'Capacidad para un pago fijo nuevo (conservador)')}${kpi(c.abogadas_activas, 'Abogadas activas')}</div>
          <ul>${c.lectura.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
          <h4>Proyección de caja (estimada)</h4>${table(['Mes', '#Ingresos', '#Egresos', '#Neto', '#Saldo'], c.proyeccion.map((x) => `<tr><td>${esc(x.mes)}</td><td class="num">${cop(x.ingresos_proyectados)}</td><td class="num">${cop(x.egresos_proyectados)}</td><td class="num">${cop(x.neto_proyectado)}</td><td class="num">${copN(x.saldo_proyectado)}</td></tr>`))}
          <p class="help">${esc(c.aviso)}</p></section>`;
      bindPeriod('panel_fundadora');
      MCJ.chartBars(document.getElementById('pf-ing'), f.por_mes, { labelKey: 'mes', valueKey: 'ingresos', format: cop, title: 'Mes' });
      MCJ.chartBars(document.getElementById('pf-egr'), f.por_mes, { labelKey: 'mes', valueKey: 'egresos', format: cop, title: 'Mes' });
    },

    async flujo() {
      const f = await api('/api/finanzas/flujo');
      const s = f.saldo_inicial;
      view.innerHTML = `<h2>Flujo de caja y capacidad de pago</h2><div id="fl-msg"></div><p class="help">${esc(f.nota)}</p>
        <div class="grid c4">${kpi(copN(f.caja_actual), 'Efectivo según el libro')}${kpi(f.reserva_pct == null ? 'Por fijar' : cop(f.reserva), `Reserva (${pctTxt(f.reserva_pct)})`)}${kpi(cop(f.comprometido), 'Comprometido a 30 días')}${kpi(copN(f.disponible), 'Disponible')}</div>
        ${f.alertas.length ? `<div class="alert warn"><ul>${f.alertas.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
        <p>Capacidad para asumir un pago fijo nuevo (escenario conservador): <strong>${copN(f.capacidad_pago_fijo_nuevo)}</strong> al mes.</p>
        <h3>Proyección (estimada)</h3>${table(['Mes', '#Ingresos', '#Egresos', '#Neto', '#Saldo proyectado'], f.proyeccion.map((x) => `<tr><td>${esc(x.mes)}</td><td class="num">${cop(x.ingresos_proyectados)}</td><td class="num">${cop(x.egresos_proyectados)}</td><td class="num">${cop(x.neto_proyectado)}</td><td class="num">${copN(x.saldo_proyectado)}</td></tr>`))}
        <section class="card"><h3>Saldo bancario de partida</h3><p class="help">${s ? `Registrado: ${cop(s.valor)} al ${esc(s.fecha)} (${esc(s.fuente)}), por ${esc(s.registrado_por)}.` : 'Registre el saldo de su cuenta en una fecha, tomado del extracto. Desde ahí el sistema suma los movimientos del libro.'}</p>
          <form id="sl-f" class="grid c3"><div><label for="sl-v">Saldo en pesos</label><input id="sl-v" name="valor" type="number" step="1" required></div><div><label for="sl-d">Fecha del saldo</label><input id="sl-d" name="fecha" type="date" required></div>
          <div><label for="sl-s">Fuente</label><input id="sl-s" name="fuente" required maxlength="300" placeholder="Extracto bancario"></div><div><button class="btn" type="submit">Guardar saldo</button></div></form></section>`;
      document.getElementById('sl-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/saldo-inicial', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }).then(() => tabs.flujo()).catch((x) => flash(document.getElementById('fl-msg'), x.message, 'error')); };
    },

    async rentabilidad(params) {
      const r = await api('/api/finanzas/rentabilidad?' + per(params));
      view.innerHTML = `<h2>Rentabilidad por servicio</h2>${periodForm('rentabilidad', params)}<p class="help">${esc(r.nota)}</p>
        ${r.margen_minimo_pct == null ? '<div class="alert info">Usted aún no ha fijado un margen mínimo (en Políticas).</div>' : ''}
        ${table(['Servicio', '#Servicios', '#Ingresos', '#Honorarios', '#Devoluciones', '#Comisión de pago', '#Impuestos estimados', '#IA asignada', '#Operación asignada', '#Margen', '#Margen %'], r.servicios.map((s) => `<tr><td>${esc(s.servicio)}${s.bajo_margen_minimo ? ' <strong>(debajo del mínimo)</strong>' : ''}</td><td class="num">${s.servicios}</td><td class="num">${cop(s.ingresos)}</td><td class="num">${cop(s.honorarios)}</td><td class="num">${cop(s.devoluciones)}</td><td class="num">${copN(s.comision_pago)}</td><td class="num">${copN(s.impuestos_estimados)}</td><td class="num">${copN(s.ia_asignada)}</td><td class="num">${cop(s.operacion_asignada)}</td><td class="num">${cop(s.margen)}</td><td class="num">${pctTxt(s.margen_pct)}</td></tr>`))}`;
      bindPeriod('rentabilidad');
    },

    async simulador() {
      view.innerHTML = `<h2>Simulador y crecimiento</h2><div id="sm-msg"></div>
        <section class="card"><h3>Simulador de tres escenarios</h3><p class="help">Deje en blanco lo que quiera tomar de su historial (últimos tres meses completos). El sistema no inventa cifras: si no hay historial, le pedirá los datos.</p>
          <form id="sm-f" class="grid c3">
            <div><label for="sm-1">Servicios al mes · conservador</label><input id="sm-1" name="servicios_conservador" type="number" min="0" step="1"></div>
            <div><label for="sm-2">Servicios al mes · intermedio</label><input id="sm-2" name="servicios_intermedio" type="number" min="0" step="1"></div>
            <div><label for="sm-3">Servicios al mes · crecimiento</label><input id="sm-3" name="servicios_crecimiento" type="number" min="0" step="1"></div>
            <div><label for="sm-4">Ingreso promedio por servicio</label><input id="sm-4" name="ingreso_promedio" type="number" min="0" step="1"></div>
            <div><label for="sm-5">Costo variable por servicio (honorario)</label><input id="sm-5" name="costo_variable_por_servicio" type="number" min="0" step="1"></div>
            <div><label for="sm-6">Costos fijos mensuales</label><input id="sm-6" name="costos_fijos" type="number" min="0" step="1"></div>
            <div><label for="sm-7">Compromiso fijo nuevo que evalúa (por ejemplo, otra profesional)</label><input id="sm-7" name="nuevo_compromiso_fijo" type="number" min="0" step="1"></div>
            <div><button class="btn" type="submit">Simular</button></div></form><div id="sm-out"></div></section>
        <section class="card"><h3>Planificador de crecimiento</h3>
          <form id="cr-f" class="grid c3">
            <div><label for="cr-1">Servicios que puede atender una abogada al mes</label><input id="cr-1" name="capacidad_por_abogada" type="number" min="1" step="1"></div>
            <div><label for="cr-2">Demanda esperada (servicios al mes)</label><input id="cr-2" name="demanda_mes" type="number" min="0" step="1"></div>
            <div><label for="cr-3">Costo mensual de una nueva profesional</label><input id="cr-3" name="costo_nueva_profesional" type="number" min="0" step="1"></div>
            <div><label for="cr-4">Costos únicos de expansión</label><input id="cr-4" name="costos_expansion" type="number" min="0" step="1"></div>
            <div><button class="btn" type="submit">Analizar</button></div></form><div id="cr-out"></div></section>`;
      const m = document.getElementById('sm-msg');
      const body = (f) => Object.fromEntries([...new FormData(f)].filter(([, v]) => v !== ''));
      document.getElementById('sm-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/simulador', { method: 'POST', body: body(e.target) }).then((r) => {
        document.getElementById('sm-out').innerHTML = table(['Escenario', '#Servicios al mes', '#Ingresos', '#Costos variables', '#Costos fijos', '#Resultado', '#Reserva', '#Después de reserva', 'Margen'], r.escenarios.map((x) => `<tr><td>${esc(x.escenario)}</td><td class="num">${x.servicios_mes}</td><td class="num">${cop(x.ingresos)}</td><td class="num">${cop(x.costos_variables)}</td><td class="num">${cop(x.costos_fijos)}</td><td class="num">${cop(x.resultado)}</td><td class="num">${copN(x.reserva)}</td><td class="num">${copN(x.resultado_despues_reserva)}</td><td>${pctTxt(x.margen_pct)}${x.cumple_margen_minimo === false ? ' (debajo del mínimo)' : ''}</td></tr>`))
          + `<h4>Supuestos</h4><ul>${r.supuestos.map((s) => `<li>${esc(s)}</li>`).join('')}</ul><h4>Límites</h4><ul>${r.limites.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`; }).catch((x) => flash(m, x.message, 'error')); };
      document.getElementById('cr-f').onsubmit = (e) => { e.preventDefault(); api('/api/finanzas/crecimiento', { method: 'POST', body: body(e.target) }).then((c) => {
        const n = c.nueva_profesional;
        document.getElementById('cr-out').innerHTML = `<div class="grid c4">${kpi(c.punto_equilibrio_servicios ?? '—', 'Punto de equilibrio (servicios al mes)')}${kpi(pctTxt(c.uso_capacidad_pct), 'Uso de la capacidad')}${kpi(c.capacidad_total ?? '—', 'Capacidad total (servicios al mes)')}${kpi(copN(c.capacidad_pago_fijo_nuevo), 'Capacidad de pago fijo nuevo')}</div>
          ${c.fuente_capacidad ? `<p class="help">Capacidad por abogada: ${esc(c.fuente_capacidad)}.</p>` : ''}
          ${n ? `<p>Con una nueva profesional, el punto de equilibrio sería de <strong>${n.punto_equilibrio_con_ella ?? '—'}</strong> servicios al mes; se necesitan <strong>${n.servicios_adicionales_necesarios ?? '—'}</strong> servicios adicionales para cubrir su costo. ${n.cubierta_por_capacidad_de_pago === false ? 'Hoy la capacidad de pago no lo cubre.' : n.cubierta_por_capacidad_de_pago ? 'La capacidad de pago lo cubre.' : ''}</p>` : ''}
          <ul>${c.lectura.map((x) => `<li>${esc(x)}</li>`).join('')}</ul><p class="help">${esc(c.aviso)}</p>`; }).catch((x) => flash(m, x.message, 'error')); };
    },

    async politicas() {
      const r = await api('/api/finanzas/politicas');
      const p = r.politicas;
      const campo = (k, lbl, step) => `<div><label for="po-${k}">${esc(lbl)}</label><input id="po-${k}" name="${k}" type="number" min="0" step="${step}" value="${esc(p[k] ?? '')}"></div>`;
      view.innerHTML = `<h2>Políticas financieras</h2><div id="po-msg"></div>
        <p class="help">Nada viene precargado. ${p.actualizado ? `Última actualización: ${esc(p.actualizado)} por ${esc(p.actualizado_por)}.` : ''}</p>
        ${isAdmin ? `<section class="card"><h3>Sus políticas</h3><form id="po-a" class="grid c3">${Object.entries(r.campos_fundadora).map(([k, l]) => campo(k, l, '0.1')).join('')}<div><button class="btn" type="submit">Guardar políticas</button></div></form></section>` : `<section class="card"><h3>Políticas de la fundadora</h3><ul>${Object.entries(r.campos_fundadora).map(([k, l]) => `<li>${esc(l)}: <strong>${p[k] ?? 'sin fijar'}</strong></li>`).join('')}</ul></section>`}
        <section class="card"><h3>Costos de cobro e impuestos estimados</h3><p class="help">Los registra la administración o el contador, con su fuente (contrato con la pasarela, concepto del contador).${p.fuente_costos ? ' Fuente actual: ' + esc(p.fuente_costos) + '.' : ''}</p>
          <form id="po-c" class="grid c3">${Object.entries(r.campos_costos).map(([k, l]) => campo(k, l, '0.01')).join('')}<div><label for="po-f">Fuente</label><input id="po-f" name="fuente_costos" maxlength="300" value="${esc(p.fuente_costos || '')}" required></div><div><button class="btn" type="submit">Guardar costos</button></div></form></section>`;
      const m = document.getElementById('po-msg');
      const send = (f) => api('/api/finanzas/politicas', { method: 'PUT', body: Object.fromEntries(new FormData(f)) }).then(() => { tabs.politicas().then(() => flash(document.getElementById('po-msg'), 'Guardado.', 'ok')); }).catch((x) => flash(m, x.message, 'error'));
      const a = document.getElementById('po-a');
      if (a) a.onsubmit = (e) => { e.preventDefault(); send(a); };
      document.getElementById('po-c').onsubmit = (e) => { e.preventDefault(); send(e.target); };
    },
  });

  function inicialForm(s) {
    return `<section class="card"><h3>Registrar la composición inicial</h3><p class="help">Se registra usted como titular del 100 % de las acciones suscritas.</p>
      <form id="ac-ini" class="grid c3">
        <div><label for="ai-n">Nombre de la titular</label><input id="ai-n" name="holder_name" required maxlength="160" value="${esc(user.full_name)}"></div>
        <div><label for="ai-d">Documento</label><input id="ai-d" name="holder_doc" maxlength="30"></div>
        <div><label for="ai-s">Acciones suscritas</label><input id="ai-s" name="shares" type="number" min="1" step="1" required></div>
        <div><label for="ai-f">Fecha</label><input id="ai-f" name="since_date" type="date" required></div>
        <div><label for="ai-l">Soporte jurídico</label><input id="ai-l" name="legal_support" required maxlength="300" placeholder="Documento de constitución"></div>
        <div><label for="ai-r">Motivo</label><input id="ai-r" name="reason" required maxlength="1000"></div>
        <div><label for="ai-c">Escriba ${esc(s.frase)}</label><input id="ai-c" name="confirmacion" required autocomplete="off"></div>
        <div><button class="btn" type="submit">Registrar</button></div></form></section>`;
  }
  function cambioForm(s, founder) {
    const opts = s.accionistas.map((h) => `<option value="${h.id}">${esc(h.holder_name)}</option>`).join('');
    return `<section class="card"><h3>Cambio documentado en la composición</h3>
      <div class="alert warn">Este cambio afecta la propiedad de la empresa. Valídelo antes con su abogada societaria y su contador. Las acciones no se registran como pago a profesionales.</div>
      <form id="ac-cam" class="grid c3">
        <div><label for="ac-t">Tipo</label><select id="ac-t" name="tipo"><option value="transferencia">Transferencia de acciones existentes</option><option value="emision">Emisión de acciones nuevas</option></select></div>
        <div><label for="ac-o">Origen</label><select id="ac-o" name="origen">${Object.entries(s.origenes).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></div>
        <div><label for="ac-f">Quién transfiere (solo transferencias)</label><select id="ac-f" name="from_id">${opts.replace(`value="${founder ? founder.id : ''}"`, `value="${founder ? founder.id : ''}" selected`)}</select></div>
        <div><label for="ac-to">Titular existente que recibe</label><select id="ac-to" name="to_id"><option value="">Un titular nuevo</option>${opts}</select></div>
        <div><label for="ac-tn">Nombre del titular nuevo</label><input id="ac-tn" name="to_name" maxlength="160"></div>
        <div><label for="ac-td">Documento del titular nuevo</label><input id="ac-td" name="to_doc" maxlength="30"></div>
        <div><label for="ac-s">Número de acciones</label><input id="ac-s" name="shares" type="number" min="1" step="1" required></div>
        <div><label for="ac-d">Fecha del acto</label><input id="ac-d" name="since_date" type="date" required></div>
        <div><label for="ac-l">Soporte jurídico</label><input id="ac-l" name="legal_support" required maxlength="300"></div>
        <div><label for="ac-r">Motivo</label><input id="ac-r" name="reason" required maxlength="1000"></div>
        <div><label for="ac-c">Escriba ${esc(s.frase)}</label><input id="ac-c" name="confirmacion" autocomplete="off"></div>
        <div><label><input type="checkbox" name="acepto_reduccion"> Acepto que este cambio reduce mi participación</label></div>
        <div><button class="btn ghost" type="button" id="ac-prev">Ver cómo quedaría</button> <button class="btn" type="submit">Registrar el cambio</button></div>
      </form><div id="ac-vp"></div></section>`;
  }

  async function detalle(id) {
    const m = await api('/api/finanzas/movimientos/' + id);
    const manual = m.source === 'manual';
    const catOpts = Object.entries(m.kind === 'egreso' ? CATS.egresos : CATS.ingresos_manuales).map(([k, v]) => `<option value="${k}" ${k === m.category ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
    view.innerHTML = `<p><a href="#movimientos">← Volver a los movimientos</a></p>
      <h2>${esc(m.concept)}</h2><div id="mv-msg"></div>
      <dl><dt>Tipo</dt><dd>${esc(m.kind)} · ${esc(catLabel(m.category))}${m.subcategory ? ' / ' + esc(label(m.subcategory)) : ''} · ${esc(m.nature || '—')}</dd>
        <dt>Valor</dt><dd>${cop(m.amount_cop)} · ${esc(m.movement_date)}</dd>
        <dt>Origen</dt><dd>${esc(label(m.source))}${m.source_ref ? ' (' + esc(m.source_ref) + ')' : ''}</dd>
        <dt>Proveedor</dt><dd>${esc(m.proveedor || '—')}</dd><dt>Documento</dt><dd>${esc(m.document_ref || '—')}</dd>
        <dt>Aprobación</dt><dd>${esc(m.approval_status)}</dd><dt>Estado</dt><dd>${esc(m.status)}${m.annul_reason ? ': ' + esc(m.annul_reason) : ''}</dd></dl>
      <section class="card"><h3>Soportes</h3>${m.soportes.length ? `<ul>${m.soportes.map((s) => `<li><a href="/api/finanzas/soportes/${s.id}">${esc(s.original_name)}</a> <span class="help">${dt(s.created_at)}</span></li>`).join('')}</ul>` : '<p>Sin soportes.</p>'}
        <form id="sp-f"><label for="sp-file">Adjuntar soporte (PDF, Word, JPG o PNG; hasta 10 MB)</label><input id="sp-file" name="file" type="file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" required> <button class="btn sm" type="submit">Adjuntar</button></form></section>
      ${m.status === 'registrado' && manual ? `<section class="card"><h3>Reclasificar</h3><p class="help">El valor y la fecha no cambian. Si están mal, anule el movimiento y registre uno nuevo.</p><form id="rc-f" class="grid c3">
          <div><label for="rc-c">Categoría</label><select id="rc-c" name="category">${catOpts}</select></div>
          ${m.kind === 'egreso' ? `<div><label for="rc-s">Subcategoría</label><select id="rc-s" name="subcategory"><option value="">No aplica</option>${(CATS.egresos.tecnologia.sub).map((s) => `<option value="${s}" ${s === m.subcategory ? 'selected' : ''}>${esc(label(s))}</option>`).join('')}</select></div>` : ''}
          <div><label for="rc-n">Naturaleza</label><select id="rc-n" name="nature"><option value="fijo" ${m.nature === 'fijo' ? 'selected' : ''}>Fijo</option><option value="variable" ${m.nature === 'variable' ? 'selected' : ''}>Variable</option></select></div>
          <div><label for="rc-d">Número de documento</label><input id="rc-d" name="document_ref" maxlength="80" value="${esc(m.document_ref || '')}"></div>
          <div><label for="rc-r">Motivo</label><input id="rc-r" name="reason" required maxlength="500"></div>
          <div><button class="btn sm" type="submit">Guardar reclasificación</button></div></form></section>` : ''}
      ${m.status === 'registrado' && (manual || isAdmin) ? `<section class="card"><h3>Anular</h3><p class="help">Los movimientos no se borran: se anulan con el motivo y queda el historial.</p><form id="an-f"><label for="an-r">Motivo de la anulación</label><input id="an-r" name="reason" required maxlength="500"> <button class="btn sm ghost" type="submit">Anular movimiento</button></form></section>` : ''}
      <section class="card"><h3>Historial</h3>${table(['Fecha', 'Acción', 'Motivo', 'Usuario'], m.historial.map((h) => `<tr><td>${dt(h.created_at)}</td><td>${esc(label(h.action))}</td><td>${esc(h.reason || '')}</td><td>${esc(h.usuario || 'Sistema')}</td></tr>`))}</section>`;
    const msg = document.getElementById('mv-msg');
    const err = (x) => flash(msg, x.message, 'error');
    document.getElementById('sp-f').onsubmit = (e) => { e.preventDefault(); const fd = new FormData(); fd.append('file', document.getElementById('sp-file').files[0]); api(`/api/finanzas/movimientos/${id}/soportes`, { method: 'POST', body: fd }).then(() => detalle(id)).catch(err); };
    const rc = document.getElementById('rc-f');
    if (rc) rc.onsubmit = (e) => { e.preventDefault(); api(`/api/finanzas/movimientos/${id}/clasificacion`, { method: 'PUT', body: Object.fromEntries(new FormData(rc)) }).then(() => detalle(id)).catch(err); };
    const an = document.getElementById('an-f');
    if (an) an.onsubmit = (e) => { e.preventDefault(); api(`/api/finanzas/movimientos/${id}/anular`, { method: 'POST', body: Object.fromEntries(new FormData(an)) }).then(() => detalle(id)).catch(err); };
  }

  async function route() {
    const { tab, params } = parseHash();
    document.querySelectorAll('.sidebar [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    try {
      if (!needs2fa) {
        const c = document.getElementById('ap-count');
        const n = (await api('/api/finanzas/aprobaciones?estado=pendiente')).length;
        c.textContent = n; c.classList.toggle('hidden', !n);
      }
      await (tabs[tab] || tabs.resumen)(params);
    } catch (e) { view.innerHTML = `<div class="alert error">${esc(e.message)}</div>`; }
  }
  document.querySelectorAll('.sidebar [data-tab]').forEach((b) => (b.onclick = () => { location.hash = '#' + b.dataset.tab; }));
  window.addEventListener('hashchange', route);
  route();
})();
