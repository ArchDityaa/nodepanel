import { api, state, loadSession } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  fmtUptime,
  fmtDate,
  fmtDateTime,
  toast,
  confirmDialog,
  formModal,
} from '../ui.js';
import { pageHead } from './common.js';
import { currentLang, setLang } from '../i18n.js';

const TZ = [
  'Asia/Jakarta',
  'Asia/Makassar',
  'Asia/Jayapura',
  'Asia/Singapore',
  'Asia/Tokyo',
  'UTC',
  'Europe/London',
  'America/New_York',
];

export async function mount(root) {
  const isAdmin = state.user?.role === 'admin';
  let settings = { ...(state.settings || {}) };
  let system = null;
  let versions = state.versions || ['18', '20', '22', '24'];
  let installed = state.installed || [];

  async function load() {
    try {
      const data = await api('/api/settings');
      settings = data.settings || settings;
      state.settings = settings;
      system = data.system;
      versions = data.versions || versions;
      installed = data.installed || installed;
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function render() {
    const defRes = (key, fallback) => {
      const v = settings[key];
      const n = Number(v);
      return v === undefined || v === null || v === '' || !Number.isFinite(n) ? fallback : n;
    };
    root.innerHTML = `
      ${pageHead({
        title: 'Pengaturan',
        desc: 'Preferensi panel, keamanan akun, dan pemeliharaan sistem.',
        pill: `<span class="tag">${esc(state.user?.role === 'admin' ? 'Administrator' : 'Operator')}</span>`,
        actions: `<button class="btn" id="btnReload">${icon('refresh')} Muat ulang</button>${isAdmin ? `<button class="btn dk" id="btnSave">${icon('check')} Simpan preferensi</button>` : ''}`,
      })}
      <section class="grid2">
        <div class="card" id="prefCard">
          <div class="ch"><h2>Preferensi panel</h2>${icon('settings')}</div>
          <label class="fld"><span class="fl">Nama panel</span><input class="in" id="sName" value="${esc(settings.panel_name || 'NodePanel')}" maxlength="40"></label>
          <div class="grid2" style="gap:14px">
            <label class="fld"><span class="fl">Zona waktu</span>
              <select class="in" id="sTz">
                ${TZ.map((t) => `<option value="${t}"${t === (settings.timezone || 'Asia/Jakarta') ? ' selected' : ''}>${t}</option>`).join('')}
                ${!TZ.includes(settings.timezone) ? `<option value="${esc(settings.timezone)}" selected>${esc(settings.timezone)}</option>` : ''}
              </select>
            </label>
            <label class="fld"><span class="fl">Node default</span>
              <select class="in" id="sNode">
                ${versions.map((v) => `<option value="${v}"${String(v) === String(settings.default_node) ? ' selected' : ''}>Node.js ${v} LTS</option>`).join('')}
              </select>
            </label>
          </div>
          <div class="grid3" style="gap:12px">
            <label class="fld"><span class="fl">Maks backup / server</span><input class="in mono" id="sMaxBackup" type="number" min="1" max="200" value="${Number(settings.max_backups) || 5}"></label>
            <label class="fld"><span class="fl">Retensi (hari)</span><input class="in mono" id="sRetention" type="number" min="1" max="3650" value="${Number(settings.backup_retention) || 30}"></label>
            <label class="fld"><span class="fl">Maks upload (MiB)</span><input class="in mono" id="sUpload" type="number" min="1" max="4096" value="${Number(settings.max_upload_mb) || 100}"></label>
          </div>
          <div class="grid3" style="gap:12px">
            <label class="fld"><span class="fl">Maks arsip import (MiB)</span><input class="in mono" id="sZipMb" type="number" min="1" max="8192" value="${Number(settings.max_zip_mb) || 512}"></label>
            <label class="fld"><span class="fl">Maks entri arsip</span><input class="in mono" id="sZipEntries" type="number" min="1" max="200000" value="${Number(settings.max_zip_entries) || 10000}"></label>
            <label class="fld"><span class="fl">Maks hasil ekstrak (MiB)</span><input class="in mono" id="sExtractMb" type="number" min="1" max="65536" value="${Number(settings.max_extract_mb) || 2048}"></label>
          </div>
          <div class="grid3" style="gap:12px">
            <label class="fld"><span class="fl">Maks aplikasi / pembeli</span><input class="in mono" id="sMaxApps" type="number" min="1" max="1000" value="${Number(settings.max_apps_per_user) || 5}"></label>
            <label class="fld"><span class="fl">Masa tenggang (hari)</span><input class="in mono" id="sGrace" type="number" min="1" max="365" value="${Number(settings.grace_period_days) || 7}"></label>
            <label class="fld"><span class="fl">Masa aktif awal operator (hari)</span><input class="in mono" id="sDefaultExpiry" type="number" min="1" max="3650" value="${Number(settings.default_expiry_days) || 30}"></label>
          </div>
          <div class="grid3" style="gap:12px">
            <label class="fld"><span class="fl">Maks log / aplikasi (MiB)</span><input class="in mono" id="sMaxLog" type="number" min="1" max="1024" value="${Number(settings.max_log_mb) || 10}"></label>
          </div>
          <p class="tiny muted" style="margin:14px 0 4px"><b>Default resource server baru</b> — 0 = unlimited (swap: 0 = mati). Hanya admin yang dapat mengubah limit per server.</p>
          <div class="grid3" style="gap:12px">
            <label class="fld"><span class="fl">CPU default (% core)</span><input class="in mono" id="sDefCpu" type="number" min="0" step="5" max="10000" value="${defRes('default_cpu_limit', 100)}"></label>
            <label class="fld"><span class="fl">Memori default (MiB)</span><input class="in mono" id="sDefMem" type="number" min="0" value="${defRes('default_mem_limit', 1024)}"></label>
            <label class="fld"><span class="fl">Disk default (MiB)</span><input class="in mono" id="sDefDisk" type="number" min="0" value="${defRes('default_disk_limit', 5120)}"></label>
          </div>
          <div class="grid3" style="gap:12px">
            <label class="fld"><span class="fl">Swap default (MiB)</span><input class="in mono" id="sDefSwap" type="number" value="${defRes('default_swap_limit', 0)}"></label>
            <label class="fld"><span class="fl">PID default</span><input class="in mono" id="sDefPids" type="number" min="0" value="${defRes('default_pids_limit', 512)}"></label>
            <label class="fld"><span class="fl">IO weight default</span><input class="in mono" id="sDefIo" type="number" min="0" max="1000" step="10" value="${defRes('default_io_weight', 0)}"></label>
          </div>
          <label class="sw" style="margin:2px 0 6px"><span>Aktifkan tunnel otomatis saat panel mulai</span><button class="tg ${settings.tunnel_auto ? 'on' : ''}" id="sTunnelAuto" role="switch" aria-checked="${settings.tunnel_auto ? 'true' : 'false'}"><i></i></button></label>
          <label class="sw" style="margin:2px 0 6px"><span>Penegakan CPU/RAM per aplikasi (cgroup)</span><button class="tg ${settings.cgroup_enforcement !== false ? 'on' : ''}" id="sCgroup" role="switch" aria-checked="${settings.cgroup_enforcement !== false ? 'true' : 'false'}"><i></i></button></label>
          <label class="sw" style="margin:2px 0 6px"><span>Isolasi user OS per aplikasi</span><button class="tg ${settings.app_unix_isolation !== false ? 'on' : ''}" id="sUnixIso" role="switch" aria-checked="${settings.app_unix_isolation !== false ? 'true' : 'false'}"><i></i></button></label>
          <p class="tiny muted" style="margin:2px 0 0">Batas CPU/RAM mengikuti kolom per server di halaman Startup; berlaku mulai start proses berikutnya. Isolasi user butuh sudo NOPASSWD dari user panel (lihat docs/OPERASIONAL-P0.md).</p>
          <p class="tiny muted" style="margin:8px 0 0">Pengaturan berlaku untuk seluruh panel dan disimpan di database lokal.</p>
        </div>
        <div>
          <div class="card" style="margin-bottom:20px">
            <div class="ch"><h2>Keamanan akun</h2>${icon('shield')}</div>
            <div class="kvline"><span>Nama pengguna</span><b class="mono">${esc(state.user?.username || '')}</b></div>
            <div class="kvline"><span>Peran</span><b>${state.user?.role === 'admin' ? 'Administrator' : 'Operator'}</b></div>
            <div class="kvline"><span>Proteksi</span><b>CSRF + rate limit login</b></div>
            <div class="kvline"><span>Hash kata sandi</span><b>scrypt + salt</b></div>
            <button class="btn" id="btnPassword" style="margin-top:14px">${icon('key')} Ganti kata sandi</button>
          </div>
          <div class="card" style="margin-bottom:20px" id="langCard">
            <div class="ch"><h2>Bahasa antarmuka</h2>${icon('globe')}</div>
            <label class="fld"><span class="fl">Bahasa</span>
              <select class="in" id="sLang">
                <option value="id"${currentLang() === 'id' ? ' selected' : ''}>Indonesia</option>
                <option value="en"${currentLang() === 'en' ? ' selected' : ''}>English</option>
              </select>
            </label>
            <p class="tiny muted" style="margin:2px 0 0">Bahasa diterapkan per perangkat (tersimpan di browser ini). Saat ini halaman Jaringan yang sudah mendukung dua bahasa; halaman lain menyusul bertahap.</p>
          </div>
          <div class="card" style="margin-bottom:20px" id="twoFaCard">
            <div class="ch"><h2>Autentikasi dua faktor</h2>${icon('shield')}</div>
            <div id="twoFaBody"><p class="muted">Memuat…</p></div>
          </div>
          <div class="card" style="margin-bottom:20px" id="apiKeysCard">
            <div class="ch"><h2>API key</h2>${icon('key')}</div>
            <div id="apiKeysBody"><p class="muted">Memuat…</p></div>
          </div>
          <div class="card">
            <div class="ch"><h2>Host panel</h2>${icon('servers')}</div>
            <div class="kvline"><span>Hostname</span><b class="mono">${esc(system?.hostname || '—')}</b></div>
            <div class="kvline"><span>Platform</span><b>${esc(system?.platform || '—')} · ${esc(system?.arch || '—')}</b></div>
            <div class="kvline"><span>Node.js panel</span><b class="mono">${esc(system?.node || '')}</b></div>
            <div class="kvline"><span>Uptime panel</span><b>${fmtUptime((system?.panel_uptime || 0) * 1000)}</b></div>
            <div class="kvline"><span>RAM host</span><b>${fmtBytes(system?.memory?.total || 0)}</b></div>
          </div>
        </div>
      </section>
      <section class="card" id="runtimeCard">
        <div class="ch"><h2>Runtime Node.js</h2><span class="tiny muted">${installed.length} dari ${versions.length} terpasang</span></div>
        <div class="grid2" style="gap:12px">
          ${versions
            .map((v) => {
              const inst = installed.find((x) => String(x).startsWith(`${v}.`));
              return `<div class="row between" style="padding:10px 12px;border:1px solid #B9B28A;border-radius:10px;background:#F8F3D9">
                <div><b class="small">Node.js ${v} LTS</b><div class="tiny muted mono">${inst ? esc(inst) : 'belum terpasang'}</div></div>
                ${inst ? '<span class="tag on">Siap</span>' : `<button class="btn bs" data-install="${v}">${icon('download')} Unduh</button>`}
              </div>`;
            })
            .join('')}
        </div>
        <p class="tiny muted" style="margin:12px 0 0">Runtime resmi dari nodejs.org, diverifikasi dengan SHA-256, disimpan di folder data panel.</p>
      </section>
      <section class="card" id="maintCard">
        <div class="ch"><h2>Pemeliharaan</h2><span class="tiny muted">Hati-hati</span></div>
        <div class="grid2" style="gap:16px">
          <div class="row between" style="gap:12px;flex-wrap:wrap">
            <div><b class="small">Bersihkan log aktivitas</b><p class="tiny muted" style="margin:4px 0 0">Menghapus seluruh riwayat audit dari database.</p></div>
            <button class="btn" id="btnClearAudit">${icon('trash')} Bersihkan</button>
          </div>
          <div class="row between" style="gap:12px;flex-wrap:wrap">
            <div><b class="small">Restart panel</b><p class="tiny muted" style="margin:4px 0 0">Proses server aplikasi tetap berjalan dan disambung ulang.</p></div>
            <button class="btn danger" id="btnRestartPanel">${icon('power')} Restart panel</button>
          </div>
        </div>
      </section>`;
    if (!isAdmin) {
      // Operator hanya melihat info akunnya; preferensi panel, runtime, dan pemeliharaan khusus admin.
      root.querySelector('#prefCard')?.remove();
      root.querySelector('#runtimeCard')?.remove();
      root.querySelector('#maintCard')?.remove();
    }
    bind();
  }

  let lastCreatedApiSecret = '';

  async function loadSecurityExtras() {
    const tBody = root.querySelector('#twoFaBody');
    const kBody = root.querySelector('#apiKeysBody');
    if (tBody) {
      try {
        const st = await api('/api/account/2fa');
        if (st.enabled) {
          tBody.innerHTML = `
            <p class="muted" style="margin-top:0">2FA <b>aktif</b> — login membutuhkan kode 6 digit dari aplikasi authenticator Anda.</p>
            <div class="row" style="gap:10px;flex-wrap:wrap">
              <input class="in mono" id="twoFaDisableCode" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="Kode saat ini" style="max-width:180px">
              <button class="btn" id="btn2faDisable">${icon('x')} Nonaktifkan 2FA</button>
            </div>`;
          tBody.querySelector('#btn2faDisable')?.addEventListener('click', async () => {
            try {
              await api('/api/account/2fa/disable', { method: 'POST', body: { code: tBody.querySelector('#twoFaDisableCode')?.value || '' } });
              toast('2FA dinonaktifkan.', 'ok');
              loadSecurityExtras();
            } catch (err) { toast(err.message, 'err'); }
          });
        } else {
          tBody.innerHTML = `
            <p class="muted" style="margin-top:0">Tambahkan lapisan kedua: selain kata sandi, login meminta kode 6 digit dari Google Authenticator / Authy / sejenisnya.</p>
            <div id="twoFaSetupBox"></div>
            <button class="btn dk" id="btn2faSetup">${icon('shield')} ${st.pending ? 'Lanjutkan pengaktifan' : 'Aktifkan 2FA'}</button>`;
          tBody.querySelector('#btn2faSetup')?.addEventListener('click', async () => {
            const box = tBody.querySelector('#twoFaSetupBox');
            try {
              const setup = await api('/api/account/2fa/setup', { method: 'POST', body: {} });
              box.innerHTML = `
                <div class="row" style="gap:16px;flex-wrap:wrap;align-items:flex-start;margin-bottom:12px">
                  ${setup.qr ? `<img src="${esc(setup.qr)}" alt="QR 2FA" style="width:170px;height:170px;border-radius:10px;background:#fff;padding:8px">` : ''}
                  <div style="min-width:220px;flex:1">
                    <p class="tiny muted" style="margin:0 0 6px">Pindai QR, atau masukkan kunci manual ini ke aplikasi authenticator:</p>
                    <div class="mono-box" style="word-break:break-all">${esc(setup.secret)}</div>
                    <div class="row" style="gap:10px;margin-top:12px;flex-wrap:wrap">
                      <input class="in mono" id="twoFaConfirmCode" inputmode="numeric" autocomplete="one-time-code" maxlength="8" placeholder="Kode 6 digit" style="max-width:170px">
                      <button class="btn dk" id="btn2faConfirm">${icon('check')} Konfirmasi & Aktifkan</button>
                    </div>
                  </div>
                </div>`;
              box.querySelector('#btn2faConfirm')?.addEventListener('click', async () => {
                try {
                  await api('/api/account/2fa/confirm', { method: 'POST', body: { code: box.querySelector('#twoFaConfirmCode')?.value || '' } });
                  toast('2FA aktif. Login berikutnya akan meminta kode.', 'ok');
                  loadSecurityExtras();
                } catch (err) { toast(err.message, 'err'); }
              });
            } catch (err) { toast(err.message, 'err'); }
          });
        }
      } catch (err) {
        tBody.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
      }
    }
    if (kBody) {
      try {
        const data = await api('/api/account/api-keys');
        const keys = data.keys || [];
        kBody.innerHTML = `
          <p class="muted" style="margin-top:0">Akses API panel dengan <span class="mono">Authorization: Bearer npk_…</span> — untuk skrip/monitoring Anda sendiri.</p>
          <div id="apiKeyCreated">${lastCreatedApiSecret ? `<div class="banner" style="border-left:4px solid #504B38"><span class="grow">API key baru — <b>salin sekarang, tidak akan ditampilkan lagi</b>:<br><span class="mono" style="word-break:break-all">${esc(lastCreatedApiSecret)}</span></span></div>` : ''}</div>
          ${keys.length ? keys.map((k) => `
            <div class="li">
              <div><b>${esc(k.name)}</b> <span class="mono small muted">${esc(k.prefix)}…</span><small>dibuat ${fmtDateTime(k.created_at)} · terakhir dipakai ${k.last_used_at ? fmtDateTime(k.last_used_at) : 'belum pernah'}</small></div>
              <button class="btn bs" data-revoke-key="${esc(k.id)}" data-key-name="${esc(k.name)}">Cabut</button>
            </div>`).join('') : '<p class="muted">Belum ada API key.</p>'}
          <div class="row" style="gap:10px;margin-top:12px;flex-wrap:wrap">
            <input class="in" id="apiKeyName" placeholder="Nama key (mis. monitor-hp)" style="max-width:260px">
            <button class="btn dk" id="btnApiKeyCreate">${icon('plus')} Buat API key</button>
          </div>`;
        kBody.querySelector('#btnApiKeyCreate')?.addEventListener('click', async () => {
          try {
            const created = await api('/api/account/api-keys', { method: 'POST', body: { name: kBody.querySelector('#apiKeyName')?.value || 'API key' } });
            lastCreatedApiSecret = created.secret || '';
            toast('API key dibuat — salin secret-nya sekarang.', 'ok');
            loadSecurityExtras();
          } catch (err) { toast(err.message, 'err'); }
        });
        kBody.querySelectorAll('[data-revoke-key]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const ok = await confirmDialog(`Cabut API key "${btn.dataset.keyName}"? Skrip yang memakainya langsung kehilangan akses.`, { title: 'Cabut API key', danger: true, okLabel: 'Cabut' });
            if (!ok) return;
            try {
              await api(`/api/account/api-keys/${btn.dataset.revokeKey}`, { method: 'DELETE' });
              toast('API key dicabut.', 'ok');
              loadSecurityExtras();
            } catch (err) { toast(err.message, 'err'); }
          });
        });
      } catch (err) {
        kBody.innerHTML = `<p class="muted">${esc(err.message)}</p>`;
      }
    }
  }

  function bind() {
    loadSecurityExtras();
    root.querySelector('#sLang')?.addEventListener('change', (e) => {
      setLang(e.target.value);
      window.location.reload();
    });
    root.querySelector('#btnReload')?.addEventListener('click', load);
    root.querySelector('#btnSave')?.addEventListener('click', save);
    root.querySelector('#sTunnelAuto')?.addEventListener('click', (e) => {
      const enabled = !e.currentTarget.classList.contains('on');
      e.currentTarget.classList.toggle('on', enabled);
      e.currentTarget.setAttribute('aria-checked', enabled ? 'true' : 'false');
    });
    root.querySelectorAll('[data-install]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          b.disabled = true;
          b.textContent = 'Mengunduh…';
          await api(`/api/runtimes/${b.dataset.install}/install`, { method: 'POST', body: {} });
          toast(`Node.js ${b.dataset.install} sedang diunduh di latar belakang`, 'ok');
        } catch (err) {
          toast(err.message, 'err');
          b.disabled = false;
          b.textContent = 'Unduh';
        }
      });
    });
    root.querySelector('#btnPassword')?.addEventListener('click', changePassword);
    root.querySelector('#btnClearAudit')?.addEventListener('click', async () => {
      const ok = await confirmDialog('Hapus seluruh riwayat aktivitas panel?', {
        title: 'Bersihkan log',
        danger: true,
        okLabel: 'Bersihkan',
      });
      if (!ok) return;
      try {
        await api('/api/system/audit/clear', { method: 'POST', body: {} });
        toast('Log aktivitas dibersihkan', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    root.querySelector('#btnRestartPanel')?.addEventListener('click', async () => {
      const ok = await confirmDialog('Restart panel sekarang? Halaman akan terputus sebentar.', {
        title: 'Restart panel',
        danger: true,
        okLabel: 'Restart',
      });
      if (!ok) return;
      try {
        await api('/api/system/restart', { method: 'POST', body: {} });
        toast('Panel sedang restart…', 'ok');
        setTimeout(() => window.location.reload(), 2500);
      } catch (err) {
        toast(err.message, 'err');
      }
    });
  }

  async function save() {
    const numOr = (sel, fallback) => {
      const v = Number(root.querySelector(sel)?.value);
      return Number.isFinite(v) ? v : fallback;
    };
    const body = {
      panel_name: root.querySelector('#sName').value.trim() || 'NodePanel',
      timezone: root.querySelector('#sTz').value,
      default_node: root.querySelector('#sNode').value,
      max_backups: Number(root.querySelector('#sMaxBackup').value) || 5,
      backup_retention: Number(root.querySelector('#sRetention').value) || 30,
      max_upload_mb: Number(root.querySelector('#sUpload').value) || 100,
      max_zip_mb: Number(root.querySelector('#sZipMb').value) || 512,
      max_zip_entries: Number(root.querySelector('#sZipEntries').value) || 10000,
      max_extract_mb: Number(root.querySelector('#sExtractMb').value) || 2048,
      max_apps_per_user: Number(root.querySelector('#sMaxApps')?.value) || 5,
      grace_period_days: Number(root.querySelector('#sGrace')?.value) || 7,
      default_expiry_days: Number(root.querySelector('#sDefaultExpiry')?.value) || 30,
      max_log_mb: Number(root.querySelector('#sMaxLog')?.value) || 10,
      default_cpu_limit: numOr('#sDefCpu', 100),
      default_mem_limit: numOr('#sDefMem', 1024),
      default_disk_limit: numOr('#sDefDisk', 5120),
      default_swap_limit: numOr('#sDefSwap', 0),
      default_pids_limit: numOr('#sDefPids', 512),
      default_io_weight: numOr('#sDefIo', 0),
      tunnel_auto: root.querySelector('#sTunnelAuto').classList.contains('on'),
      cgroup_enforcement: root.querySelector('#sCgroup')?.classList.contains('on') ?? true,
      app_unix_isolation: root.querySelector('#sUnixIso')?.classList.contains('on') ?? true,
    };
    try {
      const res = await api('/api/settings', { method: 'PATCH', body });
      settings = res.settings;
      state.settings = settings;
      document.title = `NodePanel – ${settings.panel_name}`;
      toast('Preferensi disimpan', 'ok');
      await load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  async function changePassword() {
    const values = await formModal({
      title: 'Ganti kata sandi',
      fields: [
        { name: 'oldPassword', label: 'Kata sandi saat ini', type: 'password' },
        { name: 'newPassword', label: 'Kata sandi baru', type: 'password', hint: 'Minimal 8 karakter.' },
        { name: 'confirm', label: 'Ulangi kata sandi baru', type: 'password' },
      ],
      submitLabel: 'Simpan kata sandi',
      onSubmit: async (v) => {
        if (v.newPassword !== v.confirm) throw new Error('Konfirmasi kata sandi tidak sama.');
        await api('/api/account/password', {
          method: 'POST',
          body: { oldPassword: v.oldPassword, newPassword: v.newPassword },
        });
      },
    });
    if (values) {
      toast('Kata sandi diperbarui', 'ok');
      await loadSession().catch(() => {});
    }
  }

  await load();
  return null;
}
