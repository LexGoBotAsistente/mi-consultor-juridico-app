'use strict';
// Catálogo de documentos jurídicos por niveles (Fase 3, §5).
// Los PRECIOS quedan vacíos (null = "por configurar"): solo la administración los fija.
// Un documento sin precio para un nivel no puede contratarse en ese nivel.

const PAYMENT = 'El valor total se paga antes de la descarga o entrega del documento final. El pago se verifica en el servidor con la pasarela de pagos. Mientras no exista una pasarela real conectada, los pagos de la plataforma son SIMULADOS y así se indica en pantalla.';
const CORRECTION = 'Incluye correcciones dentro del alcance contratado (mismos hechos, destinatario y tipo de documento). Cambios de hechos, destinatario o tipo de documento requieren una nueva contratación.';
const REFUND = [
  'El cliente paga por el servicio contratado, no por la promesa de un resultado.',
  'Servicio no iniciado: devolución del 100 % cuando corresponda.',
  'Estudio realizado y documento improcedente: se descuenta solo el valor del trabajo efectivamente realizado, si fue informado, desglosado y aceptado previamente; se devuelve el saldo.',
  'Error de la plataforma o de la profesional: corrección sin costo o devolución del 100 % cuando corresponda.',
  'Información incompleta o incorrecta del cliente: se solicita la información faltante; si no es posible continuar, la devolución se determina sin cobros arbitrarios.',
  'Resultado desfavorable ante una autoridad: no genera por sí solo derecho a devolución si el servicio se prestó correctamente.',
  'Ninguna devolución se ejecuta sin registro, informe y autorización administrativa. No se imponen bonos ni saldos a favor cuando corresponde una devolución.',
].join('\n');
const EXCLUSIONS = 'No incluye radicación, representación judicial ni seguimiento, salvo que se contraten expresamente en el Nivel 3. No se garantiza una decisión favorable.';

const doc = (slug, name, document_type, description, extra = {}) => ({
  slug, name, document_type, description, area: extra.area || 'documentos', kind: 'documento',
  scope: extra.scope || 'Recopilación de información, análisis, consulta de fuentes de la biblioteca normativa, elaboración del documento, auditoría automática, vista previa y entrega según el nivel contratado.',
  requirements: extra.requirements || 'Datos de identificación, relato de los hechos, destinatario y lo que se solicita.',
  documents: extra.documents || 'Documento de identidad y soportes relacionados.',
  estimated_time: extra.estimated_time || 'Por configurar',
  levels: extra.levels || '1,2,3',
  exclusions: EXCLUSIONS, payment_terms: PAYMENT, correction_terms: CORRECTION, refund_policy: REFUND,
});

const DOCUMENT_SERVICES = [
  doc('peticion-compleja', 'Derecho de petición complejo', 'peticion', 'Peticiones con controversia jurídica, varias solicitudes o destinatarios particulares.', { levels: '2,3' }),
  doc('recurso-reposicion', 'Recurso de reposición', 'recurso', 'Recurso contra una decisión administrativa ante quien la expidió.', { levels: '2,3', requirements: 'Copia de la decisión, fecha de notificación, autoridad y motivos de inconformidad.' }),
  doc('recurso-apelacion', 'Recurso de apelación', 'recurso', 'Recurso de apelación administrativa, directo o en subsidio de la reposición.', { levels: '2,3', requirements: 'Copia de la decisión, fecha de notificación, autoridad y motivos de inconformidad.' }),
  doc('otros-recursos-administrativos', 'Otros recursos administrativos', 'recurso', 'Recurso de queja y otros recursos previstos en procedimientos administrativos.', { levels: '2,3' }),
  doc('revision-contratos', 'Revisión de contratos', 'revision_contrato', 'Revisión de un contrato con observaciones sobre obligaciones, riesgos y cláusulas.', { levels: '2,3', requirements: 'Texto completo del contrato, quién es usted en el contrato y qué le preocupa.' }),
  doc('reclamaciones', 'Reclamaciones', 'reclamacion', 'Reclamaciones ante empresas, prestadores de servicios o entidades.'),
  doc('solicitudes-administrativas', 'Solicitudes administrativas', 'otro', 'Solicitudes y trámites ante entidades públicas.'),
  doc('conceptos-juridicos', 'Conceptos jurídicos', 'concepto', 'Concepto escrito sobre una pregunta jurídica concreta.', { levels: '2,3' }),
  doc('documentos-civiles', 'Documentos civiles', 'otro', 'Escritos y documentos de naturaleza civil.', { levels: '2,3' }),
  doc('documentos-comerciales', 'Documentos comerciales', 'otro', 'Escritos y documentos de naturaleza comercial.', { levels: '2,3' }),
  // Fase de Especialidades: agentes 13 (contratos) y 14 (trámites notariales).
  doc('elaboracion-contratos', 'Elaboración de contratos', 'contrato', 'Contratos de arrendamiento de vivienda, prestación de servicios, compraventa de bienes muebles, confidencialidad y promesa de compraventa.', { levels: '2,3', area: 'contratos', requirements: 'Datos de las partes, objeto, precio o valor, plazo y condiciones especiales.' }),
  doc('minutas-notariales', 'Minutas y trámites notariales', 'notarial', 'Lista de requisitos y borrador de minuta para trámites ante notaría: poder especial, declaración extraproceso, unión marital de hecho, divorcio de mutuo acuerdo, sucesión y cambio de nombre.', { levels: '1,2,3', area: 'notarial', requirements: 'Datos de los comparecientes, trámite que desea realizar y documentos que lo soportan.' }),
  doc('otros-escritos', 'Otros escritos jurídicos', 'otro', 'Escritos jurídicos que no corresponden a las categorías anteriores.', { levels: '2,3' }),
];

// Servicios existentes que pasan a ser documentos por niveles (se conservan; no se duplican).
const EXISTING_AS_DOCUMENTS = { 'derecho-de-peticion': { document_type: 'peticion', levels: '1,2,3' }, 'accion-de-tutela': { document_type: 'tutela', levels: '2,3' } };

module.exports = { DOCUMENT_SERVICES, EXISTING_AS_DOCUMENTS, PAYMENT, CORRECTION, REFUND, EXCLUSIONS };
