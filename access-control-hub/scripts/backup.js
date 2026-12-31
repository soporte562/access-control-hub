'use strict';
// Respaldo consistente de la base de datos (VACUUM INTO). Uso: npm run backup
const fs = require('node:fs');
const path = require('node:path');
const config = require('../src/lib/config');
const db = require('../src/lib/db');

function createBackup(keep = 30) {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const name = `ach-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}.db`;
  const target = path.join(config.backupDir, name);
  db.get().exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  fs.chmodSync(target, 0o600);
  // Rotación: conservar los últimos N respaldos
  const files = fs.readdirSync(config.backupDir).filter((f) => /^ach-.*\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - keep))) fs.unlinkSync(path.join(config.backupDir, f));
  return name;
}

if (require.main === module) {
  db.open();
  const n = createBackup(Number(process.env.BACKUP_KEEP || 30));
  console.log('Respaldo creado:', path.join(config.backupDir, n));
  console.log('IMPORTANTE: guarde también APP_ENCRYPTION_KEY en un lugar seguro; sin ella los datos cifrados del respaldo no se pueden leer.');
}
module.exports = { createBackup };
