'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { ensureDir, hashPassword, randomId } = require('./util');

function openDb(dataDir) {
  ensureDir(dataDir);
  const db = new DatabaseSync(path.join(dataDir, 'panel.db'));
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'admin',
      created_at TEXT NOT NULL,
      expires_at INTEGER,
      suspended_at INTEGER,
      purged_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      csrf TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS nodes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      location TEXT NOT NULL,
      address TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS apps (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      template TEXT NOT NULL DEFAULT 'blank',
      node_version TEXT NOT NULL DEFAULT '20',
      package_manager TEXT NOT NULL DEFAULT 'npm',
      main_file TEXT NOT NULL DEFAULT 'index.js',
      start_command TEXT NOT NULL DEFAULT 'node index.js',
      port INTEGER NOT NULL,
      env TEXT NOT NULL DEFAULT '',
      auto_start INTEGER NOT NULL DEFAULT 1,
      auto_restart INTEGER NOT NULL DEFAULT 1,
      public INTEGER NOT NULL DEFAULT 1,
      node_id TEXT NOT NULL DEFAULT 'local',
      owner_id TEXT,
      cpu_limit INTEGER NOT NULL DEFAULT 100,
      mem_limit INTEGER NOT NULL DEFAULT 1024,
      disk_limit INTEGER NOT NULL DEFAULT 5120,
      swap_limit INTEGER NOT NULL DEFAULT 0,
      pids_limit INTEGER NOT NULL DEFAULT 512,
      io_weight INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS backups (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL,
      name TEXT NOT NULL,
      file TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      app_id TEXT NOT NULL,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      cron TEXT NOT NULL,
      payload TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run TEXT,
      last_status TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS audit (
      id TEXT PRIMARY KEY,
      app_id TEXT,
      user_id TEXT,
      action TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_backups_app ON backups(app_id);
    CREATE INDEX IF NOT EXISTS idx_schedules_app ON schedules(app_id);
  `);

  // --- Migrasi Fase 1 (multi-pembeli): masa aktif user + pemilik aplikasi ---
  function addColumn(table, column, ddl) {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((r) => r.name);
    if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
  }
  addColumn('users', 'expires_at', 'expires_at INTEGER');
  addColumn('users', 'suspended_at', 'suspended_at INTEGER');
  addColumn('users', 'purged_at', 'purged_at INTEGER');
  addColumn('apps', 'owner_id', 'owner_id TEXT');
  db.exec('CREATE INDEX IF NOT EXISTS idx_apps_owner ON apps(owner_id);');

  // --- Fase C (subusers per server) + F (2FA, API key, batas backup per server) ---
  addColumn('users', 'totp_secret', 'totp_secret TEXT');
  addColumn('users', 'totp_enabled', 'totp_enabled INTEGER NOT NULL DEFAULT 0');
  addColumn('apps', 'backup_limit', 'backup_limit INTEGER NOT NULL DEFAULT 0');
  // --- Custom resource (Fase R): swap/PID/IO per server + CPU berbasis persen ---
  // cpu_limit lama adalah vCPU integer (1 = 1 core). Skema baru ala Pterodactyl:
  // persen dari 1 core (100 = 1 core, 0 = unlimited). Migrasi sekali jalan:
  // nilai lama dikali 100, ditandai setting resource_limits_v2 agar idempoten.
  addColumn('apps', 'swap_limit', 'swap_limit INTEGER NOT NULL DEFAULT 0');
  addColumn('apps', 'pids_limit', 'pids_limit INTEGER NOT NULL DEFAULT 512');
  addColumn('apps', 'io_weight', 'io_weight INTEGER NOT NULL DEFAULT 0');
  if (getSetting('resource_limits_v2', null) === null) {
    db.exec('UPDATE apps SET cpu_limit = CASE WHEN cpu_limit > 0 THEN cpu_limit * 100 ELSE 0 END');
    setSetting('resource_limits_v2', true);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_members (
      app_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      permissions TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      PRIMARY KEY (app_id, user_id),
      FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_app_members_user ON app_members(user_id);
    CREATE TABLE IF NOT EXISTS api_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);
    CREATE INDEX IF NOT EXISTS idx_api_keys_hash ON api_keys(key_hash);
  `);

  const tx = (fn) => {
    db.exec('BEGIN');
    try {
      const out = fn();
      db.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {}
      throw err;
    }
  };

  function getSetting(key, fallback = null) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return row.value;
    }
  }

  function setSetting(key, value) {
    db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    ).run(key, JSON.stringify(value));
  }

  function allSettings() {
    const out = {};
    for (const row of db.prepare('SELECT key, value FROM settings').all()) {
      try {
        out[row.key] = JSON.parse(row.value);
      } catch {
        out[row.key] = row.value;
      }
    }
    return out;
  }

  // --- Seed minimal: akun admin + node lokal (data aplikasi tetap kosong) ---
  const now = new Date().toISOString();
  if (!db.prepare('SELECT COUNT(*) AS n FROM users').get().n) {
    db.prepare(
      'INSERT INTO users (id, username, name, password, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(randomId(), 'admin', 'Administrator', hashPassword('admin'), 'admin', now);
  }
  if (!db.prepare('SELECT COUNT(*) AS n FROM nodes').get().n) {
    db.prepare(
      'INSERT INTO nodes (id, name, location, address, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run('local', 'sg-01', 'Singapura', 'localhost', now);
  }
  if (!db.prepare("SELECT value FROM settings WHERE key = 'panel_name'").get()) {
    setSetting('panel_name', 'NodePanel');
    setSetting('timezone', 'Asia/Jakarta');
    setSetting('tunnel_auto', true);
    setSetting('backup_retention', 30);
    setSetting('max_backups', 5);
    setSetting('max_upload_mb', 100);
    setSetting('default_node', '20');
    setSetting('onboarded', false);
    setSetting('panel_port', Number(process.env.PANEL_PORT || 7000));
  }

  // Default Fase 1 untuk instalasi lama (tidak menimpa pengaturan yang ada).
  for (const [key, value] of [
    ['max_apps_per_user', 5],
    ['grace_period_days', 7],
    ['default_expiry_days', 30],
    ['max_log_mb', 10],
    ['cgroup_enforcement', true],
    ['app_unix_isolation', true],
    // Default resource server baru (0 = unlimited sesuai konvensi per field).
    ['default_cpu_limit', 100],
    ['default_mem_limit', 1024],
    ['default_disk_limit', 5120],
    ['default_swap_limit', 0],
    ['default_pids_limit', 512],
    ['default_io_weight', 0],
  ]) {
    if (getSetting(key, null) === null) setSetting(key, value);
  }
  // Aplikasi lama yang belum punya pemilik diserahkan ke administrator pertama.
  const firstAdmin = db.prepare("SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1").get();
  if (firstAdmin) db.prepare('UPDATE apps SET owner_id = ? WHERE owner_id IS NULL').run(firstAdmin.id);

  // Bersihkan session kedaluwarsa saat boot.
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());

  // Database panel menyimpan hash kata sandi semua pembeli: jangan sampai
  // terbaca user Unix aplikasi lain. Folder data cukup bisa dilalui (--x).
  try { fs.chmodSync(dataDir, 0o751); } catch {}
  for (const name of ['panel.db', 'panel.db-wal', 'panel.db-shm']) {
    try { fs.chmodSync(path.join(dataDir, name), 0o640); } catch {}
  }
  for (const name of ['logs', 'backups', 'tmp']) {
    try { fs.chmodSync(path.join(dataDir, name), 0o750); } catch {}
  }

  return { db, getSetting, setSetting, allSettings, tx };
}

module.exports = { openDb };
