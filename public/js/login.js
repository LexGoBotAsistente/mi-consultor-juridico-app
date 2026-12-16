'use strict';
(async () => {
  MCJ.header(); MCJ.footer();
  const { api, formData, flash } = MCJ;
  const next = (role) => { location.href = role === 'client' ? '/portal.html' + (sessionStorage.getItem('mcj_next') || '') : role === 'contador' ? '/finanzas.html' : '/admin.html'; };
  const u = await MCJ.currentUser(); if (u) return next(u.role);
  if (new URLSearchParams(location.search).get('registro')) document.getElementById('r-name').focus();
  const lf = document.getElementById('login-form');
  // Segundo paso: código de la aplicación autenticadora (o código de respaldo).
  const secondStep = (reto) => {
    lf.innerHTML = `<h1 class="section-title">Verificación en dos pasos</h1><div id="login-msg" role="status"></div>
      <p>Escriba el código de 6 dígitos que muestra la aplicación autenticadora de su celular.</p>
      <label for="tf-c">Código</label><input id="tf-c" inputmode="numeric" autocomplete="one-time-code" maxlength="11" required>
      <p class="help">¿No tiene el celular? Escriba uno de sus códigos de respaldo (formato XXXXX-XXXXX).</p>
      <p><button class="btn" type="submit">Verificar</button></p>`;
    document.getElementById('tf-c').focus();
    lf.onsubmit = async (e) => {
      e.preventDefault();
      try { const r = await api('/api/auth/login/segundo-factor', { method: 'POST', body: { reto, codigo: document.getElementById('tf-c').value.trim() } }); afterLogin(r); }
      catch (err) { flash(document.getElementById('login-msg'), err.message, 'error'); if (/venció/.test(err.message)) setTimeout(() => location.reload(), 2000); }
    };
  };
  const afterLogin = (r) => { if (r.configurar_segundo_factor) location.href = (r.role === 'contador' ? '/finanzas.html' : '/admin.html') + '#seguridad'; else next(r.role); };
  lf.onsubmit = async (e) => { e.preventDefault(); try { const r = await api('/api/auth/login', { method: 'POST', body: formData(lf) }); if (r.segundo_factor) secondStep(r.reto); else afterLogin(r); } catch (err) { flash(document.getElementById('login-msg'), err.message, 'error'); } };
  // Recuperación de contraseña.
  const params = new URLSearchParams(location.search);
  const resetToken = params.get('reset');
  const mailToken = params.get('correo');
  if (mailToken) {
    history.replaceState(null, '', '/login.html');
    api('/api/auth/confirmar-correo', { method: 'POST', body: { token: mailToken } }).then((r) => flash(document.getElementById('login-msg'), r.mensaje, 'ok')).catch((err) => flash(document.getElementById('login-msg'), err.message, 'error'));
  }
  if (resetToken) {
    lf.innerHTML = `<h1 class="section-title">Crear una nueva contraseña</h1><div id="login-msg"></div>
      <label for="n-pass">Nueva contraseña</label><input id="n-pass" type="password" autocomplete="new-password" required minlength="10">
      <p class="help">Mínimo 10 caracteres, con letras y números.</p>
      <label for="n-pass2">Repita la nueva contraseña</label><input id="n-pass2" type="password" autocomplete="new-password" required minlength="10">
      <p><button class="btn" type="submit">Guardar contraseña</button></p>`;
    lf.onsubmit = async (e) => {
      e.preventDefault();
      const p1 = document.getElementById('n-pass').value, p2 = document.getElementById('n-pass2').value;
      if (p1 !== p2) { flash(document.getElementById('login-msg'), 'Las contraseñas no coinciden.', 'error'); return; }
      try { await api('/api/auth/reset', { method: 'POST', body: { token: resetToken, password: p1 } }); history.replaceState(null, '', '/login.html'); flash(document.getElementById('login-msg'), 'Contraseña actualizada. Ya puede iniciar sesión.', 'ok'); setTimeout(() => location.reload(), 1500); }
      catch (err) { flash(document.getElementById('login-msg'), err.message, 'error'); }
    };
  } else {
    const box = document.createElement('div');
    box.innerHTML = `<details><summary>¿Olvidó su contraseña?</summary><div id="rec-msg"></div>
      <label for="rec-email">Correo de su cuenta</label><input id="rec-email" type="email" autocomplete="email">
      <p><button class="btn sm ghost" type="button" id="rec-send">Enviarme un enlace</button></p></details>`;
    lf.append(box);
    document.getElementById('rec-send').onclick = async () => {
      try { const r = await api('/api/auth/recover', { method: 'POST', body: { email: document.getElementById('rec-email').value } }); flash(document.getElementById('rec-msg'), r.mensaje, 'ok'); }
      catch (err) { flash(document.getElementById('rec-msg'), err.message, 'error'); }
    };
  }
  const rf = document.getElementById('register-form');
  rf.onsubmit = async (e) => { e.preventDefault(); try { await api('/api/auth/register', { method: 'POST', body: formData(rf) }); next('client'); } catch (err) { flash(document.getElementById('reg-msg'), err.message, 'error'); } };
})();
