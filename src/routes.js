'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const busboy = require('busboy');
const QRCode = require('qrcode');
const { safeJoin, isPortFree, randomId } = require('./util');
const { TEMPLATES } = require('./templates');
const { createArchive } = require('./archive');
const { normalizeCpu, normalizeMiB, normalizeSwap, normalizePids, normalizeIoWeight } = require('./resources');

// Validasi nilai default resource panel (Pengaturan → default_*_limit).
const DEFAULT_RESOURCE_NORMALIZERS = {
  default_cpu_limit: normalizeCpu,
  default_mem_limit: (v) => normalizeMiB(v, 'Memori'),
  default_disk_limit: (v) => normalizeMiB(v, 'Disk'),
  default_swap_limit: normalizeSwap,
  default_pids_limit: normalizePids,
  default_io_weight: normalizeIoWeight,
};

function createRoutes(ctx) {
  const {
    app,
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
    dataDir,
    serverPath,
    getSetting,
    setSetting,
  } = ctx;

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  // Statistik hanya untuk aplikasi yang boleh dilihat pengguna ini.
  function scopedStats(user, snapshot, knownSlugs = null) {
    if (!user || user.role === 'admin') return snapshot;
    const slugs = new Set(
      (knownSlugs || apps.list(user).map((a) => a.slug)).map((s) => (typeof s === 'string' ? s : s.slug))
    );
    const pick = (obj) => {
      const out = {};
      for (const k of Object.keys(obj || {})) if (slugs.has(k)) out[k] = obj[k];
      return out;
    };
    return { ...snapshot, apps: pick(snapshot.apps), history: pick(snapshot.history) };
  }

  // Otorisasi untuk endpoint backup global (/api/backups/:id/...).
  function requireBackupAccess(id, user) {
    const row = backups.get(id);
    const appRow = db.prepare('SELECT * FROM apps WHERE id = ?').get(row.app_id);
    if (!appRow) {
      const err = new Error('Backup tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    if (user) apps.requireApp(appRow.slug, user, 'backups');
    return row;
  }

  const archive = createArchive({ dataDir, getSetting, sandbox });
  archive.cleanupTmp(0);

  // Arsip yang sudah diunggah untuk wizard import (berlaku 15 menit).
  const importTokens = new Map();
  const importLocks = new Set();
  const tokenTtl = 15 * 60 * 1000;
  const tokenTimer = setInterval(() => {
    const now = Date.now();
    for (const [token, entry] of importTokens) {
      if (now - entry.createdAt > tokenTtl) {
        importTokens.delete(token);
        archive.cleanupFile(entry.file);
      }
    }
  }, 60 * 1000);
  tokenTimer.unref?.();

  function withImportLock(key, fn) {
    if (importLocks.has(key)) {
      const err = new Error('Import lain sedang berjalan untuk server ini.');
      err.status = 409;
      throw err;
    }
    importLocks.add(key);
    return Promise.resolve()
      .then(fn)
      .finally(() => importLocks.delete(key));
  }

  function takeToken(token, user) {
    const entry = importTokens.get(String(token || ''));
    if (!entry) {
      const err = new Error('Sesi upload kedaluwarsa. Unggah ulang arsipnya.');
      err.status = 410;
      throw err;
    }
    if (entry.userId && user?.id && entry.userId !== user.id) {
      const err = new Error('Arsip ini bukan milik sesi Anda.');
      err.status = 403;
      throw err;
    }
    importTokens.delete(String(token));
    if (Date.now() - entry.createdAt > tokenTtl) {
      archive.cleanupFile(entry.file);
      const err = new Error('Sesi upload kedaluwarsa. Unggah ulang arsipnya.');
      err.status = 410;
      throw err;
    }
    return entry;
  }

  function importOptions(info, fields = {}) {
    const pkg = info.package && !info.package.invalid ? info.package : null;
    const stripRoot =
      fields.strip_root === undefined ? !!info.stripRoot : String(fields.strip_root) !== '0' && fields.strip_root !== false;
    const excludeNodeModules =
      fields.exclude_node_modules === undefined
        ? true
        : String(fields.exclude_node_modules) !== '0' && fields.exclude_node_modules !== false;
    return { pkg, stripRoot, excludeNodeModules };
  }

  function flag(value, fallback = true) {
    if (value === undefined || value === null || value === '') return fallback;
    return !(value === false || value === '0' || value === 0);
  }

  function quoteArg(value) {
    const text = String(value || '');
    if (/^[\w./@-]+$/.test(text)) return text;
    return `'${text.replace(/'/g, `'\\''`)}'`;
  }

  async function extractIntoApp({
    appData,
    file,
    info,
    dest,
    mode = 'merge',
    stripRoot = true,
    excludeNodeModules = true,
    user,
    backup = false,
    restart,
  }) {
    const slug = appData.slug;
    const wasRunning = !!(manager.states.get(slug)?.child);
    let backupRecord = null;
    if (backup) {
      backupRecord = await backups.create(appData, {
        name: `pre-import-${new Date().toISOString().replace(/[:.]/g, '').slice(0, 15)}`,
        user,
      });
    }
    manager.status(slug);
    manager.append(slug, `[import] Mengekstrak ${info.entries} entri ke ${dest}…`, 'daemon');
    if (wasRunning) await manager.stop(slug, { force: true });
    let stats;
    try {
      stats = await archive.extract(file, {
        info,
        dest,
        mode,
        stripRoot,
        excludeNodeModules,
        onProgress: (stage) => broadcast({ type: 'import', slug, stage }),
      });
    } catch (err) {
      manager.append(slug, `[import] Gagal: ${err.message}`, 'daemon');
      if (wasRunning) await manager.start(slug).catch(() => {});
      throw err;
    }
    const shouldRestart = restart === undefined ? wasRunning : !!restart;
    let restarted = false;
    if (shouldRestart) {
      await manager.start(slug).catch(() => {});
      restarted = !!(manager.states.get(slug)?.child);
    }
    manager.append(
      slug,
      `[import] Selesai · ${stats.files} file · ${(stats.bytes / 1048576).toFixed(1)} MiB${
        stats.overwritten ? ` · ${stats.overwritten} file ditimpa` : ''
      }`,
      'daemon'
    );
    return { stats, backup: backupRecord, restarted };
  }

  // ---------- Auth ----------
  app.post(
    '/api/auth/login',
    wrap(async (req, res) => {
      const { username, password, totp, code } = req.body || {};
      try {
        const result = auth.login(req, username, password, totp || code || '');
        if (result.requires2fa) {
          audit.log({ userId: result.user.id, action: 'auth.2fa.required', detail: result.user.username });
          return res.json({ requires2fa: true, user: result.user });
        }
        res.setHeader('Set-Cookie', result.cookie);
        audit.log({ userId: result.user.id, action: 'auth.login', detail: result.user.username });
        res.json({ user: result.user });
      } catch (err) {
        audit.log({ action: 'auth.failed', detail: String(username || '').slice(0, 40) });
        res.status(err.status || 401).json({ error: err.message });
      }
    })
  );

  // ---------- Health (publik, untuk tunnel/monitoring) ----------
  app.get('/api/health', (req, res) => {
    res.json({ ok: true, name: getSetting('panel_name', 'NodePanel'), time: new Date().toISOString() });
  });

  // Semua endpoint di bawah ini wajib login + token CSRF.
  app.use('/api', auth.requireAuth);
  app.use('/api', auth.requireCsrf);

  app.post('/api/auth/logout', (req, res) => {
    if (req.user) audit.log({ userId: req.user.id, action: 'auth.logout', detail: req.user.username });
    res.setHeader('Set-Cookie', auth.logout(req));
    res.json({ ok: true });
  });

  app.get('/api/me', (req, res) => {
    // Ringkasan akun sendiri untuk modal detail akun di sidebar. Semua
    // dihitung dari req.user.id — tidak ada parameter user lain.
    const accountRow = db.prepare('SELECT created_at FROM users WHERE id = ?').get(req.user.id);
    const sessionsActive = req.user.apiKey
      ? 0
      : db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ?').get(req.user.id, Date.now()).n;
    res.json({
      user: {
        ...req.user,
        created_at: accountRow?.created_at || null,
        totp_enabled: auth.totpStatus(req.user.id).enabled,
      },
      account: {
        sessions_active: sessionsActive,
        session_expires_at: req.user.session_expires_at || null,
        via_api_key: !!req.user.apiKey,
      },
      csrf: req.user.csrf,
      settings: settingsHelpers.publicSettings(),
      tunnel: tunnel.publicState(),
      stats: scopedStats(req.user, stats.snapshot()),
      nodes: db.prepare('SELECT * FROM nodes').all(),
      versions: runtimes.SUPPORTED,
      installed: runtimes.installedList(),
      kinds: schedules.KINDS,
    });
  });

  app.post(
    '/api/account/password',
    wrap(async (req, res) => {
      const { oldPassword, newPassword } = req.body || {};
      auth.changePassword(req.user.id, oldPassword, newPassword);
      audit.log({ userId: req.user.id, action: 'account.password', detail: req.user.username });
      res.json({ ok: true });
    })
  );

  // ---------- 2FA (TOTP) & API key akun ----------
  app.get('/api/account/2fa', (req, res) => {
    res.json({ ...auth.totpStatus(req.user.id), via_api_key: !!req.user.apiKey });
  });

  app.post(
    '/api/account/2fa/setup',
    wrap(async (req, res) => {
      if (req.user.apiKey) return res.status(403).json({ error: 'Pengaturan 2FA harus melalui sesi login.' });
      const setup = auth.setupTotp(req.user.id);
      let qr = '';
      try {
        qr = await QRCode.toDataURL(setup.otpauth_url, { width: 260, margin: 1 });
      } catch {}
      audit.log({ userId: req.user.id, action: 'account.2fa.setup', detail: req.user.username });
      res.json({ ...setup, qr });
    })
  );

  app.post(
    '/api/account/2fa/confirm',
    wrap(async (req, res) => {
      if (req.user.apiKey) return res.status(403).json({ error: 'Pengaturan 2FA harus melalui sesi login.' });
      const { code } = req.body || {};
      auth.confirmTotp(req.user.id, code);
      audit.log({ userId: req.user.id, action: 'account.2fa.enable', detail: req.user.username });
      res.json({ enabled: true });
    })
  );

  app.post(
    '/api/account/2fa/disable',
    wrap(async (req, res) => {
      if (req.user.apiKey) return res.status(403).json({ error: 'Pengaturan 2FA harus melalui sesi login.' });
      const { code, password } = req.body || {};
      auth.disableTotp(req.user.id, { code, password });
      audit.log({ userId: req.user.id, action: 'account.2fa.disable', detail: req.user.username });
      res.json({ enabled: false });
    })
  );

  app.get('/api/account/api-keys', (req, res) => {
    res.json({ keys: auth.listApiKeys(req.user.id) });
  });

  app.post(
    '/api/account/api-keys',
    wrap(async (req, res) => {
      if (req.user.apiKey) return res.status(403).json({ error: 'API key tidak dapat membuat API key lain.' });
      const { name } = req.body || {};
      const created = auth.createApiKey(req.user.id, name);
      audit.log({ userId: req.user.id, action: 'account.apikey.create', detail: created.key.name });
      res.status(201).json(created);
    })
  );

  app.delete(
    '/api/account/api-keys/:id',
    wrap(async (req, res) => {
      if (req.user.apiKey) return res.status(403).json({ error: 'API key tidak dapat mencabut key lewat API.' });
      auth.deleteApiKey(req.user.id, req.params.id);
      audit.log({ userId: req.user.id, action: 'account.apikey.revoke', detail: req.params.id });
      res.json({ ok: true });
    })
  );

  // ---------- Settings / sistem ----------
  app.get('/api/settings', (req, res) => {
    res.json({
      settings: settingsHelpers.publicSettings(),
      tunnel: tunnel.publicState(),
      system: systemInfo(),
      versions: runtimes.SUPPORTED,
      installed: runtimes.installedList(),
    });
  });

  app.patch(
    '/api/settings',
    auth.requireAdmin,
    wrap(async (req, res) => {
      const allowed = [
        'panel_name',
        'timezone',
        'tunnel_auto',
        'backup_retention',
        'max_backups',
        'max_upload_mb',
        'max_zip_mb',
        'max_zip_entries',
        'max_extract_mb',
        'default_node',
        'max_apps_per_user',
        'grace_period_days',
        'default_expiry_days',
        'max_log_mb',
        'cgroup_enforcement',
        'app_unix_isolation',
        'default_cpu_limit',
        'default_mem_limit',
        'default_disk_limit',
        'default_swap_limit',
        'default_pids_limit',
        'default_io_weight',
      ];
      // Validasi default resource di muka (0 = unlimited sesuai konvensi field).
      for (const key of Object.keys(DEFAULT_RESOURCE_NORMALIZERS)) {
        if (req.body[key] !== undefined) req.body[key] = DEFAULT_RESOURCE_NORMALIZERS[key](req.body[key]);
      }
      for (const key of allowed) {
        if (req.body[key] === undefined) continue;
        let value = req.body[key];
        if (['backup_retention', 'max_backups', 'max_upload_mb', 'max_zip_mb', 'max_zip_entries', 'max_extract_mb', 'max_apps_per_user', 'grace_period_days', 'default_expiry_days', 'max_log_mb'].includes(key)) {
          value = Math.max(1, Number(value) || 1);
        }
        if (key === 'timezone') {
          try {
            new Intl.DateTimeFormat('id-ID', { timeZone: value });
          } catch {
            continue;
          }
        }
        if (key === 'default_node' && !runtimes.SUPPORTED.includes(String(value))) continue;
        setSetting(key, value);
      }
      if (req.body.panel_name) setSetting('panel_name', String(req.body.panel_name).slice(0, 40));
      audit.log({ userId: req.user.id, action: 'settings.update', detail: Object.keys(req.body).join(', ') });
      broadcast({ type: 'settings', settings: settingsHelpers.publicSettings() });
      res.json({ settings: settingsHelpers.publicSettings() });
    })
  );

  app.get('/api/system', auth.requireAdmin, (req, res) => res.json(systemInfo()));

  app.post(
    '/api/system/restart',
    auth.requireAdmin,
    wrap(async (req, res) => {
      audit.log({ userId: req.user.id, action: 'system.restart', detail: 'Panel' });
      res.json({ ok: true });
      setTimeout(() => {
        try {
          const child = spawn(
            '/bin/sh',
            ['-c', 'sleep 1; exec "$0" "$1"', process.execPath, serverPath],
            { cwd: path.dirname(serverPath), env: process.env, detached: true, stdio: 'ignore' }
          );
          child.unref();
        } catch {}
        gracefulExit();
      }, 250);
    })
  );

  app.post(
    '/api/system/audit/clear',
    auth.requireAdmin,
    wrap(async (req, res) => {
      audit.clear();
      audit.log({ userId: req.user.id, action: 'audit.clear', detail: 'Semua aktivitas dibersihkan' });
      res.json({ ok: true });
    })
  );

  // ---------- Tunnel ----------
  app.get('/api/tunnel', (req, res) => res.json(tunnel.publicState()));
  app.post(
    '/api/tunnel/:action(start|stop|restart)',
    wrap(async (req, res) => {
      const action = req.params.action;
      if (action === 'start') await tunnel.start({ manual: true });
      else if (action === 'stop') tunnel.stop({ manual: true });
      else tunnel.restart();
      res.json(tunnel.publicState());
    })
  );

  // ---------- Aplikasi ----------
  app.get(
    '/api/apps',
    wrap(async (req, res) => {
      const list = apps.list(req.user);
      res.json({ apps: list, stats: scopedStats(req.user, stats.snapshot(), list), tunnel: tunnel.publicState() });
    })
  );

  app.post(
    '/api/apps',
    wrap(async (req, res) => {
      const created = await apps.create(req.body || {}, req.user);
      setSetting('onboarded', true);
      broadcast({ type: 'apps-changed' });
      res.status(201).json({ app: created });
    })
  );

  app.get(
    '/api/apps/:slug',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user);
      res.json({
        app: appData,
        backups: backups.list(appData),
        schedules: schedules.list(appData.id),
        files: files.list(req.params.slug, req.query.path || ''),
        activity: audit.list({ appId: appData.id, limit: 40 }),
        stats: scopedStats(req.user, stats.snapshot()),
        tunnel: tunnel.publicState(),
      });
    })
  );

  app.patch(
    '/api/apps/:slug',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'startup');
      if (req.body.port !== undefined && Number(req.body.port) !== appData.port) {
        const port = await apps.choosePort(req.body.port, req.params.slug);
        req.body.port = port;
      }
      const updated = apps.update(req.params.slug, req.body || {}, req.user);
      broadcast({ type: 'apps-changed' });
      res.json({ app: updated });
    })
  );

  // Custom resource per server — hanya administrator (ala Pterodactyl).
  // Pemilik/anggota server hanya bisa melihatnya (read-only di UI Startup).
  app.patch(
    '/api/apps/:slug/resources',
    auth.requireAdmin,
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'startup');
      const updated = apps.updateResources(req.params.slug, req.body || {}, req.user);
      broadcast({ type: 'apps-changed' });
      res.json({ app: updated });
    })
  );

  app.delete(
    '/api/apps/:slug',
    wrap(async (req, res) => {
      await apps.remove(req.params.slug, req.user);
      broadcast({ type: 'apps-changed' });
      res.json({ ok: true });
    })
  );

  for (const action of ['start', 'stop', 'restart', 'kill']) {
    app.post(
      `/api/apps/:slug/${action}`,
      wrap(async (req, res) => {
        apps.requireApp(req.params.slug, req.user, 'power');
        const forceStart = !!(req.body && req.body.force);
        let result = null;
        if (action === 'start') result = await manager.start(req.params.slug, { force: forceStart });
        else if (action === 'stop') await manager.stop(req.params.slug);
        else if (action === 'restart') result = await manager.restart(req.params.slug, { force: forceStart });
        else await manager.stop(req.params.slug, { force: true });
        if (result && result.blocked) {
          return res.status(409).json({
            error: `Dependensi belum terinstall: ${(result.missingDependencies || []).join(', ')}. Install dependensi dulu, atau mulai juga secara paksa.`,
            code: 'DEPENDENCIES_MISSING',
            missing: result.missingDependencies || [],
            status: manager.status(req.params.slug),
          });
        }
        res.json({ status: manager.status(req.params.slug) });
      })
    );
  }

  app.post(
    '/api/apps/:slug/install',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'power');
      const alreadyRunning = apps.isInstalling(req.params.slug);
      const clean = !!(req.body && req.body.clean === true);
      res.json({ started: true, alreadyRunning, clean });
      apps.install(req.params.slug, req.user, { clean }).catch(() => {});
    })
  );

  app.get(
    '/api/apps/:slug/dependencies',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'console');
      const status = manager.dependencyStatus(req.params.slug);
      res.json({ dependencies: status.dependencies, missing: status.missing, installed: status.missing.length === 0 });
    })
  );

  app.get(
    '/api/apps/:slug/logs',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'console');
      res.json({ lines: manager.history(req.params.slug, Math.min(3000, Number(req.query.limit) || 1500)) });
    })
  );

  app.delete(
    '/api/apps/:slug/logs',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'console');
      manager.clearLogs(req.params.slug);
      audit.log({ appId: appData.id, userId: req.user.id, action: 'log.clear', detail: appData.name });
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/apps/:slug/logs/download',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'console');
      const file = manager.logFile(req.params.slug);
      if (!fs.existsSync(file)) return res.status(404).json({ error: 'Log belum tersedia.' });
      res.download(file, `${req.params.slug}.log`);
    })
  );

  app.post(
    '/api/apps/:slug/input',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'power');
      const line = String((req.body || {}).line || '');
      if (!line.trim()) return res.status(400).json({ error: 'Perintah kosong.' });
      manager.sendInput(req.params.slug, line);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/apps/:slug/activity',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user);
      res.json({ activity: audit.list({ appId: appData.id, limit: Number(req.query.limit) || 100 }) });
    })
  );

  app.get(
    '/api/apps/:slug/stats',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'console');
      const snapshot = stats.snapshot();
      res.json({
        stats: snapshot.apps[req.params.slug] || null,
        history: snapshot.history[req.params.slug] || [],
        host: snapshot.host,
      });
    })
  );

  // ---------- Anggota server (subusers) ----------
  app.get(
    '/api/apps/:slug/members',
    wrap(async (req, res) => {
      res.json(apps.listMembers(req.params.slug, req.user));
    })
  );

  app.get(
    '/api/apps/:slug/members/candidates',
    wrap(async (req, res) => {
      res.json({ candidates: apps.memberCandidates(req.params.slug, req.user) });
    })
  );

  app.post(
    '/api/apps/:slug/members',
    wrap(async (req, res) => {
      const member = apps.addMember(req.params.slug, req.user, req.body || {});
      broadcast({ type: 'apps-changed' });
      res.status(201).json({ member });
    })
  );

  app.patch(
    '/api/apps/:slug/members/:userId',
    wrap(async (req, res) => {
      const member = apps.updateMember(req.params.slug, req.user, req.params.userId, (req.body || {}).permissions);
      broadcast({ type: 'apps-changed' });
      res.json({ member });
    })
  );

  app.delete(
    '/api/apps/:slug/members/:userId',
    wrap(async (req, res) => {
      apps.removeMember(req.params.slug, req.user, req.params.userId);
      broadcast({ type: 'apps-changed' });
      res.json({ ok: true });
    })
  );

  // ---------- Dasbor admin (Fase F) ----------
  app.get(
    '/api/admin/dashboard',
    auth.requireAdmin,
    wrap(async (req, res) => {
      const allApps = apps.list(null);
      const running = allApps.filter((a) => a.running).length;
      const users = db
        .prepare('SELECT role, expires_at FROM users')
        .all();
      const now = Date.now();
      const weekMs = 7 * 86400000;
      const nodes = db
        .prepare('SELECT * FROM nodes ORDER BY created_at ASC')
        .all()
        .map((node) => {
          const nodeApps = allApps.filter((a) => a.node_id === node.id || (!a.node_id && node.id === 'local'));
          return {
            ...node,
            apps_total: nodeApps.length,
            apps_running: nodeApps.filter((a) => a.running).length,
            quota_cpu_percent: nodeApps.reduce((n, a) => n + (Number(a.cpu_limit) || 0), 0),
            quota_cpu_vcpu: nodeApps.reduce((n, a) => n + (Number(a.cpu_limit) || 0), 0) / 100,
            quota_mem_mib: nodeApps.reduce((n, a) => n + (Number(a.mem_limit) || 0), 0),
            quota_disk_mib: nodeApps.reduce((n, a) => n + (Number(a.disk_limit) || 0), 0),
            unlimited: {
              cpu: nodeApps.filter((a) => !(Number(a.cpu_limit) > 0)).length,
              mem: nodeApps.filter((a) => !(Number(a.mem_limit) > 0)).length,
              disk: nodeApps.filter((a) => !(Number(a.disk_limit) > 0)).length,
              swap: nodeApps.filter((a) => Number(a.swap_limit) === -1).length,
              pids: nodeApps.filter((a) => a.pids_limit !== undefined && !(Number(a.pids_limit) > 0)).length,
            },
          };
        });
      res.json({
        apps: { total: allApps.length, running, stopped: allApps.length - running },
        users: {
          total: users.length,
          admins: users.filter((u) => u.role === 'admin').length,
          operators: users.filter((u) => u.role !== 'admin').length,
          expiring_7d: users.filter(
            (u) => u.role !== 'admin' && u.expires_at && Number(u.expires_at) >= now && Number(u.expires_at) - now <= weekMs
          ).length,
          expired: users.filter((u) => u.role !== 'admin' && u.expires_at && Number(u.expires_at) < now).length,
        },
        nodes,
        members_total: db.prepare('SELECT COUNT(*) AS n FROM app_members').get().n,
        backups_total: db.prepare('SELECT COUNT(*) AS n FROM backups').get().n,
        system: systemInfo(),
        snapshot: { host: stats.snapshot().host },
      });
    })
  );

  // ---------- Import arsip (ZIP / TAR.GZ) ----------
  app.post(
    '/api/import/inspect',
    wrap(async (req, res) => {
      const maxMb = archive.maxZipMb();
      const upload = await archive.saveUpload(req, { maxMb, label: 'inspect' });
      try {
        const info = await archive.inspect(upload.file, { filename: upload.filename });
        const token = randomId(16);
        importTokens.set(token, {
          file: upload.file,
          filename: upload.filename,
          info,
          userId: req.user.id,
          createdAt: Date.now(),
        });
        res.json({ token, filename: upload.filename, size: upload.size, info, max_zip_mb: maxMb });
      } catch (err) {
        archive.cleanupFile(upload.file);
        throw err;
      }
    })
  );

  app.delete('/api/import/:token', (req, res) => {
    const entry = importTokens.get(String(req.params.token || ''));
    if (entry) {
      importTokens.delete(String(req.params.token));
      archive.cleanupFile(entry.file);
    }
    res.json({ ok: true });
  });

  app.post(
    '/api/apps/import',
    wrap(async (req, res) => {
      const entry = takeToken((req.body || {}).token, req.user);
      const info = entry.info;
      const pkg = info.package && !info.package.invalid ? info.package : null;
      const { stripRoot, excludeNodeModules } = importOptions(info, req.body || {});
      const providedName = String((req.body || {}).name || '').trim();
      const fallbackName = String(pkg?.name || '')
        .replace(/[^a-zA-Z0-9 ._-]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 41);
      const name = providedName || (fallbackName.length >= 2 ? fallbackName : 'imported-app');
      const pm = ['npm', 'pnpm', 'yarn'].includes((req.body || {}).package_manager)
        ? (req.body || {}).package_manager
        : 'npm';
      const mainFile = String((req.body || {}).main_file || pkg?.main || 'index.js').trim() || 'index.js';
      const startCommand =
        String((req.body || {}).start_command || '').trim() ||
        (pkg?.start ? `${pm} start` : `node ${quoteArg(mainFile)}`);
      const installFlag = flag((req.body || {}).install, true);
      const startFlag = flag((req.body || {}).start, true);
      let created = null;
      try {
        created = await apps.create(
          {
            name,
            template: 'zip',
            node_version: (req.body || {}).node_version,
            package_manager: pm,
            port: (req.body || {}).port || undefined,
            main_file: mainFile,
            start_command: startCommand,
            env: (req.body || {}).env !== undefined ? String((req.body || {}).env) : undefined,
            auto_start: startFlag,
            install: false,
            start: false,
          },
          req.user
        );
        const dest = path.join(apps.appsDir, created.slug);
        const stats = await archive.extract(entry.file, {
          info,
          dest,
          mode: 'merge',
          stripRoot,
          excludeNodeModules,
          onProgress: (stage) => broadcast({ type: 'import', slug: created.slug, stage }),
        });
        manager.status(created.slug);
        manager.append(
          created.slug,
          `[import] ${stats.files} file diekstrak · ${(stats.bytes / 1048576).toFixed(1)} MiB`,
          'daemon'
        );
        audit.log({
          appId: created.id,
          userId: req.user.id,
          action: 'app.import',
          detail: `${created.name} · ${entry.filename} · ${stats.files} file`,
        });
        broadcast({ type: 'apps-changed' });
        res.status(201).json({
          app: apps.get(created.slug, req.user),
          imported: stats,
          detected: {
            package: pkg,
            whatsapp: info.whatsapp || null,
            strip_root: stripRoot,
            start_command: startCommand,
            main_file: mainFile,
          },
          preparing: installFlag || startFlag,
        });
        if (installFlag || startFlag) {
          (async () => {
            try {
              if (installFlag) await apps.install(created.slug, req.user);
              if (startFlag) await manager.start(created.slug);
            } catch (err) {
              manager.append(created.slug, `[import] Persiapan gagal: ${err.message}`, 'daemon');
            }
          })();
        }
      } catch (err) {
        if (created) await apps.remove(created.slug, req.user).catch(() => {});
        throw err;
      } finally {
        archive.cleanupFile(entry.file);
      }
    })
  );

  app.post(
    '/api/apps/:slug/files/import',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const entry = takeToken((req.body || {}).token, req.user);
      const info = entry.info;
      const body = req.body || {};
      try {
        await withImportLock(appData.slug, async () => {
          const { stripRoot, excludeNodeModules } = importOptions(info, body);
          const dest = files.resolve(appData.slug, String(body.path || ''));
          if (fs.existsSync(dest) && !fs.statSync(dest).isDirectory()) {
            const err = new Error('Tujuan harus berupa direktori.');
            err.status = 400;
            throw err;
          }
          fs.mkdirSync(dest, { recursive: true });
          const mode = body.mode === 'replace' ? 'replace' : 'merge';
          const wantBackup =
            body.backup === true || body.backup === '1' || (body.backup === undefined && mode === 'replace');
          const result = await extractIntoApp({
            appData,
            file: entry.file,
            info,
            dest,
            mode,
            stripRoot,
            excludeNodeModules,
            user: req.user,
            backup: wantBackup,
            restart: body.restart === undefined ? undefined : flag(body.restart, false),
          });
          audit.log({
            appId: appData.id,
            userId: req.user.id,
            action: 'file.import',
            detail: `${path.posix.join(String(body.path || ''), entry.filename)} · ${mode} · ${result.stats.files} file`,
          });
          broadcast({ type: 'apps-changed' });
          res.json({ imported: result.stats, backup: result.backup, restarted: result.restarted });
        });
      } finally {
        archive.cleanupFile(entry.file);
      }
    })
  );

  app.get(
    '/api/apps/:slug/files/archive',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'files.read');
      const rel = String(req.query.path || '');
      if (!rel) return res.status(400).json({ error: 'Path arsip wajib diisi.' });
      const target = files.resolve(req.params.slug, rel);
      sandbox?.grantPanelAccess?.(path.dirname(target));
      sandbox?.grantPanelAccess?.(target);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return res.status(404).json({ error: 'Arsip tidak ditemukan.' });
      }
      res.json({ path: rel, archive: await archive.inspect(target, { filename: rel }) });
    })
  );

  app.post(
    '/api/apps/:slug/files/extract',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const body = req.body || {};
      const rel = String(body.path || '');
      if (!rel) return res.status(400).json({ error: 'Path arsip wajib diisi.' });
      const file = files.resolve(appData.slug, rel);
      sandbox?.grantPanelAccess?.(path.dirname(file));
      sandbox?.grantPanelAccess?.(file);
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        return res.status(404).json({ error: 'Arsip tidak ditemukan.' });
      }
      const info = await archive.inspect(file, { filename: rel });
      const destRel = body.dest !== undefined ? String(body.dest) : path.posix.dirname(rel);
      const dest = files.resolve(appData.slug, destRel === '.' ? '' : destRel);
      if (fs.existsSync(dest) && !fs.statSync(dest).isDirectory()) {
        return res.status(400).json({ error: 'Tujuan harus berupa direktori.' });
      }
      fs.mkdirSync(dest, { recursive: true });
      const mode = body.mode === 'replace' ? 'replace' : 'merge';
      const { stripRoot } = importOptions(info, body);
      const wantBackup = body.backup === undefined ? mode === 'replace' : flag(body.backup, false);
      await withImportLock(appData.slug, async () => {
        const result = await extractIntoApp({
          appData,
          file,
          info,
          dest,
          mode,
          stripRoot,
          excludeNodeModules: flag(body.exclude_node_modules, true),
          user: req.user,
          backup: wantBackup,
          restart: body.restart === undefined ? undefined : flag(body.restart, false),
        });
        audit.log({
          appId: appData.id,
          userId: req.user.id,
          action: 'file.extract',
          detail: `${rel} → ${destRel || '/'} · ${mode}`,
        });
        broadcast({ type: 'apps-changed' });
        res.json({ imported: result.stats, backup: result.backup, restarted: result.restarted, archive: info });
      });
    })
  );

  // ---------- File manager ----------
  app.get(
    '/api/apps/:slug/files',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'files.read');
      res.json(files.list(req.params.slug, req.query.path || ''));
    })
  );

  app.get(
    '/api/apps/:slug/files/read',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'files.read');
      res.json(files.read(req.params.slug, req.query.path || ''));
    })
  );

  app.put(
    '/api/apps/:slug/files',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const { path: rel, content } = req.body || {};
      if (!rel) return res.status(400).json({ error: 'Path wajib diisi.' });
      const result = files.write(req.params.slug, rel, content);
      audit.log({ appId: appData.id, userId: req.user.id, action: 'file.write', detail: rel });
      res.json(result);
    })
  );

  app.post(
    '/api/apps/:slug/files/mkdir',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const rel = String((req.body || {}).path || '').replace(/\/+$/, '');
      if (!rel) return res.status(400).json({ error: 'Nama folder wajib diisi.' });
      files.mkdir(req.params.slug, rel);
      audit.log({ appId: appData.id, userId: req.user.id, action: 'file.mkdir', detail: rel });
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/apps/:slug/files/rename',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const { from, to } = req.body || {};
      if (!from || !to) return res.status(400).json({ error: 'Path asal dan tujuan wajib diisi.' });
      files.rename(req.params.slug, from, to);
      audit.log({ appId: appData.id, userId: req.user.id, action: 'file.rename', detail: `${from} → ${to}` });
      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/apps/:slug/files',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const rel = String(req.query.path || '');
      files.remove(req.params.slug, rel);
      audit.log({ appId: appData.id, userId: req.user.id, action: 'file.delete', detail: rel });
      res.json({ ok: true });
    })
  );

  // Hapus banyak file/folder sekaligus (mode pilih di file manager).
  // Hasil per item dikembalikan agar UI bisa mempertahankan yang gagal.
  app.post(
    '/api/apps/:slug/files/bulk-delete',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const raw = (req.body || {}).paths;
      if (!Array.isArray(raw) || !raw.length) {
        return res.status(400).json({ error: 'paths wajib berupa array tidak kosong.' });
      }
      if (raw.length > 200) {
        return res.status(400).json({ error: 'Maksimal 200 item per sekali hapus.' });
      }
      const seen = new Set();
      const deleted = [];
      const failed = [];
      for (const item of raw) {
        const rel = String(item || '');
        if (seen.has(rel)) continue;
        seen.add(rel);
        try {
          files.remove(req.params.slug, rel);
          deleted.push(rel);
        } catch (err) {
          failed.push({ path: rel, error: err.message });
        }
      }
      if (deleted.length) {
        audit.log({
          appId: appData.id,
          userId: req.user.id,
          action: 'file.bulk_delete',
          detail: `${deleted.length} item: ${deleted.join(', ').slice(0, 300)}`,
        });
      }
      res.json({ deleted, failed });
    })
  );

  app.get(
    '/api/apps/:slug/files/download',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'files.read');
      const rel = String(req.query.path || '');
      const target = files.resolve(req.params.slug, rel);
      sandbox?.grantPanelAccess?.(path.dirname(target));
      sandbox?.grantPanelAccess?.(target);
      if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        return res.status(404).json({ error: 'File tidak ditemukan.' });
      }
      res.download(target, path.basename(target));
    })
  );

  app.get(
    '/api/apps/:slug/files/search',
    wrap(async (req, res) => {
      apps.requireApp(req.params.slug, req.user, 'files.read');
      res.json({ results: files.search(req.params.slug, req.query.q || '') });
    })
  );

  app.post(
    '/api/apps/:slug/files/upload',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'files.write');
      const dir = String(req.query.path || '');
      const maxMb = Number(getSetting('max_upload_mb', 100)) || 100;
      const uploaded = [];
      await new Promise((resolve, reject) => {
        const bb = busboy({ headers: req.headers, limits: { fileSize: maxMb * 1024 * 1024, files: 20 } });
        const writes = [];
        bb.on('file', (_name, file, info) => {
          const filename = path.basename(info.filename || 'upload.bin');
          const rel = dir ? `${dir}/${filename}` : filename;
          // Siapkan target: perbaiki ACL panel pada folder/file existing
          // milik user aplikasi (upload bisa gagal EACCES di subfolder
          // buatan proses aplikasi), dan catat apakah file sudah ada agar
          // file BARU bisa diserahkan kepemilikannya ke user aplikasi.
          let prepared;
          try {
            prepared = files.prepareWrite(req.params.slug, rel);
          } catch (err) {
            file.resume();
            reject(err);
            return;
          }
          const { target, existed } = prepared;
          const ws = fs.createWriteStream(target);
          const done = new Promise((resolveWrite, rejectWrite) => {
            file.on('limit', () => {
              ws.destroy();
              rejectWrite(new Error(`Ukuran file melebihi ${maxMb} MiB.`));
            });
            ws.on('finish', () => {
              files.finishWrite(req.params.slug, rel, existed);
              uploaded.push({ name: filename, path: rel, size: fs.statSync(target).size });
              resolveWrite();
            });
            ws.on('error', rejectWrite);
          });
          writes.push(done);
          file.pipe(ws);
        });
        bb.on('error', reject);
        bb.on('finish', () => {
          Promise.all(writes).then(() => resolve(), reject);
        });
        req.pipe(bb);
      });
      audit.log({
        appId: appData.id,
        userId: req.user.id,
        action: 'file.upload',
        detail: uploaded.map((u) => u.path).join(', ').slice(0, 300),
      });
      res.json({ uploaded });
    })
  );

  // ---------- Backup ----------
  app.get(
    '/api/apps/:slug/backups',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'backups');
      const perApp = Math.floor(Number(appData.backup_limit) || 0);
      res.json({
        backups: backups.list(appData),
        max: perApp > 0 ? perApp : Number(getSetting('max_backups', 5)),
        max_is_per_app: perApp > 0,
      });
    })
  );

  app.post(
    '/api/apps/:slug/backups',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'backups');
      const record = await backups.create(appData, {
        name: (req.body || {}).name,
        lock: !!(req.body || {}).lock,
        user: req.user,
      });
      res.status(201).json({ backup: record });
    })
  );

  app.post(
    '/api/backups/:id/restore',
    wrap(async (req, res) => {
      requireBackupAccess(req.params.id, req.user);
      await backups.restore(req.params.id, { restart: true, user: req.user });
      broadcast({ type: 'apps-changed' });
      res.json({ ok: true });
    })
  );

  app.patch(
    '/api/backups/:id',
    wrap(async (req, res) => {
      requireBackupAccess(req.params.id, req.user);
      res.json({ backup: backups.setLock(req.params.id, !!(req.body || {}).locked, req.user) });
    })
  );

  app.delete(
    '/api/backups/:id',
    wrap(async (req, res) => {
      requireBackupAccess(req.params.id, req.user);
      await backups.remove(req.params.id, req.user);
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/backups/:id/download',
    wrap(async (req, res) => {
      const row = requireBackupAccess(req.params.id, req.user);
      if (!fs.existsSync(row.file)) return res.status(404).json({ error: 'File backup hilang.' });
      res.download(row.file, `${row.name}.tar.gz`);
    })
  );

  // ---------- Jadwal ----------
  app.get(
    '/api/schedules',
    wrap(async (req, res) => {
      res.json({ schedules: schedules.list(req.query.app || null, req.user), kinds: schedules.KINDS });
    })
  );

  app.post(
    '/api/schedules',
    wrap(async (req, res) => {
      const row = schedules.create(req.body || {}, req.user);
      res.status(201).json({ schedule: row });
    })
  );

  app.patch(
    '/api/schedules/:id',
    wrap(async (req, res) => {
      res.json({ schedule: schedules.update(req.params.id, req.body || {}, req.user) });
    })
  );

  app.delete(
    '/api/schedules/:id',
    wrap(async (req, res) => {
      schedules.remove(req.params.id, req.user);
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/schedules/:id/run',
    wrap(async (req, res) => {
      res.json({ result: await schedules.run(req.params.id, { manual: true, user: req.user }) });
    })
  );

  // ---------- Pengguna ----------
  app.get(
    '/api/users',
    auth.requireAdmin,
    wrap(async (req, res) => {
      res.json({ users: auth.listUsers() });
    })
  );

  app.post(
    '/api/users',
    auth.requireAdmin,
    wrap(async (req, res) => {
      const user = auth.createUser(req.body || {});
      audit.log({ userId: req.user.id, action: 'user.create', detail: user.username });
      res.status(201).json({ user });
    })
  );

  app.patch(
    '/api/users/:id',
    auth.requireAdmin,
    wrap(async (req, res) => {
      const user = auth.updateUser(req.params.id, req.body || {});
      audit.log({ userId: req.user.id, action: 'user.update', detail: user.username });
      res.json({ user });
    })
  );

  app.delete(
    '/api/users/:id',
    auth.requireAdmin,
    wrap(async (req, res) => {
      // Hapus akun pembeli berarti menghapus semua aplikasinya (berhenti + file dibersihkan).
      const owned = db.prepare('SELECT slug FROM apps WHERE owner_id = ?').all(req.params.id);
      for (const a of owned) {
        await apps.remove(a.slug, req.user).catch(() => {});
      }
      auth.deleteUser(req.params.id, req.user.id);
      audit.log({ userId: req.user.id, action: 'user.delete', detail: req.params.id });
      res.json({ ok: true });
    })
  );

  // ---------- Node ----------
  app.get(
    '/api/nodes',
    wrap(async (req, res) => {
      const nodes = db.prepare('SELECT * FROM nodes').all().map((n) => {
        const count = db.prepare('SELECT COUNT(*) AS n FROM apps WHERE node_id = ?').get(n.id).n;
        return { ...n, apps: count, online: true };
      });
      res.json({ nodes, system: systemInfo(), installed: runtimes.installedList() });
    })
  );

  app.patch(
    '/api/nodes/:id',
    auth.requireAdmin,
    wrap(async (req, res) => {
      const node = db.prepare('SELECT * FROM nodes WHERE id = ?').get(req.params.id);
      if (!node) return res.status(404).json({ error: 'Node tidak ditemukan.' });
      const name = String(req.body.name || node.name).slice(0, 40);
      const location = String(req.body.location || node.location).slice(0, 60);
      db.prepare('UPDATE nodes SET name = ?, location = ? WHERE id = ?').run(name, location, node.id);
      audit.log({ userId: req.user.id, action: 'node.update', detail: `${name} · ${location}` });
      res.json({ node: db.prepare('SELECT * FROM nodes WHERE id = ?').get(node.id) });
    })
  );

  // ---------- Template / runtime ----------
  app.get(
    '/api/templates',
    wrap(async (req, res) => {
      res.json({
        templates: TEMPLATES.filter((t) => t.id !== 'zip').map((t) => ({
          id: t.id,
          label: t.label,
          short: t.short,
          description: t.description,
          icon: t.icon,
          mainFile: t.mainFile,
          startCommand: t.startCommand,
        })),
        versions: runtimes.SUPPORTED,
        installed: runtimes.installedList(),
      });
    })
  );

  app.post(
    '/api/runtimes/:version/install',
    wrap(async (req, res) => {
      res.json({ started: true });
      runtimes
        .ensureVersion(req.params.version)
        .then((r) => broadcast({ type: 'runtime', version: r.version, status: 'installed' }))
        .catch((err) => broadcast({ type: 'runtime', version: req.params.version, status: 'error', error: err.message }));
    })
  );

  // ---------- Database ----------
  app.get(
    '/api/apps/:slug/databases',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'database');
      const base = path.join(dataDir, 'apps', appData.slug);
      const out = [];
      const walk = (dir, depth) => {
        if (depth > 5 || out.length > 60) return;
        let entries = [];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const d of entries) {
          if (d.name === 'node_modules' || d.name === '.git') continue;
          const full = path.join(dir, d.name);
          if (d.isDirectory()) walk(full, depth + 1);
          else if (/\.(db|sqlite|sqlite3)$/i.test(d.name)) {
            const st = fs.statSync(full);
            out.push({
              path: path.relative(base, full).split(path.sep).join('/'),
              name: d.name,
              size: st.size,
              mtime: st.mtime.toISOString(),
            });
          }
        }
      };
      walk(base, 0);
      res.json({ databases: out });
    })
  );

  app.post(
    '/api/apps/:slug/databases/query',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'database');
      const { file, sql } = req.body || {};
      if (!file || !sql) return res.status(400).json({ error: 'File dan SQL wajib diisi.' });
      const root = files.root(appData.slug);
      const target = safeJoin(root, file);
      if (!/\.(db|sqlite|sqlite3)$/i.test(target)) {
        return res.status(400).json({ error: 'Bukan file database SQLite.' });
      }
      if (!fs.existsSync(target)) return res.status(404).json({ error: 'Database tidak ditemukan.' });
      const dbh = new DatabaseSync(target);
      try {
        const isRead = /^\s*(select|pragma|with|explain)\b/i.test(sql);
        if (isRead) {
          const stmt = dbh.prepare(sql);
          const rows = stmt.all();
          const columns = rows.length ? Object.keys(rows[0]) : [];
          res.json({
            columns,
            rows: rows.map((r) => columns.map((c) => (typeof r[c] === 'bigint' ? String(r[c]) : r[c]))),
            read: true,
          });
        } else {
          const trimmed = sql.trim().replace(/;\s*$/, '');
          if (sql.includes(';')) {
            dbh.exec(sql);
            res.json({ read: false, changes: null, message: 'Perintah dieksekusi.' });
          } else {
            const info = dbh.prepare(trimmed).run();
            res.json({ read: false, changes: Number(info.changes), message: 'Perintah dieksekusi.' });
          }
          audit.log({ appId: appData.id, userId: req.user.id, action: 'db.write', detail: `${file}: ${sql.slice(0, 120)}` });
        }
      } finally {
        dbh.close();
      }
    })
  );

  app.get(
    '/api/apps/:slug/databases/schema',
    wrap(async (req, res) => {
      const appData = apps.requireApp(req.params.slug, req.user, 'database');
      const root = files.root(appData.slug);
      const target = safeJoin(root, String(req.query.file || ''));
      if (!/\.(db|sqlite|sqlite3)$/i.test(target) || !fs.existsSync(target)) {
        return res.status(404).json({ error: 'Database tidak ditemukan.' });
      }
      const dbh = new DatabaseSync(target);
      try {
        const tables = dbh
          .prepare("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name")
          .all();
        res.json({ tables });
      } finally {
        dbh.close();
      }
    })
  );

  // ---------- Audit ----------
  app.get(
    '/api/audit',
    wrap(async (req, res) => {
      if (req.query.app && req.user.role !== 'admin' && !apps.getById(req.query.app, req.user)) {
        return res.json({ audit: [] });
      }
      res.json({ audit: audit.list({ appId: req.query.app || null, limit: Math.min(500, Number(req.query.limit) || 100), user: req.user }) });
    })
  );

  // ---------- Utilitas ----------
  app.get('/api/terminal/info', (req, res) => {
    res.json(ptyManager.info(req.user));
  });

  app.get(
    '/api/ports',
    wrap(async (req, res) => {
      const list = apps.list(req.user).map((a) => ({ slug: a.slug, name: a.name, port: a.port, public: a.public, running: a.running }));
      const suggested = [];
      for (let p = 3001; p <= 3020; p += 1) {
        if (!list.some((a) => a.port === p) && (await isPortFree(p))) suggested.push(p);
      }
      res.json({ ports: list, suggested });
    })
  );

  app.get(
    '/api/search',
    wrap(async (req, res) => {
      const q = String(req.query.q || '').toLowerCase().trim();
      if (!q) return res.json({ apps: [], files: [] });
      const appList = apps
        .list(req.user)
        .filter((a) => a.name.toLowerCase().includes(q) || a.slug.includes(q))
        .slice(0, 8)
        .map((a) => ({ slug: a.slug, name: a.name, status: a.status, port: a.port }));
      let fileHits = [];
      const slug = req.query.app;
      if (slug && apps.get(slug, req.user)) {
        try {
          fileHits = files.search(slug, q, 15);
        } catch {}
      }
      res.json({ apps: appList, files: fileHits });
    })
  );

  function systemInfo() {
    let disk = { total: 0, free: 0 };
    try {
      const st = fs.statfsSync(dataDir);
      disk = { total: st.blocks * st.bsize, free: st.bavail * st.bsize };
    } catch {}
    let cpuModel = 'CPU';
    try {
      const line = fs.readFileSync('/proc/cpuinfo', 'utf8').split('\n').find((l) => l.startsWith('model name'));
      if (line) cpuModel = line.split(':')[1].trim();
    } catch {}
    const load = os.loadavg();
    return {
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      hostname: os.hostname(),
      node: process.version,
      panel_uptime: process.uptime(),
      system_uptime: os.uptime(),
      memory: { total: os.totalmem(), free: os.freemem() },
      disk,
      cpu: { model: cpuModel, cores: os.cpus().length, load },
      data_dir: dataDir,
      timezone: getSetting('timezone', 'Asia/Jakarta'),
    };
  }

  return { wrap, systemInfo };
}

// Diisi oleh server.js agar endpoint restart bisa mematikan proses dengan rapi.
let gracefulExit = () => process.exit(0);
function setGracefulExit(fn) {
  gracefulExit = fn;
}

module.exports = { createRoutes, setGracefulExit };
