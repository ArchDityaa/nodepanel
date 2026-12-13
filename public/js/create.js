import { api, state, refreshApps, setActive, navigate } from './api.js?v=2';
import { modal, toast, icon, esc } from './ui.js';

const TEMPLATE_ICONS = { 'discord-bot': 'bot', 'express-api': 'api', 'telegram-bot': 'send', blank: 'node' };

export async function openCreateServer(preset = {}) {
  let templates = [];
  let versions = state.versions.length ? state.versions : ['18', '20', '22', '24'];
  let installed = state.installed || [];
  try {
    const data = await api('/api/templates');
    templates = data.templates || [];
    versions = data.versions || versions;
    installed = data.installed || installed;
  } catch {}
  let ownerUsers = [];
  if (state.user?.role === 'admin') {
    try {
      ownerUsers = (await api('/api/users')).users || [];
    } catch {}
  }
  const defTemplate = preset.template || templates[0]?.id || 'discord-bot';
  const defNode = state.settings.default_node || '20';
  // Custom resource (khusus admin): default dari Pengaturan panel.
  const isAdmin = state.user?.role === 'admin';
  const dfl = (key, fallback) => {
    const v = state.settings?.[key];
    const n = Number(v);
    return v === undefined || v === null || v === '' || !Number.isFinite(n) ? fallback : n;
  };
  const defRes = {
    cpu_limit: dfl('default_cpu_limit', 100),
    mem_limit: dfl('default_mem_limit', 1024),
    disk_limit: dfl('default_disk_limit', 5120),
    swap_limit: dfl('default_swap_limit', 0),
    pids_limit: dfl('default_pids_limit', 512),
    io_weight: dfl('default_io_weight', 0),
  };
  const resField = (label, inputId, unlId, value, unlimited, hint, attrs = '') => `
    <div class="fld"><span class="fl">${label}</span>
      <div style="display:flex;gap:10px;align-items:center">
        <input class="in mono" id="${inputId}" type="number" value="${value}" ${attrs} style="flex:1" ${unlimited ? 'disabled' : ''}>
        <label class="sw" style="margin:0;white-space:nowrap"><span>∞</span><button type="button" class="tg ${unlimited ? 'on' : ''}" data-input="${unlId}" role="switch" aria-checked="${unlimited ? 'true' : 'false'}" title="Unlimited"><i></i></button></label>
        <input type="checkbox" id="${unlId}" ${unlimited ? 'checked' : ''} hidden>
      </div>
      <span class="tiny muted" style="display:block;margin-top:4px">${hint}</span></div>`;
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="fld">
      <span class="fl">Pilih template</span>
      <div class="grid2" id="tplPick" style="gap:10px">
        ${templates
          .map(
            (t) => `<button type="button" class="tpl" data-tpl="${esc(t.id)}" style="min-height:96px;padding:12px;${
              t.id === defTemplate ? 'border-color:#504B38;box-shadow:inset 0 0 0 1px #504B38' : ''
            }">
              <span class="ico">${icon(TEMPLATE_ICONS[t.id] || 'node', 'width:20px;height:20px')}</span>
              <b>${esc(t.short)}</b><small>${esc(t.description)}</small>
            </button>`
          )
          .join('')}
      </div>
    </div>
    <label class="fld"><span class="fl">Nama server</span><input class="in" id="cName" placeholder="orbit-bot" maxlength="41" autocomplete="off"></label>
    <div class="grid2">
      <label class="fld"><span class="fl">Versi Node.js</span>
        <select class="in" id="cNode">
          ${versions
            .map((v) => {
              const inst = installed.find((x) => String(x).startsWith(`${v}.`));
              return `<option value="${v}"${String(v) === String(defNode) ? ' selected' : ''}>${v} LTS${inst ? ` · ${inst} siap` : ''}</option>`;
            })
            .join('')}
        </select>
      </label>
      <label class="fld"><span class="fl">Package manager</span>
        <select class="in" id="cPm"><option value="npm">npm</option><option value="pnpm">pnpm</option><option value="yarn">yarn</option></select>
      </label>
    </div>
    ${ownerUsers.length ? `<label class="fld"><span class="fl">Pemilik server</span><select class="in" id="cOwner">${ownerUsers.map((u) => `<option value="${esc(u.id)}"${u.id === state.user?.id ? ' selected' : ''}>${esc(u.username)} (${esc(u.role)})</option>`).join('')}</select><span class="tiny muted" style="display:block;margin-top:6px">Operator hanya dapat melihat server miliknya sendiri.</span></label>` : ''}
    <label class="fld"><span class="fl">Port (kosongkan untuk otomatis)</span><input class="in mono" id="cPort" type="number" min="1024" max="65535" placeholder="3001"></label>
    ${isAdmin ? `<div>
      <span class="fl" style="display:block;margin-bottom:8px">Batas sumber daya (khusus administrator · ∞ = unlimited)</span>
      <div class="grid2" style="gap:12px">
        ${resField('CPU (% dari 1 core)', 'cCpu', 'cCpuUnl', defRes.cpu_limit > 0 ? defRes.cpu_limit : '', defRes.cpu_limit === 0, '100% = 1 core · ∞ = unlimited', 'min="5" step="5" max="10000"')}
        ${resField('Memori (MiB)', 'cMem', 'cMemUnl', defRes.mem_limit > 0 ? defRes.mem_limit : '', defRes.mem_limit === 0, '∞ = tanpa batas RAM', 'min="32"')}
        ${resField('Disk (MiB)', 'cDisk', 'cDiskUnl', defRes.disk_limit > 0 ? defRes.disk_limit : '', defRes.disk_limit === 0, '∞ = tanpa kuota disk', 'min="32"')}
        ${resField('Swap (MiB)', 'cSwap', 'cSwapUnl', defRes.swap_limit > 0 ? defRes.swap_limit : 0, defRes.swap_limit === -1, '0 = mati · ∞ = unlimited', 'min="0"')}
        ${resField('Proses / thread (PID)', 'cPids', 'cPidsUnl', defRes.pids_limit > 0 ? defRes.pids_limit : '', defRes.pids_limit === 0, '∞ = unlimited', 'min="16"')}
        <div class="fld"><span class="fl">IO weight</span><input class="in mono" id="cIo" type="number" min="0" max="1000" step="10" value="${defRes.io_weight}"><span class="tiny muted" style="display:block;margin-top:4px">0 = default · 10–1000</span></div>
      </div>
    </div>` : ''}
    <div class="sw" style="margin:6px 0 10px"><span>Pasang dependency otomatis</span><button type="button" class="tg on" data-input="cInstall" role="switch" aria-checked="true" aria-label="Pasang dependency otomatis"><i></i></button><input type="checkbox" id="cInstall" checked hidden></div>
    <div class="sw" style="margin:0 0 6px"><span>Jalankan server setelah dibuat</span><button type="button" class="tg on" data-input="cStart" role="switch" aria-checked="true" aria-label="Jalankan server"><i></i></button><input type="checkbox" id="cStart" checked hidden></div>
    <p class="tiny muted" style="margin:12px 0 0">Runtime Node.js akan diunduh sekali saat pertama dipakai. Proses berjalan nyata di mesin ini dan dapat dipantau dari Konsol.</p>`;

  let selected = defTemplate;
  const m = modal({
    title: 'Buat Server Baru',
    body,
    wide: true,
    footer: [
      { label: 'Batal' },
      {
        label: 'Buat server',
        cls: 'dk',
        onClick: async ({ button }) => {
          const name = body.querySelector('#cName').value.trim();
          if (name.length < 2) {
            toast('Nama server minimal 2 karakter', 'err');
            return false;
          }
          button.disabled = true;
          button.textContent = 'Membuat…';
          const resVal = (inputId, unlId, unlimitedValue) => {
            if (body.querySelector(`#${unlId}`)?.checked) return unlimitedValue;
            const v = Number(body.querySelector(`#${inputId}`)?.value);
            return Number.isFinite(v) ? v : 0;
          };
          const resBody = isAdmin
            ? {
                cpu_limit: resVal('cCpu', 'cCpuUnl', 0),
                mem_limit: resVal('cMem', 'cMemUnl', 0),
                disk_limit: resVal('cDisk', 'cDiskUnl', 0),
                swap_limit: resVal('cSwap', 'cSwapUnl', -1),
                pids_limit: resVal('cPids', 'cPidsUnl', 0),
                io_weight: Math.max(0, Math.floor(Number(body.querySelector('#cIo')?.value) || 0)),
              }
            : {};
          try {
            const res = await api('/api/apps', {
              method: 'POST',
              body: {
                name,
                ...resBody,
                template: selected,
                node_version: body.querySelector('#cNode').value,
                package_manager: body.querySelector('#cPm').value,
                owner_id: body.querySelector('#cOwner')?.value || undefined,
                port: body.querySelector('#cPort').value || undefined,
                install: body.querySelector('#cInstall').checked,
                start: body.querySelector('#cStart').checked,
              },
            });
            toast(`Server ${name} dibuat`, 'ok');
            await refreshApps();
            setActive(res.app?.slug || '');
            window.dispatchEvent(new CustomEvent('np:apps'));
            navigate('#/konsol');
            setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')), 30);
          } catch (err) {
            button.disabled = false;
            button.textContent = 'Buat server';
            toast(err.message, 'err');
            return false;
          }
        },
      },
    ],
  });

  body.querySelectorAll('[data-tpl]').forEach((b) => {
    b.addEventListener('click', () => {
      selected = b.dataset.tpl;
      body.querySelectorAll('[data-tpl]').forEach((x) => {
        x.style.borderColor = '';
        x.style.boxShadow = '';
      });
      b.style.borderColor = '#504B38';
      b.style.boxShadow = 'inset 0 0 0 1px #504B38';
    });
  });
  body.querySelectorAll('.tg[data-input]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const input = body.querySelector(`#${btn.dataset.input}`);
      const on = !btn.classList.contains('on');
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
      if (input) input.checked = on;
    });
  });
  // Toggle ∞ resource: nonaktifkan input angka pasangannya.
  for (const [unlId, inputId] of [['cCpuUnl', 'cCpu'], ['cMemUnl', 'cMem'], ['cDiskUnl', 'cDisk'], ['cSwapUnl', 'cSwap'], ['cPidsUnl', 'cPids']]) {
    const sw = body.querySelector(`.tg[data-input="${unlId}"]`);
    sw?.addEventListener('click', () => {
      const input = body.querySelector(`#${inputId}`);
      if (input) input.disabled = sw.classList.contains('on');
    });
  }
  const nameInput = body.querySelector('#cName');
  nameInput.focus();
  nameInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      m.footer.querySelector('.btn.dk')?.click();
    }
  });
  return m;
}
