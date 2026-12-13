'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ensureDir, randomId, slugify } = require('./util');

function createBackups({ db, dataDir, manager, audit, getSetting, sandbox = null }) {
  const appsDir = path.join(dataDir, 'apps');
  const backupsRoot = ensureDir(path.join(dataDir, 'backups'));

  function dirFor(slug) {
    return ensureDir(path.join(backupsRoot, slug));
  }

  function list(app) {
    return db
      .prepare('SELECT * FROM backups WHERE app_id = ? ORDER BY created_at DESC')
      .all(app.id)
      .map((b) => ({ ...b, locked: !!b.locked, exists: fs.existsSync(b.file) }));
  }

  function get(id) {
    const row = db.prepare('SELECT * FROM backups WHERE id = ?').get(id);
    if (!row) {
      const err = new Error('Backup tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    return row;
  }

  function create(app, { name, lock = false, user } = {}) {
    const slug = app.slug;
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const base = slugify(name || `backup-${stamp}`) || `backup-${stamp}`;
    const file = path.join(dirFor(slug), `${base}-${stamp}.tar.gz`);
    // tar berjalan sebagai user panel; file aplikasi bisa mode 600 milik
    // user np_<slug> (tak terbaca panel & ACL warisan termask). Perbaiki ACL
    // panel pada seluruh pohon dulu (tanpa default ACL baru — backup hanya
    // membaca pohon yang ada), supaya tar tidak gagal di tengah.
    sandbox?.grantPanelAccess(path.join(appsDir, slug), { recursive: true, withDefaults: false, force: true });
    return new Promise((resolve, reject) => {
      manager.append(slug, `[daemon] Membuat backup ${path.basename(file)}…`, 'daemon');
      const child = spawn(
        'tar',
        [
          '-czf',
          file,
          '--exclude=node_modules',
          '--exclude=.git',
          '--exclude=.cache',
          '--exclude=.bash_history',
          `--exclude=${slug}/.npm`,
          '-C',
          appsDir,
          slug,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let errText = '';
      child.stderr.on('data', (b) => (errText += b.toString()));
      child.on('error', (err) => {
        manager.append(slug, `[daemon] Backup gagal: ${err.message}`, 'daemon');
        try { fs.rmSync(file, { force: true }); } catch {}
        reject(err);
      });
      child.on('exit', (code) => {
        if (code !== 0) {
          manager.append(slug, `[daemon] Backup gagal (kode ${code}) ${errText}`, 'daemon');
          try { fs.rmSync(file, { force: true }); } catch {}
          return reject(new Error(`tar keluar dengan kode ${code}`));
        }
        const size = fs.existsSync(file) ? fs.statSync(file).size : 0;
        const record = {
          id: randomId(),
          app_id: app.id,
          name: base,
          file,
          size,
          locked: lock ? 1 : 0,
          created_at: new Date().toISOString(),
        };
        db.prepare(
          'INSERT INTO backups (id, app_id, name, file, size, locked, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run(record.id, record.app_id, record.name, record.file, record.size, record.locked, record.created_at);
        manager.append(slug, `[daemon] Backup selesai · ${(size / 1048576).toFixed(1)} MiB`, 'daemon');
        audit.log({ appId: app.id, userId: user?.id, action: 'backup.create', detail: base });
        enforceRetention(app);
        resolve({ ...record, locked: !!record.locked, exists: true });
      });
    });
  }

  function enforceRetention(app) {
    // Batas per server (apps.backup_limit) menang; 0 = ikuti global panel.
    const perApp = Math.floor(Number(app?.backup_limit) || 0);
    const max = perApp > 0 ? perApp : Number(getSetting('max_backups', 5)) || 5;
    const rows = db
      .prepare('SELECT * FROM backups WHERE app_id = ? AND locked = 0 ORDER BY created_at DESC')
      .all(app.id);
    for (const row of rows.slice(max)) {
      remove(row.id, null, true).catch(() => {});
    }
  }

  async function restore(id, { restart = true, user } = {}) {
    const row = get(id);
    if (!fs.existsSync(row.file)) {
      const err = new Error('File backup hilang dari disk.');
      err.status = 410;
      throw err;
    }
    const app = db.prepare('SELECT * FROM apps WHERE id = ?').get(row.app_id);
    if (!app) throw new Error('Aplikasi tidak ditemukan.');
    const st = manager.states.get(app.slug);
    const wasRunning = !!(st && st.child);
    if (wasRunning) await manager.stop(app.slug, { force: true });
    manager.append(app.slug, `[daemon] Memulihkan backup ${row.name}…`, 'daemon');
    const target = path.join(appsDir, app.slug);
    // Pohon lama milik user np_<slug>: rmSync panel bisa gagal pada
    // subfolder yang ACL-nya termask — perbaiki ACL dulu, fallback sudo.
    sandbox?.grantPanelAccess(target, { recursive: true, withDefaults: false });
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {}
    if (fs.existsSync(target)) sandbox?.removeTree?.(target);
    ensureDir(target);
    await new Promise((resolve, reject) => {
      const child = spawn('tar', ['-xzf', row.file, '-C', appsDir], { stdio: ['ignore', 'pipe', 'pipe'] });
      let errText = '';
      child.stderr.on('data', (b) => (errText += b.toString()));
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code !== 0) return reject(new Error(`Ekstraksi gagal: ${errText}`));
        resolve();
      });
    });
    // Pohon hasil restore adalah pohon BARU buatan panel (ekstrak tar):
    // serahkan ke user aplikasi dan pasang ACL panel rekursif sekarang,
    // jangan menunggu provisioning start — cache ACL per-slug di proses
    // panel bisa menunjuk pohon lama yang sudah diganti.
    sandbox?.chownToAppUser?.(app.slug, target, { recursive: true });
    sandbox?.grantPanelAccess?.(target, { recursive: true, force: true });
    manager.append(app.slug, '[daemon] Restore selesai.', 'daemon');
    if (restart) await manager.start(app.slug).catch(() => {});
    audit.log({ appId: app.id, userId: user?.id, action: 'backup.restore', detail: row.name });
    return { ok: true };
  }

  async function remove(id, user, silent = false) {
    const row = get(id);
    if (row.locked) {
      const err = new Error('Backup terkunci. Buka kunci terlebih dahulu.');
      err.status = 400;
      throw err;
    }
    try {
      fs.rmSync(row.file, { force: true });
    } catch {}
    db.prepare('DELETE FROM backups WHERE id = ?').run(id);
    if (!silent) audit.log({ appId: row.app_id, userId: user?.id, action: 'backup.delete', detail: row.name });
  }

  function setLock(id, locked, user) {
    const row = get(id);
    db.prepare('UPDATE backups SET locked = ? WHERE id = ?').run(locked ? 1 : 0, id);
    audit.log({ appId: row.app_id, userId: user?.id, action: locked ? 'backup.lock' : 'backup.unlock', detail: row.name });
    return { ...row, locked: !!locked };
  }

  return { list, get, create, restore, remove, setLock, enforceRetention, dirFor };
}

module.exports = { createBackups };
