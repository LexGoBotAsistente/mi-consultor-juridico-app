'use strict';
// Capa de datos: SQLite embebido (node:sqlite). En producción se recomienda PostgreSQL
// con el mismo esquema (ver docs/ARQUITECTURA.md).
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const bcrypt = require('bcryptjs');
const { SERVICES } = require('./seed/services');
const { LEGAL_LIBRARY } = require('./seed/legal-library');
const DOCS = require('./seed/document-services');

let db;

const SCHEMA = `
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  doc_type TEXT, doc_number TEXT, phone TEXT,
  role TEXT NOT NULL CHECK (role IN ('client','lawyer','admin','assistant','sales','contador')),
  is_company INTEGER NOT NULL DEFAULT 0,
  data_consent_version TEXT, data_consent_at TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  area TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  scope TEXT NOT NULL,
  requirements TEXT NOT NULL,
  documents TEXT NOT NULL,
  estimated_time TEXT NOT NULL,
  price_cop INTEGER NOT NULL,
  modality TEXT NOT NULL DEFAULT 'individual',
  active INTEGER NOT NULL DEFAULT 1
);
-- Las columnas del catálogo por niveles (Fase 3) se agregan en migrate().

CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  description TEXT NOT NULL,
  price_cop INTEGER NOT NULL,
  period TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS lawyer_profiles (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  tarjeta_profesional TEXT,
  areas TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS availability (
  id INTEGER PRIMARY KEY,
  lawyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6),
  start_time TEXT NOT NULL, end_time TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY,
  client_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  channel TEXT NOT NULL DEFAULT 'web',
  area TEXT, service_slug TEXT,
  summary TEXT NOT NULL,
  urgency TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'nueva',
  assigned_lawyer_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cases (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id INTEGER REFERENCES requests(id),
  code TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  area TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'abierto',
  lawyer_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS case_documents (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  uploaded_by INTEGER NOT NULL REFERENCES users(id),
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT NOT NULL, size INTEGER NOT NULL,
  category TEXT NOT NULL DEFAULT 'otro',
  sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS case_events (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  event_date TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'actuacion',
  description TEXT NOT NULL,
  visible_to_client INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS deadlines (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  due_date TEXT NOT NULL,
  description TEXT NOT NULL,
  basis TEXT,
  done INTEGER NOT NULL DEFAULT 0
);

-- Borradores generados por agentes. NUNCA se entregan al cliente sin aprobación de abogado.
CREATE TABLE IF NOT EXISTS legal_drafts (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('peticion','tutela','recurso','reclamacion','contrato','notarial','concepto','acuerdo','otro')),
  title TEXT NOT NULL,
  input_json TEXT NOT NULL,
  analysis_json TEXT,
  body TEXT NOT NULL,
  citations_json TEXT NOT NULL DEFAULT '[]',
  warnings_json TEXT NOT NULL DEFAULT '[]',
  generator TEXT NOT NULL,
  -- generado: creado por IA, sin revisión profesional · en_revision: pendiente de revisión de abogada
  -- revisado: abogada registró observaciones · aprobado: aprobado profesionalmente
  -- rechazado · improcedente: la abogada determinó que no procede · entregado: versión final entregada
  status TEXT NOT NULL DEFAULT 'en_revision' CHECK (status IN ('generado','en_revision','revisado','aprobado','rechazado','improcedente','entregado')),
  reviewer_id INTEGER REFERENCES users(id),
  review_notes TEXT,
  reviewed_at TEXT,
  audit_json TEXT,
  risk_level TEXT,
  service_level INTEGER,
  contract_id INTEGER REFERENCES contracts(id),
  delivered_at TEXT,
  final_docx_id INTEGER,
  final_pdf_id INTEGER,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS legal_library (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('constitucion','ley','decreto','codigo','jurisprudencia')),
  title TEXT NOT NULL,
  reference TEXT NOT NULL,
  summary TEXT NOT NULL,
  topics TEXT NOT NULL,
  source_url TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente_verificacion' CHECK (status IN ('pendiente_verificacion','verificada','derogada')),
  verified_by INTEGER REFERENCES users(id),
  verified_at TEXT
);

CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lawyer_id INTEGER NOT NULL REFERENCES users(id),
  case_id INTEGER REFERENCES cases(id),
  start_at TEXT NOT NULL, end_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'consulta',
  status TEXT NOT NULL DEFAULT 'programada' CHECK (status IN ('programada','cancelada','realizada')),
  meet_link TEXT, calendar_event_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Impide duplicidad: un abogado no puede tener dos citas activas con el mismo inicio.
CREATE UNIQUE INDEX IF NOT EXISTS ux_appt_lawyer_start ON appointments(lawyer_id, start_at) WHERE status = 'programada';

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id INTEGER REFERENCES cases(id),
  reference TEXT NOT NULL UNIQUE,
  concept TEXT NOT NULL,
  service_slug TEXT,
  amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
  status TEXT NOT NULL DEFAULT 'cotizada' CHECK (status IN ('cotizada','pendiente_pago','pagada','anulada','rechazada')),
  provider TEXT,
  provider_tx_id TEXT,
  paid_at TEXT,
  invoice_number TEXT,
  invoice_status TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payment_events (
  id INTEGER PRIMARY KEY,
  order_id INTEGER REFERENCES orders(id),
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  status TEXT NOT NULL,
  raw_json TEXT NOT NULL,
  signature_ok INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, event_id)
);

CREATE TABLE IF NOT EXISTS conciliations (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id INTEGER REFERENCES cases(id),
  modality TEXT NOT NULL DEFAULT 'dialogo' CHECK (modality IN ('dialogo','transaccion','conciliacion_remitida')),
  counterpart_name TEXT NOT NULL,
  counterpart_email TEXT, counterpart_phone TEXT,
  subject TEXT NOT NULL,
  facts TEXT NOT NULL,
  proposal TEXT,
  status TEXT NOT NULL DEFAULT 'solicitada',
  meeting_at TEXT, meet_link TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL, body TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Bandeja de salida de integraciones externas (correo, WhatsApp, Calendar, facturación).
-- En el MVP se registran aquí; un trabajador las envía cuando el conector esté configurado.
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  channel TEXT NOT NULL,
  recipient TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'simulado',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS chat_logs (
  id INTEGER PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  user_id INTEGER,
  channel TEXT NOT NULL DEFAULT 'web',
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  agent TEXT NOT NULL DEFAULT 'recepcion',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS satisfaction (
  id INTEGER PRIMARY KEY,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id INTEGER REFERENCES cases(id),
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY,
  agent TEXT NOT NULL,
  generator TEXT NOT NULL,
  ok INTEGER NOT NULL,
  ms INTEGER NOT NULL,
  escalated INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER,
  action TEXT NOT NULL,
  entity TEXT, entity_id TEXT,
  ip TEXT,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ===== Fase 3: Director de Inteligencia Jurídica =====
-- Bitácora del Director: cada decisión, asignación y resultado queda registrado.
CREATE TABLE IF NOT EXISTS dij_log (
  id INTEGER PRIMARY KEY,
  case_id INTEGER REFERENCES cases(id) ON DELETE CASCADE,
  request_id INTEGER REFERENCES requests(id) ON DELETE CASCADE,
  step TEXT NOT NULL,
  agent TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_dij_log_case ON dij_log(case_id);

-- Clasificación de riesgo jurídico, justificada y registrada.
CREATE TABLE IF NOT EXISTS risk_assessments (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  document_type TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('bajo','medio','alto')),
  reasons_json TEXT NOT NULL,
  professional_review TEXT NOT NULL CHECK (professional_review IN ('opcional','recomendada','obligatoria')),
  assessed_by TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_risk_case ON risk_assessments(case_id);

-- Especialidades (agentes 15 a 24): clasificación del caso y orientación entregada.
CREATE TABLE IF NOT EXISTS specialty_assessments (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  specialty TEXT,
  confidence TEXT NOT NULL,
  ambiguous INTEGER NOT NULL DEFAULT 0,
  alternatives_json TEXT NOT NULL DEFAULT '[]',
  assessed_by TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_spec_case ON specialty_assessments(case_id);
CREATE TABLE IF NOT EXISTS specialty_guidance (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  specialty TEXT NOT NULL,
  content_json TEXT NOT NULL,
  generator TEXT NOT NULL,
  -- generada: orientación inicial de IA sin revisión · revisada: una abogada la revisó
  status TEXT NOT NULL DEFAULT 'generada' CHECK (status IN ('generada','revisada')),
  reviewer_id INTEGER REFERENCES users(id),
  review_notes TEXT,
  reviewed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_guid_case ON specialty_guidance(case_id);

-- Lector de documentos (agente 29): texto y datos detectados en PDF/Word del expediente.
-- Las fechas son PROPUESTAS: solo una persona del equipo registra vencimientos.
CREATE TABLE IF NOT EXISTS document_extractions (
  id INTEGER PRIMARY KEY,
  document_id INTEGER NOT NULL REFERENCES case_documents(id) ON DELETE CASCADE,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  method TEXT NOT NULL,
  data_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_extr_doc ON document_extractions(document_id);

-- Acompañamiento en trámites (agente 39): pasos y documentos de la orientación que el
-- cliente marca como hechos. Solo registra avance; no cambia el estado jurídico del caso.
CREATE TABLE IF NOT EXISTS guidance_checks (
  id INTEGER PRIMARY KEY,
  guidance_id INTEGER NOT NULL REFERENCES specialty_guidance(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('paso','documento')),
  idx INTEGER NOT NULL,
  user_id INTEGER REFERENCES users(id),
  done_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (guidance_id, kind, idx)
);

-- Apoyo de familiar autorizado (agente 35, adulto mayor): el cliente autoriza a otra
-- persona registrada a CONSULTAR su expediente. Solo lectura, sin descargas, revocable
-- en cualquier momento. Se guarda el texto de la autorización (Ley 1581 de 2012).
CREATE TABLE IF NOT EXISTS case_delegates (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delegate_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  relationship TEXT NOT NULL,
  consent_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','revocada')),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_deleg_user ON case_delegates(delegate_user_id, status);

-- Recuperación de contraseña: se guarda solo el hash del código, de un solo uso y con vencimiento.
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Solicitudes del titular sobre sus datos (Ley 1581 de 2012): rectificación, supresión,
-- revocatoria u otra. Las atiende la administración; nada se borra automáticamente.
-- Seguimiento de casos (agente 32): cada aviso se envía una sola vez por motivo.
CREATE TABLE IF NOT EXISTS followup_alerts (
  id INTEGER PRIMARY KEY,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (case_id, kind, ref)
);
-- Calidad y experiencia (agente 34): acciones de mejora (de encuestas bajas o internas).
CREATE TABLE IF NOT EXISTS improvement_actions (
  id INTEGER PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('encuesta','interna','queja')),
  satisfaction_id INTEGER REFERENCES satisfaction(id) ON DELETE SET NULL,
  case_id INTEGER REFERENCES cases(id) ON DELETE SET NULL,
  description TEXT NOT NULL,
  responsible_id INTEGER REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta','en_curso','cerrada')),
  result TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
-- Propuestas comerciales (agente 33): precios tomados del catálogo y congelados al enviar.
CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by INTEGER NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  items_json TEXT NOT NULL,
  total_cop INTEGER NOT NULL,
  valid_until TEXT NOT NULL,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'borrador' CHECK (status IN ('borrador','enviada','aceptada','rechazada')),
  sent_at TEXT, decided_at TEXT, decision_ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Ingreso en dos pasos: reto temporal entre la contraseña y el código del segundo factor.
CREATE TABLE IF NOT EXISTS login_challenges (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
-- Cambio de correo: se confirma desde el correo nuevo y se avisa al anterior.
CREATE TABLE IF NOT EXISTS email_changes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  new_email TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Incidentes de seguridad (Fase 7).
CREATE TABLE IF NOT EXISTS security_incidents (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('baja','media','alta')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  detected_by TEXT NOT NULL,
  reported_by INTEGER REFERENCES users(id),
  dedupe_key TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'abierto' CHECK (status IN ('abierto','en_investigacion','contenido','cerrado')),
  affects_personal_data INTEGER NOT NULL DEFAULT 0,
  holders_affected INTEGER,
  root_cause TEXT, actions TEXT,
  reported_sic_at TEXT, notified_holders_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at TEXT
);
CREATE TABLE IF NOT EXISTS data_requests (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('rectificacion','supresion','revocatoria','otra')),
  detail TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'recibida' CHECK (status IN ('recibida','en_tramite','resuelta','rechazada')),
  response TEXT,
  resolved_by INTEGER REFERENCES users(id),
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Contrataciones: la oferta aceptada queda congelada (precio y condiciones) y no puede
-- modificarse sin una nueva aceptación del cliente.
CREATE TABLE IF NOT EXISTS contracts (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  client_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  case_id INTEGER NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  service_id INTEGER NOT NULL REFERENCES services(id),
  level INTEGER NOT NULL CHECK (level IN (1,2,3)),
  price_cop INTEGER CHECK (price_cop IS NULL OR price_cop > 0),
  terms_version TEXT NOT NULL,
  terms_json TEXT NOT NULL,
  risk_level TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ofertada' CHECK (status IN ('cotizacion_pendiente','ofertada','aceptada','pagada','en_revision','entregada','cancelada','improcedente')),
  accepted_at TEXT, accepted_ip TEXT,
  order_id INTEGER REFERENCES orders(id),
  draft_id INTEGER REFERENCES legal_drafts(id),
  professional_id INTEGER REFERENCES users(id),
  corrections_used INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_contracts_client ON contracts(client_id);

-- Historial de versiones de cada documento (control de versiones).
CREATE TABLE IF NOT EXISTS draft_versions (
  id INTEGER PRIMARY KEY,
  draft_id INTEGER NOT NULL REFERENCES legal_drafts(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  user_id INTEGER REFERENCES users(id),
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (draft_id, version)
);

-- Trazabilidad de la revisión profesional: quién, cuándo, qué decidió y por qué.
CREATE TABLE IF NOT EXISTS professional_reviews (
  id INTEGER PRIMARY KEY,
  draft_id INTEGER NOT NULL REFERENCES legal_drafts(id) ON DELETE CASCADE,
  lawyer_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK (action IN ('observaciones','aprobacion','devolucion','improcedencia')),
  notes TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Protocolo de improcedencia y devoluciones (§9). Ninguna devolución se ejecuta sin
-- informe de la abogada, decisión del cliente y autorización administrativa.
CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY,
  number TEXT NOT NULL UNIQUE,
  contract_id INTEGER NOT NULL REFERENCES contracts(id),
  client_id INTEGER NOT NULL REFERENCES users(id),
  origin TEXT NOT NULL CHECK (origin IN ('abogada','cliente')),
  client_reason TEXT,
  cause TEXT CHECK (cause IN ('no_iniciado','improcedente_tras_estudio','error_plataforma','error_profesional','informacion_cliente','resultado_autoridad')),
  price_paid INTEGER NOT NULL,
  activities_json TEXT NOT NULL DEFAULT '[]',
  deductions_json TEXT NOT NULL DEFAULT '[]',
  lawyer_report TEXT,
  lawyer_id INTEGER REFERENCES users(id),
  amount_refund INTEGER,
  alternatives_json TEXT NOT NULL DEFAULT '[]',
  client_choice TEXT,
  client_accepted INTEGER,
  client_decided_at TEXT,
  approved_by INTEGER REFERENCES users(id),
  approved_at TEXT,
  processed_at TEXT,
  receipt TEXT,
  status TEXT NOT NULL DEFAULT 'abierta' CHECK (status IN ('abierta','propuesta','decidida_cliente','autorizada','procesada','cerrada_sin_devolucion')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_refunds_client ON refunds(client_id);

-- Solicitudes de corrección del cliente.
CREATE TABLE IF NOT EXISTS draft_corrections (
  id INTEGER PRIMARY KEY,
  draft_id INTEGER NOT NULL REFERENCES legal_drafts(id) ON DELETE CASCADE,
  contract_id INTEGER REFERENCES contracts(id),
  requested_by INTEGER NOT NULL REFERENCES users(id),
  note TEXT NOT NULL,
  changes_json TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'solicitada' CHECK (status IN ('solicitada','aplicada','rechazada')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Una vez aceptada, la oferta (precio, nivel, condiciones) es inmodificable.
CREATE TRIGGER IF NOT EXISTS trg_contract_frozen BEFORE UPDATE OF price_cop, level, terms_json, terms_version, service_id ON contracts
WHEN OLD.accepted_at IS NOT NULL
BEGIN SELECT RAISE(ABORT, 'Las condiciones aceptadas no pueden modificarse sin nueva aceptación del cliente.'); END;

-- ===== Fase 8: Dirección de Inteligencia Contable, Financiera y de Talento Profesional =====
-- Proveedores (agente 2).
CREATE TABLE IF NOT EXISTS fin_suppliers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  tax_id TEXT,
  category TEXT NOT NULL DEFAULT 'otros',
  contact TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Libro único de movimientos. Los ingresos de la plataforma se sincronizan desde los pagos
-- confirmados y las devoluciones procesadas (una sola vez: source_ref es único).
-- Un movimiento registrado no se borra ni cambia de valor: se anula con motivo y se registra otro.
CREATE TABLE IF NOT EXISTS fin_ledger (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('ingreso','egreso')),
  category TEXT NOT NULL,
  subcategory TEXT,
  nature TEXT CHECK (nature IN ('fijo','variable')),
  concept TEXT NOT NULL,
  amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
  movement_date TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('pago_plataforma','devolucion','manual')),
  source_ref TEXT UNIQUE,
  service_slug TEXT,
  order_id INTEGER REFERENCES orders(id),
  refund_id INTEGER REFERENCES refunds(id),
  supplier_id INTEGER REFERENCES fin_suppliers(id),
  document_ref TEXT,
  payment_method TEXT,
  approval_status TEXT NOT NULL DEFAULT 'aprobado' CHECK (approval_status IN ('aprobado','pendiente','rechazado')),
  status TEXT NOT NULL DEFAULT 'registrado' CHECK (status IN ('registrado','anulado')),
  annul_reason TEXT,
  annulled_by INTEGER REFERENCES users(id),
  annulled_at TEXT,
  replaces_id INTEGER REFERENCES fin_ledger(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_fin_ledger_date ON fin_ledger(movement_date);
CREATE TRIGGER IF NOT EXISTS trg_fin_ledger_inmutable BEFORE UPDATE OF kind, concept, amount_cop, movement_date, source, source_ref, order_id, refund_id ON fin_ledger
BEGIN SELECT RAISE(ABORT, 'Un movimiento registrado no se modifica: anúlelo con el motivo y registre uno nuevo.'); END;
CREATE TRIGGER IF NOT EXISTS trg_fin_ledger_sin_borrado BEFORE DELETE ON fin_ledger
BEGIN SELECT RAISE(ABORT, 'Los movimientos contables no se borran: se anulan y queda el historial.'); END;

-- Historial de ajustes (reclasificaciones, anulaciones, aprobaciones) de cada movimiento.
CREATE TABLE IF NOT EXISTS fin_ledger_history (
  id INTEGER PRIMARY KEY,
  ledger_id INTEGER NOT NULL REFERENCES fin_ledger(id),
  action TEXT NOT NULL,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  user_id INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Soportes (facturas, recibos, extractos) cifrados en el almacenamiento de archivos.
CREATE TABLE IF NOT EXISTS fin_supports (
  id INTEGER PRIMARY KEY,
  ledger_id INTEGER NOT NULL REFERENCES fin_ledger(id),
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  uploaded_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Composición accionaria. Solo la fundadora la modifica, con autorización expresa y soporte.
CREATE TABLE IF NOT EXISTS fin_shareholders (
  id INTEGER PRIMARY KEY,
  holder_name TEXT NOT NULL,
  holder_doc TEXT,
  is_founder INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL CHECK (shares >= 0),
  since_date TEXT NOT NULL,
  legal_support TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS fin_share_events (
  id INTEGER PRIMARY KEY,
  event TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  legal_support TEXT NOT NULL,
  authorized_by INTEGER NOT NULL REFERENCES users(id),
  ip TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS trg_fin_share_events_sin_borrado BEFORE DELETE ON fin_share_events
BEGIN SELECT RAISE(ABORT, 'El historial accionario no se borra.'); END;

-- Registro de aprobaciones: toda decisión reservada a la fundadora queda aquí.
CREATE TABLE IF NOT EXISTS fin_approvals (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  amount_cop INTEGER,
  entity TEXT,
  entity_id INTEGER,
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobada','rechazada')),
  requested_by INTEGER REFERENCES users(id),
  requested_by_agent TEXT,
  decided_by INTEGER REFERENCES users(id),
  decided_at TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS ix_fin_approvals_status ON fin_approvals(status);

-- ===== Fase 8, Etapa B: talento profesional =====
-- Ficha financiera de cada abogada: modalidad principal de vinculación y su acuerdo.
CREATE TABLE IF NOT EXISTS fin_professionals (
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  modality TEXT NOT NULL CHECK (modality IN ('A','B','C','E')),
  since_date TEXT NOT NULL,
  agreement_ref TEXT NOT NULL,
  agreement_terms TEXT NOT NULL DEFAULT '',
  accrual TEXT NOT NULL DEFAULT 'pago_recibido' CHECK (accrual IN ('pago_recibido','pago_y_entrega')),
  monthly_amount INTEGER,
  salary INTEGER,
  transport_aid INTEGER NOT NULL DEFAULT 0,
  arl_class TEXT,
  reality_json TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Honorario por servicio (modalidad A). Los valores los fija la fundadora; no hay valores precargados.
CREATE TABLE IF NOT EXISTS fin_fee_rules (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  service_slug TEXT,
  level INTEGER,
  kind TEXT NOT NULL CHECK (kind IN ('valor','porcentaje')),
  value REAL NOT NULL CHECK (value > 0),
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Incentivos o remuneración variable (modalidad D), combinable con A, B o C.
CREATE TABLE IF NOT EXISTS fin_incentive_rules (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  base TEXT NOT NULL CHECK (base IN ('ingresos_profesional','ingresos_servicio')),
  service_slug TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('valor','porcentaje')),
  value REAL NOT NULL CHECK (value > 0),
  condition_text TEXT NOT NULL,
  min_base_cop INTEGER NOT NULL DEFAULT 0,
  payment_terms TEXT NOT NULL DEFAULT '',
  accounting_note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Honorarios, nómina e incentivos causados. Cada uno pasa por aprobación de la fundadora antes de pagarse.
CREATE TABLE IF NOT EXISTS fin_fees (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  source TEXT NOT NULL CHECK (source IN ('servicio','periodico','nomina','incentivo')),
  source_ref TEXT NOT NULL UNIQUE,
  period TEXT NOT NULL,
  order_id INTEGER REFERENCES orders(id),
  base_cop INTEGER,
  amount_cop INTEGER NOT NULL CHECK (amount_cop > 0),
  detail TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'causado' CHECK (status IN ('causado','aprobado','pagado','anulado')),
  refund_review INTEGER NOT NULL DEFAULT 0,
  approval_id INTEGER REFERENCES fin_approvals(id),
  ledger_id INTEGER REFERENCES fin_ledger(id),
  invoice_ref TEXT,
  social_security_ref TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_fin_fees_user ON fin_fees(user_id, status);
-- Parámetros legales (aportes, prestaciones). Los registra el contador con su fuente y vigencia.
CREATE TABLE IF NOT EXISTS fin_parameters (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL,
  value REAL NOT NULL CHECK (value >= 0),
  source TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  registered_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Calendario tributario y de nómina (agente 7). Las fechas las registra el contador.
CREATE TABLE IF NOT EXISTS fin_obligations (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('impuesto','seguridad_social','nomina','reporte','otro')),
  title TEXT NOT NULL,
  period TEXT,
  due_date TEXT NOT NULL,
  responsible TEXT,
  amount_estimate INTEGER,
  source TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','cumplida','no_aplica')),
  evidence_ref TEXT,
  completed_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
-- Conciliación bancaria: líneas del extracto y su movimiento del libro.
CREATE TABLE IF NOT EXISTS fin_bank_lines (
  id INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  account TEXT NOT NULL DEFAULT 'principal',
  line_date TEXT NOT NULL,
  description TEXT NOT NULL,
  amount_cop INTEGER NOT NULL,
  ledger_id INTEGER UNIQUE REFERENCES fin_ledger(id),
  match_status TEXT NOT NULL DEFAULT 'pendiente' CHECK (match_status IN ('pendiente','conciliada','ignorada')),
  note TEXT,
  imported_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;

// Migraciones de bases de datos creadas con versiones anteriores.
// SQLite no permite cambiar una restricción CHECK: se reconstruye la tabla
// conservando todos los datos (procedimiento recomendado por SQLite).
function migrate(d) {
  const sqlOf = (t) => (d.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(t) || {}).sql || '';
  const defOf = (t) => {
    const m = SCHEMA.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${t} \\([\\s\\S]*?\\n\\);`));
    return m[0].replace(`CREATE TABLE IF NOT EXISTS ${t} (`, `CREATE TABLE ${t}_new (`);
  };
  // tabla -> texto que solo existe en la definición nueva
  const REBUILDS = { users: "'contador'", legal_drafts: "'notarial'" };
  const pending = Object.entries(REBUILDS).filter(([t, marker]) => sqlOf(t) && !sqlOf(t).includes(marker));
  if (pending.length) rebuild(d, pending, defOf);

  // Columnas nuevas (ALTER TABLE ADD COLUMN conserva los datos).
  const ensureColumn = (t, col, decl) => {
    if (!d.prepare(`PRAGMA table_info(${t})`).all().some((c) => c.name === col)) d.exec(`ALTER TABLE ${t} ADD COLUMN ${col} ${decl}`);
  };
  for (const [col, decl] of [
    ['kind', "TEXT NOT NULL DEFAULT 'asesoria'"], ['document_type', 'TEXT'], ['levels', "TEXT NOT NULL DEFAULT '1,2,3'"],
    ['price_level1', 'INTEGER'], ['price_level2', 'INTEGER'], ['price_level3', 'INTEGER'],
    ['exclusions', "TEXT NOT NULL DEFAULT ''"], ['payment_terms', "TEXT NOT NULL DEFAULT ''"],
    ['correction_terms', "TEXT NOT NULL DEFAULT ''"], ['refund_policy', "TEXT NOT NULL DEFAULT ''"], ['corrections_included', 'INTEGER NOT NULL DEFAULT 1'],
    // Desglose del valor del trabajo (p. ej. [{"actividad":"Estudio jurídico","porcentaje":30}]). Vacío = nada descontable.
    ['work_breakdown', "TEXT NOT NULL DEFAULT '[]'"],
  ]) ensureColumn('services', col, decl);
  ensureColumn('orders', 'contract_id', 'INTEGER REFERENCES contracts(id)');
  ensureColumn('appointments', 'reminded_at', 'TEXT');
  ensureColumn('cases', 'specialty', 'TEXT');
  // Cobertura nacional: ubicación del caso (departamento de lista fija, municipio en texto libre).
  ensureColumn('cases', 'departamento', 'TEXT');
  ensureColumn('cases', 'municipio', 'TEXT');
  ensureColumn('cases', 'zona', 'TEXT');
  ensureColumn('users', 'last_login_at', 'TEXT');
  ensureColumn('users', 'updated_at', 'TEXT');
  // Fase 7: segundo factor, bloqueo por intentos y sesiones con contexto.
  ensureColumn('users', 'totp_secret_enc', 'TEXT');
  ensureColumn('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'totp_recovery_json', 'TEXT');
  ensureColumn('users', 'failed_logins', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('users', 'locked_until', 'TEXT');
  ensureColumn('sessions', 'ip', 'TEXT');
  ensureColumn('sessions', 'user_agent', 'TEXT');
  ensureColumn('sessions', 'last_seen_at', 'TEXT');
  // Fase 7: la bandeja de salida es también la cola de envío de los conectores reales.
  ensureColumn('outbox', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('outbox', 'last_error', 'TEXT');
  ensureColumn('outbox', 'sent_at', 'TEXT');
  ensureColumn('outbox', 'secret_enc', 'TEXT');
  // Fase 8: consumo de tokens de IA por ejecución (costos tecnológicos, agente 2).
  for (const c of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens']) ensureColumn('agent_runs', c, 'INTEGER NOT NULL DEFAULT 0');
  for (const [col, decl] of [['contract_id', 'INTEGER REFERENCES contracts(id)'], ['delivered_at', 'TEXT'], ['final_docx_id', 'INTEGER'], ['final_pdf_id', 'INTEGER'], ['version', 'INTEGER NOT NULL DEFAULT 1']]) {
    ensureColumn('legal_drafts', col, decl);
  }
}

function rebuild(d, pending, defOf) {
  d.exec('PRAGMA foreign_keys = OFF');
  d.exec('BEGIN IMMEDIATE');
  try {
    for (const [t] of pending) {
      const oldInfo = d.prepare(`PRAGMA table_info(${t})`).all();
      const oldCols = oldInfo.map((c) => c.name);
      d.exec(defOf(t));
      // Conserva las columnas agregadas después con ALTER TABLE (p. ej. segundo factor, Fase 7),
      // que no están en la definición base: sin esto se perderían sus datos al reconstruir.
      const base = new Set(d.prepare(`PRAGMA table_info(${t}_new)`).all().map((c) => c.name));
      for (const c of oldInfo.filter((x) => !base.has(x.name))) {
        d.exec(`ALTER TABLE ${t}_new ADD COLUMN ${c.name} ${c.type || ''}${c.notnull && c.dflt_value != null ? ' NOT NULL' : ''}${c.dflt_value != null ? ' DEFAULT ' + c.dflt_value : ''}`);
      }
      const newCols = new Set(d.prepare(`PRAGMA table_info(${t}_new)`).all().map((c) => c.name));
      const cols = oldCols.filter((c) => newCols.has(c)).join(', ');
      d.exec(`INSERT INTO ${t}_new (${cols}) SELECT ${cols} FROM ${t}`);
      d.exec(`DROP TABLE ${t}`);
      d.exec(`ALTER TABLE ${t}_new RENAME TO ${t}`);
    }
    if (d.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Migración: referencias rotas.');
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; } finally { d.exec('PRAGMA foreign_keys = ON'); }
}

function seed(d) {
  const hasServices = d.prepare('SELECT COUNT(*) AS n FROM services').get().n;
  if (!hasServices) {
    const ins = d.prepare(`INSERT INTO services (slug, area, name, description, scope, requirements, documents, estimated_time, price_cop, modality)
      VALUES (?,?,?,?,?,?,?,?,?,?)`);
    for (const s of SERVICES) ins.run(s.slug, s.area, s.name, s.description, s.scope, s.requirements, s.documents, s.estimated_time, s.price_cop, s.modality || 'individual');

    const insPlan = d.prepare('INSERT INTO plans (name, kind, description, price_cop, period) VALUES (?,?,?,?,?)');
    insPlan.run('Plan Empresa Esencial', 'suscripcion_empresa', 'Hasta 4 consultas jurídicas al mes, revisión de 2 contratos y respuesta a derechos de petición recibidos.', 890000, 'mensual');
    insPlan.run('Plan Empresa Integral', 'suscripcion_empresa', 'Acompañamiento jurídico permanente: consultas ilimitadas razonables, revisión de contratos, laboral y comercial, reunión mensual de seguimiento.', 2400000, 'mensual');
    insPlan.run('Paquete 3 derechos de petición', 'paquete', 'Elaboración de tres derechos de petición con revisión de abogado.', 330000, 'unico');
    insPlan.run('Paquete Tutela + Petición previa', 'paquete', 'Derecho de petición previo y, si no hay respuesta o es negativa, acción de tutela.', 620000, 'unico');
    insPlan.run('Acompañamiento personal', 'suscripcion_persona', 'Una consulta mensual y atención prioritaria por chat y WhatsApp.', 120000, 'mensual');
  }

  // Catálogo de documentos por niveles (Fase 3). Precios vacíos: los fija la administración.
  const insDoc = d.prepare(`INSERT OR IGNORE INTO services (slug, area, name, description, scope, requirements, documents, estimated_time, price_cop, kind, document_type, levels, exclusions, payment_terms, correction_terms, refund_policy)
    VALUES (?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,?)`);
  for (const s of DOCS.DOCUMENT_SERVICES) insDoc.run(s.slug, s.area, s.name, s.description, s.scope, s.requirements, s.documents, s.estimated_time, s.kind, s.document_type, s.levels, s.exclusions, s.payment_terms, s.correction_terms, s.refund_policy);
  for (const [slug, v] of Object.entries(DOCS.EXISTING_AS_DOCUMENTS)) {
    d.prepare(`UPDATE services SET kind = 'documento', document_type = ?, levels = ?, exclusions = ?, payment_terms = ?, correction_terms = ?, refund_policy = ?
      WHERE slug = ? AND kind = 'asesoria'`).run(v.document_type, v.levels, DOCS.EXCLUSIONS, DOCS.PAYMENT, DOCS.CORRECTION, DOCS.REFUND, slug);
  }
  // Fase de Especialidades: la revisión de contratos tiene su propio tipo (agente 13).
  d.prepare("UPDATE services SET document_type = 'revision_contrato' WHERE slug = 'revision-contratos' AND document_type = 'otro'").run();
  for (const k of ['exclusions', 'payment_terms', 'correction_terms', 'refund_policy']) {
    d.prepare(`UPDATE services SET ${k} = ? WHERE ${k} = ''`).run({ exclusions: DOCS.EXCLUSIONS, payment_terms: DOCS.PAYMENT, correction_terms: DOCS.CORRECTION, refund_policy: DOCS.REFUND }[k]);
  }

  // Fuentes nuevas de la biblioteca: se agregan sin tocar las existentes (ni su estado de verificación).
  const insLib = d.prepare('INSERT OR IGNORE INTO legal_library (id, kind, title, reference, summary, topics, source_url) VALUES (?,?,?,?,?,?,?)');
  for (const n of LEGAL_LIBRARY) insLib.run(n.id, n.kind, n.title, n.reference, n.summary, n.topics, n.source_url);

  const hasAdmin = d.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
  if (!hasAdmin) {
    const adminEmail = process.env.ADMIN_EMAIL || 'admin@miconsultorjuridico.local';
    const adminPass = process.env.ADMIN_PASSWORD || 'CambiarEsta#2026';
    d.prepare(`INSERT INTO users (email, password_hash, full_name, role, data_consent_version, data_consent_at)
      VALUES (?,?,?,?,?,datetime('now'))`).run(adminEmail, bcrypt.hashSync(adminPass, 12), 'Administración', 'admin', 'v1');
    // Abogado de demostración con disponibilidad L-V 8:00-17:00
    const r = d.prepare(`INSERT INTO users (email, password_hash, full_name, role, data_consent_version, data_consent_at)
      VALUES (?,?,?,?,?,datetime('now'))`).run('abogada@miconsultorjuridico.local', bcrypt.hashSync(process.env.LAWYER_PASSWORD || 'Abogada#2026', 12), 'Abogada de turno (demo)', 'lawyer', 'v1');
    const lid = Number(r.lastInsertRowid);
    d.prepare('INSERT INTO lawyer_profiles (user_id, tarjeta_profesional, areas) VALUES (?,?,?)').run(lid, 'POR CONFIGURAR', 'constitucional,peticion,tutela,administrativo,laboral,civil,familia,comercial,inmobiliario,seguridad_social,empresarial,contratos');
    const av = d.prepare('INSERT INTO availability (lawyer_id, weekday, start_time, end_time) VALUES (?,?,?,?)');
    for (let w = 1; w <= 5; w++) av.run(lid, w, '08:00', '17:00');
  }

  const setDefault = d.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?,?)');
  setDefault.run('firm_name', 'Mi Consultor Jurídico');
  setDefault.run('privacy_policy_version', 'v1');
  setDefault.run('payment_provider', 'simulado');
  setDefault.run('contact_email', 'contacto@miconsultorjuridico.local');
  setDefault.run('contact_phone', '+57 000 000 0000');
  // Política del Nivel 1 (elaboración digital sin revisión de abogada): 'solo_bajo' | 'todos' | 'ninguno'.
  setDefault.run('nivel1_entrega_sin_abogada', 'solo_bajo');
}

function init(file) {
  const dbFile = file || process.env.DB_FILE || path.join(__dirname, '..', 'data', 'mcj.sqlite');
  if (dbFile !== ':memory:') fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  db = new DatabaseSync(dbFile);
  db.exec(SCHEMA);
  migrate(db);
  seed(db);
  return db;
}

function get() {
  if (!db) init();
  return db;
}

function tx(fn) {
  const d = get();
  d.exec('BEGIN IMMEDIATE');
  try {
    const out = fn(d);
    d.exec('COMMIT');
    return out;
  } catch (e) {
    d.exec('ROLLBACK');
    throw e;
  }
}

function audit(userId, action, entity, entityId, ip, detail) {
  get().prepare('INSERT INTO audit_log (user_id, action, entity, entity_id, ip, detail) VALUES (?,?,?,?,?,?)')
    .run(userId ?? null, action, entity ?? null, entityId != null ? String(entityId) : null, ip ?? null, detail ? String(detail).slice(0, 1000) : null);
}

// secretEnc: contenido completo cifrado (por ejemplo, un enlace de recuperación) que solo usa el
// despachador para el envío real y que se borra al enviarse. El panel ve únicamente payload_json.
function outbox(channel, recipient, payload, status = 'simulado', secretEnc = null) {
  return Number(get().prepare('INSERT INTO outbox (channel, recipient, payload_json, status, secret_enc) VALUES (?,?,?,?,?)')
    .run(channel, recipient ?? null, JSON.stringify(payload), status, secretEnc).lastInsertRowid);
}

function notify(userId, title, body) {
  get().prepare('INSERT INTO notifications (user_id, title, body) VALUES (?,?,?)').run(userId, title, body);
}

module.exports = { init, get, tx, audit, outbox, notify };
