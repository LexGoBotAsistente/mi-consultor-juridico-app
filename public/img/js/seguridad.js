'use strict';
// Seguridad de la cuenta (Fase 7): segundo factor de ingreso, sesiones abiertas y cambio de correo.
// Se usa en "Mi cuenta" del portal y en "Mi seguridad" del panel del equipo.
window.MCJSeg = (() => {
  const { api, esc, dt, flash } = MCJ;
  const device = (ua) => {
    ua = ua || '';
    const so = /Android/i.test(ua) ? 'Android' : /iPhone|iPad/i.test(ua) ? 'iPhone o iPad' : /Windows/i.test(ua) ? 'Windows' : /Mac OS/i.test(ua) ? 'Mac' : /Linux/i.test(ua) ? 'Linux' : 'Dispositivo';
    const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'navegador';
    return `${so} · ${nav}`;
  };
  async function render(box) {
    const [me, ses] = await Promise.all([api('/api/auth/me'), api('/api/me/sesiones')]);
    const u = me.user;
    box.innerHTML = `<h3>Seguridad de mi cuenta</h3><div id="sg-msg" role="status"></div>
      ${u.configurar_segundo_factor ? '<div class="alert error">La administración exige el segundo factor de ingreso para su rol. Actívelo para poder usar el panel.</div>' : ''}
      <h4>Segundo factor de ingreso</h4>
      <p>Estado: <strong>${u.totp_enabled ? 'Activo' : 'No activo'}</strong>. Con el segundo factor, además de la contraseña se pide un código de 6 dígitos de una aplicación autenticadora en su celular (por ejemplo, Google Authenticator o Microsoft Authenticator).</p>
      <div id="sg-2fa">${u.totp_enabled
        ? `<details><summary>Desactivar el segundo factor</summary><label for="sg-dp">Contraseña</label><input id="sg-dp" type="password" autocomplete="current-password"><label for="sg-dc">Código actual de la aplicación</label><input id="sg-dc" inputmode="numeric" autocomplete="one-time-code" maxlength="6"><p><button class="btn sm ghost" type="button" id="sg-off">Desactivar</button></p></details>`
        : '<p><button class="btn sm" type="button" id="sg-on">Activar el segundo factor</button></p>'}</div>
      <h4>Dispositivos con sesión abierta</h4>
      <div class="table-wrap"><table><thead><tr><th>Dispositivo</th><th>Dirección IP</th><th>Inicio</th><th>Última actividad</th><th></th></tr></thead><tbody>
        ${ses.map((s) => `<tr><td>${esc(device(s.user_agent))}${s.actual ? ' <strong>(este dispositivo)</strong>' : ''}</td><td>${esc(s.ip || '—')}</td><td>${dt(s.created_at)}</td><td>${s.last_seen_at ? dt(s.last_seen_at) : '—'}</td><td>${s.actual ? '' : `<button class="btn sm ghost" data-ses="${esc(s.id)}">Cerrar</button>`}</td></tr>`).join('')}
      </tbody></table></div>
      ${ses.length > 1 ? '<p><button class="btn sm ghost" type="button" id="sg-all">Cerrar todas las demás sesiones</button></p>' : ''}
      <details><summary>Cambiar mi correo de ingreso</summary><p class="help">Correo actual: ${esc(u.email)}. Le enviaremos un enlace al correo nuevo; el cambio se hace cuando lo abra. Al correo actual le avisaremos del cambio.</p>
        <label for="sg-ne">Correo nuevo</label><input id="sg-ne" type="email" autocomplete="email"><label for="sg-np">Contraseña actual</label><input id="sg-np" type="password" autocomplete="current-password">
        <p><button class="btn sm ghost" type="button" id="sg-mail">Enviar enlace de confirmación</button></p></details>`;
    const msg = () => document.getElementById('sg-msg');
    const err = (e) => flash(msg(), e.message, 'error');
    const on = document.getElementById('sg-on');
    if (on) on.onclick = async () => {
      try {
        const r = await api('/api/me/segundo-factor/iniciar', { method: 'POST' });
        document.getElementById('sg-2fa').innerHTML = `<ol><li>Abra la aplicación autenticadora y escanee este código QR:<br><img src="${r.qr}" alt="Código QR para la aplicación autenticadora" width="220" height="220"></li>
          <li>Si no puede escanear, escriba esta clave en la aplicación: <code>${esc(r.secreto.replace(/(.{4})/g, '$1 ').trim())}</code></li>
          <li>Escriba el código de 6 dígitos que muestra la aplicación:</li></ol>
          <label for="sg-c">Código</label><input id="sg-c" inputmode="numeric" autocomplete="one-time-code" maxlength="6"><p><button class="btn sm" type="button" id="sg-ok">Confirmar y activar</button></p>`;
        document.getElementById('sg-ok').onclick = async () => {
          try {
            const a = await api('/api/me/segundo-factor/activar', { method: 'POST', body: { codigo: document.getElementById('sg-c').value } });
            document.getElementById('sg-2fa').innerHTML = `<div class="alert ok"><p><strong>Segundo factor activado.</strong> ${esc(a.nota)}</p><ul class="codes">${a.codigos_respaldo.map((c) => `<li><code>${esc(c)}</code></li>`).join('')}</ul>
              <p><button class="btn sm" type="button" id="sg-done">Ya guardé mis códigos</button></p></div>`;
            document.getElementById('sg-done').onclick = () => (u.configurar_segundo_factor ? location.reload() : render(box));
          } catch (e) { err(e); }
        };
      } catch (e) { err(e); }
    };
    const off = document.getElementById('sg-off');
    if (off) off.onclick = () => api('/api/me/segundo-factor/desactivar', { method: 'POST', body: { password: document.getElementById('sg-dp').value, codigo: document.getElementById('sg-dc').value } }).then(() => render(box)).catch(err);
    box.querySelectorAll('[data-ses]').forEach((b) => (b.onclick = () => api('/api/me/sesiones/' + b.dataset.ses, { method: 'DELETE' }).then(() => render(box)).catch(err)));
    const all = document.getElementById('sg-all');
    if (all) all.onclick = () => api('/api/me/sesiones/cerrar-otras', { method: 'POST' }).then(() => render(box)).catch(err);
    document.getElementById('sg-mail').onclick = () => api('/api/me/correo', { method: 'POST', body: { nuevo: document.getElementById('sg-ne').value, password: document.getElementById('sg-np').value } }).then((r) => flash(msg(), r.mensaje, 'ok')).catch(err);
  }
  return { render };
})();
