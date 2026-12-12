'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { ensureDir, parseEnv, randomId } = require('./util');

const HELPER_PY = path.join(__dirname, 'pty-helper.py');
const MAX_SESSIONS = Math.max(1, Number(process.env.NODEPANEL_PTY_MAX_SESSIONS) || 12);
const MAX_PER_USER = Math.max(1, Number(process.env.NODEPANEL_PTY_MAX_PER_USER) || 4);
const RAW_IDLE_TIMEOUT = Number(process.env.NODEPANEL_PTY_IDLE_MS);
const IDLE_TIMEOUT_MS =
  process.env.NODEPANEL_PTY_IDLE_MS !== undefined && Number.isFinite(RAW_IDLE_TIMEOUT)
    ? Math.max(0, RAW_IDLE_TIMEOUT)
    : 30 * 60 * 1000;
const IDLE_SWEEP_MS =
  IDLE_TIMEOUT_MS > 0
    ? Math.min(60 * 1000, Math.max(5000, Math.floor(IDLE_TIMEOUT_MS / 2)))
    : 60 * 1000;
const OUTPUT_BUFFER_LIMIT = 128 * 1024;

// Jangan warisi seluruh environment proses panel ke shell aplikasi. Operator
// hanya perlu environment dasar agar npm/node berjalan, ditambah env aplikasi.
const APP_ENV_KEYS = [
  'PATH',
  'HOME',
  'USER',
  'LOGNAME',
  'SHELL',
  'LANG',
  'LANGUAGE',
  'TZ',
  'TMPDIR',
  'TERM',
  'COLORTERM',
];

function clampCols(value) {
  return Math.max(20, Math.min(400, Number(value) || 80));
}

function clampRows(value) {
  return Math.max(5, Math.min(150, Number(value) || 24));
}

function loadNodePty() {
  try {
    const mod = require('node-pty');
    if (mod && typeof mod.spawn === 'function') return mod;
  } catch {}
  return null;
}

function hasPythonPty() {
  if (!fs.existsSync(HELPER_PY)) return false;
  try {
    const res = spawnSync('python3', ['-c', 'import pty, termios, fcntl'], {
      stdio: 'ignore',
      timeout: 3000,
    });
    return res.status === 0;
  } catch {
    return false;
  }
}

function resolveShell() {
  const candidates = [process.env.SHELL, '/bin/bash', '/bin/sh'].filter(Boolean);
  for (const bin of candidates) {
    try {
      fs.accessSync(bin, fs.constants.X_OK);
      return bin;
    } catch {}
  }
  return '/bin/sh';
}

function shellArgsFor(shell, scope) {
  const base = path.basename(shell);
  if (base === 'bash' || base === 'zsh') {
    // Login shell untuk host; shell aplikasi non-login agar PATH runtime Node
    // aplikasi tidak ditimpa oleh /etc/profile atau profil pengguna.
    return scope === 'host' ? ['-l'] : ['-i'];
  }
  if (base === 'fish') return ['-i'];
  return [];
}

function normalizeEnv(env) {
  const out = {};
  for (const [key, value] of Object.entries(env || {})) {
    if (value === undefined || value === null) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    out[key] = String(value);
  }
  return out;
}

function appBaseEnv() {
  const out = {};
  for (const key of APP_ENV_KEYS) {
    if (process.env[key] !== undefined) out[key] = process.env[key];
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('LC_') && value !== undefined) out[key] = value;
  }
  return out;
}

function createPtyManager({ db, dataDir, runtimes, audit, sandbox, canAccess: canAccessExternal }) {
  const nodePtyMod = loadNodePty();
  const pyPtyReady = hasPythonPty();
  const sessions = new Map();

  function detectEngine(override) {
    if (override === 'python3-pty' && pyPtyReady) return 'python3-pty';
    if (override === 'node-pty' && nodePtyMod) return 'node-pty';
    if (nodePtyMod) return 'node-pty';
    if (pyPtyReady) return 'python3-pty';
    return null;
  }

  function resolveContext({ scope = 'app', slug = '', user }) {
    if (!user) {
      const err = new Error('Sesi berakhir. Silakan masuk kembali.');
      err.status = 401;
      throw err;
    }
    if (scope === 'host') {
      if (user.role !== 'admin') {
        const err = new Error('Butuh akses administrator untuk Terminal Host.');
        err.status = 403;
        throw err;
      }
      const home = process.env.HOME && fs.existsSync(process.env.HOME) ? process.env.HOME : dataDir;
      return {
        scope: 'host',
        app: null,
        cwd: home,
        env: {
          ...process.env,
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
          NODEPANEL_DATA: dataDir,
        },
      };
    }

    if (scope !== 'app' || !slug) {
      const err = new Error('Scope atau slug terminal tidak valid.');
      err.status = 400;
      throw err;
    }

    const app = db.prepare('SELECT * FROM apps WHERE slug = ?').get(String(slug));
    const allowed = canAccessExternal
      ? canAccessExternal(user, app, 'terminal')
      : app && (user.role === 'admin' || app.owner_id === user.id);
    if (!app || !allowed) {
      const err = new Error('Aplikasi tidak ditemukan.');
      err.status = 404;
      throw err;
    }

    const root = ensureDir(path.join(dataDir, 'apps', app.slug));
    const installedVer = runtimes.installedVersion(app.node_version);
    const runtimeBin = installedVer ? path.join(runtimes.runtimeDir(installedVer), 'bin') : null;
    const pathParts = [
      runtimeBin,
      path.join(root, 'node_modules', '.bin'),
      process.env.PATH || '',
    ].filter(Boolean);

    return {
      scope: 'app',
      app,
      cwd: root,
      env: {
        ...appBaseEnv(),
        ...parseEnv(app.env),
        PORT: String(app.port),
        HOST: '127.0.0.1',
        HISTFILE: '/dev/null',
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        PATH: pathParts.join(path.delimiter),
        NODEPANEL_APP: app.slug,
        NODEPANEL_DATA: dataDir,
      },
    };
  }

  function info(user) {
    const engine = detectEngine(process.env.NODEPANEL_PTY_ENGINE);
    const userSessions = user
      ? Array.from(sessions.values()).filter((s) => s.userId === user.id).length
      : 0;
    return {
      available: !!engine,
      engine,
      shell: resolveShell(),
      scopes: {
        app: true,
        host: user?.role === 'admin',
      },
      activeSessions: sessions.size,
      userSessions,
      maxSessions: MAX_SESSIONS,
      maxPerUser: MAX_PER_USER,
      idleTimeoutMs: IDLE_TIMEOUT_MS,
    };
  }

  function spawnWithNodePty({ shell, args, cwd, env, cols, rows }) {
    const term = nodePtyMod.spawn(shell, args, {
      name: 'xterm-256color',
      cols,
      rows,
      cwd,
      env,
    });
    const dataListeners = new Set();
    const exitListeners = new Set();
    let closed = false;
    let exitInfo = null;
    let pending = Buffer.alloc(0);
    let killTimer = null;

    function emitData(buf) {
      if (dataListeners.size) {
        for (const fn of [...dataListeners]) {
          try {
            fn(buf);
          } catch {}
        }
        return;
      }
      // Tampung output awal (prompt shell) sampai server memasang listener.
      pending = pending.length ? Buffer.concat([pending, buf]) : Buffer.from(buf);
      if (pending.length > OUTPUT_BUFFER_LIMIT) {
        pending = pending.subarray(pending.length - OUTPUT_BUFFER_LIMIT);
      }
    }

    function finish(info) {
      if (closed) return;
      closed = true;
      exitInfo = info;
      if (killTimer) clearTimeout(killTimer);
      killTimer = null;
      for (const fn of [...exitListeners]) {
        try {
          fn(info);
        } catch {}
      }
    }

    term.onData((chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      emitData(buf);
    });
    term.onExit(({ exitCode, signal }) => {
      finish({ code: exitCode ?? 0, signal: signal ?? null });
    });

    return {
      pid: term.pid,
      write(data) {
        if (!closed) term.write(typeof data === 'string' ? data : data.toString('utf8'));
      },
      resize(c, r) {
        if (!closed) {
          try {
            term.resize(clampCols(c), clampRows(r));
          } catch {}
        }
      },
      kill() {
        if (closed) return;
        try {
          term.kill('SIGHUP');
        } catch {}
        if (!killTimer) {
          killTimer = setTimeout(() => {
            if (!closed) {
              try {
                term.kill('SIGKILL');
              } catch {}
            }
          }, 1500);
          killTimer.unref?.();
        }
      },
      onData(fn) {
        dataListeners.add(fn);
        if (pending.length) {
          const buf = pending;
          pending = Buffer.alloc(0);
          try {
            fn(buf);
          } catch {}
        }
        return () => dataListeners.delete(fn);
      },
      onExit(fn) {
        if (exitInfo) {
          try {
            fn(exitInfo);
          } catch {}
          return () => {};
        }
        exitListeners.add(fn);
        return () => exitListeners.delete(fn);
      },
      exited: () => closed,
    };
  }

  function spawnWithPython({ shell, args, cwd, env, cols, rows }) {
    const child = spawn('python3', [HELPER_PY, String(cols), String(rows), shell, ...args], {
      cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    });
    const ctrl = child.stdio[3];
    const dataListeners = new Set();
    const exitListeners = new Set();
    let closed = false;
    let exitInfo = null;
    let pending = Buffer.alloc(0);
    let killTimer = null;

    function emitData(buf) {
      if (dataListeners.size) {
        for (const fn of [...dataListeners]) {
          try {
            fn(buf);
          } catch {}
        }
        return;
      }
      pending = pending.length ? Buffer.concat([pending, buf]) : Buffer.from(buf);
      if (pending.length > OUTPUT_BUFFER_LIMIT) {
        pending = pending.subarray(pending.length - OUTPUT_BUFFER_LIMIT);
      }
    }

    function finish(info) {
      if (closed) return;
      closed = true;
      exitInfo = info;
      if (killTimer) clearTimeout(killTimer);
      killTimer = null;
      try {
        ctrl?.end();
      } catch {}
      for (const fn of [...exitListeners]) {
        try {
          fn(info);
        } catch {}
      }
    }

    child.stdout.on('data', emitData);
    child.stderr.on('data', emitData);
    child.on('error', (err) => {
      finish({ code: 1, signal: null, error: err.message });
    });
    child.on('exit', (code, signal) => {
      finish({ code: code ?? 0, signal: signal ?? null });
    });

    return {
      pid: child.pid,
      write(data) {
        if (!closed && child.stdin.writable) child.stdin.write(data);
      },
      resize(c, r) {
        if (!closed && ctrl && ctrl.writable) {
          try {
            ctrl.write(`${JSON.stringify({ cols: clampCols(c), rows: clampRows(r) })}\n`);
          } catch {}
        }
      },
      kill() {
        if (closed) return;
        try {
          child.kill('SIGTERM');
        } catch {}
        if (!killTimer) {
          killTimer = setTimeout(() => {
            if (!closed) {
              try {
                child.kill('SIGKILL');
              } catch {}
            }
          }, 1500);
          killTimer.unref?.();
        }
      },
      onData(fn) {
        dataListeners.add(fn);
        if (pending.length) {
          const buf = pending;
          pending = Buffer.alloc(0);
          try {
            fn(buf);
          } catch {}
        }
        return () => dataListeners.delete(fn);
      },
      onExit(fn) {
        if (exitInfo) {
          try {
            fn(exitInfo);
          } catch {}
          return () => {};
        }
        exitListeners.add(fn);
        return () => exitListeners.delete(fn);
      },
      exited: () => closed,
    };
  }

  function open({ scope = 'app', slug = '', user, cols = 80, rows = 24, engineOverride } = {}) {
    if (sessions.size >= MAX_SESSIONS) {
      const err = new Error('Batas maksimal sesi terminal aktif tercapai.');
      err.status = 429;
      throw err;
    }
    const userCount = Array.from(sessions.values()).filter((s) => s.userId === user?.id).length;
    if (userCount >= MAX_PER_USER) {
      const err = new Error('Terlalu banyak tab terminal terbuka untuk akun Anda.');
      err.status = 429;
      throw err;
    }

    const engine = detectEngine(engineOverride || process.env.NODEPANEL_PTY_ENGINE);
    if (!engine) {
      const err = new Error('Engine PTY tidak tersedia (node-pty maupun python3 pty tidak ditemukan).');
      err.status = 503;
      throw err;
    }

    const ctx = resolveContext({ scope, slug, user });
    let shell = resolveShell();
    let args = shellArgsFor(shell, ctx.scope);
    const env = normalizeEnv(ctx.env);
    if (ctx.scope === 'app' && sandbox && ctx.app) {
      // Terminal aplikasi berjalan sebagai user Unix aplikasi itu sendiri
      // (bila terprovisioning) agar tidak bisa membaca aplikasi lain.
      // Tanpa cgroup: PTY interaktif dibungkus sudo saja.
      env.HOME = ctx.cwd;
      const unixUser = sandbox.ensureAppUser(ctx.app.slug, ctx.cwd);
      if (unixUser) {
        env.USER = unixUser;
        env.LOGNAME = unixUser;
        const wrapped = sandbox.wrapArgv({ app: ctx.app, file: shell, args, env, cgroup: false, appRoot: ctx.cwd });
        shell = wrapped.file;
        args = wrapped.args;
      }
    }
    const safeCols = clampCols(cols);
    const safeRows = clampRows(rows);
    const id = randomId(8);

    let usedEngine = engine;
    let backend;
    try {
      backend =
        engine === 'node-pty'
          ? spawnWithNodePty({ shell, args, cwd: ctx.cwd, env, cols: safeCols, rows: safeRows })
          : spawnWithPython({ shell, args, cwd: ctx.cwd, env, cols: safeCols, rows: safeRows });
    } catch (err) {
      if (engine === 'node-pty' && pyPtyReady) {
        usedEngine = 'python3-pty';
        backend = spawnWithPython({ shell, args, cwd: ctx.cwd, env, cols: safeCols, rows: safeRows });
      } else {
        throw err;
      }
    }

    const record = {
      id,
      userId: user.id,
      scope: ctx.scope,
      slug: ctx.app?.slug || null,
      appId: ctx.app?.id || null,
      engine: usedEngine,
      shell,
      cwd: ctx.cwd,
      cols: safeCols,
      rows: safeRows,
      startedAt: Date.now(),
      lastActivity: Date.now(),
      write(data) {
        record.lastActivity = Date.now();
        backend.write(data);
      },
      resize(c, r) {
        record.cols = clampCols(c);
        record.rows = clampRows(r);
        record.lastActivity = Date.now();
        backend.resize(record.cols, record.rows);
      },
      kill() {
        if (!sessions.has(id)) return;
        backend.kill();
        if (record.killTimer) return;
        // Jaring pengaman: bila backend tidak melaporkan exit, lepaskan slot
        // sesi agar limit tidak macet.
        record.killTimer = setTimeout(() => {
          if (sessions.delete(id)) {
            audit.log({
              appId: ctx.app?.id || null,
              userId: user.id,
              action: 'terminal.close',
              detail: `${ctx.scope === 'host' ? 'Host' : ctx.app.slug} · exit paksa`,
            });
          }
        }, 4000);
        record.killTimer.unref?.();
      },
      onData(fn) {
        return backend.onData((buf) => {
          record.lastActivity = Date.now();
          fn(buf);
        });
      },
      onExit: backend.onExit,
    };

    sessions.set(id, record);
    audit.log({
      appId: ctx.app?.id || null,
      userId: user.id,
      action: 'terminal.open',
      detail: `${ctx.scope === 'host' ? 'Host' : ctx.app.slug} · ${usedEngine}`,
    });

    backend.onExit(({ code }) => {
      if (record.killTimer) {
        clearTimeout(record.killTimer);
        record.killTimer = null;
      }
      if (sessions.delete(id)) {
        const secs = Math.max(0, Math.round((Date.now() - record.startedAt) / 1000));
        audit.log({
          appId: ctx.app?.id || null,
          userId: user.id,
          action: 'terminal.close',
          detail: `${ctx.scope === 'host' ? 'Host' : ctx.app.slug} · ${secs} dtk · exit ${code}`,
        });
      }
    });

    return record;
  }

  const sweeper =
    IDLE_TIMEOUT_MS > 0
      ? setInterval(() => {
          const now = Date.now();
          for (const session of sessions.values()) {
            if (now - session.lastActivity <= IDLE_TIMEOUT_MS) continue;
            audit.log({
              appId: session.appId,
              userId: session.userId,
              action: 'terminal.timeout',
              detail: `${session.scope === 'host' ? 'Host' : session.slug} · idle`,
            });
            session.idleKilled = true;
            try {
              session.kill();
            } catch {}
          }
        }, IDLE_SWEEP_MS)
      : null;
  sweeper?.unref?.();

  function closeUserSessions(userId) {
    for (const s of sessions.values()) {
      if (s.userId !== userId) continue;
      try {
        s.kill();
      } catch {}
    }
  }

  function shutdown() {
    if (sweeper) clearInterval(sweeper);
    for (const s of sessions.values()) {
      try {
        s.kill();
      } catch {}
    }
  }

  return { info, resolveContext, open, shutdown, closeUserSessions, sessions };
}

module.exports = { createPtyManager };
