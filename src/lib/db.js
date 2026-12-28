'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

let db;

function open(file = config.dbPath) {
  if (db) return db;
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const schema = fs.readFileSync(path.join(config.root, 'db', 'schema.sql'), 'utf8');
  db.exec(schema);
  require('./bootstrap').ensureDefaults(db);
  return db;
}

function get() { if (!db) open(); return db; }
function close() { if (db) { db.close(); db = undefined; } }

const all = (sql, ...p) => get().prepare(sql).all(...p);
const one = (sql, ...p) => get().prepare(sql).get(...p);
const run = (sql, ...p) => get().prepare(sql).run(...p);

function tx(fn) {
  const d = get();
  d.exec('BEGIN IMMEDIATE');
  try { const r = fn(); d.exec('COMMIT'); return r; }
  catch (e) { try { d.exec('ROLLBACK'); } catch {} throw e; }
}

function setting(key, fallback = null) {
  const r = one('SELECT value FROM settings WHERE key = ?', key);
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch { return r.value; }
}
function setSetting(key, value) {
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, JSON.stringify(value));
}

module.exports = { open, get, close, all, one, run, tx, setting, setSetting };
