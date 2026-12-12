import { api, state, refreshApps, setActive, navigate, onWS } from './api.js?v=2';
import { icon, esc, fmtBytes, toast, modal } from './ui.js';

const ARCHIVE_RE = /\.(zip|tar\.gz|tgz|tar)$/i;

function uploadForm(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    if (state.csrf) xhr.setRequestHeader('x-csrf-token', state.csrf);
    xhr.upload.addEventListener('progress', (ev) => {
      if (ev.lengthComputable) onProgress?.(ev.loaded / ev.total);
    });
    xhr.addEventListener('load', () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject(new Error(data?.error || `Unggahan gagal (${xhr.status})`));
    });
    xhr.addEventListener('error', () => reject(new Error('Koneksi terputus saat mengunggah arsip.')));
    xhr.addEventListener('abort', () => reject(new Error('Unggahan dibatalkan.')));
    xhr.send(formData);
  });
}

function packageLine(info) {
  const pkg = info.package;
  if (!pkg) return '<span class="tiny muted">Tidak ada package.json terdeteksi.</span>';
  if (pkg.invalid) return '<span class="tiny" style="color:#8A3B2E">package.json tidak valid.</span>';
  return `<span class="tiny muted">package.json: <b>${esc(pkg.name || 'tanpa nama')}</b>${
    pkg.start ? ` · start: <span class="mono">${esc(pkg.start)}</span>` : ''
  }${pkg.dependencies ? ` · ${pkg.dependencies} dependency` : ''}</span>`;
}

function waDetectHtml(info) {
  const wa = info && info.whatsapp;
  if (!wa || !wa.detected) return '';
  const parts = [];
  const libs = (wa.libraries || []).map((l) => esc(l.label || l.name)).join(', ');
  if (libs) parts.push(`<div>Library terdeteksi: <b>${libs}</b></div>`);
  if (wa.sessionFolders && wa.sessionFolders.length) {
    const list = wa.sessionFolders
      .map((s) => `<span class="mono">${esc(s.path)}</span> (${s.files} file)`)
      .join(', ');
    parts.push(
      `<div class="wa-warn">${icon('warning')} Folder sesi WhatsApp ikut dalam arsip: ${list}. <b>Jangan bagikan arsip ini</b> — sesi tersebut bisa dipakai untuk masuk ke WhatsApp Anda.</div>`
    );
  }
  if (wa.hardcodedPorts && wa.hardcodedPorts.length) {
    const list = wa.hardcodedPorts.map((p) => `<span class="mono">${esc(p.file)}</span> memakai port tetap ${p.port}`).join('; ');
    parts.push(
      `<div class="wa-warn">${icon('warning')} ${list}. Panel menyediakan <span class="mono">PORT</span> — ubah kode agar membaca <span class="mono">process.env.PORT</span>.</div>`
    );
  }
  const majors = (wa.recommendedNodeMajors || []).join(' atau ') || '20 atau 22';
  parts.push(
    `<div>Disarankan menjalankan proyek ini dengan <b>Node.js ${esc(majors)}</b>.${wa.enginesNode ? ` package.json mensyaratkan <span class="mono">${esc(wa.enginesNode)}</span>.` : ''}</div>`
  );
  return `<div class="wa-detect">
    <div class="row between" style="gap:8px;flex-wrap:wrap"><b>${icon('bot')} Proyek WhatsApp terdeteksi</b><span class="tag on">WhatsApp</span></div>
    ${parts.join('')}
  </div>`;
}

function summary(info, filename) {
  return `<div class="imp-summary">
    <div class="row between" style="gap:10px;flex-wrap:wrap">
      <b>${esc(filename || 'arsip')}</b>
      <span class="tag">${esc((info.kind || 'zip').toUpperCase())}</span>
    </div>
    <div class="statline" style="margin-top:8px">
      <span><b>${info.files}</b> file</span>
      <span><b>${fmtBytes(info.bytes)}</b> hasil ekstrak</span>
      <span><b>${fmtBytes(info.compressed)}</b> terkompresi</span>
      ${info.root ? `<span>folder akar: <b class="mono">${esc(info.root)}</b></span>` : ''}
    </div>
    <div style="margin-top:8px">${packageLine(info)}</div>
    ${waDetectHtml(info)}
  </div>`;
}

function switchRow(id, label, checked, hint = '') {
  return `<div class="sw" style="margin:10px 0">
    <span>${esc(label)}${hint ? `<small class="tiny muted" style="display:block;font-weight:400">${esc(hint)}</small>` : ''}</span>
    <button type="button" class="tg ${checked ? 'on' : ''}" data-input="${id}" role="switch" aria-checked="${checked ? 'true' : 'false'}" aria-label="${esc(label)}"><i></i></button>
    <input type="checkbox" id="${id}" ${checked ? 'checked' : ''} hidden>
  </div>`;
}

function bindSwitches(root) {
  root.querySelectorAll('.tg[data-input]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = root.querySelector(`#${btn.dataset.input}`);
      const on = !btn.classList.contains('on');
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      if (input) input.checked = on;
    });
  });
}

function versions() {
  return (state.versions && state.versions.length ? state.versions : ['18', '20', '22', '24']).slice();
}

function nodeOptions(selected) {
  return versions()
    .map((v) => `<option value="${esc(v)}"${String(v) === String(selected) ? ' selected' : ''}>Node.js ${esc(v)} LTS</option>`)
    .join('');
}

function setBusy(button, label, busy) {
  if (!button) return;
  button.disabled = busy;
  button.textContent = label;
}

function quoteArg(value) {
  const text = String(value || '');
  if (/^[\w./@-]+$/.test(text)) return text;
  return `'${text.replace(/'/g, `'\\''`)}'`;
}

function defaultStart(pkg) {
  if (!pkg) return 'node index.js';
  if (pkg.start) return 'npm start';
  return `node ${quoteArg(pkg.main || 'index.js')}`;
}

function closeToken(token) {
  if (!token) return;
  api(`/api/import/${encodeURIComponent(token)}`, { method: 'DELETE' }).catch(() => {});
}

// Wizard untuk membuat server baru dari arsip.
export async function openImportServer(preset = {}) {
  return openWizard({ mode: 'create', preset });
}

// Wizard untuk mengekstrak arsip ke server yang sudah ada.
export async function openImportIntoApp(app, preset = {}) {
  return openWizard({ mode: 'app', app, preset });
}

async function openWizard({ mode, app, preset }) {
  const isCreate = mode === 'create';
  const maxMb = Number(state.settings?.max_zip_mb) || 512;
  let token = null;
  let info = null;
  let filename = preset.filename || '';
  let uploading = false;

  const body = document.createElement('div');
  body.innerHTML = `
    <div id="impDrop" class="dropzone" tabindex="0" role="button" aria-label="Pilih arsip">
      ${icon('archive', 'width:28px;height:28px')}
      <b>Tarik ZIP / TAR.GZ ke sini</b>
      <span class="tiny muted">atau klik untuk memilih · maks ${maxMb} MiB</span>
      <input type="file" id="impFile" accept=".zip,.tar.gz,.tgz,.tar,application/zip" hidden>
    </div>
    <div id="impProg" class="imp-progress" hidden>
      <div class="row between"><span class="small" id="impStage">Mengunggah…</span><span class="tiny mono" id="impPct">0%</span></div>
      <div class="bar" style="margin-top:8px"><i id="impBar" style="width:0%"></i></div>
    </div>
    <div id="impMeta" hidden></div>
    <div id="impOpts" hidden></div>`;

  const footer = [
    {
      label: 'Batal',
      onClick: () => {
        closeToken(token);
        token = null;
      },
    },
    {
      label: isCreate ? 'Buat server' : 'Import',
      cls: 'dk',
      disabled: true,
      onClick: async ({ button }) => {
        if (!token || !info) return false;
        return submit(button);
      },
    },
  ];

  let offWs = () => {};
  const m = modal({
    title: isCreate ? 'Import ZIP · Server Baru' : `Import ZIP · ${app?.name || 'Server'}`,
    body,
    wide: true,
    footer,
    onClose: () => {
      offWs();
      closeToken(token);
    },
  });

  const submitBtn = m.footer.querySelector('.btn.dk');
  const drop = body.querySelector('#impDrop');
  const fileInput = body.querySelector('#impFile');
  const prog = body.querySelector('#impProg');
  const meta = body.querySelector('#impMeta');
  const opts = body.querySelector('#impOpts');

  function setProgress(text, ratio) {
    prog.hidden = false;
    body.querySelector('#impStage').textContent = text;
    const pct = Math.max(0, Math.min(100, Math.round((ratio || 0) * 100)));
    body.querySelector('#impPct').textContent = `${pct}%`;
    body.querySelector('#impBar').style.width = `${pct}%`;
  }

  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      fileInput.click();
    }
  });
  drop.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (ev) => {
    ev.preventDefault();
    drop.classList.remove('over');
    const file = ev.dataTransfer?.files?.[0];
    if (file) pick(file);
  });
  fileInput.addEventListener('change', () => {
    const file = fileInput.files?.[0];
    if (file) pick(file);
  });

  async function pick(file) {
    if (uploading) return;
    if (!ARCHIVE_RE.test(file.name)) {
      toast('Pilih file ZIP, TAR.GZ, atau TGZ.', 'err');
      return;
    }
    if (file.size > maxMb * 1024 * 1024) {
      toast(`Ukuran arsip melebihi ${maxMb} MiB.`, 'err');
      return;
    }
    closeToken(token);
    token = null;
    info = null;
    filename = file.name;
    uploading = true;
    submitBtn.disabled = true;
    meta.hidden = true;
    opts.hidden = true;
    drop.classList.add('busy');
    setProgress(`Mengunggah ${file.name}…`, 0);
    const fd = new FormData();
    fd.append('file', file, file.name);
    try {
      const res = await uploadForm('/api/import/inspect', fd, (ratio) =>
        setProgress(`Mengunggah ${file.name}…`, ratio)
      );
      token = res.token;
      info = res.info;
      filename = res.filename || filename;
      renderMeta();
      renderOptions();
      submitBtn.disabled = false;
      prog.hidden = true;
    } catch (err) {
      prog.hidden = true;
      toast(err.message, 'err');
    } finally {
      uploading = false;
      drop.classList.remove('busy');
    }
  }

  function renderMeta() {
    meta.innerHTML = summary(info, filename);
    meta.hidden = false;
  }

  function renderOptions() {
    const pkg = info.package && !info.package.invalid ? info.package : null;
    const wa = info.whatsapp || null;
    if (isCreate) {
      const suggested = String(preset.name || pkg?.name || '');
      const safeName = suggested.replace(/[^a-zA-Z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 41);
      const defNode = wa?.detected && versions().includes('20') ? '20' : state.settings?.default_node || versions()[0];
      opts.innerHTML = `
        <div class="grid2" style="gap:12px">
          <label class="fld"><span class="fl">Nama server</span><input class="in" id="impName" maxlength="41" value="${esc(safeName)}" placeholder="imported-app"></label>
          <label class="fld"><span class="fl">Port (kosong = otomatis)</span><input class="in mono" id="impPort" type="number" min="1024" max="65535" placeholder="otomatis"></label>
        </div>
        <div class="grid2" style="gap:12px">
          <label class="fld"><span class="fl">Versi Node.js</span><select class="in" id="impNode">${nodeOptions(defNode)}</select>${wa?.detected ? '<span class="tiny muted" style="display:block;margin-top:6px">Disarankan Node.js 20 atau 22 untuk proyek WhatsApp ini (sudah dipilihkan).</span>' : ''}</label>
          <label class="fld"><span class="fl">Package manager</span><select class="in" id="impPm"><option value="npm">npm</option><option value="pnpm">pnpm</option><option value="yarn">yarn</option></select></label>
        </div>
        ${switchRow('impStrip', 'Buang folder pembungkus', !!info.stripRoot, info.root ? `Folder terdeteksi: ${info.root}` : '')}
        ${switchRow('impExclude', 'Abaikan node_modules/.git', true)}
        ${switchRow('impInstall', 'Pasang dependency otomatis', true)}
        ${switchRow('impStart', 'Jalankan server setelah import', true)}
        <label class="fld" style="margin-top:8px"><span class="fl">Perintah start (opsional)</span><input class="in mono" id="impStartCmd" value="${esc(defaultStart(pkg))}"></label>`;
    } else {
      opts.innerHTML = `
        <label class="fld"><span class="fl">Tujuan ekstrak</span><input class="in mono" id="impDest" value="${esc(preset.path || '')}" placeholder="(akar server)"></label>
        <div class="grid2" style="gap:12px">
          <label class="fld"><span class="fl">Mode</span>
            <select class="in" id="impMode">
              <option value="merge">Merge · timpa file yang sama</option>
              <option value="replace">Replace · bersihkan folder tujuan</option>
            </select>
          </label>
          <label class="fld"><span class="fl">Setelah selesai</span>
            <select class="in" id="impRestart">
              <option value="auto"${app?.running ? ' selected' : ''}>Restart jika tadi berjalan</option>
              <option value="1">Selalu jalankan</option>
              <option value="0"${app?.running ? '' : ' selected'}>Biarkan berhenti</option>
            </select>
          </label>
        </div>
        ${switchRow('impStrip', 'Buang folder pembungkus', !!info.stripRoot, info.root ? `Folder terdeteksi: ${info.root}` : '')}
        ${switchRow('impExclude', 'Abaikan node_modules/.git', true)}
        ${switchRow('impBackup', 'Backup sebelum import', true, 'Disarankan; backup dibuat tanpa node_modules.')}`;
    }
    opts.hidden = false;
    bindSwitches(opts);
  }

  async function submit(button) {
    const label = isCreate ? 'Membuat…' : 'Mengimpor…';
    setBusy(button, label, true);
    try {
      if (isCreate) {
        const res = await api('/api/apps/import', {
          method: 'POST',
          body: {
            token,
            name: opts.querySelector('#impName')?.value.trim(),
            node_version: opts.querySelector('#impNode')?.value,
            package_manager: opts.querySelector('#impPm')?.value,
            port: opts.querySelector('#impPort')?.value || undefined,
            start_command: opts.querySelector('#impStartCmd')?.value.trim() || undefined,
            strip_root: opts.querySelector('#impStrip')?.checked,
            exclude_node_modules: opts.querySelector('#impExclude')?.checked,
            install: opts.querySelector('#impInstall')?.checked,
            start: opts.querySelector('#impStart')?.checked,
          },
        });
        token = null; // sudah dikonsumsi server
        toast(`Server ${res.app?.name || ''} dibuat dari arsip`, 'ok');
        await refreshApps();
        if (res.app?.slug) setActive(res.app.slug);
        window.dispatchEvent(new CustomEvent('np:apps'));
        if (res.app?.slug) {
          navigate('#/konsol');
          setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 30);
        }
      } else {
        const restartVal = opts.querySelector('#impRestart')?.value;
        const res = await api(`/api/apps/${encodeURIComponent(app.slug)}/files/import`, {
          method: 'POST',
          body: {
            token,
            path: opts.querySelector('#impDest')?.value.trim() || '',
            mode: opts.querySelector('#impMode')?.value || 'merge',
            strip_root: opts.querySelector('#impStrip')?.checked,
            exclude_node_modules: opts.querySelector('#impExclude')?.checked,
            backup: opts.querySelector('#impBackup')?.checked,
            restart: restartVal === 'auto' ? undefined : restartVal === '1',
          },
        });
        token = null;
        toast(`${res.imported?.files || 0} file diimpor`, 'ok');
        window.dispatchEvent(new CustomEvent('np:apps'));
        preset.onDone?.(res);
      }
      return true;
    } catch (err) {
      // Token bersifat sekali pakai; minta unggah ulang bila proses gagal.
      token = null;
      info = null;
      meta.hidden = true;
      opts.hidden = true;
      submitBtn.disabled = true;
      toast(`${err.message} Unggah ulang arsip untuk mencoba lagi.`, 'err');
      setBusy(button, isCreate ? 'Buat server' : 'Import', false);
      return false;
    }
  }

  // Progres tahap ekstrak dari server (untuk app existing).
  offWs = onWS((msg) => {
    if (msg.type !== 'import' || !app || msg.slug !== app.slug) return;
    const labels = { extract: 'Mengekstrak arsip…', verify: 'Memverifikasi hasil ekstrak…', finalize: 'Menyelesaikan…' };
    if (labels[msg.stage]) setProgress(labels[msg.stage], 1);
  });

  if (preset.file) pick(preset.file);
  return m;
}

// Ekstrak arsip yang sudah ada di file manager.
export async function openExtractArchive(app, relPath, preset = {}) {
  let data;
  try {
    data = await api(`/api/apps/${encodeURIComponent(app.slug)}/files/archive?path=${encodeURIComponent(relPath)}`);
  } catch (err) {
    toast(err.message, 'err');
    return null;
  }
  const info = data.archive;
  const dir = relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '';
  const body = document.createElement('div');
  body.innerHTML = `
    ${summary(info, relPath)}
    <div class="grid2" style="gap:12px;margin-top:12px">
      <label class="fld"><span class="fl">Tujuan ekstrak</span><input class="in mono" id="extDest" value="${esc(dir)}" placeholder="(akar server)"></label>
      <label class="fld"><span class="fl">Mode</span>
        <select class="in" id="extMode">
          <option value="merge">Merge · timpa file yang sama</option>
          <option value="replace">Replace · bersihkan folder tujuan</option>
        </select>
      </label>
    </div>
    ${switchRow('extStrip', 'Buang folder pembungkus', !!info.stripRoot, info.root ? `Folder terdeteksi: ${info.root}` : '')}
    ${switchRow('extBackup', 'Backup sebelum ekstrak', true)}
    ${switchRow('extRestart', 'Restart server setelah ekstrak', !!app.running)}`;

  const m = modal({
    title: `Ekstrak · ${relPath.split('/').pop()}`,
    body,
    wide: true,
    footer: [
      { label: 'Batal' },
      {
        label: 'Ekstrak',
        cls: 'dk',
        onClick: async ({ button }) => {
          setBusy(button, 'Mengekstrak…', true);
          try {
            const res = await api(`/api/apps/${encodeURIComponent(app.slug)}/files/extract`, {
              method: 'POST',
              body: {
                path: relPath,
                dest: body.querySelector('#extDest').value.trim(),
                mode: body.querySelector('#extMode').value,
                strip_root: body.querySelector('#extStrip').checked,
                backup: body.querySelector('#extBackup').checked,
                restart: body.querySelector('#extRestart').checked,
              },
            });
            toast(`${res.imported?.files || 0} file diekstrak`, 'ok');
            window.dispatchEvent(new CustomEvent('np:apps'));
            preset.onDone?.(res);
          } catch (err) {
            toast(err.message, 'err');
            setBusy(button, 'Ekstrak', false);
            return false;
          }
        },
      },
    ],
  });
  bindSwitches(body);
  return m;
}
