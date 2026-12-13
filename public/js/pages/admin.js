import { api, state, navigate } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  fmtDateTime,
  fmtUptime,
  timeAgo,
  toast,
  confirmDialog,
} from '../ui.js';
import { pageHead, statusTag } from './common.js';

const ACTION_LABEL = {
  'app.create': 'Server dibuat',
  'app.boot': 'Server dinyalakan',
  'app.start': 'Server dijalankan',
  'app.stop': 'Server dihentikan',
  'app.kill': 'Server dimatikan paksa',
  'app.crash': 'Server berhenti tak terduga',
  'app.restart': 'Server di-restart',
  'app.delete': 'Server dihapus',
  'app.update': 'Konfigurasi diperbarui',
  'app.install': 'Dependency dipasang',
  'file.write': 'File disimpan',
  'file.upload': 'File diunggah',
  'file.delete': 'File dihapus',
  'file.rename': 'File diubah nama',
  'file.mkdir': 'Folder dibuat',
  'backup.create': 'Backup dibuat',
  'backup.restore': 'Backup dipulihkan',
  'backup.delete': 'Backup dihapus',
  'backup.lock': 'Backup dikunci',
  'backup.unlock': 'Backup dibuka',
  'schedule.create': 'Jadwal dibuat',
  'schedule.update': 'Jadwal diperbarui',
  'schedule.delete': 'Jadwal dihapus',
  'schedule.fire': 'Jadwal berjalan',
  'schedule.run': 'Jadwal dijalankan manual',
  'auth.login': 'Login',
  'auth.logout': 'Logout',
  'auth.failed': 'Percobaan login gagal',
  'auth.2fa.required': 'Login menunggu 2FA',
  'account.password': 'Kata sandi diganti',
  'account.2fa.setup': '2FA disiapkan',
  'account.2fa.enable': '2FA diaktifkan',
  'account.2fa.disable': '2FA dinonaktifkan',
  'account.apikey.create': 'API key dibuat',
  'account.apikey.revoke': 'API key dicabut',
  'app.member.add': 'Anggota ditambahkan',
  'app.member.update': 'Izin anggota diubah',
  'app.member.remove': 'Anggota dicabut',
  'settings.update': 'Pengaturan diperbarui',
  'tunnel.start': 'Tunnel dimulai',
  'tunnel.stop': 'Tunnel dihentikan',
  'tunnel.connect': 'Tunnel terhubung',
  'tunnel.disconnect': 'Tunnel terputus',
  'user.create': 'Pengguna ditambahkan',
  'user.update': 'Pengguna diperbarui',
  'user.delete': 'Pengguna dihapus',
  'system.restart': 'Panel di-restart',
  'audit.clear': 'Log dibersihkan',
  'db.write': 'Query database ditulis',
  'node.update': 'Node diperbarui',
};

const ACTION_ICON = {
  create: 'plus',
  start: 'play',
  stop: 'stop',
  kill: 'power',
  crash: 'warning',
  restart: 'refresh',
  delete: 'trash',
  update: 'edit',
  install: 'download',
  login: 'key',
  logout: 'logout',
  failed: 'warning',
  backup: 'backup',
  restore: 'restore',
  schedule: 'clock',
  tunnel: 'globe',
  settings: 'settings',
  user: 'users',
  audit: 'trash',
};

export async function mount(root) {
  let audit = [];
  let system = null;
  let users = [];
  let dash = null;
  let settings = { ...(state.settings || {}) };
  let query = '';
  let kind = 'all';

  async function load() {
    try {
      const [a, s, u, se] = await Promise.all([
        api('/api/audit?limit=200'),
        api('/api/system'),
        api('/api/users'),
        api('/api/settings'),
      ]);
      audit = a.audit || [];
      system = s;
      users = u.users || [];
      settings = se.settings || settings;
      try {
        dash = await api('/api/admin/dashboard');
      } catch {
        dash = null;
      }
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function kinds() {
    const set = new Set(audit.map((a) => String(a.action || '').split('.')[0]));
    return ['all', ...Array.from(set).sort()];
  }

  function list() {
    let rows = audit.slice();
    if (kind !== 'all') rows = rows.filter((a) => String(a.action || '').startsWith(`${kind}.`));
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      rows = rows.filter(
        (a) =>
          actionLabel(a.action).toLowerCase().includes(q) ||
          String(a.detail || '').toLowerCase().includes(q) ||
          String(a.user_name || '').toLowerCase().includes(q)
      );
    }
    return rows;
  }

  function render() {
    const rows = list();
    const apps = state.apps.length;
    const running = state.apps.filter((a) => a.running).length;
    root.innerHTML = `
      ${pageHead({
        title: 'Admin',
        desc: 'Kontrol administratif panel: audit aktivitas, kesehatan host, akun, dan pemeliharaan.',
        pill: `<span class="tag on">${icon('shield')} Administrator</span>`,
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button><button class="btn dk" id="btnClear">${icon('trash')} Bersihkan log</button>`,
      })}
      <section class="stats stats-4">
        <div class="card"><div class="sh"><span>Server</span>${icon('servers')}</div><b class="v">${apps}<small> / ${running} jalan</small></b><p class="nt">${running ? 'proses aktif' : 'tidak ada proses aktif'}</p></div>
        <div class="card"><div class="sh"><span>Akun</span>${icon('users')}</div><b class="v">${users.length}</b><p class="nt">${users.filter((u) => u.role === 'admin').length} administrator</p></div>
        <div class="card"><div class="sh"><span>Log audit</span>${icon('activity')}</div><b class="v">${audit.length}</b><p class="nt">100 terakhir dimuat</p></div>
        <div class="card"><div class="sh"><span>Uptime panel</span>${icon('clock')}</div><b class="v" style="font-size:24px">${fmtUptime((system?.panel_uptime || 0) * 1000)}</b><p class="nt">${esc(system?.hostname || '—')}</p></div>
      </section>
      ${
        dash
          ? `<section class="stats stats-4">
        <div class="card"><div class="sh"><span>Masa aktif ≤ 7 hari</span>${icon('clock')}</div><b class="v">${dash.users.expiring_7d}</b><p class="nt">${dash.users.expired} sudah habis — periksa halaman Pengguna</p></div>
        <div class="card"><div class="sh"><span>Anggota server</span>${icon('users')}</div><b class="v">${dash.members_total}</b><p class="nt">subuser di semua server</p></div>
        <div class="card"><div class="sh"><span>Backup tersimpan</span>${icon('backup')}</div><b class="v">${dash.backups_total}</b><p class="nt">di seluruh panel</p></div>
        <div class="card"><div class="sh"><span>Kuota CPU terjual</span>${icon('hexagon')}</div><b class="v">${dash.nodes.reduce((n, x) => n + (x.quota_cpu_vcpu || 0), 0)}<small> vCPU</small></b><p class="nt">dari ${system?.cpu?.cores || '—'} core host${dash.nodes.reduce((n, x) => n + (x.unlimited?.cpu || 0), 0) ? ` · ${dash.nodes.reduce((n, x) => n + (x.unlimited?.cpu || 0), 0)} server CPU ∞` : ''}</p></div>
      </section>
      <section class="card">
        <div class="ch"><h2>Node & kapasitas</h2><span class="tiny muted">kuota = jumlah limit semua server di node</span></div>
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>Node</th><th>Lokasi</th><th>Alamat</th><th>Server</th><th>Kuota CPU</th><th>Kuota RAM</th><th>Kuota Disk</th></tr></thead>
          <tbody>${dash.nodes
            .map(
              (n) => `<tr>
                <td><div class="namecell">${icon('hexagon')}<span><b style="font-weight:600">${esc(n.name)}</b></span></div></td>
                <td data-label="Lokasi">${esc(n.location || '—')}</td>
                <td class="mono nowrap" data-label="Alamat">${esc(n.address || '—')}</td>
                <td class="nowrap" data-label="Server">${n.apps_running} jalan / ${n.apps_total} total</td>
                <td class="nowrap" data-label="Kuota CPU">${n.quota_cpu_vcpu} vCPU${n.unlimited?.cpu ? ` + ∞×${n.unlimited.cpu}` : ''}</td>
                <td class="nowrap" data-label="Kuota RAM">${fmtBytes((n.quota_mem_mib || 0) * 1048576)}${n.unlimited?.mem ? ` + ∞×${n.unlimited.mem}` : ''}</td>
                <td class="nowrap" data-label="Kuota Disk">${fmtBytes((n.quota_disk_mib || 0) * 1048576)}${n.unlimited?.disk ? ` + ∞×${n.unlimited.disk}` : ''}</td>
              </tr>`
            )
            .join('')}</tbody>
        </table></div>
      </section>`
          : ''
      }
      <section class="grid2">
        <div class="card">
          <div class="ch"><h2>Kesehatan host</h2>${statusTag('running')}</div>
          <div class="kvline"><span>Platform</span><b>${esc(system?.platform || '—')} · ${esc(system?.arch || '—')}</b></div>
          <div class="kvline"><span>CPU</span><b>${system?.cpu?.cores || 1} core</b></div>
          <div class="kvline"><span>Memori</span><b>${fmtBytes((system?.memory?.total || 0) - (system?.memory?.free || 0))} / ${fmtBytes(system?.memory?.total || 0)}</b></div>
          <div class="kvline"><span>Disk data</span><b>${fmtBytes((system?.disk?.total || 0) - (system?.disk?.free || 0))} / ${fmtBytes(system?.disk?.total || 0)}</b></div>
          <div class="kvline"><span>Node.js panel</span><b class="mono">${esc(system?.node || '')}</b></div>
          <div class="kvline"><span>Folder data</span><b class="mono tiny">${esc(system?.data_dir || '')}</b></div>
          <div class="kvline"><span>Zona waktu</span><b>${esc(settings.timezone || 'Asia/Jakarta')}</b></div>
        </div>
        <div>
          <div class="card" style="margin-bottom:20px">
            <div class="ch"><h2>Akses cepat</h2></div>
            <div class="grid2" style="gap:10px">
              <button class="btn" data-go="pengguna">${icon('users')} Pengguna</button>
              <button class="btn" data-go="pengaturan">${icon('settings')} Pengaturan</button>
              <button class="btn" data-go="node">${icon('hexagon')} Node</button>
              <button class="btn" data-go="template">${icon('layers')} Template</button>
              <button class="btn" data-go="server">${icon('servers')} Semua server</button>
              <button class="btn" data-go="jaringan">${icon('globe')} Jaringan</button>
            </div>
          </div>
          <div class="card">
            <div class="ch"><h2>Kebijakan panel</h2></div>
            <div class="kvline"><span>Backup per server</span><b>${Number(settings.max_backups) || 5}</b></div>
            <div class="kvline"><span>Retensi backup</span><b>${Number(settings.backup_retention) || 30} hari</b></div>
            <div class="kvline"><span>Maks upload</span><b>${Number(settings.max_upload_mb) || 100} MiB</b></div>
            <div class="kvline"><span>Node default</span><b>Node.js ${esc(settings.default_node || '20')} LTS</b></div>
            <div class="kvline"><span>Tunnel otomatis</span><b>${settings.tunnel_auto ? 'Aktif' : 'Nonaktif'}</b></div>
          </div>
        </div>
      </section>
      <section class="card">
        <div class="row between wrap" style="margin-bottom:14px">
          <div><h2 style="font-size:18px">Audit aktivitas</h2><span class="tiny muted">Semua perubahan penting dicatat di sini.</span></div>
          <div class="row wrap">
            <label class="search" style="min-height:40px;width:240px">${icon('search')}<input id="auditSearch" placeholder="Cari aktivitas…" value="${esc(query)}" aria-label="Cari aktivitas"></label>
            <select class="in" id="auditKind" style="width:auto;min-height:40px">
              ${kinds().map((k) => `<option value="${k}"${kind === k ? ' selected' : ''}>${k === 'all' ? 'Semua jenis' : k}</option>`).join('')}
            </select>
          </div>
        </div>
        ${
          rows.length
            ? `<div class="table-wrap"><table class="tbl">
                <thead><tr><th>Aktivitas</th><th>Detail</th><th>Pengguna</th><th>Waktu</th></tr></thead>
                <tbody>${rows
                  .map((a) => {
                    const type = String(a.action || '').split('.')[1] || '';
                    return `<tr>
                      <td><div class="namecell"><span style="width:30px;height:30px;border-radius:8px;background:#F8F3D9;border:1px solid #B9B28A;display:grid;place-items:center;flex:none">${icon(ACTION_ICON[type] || 'activity')}</span><span><b style="font-weight:600">${esc(actionLabel(a.action))}</b><br><small class="muted mono">${esc(a.action)}</small></span></div></td>
                      <td class="muted" style="max-width:340px" data-label="Detail"><span style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(a.detail || '—')}</span></td>
                      <td class="nowrap" data-label="Pengguna">${esc(a.user_name || 'sistem')}</td>
                      <td class="muted nowrap" data-label="Waktu" title="${esc(fmtDateTime(a.created_at))}">${timeAgo(a.created_at)}</td>
                    </tr>`;
                  })
                  .join('')}</tbody>
              </table></div>`
            : `<div class="empty" style="padding:36px">${icon('activity', 'width:26px;height:26px')}<h2>Belum ada aktivitas</h2><p>Audit akan muncul setelah ada perubahan pada panel.</p></div>`
        }
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnClear')?.addEventListener('click', async () => {
      const ok = await confirmDialog('Hapus seluruh riwayat audit? Tindakan ini tidak dapat dibatalkan.', {
        title: 'Bersihkan log audit',
        danger: true,
        okLabel: 'Bersihkan',
      });
      if (!ok) return;
      try {
        await api('/api/system/audit/clear', { method: 'POST', body: {} });
        toast('Log audit dibersihkan', 'ok');
        await load();
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    root.querySelectorAll('[data-go]').forEach((b) => {
      b.addEventListener('click', () => navigate(`#/${b.dataset.go}`));
    });
    root.querySelector('#auditSearch')?.addEventListener('input', (e) => {
      query = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const input = root.querySelector('#auditSearch');
      if (input) {
        input.focus();
        input.setSelectionRange(pos, pos);
      }
    });
    root.querySelector('#auditKind')?.addEventListener('change', (e) => {
      kind = e.target.value;
      render();
    });
  }

  function actionLabel(action) {
    return ACTION_LABEL[action] || action;
  }

  await load();
  return null;
}
