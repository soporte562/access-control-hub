'use strict';
const { DEFAULTS } = require('./permissions');
const config = require('./config');

// Días de descanso obligatorio (Ley Federal del Trabajo, art. 74)
function nthMonday(year, month, n) {
  const d = new Date(Date.UTC(year, month, 1));
  const offset = (8 - d.getUTCDay()) % 7; // días hasta el primer lunes
  return new Date(Date.UTC(year, month, 1 + offset + 7 * (n - 1))).toISOString().slice(0, 10);
}
function mexicanHolidays(year) {
  const list = [
    [`${year}-01-01`, 'Año Nuevo'],
    [nthMonday(year, 1, 1), 'Día de la Constitución'],
    [nthMonday(year, 2, 3), 'Natalicio de Benito Juárez'],
    [`${year}-05-01`, 'Día del Trabajo'],
    [`${year}-09-16`, 'Día de la Independencia'],
    [nthMonday(year, 10, 3), 'Día de la Revolución'],
    [`${year}-12-25`, 'Navidad'],
  ];
  if ((year - 2024) % 6 === 0) list.push([`${year}-10-01`, 'Transmisión del Poder Ejecutivo Federal']);
  return list;
}

const DEFAULT_SETTINGS = {
  company_name: 'Mi Empresa S.A. de C.V.',
  company_rfc: '',
  company_address: '',
  company_logo: '',
  timezone: config.tzDefault,
  default_tolerance_min: 10,
  geofence_enabled: false,
  geofence_lat: null,
  geofence_lng: null,
  geofence_radius_m: 150,
  web_punch_enabled: true,
  methods_enabled: { qr: true, nip: true, rfid: true, web: true, biometrico: false },
  min_minutes_between_punches: 1,
  retention_visitors_days: 365,
  retention_attendance_years: 5,
  retention_audit_years: 5,
  password_min_length: 10,
  max_failed_logins: 5,
  lockout_minutes: 15,
  door_open_ms: 3000,
};

function ensureDefaults(db) {
  const has = db.prepare('SELECT 1 FROM schema_version').get();
  if (!has) db.prepare('INSERT INTO schema_version(version) VALUES (1)').run();

  const ins = db.prepare('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, JSON.stringify(v));

  const rp = db.prepare('SELECT COUNT(*) c FROM role_permissions').get();
  if (!rp.c) {
    const i = db.prepare('INSERT OR IGNORE INTO role_permissions(role,permission) VALUES(?,?)');
    for (const [role, perms] of Object.entries(DEFAULTS)) for (const p of perms) i.run(role, p);
  }

  if (!db.prepare('SELECT COUNT(*) c FROM zones').get().c) {
    const z = db.prepare('INSERT INTO zones(name,code,kind,restricted,is_perimeter,description) VALUES(?,?,?,?,?,?)');
    z.run('Entrada principal', 'ENT', 'perimetro', 0, 1, 'Acceso perimetral: define quién está dentro de las instalaciones');
    z.run('Oficinas', 'OFI', 'oficinas', 0, 0, 'Área general de oficinas');
    z.run('Almacén', 'ALM', 'almacen', 1, 0, 'Almacén de materiales y producto');
    z.run('Área administrativa', 'ADM', 'administrativa', 1, 0, 'Dirección, finanzas y recursos humanos');
    z.run('Áreas restringidas', 'RES', 'restringida', 1, 0, 'Site de servidores, laboratorios y bóvedas');
    z.run('Estacionamiento', 'EST', 'estacionamiento', 0, 0, 'Acceso vehicular');
  }

  if (!db.prepare('SELECT COUNT(*) c FROM shifts').get().c) {
    db.prepare(`INSERT INTO shifts(name,start_time,end_time,tolerance_min,lunch_start,lunch_minutes,days,color)
      VALUES ('Matutino oficina','09:00','18:00',10,'14:00',60,'1111100','#257de0')`).run();
  }

  if (!db.prepare("SELECT 1 FROM devices WHERE kind='web'").get()) {
    db.prepare("INSERT INTO devices(name,kind,direction,allow_attendance,status) VALUES ('Portal web','web','ambos',1,'activo')").run();
  }

  const year = new Date().getUTCFullYear();
  const h = db.prepare("INSERT OR IGNORE INTO holidays(date,name,kind) SELECT ?,?,'festivo' WHERE NOT EXISTS (SELECT 1 FROM holidays WHERE date=? AND department_id IS NULL)");
  for (const y of [year, year + 1]) for (const [d, n] of mexicanHolidays(y)) h.run(d, n, d);
}

module.exports = { ensureDefaults, mexicanHolidays };
