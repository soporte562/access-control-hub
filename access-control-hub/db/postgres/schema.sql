-- =====================================================================
-- ACCESS CONTROL HUB — Esquema PostgreSQL 15+ (compatible con Supabase)
-- Equivalente al esquema SQLite incluido, con Row Level Security (RLS).
--
-- Modelo de seguridad:
--   * La API se conecta con el rol "ach_api" (sin BYPASSRLS, no es dueño de las tablas).
--   * Por cada petición, la API ejecuta dentro de la transacción:
--       SELECT set_config('app.user_id', '<id>', true);
--       SELECT set_config('app.role', '<rol>', true);        -- superadmin|admin|rh|seguridad|empleado|dispositivo
--       SELECT set_config('app.employee_id', '<id|vacío>', true);
--   * Con Supabase Auth puede sustituir app.uid() por auth.uid() y leer el rol de un claim del JWT.
-- =====================================================================

CREATE SCHEMA IF NOT EXISTS app;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ach_api') THEN CREATE ROLE ach_api NOLOGIN; END IF;
END $$;

-- ---------- Contexto de la petición ----------
CREATE OR REPLACE FUNCTION app.uid() RETURNS bigint LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.user_id', true), '')::bigint $$;
CREATE OR REPLACE FUNCTION app.role() RETURNS text LANGUAGE sql STABLE AS
$$ SELECT COALESCE(NULLIF(current_setting('app.role', true), ''), 'anonimo') $$;
CREATE OR REPLACE FUNCTION app.employee_id() RETURNS bigint LANGUAGE sql STABLE AS
$$ SELECT NULLIF(current_setting('app.employee_id', true), '')::bigint $$;

-- ---------- Catálogos y configuración ----------
CREATE TABLE settings (key text PRIMARY KEY, value jsonb NOT NULL);

CREATE TABLE role_permissions (
  role text NOT NULL CHECK (role IN ('admin','rh','seguridad','empleado')),
  permission text NOT NULL,
  PRIMARY KEY (role, permission)
);

CREATE OR REPLACE FUNCTION app.can(p text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
$$ SELECT app.role() = 'superadmin' OR EXISTS (SELECT 1 FROM role_permissions WHERE role = app.role() AND permission = p) $$;

CREATE TABLE shifts (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  start_time time NOT NULL,
  end_time time NOT NULL,
  tolerance_min int NOT NULL DEFAULT 10 CHECK (tolerance_min BETWEEN 0 AND 120),
  lunch_start time,
  lunch_minutes int NOT NULL DEFAULT 0,
  days char(7) NOT NULL DEFAULT '1111100' CHECK (days ~ '^[01]{7}$'),
  overtime_after_min int NOT NULL DEFAULT 15,
  color text,
  active boolean NOT NULL DEFAULT true,
  is_demo boolean NOT NULL DEFAULT false
);

CREATE TABLE departments (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  code text,
  default_shift_id bigint REFERENCES shifts(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE positions (
  id bigserial PRIMARY KEY,
  name text NOT NULL,
  department_id bigint REFERENCES departments(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  is_demo boolean NOT NULL DEFAULT false,
  UNIQUE (name, department_id)
);

-- ---------- Empleados y usuarios ----------
CREATE TABLE employees (
  id bigserial PRIMARY KEY,
  emp_no text NOT NULL UNIQUE,
  first_name text NOT NULL,
  last_name text NOT NULL,
  curp_enc text,                      -- AES-256-GCM (cifrado en la aplicación)
  curp_hash text UNIQUE,              -- HMAC para unicidad
  email text,
  phone text,
  department_id bigint REFERENCES departments(id) ON DELETE SET NULL,
  position_id bigint REFERENCES positions(id) ON DELETE SET NULL,
  hire_date date,
  contract_type text CHECK (contract_type IN ('indeterminado','determinado','obra','temporada','prueba','capacitacion','honorarios')),
  supervisor_id bigint REFERENCES employees(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'activo' CHECK (status IN ('activo','inactivo','suspendido')),
  photo text,
  pin_hash text,
  vacation_days_year int,
  biometric_ref_enc text,
  biometric_ref_hash text UNIQUE,
  biometric_consent_at timestamptz,
  termination_date date,
  termination_reason text,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON employees(department_id);

CREATE TABLE users (
  id bigserial PRIMARY KEY,
  email text NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('superadmin','admin','rh','seguridad','empleado')),
  employee_id bigint UNIQUE REFERENCES employees(id) ON DELETE SET NULL,
  active boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  failed_attempts int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  theme text,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX users_email_ci ON users (lower(email));

CREATE TABLE sessions (
  id bigserial PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  ip inet,
  user_agent text,
  revoked boolean NOT NULL DEFAULT false
);

-- ---------- Horarios ----------
CREATE TABLE schedule_assignments (
  id bigserial PRIMARY KEY,
  employee_id bigint REFERENCES employees(id) ON DELETE CASCADE,
  department_id bigint REFERENCES departments(id) ON DELETE CASCADE,
  shift_id bigint REFERENCES shifts(id) ON DELETE CASCADE,
  rotation bigint[],
  rotation_days int NOT NULL DEFAULT 7 CHECK (rotation_days BETWEEN 1 AND 60),
  start_date date NOT NULL,
  end_date date,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((employee_id IS NOT NULL) <> (department_id IS NOT NULL)),
  CHECK (shift_id IS NOT NULL OR rotation IS NOT NULL),
  CHECK (end_date IS NULL OR end_date >= start_date)
);

CREATE TABLE holidays (
  id bigserial PRIMARY KEY,
  date date NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'festivo' CHECK (kind IN ('festivo','especial')),
  shift_id bigint REFERENCES shifts(id) ON DELETE SET NULL,
  department_id bigint REFERENCES departments(id) ON DELETE CASCADE,
  UNIQUE NULLS NOT DISTINCT (date, department_id)
);

-- ---------- Zonas, dispositivos y credenciales ----------
CREATE TABLE zones (
  id bigserial PRIMARY KEY,
  name text NOT NULL UNIQUE,
  code text NOT NULL UNIQUE,
  kind text NOT NULL DEFAULT 'general',
  restricted boolean NOT NULL DEFAULT false,
  is_perimeter boolean NOT NULL DEFAULT false,
  description text,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE zone_permissions (
  id bigserial PRIMARY KEY,
  zone_id bigint NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  employee_id bigint REFERENCES employees(id) ON DELETE CASCADE,
  department_id bigint REFERENCES departments(id) ON DELETE CASCADE,
  days char(7) NOT NULL DEFAULT '1111111',
  start_time time NOT NULL DEFAULT '00:00',
  end_time time NOT NULL DEFAULT '23:59',
  valid_until date,
  CHECK ((employee_id IS NOT NULL) <> (department_id IS NOT NULL))
);

CREATE TABLE devices (
  id bigserial PRIMARY KEY,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('kiosco','lector_qr','lector_rfid','torniquete','cerradura','controlador','barrera','biometrico','web')),
  zone_id bigint REFERENCES zones(id) ON DELETE SET NULL,
  direction text NOT NULL DEFAULT 'ambos' CHECK (direction IN ('entrada','salida','ambos')),
  allow_attendance boolean NOT NULL DEFAULT false,
  key_hash text UNIQUE,
  key_prefix text,
  vendor text, model text, ip_address inet,
  status text NOT NULL DEFAULT 'activo' CHECK (status IN ('activo','inactivo')),
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE credentials (
  id bigserial PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('qr','rfid')),
  identifier_hash text NOT NULL UNIQUE,
  qr_token text,
  label text,
  status text NOT NULL DEFAULT 'activa' CHECK (status IN ('activa','bloqueada','revocada')),
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  blocked_reason text
);

-- ---------- Asistencia (inmutable) ----------
CREATE TABLE attendance_records (
  id bigserial PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES employees(id),
  ts timestamptz NOT NULL DEFAULT now(),
  local_date date NOT NULL,
  local_time time NOT NULL,
  kind text NOT NULL CHECK (kind IN ('entrada','salida','salida_comida','regreso_comida','inicio_turno','fin_turno')),
  device_id bigint REFERENCES devices(id),
  method text NOT NULL CHECK (method IN ('qr','nip','rfid','web','biometrico','manual')),
  latitude double precision, longitude double precision, location_ok boolean,
  status text NOT NULL DEFAULT 'valido' CHECK (status IN ('valido','fuera_de_ubicacion','correccion')),
  late_minutes int NOT NULL DEFAULT 0,
  created_by bigint REFERENCES users(id),
  ip inet
);
CREATE INDEX ON attendance_records(employee_id, local_date);
CREATE INDEX ON attendance_records(local_date);

CREATE TABLE attendance_adjustments (
  id bigserial PRIMARY KEY,
  action text NOT NULL CHECK (action IN ('anular','agregar')),
  record_id bigint REFERENCES attendance_records(id),
  employee_id bigint NOT NULL REFERENCES employees(id),
  reason text NOT NULL CHECK (length(reason) >= 10),
  created_by bigint NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- Visitantes ----------
CREATE TABLE visitors (
  id bigserial PRIMARY KEY,
  full_name text NOT NULL,
  company text,
  host_employee_id bigint REFERENCES employees(id) ON DELETE SET NULL,
  reason text NOT NULL,
  kind text NOT NULL DEFAULT 'visitante' CHECK (kind IN ('visitante','proveedor','contratista')),
  id_document_enc text,
  plates text,
  photo text,
  visit_date date NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz NOT NULL CHECK (valid_until > valid_from),
  zone_ids bigint[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobado','rechazado','dentro','salio','cancelado')),
  pass_token text UNIQUE,
  pass_hash text UNIQUE,
  check_in_at timestamptz, check_out_at timestamptz,
  created_by bigint REFERENCES users(id),
  decided_by bigint REFERENCES users(id), decided_at timestamptz, decision_note text,
  anonymized boolean NOT NULL DEFAULT false,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON visitors(visit_date);

-- ---------- Accesos (inmutable) ----------
CREATE TABLE access_events (
  id bigserial PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT now(),
  zone_id bigint REFERENCES zones(id),
  device_id bigint REFERENCES devices(id),
  subject_type text NOT NULL CHECK (subject_type IN ('empleado','visitante','desconocido')),
  employee_id bigint REFERENCES employees(id),
  visitor_id bigint REFERENCES visitors(id),
  direction text NOT NULL CHECK (direction IN ('entrada','salida')),
  method text NOT NULL,
  result text NOT NULL CHECK (result IN ('permitido','rechazado')),
  reason text,
  created_by bigint REFERENCES users(id)
);
CREATE INDEX ON access_events(ts);

-- ---------- Incidencias ----------
CREATE TABLE incidents (
  id bigserial PRIMARY KEY,
  employee_id bigint NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('retardo','falta','salida_anticipada','omision','incapacidad','vacaciones','permiso','fuera_oficina')),
  date_from date NOT NULL,
  date_to date NOT NULL CHECK (date_to >= date_from),
  minutes int, days numeric(5,1),
  description text,
  with_pay boolean,
  source text NOT NULL DEFAULT 'solicitud' CHECK (source IN ('automatica','solicitud','manual')),
  status text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','aprobada','rechazada','justificada','cancelada')),
  attachment text,
  created_by bigint REFERENCES users(id),
  resolved_by bigint REFERENCES users(id), resolved_at timestamptz, resolution_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, kind, date_from, source)
);
CREATE INDEX ON incidents(status);

CREATE TABLE incident_history (
  id bigserial PRIMARY KEY,
  incident_id bigint NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  from_status text, to_status text NOT NULL, note text,
  user_id bigint REFERENCES users(id),
  ts timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE day_closures (local_date date PRIMARY KEY, closed_at timestamptz NOT NULL DEFAULT now());

-- ---------- Notificaciones ----------
CREATE TABLE notifications (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event text NOT NULL, title text NOT NULL, body text, link text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON notifications(user_id, read_at);

CREATE TABLE notification_prefs (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  department_id bigint REFERENCES departments(id) ON DELETE CASCADE,
  UNIQUE NULLS NOT DISTINCT (user_id, event, department_id)
);

-- ---------- Auditoría encadenada (inmutable) ----------
CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT now(),
  user_id bigint,
  user_email text,
  action text NOT NULL,
  entity text, entity_id text,
  changes jsonb,
  ip inet,
  prev_hash text NOT NULL,
  hash text NOT NULL
);
CREATE INDEX ON audit_log(ts);

-- =====================================================================
-- Inmutabilidad: triggers que impiden modificar o borrar evidencia
-- =====================================================================
CREATE OR REPLACE FUNCTION app.forbid_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('app.retention_purge', true) = '1' AND TG_TABLE_NAME <> 'audit_log' THEN
    RETURN OLD;  -- solo el proceso de retención autorizado puede purgar
  END IF;
  RAISE EXCEPTION 'La tabla % es inmutable; use un movimiento justificado', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END $$;

CREATE TRIGGER att_immutable BEFORE UPDATE OR DELETE ON attendance_records FOR EACH ROW EXECUTE FUNCTION app.forbid_change();
CREATE TRIGGER adj_immutable BEFORE UPDATE ON attendance_adjustments FOR EACH ROW EXECUTE FUNCTION app.forbid_change();
CREATE TRIGGER acc_immutable BEFORE UPDATE OR DELETE ON access_events FOR EACH ROW EXECUTE FUNCTION app.forbid_change();
CREATE TRIGGER ih_immutable  BEFORE UPDATE ON incident_history FOR EACH ROW EXECUTE FUNCTION app.forbid_change();
CREATE TRIGGER audit_immutable BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION app.forbid_change();

-- Encadenamiento de la bitácora calculado en la base de datos
CREATE OR REPLACE FUNCTION app.audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(4242);
  SELECT hash INTO NEW.prev_hash FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := COALESCE(NEW.prev_hash, 'GENESIS');
  NEW.hash := encode(sha256(convert_to(concat_ws('|', NEW.prev_hash, NEW.ts, NEW.user_id, NEW.user_email, NEW.action, NEW.entity, NEW.entity_id, NEW.changes::text, NEW.ip), 'UTF8')), 'hex');
  RETURN NEW;
END $$;
CREATE TRIGGER audit_chain BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION app.audit_chain();

-- Hora del servidor: el registro siempre toma now(), nunca el valor enviado por el cliente
CREATE OR REPLACE FUNCTION app.server_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.method <> 'manual' THEN NEW.ts := now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER att_server_time BEFORE INSERT ON attendance_records FOR EACH ROW EXECUTE FUNCTION app.server_time();

-- =====================================================================
-- Row Level Security
-- =====================================================================
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['settings','role_permissions','shifts','departments','positions','employees','users','sessions','schedule_assignments','holidays',
    'zones','zone_permissions','devices','credentials','attendance_records','attendance_adjustments','visitors','access_events','incidents','incident_history',
    'day_closures','notifications','notification_prefs','audit_log'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ach_api', t);
  END LOOP;
END $$;
GRANT USAGE ON SCHEMA app TO ach_api;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO ach_api;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ach_api;

-- Catálogos: lectura para cualquier usuario autenticado; escritura según permiso
CREATE POLICY read_all ON shifts FOR SELECT USING (app.uid() IS NOT NULL OR app.role() = 'dispositivo');
CREATE POLICY write_mgr ON shifts FOR ALL USING (app.can('schedules.manage')) WITH CHECK (app.can('schedules.manage'));
CREATE POLICY read_all ON departments FOR SELECT USING (app.uid() IS NOT NULL OR app.role() = 'dispositivo');
CREATE POLICY write_mgr ON departments FOR ALL USING (app.can('settings.manage') OR app.can('employees.manage')) WITH CHECK (app.can('settings.manage') OR app.can('employees.manage'));
CREATE POLICY read_all ON positions FOR SELECT USING (app.uid() IS NOT NULL);
CREATE POLICY write_mgr ON positions FOR ALL USING (app.can('settings.manage') OR app.can('employees.manage')) WITH CHECK (app.can('settings.manage') OR app.can('employees.manage'));
CREATE POLICY read_all ON zones FOR SELECT USING (app.uid() IS NOT NULL OR app.role() = 'dispositivo');
CREATE POLICY write_mgr ON zones FOR ALL USING (app.can('access.manage')) WITH CHECK (app.can('access.manage'));
CREATE POLICY read_all ON holidays FOR SELECT USING (app.uid() IS NOT NULL OR app.role() = 'dispositivo');
CREATE POLICY write_mgr ON holidays FOR ALL USING (app.can('schedules.manage')) WITH CHECK (app.can('schedules.manage'));
CREATE POLICY read_all ON schedule_assignments FOR SELECT USING (app.uid() IS NOT NULL OR app.role() = 'dispositivo');
CREATE POLICY write_mgr ON schedule_assignments FOR ALL USING (app.can('schedules.manage')) WITH CHECK (app.can('schedules.manage'));
CREATE POLICY read_all ON settings FOR SELECT USING (true);
CREATE POLICY write_super ON settings FOR ALL USING (app.can('settings.manage')) WITH CHECK (app.can('settings.manage'));
CREATE POLICY read_all ON role_permissions FOR SELECT USING (true);
CREATE POLICY write_super ON role_permissions FOR ALL USING (app.role() = 'superadmin') WITH CHECK (app.role() = 'superadmin');

-- Empleados: directorio por permiso; cada empleado ve su propio expediente
CREATE POLICY emp_read ON employees FOR SELECT USING (app.can('employees.view') OR app.can('access.view') OR id = app.employee_id() OR app.role() = 'dispositivo');
CREATE POLICY emp_insert ON employees FOR INSERT WITH CHECK (app.can('employees.manage'));
CREATE POLICY emp_update ON employees FOR UPDATE USING (app.can('employees.manage')) WITH CHECK (app.can('employees.manage'));

-- Usuarios: el propio registro o gestión de usuarios; administradores solo superadmin
CREATE POLICY usr_read ON users FOR SELECT USING (id = app.uid() OR app.can('users.manage'));
CREATE POLICY usr_write ON users FOR ALL
  USING (app.can('users.manage') AND (role NOT IN ('superadmin','admin') OR app.role() = 'superadmin'))
  WITH CHECK (app.can('users.manage') AND (role NOT IN ('superadmin','admin') OR app.role() = 'superadmin'));
CREATE POLICY usr_self ON users FOR UPDATE USING (id = app.uid()) WITH CHECK (id = app.uid());
CREATE POLICY ses_own ON sessions FOR ALL USING (user_id = app.uid()) WITH CHECK (user_id = app.uid());

-- Credenciales y dispositivos
CREATE POLICY cred_read ON credentials FOR SELECT USING (app.can('credentials.view') OR app.can('credentials.manage') OR employee_id = app.employee_id() OR app.role() = 'dispositivo');
CREATE POLICY cred_write ON credentials FOR ALL USING (app.can('credentials.manage')) WITH CHECK (app.can('credentials.manage'));
CREATE POLICY dev_read ON devices FOR SELECT USING (app.can('devices.manage') OR app.can('settings.view') OR app.role() = 'dispositivo');
CREATE POLICY dev_write ON devices FOR ALL USING (app.can('devices.manage')) WITH CHECK (app.can('devices.manage'));
CREATE POLICY zp_read ON zone_permissions FOR SELECT USING (app.can('access.view') OR app.can('access.manage') OR employee_id = app.employee_id() OR app.role() = 'dispositivo');
CREATE POLICY zp_write ON zone_permissions FOR ALL USING (app.can('access.manage')) WITH CHECK (app.can('access.manage'));

-- Asistencia: lectura propia o global; inserción propia (portal), por dispositivo o corrección
CREATE POLICY att_read ON attendance_records FOR SELECT USING (app.can('attendance.view_all') OR employee_id = app.employee_id() OR app.role() = 'dispositivo');
CREATE POLICY att_insert ON attendance_records FOR INSERT WITH CHECK (
  (app.can('attendance.punch_self') AND employee_id = app.employee_id() AND method = 'web')
  OR (app.role() = 'dispositivo' AND method IN ('qr','nip','rfid','biometrico'))
  OR (app.can('attendance.correct') AND method = 'manual' AND status = 'correccion'));
CREATE POLICY adj_read ON attendance_adjustments FOR SELECT USING (app.can('attendance.view_all') OR employee_id = app.employee_id());
CREATE POLICY adj_insert ON attendance_adjustments FOR INSERT WITH CHECK (app.can('attendance.correct') AND created_by = app.uid());

-- Accesos
CREATE POLICY acc_read ON access_events FOR SELECT USING (app.can('access.view') OR employee_id = app.employee_id() OR app.can('dashboard.view'));
CREATE POLICY acc_insert ON access_events FOR INSERT WITH CHECK (app.role() = 'dispositivo' OR app.can('access.register') OR app.can('visitors.manage'));

-- Visitantes: personal autorizado o el anfitrión
CREATE POLICY vis_read ON visitors FOR SELECT USING (app.can('visitors.view') OR host_employee_id = app.employee_id() OR app.role() = 'dispositivo');
CREATE POLICY vis_insert ON visitors FOR INSERT WITH CHECK (app.can('visitors.manage') OR (host_employee_id = app.employee_id() AND app.uid() IS NOT NULL));
CREATE POLICY vis_update ON visitors FOR UPDATE USING (app.can('visitors.manage') OR app.can('visitors.approve') OR host_employee_id = app.employee_id() OR app.role() = 'dispositivo');

-- Incidencias: propias o globales; solo gestión resuelve; nadie resuelve las propias (salvo superadmin)
CREATE POLICY inc_read ON incidents FOR SELECT USING (app.can('incidents.view_all') OR employee_id = app.employee_id());
CREATE POLICY inc_insert ON incidents FOR INSERT WITH CHECK (
  (app.can('incidents.request_self') AND employee_id = app.employee_id() AND source = 'solicitud' AND status = 'pendiente')
  OR app.can('incidents.manage') OR source = 'automatica' AND app.role() IN ('dispositivo','superadmin','admin','rh'));
CREATE POLICY inc_resolve ON incidents FOR UPDATE USING (app.can('incidents.manage') AND (employee_id IS DISTINCT FROM app.employee_id() OR app.role() = 'superadmin'));
CREATE POLICY inc_own ON incidents FOR UPDATE USING (employee_id = app.employee_id() AND status = 'pendiente') WITH CHECK (employee_id = app.employee_id() AND status IN ('pendiente','cancelada'));
CREATE POLICY ih_read ON incident_history FOR SELECT USING (app.can('incidents.view_all') OR EXISTS (SELECT 1 FROM incidents i WHERE i.id = incident_id AND i.employee_id = app.employee_id()));
CREATE POLICY ih_insert ON incident_history FOR INSERT WITH CHECK (app.uid() IS NOT NULL OR app.role() = 'dispositivo');
CREATE POLICY dc_all ON day_closures FOR ALL USING (app.role() IN ('superadmin','admin','rh','dispositivo')) WITH CHECK (true);

-- Notificaciones: solo las propias (la API inserta en nombre del sistema con app.role = 'sistema')
CREATE POLICY ntf_own ON notifications FOR ALL USING (user_id = app.uid()) WITH CHECK (user_id = app.uid());
CREATE POLICY ntf_system ON notifications FOR INSERT WITH CHECK (app.role() IN ('sistema','superadmin','admin','rh','seguridad','dispositivo','empleado'));
CREATE POLICY np_own ON notification_prefs FOR ALL USING (user_id = app.uid()) WITH CHECK (user_id = app.uid());

-- Bitácora: todos insertan, solo auditoría lee
CREATE POLICY aud_insert ON audit_log FOR INSERT WITH CHECK (true);
CREATE POLICY aud_read ON audit_log FOR SELECT USING (app.can('audit.view'));
