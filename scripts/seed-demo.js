'use strict';
/**
 * Carga DATOS DE DEMOSTRACIÓN claramente identificados (is_demo=1, números "DEMO-", correos @demo.local).
 * Todos los nombres son ficticios. La interfaz muestra un aviso mientras existan.
 * Uso: npm run seed:demo        Eliminar: Configuración > Datos de demostración, o  npm run seed:demo -- --purge
 */
const db = require('../src/lib/db');
const sec = require('../src/lib/security');
const T = require('../src/lib/time');
const att = require('../src/lib/attendance');
const audit = require('../src/lib/audit');

const DEMO_PASSWORD = 'Demo-Acceso-2026';

let seed = 20260115;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => Math.round(a + rnd() * (b - a));

function purgeDemo() {
  const d = db.get();
  const ids = db.all('SELECT id FROM employees WHERE is_demo=1').map((r) => r.id);
  const counts = { empleados: ids.length };
  db.run("INSERT OR REPLACE INTO settings(key,value) VALUES ('__retention_purge','1')");
  try {
    db.tx(() => {
      const inList = ids.length ? ids.join(',') : '-1';
      const demoVisitors = db.all(`SELECT id FROM visitors WHERE is_demo=1 OR host_employee_id IN (${inList})`).map((r) => r.id);
      const vList = demoVisitors.length ? demoVisitors.join(',') : '-1';
      d.exec(`DELETE FROM access_events WHERE employee_id IN (${inList}) OR visitor_id IN (${vList}) OR device_id IN (SELECT id FROM devices WHERE name LIKE '[DEMO]%')`);
      counts.visitantes = d.prepare(`DELETE FROM visitors WHERE id IN (${vList})`).run().changes;
      d.exec(`DELETE FROM attendance_adjustments WHERE employee_id IN (${inList})`);
      counts.registros = d.prepare(`DELETE FROM attendance_records WHERE employee_id IN (${inList})`).run().changes;
      d.exec(`DELETE FROM incidents WHERE employee_id IN (${inList})`);
      d.exec(`DELETE FROM notifications WHERE user_id IN (SELECT id FROM users WHERE is_demo=1)`);
      d.exec(`DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE is_demo=1)`);
      d.exec(`UPDATE users SET employee_id=NULL WHERE employee_id IN (${inList})`);
      const demoUsers = db.all('SELECT id FROM users WHERE is_demo=1').map((r) => r.id);
      const uList = demoUsers.length ? demoUsers.join(',') : '-1';
      for (const [t, c] of [['incidents', 'created_by'], ['incidents', 'resolved_by'], ['visitors', 'created_by'], ['visitors', 'decided_by'], ['incident_history', 'user_id'], ['access_events', 'created_by']]) {
        try { d.exec(`UPDATE ${t} SET ${c}=NULL WHERE ${c} IN (${uList})`); } catch {}
      }
      counts.usuarios = 0;
      for (const uid of demoUsers) {
        try { d.prepare('DELETE FROM users WHERE id=?').run(uid); counts.usuarios++; }
        catch { d.prepare("UPDATE users SET active=0, password_hash='!', email='demo-eliminado-' || id || '@local' WHERE id=?").run(uid); }
      }
      d.exec(`UPDATE employees SET supervisor_id=NULL WHERE supervisor_id IN (${inList})`);
      d.exec(`DELETE FROM employees WHERE id IN (${inList})`);
      d.exec("DELETE FROM devices WHERE name LIKE '[DEMO]%'");
      d.exec('DELETE FROM schedule_assignments WHERE department_id IN (SELECT id FROM departments WHERE is_demo=1)');
      d.exec('DELETE FROM zone_permissions WHERE department_id IN (SELECT id FROM departments WHERE is_demo=1)');
      d.exec('DELETE FROM positions WHERE is_demo=1');
      d.exec('UPDATE departments SET default_shift_id=NULL WHERE is_demo=1');
      d.exec('DELETE FROM departments WHERE is_demo=1');
      d.exec('DELETE FROM shifts WHERE is_demo=1 AND id NOT IN (SELECT shift_id FROM schedule_assignments WHERE shift_id IS NOT NULL)');
      d.exec('DELETE FROM day_closures');
    });
  } finally { db.run("DELETE FROM settings WHERE key='__retention_purge'"); }
  return counts;
}

function seedDemo({ users: withUsers = true } = {}) {
  if (db.one('SELECT 1 FROM employees WHERE is_demo=1')) { console.log('Ya existen datos de demostración. Use --purge para eliminarlos primero.'); return null; }
  const tz = att.tz();
  const today = att.today();
  const out = {};
  db.tx(() => {
    // Turnos adicionales
    const sid = (name) => db.one('SELECT id FROM shifts WHERE name=?', name)?.id;
    const insShift = db.get().prepare('INSERT OR IGNORE INTO shifts(name,start_time,end_time,tolerance_min,lunch_start,lunch_minutes,days,color,is_demo) VALUES (?,?,?,?,?,?,?,?,1)');
    insShift.run('Matutino operación', '07:00', '15:00', 10, '11:30', 30, '1111110', '#00b894');
    insShift.run('Vespertino', '14:00', '22:00', 10, '18:00', 30, '1111100', '#f47230');
    insShift.run('Nocturno', '22:00', '06:00', 10, null, 0, '1111100', '#6a4ce2');
    const office = sid('Matutino oficina'), mat = sid('Matutino operación'), ves = sid('Vespertino'), noc = sid('Nocturno');

    const deps = [
      ['Dirección General', 'DIR', office, ['Director General', 'Asistente de Dirección']],
      ['Recursos Humanos', 'RH', office, ['Gerente de RH', 'Analista de Nómina', 'Reclutador']],
      ['Finanzas', 'FIN', office, ['Contador', 'Auxiliar Contable']],
      ['Operaciones', 'OPE', mat, ['Supervisor de Producción', 'Operador', 'Técnico de Mantenimiento']],
      ['Almacén y Logística', 'ALM', mat, ['Jefe de Almacén', 'Almacenista', 'Chofer']],
      ['Seguridad', 'SEG', null, ['Jefe de Seguridad', 'Guardia', 'Recepcionista']],
      ['Tecnologías de la Información', 'TI', office, ['Gerente de TI', 'Soporte Técnico']],
    ];
    const depIds = {}, posIds = {};
    for (const [name, code, shift, positions] of deps) {
      const id = Number(db.run('INSERT INTO departments(name,code,default_shift_id,is_demo) VALUES (?,?,?,1)', name, code, shift).lastInsertRowid);
      depIds[code] = id;
      for (const p of positions) posIds[p] = Number(db.run('INSERT INTO positions(name,department_id,is_demo) VALUES (?,?,1)', p, id).lastInsertRowid);
    }
    // Seguridad trabaja en rotación semanal matutino/vespertino/nocturno
    db.run('INSERT INTO schedule_assignments(department_id,rotation,rotation_days,start_date) VALUES (?,?,7,?)', depIds.SEG, JSON.stringify([mat, ves, noc]), T.addDays(today, -60));

    const first = ['Alejandra', 'Bruno', 'Carmen', 'Diego', 'Elena', 'Fernando', 'Gabriela', 'Héctor', 'Isabel', 'Jorge', 'Karla', 'Luis', 'Mariana', 'Néstor', 'Olivia', 'Pablo', 'Regina', 'Sergio', 'Teresa', 'Ulises', 'Valeria', 'Wendy', 'Ximena', 'Yahir'];
    const last = ['Aranda Villalobos', 'Bermúdez Ocampo', 'Cervantes Lira', 'Durán Esquivel', 'Escobedo Ruiz', 'Fuentes Galván', 'Garza Montoya', 'Herrera Quintana', 'Ibarra Solís', 'Juárez Medina', 'Lozano Treviño', 'Maldonado Rivas', 'Navarro Peña', 'Orozco Salinas', 'Paredes Uribe', 'Quiroz Delgado', 'Rangel Becerra', 'Salazar Ponce', 'Tapia Arellano', 'Uribe Castañeda', 'Vega Cordero', 'Zamora Islas', 'Acosta Benítez', 'Barrera Cano'];
    const plan = [
      ['DIR', 'Director General'], ['DIR', 'Asistente de Dirección'], ['RH', 'Gerente de RH'], ['RH', 'Analista de Nómina'], ['RH', 'Reclutador'],
      ['FIN', 'Contador'], ['FIN', 'Auxiliar Contable'], ['OPE', 'Supervisor de Producción'], ['OPE', 'Operador'], ['OPE', 'Operador'], ['OPE', 'Operador'],
      ['OPE', 'Técnico de Mantenimiento'], ['OPE', 'Operador'], ['ALM', 'Jefe de Almacén'], ['ALM', 'Almacenista'], ['ALM', 'Almacenista'], ['ALM', 'Chofer'],
      ['SEG', 'Jefe de Seguridad'], ['SEG', 'Guardia'], ['SEG', 'Recepcionista'], ['TI', 'Gerente de TI'], ['TI', 'Soporte Técnico'], ['OPE', 'Operador'], ['ALM', 'Almacenista'],
    ];
    const emps = [];
    const contracts = ['indeterminado', 'indeterminado', 'indeterminado', 'determinado', 'prueba'];
    plan.forEach(([dep, pos], i) => {
      const hire = T.addDays(today, -between(120, 3600));
      const r = db.run(`INSERT INTO employees(emp_no,first_name,last_name,email,phone,department_id,position_id,hire_date,contract_type,pin_hash,is_demo)
        VALUES (?,?,?,?,?,?,?,?,?,?,1)`, `DEMO-${1001 + i}`, first[i], last[i], `${first[i].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')}.${i + 1}@demo.local`,
      `55${String(between(10000000, 99999999))}`, depIds[dep], posIds[pos], hire, pick(contracts), sec.hashSecret(String(4800 + i * 7)));
      const id = Number(r.lastInsertRowid);
      const token = sec.randomToken(18);
      db.run("INSERT INTO credentials(employee_id,kind,identifier_hash,qr_token,label) VALUES (?,'qr',?,?,'Gafete QR')", id, sec.blindIndex(token, 'qr'), token);
      const uid = `04A1${String(1000 + i)}B2`;
      db.run("INSERT INTO credentials(employee_id,kind,identifier_hash,label) VALUES (?,'rfid',?,?)", id, sec.blindIndex(uid, 'rfid'), `Tarjeta …${uid.slice(-4)}`);
      emps.push({ id, dep, pos, i });
    });
    // Supervisores
    const sup = (dep, idx) => emps.find((e) => e.dep === dep && e.i === idx)?.id;
    for (const e of emps) {
      const s = { RH: sup('RH', 2), FIN: sup('DIR', 0), OPE: sup('OPE', 7), ALM: sup('ALM', 13), SEG: sup('SEG', 17), TI: sup('TI', 20), DIR: null }[e.dep];
      if (s && s !== e.id) db.run('UPDATE employees SET supervisor_id=? WHERE id=?', s, e.id);
    }
    // Un empleado de operaciones tiene turno vespertino individual; uno suspendido
    db.run('INSERT INTO schedule_assignments(employee_id,shift_id,start_date) VALUES (?,?,?)', emps[22].id, ves, T.addDays(today, -60));
    db.run("UPDATE employees SET status='suspendido', termination_reason='Demostración: suspensión administrativa' WHERE id=?", emps[23].id);
    db.run("UPDATE credentials SET status='bloqueada', blocked_reason='Automático: empleado suspendido' WHERE employee_id=?", emps[23].id);

    // Usuarios por rol
    const pw = sec.hashSecret(DEMO_PASSWORD);
    const users = [
      ['admin@demo.local', 'Administrador Demo', 'admin', emps[0].id],
      ['rh@demo.local', 'Recursos Humanos Demo', 'rh', emps[2].id],
      ['seguridad@demo.local', 'Seguridad Demo', 'seguridad', emps[17].id],
      ['empleado@demo.local', 'Empleado Demo', 'empleado', emps[8].id],
    ];
    for (const [email, name, role, emp] of withUsers ? users : []) {
      const n = db.one('SELECT first_name || \' \' || last_name n FROM employees WHERE id=?', emp).n;
      db.run('INSERT INTO users(email,name,password_hash,role,employee_id,is_demo) VALUES (?,?,?,?,?,1)', email, `${n} (${name})`, pw, role, emp);
    }
    if (withUsers && !db.one("SELECT 1 FROM users WHERE role='superadmin'")) db.run("INSERT INTO users(email,name,password_hash,role,is_demo) VALUES ('superadmin@demo.local','Superadministrador Demo',?,'superadmin',1)", pw);

    // Permisos de zona
    const zone = (code) => db.one('SELECT id FROM zones WHERE code=?', code).id;
    db.run('INSERT INTO zone_permissions(zone_id,department_id,days,start_time,end_time) VALUES (?,?,?,?,?)', zone('ALM'), depIds.ALM, '1111110', '06:00', '23:00');
    db.run('INSERT INTO zone_permissions(zone_id,department_id,days,start_time,end_time) VALUES (?,?,?,?,?)', zone('ALM'), depIds.OPE, '1111110', '06:30', '16:00');
    db.run('INSERT INTO zone_permissions(zone_id,department_id,days,start_time,end_time) VALUES (?,?,?,?,?)', zone('ADM'), depIds.DIR, '1111111', '00:00', '23:59');
    db.run('INSERT INTO zone_permissions(zone_id,department_id,days,start_time,end_time) VALUES (?,?,?,?,?)', zone('ADM'), depIds.RH, '1111100', '07:00', '20:00');
    db.run('INSERT INTO zone_permissions(zone_id,department_id,days,start_time,end_time) VALUES (?,?,?,?,?)', zone('ADM'), depIds.FIN, '1111100', '07:00', '20:00');
    db.run('INSERT INTO zone_permissions(zone_id,department_id,days,start_time,end_time) VALUES (?,?,?,?,?)', zone('RES'), depIds.TI, '1111111', '00:00', '23:59');
    db.run('INSERT INTO zone_permissions(zone_id,department_id,days,start_time,end_time) VALUES (?,?,?,?,?)', zone('RES'), depIds.SEG, '1111111', '00:00', '23:59');

    // Dispositivos
    const kioskKey = 'achd_demo_kiosco_' + sec.randomToken(12);
    const kiosk = Number(db.run("INSERT INTO devices(name,kind,zone_id,direction,allow_attendance,vendor,model,key_hash,key_prefix,status) VALUES ('[DEMO] Kiosco recepción','kiosco',?,'ambos',1,'Navegador','Tableta',?,?,'activo')",
      zone('ENT'), sec.sha256(kioskKey), kioskKey.slice(0, 9)).lastInsertRowid);
    const turnKey = 'achd_demo_torniquete_' + sec.randomToken(12);
    const turn = Number(db.run("INSERT INTO devices(name,kind,zone_id,direction,allow_attendance,vendor,key_hash,key_prefix,status) VALUES ('[DEMO] Torniquete almacén','torniquete',?,'entrada',0,'Genérico (API REST)',?,?,'activo')",
      zone('ALM'), sec.sha256(turnKey), turnKey.slice(0, 9)).lastInsertRowid);
    out.kioskKey = kioskKey; out.turnstileKey = turnKey;

    // Historial de asistencia (21 días) — DEMO
    const ins = db.get().prepare(`INSERT INTO attendance_records(employee_id,ts,local_date,local_time,kind,device_id,method,status,late_minutes) VALUES (?,?,?,?,?,?,?,'valido',?)`);
    const acc = db.get().prepare(`INSERT INTO access_events(ts,zone_id,device_id,subject_type,employee_id,direction,method,result,reason) VALUES (?,?,?,'empleado',?,?,?,?,?)`);
    const nowMs = Date.now();
    const emit = (e, date, minuteOfDay, kind, method, late = 0) => {
      const ts = new Date(T.zoned(date, '00:00', tz).getTime() + minuteOfDay * 60000 + between(0, 59) * 1000);
      if (ts.getTime() > nowMs) return false;
      const l = T.local(ts, tz);
      ins.run(e.id, ts.toISOString(), date, l.time, kind, kiosk, method, late);
      if (kind === 'entrada' || kind === 'salida') acc.run(ts.toISOString(), zone('ENT'), kiosk, e.id, kind, method, 'permitido', null);
      return true;
    };
    for (let back = 21; back >= 0; back--) {
      const date = T.addDays(today, -back);
      for (const e of emps) {
        const emp = db.one('SELECT * FROM employees WHERE id=?', e.id);
        if (emp.status !== 'activo' && back < 10) continue;
        const s = att.scheduleFor(emp, date);
        if (!s.shift || s.rest) continue;
        if (rnd() < 0.05) continue; // falta
        const method = pick(['qr', 'qr', 'rfid', 'rfid', 'nip']);
        const start = T.toMin(s.shift.start_time);
        let end = T.toMin(s.shift.end_time); if (end <= start) end += 1440;
        const lateRoll = rnd();
        const arrive = start + (lateRoll < 0.12 ? between(s.shift.tolerance_min + 1, 40) : between(-20, s.shift.tolerance_min - 1));
        const late = arrive - start > s.shift.tolerance_min ? arrive - start : 0;
        if (!emit(e, date, arrive, 'entrada', method, late)) continue;
        if (s.shift.lunch_start && s.shift.lunch_minutes) {
          const ls = T.toMin(s.shift.lunch_start) + between(-10, 15);
          if (rnd() > 0.04) {
            if (emit(e, date, ls, 'salida_comida', method)) emit(e, date, ls + s.shift.lunch_minutes + between(-5, 12), 'regreso_comida', method);
          }
        }
        if (rnd() < 0.03 && back > 0) continue; // omisión de salida
        const leave = end + (rnd() < 0.06 ? -between(20, 60) : rnd() < 0.25 ? between(30, 120) : between(0, 20));
        emit(e, date, leave, 'salida', method);
      }
    }
    // Accesos rechazados de ejemplo
    for (let k = 0; k < 6; k++) {
      const date = T.addDays(today, -between(0, 10));
      const ts = new Date(T.zoned(date, '10:00', tz).getTime() + between(0, 400) * 60000);
      if (ts.getTime() > nowMs) continue;
      acc.run(ts.toISOString(), zone('RES'), null, pick(emps.filter((x) => x.dep === 'OPE')).id, 'entrada', 'rfid', 'rechazado', 'Sin permiso para Áreas restringidas en este horario');
    }
    acc.run(new Date(nowMs - 3600000).toISOString(), zone('ENT'), kiosk, emps[23].id, 'entrada', 'qr', 'rechazado', 'Empleado suspendido');

    // Visitantes
    const vIns = db.get().prepare(`INSERT INTO visitors(full_name,company,host_employee_id,reason,kind,plates,visit_date,valid_from,valid_until,status,pass_token,pass_hash,check_in_at,check_out_at,is_demo,created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`);
    const vNames = ['Ricardo Montes (ficticio)', 'Silvia Castro (ficticio)', 'Tomás Rentería (ficticio)', 'Lucía Ferrer (ficticio)', 'Andrés Vidal (ficticio)', 'Paola Linares (ficticio)', 'Mauricio Neri (ficticio)', 'Daniela Prieto (ficticio)'];
    const companies = ['Proveedora Industrial Demo', 'Servicios Contables Demo', 'Transportes Demo', 'Consultoría Demo', null];
    const reasons = ['Junta comercial', 'Entrega de material', 'Mantenimiento de equipo', 'Entrevista de trabajo', 'Auditoría'];
    for (let back = 10; back >= 0; back--) {
      const date = T.addDays(today, -back);
      const n = back === 0 ? 5 : between(1, 3);
      for (let k = 0; k < n; k++) {
        const host = pick(emps.slice(0, 22));
        const from = T.zoned(date, '08:00', tz), until = T.zoned(date, '19:00', tz);
        const inAt = new Date(from.getTime() + between(60, 360) * 60000);
        let status = 'salio', ci = inAt.toISOString(), co = new Date(inAt.getTime() + between(30, 150) * 60000).toISOString();
        if (back === 0) { status = ['dentro', 'dentro', 'aprobado', 'pendiente', 'salio'][k]; if (status !== 'salio' && status !== 'dentro') { ci = null; co = null; } if (status === 'dentro') co = null; }
        if (ci && ci > new Date(nowMs).toISOString()) { ci = new Date(nowMs - between(10, 90) * 60000).toISOString(); if (co) co = null; if (status === 'salio') status = 'dentro'; }
        const token = sec.randomToken(18);
        vIns.run(pick(vNames), pick(companies), host.id, pick(reasons), pick(['visitante', 'proveedor', 'contratista']), rnd() < 0.4 ? `DEM-${between(100, 999)}` : null, date, from.toISOString(), until.toISOString(), status, token, sec.sha256(token), ci, co, from.toISOString());
      }
    }
  });

  // Cierre de días pasados: genera faltas, omisiones y salidas anticipadas automáticas
  for (let back = 21; back >= 1; back--) att.closeDay(T.addDays(today, -back));
  // Resolver parte de las incidencias y crear solicitudes
  const admin = db.one("SELECT id FROM users WHERE email='rh@demo.local'");
  const pend = db.all("SELECT * FROM incidents WHERE status='pendiente' AND date_from < ? ORDER BY date_from", T.addDays(today, -5));
  for (const i of pend) {
    const st = rnd() < 0.6 ? 'aprobada' : 'justificada';
    db.run('UPDATE incidents SET status=?, resolved_by=?, resolved_at=?, resolution_note=? WHERE id=?', st, admin.id, new Date().toISOString(), st === 'justificada' ? 'Demostración: justificante presentado' : null, i.id);
    db.run('INSERT INTO incident_history(incident_id,from_status,to_status,note,user_id) VALUES (?,?,?,?,?)', i.id, 'pendiente', st, 'Resolución de demostración', admin.id);
  }
  const reqs = [
    [8, 'vacaciones', T.addDays(today, 10), T.addDays(today, 14), 'Vacaciones familiares (demo)'],
    [5, 'permiso', T.addDays(today, 3), T.addDays(today, 3), 'Trámite personal (demo)'],
    [14, 'incapacidad', T.addDays(today, -3), T.addDays(today, -1), 'Incapacidad IMSS por enfermedad general (demo)'],
    [21, 'fuera_oficina', T.addDays(today, 1), T.addDays(today, 2), 'Visita a cliente en Querétaro (demo)'],
  ];
  const demoEmps = db.all('SELECT * FROM employees WHERE is_demo=1 ORDER BY id');
  for (const [idx, kind, from, to, desc] of reqs) {
    const e = demoEmps[idx];
    const days = att.workingDaysBetween(e, from, to);
    const r = db.run("INSERT INTO incidents(employee_id,kind,date_from,date_to,days,description,source,status) VALUES (?,?,?,?,?,?,'solicitud','pendiente')", e.id, kind, from, to, days, desc);
    db.run("INSERT INTO incident_history(incident_id,from_status,to_status,note) VALUES (?,NULL,'pendiente','Solicitud creada')", Number(r.lastInsertRowid));
  }
  audit.log({ user: { email: 'seed-demo' }, action: 'demo.cargar_datos', changes: { empleados: demoEmps.length } });
  return out;
}

if (require.main === module) {
  db.open(); sec.masterKey();
  if (process.argv.includes('--purge')) { console.log('Datos de demostración eliminados:', purgeDemo()); process.exit(0); }
  const r = seedDemo();
  if (r) {
    console.log('\n=== Datos de DEMOSTRACIÓN cargados (ficticios, marcados como DEMO) ===');
    console.log('Contraseña de todas las cuentas demo:', DEMO_PASSWORD);
    console.log('  superadmin@demo.local (si no había superadmin) · admin@demo.local · rh@demo.local · seguridad@demo.local · empleado@demo.local');
    console.log('NIP demo del empleado DEMO-1001: 4800 (cada número siguiente suma 7: DEMO-1002 → 4807, ...)');
    console.log('Llave del kiosco demo (péguela en /kiosco):', r.kioskKey);
    console.log('Llave del torniquete demo (API):', r.turnstileKey, '\n');
  }
}

module.exports = { seedDemo, purgeDemo, DEMO_PASSWORD };
