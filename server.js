'use strict';
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
const express = require('express');
const { WebSocketServer } = require('ws');

const { openDb } = require('./src/db');
const { createAuth } = require('./src/auth');
const { createAudit } = require('./src/audit');
const { createRuntimes } = require('./src/runtimes');
const { createProcessManager } = require('./src/processes');
const { createStats } = require('./src/stats');
const { createApps } = require('./src/apps');
const { createFiles } = require('./src/files');
const { createBackups } = require('./src/backups');
const { createSchedules } = require('./src/schedules');
const { createProxy } = require('./src/proxy');
const { createTunnel } = require('./src/tunnel');
const { createPtyManager } = require('./src/pty');
const { createSandbox } = require('./src/sandbox');
const { createRoutes, setGracefulExit } = require('./src/routes');
const { ensureDir } = require('./src/util');

const ROOT = __dirname;
const PORT = Number(process.env.PANEL_PORT || process.env.PORT || 7000);
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');

ensureDir(DATA_DIR);
ensureDir(path.join(DATA_DIR, 'apps'));
ensureDir(path.join(DATA_DIR, 'logs'));
ensureDir(path.join(DATA_DIR, 'backups'));

const { db, getSetting, setSetting, allSettings } = openDb(DATA_DIR);

let wss = null;

// --- Visibilitas per pemilik/anggota untuk broadcast WebSocket ---
function visibleSlugs(user) {
  if (!user) return new Set();
  if (user.role === 'admin') return null; // semua
  return new Set(
    db
      .prepare(
        `SELECT a.slug FROM apps a LEFT JOIN app_members m ON m.app_id = a.id AND m.user_id = ?
         WHERE a.owner_id = ? OR m.user_id IS NOT NULL`
      )
      .all(user.id, user.id)
      .map((r) => r.slug)
  );
}
function canSeeSlug(user, slug) {
  if (!user || !slug) return false;
  if (user.role === 'admin') return true;
  const row = db.prepare('SELECT id, owner_id FROM apps WHERE slug = ?').get(slug);
  if (!row) return false;
  if (row.owner_id === user.id) return true;
  return !!db.prepare('SELECT 1 FROM app_members WHERE app_id = ? AND user_id = ?').get(row.id, user.id);
}
function canSeeAppId(user, appId) {
  if (!user || !appId) return false;
  if (user.role === 'admin') return true;
  const row = db.prepare('SELECT owner_id FROM apps WHERE id = ?').get(appId);
  if (!row) return false;
  if (row.owner_id === user.id) return true;
  return !!db.prepare('SELECT 1 FROM app_members WHERE app_id = ? AND user_id = ?').get(appId, user.id);
}
function pickBySlugs(obj, slugs) {
  if (!slugs) return obj || {};
  const out = {};
  for (const k of Object.keys(obj || {})) if (slugs.has(k)) out[k] = obj[k];
  return out;
}
function scopedSnapshot(user, snapshot) {
  const slugs = visibleSlugs(user);
  if (!slugs) return snapshot;
  return { ...snapshot, apps: pickBySlugs(snapshot.apps, slugs), history: pickBySlugs(snapshot.history, slugs) };
}
function eventForUser(event, user) {
  if (!user) return null;
  if (user.role === 'admin') return event;
  switch (event.type) {
    case 'log':
    case 'import':
      return canSeeSlug(user, event.slug) ? event : null;
    case 'app-status':
      return canSeeSlug(user, event.app?.slug) ? event : null;
    case 'audit': {
      const appId = event.entry?.app_id;
      if (!appId) return null;
      return canSeeAppId(user, appId) ? event : null;
    }
    case 'schedule-run': {
      const row = db
        .prepare('SELECT a.id AS app_id FROM schedules s JOIN apps a ON a.id = s.app_id WHERE s.id = ?')
        .get(event.id);
      return row && canSeeAppId(user, row.app_id) ? event : null;
    }
    case 'stats': {
      const slugs = visibleSlugs(user);
      return { ...event, apps: pickBySlugs(event.apps, slugs), sample: pickBySlugs(event.sample, slugs) };
    }
    default:
      return event;
  }
}
function broadcast(event) {
  if (!wss) return;
  for (const client of wss.clients) {
    if (client.readyState !== 1) continue;
    const ev = eventForUser(event, client.panelUser);
    if (!ev) continue;
    try {
      client.send(JSON.stringify(ev));
    } catch {}
  }
}

const audit = createAudit(db, (entry) => broadcast({ type: 'audit', entry }));
const runtimes = createRuntimes(DATA_DIR, (msg) => console.log(msg));
const tunnel = createTunnel({
  dataDir: DATA_DIR,
  port: PORT,
  broadcast,
  audit,
  getSetting,
  setSetting,
});
const sandbox = createSandbox({ getSetting, dataDir: DATA_DIR });
const manager = createProcessManager({
  db,
  dataDir: DATA_DIR,
  runtimes,
  broadcast,
  audit,
  getSetting,
  sandbox,
});
const stats = createStats({ db, dataDir: DATA_DIR, manager, broadcast });
const apps = createApps({
  db,
  dataDir: DATA_DIR,
  manager,
  runtimes,
  audit,
  getTunnelUrl: () => tunnel.getUrl(),
  getSetting,
  sandbox,
  broadcast,
});
const files = createFiles({ appsDir: path.join(DATA_DIR, 'apps'), sandbox });
const backups = createBackups({ db, dataDir: DATA_DIR, manager, audit, getSetting, sandbox });
const schedules = createSchedules({
  db,
  manager,
  backups,
  audit,
  getSetting,
  broadcast,
  sandbox,
  canAccess: (u, a, p) => apps.canAccess(u, a, p),
});
const auth = createAuth(db);
const proxy = createProxy({ db, auth });
const ptyManager = createPtyManager({
  db,
  dataDir: DATA_DIR,
  runtimes,
  audit,
  sandbox,
  canAccess: (u, a, p) => apps.canAccess(u, a, p),
});

// --- Masa aktif pembeli: suspend saat habis, purge aplikasi setelah masa tenggang ---
const DAY_MS = 86400000;
let enforcingAccounts = false;
async function enforceAccountLimits() {
  if (enforcingAccounts) return;
  enforcingAccounts = true;
  try {
    const now = Date.now();
    const graceMs = (Number(getSetting('grace_period_days', 7)) || 7) * DAY_MS;
    const expired = db
      .prepare("SELECT * FROM users WHERE role != 'admin' AND expires_at IS NOT NULL AND expires_at < ?")
      .all(now);
    for (const user of expired) {
      if (!user.suspended_at) {
        db.prepare('UPDATE users SET suspended_at = ? WHERE id = ?').run(now, user.id);
        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
        try {
          ptyManager.closeUserSessions(user.id);
        } catch {}
        const owned = db.prepare('SELECT slug FROM apps WHERE owner_id = ?').all(user.id);
        for (const a of owned) {
          try {
            manager.append(a.slug, '[daemon] Masa aktif pemilik telah habis. Aplikasi dihentikan.', 'daemon');
          } catch {}
          await manager.stop(a.slug).catch(() => {});
        }
        audit.log({
          userId: user.id,
          action: 'account.suspend',
          detail: `Masa aktif habis ${new Date(Number(user.expires_at)).toISOString()}`,
        });
        broadcast({ type: 'apps-changed' });
      }
      if (!user.purged_at && now > Number(user.expires_at) + graceMs) {
        const adminRow =
          db.prepare("SELECT id, username, name, role FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1").get() ||
          { id: user.id, role: 'admin' };
        const owned = db.prepare('SELECT slug FROM apps WHERE owner_id = ?').all(user.id);
        for (const a of owned) {
          await apps.remove(a.slug, adminRow).catch(() => {});
        }
        db.prepare('UPDATE users SET purged_at = ? WHERE id = ?').run(now, user.id);
        audit.log({
          userId: adminRow.id,
          action: 'account.purge',
          detail: `Data aplikasi ${user.username} dihapus setelah masa tenggang berakhir`,
        });
        broadcast({ type: 'apps-changed' });
      }
    }
  } catch (err) {
    console.error('[expiry]', err.message);
  } finally {
    enforcingAccounts = false;
  }
}
const accountTimer = setInterval(() => {
  enforceAccountLimits().catch(() => {});
}, 20000);
accountTimer.unref?.();

function publicSettings() {
  const all = allSettings();
  delete all.tunnel_url;
  return all;
}
const settingsHelpers = { publicSettings };

const expressApp = express();
expressApp.disable('x-powered-by');
expressApp.set('trust proxy', true);
expressApp.use(express.json({ limit: '12mb' }));
expressApp.use(express.urlencoded({ extended: false, limit: '2mb' }));
expressApp.use(auth.attach);
expressApp.use(proxy.middleware);

createRoutes({
  app: expressApp,
  db,
  auth,
  audit,
  apps,
  manager,
  files,
  backups,
  schedules,
  stats,
  tunnel,
  runtimes,
  ptyManager,
  sandbox,
  settingsHelpers,
  broadcast,
  dataDir: DATA_DIR,
  serverPath: path.join(ROOT, 'server.js'),
  getSetting,
  setSetting,
});

expressApp.get('/vendor/xterm/xterm.css', (_req, res) => {
  res.sendFile(path.join(ROOT, 'node_modules', '@xterm', 'xterm', 'css', 'xterm.css'));
});
expressApp.get('/vendor/xterm/xterm.mjs', (_req, res) => {
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'node_modules', '@xterm', 'xterm', 'lib', 'xterm.mjs'));
});
expressApp.get('/vendor/xterm/addon-fit.mjs', (_req, res) => {
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'node_modules', '@xterm', 'addon-fit', 'lib', 'addon-fit.mjs'));
});

expressApp.use(express.static(PUBLIC_DIR, { index: false, maxAge: '1h' }));

// Preview link sosial media (OpenGraph/Twitter): URL gambar absolut mengikuti
// host yang dipakai pengakses (ts.net, tunnel, localhost), judul mengikuti
// nama panel yang diatur admin.
function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function sendHtmlWithPreview(req, res, file) {
  fs.readFile(file, 'utf8', (err, html) => {
    if (err) return res.sendFile(file);
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.get('host') || 'localhost').split(',')[0].trim();
    const origin = `${proto}://${host}`;
    const panelName = escapeAttr(getSetting('panel_name', 'NodePanel') || 'NodePanel');
    const out = html
      .replaceAll('__PANEL_NAME__', panelName)
      .replaceAll('__OG_URL__', escapeAttr(`${origin}/`))
      .replaceAll('__OG_IMAGE_URL__', escapeAttr(`${origin}/og-image.png`));
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300');
    res.send(out);
  });
}

expressApp.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  sendHtmlWithPreview(req, res, path.join(PUBLIC_DIR, 'login.html'));
});

expressApp.get('/', (req, res) => {
  if (!req.user) return res.redirect('/login');
  sendHtmlWithPreview(req, res, path.join(PUBLIC_DIR, 'index.html'));
});

expressApp.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/s/')) return next();
  if (!req.user) return res.redirect('/login');
  if (path.extname(req.path)) return next();
  sendHtmlWithPreview(req, res, path.join(PUBLIC_DIR, 'index.html'));
});

expressApp.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
  res.status(404).send('Tidak ditemukan');
});

// eslint-disable-next-line no-unused-vars
expressApp.use((err, req, res, next) => {
  const status = err.status || 500;
  if (status >= 500) console.error('[error]', err);
  if (req.path.startsWith('/api/')) {
    return res.status(status).json({ error: err.message || 'Terjadi kesalahan pada server.' });
  }
  res.status(status).send(err.message || 'Terjadi kesalahan.');
});

const server = http.createServer(expressApp);
const WS_MAX_PAYLOAD = 1024 * 1024;
wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });
const ptyWss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });

function isSameOrigin(req) {
  const origin = req.headers.origin;
  // Klien non-browser (CLI/ws) biasanya tidak mengirim Origin.
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const host = String(req.headers.host || '').trim();
    const forwardedHost = String(req.headers['x-forwarded-host'] || '')
      .split(',')[0]
      .trim();
    return [host, forwardedHost].filter(Boolean).includes(parsed.host);
  } catch {
    return false;
  }
}

function rejectUpgrade(socket, code, reason) {
  socket.write(`HTTP/1.1 ${code} ${reason}\r\n\r\n`);
  socket.destroy();
}

server.on('upgrade', (req, socket, head) => {
  if ((req.url || '').startsWith('/s/')) {
    proxy.upgrade(req, socket, head);
    return;
  }
  if ((req.url || '').startsWith('/ws/pty')) {
    if (!isSameOrigin(req)) {
      rejectUpgrade(socket, 403, 'Forbidden');
      return;
    }
    const user = auth.sessionUser(req);
    if (!user) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    let scope = 'app';
    let slug = '';
    let cols = 80;
    let rows = 24;
    try {
      const urlObj = new URL(req.url, 'http://localhost');
      scope = urlObj.searchParams.get('scope') || 'app';
      slug = urlObj.searchParams.get('slug') || '';
      cols = Number(urlObj.searchParams.get('cols') || 80);
      rows = Number(urlObj.searchParams.get('rows') || 24);
      ptyManager.resolveContext({ scope, slug, user });
    } catch (err) {
      const code = err.status || 400;
      const reason = code === 403 ? 'Forbidden' : code === 404 ? 'Not Found' : 'Bad Request';
      socket.write(`HTTP/1.1 ${code} ${reason}\r\n\r\n`);
      socket.destroy();
      return;
    }
    ptyWss.handleUpgrade(req, socket, head, (ws) => {
      ptyWss.emit('connection', ws, req, { user, scope, slug, cols, rows });
    });
    return;
  }
  if (!(req.url || '').startsWith('/ws')) {
    socket.destroy();
    return;
  }
  if (!isSameOrigin(req)) {
    rejectUpgrade(socket, 403, 'Forbidden');
    return;
  }
  const user = auth.sessionUser(req);
  if (!user) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    ws.panelUser = user;
    wss.emit('connection', ws, req);
  });
});

ptyWss.on('connection', (ws, _req, opts) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  let session;
  let cleaned = false;
  let offData = null;
  let offExit = null;

  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      offData?.();
    } catch {}
    try {
      offExit?.();
    } catch {}
    try {
      session?.kill();
    } catch {}
  };

  try {
    session = ptyManager.open(opts);
  } catch (err) {
    try {
      ws.send(JSON.stringify({ type: 'error', message: err.message }));
    } catch {}
    ws.close(1011, String(err.message || 'Gagal membuka terminal').slice(0, 120));
    return;
  }

  try {
    ws.send(
      JSON.stringify({
        type: 'ready',
        id: session.id,
        engine: session.engine,
        shell: session.shell,
        cwd: session.cwd,
        cols: session.cols,
        rows: session.rows,
      })
    );
  } catch {}

  // Buffer awal di PTY akan dikirim saat listener ini terpasang, sehingga
  // prompt shell tidak hilang bila sudah keluar sebelum handler siap.
  offData = session.onData((buf) => {
    if (ws.readyState === 1) {
      try {
        ws.send(buf);
      } catch {}
    }
  });
  offExit = session.onExit(({ code, signal, error }) => {
    if (ws.readyState === 1) {
      try {
        ws.send(
          JSON.stringify({
            type: 'exit',
            code,
            signal,
            error,
            reason: session.idleKilled ? 'idle' : undefined,
          })
        );
      } catch {}
      try {
        ws.close(1000, 'Proses selesai');
      } catch {}
    }
  });

  ws.on('message', (raw, isBinary) => {
    if (cleaned) return;
    try {
      if (isBinary) {
        session.write(raw);
        return;
      }
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'input' && typeof msg.data === 'string') {
        session.write(msg.data);
      } else if (msg.type === 'resize') {
        session.resize(msg.cols, msg.rows);
      } else if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', t: Date.now() }));
      }
    } catch {}
  });

  ws.on('close', cleanup);
  ws.on('error', cleanup);
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('message', (buf) => {
    try {
      const msg = JSON.parse(buf.toString());
      if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', t: Date.now() }));
    } catch {}
  });
  const hello = {
    type: 'hello',
    apps: pickBySlugs(manager.allStatus(), visibleSlugs(ws.panelUser)),
    tunnel: tunnel.publicState(),
    stats: scopedSnapshot(ws.panelUser, stats.snapshot()),
    at: Date.now(),
  };
  try {
    ws.send(JSON.stringify(hello));
  } catch {}
});

const heartbeat = setInterval(() => {
  for (const client of [...wss.clients, ...ptyWss.clients]) {
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    try {
      client.ping();
    } catch {}
  }
}, 30000);
heartbeat.unref?.();

let exiting = false;
async function gracefulExit(code = 0) {
  if (exiting) return;
  exiting = true;
  console.log('\n[panel] Menghentikan panel…');
  // Pengaman: paksa exit bila shutdown macet melebihi anggaran waktu.
  const forceTimer = setTimeout(() => process.exit(code), 9000);
  try {
    clearInterval(heartbeat);
    clearInterval(accountTimer);
    stats.stop();
    schedules.stop();
    tunnel.stop();
    ptyManager.shutdown();
    // TUNGGU proses aplikasi benar-benar berhenti (termasuk scope systemd
    // mereka) — exit sebelum itu meninggalkan proses yatim. Dibatasi 5 dtk;
    // forceTimer di atas menjadi pengaman terakhir.
    await Promise.race([
      manager.shutdown(),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]).catch(() => {});
    for (const client of [...wss.clients, ...ptyWss.clients]) {
      try {
        client.close(1001, 'Panel dimatikan');
      } catch {}
    }
    server.close();
  } catch (err) {
    console.error(err);
  }
  clearTimeout(forceTimer);
  process.exit(code);
}
setGracefulExit(gracefulExit);

process.on('SIGINT', () => gracefulExit(0));
process.on('SIGTERM', () => gracefulExit(0));
process.on('uncaughtException', (err) => {
  console.error('[uncaught]', err);
});
process.on('unhandledRejection', (err) => {
  console.error('[unhandled]', err);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log('');
  console.log('  NodePanel siap');
  console.log(`  ➜ Panel      : http://localhost:${PORT}`);
  console.log(`  ➜ Login      : admin / admin  (segera ganti kata sandi)`);
  console.log(`  ➜ Data       : ${DATA_DIR}`);
  console.log('');
  stats.start();
  schedules.start();
  (async () => {
    await enforceAccountLimits();
    await manager.startAll();
  })().catch((err) => console.error('[boot]', err.message));
  tunnel.autoStart();
});

// Pastikan folder publik ada agar pesan error jelas saat dev.
if (!fs.existsSync(PUBLIC_DIR)) {
  console.warn('[panel] Folder public/ belum ada.');
}
