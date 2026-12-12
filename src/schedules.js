'use strict';
const cron = require('node-cron');
const { spawn } = require('node:child_process');
const { randomId } = require('./util');

const KINDS = {
  restart: 'Restart aplikasi',
  start: 'Mulai aplikasi',
  stop: 'Hentikan aplikasi',
  backup: 'Buat backup',
  clearlog: 'Bersihkan log',
  command: 'Perintah kustom',
};

function createSchedules({ db, manager, backups, audit, getSetting, broadcast, sandbox, canAccess: canAccessExternal }) {
  const jobs = new Map();
  let ticker = null;

  function loadApp(appId) {
    return db.prepare('SELECT * FROM apps WHERE id = ?').get(appId);
  }

  function canAccess(user, app, perm = 'schedules') {
    if (!app) return false;
    if (canAccessExternal) return canAccessExternal(user, app, perm);
    if (!user || user.role === 'admin' || app.owner_id === user.id) return true;
    return false;
  }

  function assertAccess(user, app, perm = 'schedules') {
    if (app && user && !canAccess(user, app, perm)) {
      const err = new Error('Aplikasi tidak ditemukan.');
      err.status = 404;
      throw err;
    }
  }

  function ownerExpired(app) {
    if (!app?.owner_id) return false;
    const u = db.prepare('SELECT role, expires_at FROM users WHERE id = ?').get(app.owner_id);
    return !!(u && u.role !== 'admin' && u.expires_at && Number(u.expires_at) < Date.now());
  }

  function list(appId = null, user = null) {
    let rows;
    if (appId) {
      if (user && user.role !== 'admin') {
        const app = loadApp(appId);
        if (!canAccess(user, app)) return [];
      }
      rows = db.prepare('SELECT * FROM schedules WHERE app_id = ? ORDER BY created_at ASC').all(appId);
    } else if (user && user.role !== 'admin') {
      rows = db
        .prepare(
          'SELECT s.*, a.name AS app_name, a.slug AS app_slug, a.owner_id AS app_owner_id FROM schedules s JOIN apps a ON a.id = s.app_id ORDER BY s.created_at ASC'
        )
        .all()
        .filter((r) => canAccess(user, { id: r.app_id, owner_id: r.app_owner_id }, 'schedules'));
    } else {
      rows = db
        .prepare(
          'SELECT s.*, a.name AS app_name, a.slug AS app_slug FROM schedules s JOIN apps a ON a.id = s.app_id ORDER BY s.created_at ASC'
        )
        .all();
    }
    return rows.map((r) => ({ ...r, enabled: !!r.enabled }));
  }

  async function run(id, { manual = false, user } = {}) {
    const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id);
    if (!row) throw new Error('Jadwal tidak ditemukan.');
    const app = loadApp(row.app_id);
    if (!app) throw new Error('Aplikasi tidak ditemukan.');
    assertAccess(user, app);
    let status = 'ok';
    try {
      if (ownerExpired(app)) {
        status = 'skipped: masa aktif pemilik habis';
      } else switch (row.kind) {
        case 'restart': {
          manager.append(app.slug, `[daemon] Jadwal "${row.name}" menjalankan restart…`, 'daemon');
          const r = await manager.restart(app.slug);
          if (r && r.blocked) status = `blocked: dependensi belum terinstall (${(r.missingDependencies || []).join(', ')})`;
          break;
        }
        case 'start': {
          const r = await manager.start(app.slug);
          if (r && r.blocked) status = `blocked: dependensi belum terinstall (${(r.missingDependencies || []).join(', ')})`;
          break;
        }
        case 'stop':
          await manager.stop(app.slug);
          break;
        case 'backup':
          await backups.create(app, { name: `auto-${row.name}`, user });
          break;
        case 'clearlog':
          manager.clearLogs(app.slug);
          break;
        case 'command':
          await new Promise((resolve, reject) => {
            const jobEnv = { ...process.env, HOME: manager.appRoot(app.slug) };
            const wrapped = sandbox
              ? sandbox.wrapShell({ app, command: row.payload, env: jobEnv, appRoot: manager.appRoot(app.slug), uniqueUnit: true })
              : { file: '/bin/sh', args: ['-c', row.payload] };
            manager.append(app.slug, `[job] ${row.name}: sandbox ${wrapped.note || 'nonaktif'}`, 'job');
            const child = spawn(wrapped.file, wrapped.args, { cwd: manager.appRoot(app.slug), env: jobEnv });
            let out = '';
            child.stdout.on('data', (b) => (out += b.toString()));
            child.stderr.on('data', (b) => (out += b.toString()));
            child.on('error', reject);
            child.on('exit', (code) => {
              manager.append(app.slug, `[job] ${row.name}: ${out.trim() || `selesai (${code})`}`, 'job');
              code === 0 ? resolve() : reject(new Error(`Perintah keluar dengan kode ${code}`));
            });
          });
          break;
        default:
          throw new Error('Jenis jadwal tidak dikenal.');
      }
    } catch (err) {
      status = `error: ${err.message}`;
      manager.append(app.slug, `[job] ${row.name} gagal: ${err.message}`, 'job');
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE schedules SET last_run = ?, last_status = ? WHERE id = ?').run(now, status, id);
    audit.log({
      appId: app.id,
      userId: user?.id,
      action: manual ? 'schedule.run' : 'schedule.fire',
      detail: `${row.name} → ${status}`,
    });
    broadcast({ type: 'schedule-run', id, status, at: now });
    return { status, at: now };
  }

  function register(row) {
    if (jobs.has(row.id)) {
      jobs.get(row.id).stop();
      jobs.delete(row.id);
    }
    if (!row.enabled) return;
    if (!cron.validate(row.cron)) return;
    const job = cron.schedule(
      row.cron,
      () => {
        run(row.id).catch((err) => {
          console.error('[schedule]', err.message);
        });
      },
      { timezone: getSetting('timezone', 'Asia/Jakarta') }
    );
    jobs.set(row.id, job);
  }

  function reload() {
    for (const job of jobs.values()) job.stop();
    jobs.clear();
    for (const row of list()) register(row);
  }

  function create({ app_id, name, kind, cron: expr, payload = '', enabled = true }, user) {
    const app = loadApp(app_id);
    if (!app) {
      const err = new Error('Aplikasi tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    assertAccess(user, app);
    if (!KINDS[kind]) {
      const err = new Error('Jenis jadwal tidak dikenal.');
      err.status = 400;
      throw err;
    }
    if (!cron.validate(expr)) {
      const err = new Error('Ekspresi cron tidak valid (contoh: "0 4 * * *").');
      err.status = 400;
      throw err;
    }
    if (kind === 'command' && !String(payload).trim()) {
      const err = new Error('Perintah kustom tidak boleh kosong.');
      err.status = 400;
      throw err;
    }
    const row = {
      id: randomId(),
      app_id,
      name: String(name || KINDS[kind]).trim(),
      kind,
      cron: String(expr).trim(),
      payload: String(payload || ''),
      enabled: enabled ? 1 : 0,
      created_at: new Date().toISOString(),
    };
    db.prepare(
      'INSERT INTO schedules (id, app_id, name, kind, cron, payload, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(row.id, row.app_id, row.name, row.kind, row.cron, row.payload, row.enabled, row.created_at);
    const fresh = db.prepare('SELECT * FROM schedules WHERE id = ?').get(row.id);
    register({ ...fresh, enabled: !!fresh.enabled });
    audit.log({ appId: app_id, userId: user?.id, action: 'schedule.create', detail: row.name });
    return { ...fresh, enabled: !!fresh.enabled };
  }

  function update(id, patch, user) {
    const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id);
    if (!row) {
      const err = new Error('Jadwal tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    assertAccess(user, loadApp(row.app_id));
    const name = patch.name !== undefined ? String(patch.name).trim() : row.name;
    const expr = patch.cron !== undefined ? String(patch.cron).trim() : row.cron;
    if (!cron.validate(expr)) {
      const err = new Error('Ekspresi cron tidak valid.');
      err.status = 400;
      throw err;
    }
    const enabled = patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : row.enabled;
    const payload = patch.payload !== undefined ? String(patch.payload) : row.payload;
    db.prepare('UPDATE schedules SET name = ?, cron = ?, enabled = ?, payload = ? WHERE id = ?').run(
      name,
      expr,
      enabled,
      payload,
      id
    );
    const fresh = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id);
    register({ ...fresh, enabled: !!fresh.enabled });
    audit.log({ appId: row.app_id, userId: user?.id, action: 'schedule.update', detail: name });
    return { ...fresh, enabled: !!fresh.enabled };
  }

  function remove(id, user) {
    const row = db.prepare('SELECT * FROM schedules WHERE id = ?').get(id);
    if (!row) return;
    assertAccess(user, loadApp(row.app_id));
    if (jobs.has(id)) {
      jobs.get(id).stop();
      jobs.delete(id);
    }
    db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
    audit.log({ appId: row.app_id, userId: user?.id, action: 'schedule.delete', detail: row.name });
  }

  function start() {
    reload();
    // Tandai jadwal yang terlewat saat panel mati.
    ticker = setInterval(() => {
      db.prepare("UPDATE schedules SET last_status = 'menunggu' WHERE last_status IS NULL").run();
    }, 60000);
    ticker.unref?.();
  }

  function stop() {
    for (const job of jobs.values()) job.stop();
    jobs.clear();
    if (ticker) clearInterval(ticker);
  }

  return { KINDS, list, create, update, remove, run, reload, start, stop };
}

module.exports = { createSchedules, SCHEDULE_KINDS: KINDS };
