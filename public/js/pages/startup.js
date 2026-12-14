import { api, state, activeApp, navigate, refreshApps, setActive } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  toast,
  confirmDialog,
  formModal,
} from '../ui.js';
import { pageHead, noAppState, appPill, statusTag, currentApp } from './common.js?v=2';

export async function mount(root) {
  const initial = await currentApp(root);
  if (!initial) return null;
  let app = initial;
  let system = null;

  async function load() {
    try {
      const [data, sys] = await Promise.all([api(`/api/apps/${encodeURIComponent(app.slug)}`), api('/api/system')]);
      app = data.app;
      system = sys;
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function render() {
    const versions = state.versions.length ? state.versions : ['18', '20', '22', '24'];
    const installed = state.installed || [];
    const isAdmin = state.user?.role === 'admin';
    // Custom resource per server (ala Pterodactyl): 0 = ∞ unlimited,
    // swap -1 = ∞. Hanya administrator yang boleh mengubahnya.
    const cpuLim = Number(app.cpu_limit) || 0;
    const memLim = Number(app.mem_limit) || 0;
    const diskLim = Number(app.disk_limit) || 0;
    const swapLim = Number(app.swap_limit) || 0;
    const pidsLim = app.pids_limit === undefined || app.pids_limit === null ? 512 : Number(app.pids_limit);
    const ioLim = Number(app.io_weight) || 0;
    const fmtCpuLim = (v) => (v > 0 ? `${v}% (${String(v / 100).replace('.', ',')} core)` : '∞ unlimited');
    const fmtMibLim = (v) => (v > 0 ? `${v} MiB` : '∞ unlimited');
    const fmtSwapLim = (v) => (v === -1 ? '∞ unlimited' : v > 0 ? `${v} MiB` : 'mati (0)');
    const fmtPidsLim = (v) => (v > 0 ? `${v}` : '∞ unlimited');
    function resourceRow({ label, inputId, toggleId, value, unlimited, hint, min = 0, step = 1, max }) {
      return `<div class="fld"><span class="fl">${label}</span>
        <div style="display:flex;gap:10px;align-items:center">
          <input class="in mono" id="${inputId}" type="number" min="${min}" step="${step}"${max ? ` max="${max}"` : ''} value="${value}" style="flex:1" ${unlimited ? 'disabled' : ''}>
          <label class="sw" style="margin:0;white-space:nowrap"><span>∞</span><button type="button" class="tg ${unlimited ? 'on' : ''}" id="${toggleId}" role="switch" aria-checked="${unlimited ? 'true' : 'false'}" title="Unlimited"><i></i></button></label>
        </div>
        <span class="tiny muted" style="display:block;margin-top:4px">${hint}</span></div>`;
    }
    const resourcesCard = isAdmin
      ? `<div class="card" style="margin-bottom:20px">
          <div class="ch"><h2>Batas sumber daya</h2><span class="tiny muted">khusus administrator · 0/∞ = unlimited</span></div>
          <div class="grid2" style="gap:12px">
            ${resourceRow({ label: 'CPU (% dari 1 core)', inputId: 'fCpu', toggleId: 'swCpuUnl', value: cpuLim > 0 ? cpuLim : '', unlimited: cpuLim === 0, hint: '100% = 1 core · 200% = 2 core · ∞ = unlimited', min: 5, step: 5, max: 10000 })}
            ${resourceRow({ label: 'Memori (MiB)', inputId: 'fMem', toggleId: 'swMemUnl', value: memLim > 0 ? memLim : '', unlimited: memLim === 0, hint: '0/∞ = tanpa batas RAM (MemoryMax)', min: 32 })}
            ${resourceRow({ label: 'Disk (MiB)', inputId: 'fDisk', toggleId: 'swDiskUnl', value: diskLim > 0 ? diskLim : '', unlimited: diskLim === 0, hint: '0/∞ = tanpa kuota disk panel', min: 32 })}
            ${resourceRow({ label: 'Swap (MiB)', inputId: 'fSwap', toggleId: 'swSwapUnl', value: swapLim > 0 ? swapLim : 0, unlimited: swapLim === -1, hint: '0 = swap mati · ∞ = swap unlimited', min: 0 })}
            ${resourceRow({ label: 'Proses / thread (PID)', inputId: 'fPids', toggleId: 'swPidsUnl', value: pidsLim > 0 ? pidsLim : '', unlimited: pidsLim === 0, hint: 'cgroup TasksMax · 0/∞ = unlimited', min: 16 })}
            <div class="fld"><span class="fl">IO weight</span>
              <input class="in mono" id="fIo" type="number" min="0" max="1000" step="10" value="${ioLim}">
              <span class="tiny muted" style="display:block;margin-top:4px">Relatif antar-server: 0 = default · 10–1000</span></div>
          </div>
          <label class="fld" style="margin-top:12px"><span class="fl">Maks backup server ini (0 = ikuti global panel)</span><input class="in mono" id="fBackupLimit" type="number" min="0" max="1000" value="${Number(app.backup_limit) || 0}"></label>
          <p class="tiny muted" style="margin:0">CPU/RAM/swap/PID ditegakkan lewat cgroup bila systemd tersedia; disk dipantau panel. Perubahan berlaku mulai restart proses berikutnya.</p>
        </div>`
      : `<div class="card" style="margin-bottom:20px">
          <div class="ch"><h2>Batas sumber daya</h2><span class="tiny muted">diatur administrator</span></div>
          <div class="kvline"><span>CPU</span><b>${fmtCpuLim(cpuLim)}</b></div>
          <div class="kvline"><span>Memori</span><b>${fmtMibLim(memLim)}</b></div>
          <div class="kvline"><span>Disk</span><b>${fmtMibLim(diskLim)}</b></div>
          <div class="kvline"><span>Swap</span><b>${fmtSwapLim(swapLim)}</b></div>
          <div class="kvline"><span>Proses / thread</span><b>${fmtPidsLim(pidsLim)}</b></div>
          <div class="kvline"><span>IO weight</span><b>${ioLim > 0 ? ioLim : 'default (0)'}</b></div>
          <label class="fld" style="margin-top:12px"><span class="fl">Maks backup server ini (0 = ikuti global panel)</span><input class="in mono" id="fBackupLimit" type="number" min="0" max="1000" value="${Number(app.backup_limit) || 0}"></label>
          <p class="tiny muted" style="margin:0">Batas resource ditetapkan administrator panel dan tidak dapat diubah dari akun ini.</p>
        </div>`;
    root.innerHTML = `
      ${pageHead({
        title: 'Startup',
        desc: `Konfigurasi runtime, perintah, environment, dan batas sumber daya untuk <b>${esc(app.name)}</b>.`,
        pill: appPill(app),
        actions: `<button class="btn" id="btnRestart">${icon('refresh')} Restart</button><button class="btn dk" id="btnSave">${icon('check')} Simpan perubahan</button>`,
      })}
      <section class="grid2">
        <div class="card">
          <div class="ch"><h2>Konfigurasi proses</h2>${statusTag(app.status)}</div>
          <label class="fld"><span class="fl">Nama server</span><input class="in" id="fName" value="${esc(app.name)}"></label>
          <div class="grid2" style="gap:14px">
            <label class="fld"><span class="fl">File utama</span><input class="in mono" id="fMain" value="${esc(app.main_file)}"></label>
            <label class="fld"><span class="fl">Port</span><input class="in mono" id="fPort" type="number" min="1024" max="65535" value="${app.port}"></label>
          </div>
          <label class="fld"><span class="fl">Perintah startup</span><input class="in mono" id="fCmd" value="${esc(app.start_command)}" placeholder="node index.js"></label>
          <div class="grid2" style="gap:14px">
            <label class="fld"><span class="fl">Versi Node.js</span>
              <select class="in" id="fNode">
                ${versions
                  .map((v) => {
                    const inst = installed.find((x) => String(x).startsWith(`${v}.`));
                    return `<option value="${v}"${String(v) === String(app.node_version) ? ' selected' : ''}>${v} LTS${inst ? ` · ${inst}` : ''}</option>`;
                  })
                  .join('')}
              </select>
            </label>
            <label class="fld"><span class="fl">Package manager</span>
              <select class="in" id="fPm">${['npm', 'pnpm', 'yarn']
                .map((p) => `<option value="${p}"${p === app.package_manager ? ' selected' : ''}>${p}</option>`)
                .join('')}</select>
            </label>
          </div>
          <label class="fld"><span class="fl">Environment (format KEY=nilai per baris)</span><textarea class="in mono" id="fEnv" rows="6" spellcheck="false">${esc(app.env || '')}</textarea></label>
          <div class="sw" style="margin:4px 0 12px"><span>Mulai otomatis saat panel hidup</span><button class="tg ${app.auto_start ? 'on' : ''}" id="fAutoStart" role="switch" aria-checked="${app.auto_start ? 'true' : 'false'}"><i></i></button></div>
          <div class="sw" style="margin:0 0 12px"><span>Restart otomatis saat crash</span><button class="tg ${app.auto_restart ? 'on' : ''}" id="fAutoRestart" role="switch" aria-checked="${app.auto_restart ? 'true' : 'false'}"><i></i></button></div>
          <div class="sw" style="margin:0"><span>Akses publik lewat /s/${esc(app.slug)}/</span><button class="tg ${app.public ? 'on' : ''}" id="fPublic" role="switch" aria-checked="${app.public ? 'true' : 'false'}"><i></i></button></div>
        </div>
        <div>
          <div class="card" style="margin-bottom:20px">
            <div class="ch"><h2>Runtime & dependency</h2><span class="tiny muted">Node.js ${esc(app.runtime_version)}</span></div>
            <div class="kvline"><span>Status proses</span><b>${statusTag(app.status)}</b></div>
            <div class="kvline"><span>Alamat lokal</span><b class="mono">localhost:${app.port}</b></div>
            <div class="kvline"><span>Alamat publik</span><b class="mono tiny">${esc(app.public_url || 'belum aktif')}</b></div>
            <div class="kvline"><span>Disk terpakai</span><b>${fmtBytes(state.stats?.apps?.[app.slug]?.disk || 0)}</b></div>
            <div class="row wrap" style="margin-top:14px">
              <button class="btn" id="btnInstallDeps"${app.installing ? ' disabled' : ''}>${icon('download')} ${app.installing ? 'Menginstall…' : 'Pasang dependency'}</button>
              <button class="btn" id="btnOpenConsole">${icon('terminal')} Buka konsol</button>
            </div>
          </div>
          ${resourcesCard}
          <div class="card">
            <div class="ch"><h2>Runtime Node.js</h2><span class="tiny muted">${installed.length} terpasang</span></div>
            ${versions
              .map((v) => {
                const inst = installed.find((x) => String(x).startsWith(`${v}.`));
                return `<div class="kvline"><span>Node.js ${v} LTS</span><b>${inst ? `<span class="tag on">${esc(inst)}</span>` : `<button class="btn bs" data-install="${v}">Unduh</button>`}</b></div>`;
              })
              .join('')}
            <p class="tiny muted" style="margin:10px 0 0">Runtime resmi diunduh dari nodejs.org dan diverifikasi SHA-256.</p>
          </div>
        </div>
      </section>
      <section class="card" style="border-color:#8A3B2E">
        <div class="ch"><h2 style="color:#8A3B2E">Zona berbahaya</h2></div>
        <div class="row between wrap">
          <div><b class="small">Hapus server</b><p class="tiny muted" style="margin:4px 0 0">Menghapus folder aplikasi, seluruh backup, log, dan jadwal secara permanen.</p></div>
          <button class="btn danger" id="btnDelete">${icon('trash')} Hapus server</button>
        </div>
      </section>`;
    bind();
  }

  function bind() {
    const toggles = {
      fAutoStart: 'auto_start',
      fAutoRestart: 'auto_restart',
      fPublic: 'public',
    };
    for (const [id, key] of Object.entries(toggles)) {
      root.querySelector(`#${id}`)?.addEventListener('click', (e) => {
        const enabled = !e.currentTarget.classList.contains('on');
        e.currentTarget.classList.toggle('on', enabled);
        e.currentTarget.setAttribute('aria-checked', enabled ? 'true' : 'false');
        e.currentTarget.dataset.changed = '1';
      });
    }
    // Toggle ∞ (unlimited) per resource: aktif = input terkait nonaktif.
    for (const [toggleId, inputId] of [['swCpuUnl', 'fCpu'], ['swMemUnl', 'fMem'], ['swDiskUnl', 'fDisk'], ['swSwapUnl', 'fSwap'], ['swPidsUnl', 'fPids']]) {
      root.querySelector(`#${toggleId}`)?.addEventListener('click', (e) => {
        const on = !e.currentTarget.classList.contains('on');
        e.currentTarget.classList.toggle('on', on);
        e.currentTarget.setAttribute('aria-checked', on ? 'true' : 'false');
        const input = root.querySelector(`#${inputId}`);
        if (input) input.disabled = on;
      });
    }
    root.querySelector('#btnSave')?.addEventListener('click', save);
    root.querySelector('#btnRestart')?.addEventListener('click', async () => {
      try {
        await api(`/api/apps/${app.slug}/restart`, { method: 'POST', body: {} });
        toast('Server di-restart', 'ok');
        setTimeout(load, 600);
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    root.querySelector('#btnOpenConsole')?.addEventListener('click', () => navigate('#/konsol'));
    root.querySelector('#btnInstallDeps')?.addEventListener('click', async () => {
      const btn = root.querySelector('#btnInstallDeps');
      const restore = () => {
        if (!btn) return;
        btn.disabled = false;
        btn.innerHTML = `${icon('download')} Pasang dependency`;
      };
      try {
        await api(`/api/apps/${app.slug}/install`, { method: 'POST', body: {} });
        if (btn) {
          btn.disabled = true;
          btn.innerHTML = `${icon('refresh')} Menginstall…`;
        }
        toast('Instalasi dependency dimulai — progres tampil di Konsol.', 'ok');
        // Tetap di halaman ini; pantau status install dari server lalu beri
        // hasilnya. Pengguna tidak dilempar paksa ke Konsol.
        const startedAt = Number(app.install_started_at) || Date.now();
        const deadline = Date.now() + 600000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 3000));
          let installing = true;
          try {
            const fresh = await api(`/api/apps/${encodeURIComponent(app.slug)}`);
            app = fresh.app;
            installing = !!app.installing;
          } catch {}
          if (!installing) break;
        }
        if (btn) btn.innerHTML = `${icon('refresh')} Memeriksa…`;
        let deps = null;
        try {
          deps = await api(`/api/apps/${encodeURIComponent(app.slug)}/dependencies`);
        } catch {}
        if (deps?.installed) {
          toast(`Dependency terpasang dalam ${Math.max(1, Math.round((Date.now() - startedAt) / 1000))} dtk.`, 'ok');
        } else if (deps?.missing?.length) {
          toast(`Instalasi selesai tetapi masih kosong: ${deps.missing.slice(0, 5).join(', ')}${deps.missing.length > 5 ? `, +${deps.missing.length - 5} lagi` : ''}. Periksa Konsol.`, 'err');
        } else {
          toast('Instalasi belum selesai — periksa progres di Konsol.', 'err');
        }
        restore();
        await load();
      } catch (err) {
        restore();
        toast(err.message, 'err');
      }
    });
    root.querySelectorAll('[data-install]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          b.disabled = true;
          b.textContent = 'Mengunduh…';
          await api(`/api/runtimes/${b.dataset.install}/install`, { method: 'POST', body: {} });
          toast(`Node.js ${b.dataset.install} sedang diunduh`, 'ok');
        } catch (err) {
          toast(err.message, 'err');
          b.disabled = false;
          b.textContent = 'Unduh';
        }
      });
    });
    root.querySelector('#btnDelete')?.addEventListener('click', async () => {
      const ok = await confirmDialog(
        `Hapus server "${app.name}" beserta seluruh file, backup, log, dan jadwalnya? Tindakan ini permanen.`,
        { title: 'Hapus server', danger: true, okLabel: 'Hapus permanen' }
      );
      if (!ok) return;
      try {
        await api(`/api/apps/${app.slug}`, { method: 'DELETE' });
        toast('Server dihapus', 'ok');
        setActive('');
        await refreshApps();
        window.dispatchEvent(new CustomEvent('np:apps'));
        navigate('#/konsol');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  }

  async function save() {
    const get = (id) => root.querySelector(`#${id}`);
    const isAdmin = state.user?.role === 'admin';
    const resValue = (inputId, toggleId, unlimitedValue) => {
      if (get(toggleId)?.classList.contains('on')) return unlimitedValue;
      const v = Number(get(inputId)?.value);
      return Number.isFinite(v) ? v : 0;
    };
    // Resource hanya dikirim admin; non-admin tidak bisa mengubahnya (403 di server).
    const resources = isAdmin
      ? {
          cpu_limit: resValue('fCpu', 'swCpuUnl', 0),
          mem_limit: resValue('fMem', 'swMemUnl', 0),
          disk_limit: resValue('fDisk', 'swDiskUnl', 0),
          swap_limit: resValue('fSwap', 'swSwapUnl', -1),
          pids_limit: resValue('fPids', 'swPidsUnl', 0),
          io_weight: Math.max(0, Math.floor(Number(get('fIo')?.value) || 0)),
        }
      : {};
    const resChanged = Object.entries(resources).some(([key, value]) => {
      const current = app[key] === undefined || app[key] === null ? (key === 'pids_limit' ? 512 : 0) : Number(app[key]);
      return current !== Number(value);
    });
    const body = {
      name: get('fName').value.trim(),
      main_file: get('fMain').value.trim(),
      start_command: get('fCmd').value.trim(),
      node_version: get('fNode').value,
      package_manager: get('fPm').value,
      env: get('fEnv').value,
      port: Number(get('fPort').value),
      ...resources,
      backup_limit: Math.max(0, Math.floor(Number(get('fBackupLimit')?.value) || 0)),
      auto_start: get('fAutoStart').classList.contains('on'),
      auto_restart: get('fAutoRestart').classList.contains('on'),
      public: get('fPublic').classList.contains('on'),
    };
    if (!body.name) return toast('Nama server wajib diisi', 'err');
    if (!body.start_command) return toast('Perintah startup wajib diisi', 'err');
    try {
      const res = await api(`/api/apps/${app.slug}`, { method: 'PATCH', body });
      app = res.app;
      const idx = state.apps.findIndex((a) => a.slug === app.slug);
      if (idx >= 0) state.apps[idx] = { ...state.apps[idx], ...app };
      window.dispatchEvent(new CustomEvent('np:apps'));
      toast('Konfigurasi disimpan', 'ok');
      if (resChanged && app.running) {
        const restartNow = await confirmDialog(
          'Batas sumber daya berubah dan baru berlaku setelah proses restart. Restart server sekarang?',
          { title: 'Resource berubah', okLabel: 'Restart sekarang' }
        );
        if (restartNow) {
          try {
            await api(`/api/apps/${app.slug}/restart`, { method: 'POST', body: {} });
            toast('Server di-restart dengan batas resource baru', 'ok');
          } catch (err) {
            toast(err.message, 'err');
          }
        }
      }
      await load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  await load();
  return null;
}
