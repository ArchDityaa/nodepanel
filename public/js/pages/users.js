import { api, state } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtDate,
  initials,
  toast,
  confirmDialog,
  formModal,
} from '../ui.js';
import { pageHead } from './common.js';

export async function mount(root) {
  let users = [];

  async function load() {
    try {
      const data = await api('/api/users');
      users = data.users || [];
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function expiryCell(u) {
    if (u.role === 'admin') return '<span class="muted">—</span>';
    if (!u.expires_at) return '<span class="tag">Tanpa batas</span>';
    const exp = Number(u.expires_at);
    const now = Date.now();
    if (u.purged_at) return `<span class="tag off">Data dihapus</span> <span class="muted nowrap">${fmtDate(u.purged_at)}</span>`;
    if (exp < now) return `<span class="tag off">Habis</span> <span class="muted nowrap">${fmtDate(exp)}</span>`;
    const days = Math.ceil((exp - now) / 86400000);
    return `<span class="tag ${days <= 7 ? 'off' : 'on'}">${days} hari</span> <span class="muted nowrap">s.d. ${fmtDate(exp)}</span>`;
  }

  function render() {
    root.innerHTML = `
      ${pageHead({
        title: 'Pengguna',
        desc: 'Kelola akun yang dapat masuk ke panel ini. Akun administrator dapat mengubah semua pengaturan.',
        pill: `<span class="tag">${users.length} akun</span>`,
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button><button class="btn dk" id="btnNew">${icon('plus')} Tambah pengguna</button>`,
      })}
      <section class="card">
        <div class="ch"><h2>Akun panel</h2><span class="tiny muted">Sesi berlaku 7 hari</span></div>
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>Nama</th><th>Username</th><th>Peran</th><th>Masa aktif</th><th>Dibuat</th><th></th></tr></thead>
          <tbody>${users
            .map(
              (u) => `<tr>
                <td><div class="namecell"><span class="avatar-sm">${esc(initials(u.name))}</span><span>${esc(u.name)}${u.id === state.user?.id ? ' <span class="tag off">Anda</span>' : ''}</span></div></td>
                <td class="mono small" data-label="Username">${esc(u.username)}</td>
                <td data-label="Peran">${u.role === 'admin' ? '<span class="tag on">Administrator</span>' : '<span class="tag">Operator</span>'}</td>
                <td data-label="Masa aktif">${expiryCell(u)}</td>
                <td class="muted nowrap" data-label="Dibuat">${fmtDate(u.created_at)}</td>
                <td class="right-align nowrap">
                  <button class="ib" style="width:34px;height:34px" data-edit="${esc(u.id)}" title="Edit" aria-label="Edit">${icon('edit')}</button>
                  ${u.id === state.user?.id ? '' : `<button class="ib" style="width:34px;height:34px" data-delete="${esc(u.id)}" data-name="${esc(u.username)}" title="Hapus" aria-label="Hapus">${icon('trash')}</button>`}
                </td>
              </tr>`
            )
            .join('')}</tbody>
        </table></div>
      </section>
      <section class="grid2">
        <div class="card">
          <div class="ch"><h2>Peran</h2></div>
          <div class="kvline"><span>Administrator</span><b>Akses penuh ke semua server dan pengaturan</b></div>
          <div class="kvline"><span>Operator</span><b>Dapat mengelola server, tanpa pengaturan panel</b></div>
        </div>
        <div class="card">
          <div class="ch"><h2>Keamanan</h2></div>
          <div class="kvline"><span>Kata sandi</span><b>Disimpan dengan scrypt + salt</b></div>
          <div class="kvline"><span>Proteksi CSRF</span><b>Aktif untuk semua perubahan</b></div>
          <div class="kvline"><span>Rate limit login</span><b>10 percobaan / 10 menit</b></div>
        </div>
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnNew')?.addEventListener('click', addUser);
    root.querySelectorAll('[data-edit]').forEach((b) => {
      b.addEventListener('click', () => editUser(users.find((u) => u.id === b.dataset.edit)));
    });
    root.querySelectorAll('[data-delete]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog(`Hapus akun "${b.dataset.name}"? Semua sesi dihentikan dan semua server milik akun ini akan dihapus permanen.`, {
          title: 'Hapus pengguna',
          danger: true,
          okLabel: 'Hapus',
        });
        if (!ok) return;
        try {
          await api(`/api/users/${b.dataset.delete}`, { method: 'DELETE' });
          toast('Pengguna dihapus', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
  }

  async function addUser() {
    const values = await formModal({
      title: 'Tambah pengguna',
      fields: [
        { name: 'name', label: 'Nama lengkap', placeholder: 'Rina Aulia' },
        { name: 'username', label: 'Username', placeholder: 'rina', hint: '3–32 karakter: huruf kecil, angka, titik, garis.' },
        { name: 'password', label: 'Kata sandi', type: 'password', hint: 'Minimal 6 karakter.' },
        {
          name: 'role',
          label: 'Peran',
          type: 'select',
          value: 'operator',
          options: [
            { value: 'operator', label: 'Operator' },
            { value: 'admin', label: 'Administrator' },
          ],
        },
        {
          name: 'durationDays',
          label: 'Masa aktif operator (hari)',
          type: 'number',
          min: 1,
          value: 30,
          hint: 'Administrator tidak dibatasi masa aktif.',
        },
      ],
      submitLabel: 'Tambah pengguna',
      onSubmit: async (v) => {
        await api('/api/users', { method: 'POST', body: v });
      },
    });
    if (values) {
      toast('Pengguna ditambahkan', 'ok');
      load();
    }
  }

  async function editUser(user) {
    if (!user) return;
    const values = await formModal({
      title: `Edit ${user.username}`,
      fields: [
        { name: 'name', label: 'Nama lengkap', value: user.name },
        {
          name: 'role',
          label: 'Peran',
          type: 'select',
          value: user.role,
          options: [
            { value: 'operator', label: 'Operator' },
            { value: 'admin', label: 'Administrator' },
          ],
        },
        {
          name: 'password',
          label: 'Kata sandi baru',
          type: 'password',
          placeholder: 'kosongkan jika tidak diubah',
          hint: 'Minimal 6 karakter. Semua sesi lain akan dihentikan.',
        },
        {
          name: 'extendDays',
          label: 'Perpanjang masa aktif (hari)',
          type: 'number',
          min: 1,
          placeholder: 'kosongkan jika tidak diubah',
          hint: 'Ditambahkan ke masa aktif sekarang, atau dari hari ini bila sudah habis.',
        },
      ],
      submitLabel: 'Simpan',
      onSubmit: async (v) => {
        await api(`/api/users/${user.id}`, {
          method: 'PATCH',
          body: {
            name: v.name,
            role: v.role,
            password: v.password || undefined,
            extendDays: v.extendDays ? Number(v.extendDays) : undefined,
          },
        });
      },
    });
    if (values) {
      toast('Pengguna diperbarui', 'ok');
      load();
    }
  }

  await load();
  return null;
}
