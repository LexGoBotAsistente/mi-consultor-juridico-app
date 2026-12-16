'use strict';
// AGENTE 10 — INFORMES GERENCIALES y PANEL DE LA FUNDADORA.
// Informes en lenguaje sencillo, exportables en PDF y CSV, que distinguen lo real de lo estimado.
const PDFDocument = require('pdfkit');
const db = require('../db');
const { runLog } = require('./comun');
const director = require('./director');
const analisis = require('./analisis');
const talento = require('./talento');
const obligaciones = require('./obligaciones');

const cop = (n) => (n == null ? 'por configurar' : '$' + Math.round(n).toLocaleString('es-CO') + ' COP');

/** Panel de la fundadora: finanzas generales, equipo profesional y crecimiento, con filtros. */
function panel(periodo, { servicio = null, categoria = null } = {}) {
  const d = db.get();
  const r = director.resumen(periodo);
  const egresos = d.prepare(`SELECT category, COALESCE(subcategory, '') sub, nature, SUM(amount_cop) total, COUNT(*) n FROM fin_ledger WHERE kind = 'egreso' AND status = 'registrado' AND approval_status != 'rechazado'
    AND movement_date BETWEEN ? AND ? ${categoria ? 'AND category = ?' : ''} GROUP BY category, sub, nature ORDER BY total DESC`).all(periodo.desde, periodo.hasta, ...(categoria ? [categoria] : []));
  const rent = analisis.rentabilidad(periodo, servicio);
  const fl = analisis.flujo();
  const fichas = talento.fichas();
  const pagos = d.prepare(`SELECT u.full_name AS profesional, f.source, SUM(CASE WHEN f.status = 'pagado' THEN f.amount_cop ELSE 0 END) pagado, SUM(CASE WHEN f.status IN ('causado','aprobado') THEN f.amount_cop ELSE 0 END) pendiente
    FROM fin_fees f JOIN users u ON u.id = f.user_id WHERE f.period BETWEEN substr(?,1,7) AND substr(?,1,7) GROUP BY f.user_id, f.source ORDER BY u.full_name`).all(periodo.desde, periodo.hasta);
  const crec = analisis.crecimiento({});
  return {
    periodo, filtros: { servicio, categoria },
    finanzas_generales: { ingresos: r.ingresos_recibidos, egresos: r.egresos, resultado: r.resultado, pendiente_de_cobro: r.pendiente_de_cobro, caja_actual: fl.caja_actual, disponible: fl.disponible, reserva: fl.reserva,
      por_mes: analisis.historial(6), egresos_detalle: egresos, rentabilidad: rent, alertas: [...fl.alertas] },
    equipo_profesional: { fichas: fichas.map((f) => ({ nombre: f.full_name, modalidad: f.modality ? talento.MODALIDADES[f.modality] : 'Sin ficha', por_pagar: f.por_pagar, pagado: f.pagado, alerta_realidad: f.alerta_realidad })),
      pagos_periodo: pagos, costos_laborales: fichas.filter((f) => f.modality === 'C' && f.salary).map((f) => ({ nombre: f.full_name, salario: f.salary })) },
    crecimiento: { ...crec, proyeccion: fl.proyeccion, capacidad_pago_fijo_nuevo: fl.capacidad_pago_fijo_nuevo },
    pendientes: r.pendientes, recomendaciones: r.recomendaciones, aviso: r.aviso,
  };
}

/** Informe gerencial del periodo en lenguaje sencillo. */
function informe(periodo) {
  const p = panel(periodo);
  const f = p.finanzas_generales, c = p.crecimiento;
  const sec = [];
  sec.push({ titulo: 'Situación financiera', tipo: 'real', lineas: [
    `Entre el ${periodo.desde} y el ${periodo.hasta} se recibieron ${cop(f.ingresos)} y se registraron egresos por ${cop(f.egresos)}. El resultado del periodo es ${cop(f.resultado)}.`,
    `Hay ${cop(f.pendiente_de_cobro)} en órdenes emitidas sin pagar; no se cuentan como ingreso.`,
    f.caja_actual == null ? 'El efectivo disponible no se puede calcular hasta registrar un saldo bancario.' : `Efectivo según el libro: ${cop(f.caja_actual)}. Después de la reserva (${cop(f.reserva)}) y de lo comprometido a 30 días, quedan disponibles ${cop(f.disponible)}.`,
  ] });
  sec.push({ titulo: 'Rentabilidad por servicio', tipo: 'estimado', lineas: f.rentabilidad.servicios.length
    ? f.rentabilidad.servicios.map((s) => `${s.servicio}: ${s.servicios} servicio(s), ingresos ${cop(s.ingresos)}, margen estimado ${cop(s.margen)}${s.margen_pct != null ? ` (${s.margen_pct} %)` : ''}${s.bajo_margen_minimo ? '; está por debajo de su margen mínimo' : ''}.`).concat([f.rentabilidad.nota])
    : ['No hubo servicios pagados en el periodo.'] });
  sec.push({ titulo: 'Pagos a profesionales', tipo: 'real', lineas: p.equipo_profesional.pagos_periodo.length
    ? p.equipo_profesional.pagos_periodo.map((x) => `${x.profesional} (${x.source}): pagado ${cop(x.pagado)}, pendiente ${cop(x.pendiente)}.`)
    : ['No hay honorarios ni nómina causados en el periodo.'] });
  const al = obligaciones.alertas(30);
  sec.push({ titulo: 'Obligaciones', tipo: 'real', lineas: [`${al.vencidas.length} obligación(es) vencida(s) y ${al.proximas.length} por vencer en 30 días.`, ...al.proximas.map((o) => `${o.due_date}: ${o.title}.`)] });
  sec.push({ titulo: 'Costos y capacidad de contratación', tipo: 'estimado', lineas: [
    c.punto_equilibrio_servicios == null ? 'Aún no hay datos suficientes para calcular el punto de equilibrio.' : `Se necesitan ${c.punto_equilibrio_servicios} servicios al mes para cubrir los costos fijos.`,
    c.uso_capacidad_pct == null ? 'El uso de la capacidad del equipo aún no se puede calcular.' : `El equipo usa el ${c.uso_capacidad_pct} % de su capacidad estimada.`,
    c.capacidad_pago_fijo_nuevo == null ? 'La capacidad para un pago fijo nuevo se calculará con más historial.' : `En el escenario conservador, la empresa podría asumir un pago fijo nuevo de hasta ${cop(c.capacidad_pago_fijo_nuevo)} al mes.`,
    ...c.lectura,
  ] });
  sec.push({ titulo: 'Recomendaciones del Director', tipo: 'recomendacion', lineas: p.recomendaciones });
  runLog('informes_gerenciales');
  return { titulo: 'Informe gerencial', periodo, generado: new Date().toISOString(), secciones: sec, aviso: p.aviso };
}

function informePdf(periodo) {
  const inf = informe(periodo);
  const firm = (db.get().prepare("SELECT value FROM settings WHERE key = 'firm_name'").get() || {}).value || 'Mi Consultor Jurídico';
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margins: { top: 64, bottom: 64, left: 72, right: 72 }, info: { Title: inf.titulo, Author: firm } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    doc.font('Helvetica-Bold').fontSize(16).text(`${firm} — ${inf.titulo}`);
    doc.font('Helvetica').fontSize(10).fillColor('#555').text(`Periodo: ${periodo.desde} a ${periodo.hasta}. Uso interno. Documento confidencial.`).moveDown();
    const TIPO = { real: 'Datos registrados', estimado: 'Estimación', recomendacion: 'Recomendación (no es una decisión)' };
    for (const s of inf.secciones) {
      doc.fillColor('#14213d').font('Helvetica-Bold').fontSize(12).text(s.titulo);
      doc.fillColor('#777').font('Helvetica-Oblique').fontSize(9).text(TIPO[s.tipo]);
      doc.fillColor('#000').font('Helvetica').fontSize(10.5);
      for (const l of s.lineas) doc.text('• ' + l, { lineGap: 2 });
      doc.moveDown(0.6);
    }
    doc.moveDown().fillColor('#555').fontSize(9).text(inf.aviso);
    doc.end();
  });
}

function informeCsv(periodo) {
  const inf = informe(periodo);
  const q = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; };
  return '﻿' + ['seccion;tipo;texto', ...inf.secciones.flatMap((s) => s.lineas.map((l) => [s.titulo, s.tipo, l].map(q).join(';')))].join('\n');
}

module.exports = { panel, informe, informePdf, informeCsv };
