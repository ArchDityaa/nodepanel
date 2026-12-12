'use strict';
/**
 * Sandbox P1 — penegakan resource + isolasi user OS per aplikasi.
 *
 * Resource: proses aplikasi dibungkus `systemd-run --user --scope` dengan
 * properti cgroup v2 dari kolom apps.cpu_limit (vCPU) & apps.mem_limit (MiB):
 *   CPUQuota=<cpu*100>% · MemoryMax=<mem>M · MemorySwapMax=0 · TasksMax=512
 * Bila systemd-run tidak bisa dipakai (probe gagal), proses tetap jalan
 * tanpa bungkus dan pemanggil mencatatnya di log (tidak pernah menghalangi start).
 *
 * Isolasi: bila user Unix `np_<slug>` ada (dibuat best-effort lewat sudo
 * bila panel punya izin NOPASSWD), proses dijalankan sebagai user itu
 * sehingga tidak bisa membaca folder aplikasi lain (direktori aplikasi
 * 2770 owner=user aplikasi, grupnya sendiri; user panel menjadi anggota
 * semua grup aplikasi agar file manager tetap bekerja).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

function sanitizeUser(slug) {
  const clean = String(slug || 'app').toLowerCase().replace(/[^a-z0-9_]/g, '_').replace(/^_+|_+$/g, '') || 'app';
  return `np_${clean}`.slice(0, 30);
}

function sanitizeUnit(slug) {
  const clean = String(slug || 'app').toLowerCase().replace(/[^a-z0-9_.\-]/g, '-').slice(0, 48);
  return `nodepanel-${clean}.scope`;
}

function passwdEntry(name) {
  try {
    for (const line of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) {
      const parts = line.split(':');
      if (parts[0] === name) return { name, uid: Number(parts[2]), gid: Number(parts[3]), home: parts[5], shell: parts[6] };
    }
  } catch {}
  return null;
}

function createSandbox({ getSetting, dataDir } = {}) {
  const truthy = (key, fallback) => {
    try {
      const v = getSetting ? getSetting(key, fallback) : fallback;
      return v === true || v === 1 || v === '1' || v === 'true';
    } catch {
      return fallback;
    }
  };
  const cgroupOn = () => truthy('cgroup_enforcement', true);
  const isolationOn = () => truthy('app_unix_isolation', true);

  let cgroupProbe = null;
  function cgroupAvailable() {
    if (cgroupProbe !== null) return cgroupProbe;
    try {
      execFileSync('systemd-run', ['--user', '--scope', '--quiet', '--collect', '/bin/true'], {
        timeout: 8000,
        stdio: 'ignore',
      });
      cgroupProbe = true;
    } catch {
      cgroupProbe = false;
    }
    return cgroupProbe;
  }

  const sudoCache = new Map();
  const ensureAttempted = new Set();
  function sudoAsOk(user) {
    if (sudoCache.has(user)) return sudoCache.get(user);
    let ok = false;
    try {
      execFileSync('sudo', ['-n', '-u', user, '/bin/true'], { timeout: 8000, stdio: 'ignore' });
      ok = true;
    } catch {
      ok = false;
    }
    sudoCache.set(user, ok);
    return ok;
  }

  const panelAccessAttempted = new Set();
  /**
   * User panel harus tetap bisa mengelola file aplikasi (file manager,
   * backup, import) walau proses aplikasi berjalan sebagai user lain.
   * Dua lapis: keanggotaan grup aplikasi + ACL POSIX user:panel (lapis ini
   * yang bekerja bahkan untuk proses panel yang sudah berjalan sebelum
   * grup ditambahkan — systemd user service tidak membaca grup baru).
   */
  function ensurePanelAccess(slug, user, appRoot) {
    if (panelAccessAttempted.has(slug)) return;
    panelAccessAttempted.add(slug);
    const panelUser = (() => { try { return os.userInfo().username; } catch { return ''; } })();
    if (!panelUser || panelUser === user) return;
    try {
      const groups = execFileSync('id', ['-Gn', panelUser], { encoding: 'utf8', timeout: 5000 }).trim().split(/\s+/);
      if (!groups.includes(user)) sudoRun(['usermod', '-aG', user, panelUser]);
    } catch {}
    let panelCanAccess = false;
    try {
      fs.accessSync(appRoot, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
      panelCanAccess = true;
    } catch {}
    if (!panelCanAccess) {
      try {
        sudoRun(['setfacl', '-R', '-m', `u:${panelUser}:rwX`, appRoot], 180000);
        sudoRun(['setfacl', '-d', '-m', `u:${panelUser}:rwx`, appRoot]);
      } catch {}
    }
  }

  const traverseAttempted = new Set();
  /**
   * User aplikasi harus bisa MENEMBUS (--x saja, tanpa baca/tulis) setiap
   * folder induk menuju folder aplikasinya — misalnya home user panel
   * yang privat (750) menghalangi eksekusi binary runtime Node.
   * ACL traverse-only tidak membuka isi folder lain.
   */
  function ensurePathTraverse(user, appRoot) {
    if (traverseAttempted.has(user)) return;
    traverseAttempted.add(user);
    try {
      const chain = [];
      let cur = path.dirname(path.resolve(appRoot));
      while (cur && cur !== '/') {
        chain.push(cur);
        cur = path.dirname(cur);
      }
      for (const dir of chain) {
        try {
          const st = fs.statSync(dir);
          if (!(st.mode & 0o001)) sudoRun(['setfacl', '-m', `u:${user}:--x`, dir]);
        } catch {}
      }
    } catch {}
  }

  function sudoRun(args, timeout = 30000) {
    return execFileSync('sudo', ['-n', ...args], { encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] });
  }

  /**
   * Pastikan user Unix aplikasi ada + kepemilikanizin folder beres.
   * Mengembalikan nama user bila siap dipakai, atau null bila tidak
   * (isolasi mati / sudo tidak tersedia / pembuatan gagal).
   */
  function ensureAppUser(slug, appRoot) {
    if (!isolationOn() || !appRoot) return null;
    const user = sanitizeUser(slug);
    let entry = passwdEntry(user);
    if (!entry) {
      if (ensureAttempted.has(slug)) return null;
      ensureAttempted.add(slug);
      try {
        sudoRun(['useradd', '-d', appRoot, '-s', '/bin/bash', user]);
        try {
          sudoRun(['usermod', '-aG', user, os.userInfo().username]);
        } catch {}
        entry = passwdEntry(user);
      } catch {
        return null;
      }
      if (!entry) return null;
    }
    // Kepemilikan folder: hanya diperbaiki bila root belum milik user aplikasi,
    // agar start berikutnya tidak memindai ulang seluruh node_modules.
    try {
      const st = fs.statSync(appRoot);
      if (st.uid !== entry.uid) {
        sudoRun(['chown', '-R', `${user}:${user}`, appRoot], 180000);
        sudoRun(['find', appRoot, '-type', 'd', '-exec', 'chmod', '2770', '{}', '+'], 120000);
        sudoRun(['find', appRoot, '-type', 'f', '-exec', 'chmod', 'g=rw,o-rwx', '{}', '+'], 120000);
      }
    } catch {}
    ensurePanelAccess(slug, user, appRoot);
    ensurePathTraverse(user, appRoot);
    return sudoAsOk(user) ? user : null;
  }

  /**
   * Bungkus argv perintah aplikasi. Urutan: [systemd-run scope] sudo -u <appuser> <perintah>.
   * @returns {{file:string,args:string[],user:string|null,cgroup:boolean,unit:string,note:string}}
   */
  function wrapArgv({ app, file, args, env = {}, cgroup = true, appRoot = null, uniqueUnit = false }) {
    const slug = app?.slug || 'app';
    const cpu = Math.max(1, Number(app?.cpu_limit) || 1);
    const mem = Math.max(64, Number(app?.mem_limit) || 1024);
    let outFile = file;
    let outArgs = [...args];
    let user = null;

    const root = appRoot || (dataDir && app ? `${dataDir}/apps/${slug}` : null);
    user = ensureAppUser(slug, root);
    if (user) {
      const keys = Object.keys(env).filter((k) => ENV_KEY_RE.test(k));
      outArgs = [
        '-n', '-u', user,
        `--preserve-env=${keys.join(',')}`,
        '/bin/sh', '-c', 'umask 0007; exec "$@"', 'nodepanel-inner',
        outFile, ...outArgs,
      ];
      outFile = 'sudo';
    }

    let cgroupApplied = false;
    // Unit unik untuk proses sesaat (install/jadwal): nama scope proses utama
    // bisa sedang terpakai aplikasi yang sama — bentrok membuat start gagal.
    const unit = uniqueUnit
      ? sanitizeUnit(slug).replace(/\.scope$/, `-${randomBytes(3).toString('hex')}.scope`)
      : sanitizeUnit(slug);
    if (cgroup && cgroupOn() && cgroupAvailable()) {
      outArgs = [
        '--user', '--scope', '--quiet', '--collect',
        '-p', `CPUQuota=${cpu * 100}%`,
        '-p', `MemoryMax=${mem}M`,
        '-p', 'MemorySwapMax=0',
        '-p', 'TasksMax=512',
        `--unit=${unit}`,
        outFile, ...outArgs,
      ];
      outFile = 'systemd-run';
      cgroupApplied = true;
    }

    const note = [
      cgroupApplied ? `CPU ${cpu} vCPU · RAM maks ${mem} MiB (cgroup)` : 'tanpa batas cgroup',
      user ? `user ${user}` : 'user panel',
    ].join(' · ');
    return { file: outFile, args: outArgs, user, cgroup: cgroupApplied, unit, note };
  }

  function wrapShell({ app, command, env = {}, cgroup = true, appRoot = null, uniqueUnit = false }) {
    return wrapArgv({ app, file: '/bin/sh', args: ['-c', command], env, cgroup, appRoot, uniqueUnit });
  }

  return { wrapArgv, wrapShell, ensureAppUser, sanitizeUser, sanitizeUnit, cgroupAvailable, cgroupOn, isolationOn };
}

module.exports = { createSandbox, sanitizeUser, sanitizeUnit };
