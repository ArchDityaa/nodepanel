'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { ensureDir, randomId, slugify, isPortFree, pickFreePort } = require('./util');
const { getTemplate, TEMPLATES } = require('./templates');
const {
  RESOURCE_FIELDS,
  DEFAULTS,
  canonicalField,
  extractResources,
  resolveResources,
  diffResources,
  describeResources,
} = require('./resources');

function createApps({ db, dataDir, manager, runtimes, audit, getTunnelUrl, getSetting, sandbox, broadcast }) {
  const appsDir = ensureDir(path.join(dataDir, 'apps'));
  const backupsDir = ensureDir(path.join(dataDir, 'backups'));
  // Satu instalasi npm per aplikasi dalam satu waktu: dua npm bersamaan di
  // node_modules yang sama merusak pohon (ENOTEMPTY/reify) — penyebab
  // "install selesai tapi dependensi kosong" yang pernah terjadi.
  const installing = new Map();
  // Waktu mulai install per slug, diekspos ke UI agar bisa menampilkan
  // "menginstall… (12 dtk)" walau halaman dibuka di tengah proses.
  const installingAt = new Map();

  // Default resource server baru dari Pengaturan panel (default_*_limit).
  function panelDefaultResources() {
    const raw = {};
    for (const field of RESOURCE_FIELDS) raw[field] = getSetting ? getSetting(`default_${field}`, DEFAULTS[field]) : DEFAULTS[field];
    try {
      return resolveResources(raw, { canSet: true, defaults: DEFAULTS });
    } catch {
      return { ...DEFAULTS };
    }
  }

  /**
   * Hapus file/pohon di dalam folder aplikasi secara tahan izin: panel
   * bukan pemilik pohon `np_<slug>`, sehingga `fs.rmSync` telanjang bisa
   * gagal di subfolder yang ACL-nya termask. Urutan: perbaiki ACL panel →
   * rmSync → fallback `rm -rf` lewat sudo (sandbox.removeTree).
   */
  function removeAny(target, { recursive = false } = {}) {
    if (!target || !fs.existsSync(target)) return false;
    if (sandbox?.grantPanelAccess) sandbox.grantPanelAccess(target, { recursive, withDefaults: false });
    try {
      fs.rmSync(target, { recursive, force: true });
    } catch {}
    if (fs.existsSync(target) && sandbox?.removeTree) sandbox.removeTree(target);
    return !fs.existsSync(target);
  }

  function settingInt(key, fallback) {
    try {
      const v = Number(getSetting ? getSetting(key, fallback) : fallback);
      return Number.isFinite(v) && v > 0 ? Math.floor(v) : fallback;
    } catch {
      return fallback;
    }
  }

  // Izin granul per anggota server (Fase C, meniru subusers Pterodactyl).
  const APP_PERMISSIONS = [
    { key: 'console', label: 'Lihat Konsol & log' },
    { key: 'power', label: 'Start / Stop / Restart / Kill' },
    { key: 'terminal', label: 'Terminal aplikasi' },
    { key: 'files.read', label: 'File: baca & unduh' },
    { key: 'files.write', label: 'File: tulis, unggah, hapus' },
    { key: 'database', label: 'Database (SQLite)' },
    { key: 'schedules', label: 'Jadwal (cron)' },
    { key: 'backups', label: 'Backup & restore' },
    { key: 'startup', label: 'Startup, limit & pengaturan server' },
    { key: 'users', label: 'Kelola anggota server' },
  ];
  const PERMISSION_KEYS = new Set(APP_PERMISSIONS.map((p) => p.key));

  function parsePermissions(raw) {
    try {
      const arr = JSON.parse(raw || '[]');
      return Array.isArray(arr) ? arr.filter((p) => PERMISSION_KEYS.has(p) || p === '*') : [];
    } catch {
      return [];
    }
  }

  function memberRow(appId, userId) {
    if (!appId || !userId) return null;
    return db.prepare('SELECT * FROM app_members WHERE app_id = ? AND user_id = ?').get(appId, userId) || null;
  }

  function accessOf(user, app) {
    if (!app) return { role: null, permissions: [] };
    if (!user || user.role === 'admin') return { role: user ? 'admin' : 'owner', permissions: APP_PERMISSIONS.map((p) => p.key) };
    if (app.owner_id && app.owner_id === user.id) return { role: 'owner', permissions: APP_PERMISSIONS.map((p) => p.key) };
    const member = memberRow(app.id, user.id);
    if (member) return { role: 'member', permissions: parsePermissions(member.permissions) };
    return { role: null, permissions: [] };
  }

  // Admin melihat semua; pemilik semua izin; anggota sesuai izinnya.
  // Tanpa konteks user (panggilan internal) dianggap tepercaya.
  // perm=null berarti "punya akses apa pun ke server ini".
  function canAccess(user, app, perm = null) {
    if (!app) return false;
    if (!user || user.role === 'admin') return true;
    const access = accessOf(user, app);
    if (!access.role) return false;
    if (!perm) return true;
    return access.permissions.includes('*') || access.permissions.includes(perm);
  }

  function assertCanManageMembers(actor, app) {
    if (!actor || actor.role === 'admin') return;
    if (app.owner_id === actor.id) return;
    if (canAccess(actor, app, 'users')) return;
    const err = new Error('Izin mengelola anggota server tidak dimiliki.');
    err.status = 403;
    throw err;
  }

  function validatePermissions(raw) {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.filter((p) => PERMISSION_KEYS.has(p)))];
  }

  function ownerRowOf(app) {
    if (!app?.owner_id) return null;
    return db.prepare('SELECT id, username, name, role FROM users WHERE id = ?').get(app.owner_id) || null;
  }

  function assertQuotaForOwner(owner) {
    if (!owner || owner.role === 'admin') return;
    const max = settingInt('max_apps_per_user', 5);
    const count = db.prepare('SELECT COUNT(*) AS n FROM apps WHERE owner_id = ?').get(owner.id).n;
    if (count >= max) {
      const err = new Error(`Kuota server untuk akun ini sudah mencapai batas maksimal ${max} aplikasi.`);
      err.status = 403;
      throw err;
    }
  }

  function usedPorts(exceptSlug) {
    return new Set(
      db
        .prepare('SELECT slug, port FROM apps')
        .all()
        .filter((a) => a.slug !== exceptSlug)
        .map((a) => a.port)
    );
  }

  function decorate(app, user = null) {
    if (!app) return null;
    const access = accessOf(user, app);
    const st = manager.states.get(app.slug);
    const status = st?.status || 'stopped';
    const tunnel = getTunnelUrl();
    const node = db.prepare('SELECT * FROM nodes WHERE id = ?').get(app.node_id) || {
      name: 'sg-01',
      location: 'Singapura',
    };
    const template = getTemplate(app.template);
    const backups = db
      .prepare('SELECT COUNT(*) AS n FROM backups WHERE app_id = ?')
      .get(app.id).n;
    const runtime = runtimes.installedVersion(app.node_version);
    const owner = ownerRowOf(app);
    return {
      ...app,
      owner,
      owner_username: owner ? owner.username : null,
      auto_start: !!app.auto_start,
      auto_restart: !!app.auto_restart,
      public: !!app.public,
      status,
      running: status === 'running' || status === 'starting',
      pid: st?.pid || null,
      started_at: st?.startedAt || null,
      uptime: st?.startedAt && st.child ? Date.now() - st.startedAt : 0,
      node,
      template_label: template.label,
      template_short: template.short,
      runtime_version: runtime || `${app.node_version}.x`,
      address: `localhost:${app.port}`,
      public_url: tunnel ? `${tunnel}/s/${app.slug}/` : '',
      backup_count: backups,
      resources: describeResources(app),
      installing: installing.has(app.slug),
      install_started_at: installingAt.get(app.slug) || null,
      my_role: access.role,
      my_permissions: access.permissions,
    };
  }

  function list(user = null) {
    const rows =
      !user || user.role === 'admin'
        ? db.prepare('SELECT * FROM apps ORDER BY created_at ASC').all()
        : db
            .prepare(
              `SELECT a.* FROM apps a
               LEFT JOIN app_members m ON m.app_id = a.id AND m.user_id = ?
               WHERE a.owner_id = ? OR m.user_id IS NOT NULL
               ORDER BY a.created_at ASC`
            )
            .all(user.id, user.id);
    return rows.map((row) => decorate(row, user));
  }

  function get(slug, user = null) {
    const app = decorate(db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug), user);
    if (!app) return null;
    if (user && !canAccess(user, app)) return null;
    return app;
  }

  function getById(id, user = null) {
    const app = decorate(db.prepare('SELECT * FROM apps WHERE id = ?').get(id), user);
    if (!app) return null;
    if (user && !canAccess(user, app)) return null;
    return app;
  }

  function requireApp(slug, user = null, perm = null) {
    const raw = db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug);
    if (!raw) {
      const err = new Error('Aplikasi tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    if (user && !canAccess(user, raw, perm)) {
      const access = accessOf(user, raw);
      const err =
        perm && access.role
          ? Object.assign(new Error(`Izin "${perm}" tidak dimiliki untuk server ini.`), { status: 403 })
          : Object.assign(new Error('Aplikasi tidak ditemukan.'), { status: 404 });
      throw err;
    }
    return decorate(raw, user);
  }

  async function uniqueSlug(name) {
    const base = slugify(name);
    let slug = base;
    let i = 1;
    while (db.prepare('SELECT id FROM apps WHERE slug = ?').get(slug)) {
      i += 1;
      slug = `${base}-${i}`;
    }
    return slug;
  }

  async function choosePort(requested, exceptSlug) {
    const used = usedPorts(exceptSlug);
    if (requested) {
      const port = Number(requested);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) {
        const err = new Error('Port harus 1024–65535.');
        err.status = 400;
        throw err;
      }
      if (used.has(port)) {
        const err = new Error(`Port ${port} sudah dipakai aplikasi lain.`);
        err.status = 409;
        throw err;
      }
      if (!(await isPortFree(port))) {
        const err = new Error(`Port ${port} sedang dipakai proses lain di sistem.`);
        err.status = 409;
        throw err;
      }
      return port;
    }
    let port = 3001;
    while (used.has(port) || !(await isPortFree(port))) port += 1;
    if (port > 65535) throw new Error('Tidak ada port kosong.');
    return port;
  }

  async function create(input, user) {
    const name = String(input.name || '').trim();
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{1,40}$/.test(name)) {
      const err = new Error('Nama server 2–41 karakter (huruf, angka, spasi, titik, garis).');
      err.status = 400;
      throw err;
    }
    const template = getTemplate(input.template);
    const nodeVersion = runtimes.SUPPORTED.includes(String(input.node_version))
      ? String(input.node_version)
      : '20';
    const packageManager = ['npm', 'pnpm', 'yarn'].includes(input.package_manager)
      ? input.package_manager
      : 'npm';
    // Pemilik aplikasi: pembuatnya, kecuali admin yang menunjuk pemilik lain.
    let ownerId = user?.id || null;
    let ownerRow = ownerId ? db.prepare('SELECT * FROM users WHERE id = ?').get(ownerId) : null;
    if (user?.role === 'admin' && input.owner_id) {
      ownerRow = db.prepare('SELECT * FROM users WHERE id = ?').get(input.owner_id) || null;
      if (!ownerRow) {
        const err = new Error('Pemilik aplikasi tidak ditemukan.');
        err.status = 400;
        throw err;
      }
      ownerId = ownerRow.id;
    }
    if (!ownerId) {
      ownerRow = db.prepare("SELECT * FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1").get() || null;
      ownerId = ownerRow ? ownerRow.id : null;
    }
    assertQuotaForOwner(ownerRow);
    // Custom resource: hanya admin (atau pemanggil internal tepercaya) yang
    // boleh memilih limit; operator selalu mendapat default panel.
    const defaultResources = panelDefaultResources();
    const resources = resolveResources(input, {
      canSet: !user || user.role === 'admin',
      defaults: defaultResources,
    });
    const resourceDiff = diffResources(defaultResources, resources);
    const port = await choosePort(input.port);
    const slug = await uniqueSlug(name);
    const root = path.join(appsDir, slug);
    ensureDir(root);
    for (const [rel, content] of Object.entries(template.files)) {
      const target = path.join(root, rel);
      ensureDir(path.dirname(target));
      let body = content;
      if (rel === 'package.json') {
        try {
          const pkg = JSON.parse(body);
          pkg.name = slug;
          body = `${JSON.stringify(pkg, null, 2)}\n`;
        } catch {}
      }
      fs.writeFileSync(target, body);
    }
    const mainFile = input.main_file ? String(input.main_file) : template.mainFile;
    const startCommand = input.start_command ? String(input.start_command) : template.startCommand;
    const envText = input.env !== undefined ? String(input.env) : template.files['.env'] || '';
    const now = new Date().toISOString();
    const id = randomId();
    db.prepare(
      `INSERT INTO apps (id, slug, name, template, node_version, package_manager, main_file, start_command, port, env, auto_start, auto_restart, public, node_id, owner_id, cpu_limit, mem_limit, disk_limit, swap_limit, pids_limit, io_weight, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      slug,
      name,
      template.id,
      nodeVersion,
      packageManager,
      mainFile,
      startCommand,
      port,
      envText,
      input.auto_start === false ? 0 : 1,
      input.auto_restart === false ? 0 : 1,
      input.public === false ? 0 : 1,
      'local',
      ownerId,
      resources.cpu_limit,
      resources.mem_limit,
      resources.disk_limit,
      resources.swap_limit,
      resources.pids_limit,
      resources.io_weight,
      now,
      now
    );
    audit.log({
      appId: id,
      userId: user?.id,
      action: 'app.create',
      detail: resourceDiff ? `${name} · ${template.label} · ${resourceDiff}` : `${name} · ${template.label}`,
    });
    const app = get(slug, user);

    // Siapkan runtime + dependency + jalankan di latar belakang.
    if (input.install !== false || input.start !== false) {
      (async () => {
        try {
          manager.append(slug, `[daemon] Menyiapkan runtime Node.js ${nodeVersion}…`, 'daemon');
          await runtimes.ensureVersion(nodeVersion);
          manager.append(slug, `[daemon] Runtime Node.js ${runtimes.installedVersion(nodeVersion) || nodeVersion} siap`, 'daemon');
          if (input.install !== false) {
            await install(slug, user);
          }
          if (input.start !== false) {
            await manager.start(slug);
          }
        } catch (err) {
          manager.append(slug, `[daemon] Persiapan gagal: ${err.message}`, 'daemon');
        }
      })();
    }
    return app;
  }

  function update(slug, patch, user) {
    const app = requireApp(slug, user);
    // Custom resource hanya untuk administrator (ala Pterodactyl): pemilik/
    // anggota boleh mengubah startup biasa, tetapi tidak boleh menaikkan/
    // menurunkan limit servernya sendiri. Nilai yang sama persis diabaikan.
    const resourcePatch = extractResources(patch || {});
    if (user && user.role !== 'admin') {
      for (const field of RESOURCE_FIELDS) {
        if (resourcePatch[field] === undefined) continue;
        const current = app[field] === undefined || app[field] === null ? DEFAULTS[field] : Number(app[field]);
        if (resourcePatch[field] !== current) {
          const err = new Error('Hanya administrator yang dapat mengubah batas sumber daya server.');
          err.status = 403;
          throw err;
        }
      }
    }
    const fields = [];
    const values = [];
    const map = {
      name: (v) => String(v).trim(),
      node_version: (v) => (runtimes.SUPPORTED.includes(String(v)) ? String(v) : app.node_version),
      package_manager: (v) => (['npm', 'pnpm', 'yarn'].includes(v) ? v : app.package_manager),
      main_file: (v) => String(v).trim(),
      start_command: (v) => String(v).trim(),
      env: (v) => String(v),
      auto_start: (v) => (v ? 1 : 0),
      auto_restart: (v) => (v ? 1 : 0),
      public: (v) => (v ? 1 : 0),
      backup_limit: (v) => Math.max(0, Math.min(1000, Math.floor(Number(v) || 0))),
      owner_id: (v) => {
        if (user?.role !== 'admin') {
          const err = new Error('Hanya administrator yang dapat memindahkan kepemilikan aplikasi.');
          err.status = 403;
          throw err;
        }
        if (!v) return app.owner_id || null;
        const target = db.prepare('SELECT * FROM users WHERE id = ?').get(v);
        if (!target) {
          const err = new Error('Pemilik aplikasi tidak ditemukan.');
          err.status = 400;
          throw err;
        }
        if (target.id !== app.owner_id) assertQuotaForOwner(target);
        return target.id;
      },
    };
    for (const [key, fn] of Object.entries(map)) {
      if (patch[key] !== undefined) {
        fields.push(`${key} = ?`);
        values.push(fn(patch[key]));
      }
    }
    for (const field of RESOURCE_FIELDS) {
      if (resourcePatch[field] !== undefined) {
        fields.push(`${field} = ?`);
        values.push(resourcePatch[field]);
      }
    }
    if (patch.port !== undefined && Number(patch.port) !== app.port) {
      fields.push('port = ?');
      values.push(Number(patch.port));
    }
    if (!fields.length) return app;
    fields.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(app.id);
    db.prepare(`UPDATE apps SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    const resourceDiff = diffResources(app, resourcePatch);
    audit.log({
      appId: app.id,
      userId: user?.id,
      action: 'app.update',
      detail: resourceDiff ? `${app.name} · resource: ${resourceDiff}` : app.name,
    });
    return get(slug, user);
  }

  /** Ubah resource saja — khusus administrator (endpoint /resources). */
  function updateResources(slug, patch, user) {
    if (user && user.role !== 'admin') {
      const err = new Error('Hanya administrator yang dapat mengubah batas sumber daya server.');
      err.status = 403;
      throw err;
    }
    const only = {};
    for (const key of Object.keys(patch || {})) {
      if (canonicalField(key)) only[key] = patch[key];
    }
    return update(slug, only, user);
  }

  // Lockfile rusak = entri paket di package-lock.json kosong/tak berversi
  // padahal paketnya dideklarasikan, atau folder node_modules-nya tidak
  // punya package.json. npm tidak selalu pulih sendiri dari kondisi ini
  // (install berakhir kode 0 tetapi paket tetap kosong), jadi panel
  // membersihkan lockfile + folder kosong itu sebelum install berikutnya.
  function repairDamagedLock(app, appRoot) {
    if (app.package_manager !== 'npm') return false;
    try {
      // Pakai deteksi dependensi panel (termasuk cek file utama paket):
      // paket yang folder/package.json-nya ada tetapi filenya hilang
      // setelah install gagal di tengah juga termasuk rusak.
      const damaged = manager.dependencyStatus(app.slug).missing;
      if (!damaged.length) return false;
      manager.append(
        app.slug,
        `[npm] Lockfile/instalasi sebelumnya rusak (${damaged.join(', ')}). Membersihkan package-lock.json dan folder kosong terkait…`,
        'npm'
      );
      removeAny(path.join(appRoot, 'package-lock.json'));
      for (const dep of damaged) {
        removeAny(path.join(appRoot, 'node_modules', ...dep.split('/')), { recursive: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  function install(slug, user, opts = {}) {
    const app = requireApp(slug, user);
    if (installing.has(slug)) {
      manager.append(slug, '[daemon] Instalasi sudah berjalan — permintaan install kedua diabaikan.', 'daemon');
      return installing.get(slug);
    }
    const startedAt = Date.now();
    installingAt.set(slug, startedAt);
    if (broadcast) broadcast({ type: 'app-install', slug, installing: true, startedAt });
    const promise = runInstall(app, user, opts).finally(() => {
      installing.delete(slug);
      installingAt.delete(slug);
      if (broadcast) broadcast({ type: 'app-install', slug, installing: false, finishedAt: Date.now() });
    });
    installing.set(slug, promise);
    return promise;
  }

  function isInstalling(slug) {
    return installing.has(slug);
  }

  function runInstall(app, user, opts = {}) {
    const slug = app.slug;
    const startedAt = Date.now();
    let heartbeat = null;
    const fmtElapsed = (ms) => {
      const secs = Math.max(0, Math.round(ms / 1000));
      if (secs < 60) return `${secs} dtk`;
      return `${Math.floor(secs / 60)} mnt ${secs % 60} dtk`;
    };
    return new Promise(async (resolve, reject) => {
      let runtime;
      try {
        manager.append(slug, `[daemon] Menyiapkan runtime Node.js ${app.node_version}…`, 'daemon');
        runtime = await runtimes.ensureVersion(app.node_version, undefined, {
          // Progres unduhan runtime selama ini hanya ke stdout panel; teruskan
          // juga ke log aplikasi supaya Konsol tidak kosong saat Node diunduh.
          onProgress: (msg) => manager.append(slug, msg, 'daemon'),
        });
        manager.append(slug, `[daemon] Runtime Node.js ${runtime.version} siap`, 'daemon');
      } catch (err) {
        manager.append(slug, `[daemon] Runtime gagal disiapkan: ${err.message}`, 'daemon');
        return reject(err);
      }
      const pm = app.package_manager;
      const pmArgs =
        pm === 'npm'
          ? // Mode pipe mematikan progress npm; loglevel=info membuat tahap
            // lifecycle script & ringkasan tetap tercetak selama install.
            'install --no-audit --no-fund --loglevel=info'
          : pm === 'pnpm'
            ? // Reporter append-only = keluaran baris-per-baris untuk non-TTY.
              'install --reporter=append-only'
            : 'install';
      const cmd =
        pm === 'npm'
          ? `${path.join(runtime.dir, 'bin', 'npm')} ${pmArgs}`
          : `${path.join(runtime.dir, 'bin', 'corepack')} ${pm} ${pmArgs}`;
      const appRoot = path.join(appsDir, slug);
      const installEnv = {
        ...process.env,
        PATH: `${path.join(runtime.dir, 'bin')}:${process.env.PATH || ''}`,
        COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
        HOME: appRoot,
      };
      if (opts.clean) {
        manager.append(slug, '[npm] Install ulang BERSIH: menghapus node_modules dan package-lock.json…', 'npm');
        removeAny(path.join(appRoot, 'node_modules'), { recursive: true });
        removeAny(path.join(appRoot, 'package-lock.json'));
      } else {
        repairDamagedLock(app, appRoot);
      }
      manager.append(slug, `[${pm}] $ ${pm} install`, 'pm');
      const wrapped = sandbox
        ? sandbox.wrapShell({ app, command: cmd, env: installEnv, appRoot, uniqueUnit: true })
        : { file: '/bin/sh', args: ['-c', cmd] };
      const child = spawn(wrapped.file, wrapped.args, {
        cwd: appRoot,
        env: installEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      // Heartbeat: jaminan konsol tidak pernah diam berlarut. Direset setiap
      // ada keluaran nyata dari package manager; dimatikan saat selesai.
      const armHeartbeat = () => {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = setInterval(() => {
          manager.append(
            slug,
            `[${pm}] Masih menginstall… ${fmtElapsed(Date.now() - startedAt)} berlalu (menunggu keluaran ${pm})`,
            pm
          );
        }, 15000);
        heartbeat.unref?.();
      };
      const disarmHeartbeat = () => {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
      };
      armHeartbeat();
      child.stdout.on('data', (b) => {
        armHeartbeat();
        manager.append(slug, b.toString(), pm);
      });
      child.stderr.on('data', (b) => {
        armHeartbeat();
        manager.append(slug, b.toString(), pm);
      });
      child.on('error', (err) => {
        disarmHeartbeat();
        manager.append(slug, `[${pm}] ${err.message}`, pm);
        reject(err);
      });
      child.on('exit', (code) => {
        disarmHeartbeat();
        manager.append(slug, `[${pm}] Selesai dengan kode ${code} · ${fmtElapsed(Date.now() - startedAt)}`, pm);
        audit.log({ appId: app.id, userId: user?.id, action: 'app.install', detail: `${app.name} · ${pm}` });
        resolve({ code });
      });
    });
  }

  async function remove(slug, user) {
    const app = requireApp(slug, user);
    // Hapus server permanen hanya pemilik/admin — anggota tidak bisa.
    if (user && user.role !== 'admin' && app.owner_id !== user.id) {
      const err = new Error('Hanya pemilik server yang dapat menghapus server.');
      err.status = 403;
      throw err;
    }
    await manager.stop(slug, { force: true }).catch(() => {});
    manager.forget(slug);
    db.prepare('DELETE FROM apps WHERE id = ?').run(app.id);
    removeAny(path.join(appsDir, slug), { recursive: true });
    removeAny(path.join(backupsDir, slug), { recursive: true });
    audit.log({ userId: user?.id, action: 'app.delete', detail: app.name });
  }

  // ---------- Anggota server (subusers, Fase C) ----------
  function listMembers(slug, user) {
    const app = requireApp(slug, user);
    const rows = db
      .prepare(
        `SELECT m.user_id, m.permissions, m.created_at, u.username, u.name, u.role, u.expires_at
         FROM app_members m JOIN users u ON u.id = m.user_id
         WHERE m.app_id = ? ORDER BY m.created_at ASC`
      )
      .all(app.id);
    return {
      app: { id: app.id, slug: app.slug, name: app.name },
      owner: ownerRowOf(app),
      my_role: accessOf(user, app).role,
      can_manage: !user || user.role === 'admin' || app.owner_id === user.id || canAccess(user, app, 'users'),
      permissions_catalog: APP_PERMISSIONS,
      members: rows.map((r) => ({
        user_id: r.user_id,
        username: r.username,
        name: r.name,
        role: r.role,
        expires_at: r.expires_at,
        permissions: parsePermissions(r.permissions),
        created_at: r.created_at,
      })),
    };
  }

  function memberCandidates(slug, user) {
    const app = requireApp(slug, user);
    assertCanManageMembers(user, app);
    const memberIds = new Set(
      db.prepare('SELECT user_id FROM app_members WHERE app_id = ?').all(app.id).map((r) => r.user_id)
    );
    return db
      .prepare("SELECT id, username, name, role, expires_at FROM users WHERE role = 'operator' ORDER BY username ASC")
      .all()
      .filter((u) => u.id !== app.owner_id && !memberIds.has(u.id))
      .map((u) => ({ ...u, expired: !!(u.expires_at && Number(u.expires_at) < Date.now()) }));
  }

  function addMember(slug, actor, { username, permissions } = {}) {
    const app = requireApp(slug, actor);
    assertCanManageMembers(actor, app);
    const target = db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(String(username || '').trim().toLowerCase());
    if (!target) {
      const err = new Error('Pengguna tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    if (target.id === app.owner_id) {
      const err = new Error('Pemilik server tidak perlu ditambahkan sebagai anggota.');
      err.status = 400;
      throw err;
    }
    if (target.role === 'admin') {
      const err = new Error('Administrator sudah memiliki akses penuh ke semua server.');
      err.status = 400;
      throw err;
    }
    if (memberRow(app.id, target.id)) {
      const err = new Error('Pengguna ini sudah menjadi anggota server.');
      err.status = 409;
      throw err;
    }
    const perms = validatePermissions(permissions);
    const now = new Date().toISOString();
    db.prepare('INSERT INTO app_members (app_id, user_id, permissions, created_at) VALUES (?, ?, ?, ?)').run(
      app.id,
      target.id,
      JSON.stringify(perms),
      now
    );
    audit.log({ appId: app.id, userId: actor?.id, action: 'app.member.add', detail: `${target.username}: ${perms.join(',')}` });
    return { user_id: target.id, username: target.username, name: target.name, permissions: perms, created_at: now };
  }

  function updateMember(slug, actor, targetUserId, permissions) {
    const app = requireApp(slug, actor);
    assertCanManageMembers(actor, app);
    if (actor && actor.role !== 'admin' && app.owner_id !== actor.id && actor.id === targetUserId) {
      const err = new Error('Anggota tidak dapat mengubah izinnya sendiri.');
      err.status = 403;
      throw err;
    }
    if (!memberRow(app.id, targetUserId)) {
      const err = new Error('Anggota tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    const perms = validatePermissions(permissions);
    db.prepare('UPDATE app_members SET permissions = ? WHERE app_id = ? AND user_id = ?').run(
      JSON.stringify(perms),
      app.id,
      targetUserId
    );
    audit.log({ appId: app.id, userId: actor?.id, action: 'app.member.update', detail: `${targetUserId}: ${perms.join(',')}` });
    return { user_id: targetUserId, permissions: perms };
  }

  function removeMember(slug, actor, targetUserId) {
    const app = requireApp(slug, actor);
    assertCanManageMembers(actor, app);
    if (!memberRow(app.id, targetUserId)) {
      const err = new Error('Anggota tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    db.prepare('DELETE FROM app_members WHERE app_id = ? AND user_id = ?').run(app.id, targetUserId);
    audit.log({ appId: app.id, userId: actor?.id, action: 'app.member.remove', detail: targetUserId });
    return { ok: true };
  }

  return { list, get, getById, requireApp, canAccess, accessOf, create, update, updateResources, install, isInstalling, remove, listMembers, memberCandidates, addMember, updateMember, removeMember, APP_PERMISSIONS, choosePort, TEMPLATES, appsDir, backupsDir };
}

module.exports = { createApps };
