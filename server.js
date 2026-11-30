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
const { createRoutes, setGracefulExit } = require('./src/routes');
const { ensureDir } = require('./src/util');

const ROOT = __dirname;
const PORT = Number(process.env.PANEL_PORT || 7000);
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
function broadcast(event) {
  if (!wss) return;
  const payload = JSON.stringify(event);
  for (const client of wss.clients) {
    if (client.readyState === 1) {
      try {
        client.send(payload);
      } catch {}
    }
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
const manager = createProcessManager({
  db,
  dataDir: DATA_DIR,
  runtimes,
  broadcast,
  audit,
});
const stats = createStats({ db, dataDir: DATA_DIR, manager, broadcast });
const apps = createApps({
  db,
  dataDir: DATA_DIR,
  manager,
  runtimes,
  audit,
  getTunnelUrl: () => tunnel.getUrl(),
});
const files = createFiles({ appsDir: path.join(DATA_DIR, 'apps') });
const backups = createBackups({ db, dataDir: DATA_DIR, manager, audit, getSetting });
const schedules = createSchedules({ db, manager, backups, audit, getSetting, broadcast });
const auth = createAuth(db);
const proxy = createProxy({ db, auth });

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
  settingsHelpers,
  broadcast,
  dataDir: DATA_DIR,
  serverPath: path.join(ROOT, 'server.js'),
  getSetting,
  setSetting,
});

expressApp.use(express.static(PUBLIC_DIR, { index: false, maxAge: '1h' }));

expressApp.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

expressApp.get('/', (req, res) => {
  if (!req.user) return res.redirect('/login');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

expressApp.get('*', (req, res, next) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/s/')) return next();
  if (!req.user) return res.redirect('/login');
  if (path.extname(req.path)) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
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
wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  if ((req.url || '').startsWith('/s/')) {
    proxy.upgrade(req, socket, head);
    return;
  }
  if (!(req.url || '').startsWith('/ws')) {
    socket.destroy();
    return;
  }
  const user = auth.sessionUser(req);
  if (!user) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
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
    apps: manager.allStatus(),
    tunnel: tunnel.publicState(),
    stats: stats.snapshot(),
    at: Date.now(),
  };
  try {
    ws.send(JSON.stringify(hello));
  } catch {}
});

const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {}
  }
}, 30000);
heartbeat.unref?.();

let exiting = false;
function gracefulExit(code = 0) {
  if (exiting) return;
  exiting = true;
  console.log('\n[panel] Menghentikan panel…');
  try {
    clearInterval(heartbeat);
    stats.stop();
    schedules.stop();
    tunnel.stop();
    manager.shutdown();
    for (const ws of wss.clients) {
      try {
        ws.close(1001, 'Panel dimatikan');
      } catch {}
    }
    server.close();
  } catch (err) {
    console.error(err);
  }
  setTimeout(() => process.exit(code), 600);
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
  manager.startAll().catch((err) => console.error('[boot]', err.message));
  tunnel.autoStart();
});

// Pastikan folder publik ada agar pesan error jelas saat dev.
if (!fs.existsSync(PUBLIC_DIR)) {
  console.warn('[panel] Folder public/ belum ada.');
}
