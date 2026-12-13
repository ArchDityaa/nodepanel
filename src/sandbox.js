'use strict';
/**
 * Sandbox P1 — penegakan resource + isolasi user OS per aplikasi.
 *
 * Resource: proses aplikasi dibungkus `systemd-run --user --scope` dengan
 * properti cgroup v2 dari kolom resource per server (custom resource ala
 * Pterodactyl, lihat src/resources.js):
 *   CPUQuota=<cpu>% · MemoryMax=<mem>M · MemorySwapMax=<swap> ·
 *   TasksMax=<pid> · IOWeight=<io>
 * Nilai unlimited (cpu/mem/disk/pid = 0, swap = -1) membuat properti terkait
 * tidak ditulis (= batas cgroup tak terbatas) atau ditulis `infinity`.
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
const { execFileSync, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Bangun daftar properti cgroup (`Key=Value`) dari resource sebuah app.
 * Fungsi murni agar bisa diuji tanpa systemd. Konvensi unlimited ada di
 * src/resources.js; nilai yang tidak dikenal jatuh ke default aman
 * (swap mati, PID 512) seperti perilaku sebelum field ini ada.
 */
function buildCgroupProps(app = {}) {
  const cpu = Number(app?.cpu_limit) || 0;
  const mem = Number(app?.mem_limit) || 0;
  const swap = Number(app?.swap_limit) || 0;
  const pidsRaw = app?.pids_limit === undefined || app?.pids_limit === null ? 512 : Number(app.pids_limit);
  const io = Number(app?.io_weight) || 0;
  const props = [];
  if (cpu > 0) props.push(`CPUQuota=${Math.round(cpu)}%`);
  if (mem > 0) props.push(`MemoryMax=${Math.round(mem)}M`);
  if (swap === -1) props.push('MemorySwapMax=infinity');
  else if (swap > 0) props.push(`MemorySwapMax=${Math.round(swap)}M`);
  else props.push('MemorySwapMax=0');
  if (pidsRaw === 0) props.push('TasksMax=infinity');
  else if (pidsRaw > 0) props.push(`TasksMax=${Math.round(pidsRaw)}`);
  else props.push('TasksMax=512');
  if (io >= 10 && io <= 1000) props.push(`IOWeight=${Math.round(io)}`);
  return props;
}

function resourceSummary(app = {}) {
  const cpu = Number(app?.cpu_limit) || 0;
  const mem = Number(app?.mem_limit) || 0;
  const pids = app?.pids_limit === undefined || app?.pids_limit === null ? 512 : Number(app.pids_limit);
  const parts = [
    `CPU ${cpu > 0 ? `${Math.round(cpu)}%` : '∞'}`,
    `RAM ${mem > 0 ? `${Math.round(mem)} MiB` : '∞'}`,
    `PID ${pids > 0 ? Math.round(pids) : '∞'}`,
  ];
  return parts.join(' · ');
}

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

  /**
   * Beri user panel akses ACL ke sebuah path di pohon aplikasi.
   * Proses panel bukan pemilik folder `np_<slug>` (mode 2770), jadi tanpa ACL
   * panel hanya bisa membaca sebagian — dan ACL warisan dari folder induk
   * bisa terpotong mask untuk subfolder buatan proses aplikasi (mis. mkdir
   * 0755 membuat mask `r-x`, sehingga panel tidak bisa menulis ke dalamnya).
   * Fungsi ini memeriksa akses dulu (murah, tanpa sudo bila sudah cukup);
   * bila kurang, ia memasang `u:<panel>:rwX,m::rwx` lewat sudo — mask `rwx`
   * penting agar entri ACL benar-benar efektif untuk tulis. Untuk direktori
   * sekaligus dipasang default ACL agar file/subfolder baru mewarisi akses
   * panel. Kegagalan dilaporkan ke log panel, tidak ditelan senyap.
   *
   * @param {string} target path absolut
   * @param {{recursive?:boolean, withDefaults?:boolean, force?:boolean}} opts
   * @returns {boolean} true bila panel kini bisa mengakses path
   */
  function grantPanelAccess(target, { recursive = false, withDefaults = true, force = false } = {}) {
    if (!target) return false;
    let stat;
    try {
      stat = fs.statSync(target);
    } catch {
      return false;
    }
    const panelUser = (() => { try { return os.userInfo().username; } catch { return ''; } })();
    if (!panelUser) return false;
    const want = stat.isDirectory()
      ? fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK
      : fs.constants.R_OK | fs.constants.W_OK;
    if (!force) {
      try {
        fs.accessSync(target, want);
        return true;
      } catch {}
    }
    try {
      if (recursive) {
        sudoRun(['setfacl', '-R', '-m', `u:${panelUser}:rwX,m::rwx`, target], 180000);
        if (withDefaults) {
          try {
            sudoRun(['find', target, '-type', 'd', '-exec', 'setfacl', '-d', '-m', `u:${panelUser}:rwx,m::rwx`, '{}', '+'], 180000);
          } catch {}
        }
      } else {
        sudoRun(['setfacl', '-m', `u:${panelUser}:rwX,m::rwx`, target], 30000);
        if (withDefaults && stat.isDirectory()) {
          try {
            sudoRun(['setfacl', '-d', '-m', `u:${panelUser}:rwx,m::rwx`, target], 30000);
          } catch {}
        }
      }
      fs.accessSync(target, want);
      return true;
    } catch (err) {
      console.warn(
        `[sandbox] Panel tidak bisa mengakses ${target} sebagai ${panelUser}: ${err.message}. ` +
          'Pastikan paket "acl" (setfacl) dan sudo NOPASSWD terpasang untuk user panel; operasi file akan EACCES sampai akses diperbaiki.'
      );
      return false;
    }
  }

  /**
   * Serahkan kepemilikan path (file/subfolder) kepada user Unix aplikasi
   * lewat sudo `chown`. Dipakai setelah panel membuat file/folder baru di
   * pohon aplikasi: tanpa ini file hasil upload adalah milik panel dengan
   * mode yang tidak bisa ditulis proses aplikasi (group saja yang cocok).
   * No-op bila user aplikasi belum ada (provisioning saat start berikutnya
   * akan men-chown seluruh pohon).
   */
  function chownToAppUser(slug, target, { recursive = false } = {}) {
    const user = sanitizeUser(slug);
    if (!target || !fs.existsSync(target) || !passwdEntry(user)) return false;
    try {
      sudoRun(['chown', ...(recursive ? ['-R'] : []), `${user}:${user}`, target], recursive ? 180000 : 30000);
      return true;
    } catch (err) {
      console.warn(`[sandbox] Gagal chown ${target} ke ${user}: ${err.message}`);
      return false;
    }
  }

  /**
   * Hapus pohon direktori sebagai fallback sudo. `fs.rmSync` oleh panel bisa
   * gagal pada subfolder aplikasi yang tidak bisa ditulis panel (ACL mask);
   * `rm -rf` lewat sudo selalu bisa. Hanya untuk path internal tepercaya.
   */
  function removeTree(target) {
    if (!target || !fs.existsSync(target)) return false;
    try {
      fs.rmSync(target, { recursive: true, force: true });
      if (!fs.existsSync(target)) return true;
    } catch {}
    try {
      sudoRun(['rm', '-rf', target], 180000);
    } catch (err) {
      console.warn(`[sandbox] Gagal menghapus ${target}: ${err.message}`);
    }
    return !fs.existsSync(target);
  }

  // --- Pembersihan scope systemd yatim ---
  // Proses aplikasi berada di cgroup scope-nya sendiri dengan session
  // tersendiri (sudo), sehingga kill pada process-group `systemd-run` oleh
  // panel TIDAK pernah sampai ke proses aplikasi. Bila panel restart/kill,
  // proses lama bisa bertahan sebagai yatim (PPid 1) di scope yang sama —
  // spawn berikutnya lalu gagal "unit was already loaded" secara abadi.
  // Satu-satunya cara andal menghentikannya: minta systemd menghentikan
  // unit, lalu bunuh sisa PID yang masih ada di cgroup scope via sudo.
  function systemctlEnv() {
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    const runtimeDir = process.env.XDG_RUNTIME_DIR || (uid !== null ? `/run/user/${uid}` : '');
    return {
      ...process.env,
      XDG_RUNTIME_DIR: runtimeDir,
      DBUS_SESSION_BUS_ADDRESS:
        process.env.DBUS_SESSION_BUS_ADDRESS ||
        (runtimeDir ? `unix:path=${runtimeDir}/bus` : process.env.DBUS_SESSION_BUS_ADDRESS || ''),
    };
  }

  function scopeControlGroup(unit) {
    try {
      const out = execFileSync('systemctl', ['--user', 'show', '-p', 'ControlGroup', '--value', unit], {
        encoding: 'utf8',
        timeout: 8000,
        env: systemctlEnv(),
      }).trim();
      if (out && out !== '') return out;
    } catch {}
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    return uid !== null ? `/user.slice/user-${uid}.slice/user-${uid}.service/app.slice/${unit}` : '';
  }

  function scopePids(unit) {
    const cg = scopeControlGroup(unit);
    if (!cg) return [];
    try {
      return fs
        .readFileSync(`/sys/fs/cgroup${cg}/cgroup.procs`, 'utf8')
        .split('\n')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isInteger(n) && n > 0);
    } catch {
      return [];
    }
  }

  /**
   * Hentikan sebuah scope systemd milik panel sampai benar-benar mati:
   * `systemctl --user stop` (best effort), lalu bunuh PID yang masih ada
   * di cgroup scope lewat sudo. Mengembalikan true bila tidak ada sisa.
   */
  async function stopScope(unit, { force = false } = {}) {
    if (!unit) return true;
    try {
      await execFileAsync('systemctl', ['--user', 'stop', unit], { timeout: force ? 5000 : 10000, env: systemctlEnv() });
    } catch {}
    let pids = scopePids(unit);
    if (pids.length) {
      const signal = force ? '-9' : '-TERM';
      try {
        sudoRun(['kill', signal, ...pids.map(String)], 15000);
      } catch {
        for (const pid of pids) {
          try {
            process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
          } catch {}
        }
      }
      await new Promise((r) => setTimeout(r, 300));
      pids = scopePids(unit);
    }
    try {
      await execFileAsync('systemctl', ['--user', 'reset-failed', unit], { timeout: 8000, env: systemctlEnv() });
    } catch {}
    return pids.length === 0;
  }

  /**
   * Bersihkan scope utama sebuah app yang masih aktif/failed padahal panel
   * ini tidak melacak proses apa pun untuknya (sisa sesi panel sebelumnya).
   * Dipanggil manager.start sebelum spawn — hanya aman karena start()
   * sudah return lebih dulu bila proses memang sedang dilacak berjalan.
   * Mengembalikan true bila ada scope basi yang dibersihkan.
   */
  async function clearStaleScope(slug) {
    const unit = sanitizeUnit(slug);
    if (!cgroupAvailable()) return false;
    let state = '';
    try {
      state = execFileSync('systemctl', ['--user', 'show', '-p', 'ActiveState', '--value', unit], {
        encoding: 'utf8',
        timeout: 8000,
        env: systemctlEnv(),
      }).trim();
    } catch {
      return false;
    }
    if (state === 'active' || state === 'activating' || state === 'deactivating') {
      console.warn(`[sandbox] Membersihkan scope basi ${unit} (status ${state}) dari sesi panel sebelumnya…`);
      await stopScope(unit, { force: true });
      return true;
    }
    if (state === 'failed') {
      try {
        await execFileAsync('systemctl', ['--user', 'reset-failed', unit], { timeout: 8000, env: systemctlEnv() });
      } catch {}
      return true;
    }
    return false;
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
    // Cache per-slug hanya boleh dilewati bila root TERBUKTI masih bisa
    // diakses panel. Pohon folder bisa diganti di tengah jalan (import
    // replace, restore backup) di dalam proses yang sama — pohon baru itu
    // belum punya ACL panel sama sekali, dan root yang tak terakses adalah
    // sinyalnya untuk menjalankan perbaikan rekursif lagi.
    if (panelAccessAttempted.has(slug)) {
      try {
        fs.accessSync(appRoot, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
        return;
      } catch {}
    }
    panelAccessAttempted.add(slug);
    const panelUser = (() => { try { return os.userInfo().username; } catch { return ''; } })();
    if (!panelUser || panelUser === user) return;
    try {
      const groups = execFileSync('id', ['-Gn', panelUser], { encoding: 'utf8', timeout: 5000 }).trim().split(/\s+/);
      if (!groups.includes(user)) sudoRun(['usermod', '-aG', user, panelUser]);
    } catch {}
    // Lapis ACL — satu-satunya jalur untuk proses panel yang sudah terlanjur
    // jalan sebelum grup aplikasi dibuat. `force` agar seluruh pohon
    // diperbaiki (mask + default ACL subfolder), bukan hanya root yang
    // kebetulan sudah bisa diakses. Kegagalan dicatat grantPanelAccess dan
    // slug tidak ditandai selesai agar start berikutnya mencoba lagi.
    if (!grantPanelAccess(appRoot, { recursive: true, force: true })) panelAccessAttempted.delete(slug);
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
        sudoRun(['find', appRoot, '-type', 'f', '-exec', 'chmod', 'g=rwX,o-rwx', '{}', '+'], 120000);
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
    const cgroupProps = buildCgroupProps(app || {});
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
        ...cgroupProps.flatMap((prop) => ['-p', prop]),
        `--unit=${unit}`,
        outFile, ...outArgs,
      ];
      outFile = 'systemd-run';
      cgroupApplied = true;
    }

    const note = [
      cgroupApplied ? `${resourceSummary(app || {})} (cgroup)` : 'tanpa batas cgroup',
      user ? `user ${user}` : 'user panel',
    ].join(' · ');
    return { file: outFile, args: outArgs, user, cgroup: cgroupApplied, unit, note };
  }

  function wrapShell({ app, command, env = {}, cgroup = true, appRoot = null, uniqueUnit = false }) {
    return wrapArgv({ app, file: '/bin/sh', args: ['-c', command], env, cgroup, appRoot, uniqueUnit });
  }

  return { wrapArgv, wrapShell, ensureAppUser, sanitizeUser, sanitizeUnit, cgroupAvailable, cgroupOn, isolationOn, buildCgroupProps, grantPanelAccess, chownToAppUser, removeTree, stopScope, clearStaleScope };
}

module.exports = { createSandbox, sanitizeUser, sanitizeUnit, buildCgroupProps, resourceSummary };
