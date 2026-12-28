'use strict';
// Crea el superadministrador inicial. Uso:
//   npm run setup                                  (interactivo)
//   SETUP_ADMIN_EMAIL=... SETUP_ADMIN_PASSWORD=... npm run setup
const readline = require('node:readline/promises');
const db = require('../src/lib/db');
const sec = require('../src/lib/security');
const audit = require('../src/lib/audit');

(async () => {
  db.open();
  sec.masterKey();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const ask = async (q, env) => process.env[env] || (await rl.question(q)).trim();
  console.log('\n=== ACCESS CONTROL HUB · Configuración inicial ===\n');
  const company = process.env.SETUP_COMPANY || (await rl.question(`Nombre de la empresa [${db.setting('company_name')}]: `)).trim();
  if (company) db.setSetting('company_name', company);
  const email = (await ask('Correo del superadministrador: ', 'SETUP_ADMIN_EMAIL')).toLowerCase();
  const name = process.env.SETUP_ADMIN_NAME || (await rl.question('Nombre completo: ')).trim() || 'Superadministrador';
  const password = await ask('Contraseña (mín. 10, mayúscula, minúscula y número): ', 'SETUP_ADMIN_PASSWORD');
  rl.close();
  const probs = sec.passwordProblems(password, 10);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { console.error('Correo no válido'); process.exit(1); }
  if (probs.length) { console.error('La contraseña debe tener ' + probs.join(', ')); process.exit(1); }
  const existing = db.one('SELECT id FROM users WHERE email=?', email);
  if (existing) {
    db.run("UPDATE users SET password_hash=?, role='superadmin', active=1, failed_attempts=0, locked_until=NULL WHERE id=?", sec.hashSecret(password), existing.id);
    audit.log({ user: { email: 'setup' }, action: 'setup.restablecer_superadmin', entity: 'users', entityId: existing.id });
    console.log('\nSuperadministrador actualizado:', email);
  } else {
    const r = db.run("INSERT INTO users(email,name,password_hash,role) VALUES (?,?,?,'superadmin')", email, name, sec.hashSecret(password));
    audit.log({ user: { email: 'setup' }, action: 'setup.crear_superadmin', entity: 'users', entityId: Number(r.lastInsertRowid) });
    console.log('\nSuperadministrador creado:', email);
  }
  console.log('Inicie el servidor con: npm start\n');
  db.close();
})();
