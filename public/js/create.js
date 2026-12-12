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
          try {
            const res = await api('/api/apps', {
              method: 'POST',
              body: {
                name,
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
