'use strict';
(async () => {
  MCJ.header('home'); MCJ.footer(); MCJ.chat();
  const { esc, cop, api } = MCJ;
  try {
    const services = await api('/api/public/services');
    document.getElementById('services-preview').innerHTML = services.slice(0, 9).map((s) =>
      `<a class="card" href="/servicios.html#${esc(s.slug)}"><h3>${esc(s.name)}</h3><p>${esc(s.description.slice(0, 140))}…</p><span class="price">Desde ${cop(s.price_cop)}</span></a>`).join('');
    const info = await api('/api/public/info');
    document.getElementById('contact-info').innerHTML = `Correo: ${esc(info.contact_email)}<br>Teléfono / WhatsApp: ${esc(info.contact_phone)}`;
  } catch (e) { /* sin conexión */ }
  const form = document.getElementById('contact-form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const msg = document.getElementById('contact-msg');
    try { const r = await api('/api/public/contact', { method: 'POST', body: MCJ.formData(form) }); MCJ.flash(msg, r.message, 'ok'); form.reset(); }
    catch (err) { MCJ.flash(msg, err.message, 'error'); }
  };
})();
