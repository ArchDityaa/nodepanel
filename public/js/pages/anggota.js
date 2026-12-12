import { api, state } from '../api.js?v=2';
import { icon, esc, fmtDate, toast, confirmDialog, modal } from '../ui.js';
import { pageHead, appPill, currentApp } from './common.js?v=2';

const PRESETS = {
  pemantau: ['console', 'files.read'],
  operator: ['console', 'power', 'terminal', 'files.read', 'files.write', 'schedules', 'backups'],
  teknisi: ['console', 'power', 'terminal', 'files.read', 'files.write', 'database', 'schedules', 'backups', 'startup'],
};

export async function mount(root) {
  const app = await currentApp(root);
  if (!app) return null;

  let data = null;
  let candidates = [];

  async function load() {
    try {
      data = await api(`/api/apps/${app.slug}/members`);
      candidates = [];
      if (data.can_manage) {
        try {
          candidates = (await api(`/api/apps/${app.slug}/members/candidates`)).candidates || [];
        } catch {}
      }
      render();
    } catch (err) {
      toast(err.message, 'err');
      root.innerHTML = `<section class="card"><div class="empty">${icon('users', 'width:26px;height:26px')}<h2>Tidak dapat membuka anggota server</h2><p>${esc(err.message)}</p></div></section>`;
    }
  }

  const permLabel = (key) => data?.permissions_catalog?.find((p) => p.key === key)?.label || key;
  const checkedPerms = (scopeEl) =>
    [...scopeEl.querySelectorAll('input[data-perm]:checked')].map((i) => i.dataset.perm);

  function permCheckboxes(selected = [], disabled = false) {
    const catalog = data?.permissions_catalog || [];
    return catalog
      .map(
        (p) => `<label class="sw" style="margin:2px 0 6px"><span>${esc(p.label)} <span class="mono tiny muted">(${esc(p.key)})</span></span><button type="button" role="switch" aria-checked="${selected.includes(p.key)}" class="tg perm-tg ${selected.includes(p.key) ? 'on' : ''}" data-perm="${esc(p.key)}" ${disabled ? 'disabled' : ''}><i></i><input type="checkbox" data-perm="${esc(p.key)}" ${selected.includes(p.key) ? 'checked' : ''} hidden></button></label>`
      )
      .join('');
  }

  function bindPermToggles(scope) {
    scope.querySelectorAll('.perm-tg').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        btn.classList.toggle('on');
        const on = btn.classList.contains('on');
        btn.setAttribute('aria-checked', String(on));
        const input = btn.querySelector('input[data-perm]');
        if (input) input.checked = on;
        const preset = scope.querySelector('#presetSel');
        if (preset) preset.value = 'kustom';
      });
    });
  }

  function render() {
    const members = data.members || [];
    const owner = data.owner;
    const roleLabel = (r) => (r === 'admin' ? 'Administrator' : r === 'owner' ? 'Pemilik' : 'Anggota');
    root.innerHTML = `
      ${pageHead({
        title: 'Anggota Server',
        desc: `Orang lain yang boleh mengakses <b>${esc(app.name)}</b> dengan izin terbatas — tanpa membagi kata sandi pemilik.`,
        pill: appPill(app),
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button>`,
      })}
      <section class="card">
        <div class="ch"><h2>Pemilik</h2>${icon('shield')}</div>
        <div class="li">
          <div><b>${esc(owner?.name || '—')} <span class="mono small">(${esc(owner?.username || '—')})</span></b><small>akses penuh ke server ini</small></div>
          <span class="tag on">${esc(roleLabel(owner?.role === 'admin' ? 'admin' : 'owner'))}</span>
        </div>
      </section>
      <section class="card">
        <div class="ch"><h2>Anggota (${members.length})</h2><span class="tiny muted">${data.can_manage ? 'Kelola izin per anggota di bawah' : 'Anda melihat sebagai anggota'}</span></div>
        ${
          members.length
            ? `<div class="table-wrap"><table class="tbl">
                <thead><tr><th>Pengguna</th><th>Izin</th><th>Bergabung</th><th></th></tr></thead>
                <tbody>${members
                  .map(
                    (m) => `<tr>
                      <td><div class="namecell">${icon('users')}<span><b style="font-weight:600">${esc(m.name)}</b><br><small class="muted mono">${esc(m.username)}</small></span></div></td>
                      <td data-label="Izin">${m.permissions.length ? m.permissions.map((p) => `<span class="tag">${esc(permLabel(p))}</span>`).join(' ') : '<span class="muted tiny">tanpa izin</span>'}</td>
                      <td class="muted nowrap" data-label="Bergabung">${fmtDate(m.created_at)}</td>
                      <td class="right-align nowrap">${data.can_manage && m.user_id !== state.user?.id ? `<button class="btn bs" data-edit="${esc(m.user_id)}">Ubah izin</button> <button class="ib" style="width:34px;height:34px" data-remove="${esc(m.user_id)}" data-username="${esc(m.username)}" title="Cabut akses" aria-label="Cabut akses">${icon('trash')}</button>` : '<span class="tiny muted">—</span>'}</td>
                    </tr>`
                  )
                  .join('')}</tbody>
              </table></div>`
            : `<div class="empty">${icon('users', 'width:26px;height:26px')}<h2>Belum ada anggota</h2><p>Tambahkan akun operator lain agar ikut mengelola server ini dengan izin terbatas.</p></div>`
        }
      </section>
      ${
        data.can_manage
          ? `<section class="card" id="addCard">
        <div class="ch"><h2>Tambah anggota</h2>${icon('plus')}</div>
        <div class="grid2" style="gap:14px">
          <label class="fld"><span class="fl">Akun operator</span>
            <select class="in" id="candidateSel">
              <option value="">— pilih akun —</option>
              ${candidates.map((c) => `<option value="${esc(c.username)}">${esc(c.username)} — ${esc(c.name)}${c.expired ? ' (masa aktif habis)' : ''}</option>`).join('')}
            </select>
          </label>
          <label class="fld"><span class="fl">Preset izin</span>
            <select class="in" id="presetSel">
              <option value="pemantau">Pemantau (konsol + baca file)</option>
              <option value="operator" selected>Operator Bot (konsol, daya, file, jadwal, backup)</option>
              <option value="teknisi">Teknisi (semua kecuali kelola anggota)</option>
              <option value="kustom">Kustom (atur centang di bawah)</option>
            </select>
          </label>
        </div>
        <div id="permList">${permCheckboxes(PRESETS.operator)}</div>
        <p class="tiny muted" style="margin:8px 0">Anggota hanya bisa masuk selama masa aktif akunnya berlaku. Administrator selalu punya akses penuh dan tidak perlu ditambahkan.</p>
        <button class="btn dk" id="btnAdd">${icon('plus')} Tambah anggota</button>
      </section>`
          : ''
      }`;

    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    bindPermToggles(root);
    root.querySelector('#presetSel')?.addEventListener('change', (e) => {
      const preset = PRESETS[e.target.value];
      if (!preset) return;
      root.querySelectorAll('.perm-tg').forEach((btn) => {
        const on = preset.includes(btn.dataset.perm);
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-checked', String(on));
        const input = btn.querySelector('input[data-perm]');
        if (input) input.checked = on;
      });
    });
    root.querySelector('#btnAdd')?.addEventListener('click', async () => {
      const username = root.querySelector('#candidateSel')?.value || '';
      if (!username) return toast('Pilih akun operator dulu.', 'err');
      const permissions = checkedPerms(root);
      try {
        await api(`/api/apps/${app.slug}/members`, { method: 'POST', body: { username, permissions } });
        toast(`@${username} sekarang menjadi anggota server.`, 'ok');
        load();
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    root.querySelectorAll('[data-remove]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog(`Cabut akses @${btn.dataset.username} dari server ini?`, {
          title: 'Cabut anggota',
          danger: true,
          okLabel: 'Cabut akses',
        });
        if (!ok) return;
        try {
          await api(`/api/apps/${app.slug}/members/${btn.dataset.remove}`, { method: 'DELETE' });
          toast('Akses anggota dicabut.', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
    root.querySelectorAll('[data-edit]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const member = members.find((m) => m.user_id === btn.dataset.edit);
        if (!member) return;
        modal({
          title: `Izin @${member.username}`,
          body: `<p class="muted" style="font-size:14px;margin-top:0">Atur izin anggota untuk server <b>${esc(app.name)}</b>.</p><div id="editPerms">${permCheckboxes(member.permissions)}</div>`,
          footer: [
            { label: 'Batal' },
            {
              label: 'Simpan izin',
              cls: 'dk',
              onClick: async ({ body }) => {
                try {
                  await api(`/api/apps/${app.slug}/members/${member.user_id}`, {
                    method: 'PATCH',
                    body: { permissions: checkedPerms(body) },
                  });
                  toast('Izin anggota diperbarui.', 'ok');
                  load();
                } catch (err) {
                  toast(err.message, 'err');
                  return false;
                }
              },
            },
          ],
        });
        bindPermToggles(document.querySelector('.modal') || root);
      });
    });
  }

  await load();
  return () => {};
}
