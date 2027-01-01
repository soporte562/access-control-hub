-- ACCESS CONTROL HUB — Esquema de base de datos (SQLite)
-- Fechas/horas en ISO-8601 UTC (TEXT). Fechas locales de la empresa en 'YYYY-MM-DD'.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role       TEXT NOT NULL,
  permission TEXT NOT NULL,
  PRIMARY KEY (role, permission)
);

CREATE TABLE IF NOT EXISTS departments (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  code        TEXT,
  default_shift_id INTEGER REFERENCES shifts(id) ON DELETE SET NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  is_demo     INTEGER NOT NULL DEFAULT 0,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS positions (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  active        INTEGER NOT NULL DEFAULT 1,
  is_demo       INTEGER NOT NULL DEFAULT 0,
  UNIQUE (name, department_id)
);

-- Turnos. days: cadena de 7 caracteres L-M-M-J-V-S-D ('1' laborable, '0' descanso)
CREATE TABLE IF NOT EXISTS shifts (
  id              INTEGER PRIMARY KEY,
  name            TEXT NOT NULL UNIQUE,
  start_time      TEXT NOT NULL,          -- 'HH:MM'
  end_time        TEXT NOT NULL,          -- 'HH:MM' (si es menor que start_time cruza medianoche)
  tolerance_min   INTEGER NOT NULL DEFAULT 10,
  lunch_start     TEXT,                   -- 'HH:MM' o NULL
  lunch_minutes   INTEGER NOT NULL DEFAULT 0,
  days            TEXT NOT NULL DEFAULT '1111100',
  overtime_after_min INTEGER NOT NULL DEFAULT 15,  -- minutos extra mínimos para contar horas extra
  color           TEXT,
  active          INTEGER NOT NULL DEFAULT 1,
  is_demo         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS employees (
  id             INTEGER PRIMARY KEY,
  emp_no         TEXT NOT NULL UNIQUE,
  first_name     TEXT NOT NULL,
  last_name      TEXT NOT NULL,
  curp_enc       TEXT,                    -- CURP cifrada (AES-256-GCM)
  curp_hash      TEXT UNIQUE,             -- HMAC para unicidad/búsqueda sin descifrar
  email          TEXT,
  phone          TEXT,
  department_id  INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  position_id    INTEGER REFERENCES positions(id) ON DELETE SET NULL,
  hire_date      TEXT,
  birth_date     TEXT,                    -- opcional, para felicitaciones de cumpleaños
  contract_type  TEXT,                    -- indeterminado, determinado, obra, capacitacion, prueba, honorarios
  supervisor_id  INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  status         TEXT NOT NULL DEFAULT 'activo' CHECK (status IN ('activo','inactivo','suspendido')),
  photo          TEXT,                    -- ruta relativa en /uploads
  pin_hash       TEXT,                    -- NIP para checador (scrypt)
  vacation_days_year INTEGER,             -- NULL = calcular según LFT por antigüedad
  biometric_ref_enc TEXT,                 -- ID externo de plantilla en el sistema biométrico (nunca la plantilla)
  biometric_ref_hash TEXT UNIQUE,
  biometric_consent_at TEXT,              -- fecha de consentimiento expreso (datos sensibles)
  termination_date TEXT,
  termination_reason TEXT,
  is_demo        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_emp_dept ON employees(department_id);

CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name            TEXT NOT NULL,
  password_hash   TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('superadmin','admin','rh','seguridad','empleado')),
  employee_id     INTEGER UNIQUE REFERENCES employees(id) ON DELETE SET NULL,
  active          INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    TEXT,
  last_login_at   TEXT,
  theme           TEXT,
  is_demo         INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  id           INTEGER PRIMARY KEY,
  token_hash   TEXT NOT NULL UNIQUE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  ip           TEXT,
  user_agent   TEXT,
  revoked      INTEGER NOT NULL DEFAULT 0
);

-- Asignación de horarios: a empleado o departamento; rotation = JSON [shift_id,...] cada rotation_days
CREATE TABLE IF NOT EXISTS schedule_assignments (
  id             INTEGER PRIMARY KEY,
  employee_id    INTEGER REFERENCES employees(id) ON DELETE CASCADE,
  department_id  INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  shift_id       INTEGER REFERENCES shifts(id) ON DELETE CASCADE,
  rotation       TEXT,
  rotation_days  INTEGER NOT NULL DEFAULT 7,
  start_date     TEXT NOT NULL,
  end_date       TEXT,
  created_at     TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK ((employee_id IS NOT NULL) <> (department_id IS NOT NULL)),
  CHECK (shift_id IS NOT NULL OR rotation IS NOT NULL)
);

-- Días festivos y jornadas especiales
CREATE TABLE IF NOT EXISTS holidays (
  id        INTEGER PRIMARY KEY,
  date      TEXT NOT NULL,
  name      TEXT NOT NULL,
  kind      TEXT NOT NULL DEFAULT 'festivo' CHECK (kind IN ('festivo','especial')),
  shift_id  INTEGER REFERENCES shifts(id) ON DELETE SET NULL,  -- para jornadas especiales
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  UNIQUE(date, department_id)
);

CREATE TABLE IF NOT EXISTS zones (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL UNIQUE,
  code        TEXT NOT NULL UNIQUE,
  kind        TEXT NOT NULL DEFAULT 'general',  -- perimetro, oficinas, almacen, administrativa, restringida, estacionamiento
  restricted  INTEGER NOT NULL DEFAULT 0,
  is_perimeter INTEGER NOT NULL DEFAULT 0,      -- su entrada/salida define "dentro de las instalaciones"
  description TEXT,
  active      INTEGER NOT NULL DEFAULT 1,
  deleted_at  TEXT
);

-- Permisos de zona por empleado (o por departamento) con días y franja horaria
CREATE TABLE IF NOT EXISTS zone_permissions (
  id            INTEGER PRIMARY KEY,
  zone_id       INTEGER NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  employee_id   INTEGER REFERENCES employees(id) ON DELETE CASCADE,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  days          TEXT NOT NULL DEFAULT '1111111',
  start_time    TEXT NOT NULL DEFAULT '00:00',
  end_time      TEXT NOT NULL DEFAULT '23:59',
  valid_until   TEXT,
  CHECK ((employee_id IS NOT NULL) <> (department_id IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS devices (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  kind         TEXT NOT NULL CHECK (kind IN ('kiosco','lector_qr','lector_rfid','torniquete','cerradura','controlador','barrera','biometrico','web')),
  zone_id      INTEGER REFERENCES zones(id) ON DELETE SET NULL,
  direction    TEXT NOT NULL DEFAULT 'ambos' CHECK (direction IN ('entrada','salida','ambos')),
  allow_attendance INTEGER NOT NULL DEFAULT 0,
  key_hash     TEXT UNIQUE,
  key_prefix   TEXT,
  vendor       TEXT,
  model        TEXT,
  ip_address   TEXT,
  status       TEXT NOT NULL DEFAULT 'activo' CHECK (status IN ('activo','inactivo')),
  last_seen_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  deleted_at   TEXT               -- eliminado por el usuario (se conserva si tiene registros históricos)
);

-- Credenciales (QR, RFID/NFC). identifier_hash = HMAC del valor leído
CREATE TABLE IF NOT EXISTS credentials (
  id              INTEGER PRIMARY KEY,
  employee_id     INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('qr','rfid')),
  identifier_hash TEXT NOT NULL UNIQUE,
  qr_token        TEXT,            -- valor del QR (necesario para reimprimir el gafete)
  label           TEXT,            -- últimos dígitos de la tarjeta, etc.
  status          TEXT NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','bloqueada','revocada')),
  issued_at       TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  expires_at      TEXT,
  blocked_reason  TEXT
);
CREATE INDEX IF NOT EXISTS idx_cred_emp ON credentials(employee_id);

-- Registros del reloj checador (INMUTABLES)
CREATE TABLE IF NOT EXISTS attendance_records (
  id          INTEGER PRIMARY KEY,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  ts          TEXT NOT NULL,         -- hora del servidor (UTC)
  local_date  TEXT NOT NULL,         -- fecha laboral en zona horaria de la empresa
  local_time  TEXT NOT NULL,         -- 'HH:MM:SS'
  kind        TEXT NOT NULL CHECK (kind IN ('entrada','salida','salida_comida','regreso_comida','inicio_turno','fin_turno')),
  device_id   INTEGER REFERENCES devices(id),
  method      TEXT NOT NULL CHECK (method IN ('qr','nip','rfid','web','biometrico','manual')),
  latitude    REAL,
  longitude   REAL,
  location_ok INTEGER,               -- 1 dentro de geocerca, 0 fuera, NULL no aplica
  status      TEXT NOT NULL DEFAULT 'valido' CHECK (status IN ('valido','fuera_de_ubicacion','correccion')),
  late_minutes INTEGER NOT NULL DEFAULT 0,
  corrects_adjustment_id INTEGER,    -- si fue creado por una corrección justificada
  created_by  INTEGER REFERENCES users(id),
  ip          TEXT
);
CREATE INDEX IF NOT EXISTS idx_att_emp_date ON attendance_records(employee_id, local_date);
CREATE INDEX IF NOT EXISTS idx_att_date ON attendance_records(local_date);

-- Correcciones justificadas: anulan un registro o agregan uno nuevo, sin borrar el original
CREATE TABLE IF NOT EXISTS attendance_adjustments (
  id           INTEGER PRIMARY KEY,
  action       TEXT NOT NULL CHECK (action IN ('anular','agregar')),
  record_id    INTEGER REFERENCES attendance_records(id),
  employee_id  INTEGER NOT NULL REFERENCES employees(id),
  reason       TEXT NOT NULL,
  created_by   INTEGER NOT NULL REFERENCES users(id),
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TRIGGER IF NOT EXISTS att_no_update BEFORE UPDATE ON attendance_records
BEGIN SELECT RAISE(ABORT, 'Los registros de asistencia son inmutables; use una corrección justificada'); END;
CREATE TRIGGER IF NOT EXISTS att_no_delete BEFORE DELETE ON attendance_records
WHEN (SELECT value FROM settings WHERE key='__retention_purge') IS NOT '1'
BEGIN SELECT RAISE(ABORT, 'Los registros de asistencia no se pueden eliminar'); END;
CREATE TRIGGER IF NOT EXISTS adj_no_update BEFORE UPDATE ON attendance_adjustments
BEGIN SELECT RAISE(ABORT, 'Las correcciones son inmutables'); END;

-- Eventos de acceso físico (INMUTABLES)
CREATE TABLE IF NOT EXISTS access_events (
  id           INTEGER PRIMARY KEY,
  ts           TEXT NOT NULL,
  zone_id      INTEGER REFERENCES zones(id),
  device_id    INTEGER REFERENCES devices(id),
  subject_type TEXT NOT NULL CHECK (subject_type IN ('empleado','visitante','desconocido')),
  employee_id  INTEGER REFERENCES employees(id),
  visitor_id   INTEGER REFERENCES visitors(id),
  direction    TEXT NOT NULL CHECK (direction IN ('entrada','salida')),
  method       TEXT NOT NULL,
  result       TEXT NOT NULL CHECK (result IN ('permitido','rechazado')),
  reason       TEXT,
  created_by   INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_acc_ts ON access_events(ts);
CREATE TRIGGER IF NOT EXISTS acc_no_update BEFORE UPDATE ON access_events
BEGIN SELECT RAISE(ABORT, 'Los eventos de acceso son inmutables'); END;
CREATE TRIGGER IF NOT EXISTS acc_no_delete BEFORE DELETE ON access_events
WHEN (SELECT value FROM settings WHERE key='__retention_purge') IS NOT '1'
BEGIN SELECT RAISE(ABORT, 'Los eventos de acceso no se pueden eliminar'); END;

CREATE TABLE IF NOT EXISTS visitors (
  id              INTEGER PRIMARY KEY,
  full_name       TEXT NOT NULL,
  company         TEXT,
  host_employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
  reason          TEXT NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'visitante' CHECK (kind IN ('visitante','proveedor','contratista')),
  id_document_enc TEXT,            -- identificación cifrada
  plates          TEXT,
  photo           TEXT,
  visit_date      TEXT NOT NULL,   -- fecha local
  valid_from      TEXT NOT NULL,   -- UTC
  valid_until     TEXT NOT NULL,   -- UTC
  zone_ids        TEXT,            -- JSON con zonas autorizadas (además del perímetro)
  status          TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobado','rechazado','dentro','salio','cancelado')),
  pass_token      TEXT UNIQUE,
  pass_hash       TEXT UNIQUE,
  check_in_at     TEXT,
  check_out_at    TEXT,
  created_by      INTEGER REFERENCES users(id),
  decided_by      INTEGER REFERENCES users(id),
  decided_at      TEXT,
  decision_note   TEXT,
  anonymized      INTEGER NOT NULL DEFAULT 0,
  is_demo         INTEGER NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_vis_date ON visitors(visit_date);

-- Incidencias y solicitudes
CREATE TABLE IF NOT EXISTS incidents (
  id            INTEGER PRIMARY KEY,
  employee_id   INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('retardo','falta','salida_anticipada','omision','incapacidad','vacaciones','permiso','fuera_oficina')),
  date_from     TEXT NOT NULL,
  date_to       TEXT NOT NULL,
  minutes       INTEGER,
  days          REAL,
  description   TEXT,
  with_pay      INTEGER,
  source        TEXT NOT NULL DEFAULT 'solicitud' CHECK (source IN ('automatica','solicitud','manual')),
  status        TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobada','rechazada','justificada','cancelada')),
  attachment    TEXT,
  created_by    INTEGER REFERENCES users(id),
  resolved_by   INTEGER REFERENCES users(id),
  resolved_at   TEXT,
  resolution_note TEXT,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (employee_id, kind, date_from, source)
);
CREATE INDEX IF NOT EXISTS idx_inc_status ON incidents(status);

CREATE TABLE IF NOT EXISTS incident_history (
  id          INTEGER PRIMARY KEY,
  incident_id INTEGER NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  note        TEXT,
  user_id     INTEGER REFERENCES users(id),
  ts          TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE TRIGGER IF NOT EXISTS ih_no_update BEFORE UPDATE ON incident_history
BEGIN SELECT RAISE(ABORT, 'El historial de autorizaciones es inmutable'); END;

CREATE TABLE IF NOT EXISTS day_closures (
  local_date TEXT PRIMARY KEY,
  closed_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event      TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  read_at    TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, read_at);

-- Preferencias: por usuario, evento y (opcional) departamento
CREATE TABLE IF NOT EXISTS notification_prefs (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event         TEXT NOT NULL,
  enabled       INTEGER NOT NULL DEFAULT 1,
  department_id INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  UNIQUE (user_id, event, department_id)
);

-- Bitácora de auditoría encadenada por hash (INMUTABLE)
CREATE TABLE IF NOT EXISTS audit_log (
  id         INTEGER PRIMARY KEY,
  ts         TEXT NOT NULL,
  user_id    INTEGER,
  user_email TEXT,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  TEXT,
  changes    TEXT,
  ip         TEXT,
  prev_hash  TEXT NOT NULL,
  hash       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'La bitácora de auditoría es inmutable'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'La bitácora de auditoría es inmutable'); END;

-- Fotografías (se guardan en la base para que viajen con los respaldos)
CREATE TABLE IF NOT EXISTS files (
  name       TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  data       BLOB NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket     TEXT PRIMARY KEY,
  count      INTEGER NOT NULL,
  reset_at   INTEGER NOT NULL
);

-- Correos automáticos ya enviados (evita duplicados: un recordatorio por empleado y día, un resumen por semana)
CREATE TABLE IF NOT EXISTS mail_log (
  key     TEXT PRIMARY KEY,
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
