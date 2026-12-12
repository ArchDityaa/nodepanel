import { api, activeApp } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  fmtDateTime,
  toast,
  confirmDialog,
  formModal,
} from '../ui.js';
import { pageHead, noAppState, appPill, currentApp } from './common.js?v=2';

export async function mount(root) {
  const app = await currentApp(root);
  if (!app) return null;

  let backups = [];
  let max = 5;

  async function load() {
    try {
      const data = await api(`/api/apps/${app.slug}/backups`);
      backups = data.backups || [];
      max = data.max || 5;
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function render() {
    const total = backups.reduce((n, b) => n + (b.size || 0), 0);
    root.innerHTML = `
      ${pageHead({
        title: 'Backup',
        desc: `Snapshot folder aplikasi <b>${esc(app.name)}</b> dalam arsip tar.gz. Maksimal ${max} backup per server.`,
        pill: appPill(app),
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button><button class="btn dk" id="btnNew">${icon('plus')} Backup baru</button>`,
      })}
      <section class="stats stats-3">
        <div class="card"><div class="sh"><span>Total backup</span>${icon('backup')}</div><b class="v">${backups.length}<small> / ${max}</small></b><p class="nt">${backups.filter((b) => b.locked).length} terkunci</p></div>
        <div class="card"><div class="sh"><span>Ukuran</span>${icon('disk')}</div><b class="v">${fmtBytes(total)}</b><p class="nt">tanpa node_modules</p></div>
        <div class="card"><div class="sh"><span>Terakhir</span>${icon('clock')}</div><b class="v" style="font-size:20px">${backups[0] ? fmtDateTime(backups[0].created_at) : '—'}</b><p class="nt">${backups[0] ? esc(backups[0].name) : 'belum ada backup'}</p></div>
      </section>
      <section class="card">
        <div class="ch"><h2>Daftar backup</h2><span class="tiny muted">Retensi otomatis menyisakan ${max} backup tidak terkunci terbaru</span></div>
        ${
          backups.length
            ? `<div class="table-wrap"><table class="tbl">
                <thead><tr><th>Nama</th><th>Ukuran</th><th>Dibuat</th><th>Status</th><th></th></tr></thead>
                <tbody>${backups
                  .map(
                    (b) => `<tr>
                      <td><div class="namecell">${icon('backup')}<span><b style="font-weight:600">${esc(b.name)}</b><br><small class="muted mono">${esc(b.file.split('/').pop())}</small></span></div></td>
                      <td class="nowrap" data-label="Ukuran">${fmtBytes(b.size)}</td>
                      <td class="muted nowrap" data-label="Dibuat">${fmtDateTime(b.created_at)}</td>
                      <td data-label="Status">${b.locked ? '<span class="tag on">Terkunci</span>' : '<span class="tag off">Terbuka</span>'}</td>
                      <td class="right-align nowrap">
                        <button class="btn bs" data-restore="${esc(b.id)}">${icon('restore')} Restore</button>
                        <button class="ib" style="width:34px;height:34px" data-download="${esc(b.id)}" title="Unduh" aria-label="Unduh">${icon('download')}</button>
                        <button class="ib" style="width:34px;height:34px" data-lock="${esc(b.id)}" data-locked="${b.locked ? '1' : ''}" title="${b.locked ? 'Buka kunci' : 'Kunci'}" aria-label="${b.locked ? 'Buka kunci' : 'Kunci'}">${icon(b.locked ? 'unlock' : 'lock')}</button>
                        <button class="ib" style="width:34px;height:34px" data-delete="${esc(b.id)}" data-name="${esc(b.name)}" title="Hapus" aria-label="Hapus">${icon('trash')}</button>
                      </td>
                    </tr>`
                  )
                  .join('')}</tbody>
              </table></div>`
            : `<div class="empty">${icon('backup', 'width:26px;height:26px')}<h2>Belum ada backup</h2><p>Buat snapshot pertama sebelum melakukan perubahan besar.</p><button class="btn dk" id="btnEmptyNew">${icon('plus')} Backup baru</button></div>`
        }
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnNew')?.addEventListener('click', create);
    root.querySelector('#btnEmptyNew')?.addEventListener('click', create);
    root.querySelectorAll('[data-download]').forEach((b) => {
      b.addEventListener('click', () => {
        window.location.href = `/api/backups/${b.dataset.download}/download`;
      });
    });
    root.querySelectorAll('[data-restore]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog(
          'Restore backup ini? Folder aplikasi saat ini akan diganti dan server akan dijalankan ulang.',
          { title: 'Restore backup', danger: true, okLabel: 'Restore' }
        );
        if (!ok) return;
        try {
          await api(`/api/backups/${b.dataset.restore}/restore`, { method: 'POST', body: {} });
          toast('Backup dipulihkan', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
    root.querySelectorAll('[data-lock]').forEach((b) => {
      b.addEventListener('click', async () => {
        const locked = !b.dataset.locked;
        try {
          await api(`/api/backups/${b.dataset.lock}`, { method: 'PATCH', body: { locked } });
          toast(locked ? 'Backup dikunci' : 'Kunci dibuka', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
    root.querySelectorAll('[data-delete]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog(`Hapus backup "${b.dataset.name}"?`, {
          title: 'Hapus backup',
          danger: true,
          okLabel: 'Hapus',
        });
        if (!ok) return;
        try {
          await api(`/api/backups/${b.dataset.delete}`, { method: 'DELETE' });
          toast('Backup dihapus', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
  }

  async function create() {
    const values = await formModal({
      title: 'Backup baru',
      fields: [
        { name: 'name', label: 'Nama backup', placeholder: 'kosongkan untuk otomatis', value: '' },
        { name: 'lock', label: 'Kunci backup (tidak ikut terhapus retensi)', type: 'switch', value: false },
      ],
      submitLabel: 'Buat backup',
      onSubmit: async (v) => {
        await api(`/api/apps/${app.slug}/backups`, {
          method: 'POST',
          body: { name: v.name || undefined, lock: v.lock },
        });
      },
    });
    if (values) {
      toast('Backup dibuat', 'ok');
      load();
    }
  }

  await load();
  return null;
}
