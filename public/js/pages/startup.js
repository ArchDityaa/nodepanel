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
              <button class="btn" id="btnInstallDeps">${icon('download')} Pasang dependency</button>
              <button class="btn" id="btnOpenConsole">${icon('terminal')} Buka konsol</button>
            </div>
          </div>
          <div class="card" style="margin-bottom:20px">
            <div class="ch"><h2>Batas sumber daya</h2><span class="tiny muted">soft limit</span></div>
            <div class="grid3" style="gap:12px">
              <label class="fld"><span class="fl">vCPU</span><input class="in mono" id="fCpu" type="number" min="1" max="64" value="${app.cpu_limit}"></label>
              <label class="fld"><span class="fl">Memori (MiB)</span><input class="in mono" id="fMem" type="number" min="64" value="${app.mem_limit}"></label>
              <label class="fld"><span class="fl">Disk (MiB)</span><input class="in mono" id="fDisk" type="number" min="64" value="${app.disk_limit}"></label>
            </div>
            <label class="fld" style="margin-top:12px"><span class="fl">Maks backup server ini (0 = ikuti global panel)</span><input class="in mono" id="fBackupLimit" type="number" min="0" max="1000" value="${Number(app.backup_limit) || 0}"></label>
            <p class="tiny muted" style="margin:0">CPU/RAM ditegakkan lewat cgroup sejak P1; disk dan backup dipantau panel.</p>
          </div>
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
      try {
        await api(`/api/apps/${app.slug}/install`, { method: 'POST', body: {} });
        toast('Instalasi dependency dimulai — lihat Konsol', 'ok');
      } catch (err) {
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
    const body = {
      name: get('fName').value.trim(),
      main_file: get('fMain').value.trim(),
      start_command: get('fCmd').value.trim(),
      node_version: get('fNode').value,
      package_manager: get('fPm').value,
      env: get('fEnv').value,
      port: Number(get('fPort').value),
      cpu_limit: Number(get('fCpu').value),
      mem_limit: Number(get('fMem').value),
      disk_limit: Number(get('fDisk').value),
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
      await load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  await load();
  return null;
}
