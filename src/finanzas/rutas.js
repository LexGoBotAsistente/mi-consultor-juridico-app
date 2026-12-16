'use strict';
// Rutas de la Dirección de Inteligencia Contable, Financiera y de Talento Profesional (Fase 8).
// Acceso: administración (la fundadora) y contador. El contador no ve expedientes ni documentos
// jurídicos y debe usar segundo factor. Las decisiones reservadas son solo de la administración.
const db = require('../db');
const sec = require('../security');
const { fail, str, int, periodo } = require('./comun');
const contabilidad = require('./contabilidad');
const gastos = require('./gastos');
const auditor = require('./auditor');
const aprobaciones = require('./aprobaciones');
const accionaria = require('./accionaria');
const director = require('./director');
const talento = require('./talento');
const laboral = require('./laboral');
const obligaciones = require('./obligaciones');
const banco = require('./banco');
const analisis = require('./analisis');
const informes = require('./informes');

module.exports = function register(app, { upload }) {
  // Vista de cada abogada: solo sus propios honorarios (no entra al área financiera).
  app.get('/api/mis-honorarios', sec.requireAuth('lawyer'), (req, res) => res.json(talento.misHonorarios(req.user.id)));
  const fin = sec.requireAuth('admin', 'contador');
  const soloAdmin = sec.requireAuth('admin');
  app.use('/api/finanzas', fin, (req, res, next) => {
    if (req.user.role === 'contador' && !req.user.totp_enabled) return res.status(403).json({ error: 'El rol de contador debe activar el segundo factor de ingreso antes de usar el área financiera.', codigo: 'configurar_segundo_factor' });
    next();
  });

  app.get('/api/finanzas/resumen', (req, res) => res.json(director.resumen(periodo(req.query))));
  app.post('/api/finanzas/sincronizar', (req, res) => { const r = contabilidad.sincronizar(); db.audit(req.user.id, 'fin_sincronizar', 'fin_ledger', null, req.ip, JSON.stringify(r)); res.json(r); });
  app.get('/api/finanzas/ingresos', (req, res) => { contabilidad.sincronizar(); res.json(contabilidad.resumen(periodo(req.query))); });
  app.get('/api/finanzas/categorias', (_req, res) => res.json(gastos.categorias()));

  const filtros = (q) => {
    const p = periodo(q);
    const where = ['l.movement_date BETWEEN ? AND ?'], args = [p.desde, p.hasta];
    if (['ingreso', 'egreso'].includes(q.tipo)) { where.push('l.kind = ?'); args.push(q.tipo); }
    if (q.categoria) { where.push('l.category = ?'); args.push(str(q.categoria, 40)); }
    if (['registrado', 'anulado'].includes(q.estado)) { where.push('l.status = ?'); args.push(q.estado); }
    if (['aprobado', 'pendiente', 'rechazado'].includes(q.aprobacion)) { where.push('l.approval_status = ?'); args.push(q.aprobacion); }
    if (q.sin_soporte === '1') where.push("l.source = 'manual' AND NOT EXISTS (SELECT 1 FROM fin_supports s WHERE s.ledger_id = l.id)");
    return { sql: where.join(' AND '), args };
  };
  const listar = (q) => { const f = filtros(q); return db.get().prepare(`SELECT l.*, p.name AS proveedor, (SELECT COUNT(*) FROM fin_supports s WHERE s.ledger_id = l.id) AS soportes, u.full_name AS registrado_por
    FROM fin_ledger l LEFT JOIN fin_suppliers p ON p.id = l.supplier_id LEFT JOIN users u ON u.id = l.created_by WHERE ${f.sql} ORDER BY l.movement_date DESC, l.id DESC LIMIT 1000`).all(...f.args); };
  app.get('/api/finanzas/movimientos', (req, res) => res.json(listar(req.query)));
  app.get('/api/finanzas/movimientos.csv', (req, res) => {
    const rows = listar(req.query);
    const cols = ['id', 'movement_date', 'kind', 'category', 'subcategory', 'nature', 'concept', 'amount_cop', 'source', 'document_ref', 'proveedor', 'approval_status', 'status', 'annul_reason', 'soportes'];
    const q = (v) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
    db.audit(req.user.id, 'fin_exportar_csv', 'fin_ledger', null, req.ip, String(rows.length));
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="movimientos.csv"');
    res.send('﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => q(r[c])).join(';'))].join('\n'));
  });
  app.get('/api/finanzas/movimientos/:id', (req, res) => {
    const id = int(req.params.id);
    const m = db.get().prepare('SELECT l.*, p.name AS proveedor FROM fin_ledger l LEFT JOIN fin_suppliers p ON p.id = l.supplier_id WHERE l.id = ?').get(id);
    if (!m) throw fail(404, 'Movimiento no encontrado.');
    res.json({ ...m,
      soportes: db.get().prepare('SELECT id, original_name, mime, size, created_at FROM fin_supports WHERE ledger_id = ? ORDER BY id').all(id),
      historial: db.get().prepare('SELECT h.action, h.before_json, h.after_json, h.reason, h.created_at, u.full_name AS usuario FROM fin_ledger_history h LEFT JOIN users u ON u.id = h.user_id WHERE h.ledger_id = ? ORDER BY h.id').all(id) });
  });
  app.post('/api/finanzas/movimientos', (req, res) => {
    const out = req.body.kind === 'ingreso' ? { id: contabilidad.registrarIngreso(req.body, req.user), approval_status: 'aprobado' } : gastos.registrarEgreso(req.body, req.user);
    db.audit(req.user.id, 'fin_registrar_movimiento', 'fin_ledger', out.id, req.ip);
    res.status(201).json(out);
  });
  app.put('/api/finanzas/movimientos/:id/clasificacion', (req, res) => { const r = gastos.reclasificar(int(req.params.id), req.body, req.user); db.audit(req.user.id, 'fin_reclasificar', 'fin_ledger', req.params.id, req.ip); res.json(r); });
  app.post('/api/finanzas/movimientos/:id/anular', (req, res) => { const r = gastos.anular(int(req.params.id), req.body, req.user); db.audit(req.user.id, 'fin_anular', 'fin_ledger', req.params.id, req.ip); res.json(r); });
  app.post('/api/finanzas/movimientos/:id/soportes', upload.single('file'), (req, res) => { const r = gastos.adjuntarSoporte(int(req.params.id), req.file, req.user); db.audit(req.user.id, 'fin_soporte', 'fin_supports', r.id, req.ip); res.status(201).json(r); });
  app.get('/api/finanzas/soportes/:id', (req, res) => {
    const f = gastos.leerSoporte(int(req.params.id));
    db.audit(req.user.id, 'fin_descargar_soporte', 'fin_supports', f.meta.id, req.ip);
    res.set('Content-Type', f.meta.mime).set('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.meta.original_name)}`).send(f.buffer);
  });

  app.get('/api/finanzas/proveedores', (_req, res) => res.json(gastos.proveedores()));
  app.post('/api/finanzas/proveedores', (req, res) => res.status(201).json({ id: gastos.guardarProveedor(req.body, req.user) }));
  app.put('/api/finanzas/proveedores/:id', (req, res) => res.json({ id: gastos.guardarProveedor(req.body, req.user, int(req.params.id)) }));

  app.get('/api/finanzas/tecnologia', (req, res) => res.json(gastos.costosTecnologicos(periodo(req.query))));
  app.put('/api/finanzas/parametros/ia', (req, res) => { const p = gastos.guardarPreciosIA(req.body, req.user); db.audit(req.user.id, 'fin_precios_ia', 'settings', 'fin_precios_ia', req.ip, p.fuente); res.json(p); });
  app.get('/api/finanzas/alertas', (_req, res) => { gastos.logRevision(); res.json(gastos.alertasInusuales()); });

  app.get('/api/finanzas/auditoria', (_req, res) => res.json(auditor.revisar()));

  app.get('/api/finanzas/aprobaciones', (req, res) => res.json(aprobaciones.listar(str(req.query.estado, 20))));
  app.post('/api/finanzas/aprobaciones/:id/decision', soloAdmin, (req, res) => res.json(aprobaciones.decidir(req.params.id, req.body, req.user, req.ip)));

  app.get('/api/finanzas/empresa', (_req, res) => res.json(accionaria.estado()));
  app.put('/api/finanzas/empresa', soloAdmin, (req, res) => { const e = accionaria.guardarEmpresa(req.body); db.audit(req.user.id, 'fin_datos_empresa', 'settings', 'fin_empresa', req.ip); res.json(e); });
  app.post('/api/finanzas/accionistas/inicial', soloAdmin, (req, res) => res.status(201).json(accionaria.registrarInicial(req.body, req.user, req.ip)));
  // ---- Etapa B: talento profesional ----
  app.get('/api/finanzas/talento', (_req, res) => res.json({ fichas: talento.fichas(), reglas: talento.reglas(), modalidades: talento.MODALIDADES, realidad: talento.REALIDAD, obligaciones: talento.OBLIGACIONES, modalidad_e: talento.modalidadE(), frase_e: talento.FRASE_E,
    servicios: db.get().prepare('SELECT slug, name FROM services WHERE active = 1 ORDER BY name').all() }));
  app.put('/api/finanzas/talento/:uid', soloAdmin, (req, res) => { const r = talento.guardarFicha(int(req.params.uid), req.body, req.user); db.audit(req.user.id, 'fin_vinculacion', 'fin_professionals', req.params.uid, req.ip, str(req.body.modality, 1)); res.json(r); });
  app.put('/api/finanzas/modalidad-e', soloAdmin, (req, res) => { const r = talento.habilitarE(req.body, req.user); db.audit(req.user.id, 'fin_modalidad_e', 'settings', 'fin_modalidad_e', req.ip, String(r.habilitada)); res.json(r); });
  app.post('/api/finanzas/reglas/servicio', soloAdmin, (req, res) => { const r = talento.crearReglaServicio(req.body, req.user); db.audit(req.user.id, 'fin_regla_honorario', 'fin_fee_rules', r.id, req.ip); res.status(201).json(r); });
  app.post('/api/finanzas/reglas/incentivo', soloAdmin, (req, res) => { const r = talento.crearIncentivo(req.body, req.user); db.audit(req.user.id, 'fin_regla_incentivo', 'fin_incentive_rules', r.id, req.ip); res.status(201).json(r); });
  app.delete('/api/finanzas/reglas/:tipo/:id', soloAdmin, (req, res) => { const r = talento.desactivarRegla(req.params.tipo, req.params.id, req.user); db.audit(req.user.id, 'fin_regla_desactivar', req.params.tipo, req.params.id, req.ip); res.json(r); });
  app.post('/api/finanzas/talento/comparar', (req, res) => res.json(talento.comparar(req.body)));
  app.post('/api/finanzas/honorarios/causar', (req, res) => { const r = talento.causar(str(req.body.periodo, 7)); db.audit(req.user.id, 'fin_causar_honorarios', 'fin_fees', null, req.ip, `${r.periodo}: ${r.creados}`); res.json(r); });
  app.get('/api/finanzas/honorarios', (req, res) => res.json(talento.honorarios(req.query)));
  app.get('/api/finanzas/honorarios.csv', (req, res) => {
    const rows = talento.honorarios(req.query);
    const cols = ['period', 'profesional', 'source', 'detail', 'base_cop', 'amount_cop', 'status', 'invoice_ref', 'social_security_ref', 'paid_at'];
    const q = (v) => { let x = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(x)) x = "'" + x; return '"' + x.replace(/"/g, '""') + '"'; };
    db.audit(req.user.id, 'fin_exportar_honorarios', 'fin_fees', null, req.ip, String(rows.length));
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="honorarios.csv"').send('\ufeff' + [cols.join(';'), ...rows.map((r) => cols.map((c) => q(r[c])).join(';'))].join('\n'));
  });
  app.post('/api/finanzas/honorarios/:id/pago', (req, res) => { const r = talento.registrarPago(req.params.id, req.body, req.user); db.audit(req.user.id, 'fin_pago_honorario', 'fin_fees', req.params.id, req.ip); res.json(r); });
  app.post('/api/finanzas/honorarios/:id/anular', soloAdmin, (req, res) => { const r = talento.anularHonorario(req.params.id, req.body, req.user); db.audit(req.user.id, 'fin_anular_honorario', 'fin_fees', req.params.id, req.ip); res.json(r); });

  app.get('/api/finanzas/parametros', (_req, res) => res.json(laboral.catalogo()));
  app.post('/api/finanzas/parametros', (req, res) => { const r = laboral.registrar(req.body, req.user); db.audit(req.user.id, 'fin_parametro_legal', 'fin_parameters', str(req.body.key, 40), req.ip, str(req.body.source, 200)); res.status(201).json(r); });
  app.post('/api/finanzas/costo-laboral', (req, res) => res.json(laboral.costo(req.body)));

  app.get('/api/finanzas/obligaciones', (req, res) => res.json({ lista: obligaciones.listar(str(req.query.estado, 20)), alertas: obligaciones.alertas(), por_modalidad: obligaciones.porModalidad() }));
  app.post('/api/finanzas/obligaciones', (req, res) => { const r = obligaciones.crear(req.body, req.user); db.audit(req.user.id, 'fin_obligacion', 'fin_obligations', r.id, req.ip); res.status(201).json(r); });
  app.put('/api/finanzas/obligaciones/:id', (req, res) => { const r = obligaciones.actualizar(req.params.id, req.body); db.audit(req.user.id, 'fin_obligacion_estado', 'fin_obligations', req.params.id, req.ip, str(req.body.status, 20)); res.json(r); });
  app.get('/api/finanzas/informe-contador', (req, res) => res.json(obligaciones.informeContador(str(req.query.periodo, 7))));

  app.get('/api/finanzas/banco', (req, res) => res.json(banco.estado(periodo(req.query))));
  app.post('/api/finanzas/banco/importar', upload.single('file'), (req, res) => { const r = banco.importar(req.file ? req.file.buffer.toString('utf8') : req.body.csv, req.body.account, req.user); db.audit(req.user.id, 'fin_importar_extracto', 'fin_bank_lines', null, req.ip, `${r.nuevas} nuevas`); res.json(r); });
  app.post('/api/finanzas/banco/:id', (req, res) => { const r = banco.conciliarManual(req.params.id, req.body); db.audit(req.user.id, 'fin_conciliar', 'fin_bank_lines', req.params.id, req.ip); res.json(r); });

  // ---- Etapa C: análisis y decisiones ----
  app.get('/api/finanzas/politicas', (_req, res) => res.json({ politicas: analisis.politicas(), saldo_inicial: analisis.saldoInicial(), campos_fundadora: analisis.POL_ADMIN, campos_costos: analisis.POL_COSTOS }));
  app.put('/api/finanzas/politicas', (req, res) => { const r = analisis.guardarPoliticas(req.body, req.user); db.audit(req.user.id, 'fin_politicas', 'settings', 'fin_politicas', req.ip, JSON.stringify(req.body).slice(0, 300)); res.json(r); });
  app.put('/api/finanzas/saldo-inicial', (req, res) => { const r = analisis.guardarSaldo(req.body, req.user); db.audit(req.user.id, 'fin_saldo_inicial', 'settings', 'fin_saldo_inicial', req.ip, `${r.valor} ${r.fecha}`); res.json(r); });
  app.get('/api/finanzas/rentabilidad', (req, res) => res.json(analisis.rentabilidad(periodo(req.query), str(req.query.servicio, 80) || null)));
  app.get('/api/finanzas/flujo', (req, res) => res.json(analisis.flujo(Math.min(12, Math.max(1, int(req.query.meses) || 3)))));
  app.post('/api/finanzas/simulador', (req, res) => res.json(analisis.simular(req.body)));
  app.post('/api/finanzas/crecimiento', (req, res) => res.json(analisis.crecimiento(req.body)));
  app.get('/api/finanzas/panel', (req, res) => res.json(informes.panel(periodo(req.query), { servicio: str(req.query.servicio, 80) || null, categoria: str(req.query.categoria, 40) || null })));
  app.get('/api/finanzas/informe', (req, res) => res.json(informes.informe(periodo(req.query))));
  app.get('/api/finanzas/informe.pdf', async (req, res, next) => {
    try {
      const p = periodo(req.query);
      const buf = await informes.informePdf(p);
      db.audit(req.user.id, 'fin_informe_pdf', 'informe', null, req.ip, `${p.desde}..${p.hasta}`);
      res.set('Content-Type', 'application/pdf').set('Content-Disposition', `attachment; filename="informe-gerencial-${p.desde}-${p.hasta}.pdf"`).send(buf);
    } catch (e) { next(e); }
  });
  app.get('/api/finanzas/informe.csv', (req, res) => {
    const p = periodo(req.query);
    db.audit(req.user.id, 'fin_informe_csv', 'informe', null, req.ip, `${p.desde}..${p.hasta}`);
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="informe-gerencial-${p.desde}-${p.hasta}.csv"`).send(informes.informeCsv(p));
  });

  app.post('/api/finanzas/accionistas/cambios', soloAdmin, (req, res) => res.json(accionaria.cambiar(req.body, req.user, req.ip)));
};
