import { api, state, activeApp } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtDateTime,
  toast,
  confirmDialog,
  formModal,
} from '../ui.js';
import { pageHead, noAppState, appPill, cronHuman, currentApp } from './common.js?v=2';

const KIND_ICON = {
  restart: 'refresh',
  start: 'play',
  stop: 'stop',
  backup: 'backup',
  clearlog: 'trash',
  command: 'code',
};

export async function mount(root) {
  const app = await currentApp(root);
  if (!app) return null;
  const kinds = state.kinds && Object.keys(state.kinds).length ? state.kinds : {
    restart: 'Restart aplikasi',
    start: 'Mulai aplikasi',
    stop: 'Hentikan aplikasi',
    backup: 'Buat backup',
    clearlog: 'Bersihkan log',
    command: 'Perintah kustom',
  };

  let schedules = [];

  async function load() {
    try {
      const data = await api(`/api/schedules?app=${encodeURIComponent(app.slug)}`);
      schedules = data.schedules || [];
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function render() {
    root.innerHTML = `
      ${pageHead({
        title: 'Jadwal',
        desc: `Otomatisasi restart, backup, dan perintah untuk <b>${esc(app.name)}</b> dengan ekspresi cron.`,
        pill: appPill(app),
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button><button class="btn dk" id="btnNew">${icon('plus')} Jadwal baru</button>`,
      })}
      <section class="card">
        <div class="ch"><h2>Jadwal aktif</h2><span class="tiny muted">Zona waktu ${esc(state.settings.timezone || 'Asia/Jakarta')}</span></div>
        ${
          schedules.length
            ? `<div class="table-wrap"><table class="tbl">
                <thead><tr><th>Nama</th><th>Jenis</th><th>Cron</th><th>Terakhir</th><th>Status</th><th></th></tr></thead>
                <tbody>${schedules
                  .map(
                    (s) => `<tr>
                      <td><div class="namecell">${icon(KIND_ICON[s.kind] || 'clock')}<span>${esc(s.name)}</span></div></td>
                      <td class="muted nowrap" data-label="Jenis">${esc(kinds[s.kind] || s.kind)}</td>
                      <td data-label="Cron"><span class="mono small">${esc(s.cron)}</span><br><small class="muted">${esc(cronHuman(s.cron))}</small></td>
                      <td class="muted nowrap" data-label="Terakhir">${s.last_run ? fmtDateTime(s.last_run) : '—'}</td>
                      <td data-label="Status">${s.last_status ? `<span class="tag ${String(s.last_status).startsWith('error') ? 'warn' : 'on'}">${esc(String(s.last_status).slice(0, 30))}</span>` : '<span class="tag off">Belum jalan</span>'}</td>
                      <td class="right-align nowrap">
                        <button class="tg ${s.enabled ? 'on' : ''}" role="switch" aria-checked="${s.enabled ? 'true' : 'false'}" aria-label="Aktifkan ${esc(s.name)}" data-toggle="${esc(s.id)}"><i></i></button>
                        <button class="ib" style="width:34px;height:34px" data-run="${esc(s.id)}" title="Jalankan sekarang" aria-label="Jalankan">${icon('play')}</button>
                        <button class="ib" style="width:34px;height:34px" data-edit="${esc(s.id)}" title="Edit" aria-label="Edit">${icon('edit')}</button>
                        <button class="ib" style="width:34px;height:34px" data-delete="${esc(s.id)}" data-name="${esc(s.name)}" title="Hapus" aria-label="Hapus">${icon('trash')}</button>
                      </td>
                    </tr>`
                  )
                  .join('')}</tbody></table></div>`
            : `<div class="empty">${icon('clock', 'width:26px;height:26px')}<h2>Belum ada jadwal</h2><p>Contoh: restart harian pukul 04:00 atau backup mingguan setiap Minggu 02:00.</p><button class="btn dk" id="btnEmptyNew">${icon('plus')} Buat jadwal</button></div>`
        }
      </section>
      <section class="card">
        <div class="ch"><h2>Referensi cepat</h2></div>
        <div class="grid3" style="gap:14px">
          <div class="card" style="background:#F8F3D9;margin:0"><b class="small">Setiap hari 04:00</b><div class="mono small muted">0 4 * * *</div></div>
          <div class="card" style="background:#F8F3D9;margin:0"><b class="small">Setiap Minggu 02:00</b><div class="mono small muted">0 2 * * 0</div></div>
          <div class="card" style="background:#F8F3D9;margin:0"><b class="small">Setiap 30 menit</b><div class="mono small muted">*/30 * * * *</div></div>
        </div>
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnNew')?.addEventListener('click', () => openForm());
    root.querySelector('#btnEmptyNew')?.addEventListener('click', () => openForm());
    root.querySelectorAll('[data-toggle]').forEach((b) => {
      b.addEventListener('click', async () => {
        const enabled = !b.classList.contains('on');
        try {
          await api(`/api/schedules/${b.dataset.toggle}`, { method: 'PATCH', body: { enabled } });
          b.classList.toggle('on', enabled);
          b.setAttribute('aria-checked', enabled ? 'true' : 'false');
          toast(enabled ? 'Jadwal diaktifkan' : 'Jadwal dinonaktifkan', 'ok');
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
    root.querySelectorAll('[data-run]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          b.disabled = true;
          const res = await api(`/api/schedules/${b.dataset.run}/run`, { method: 'POST', body: {} });
          toast(`Jadwal dijalankan: ${res.result?.status || 'ok'}`, 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
          b.disabled = false;
        }
      });
    });
    root.querySelectorAll('[data-edit]').forEach((b) => {
      b.addEventListener('click', () => {
        const row = schedules.find((s) => s.id === b.dataset.edit);
        if (row) openForm(row);
      });
    });
    root.querySelectorAll('[data-delete]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog(`Hapus jadwal "${b.dataset.name}"?`, {
          title: 'Hapus jadwal',
          danger: true,
          okLabel: 'Hapus',
        });
        if (!ok) return;
        try {
          await api(`/api/schedules/${b.dataset.delete}`, { method: 'DELETE' });
          toast('Jadwal dihapus', 'ok');
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
  }

  async function openForm(row = null) {
    const values = await formModal({
      title: row ? 'Edit jadwal' : 'Jadwal baru',
      fields: [
        { name: 'name', label: 'Nama jadwal', value: row?.name || '', placeholder: 'Restart harian' },
        {
          name: 'kind',
          label: 'Jenis',
          type: 'select',
          value: row?.kind || 'restart',
          options: Object.entries(kinds).map(([value, label]) => ({ value, label })),
        },
        {
          name: 'cron',
          label: 'Ekspresi cron',
          value: row?.cron || '0 4 * * *',
          mono: true,
          hint: 'Menit jam hari-bulan bulan hari-minggu. Contoh: 0 4 * * * (setiap hari 04:00).',
        },
        {
          name: 'payload',
          label: 'Perintah kustom (khusus jenis "Perintah kustom")',
          type: 'textarea',
          value: row?.payload || '',
          rows: 3,
          mono: true,
          hint: 'Dijalankan dengan /bin/sh di folder aplikasi. Kosongkan untuk jenis lain.',
        },
        { name: 'enabled', label: 'Aktifkan jadwal', type: 'switch', value: row ? !!row.enabled : true },
      ],
      submitLabel: row ? 'Simpan' : 'Buat jadwal',
      onSubmit: async (v) => {
        const payload = { name: v.name, kind: v.kind, cron: v.cron, payload: v.payload, enabled: v.enabled, app_id: app.id };
        if (row) await api(`/api/schedules/${row.id}`, { method: 'PATCH', body: payload });
        else await api('/api/schedules', { method: 'POST', body: payload });
      },
    });
    if (values) {
      toast(row ? 'Jadwal diperbarui' : 'Jadwal dibuat', 'ok');
      load();
    }
  }

  await load();
  return null;
}
