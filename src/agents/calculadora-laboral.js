'use strict';
// Calculadora laboral del Agente Laboral (19): ESTIMACIÓN de la liquidación de un
// contrato de trabajo. No reemplaza la liquidación oficial ni el estudio de la abogada.
// Fórmulas (fuentes de la biblioteca, pendientes de verificación):
//   cesantías = salario base × días / 360 (CST art. 249)
//   intereses de cesantías = cesantías × días × 12 % / 360 (Ley 52 de 1975)
//   prima de servicios = salario base × días del semestre / 360 (CST art. 306)
//   vacaciones = salario (sin auxilio) × días / 720, menos días disfrutados (CST art. 186)
//   indemnización sin justa causa, término indefinido (CST art. 64): por debajo de 10
//   salarios mínimos, 30 días el primer año y 20 por cada año siguiente (proporcional);
//   desde 10 salarios mínimos, 20 y 15 días.
// El salario mínimo y el auxilio de transporte NO se inventan: los configura la
// administración. Sin ellos, la calculadora lo advierte.
const db = require('../db');

const setting = (k) => { const r = db.get().prepare('SELECT value FROM settings WHERE key = ?').get(k); return r && r.value !== '' ? Number(r.value) : null; };

function parse(d) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d || ''); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null; }
/** Días con año comercial de 360 días (meses de 30), contando ambos extremos. */
function days360(a, b) {
  const d1 = Math.min(a.d, 30), d2 = Math.min(b.d, 30);
  return (b.y - a.y) * 360 + (b.m - a.m) * 30 + (d2 - d1) + 1;
}
const max = (a, b) => (a.y * 10000 + a.m * 100 + a.d >= b.y * 10000 + b.m * 100 + b.d ? a : b);
const round = (v) => Math.round(v);

function calcular(input) {
  const salario = Math.round(Number(input.salario));
  const ini = parse(input.fecha_inicio), fin = parse(input.fecha_fin);
  if (!(salario > 0) || !ini || !fin) throw Object.assign(new Error('Indique salario mensual, fecha de inicio y fecha de terminación.'), { status: 400 });
  if (days360(ini, fin) < 1) throw Object.assign(new Error('La fecha de terminación debe ser posterior a la de inicio.'), { status: 400 });
  if (input.salario_integral) throw Object.assign(new Error('El salario integral tiene reglas especiales: esta calculadora no lo cubre. Consulte con la abogada.'), { status: 400 });

  const smmlv = setting('smmlv'), auxCfg = setting('auxilio_transporte');
  const advertencias = ['Estimación orientativa: no es una liquidación oficial ni asesoría profesional.',
    'No incluye la indemnización moratoria por falta de pago, horas extra, recargos ni otros conceptos variables.',
    'Supone que las cesantías de años anteriores ya fueron consignadas al fondo y que las primas de semestres anteriores ya se pagaron.'];

  // Auxilio de transporte en la base de cesantías y prima (solo si el trabajador lo recibía).
  let auxilio = 0;
  if (input.recibe_auxilio) {
    if (auxCfg) auxilio = auxCfg;
    else if (Number(input.auxilio_valor) > 0) { auxilio = Math.round(Number(input.auxilio_valor)); advertencias.push('Se usó el valor de auxilio de transporte que usted indicó: la administración aún no configura el valor oficial.'); }
    else advertencias.push('Indicó que recibe auxilio de transporte, pero su valor no está configurado: no se incluyó en la base.');
    if (smmlv && salario > 2 * smmlv) { auxilio = 0; advertencias.push('Con salario superior a dos salarios mínimos no corresponde auxilio de transporte; no se incluyó.'); }
  }
  const base = salario + auxilio;

  // Periodos de la última anualidad y del último semestre.
  const inicioAnio = max(ini, { y: fin.y, m: 1, d: 1 });
  const inicioSem = max(ini, { y: fin.y, m: fin.m <= 6 ? 1 : 7, d: 1 });
  const diasAnio = days360(inicioAnio, fin), diasSem = days360(inicioSem, fin), diasTotal = days360(ini, fin);

  const cesantias = base * diasAnio / 360;
  const intereses = cesantias * diasAnio * 0.12 / 360;
  const prima = base * diasSem / 360;
  const vacDias = Math.max(0, diasTotal * 15 / 360 - (Number(input.dias_vacaciones_disfrutados) || 0));
  const vacaciones = salario * vacDias / 30;

  const conceptos = [
    { concepto: 'Cesantías', dias: diasAnio, valor: round(cesantias), fuente: 'CST-249' },
    { concepto: 'Intereses sobre cesantías', dias: diasAnio, valor: round(intereses), fuente: 'L52-1975' },
    { concepto: 'Prima de servicios (semestre en curso)', dias: diasSem, valor: round(prima), fuente: 'CST-306' },
    { concepto: 'Vacaciones pendientes', dias: Math.round(vacDias * 100) / 100, valor: round(vacaciones), fuente: 'CST-186' },
  ];

  // Indemnización por despido sin justa causa (solo término indefinido en esta versión).
  if (input.terminacion === 'sin_justa_causa') {
    if (input.tipo_contrato === 'indefinido') {
      const anios = diasTotal / 360;
      let alto = null;
      if (smmlv) alto = salario >= 10 * smmlv;
      else advertencias.push('El salario mínimo no está configurado: la indemnización se calculó con la regla para salarios inferiores a diez salarios mínimos.');
      const [primero, siguientes] = alto ? [20, 15] : [30, 20];
      const dias = anios <= 1 ? primero : primero + siguientes * (anios - 1);
      conceptos.push({ concepto: 'Indemnización por terminación sin justa causa', dias: Math.round(dias * 100) / 100, valor: round(salario / 30 * dias), fuente: 'CST-64' });
      advertencias.push('La indemnización supone contrato vigente con las reglas actuales del artículo 64; contratos con más de diez años de servicio antes de 2002 pueden tener reglas distintas.');
    } else {
      advertencias.push('En contratos a término fijo o por obra, la indemnización depende del tiempo que faltaba para el vencimiento o la obra: la abogada debe calcularla.');
    }
  }
  if (input.terminacion === 'sin_justa_causa' || input.terminacion === 'justa_causa') advertencias.push('Si existía estabilidad laboral reforzada (embarazo, discapacidad, fuero), la terminación requiere estudio inmediato de la abogada.');

  return {
    salario, auxilio_incluido: auxilio, base, dias_totales: diasTotal, conceptos,
    total: conceptos.reduce((n, c) => n + c.valor, 0),
    configuracion: { smmlv_configurado: Boolean(smmlv), auxilio_configurado: Boolean(auxCfg) },
    advertencias,
  };
}

module.exports = { calcular, days360 };
