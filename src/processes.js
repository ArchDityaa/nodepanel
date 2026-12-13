'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { builtinModules } = require('node:module');
const { spawn } = require('node:child_process');
const { ensureDir, parseEnv, tailFile } = require('./util');

// Nama modul bawaan Node (crypto, path, child_process, dst) tidak pernah
// perlu ada di node_modules — require() selalu memprioritaskan builtin.
const BUILTIN_MODULES = new Set(builtinModules.flatMap((m) => [m, m.replace(/^node:/, '')]));

function createProcessManager({ db, dataDir, runtimes, broadcast, audit, getSetting, sandbox }) {
  const logsDir = ensureDir(path.join(dataDir, 'logs'));
  const appsDir = ensureDir(path.join(dataDir, 'apps'));
  const states = new Map();
  const queue = new Map();

  function appRoot(slug) {
    return path.join(appsDir, slug);
  }

  function logFile(slug) {
    return path.join(logsDir, `${slug}.log`);
  }

  function ownerExpired(app) {
    if (!app?.owner_id) return false;
    const u = db.prepare('SELECT role, expires_at FROM users WHERE id = ?').get(app.owner_id);
    return !!(u && u.role !== 'admin' && u.expires_at && Number(u.expires_at) < Date.now());
  }

  function rotateLogIfNeeded(slug) {
    try {
      let maxMb = 10;
      if (getSetting) {
        const v = Number(getSetting('max_log_mb', 10));
        if (Number.isFinite(v) && v > 0) maxMb = v;
      }
      const file = logFile(slug);
      const st = fs.statSync(file);
      if (st.size > maxMb * 1024 * 1024) {
        fs.renameSync(file, `${file}.1`);
      }
    } catch {}
  }

  function timestamp() {
    return new Date().toLocaleTimeString('id-ID', { hour12: false, timeZone: 'Asia/Jakarta' });
  }

  function ensureState(app) {
    let st = states.get(app.slug);
    if (!st) {
      st = {
        slug: app.slug,
        status: 'stopped',
        child: null,
        pid: null,
        unit: null,
        startedAt: null,
        stopping: false,
        intentional: false,
        restartTimer: null,
        retries: 0,
        exitCode: null,
        ring: [],
        lastError: null,
      };
      states.set(app.slug, st);
      const history = tailFile(logFile(app.slug), 800);
      for (const line of history) {
        if (!line) continue;
        const idx = line.indexOf('\t');
        st.ring.push(
          idx > 0
            ? { t: line.slice(0, idx), text: line.slice(idx + 1) }
            : { t: new Date().toISOString(), text: line }
        );
      }
    }
    return st;
  }

  function flush(slug) {
    const items = queue.get(slug);
    if (!items || !items.length) return;
    queue.delete(slug);
    broadcast({ type: 'log', slug, lines: items });
  }

  const flushTimer = setInterval(() => {
    for (const slug of queue.keys()) flush(slug);
  }, 120);
  flushTimer.unref?.();

  function append(slug, text, source = 'app') {
    // Bentuk state bila belum ada (mis. log instalasi yang berjalan sebelum
    // Konsol dibuka) agar baris log tidak hilang; tetap abaikan slug tak dikenal.
    if (!loadApp(slug)) return;
    const st = ensureState({ slug });
    rotateLogIfNeeded(slug);
    const clean = String(text).replace(/\r/g, '');
    const parts = clean.split('\n');
    if (parts.length && parts[parts.length - 1] === '') parts.pop();
    for (const raw of parts) {
      const entry = { t: new Date().toISOString(), text: raw, source };
      st.ring.push(entry);
      if (st.ring.length > 3000) st.ring.splice(0, st.ring.length - 3000);
      const list = queue.get(slug) || [];
      list.push(entry);
      queue.set(slug, list);
      try {
        fs.appendFileSync(logFile(slug), `${entry.t}\t${raw}\n`);
      } catch {}
    }
    if (parts.length) flush(slug);
  }

  function daemon(slug, text) {
    append(slug, `[daemon] ${text}`, 'daemon');
  }

  function publicState(st) {
    return {
      slug: st.slug,
      status: st.status,
      pid: st.pid,
      startedAt: st.startedAt,
      exitCode: st.exitCode,
      retries: st.retries,
      lastError: st.lastError,
      blocked: !!(st.blockedMissing && st.blockedMissing.length),
      missingDependencies: st.blockedMissing || [],
    };
  }

  function emitStatus(st) {
    broadcast({ type: 'app-status', app: publicState(st) });
  }

  function loadApp(slug) {
    return db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug);
  }

  // Dependensi langsung dari package.json yang belum ada di node_modules.
  function dependencyStatus(slug) {
    const app = loadApp(slug);
    if (!app) return { dependencies: [], missing: [] };
    const root = appRoot(slug);
    let pkg;
    try {
      pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    } catch {
      return { dependencies: [], missing: [] };
    }
    const specs = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    const deps = Object.keys(specs).filter(Boolean);
    // Yarn Plug'n'Play tidak memakai node_modules konvensional.
    if (fs.existsSync(path.join(root, '.pnp.cjs')) || fs.existsSync(path.join(root, '.pnp.loader.mjs'))) {
      return { dependencies: deps, missing: [] };
    }
    // Paket alias npm ("nama": "npm:paket-asli@x") terinstall di folder
    // nama aliasnya, tetapi terima juga folder nama aslinya.
    // Cukup adanya folder/package.json tidak cukup: instalasi yang pernah
    // gagal di tengah bisa menyisakan package.json tanpa file utama
    // (bot lalu crash MODULE_NOT_FOUND) — jadi verifikasi file `main`.
    const installedPkg = (name) => {
      const dir = path.join(root, 'node_modules', ...name.split('/'));
      let pkg;
      try {
        pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      } catch {
        return false;
      }
      if (!pkg.main) return true; // paket exports-only / tanpa main konvensional
      const mainRel = String(pkg.main).replace(/^\.\//, '');
      const candidates = [mainRel, `${mainRel}.js`, `${mainRel}.cjs`, `${mainRel}.mjs`, path.join(mainRel, 'index.js')];
      return candidates.some((c) => {
        try {
          return fs.statSync(path.join(dir, c)).isFile();
        } catch {
          return false;
        }
      });
    };
    const missing = deps.filter((name) => {
      if (BUILTIN_MODULES.has(name)) return false;
      if (installedPkg(name)) return false;
      const spec = String(specs[name] || '');
      if (spec.startsWith('npm:')) {
        let target = spec.slice(4);
        const at = target.lastIndexOf('@');
        if (at > 0) target = target.slice(0, at);
        if (target && target !== name && installedPkg(target)) return false;
      }
      return true;
    });
    return { dependencies: deps, missing };
  }

  function missingDependencies(slug) {
    return dependencyStatus(slug).missing;
  }

  async function start(slug, { reason = 'manual', force = false } = {}) {
    const app = loadApp(slug);
    if (!app) throw new Error('Aplikasi tidak ditemukan');
    const st = ensureState(app);
    if (st.child && (st.status === 'running' || st.status === 'starting')) {
      return publicState(st);
    }
    if (ownerExpired(app)) {
      if (st.restartTimer) {
        clearTimeout(st.restartTimer);
        st.restartTimer = null;
      }
      st.status = 'stopped';
      st.intentional = true;
      st.stopping = false;
      st.lastError = 'Masa aktif pemilik aplikasi telah habis.';
      emitStatus(st);
      append(slug, '[daemon] Tidak dimulai: masa aktif pemilik aplikasi telah habis.', 'daemon');
      return publicState(st);
    }
    // Dependensi hilang: tahan start (bukan crash) agar tidak loop gagal berulang.
    const missingDeps = force ? [] : dependencyStatus(slug).missing;
    if (missingDeps.length) {
      if (st.restartTimer) {
        clearTimeout(st.restartTimer);
        st.restartTimer = null;
      }
      st.status = 'stopped';
      st.intentional = true;
      st.stopping = false;
      st.lastError = `Dependensi belum terinstall: ${missingDeps.join(', ')}`;
      st.blockedMissing = missingDeps;
      emitStatus(st);
      append(
        slug,
        `[daemon] Start ditunda: dependensi belum terinstall (${missingDeps.join(', ')}). Install dependensi dulu, atau mulai juga secara paksa.`,
        'daemon'
      );
      audit.log({ appId: app.id, action: 'app.start.blocked', detail: `Dependensi hilang: ${missingDeps.join(', ')}` });
      return publicState(st);
    }
    if (st.restartTimer) {
      clearTimeout(st.restartTimer);
      st.restartTimer = null;
    }
    st.stopping = false;
    st.intentional = false;
    st.status = 'starting';
    st.startedAt = Date.now();
    st.exitCode = null;
    st.lastError = null;
    st.blockedMissing = [];
    emitStatus(st);
    append(slug, `[daemon] Memulai ${app.name} · Node.js ${app.node_version} · port ${app.port}`, 'daemon');

    let runtime;
    try {
      runtime = await runtimes.ensureVersion(app.node_version);
    } catch (err) {
      st.status = 'crashed';
      st.lastError = err.message;
      append(slug, `[daemon] Gagal menyiapkan runtime: ${err.message}`, 'daemon');
      emitStatus(st);
      if (app.auto_restart) scheduleRestart(app, st);
      return publicState(st);
    }

    if (st.stopping) {
      st.status = 'stopped';
      emitStatus(st);
      return publicState(st);
    }

    // Scope systemd basi dari sesi panel sebelumnya (panel restart/kill
    // sebelum sempat menghentikan proses): prosesnya tidak terlacak di
    // sini, tetapi unit-nya masih menempati nama scope yang sama sehingga
    // spawn akan gagal "unit was already loaded" selamanya. Bersihkan dulu.
    // Aman karena jalur ini hanya tercapai bila tidak ada child terlacak.
    if (sandbox?.clearStaleScope) {
      try {
        if (await sandbox.clearStaleScope(slug)) {
          append(slug, '[daemon] Scope systemd lama dari sesi panel sebelumnya dibersihkan.', 'daemon');
        }
      } catch {}
    }

    const root = appRoot(app.slug);
    ensureDir(root);
    const env = {
      ...process.env,
      ...parseEnv(app.env),
      PORT: String(app.port),
      HOST: '127.0.0.1',
      NODE_ENV: parseEnv(app.env).NODE_ENV || 'production',
      PATH: `${path.join(runtime.dir, 'bin')}:${path.join(root, 'node_modules', '.bin')}:${
        process.env.PATH || ''
      }`,
      NODEPANEL_APP: app.slug,
      NODEPANEL_DATA: dataDir,
      HOME: root,
    };

    let child;
    let wrapped = null;
    try {
      wrapped = sandbox
        ? sandbox.wrapShell({ app, command: `exec ${app.start_command}`, env, appRoot: root })
        : { file: '/bin/sh', args: ['-c', `exec ${app.start_command}`], note: null };
      append(slug, `[daemon] Sandbox: ${wrapped.note || 'nonaktif'}`, 'daemon');
      child = spawn(wrapped.file, wrapped.args, {
        cwd: root,
        env,
        detached: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) {
      st.status = 'crashed';
      st.lastError = err.message;
      append(slug, `[daemon] Gagal menjalankan proses: ${err.message}`, 'daemon');
      emitStatus(st);
      return publicState(st);
    }

    st.child = child;
    st.pid = child.pid;
    st.unit = wrapped.unit || null;
    st.status = 'running';

    child.stdout.on('data', (buf) => append(slug, buf.toString(), 'stdout'));
    child.stderr.on('data', (buf) => append(slug, buf.toString(), 'stderr'));
    child.stdin.on('error', (err) => {
      append(slug, `[daemon] Error stdin: ${err.message}`, 'daemon');
    });
    child.on('error', (err) => {
      st.lastError = err.message;
      append(slug, `[daemon] ${err.message}`, 'daemon');
    });
    child.on('exit', (code, signal) => {
      const wasIntentional = st.intentional || st.stopping;
      st.child = null;
      st.pid = null;
      st.unit = null;
      st.exitCode = code;
      if (wasIntentional) {
        st.status = 'stopped';
        append(slug, `[daemon] Proses dihentikan${signal ? ` (${signal})` : ''}`, 'daemon');
      } else {
        st.status = 'crashed';
        append(
          slug,
          `[daemon] Proses berhenti tak terduga${code !== null ? ` · exit ${code}` : ''}${
            signal ? ` · ${signal}` : ''
          }`,
          'daemon'
        );
        if (app.auto_restart) scheduleRestart(app, st);
      }
      emitStatus(st);
      audit.log({ appId: app.id, action: wasIntentional ? 'app.stop' : 'app.crash', detail: app.name });
    });
    emitStatus(st);
    audit.log({
      appId: app.id,
      action: reason === 'boot' ? 'app.boot' : 'app.start',
      detail: `${app.name} · port ${app.port}`,
    });
    return publicState(st);
  }

  function scheduleRestart(app, st) {
    if (st.restartTimer) return;
    st.retries += 1;
    const delay = Math.min(3000 * st.retries, 30000);
    append(
      app.slug,
      `[daemon] Restart otomatis dalam ${(delay / 1000).toFixed(0)} dtk (percobaan ${st.retries})`,
      'daemon'
    );
    st.restartTimer = setTimeout(async () => {
      st.restartTimer = null;
      const fresh = loadApp(app.slug);
      if (!fresh || !fresh.auto_restart) return;
      if (st.stopping) return;
      try {
        await start(app.slug, { reason: 'auto-restart' });
      } catch (err) {
        append(app.slug, `[daemon] Restart gagal: ${err.message}`, 'daemon');
      }
    }, delay);
    st.restartTimer.unref?.();
  }

  function waitExit(st, timeout = 8000) {
    return new Promise((resolve) => {
      if (!st.child) return resolve();
      const timer = setTimeout(() => resolve(), timeout);
      st.child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  async function stop(slug, { force = false } = {}) {
    const app = loadApp(slug);
    if (!app) throw new Error('Aplikasi tidak ditemukan');
    const st = ensureState(app);
    if (st.restartTimer) {
      clearTimeout(st.restartTimer);
      st.restartTimer = null;
    }
    if (!st.child) {
      // Tidak terlacak di sesi panel ini — bisa jadi proses yatim dari sesi
      // panel sebelumnya yang masih memegang scope/port aplikasi. Bersihkan.
      if (sandbox?.clearStaleScope) {
        try {
          await sandbox.clearStaleScope(slug);
        } catch {}
      }
      st.status = 'stopped';
      emitStatus(st);
      return publicState(st);
    }
    st.intentional = true;
    st.stopping = true;
    st.status = 'stopping';
    emitStatus(st);
    const sig = force ? 'SIGKILL' : 'SIGTERM';
    append(slug, `[daemon] ${force ? 'Membunuh' : 'Menghentikan'} proses (${sig})…`, 'daemon');
    try {
      process.kill(-st.child.pid, sig);
    } catch {
      try {
        st.child.kill(sig);
      } catch {}
    }
    await waitExit(st, force ? 3000 : 8000);
    // Sinyal ke process-group systemd-run TIDAK sampai ke proses aplikasi
    // di dalam scope (sudo membuat session sendiri) — hentikan scope-nya
    // langsung lewat systemd bila masih ada sisa di cgroup-nya.
    if (st.unit && sandbox?.stopScope) {
      await sandbox.stopScope(st.unit, { force }).catch(() => {});
      await waitExit(st, 2000);
    }
    if (st.child) {
      try {
        process.kill(-st.child.pid, 'SIGKILL');
      } catch {}
      await waitExit(st, 3000);
    }
    if (st.child) st.child = null;
    st.pid = null;
    st.unit = null;
    st.status = 'stopped';
    st.stopping = false;
    emitStatus(st);
    audit.log({ appId: app.id, action: force ? 'app.kill' : 'app.stop', detail: app.name });
    return publicState(st);
  }

  async function restart(slug, { force = false } = {}) {
    const st = states.get(slug);
    append(slug, '[daemon] Restart diminta…', 'daemon');
    if (st?.child) await stop(slug);
    return start(slug, { reason: 'restart', force });
  }

  function sendInput(slug, line) {
    const app = loadApp(slug);
    if (!app) throw new Error('Aplikasi tidak ditemukan');
    const st = ensureState(app);
    if (!st.child || !st.child.stdin || !st.child.stdin.writable) {
      throw new Error('Proses tidak sedang berjalan.');
    }
    append(slug, `$ ${line}`, 'input');
    st.child.stdin.write(`${line}\n`);
  }

  function history(slug, limit = 1500) {
    const app = loadApp(slug);
    if (!app) throw new Error('Aplikasi tidak ditemukan');
    const st = ensureState(app);
    return st.ring.slice(-limit);
  }

  function status(slug) {
    const app = loadApp(slug);
    if (!app) return null;
    return publicState(ensureState(app));
  }

  function allStatus() {
    const out = {};
    for (const app of db.prepare('SELECT slug FROM apps').all()) {
      out[app.slug] = publicState(ensureState(app));
    }
    return out;
  }

  function clearLogs(slug) {
    const st = states.get(slug);
    if (st) {
      st.ring = [];
      queue.delete(slug);
    }
    try {
      fs.rmSync(logFile(slug), { force: true });
    } catch {}
    append(slug, '[daemon] Log dibersihkan.', 'daemon');
  }

  function forget(slug) {
    const st = states.get(slug);
    if (st?.restartTimer) clearTimeout(st.restartTimer);
    if (st?.child) {
      try {
        process.kill(-st.child.pid, 'SIGKILL');
      } catch {}
    }
    if (st?.unit && sandbox?.stopScope) sandbox.stopScope(st.unit, { force: true }).catch(() => {});
    states.delete(slug);
    try {
      fs.rmSync(logFile(slug), { force: true });
    } catch {}
  }

  async function startAll() {
    const apps = db.prepare('SELECT * FROM apps WHERE auto_start = 1').all();
    for (const app of apps) {
      try {
        await start(app.slug, { reason: 'boot' });
      } catch (err) {
        append(app.slug, `[daemon] Gagal start saat boot: ${err.message}`, 'daemon');
      }
    }
  }

  async function shutdown() {
    // SIGTERM ke process-group systemd-run saja tidak mematikan proses
    // aplikasi di dalam scope (session sudo terpisah) — panel yang exit
    // cepat akan meninggalkan proses yatim. Di sini kita beri kesempatan
    // singkat untuk mati baik-baik, lalu hentikan scope-nya secara paksa
    // lewat systemd+sudokill cgroup, dan TUNGGU semuanya selesai sebelum
    // pemanggil boleh exit.
    const waits = [];
    for (const st of states.values()) {
      if (st.restartTimer) clearTimeout(st.restartTimer);
      if (!st.child) continue;
      try {
        process.kill(-st.child.pid, 'SIGTERM');
      } catch {}
      waits.push(waitExit(st, 1200));
      if (st.unit && sandbox?.stopScope) waits.push(sandbox.stopScope(st.unit, { force: true }).catch(() => false));
    }
    await Promise.allSettled(waits);
  }

  return {
    start,
    stop,
    restart,
    sendInput,
    history,
    status,
    allStatus,
    clearLogs,
    forget,
    startAll,
    shutdown,
    append,
    logFile,
    appRoot,
    states,
    ownerExpired,
    dependencyStatus,
    missingDependencies,
  };
}

module.exports = { createProcessManager };
