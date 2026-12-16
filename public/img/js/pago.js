'use strict';
(async () => {
  MCJ.header(); MCJ.footer();
  const { api, esc, cop, flash } = MCJ;
  const ref = new URLSearchParams(location.search).get('ref') || '';
  const box = document.getElementById('order'), msg = document.getElementById('msg');
  let back = '/portal.html#pagos';
  try {
    const o = await api('/api/me/orders/by-ref/' + encodeURIComponent(ref));
    box.innerHTML = `<p><strong>Referencia:</strong> ${esc(o.reference)}<br><strong>Concepto:</strong> ${esc(o.concept)}<br><strong>Valor:</strong> ${cop(o.amount_cop)}<br><strong>Estado:</strong> ${MCJ.tag(o.status)}</p>`;
    if (o.case_id) back = '/portal.html#expedientes?id=' + o.case_id;
    if (o.status === 'pagada' || o.status === 'anulada') document.querySelectorAll('#approve,#decline').forEach((b) => (b.disabled = true));
  } catch (e) { flash(msg, e.message === 'Debe iniciar sesión.' ? 'Inicie sesión para pagar.' : e.message, 'error'); }
  const go = async (outcome) => {
    try { await api('/api/payments/simulate', { method: 'POST', body: { reference: ref, outcome } }); flash(msg, outcome === 'approve' ? 'Pago SIMULADO aprobado. Lo llevamos de regreso a su portal.' : 'El pago fue rechazado.', outcome === 'approve' ? 'ok' : 'warn'); setTimeout(() => (location.href = back), 1500); }
    catch (e) { flash(msg, e.message, 'error'); }
  };
  document.getElementById('approve').onclick = () => go('approve');
  document.getElementById('decline').onclick = () => go('decline');
})();
