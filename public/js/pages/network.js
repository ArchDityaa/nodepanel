import { api, state, onWS } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  fmtRate,
  toast,
  confirmDialog,
} from '../ui.js';
import { pageHead, statusTag } from './common.js';

export async function mount(root) {
  let tunnel = state.tunnel;
  let ports = [];
  let host = state.stats?.host || {};

  async function load() {
    try {
      const [t, p] = await Promise.all([api('/api/tunnel'), api('/api/ports')]);
      tunnel = t;
      ports = p.ports || [];
      host = state.stats?.host || host;
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function openUrl(url) {
    if (url) window.open(url, '_blank', 'noopener');
  }

  function modeTitle(mode) {
    return mode === 'token' ? 'Named Tunnel (token)'
      : mode === 'named' ? 'Named Tunnel (config lokal)'
      : mode === 'tailscale' ? 'Tailscale Funnel'
      : 'Cloudflare Quick Tunnel';
  }

  function modeNote() {
    if (tunnel.mode === 'token') return 'Mode token aktif dari env server. Token hanya ditampilkan ter-mask; ubah hanya di file env lalu restart service panel.';
    if (tunnel.mode === 'named') return 'Mode config lokal aktif dari env server (~/.cloudflared/config.yml). Ubah hanya lewat env/config server lalu restart service panel.';
    if (tunnel.mode === 'tailscale') return 'Tailscale Funnel aktif dari env server (TUNNEL_MODE=tailscale). URL tetap selama tailnet sama; berhenti dari panel menjalankan funnel reset.';
    return 'Quick Tunnel memakai subdomain acak <b>trycloudflare.com</b> yang berubah setiap restart. Tidak memerlukan akun Cloudflare, tetapi bukan untuk produksi jangka panjang.';
  }

  function render() {
    const base = tunnel.url || '';
    root.innerHTML = `
      ${pageHead({
        title: 'Jaringan',
        desc: 'Kelola akses publik lewat Cloudflare Quick Tunnel dan alokasi port setiap server.',
        pill: tunnel.status === 'running' ? '<span class="tag on"><span class="dot"></span>Terhubung</span>' : '<span class="tag off"><span class="dot off"></span>Offline</span>',
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button>${tunnel.status === 'running' ? `<button class="btn danger" id="btnTunnelStop">${icon('stop')} Hentikan tunnel</button><button class="btn dk" id="btnTunnelRestart">${icon('refresh')} Restart tunnel</button>` : `<button class="btn dk" id="btnTunnelStart">${icon('play')} Aktifkan tunnel</button>`}`,
      })}

      <section class="grid2">
        <div class="card">
          <div class="ch"><h2>${esc(modeTitle(tunnel.mode))}</h2>${tunnel.status === 'running' ? '<span class="tag on">Online</span>' : `<span class="tag ${tunnel.status === 'error' ? 'warn' : 'off'}">${esc(tunnel.status)}</span>`}</div>
          ${
            tunnel.url
              ? `<label class="fld"><span class="fl">Alamat publik</span><div class="tunnel-url" id="tunnelUrl">${esc(tunnel.url)}</div></label>
                 <div class="row wrap" style="margin-bottom:14px">
                   <button class="btn sm" id="btnCopyTunnel">${icon('copy')} Salin</button>
                   <button class="btn sm" id="btnOpenTunnel">${icon('external')} Buka panel</button>
                 </div>`
              : `<div class="banner" style="margin-bottom:14px"><div class="grow">${tunnel.error ? esc(tunnel.error) : 'Tunnel belum aktif. Aktifkan agar panel dan server dapat diakses dari internet.'}</div></div>`
          }
          <label class="sw" style="margin:4px 0 14px;cursor:pointer"><span>Aktifkan otomatis saat panel mulai</span><button class="tg ${tunnel.auto ? 'on' : ''}" id="toggleAuto" role="switch" aria-checked="${tunnel.auto ? 'true' : 'false'}"><i></i></button></label>
          <p class="tiny muted" style="margin:0">${modeNote()}</p>
        </div>
        <div class="card">
          <div class="ch"><h2>Lalu lintas host</h2>${icon('arrows')}</div>
          <b class="v" id="hostRx">${fmtRate(host.rxRate || 0).replace(/ (KB|MB)\/s/, '')} <small>${(fmtRate(host.rxRate || 0).split(' ')[1] || 'KB/s')} masuk</small></b>
          <div class="bar"><i id="hostBar" style="width:${Math.min(100, ((host.rxRate || 0) / 1048576) * 100)}%"></i></div>
          <p class="nt" id="hostTx" style="margin-top:12px">${fmtRate(host.txRate || 0)} keluar</p>
          <div class="kvline"><span>Total masuk</span><b>${fmtBytes(host.rxTotal || 0)}</b></div>
          <div class="kvline"><span>Total keluar</span><b>${fmtBytes(host.txTotal || 0)}</b></div>
          <div class="kvline"><span>Server publik</span><b>${ports.filter((p) => p.public).length} / ${ports.length}</b></div>
        </div>
      </section>

      <section class="card">
        <div class="ch"><h2>Status tunnel</h2>${icon('shield')}</div>
        <div class="kvline"><span>Mode aktif</span><b>${esc(tunnel.modeLabel || modeTitle(tunnel.mode))}</b></div>
        <div class="kvline"><span>Sumber mode</span><b>${tunnel.envLocked ? 'Env server (systemd)' : 'Default panel (tanpa env)'}</b></div>
        <div class="kvline"><span>URL publik (env)</span><b class="mono">${esc(tunnel.publicUrl || '—')}</b></div>
        <div class="kvline"><span>Token tunnel</span><b>${tunnel.tokenSet ? esc(tunnel.tokenTail) : 'Tidak terisi'}</b></div>
        <p class="tiny muted" style="margin:12px 0 0">Mode & token dikelola lewat file env server <span class="mono">~/.config/nodepanel/env</span> (<span class="mono">TUNNEL_MODE</span>, <span class="mono">TUNNEL_TOKEN</span>, <span class="mono">PUBLIC_URL</span>), bukan dari panel. Ubah di sana lalu restart service panel. Token tidak pernah ditampilkan utuh.</p>
      </section>

      <section class="card">
        <div class="ch"><h2>Port & akses aplikasi</h2><span class="tiny muted">Reverse proxy /s/&lt;server&gt;/</span></div>
        ${
          ports.length
            ? `<div class="table-wrap"><table class="tbl">
                <thead><tr><th>Server</th><th>Port</th><th>Status</th><th>Publik</th><th>Alamat</th><th></th></tr></thead>
                <tbody>${ports
                  .map((p) => {
                    const url = base ? `${base}/s/${p.slug}/` : '';
                    return `<tr>
                      <td><div class="namecell">${icon('hexagon')}<span>${esc(p.name)}</span></div></td>
                      <td class="mono" data-label="Port">${p.port}</td>
                      <td data-label="Status">${statusTag(p.running ? 'running' : 'stopped')}</td>
                      <td data-label="Publik"><button class="tg ${p.public ? 'on' : ''}" role="switch" aria-checked="${p.public ? 'true' : 'false'}" data-public="${esc(p.slug)}" aria-label="Akses publik ${esc(p.name)}"><i></i></button></td>
                      <td class="mono tiny" data-label="Alamat">${p.public ? (url ? esc(url.replace(/^https?:\/\//, '')) : 'menunggu tunnel') : `<span class="muted">localhost:${p.port}</span>`}</td>
                      <td class="right-align nowrap">
                        ${p.public && url ? `<button class="ib" style="width:34px;height:34px" data-copy="${esc(url)}" title="Salin" aria-label="Salin">${icon('copy')}</button><button class="ib" style="width:34px;height:34px" data-open="${esc(url)}" title="Buka" aria-label="Buka">${icon('external')}</button>` : ''}
                      </td>
                    </tr>`;
                  })
                  .join('')}</tbody></table></div>`
            : '<div class="empty" style="padding:32px"><p>Belum ada server.</p></div>'
        }
      </section>
      <section class="banner">
        ${icon('info')}
        <span class="grow">Aplikasi harus mendengarkan port yang ditetapkan (env <b>PORT</b>) di 127.0.0.1. Panel meneruskan request HTTP dan WebSocket ke port tersebut.</span>
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnTunnelStart')?.addEventListener('click', () => action('start'));
    root.querySelector('#btnTunnelStop')?.addEventListener('click', async () => {
      const ok = await confirmDialog('Hentikan Quick Tunnel? Panel tidak akan bisa diakses dari internet sampai diaktifkan kembali.', {
        title: 'Hentikan tunnel',
        danger: true,
        okLabel: 'Hentikan',
      });
      if (ok) action('stop');
    });
    root.querySelector('#btnTunnelRestart')?.addEventListener('click', () => action('restart'));
    root.querySelector('#btnCopyTunnel')?.addEventListener('click', () => copy(tunnel.url));
    root.querySelector('#btnOpenTunnel')?.addEventListener('click', () => openUrl(tunnel.url));
    root.querySelector('#toggleAuto')?.addEventListener('click', async (e) => {
      const enabled = !e.currentTarget.classList.contains('on');
      try {
        await api('/api/settings', { method: 'PATCH', body: { tunnel_auto: enabled } });
        tunnel.auto = enabled;
        e.currentTarget.classList.toggle('on', enabled);
        e.currentTarget.setAttribute('aria-checked', enabled ? 'true' : 'false');
        toast(enabled ? 'Tunnel akan aktif otomatis' : 'Auto-start tunnel dimatikan', 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    root.querySelectorAll('[data-public]').forEach((b) => {
      b.addEventListener('click', async () => {
        const enabled = !b.classList.contains('on');
        try {
          await api(`/api/apps/${b.dataset.public}`, { method: 'PATCH', body: { public: enabled } });
          b.classList.toggle('on', enabled);
          b.setAttribute('aria-checked', enabled ? 'true' : 'false');
          toast(enabled ? 'Server dapat diakses publik' : 'Akses publik dimatikan', 'ok');
          await load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
    root.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => copy(b.dataset.copy)));
    root.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openUrl(b.dataset.open)));
  }

  function copy(text) {
    if (!text) return;
    navigator.clipboard?.writeText(text).then(
      () => toast('Disalin ke papan klip', 'ok'),
      () => toast('Gagal menyalin', 'err')
    );
  }

  async function action(name) {
    try {
      const res = await api(`/api/tunnel/${name}`, { method: 'POST', body: {} });
      tunnel = res;
      toast(`Tunnel: ${res.status}`, 'ok');
      await load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  const off = onWS((msg) => {
    if (msg.type === 'tunnel') {
      tunnel = msg.tunnel;
      render();
    } else if (msg.type === 'stats' && msg.host) {
      host = msg.host;
      const rx = fmtRate(host.rxRate || 0);
      const [n, u] = rx.split(' ');
      const el = root.querySelector('#hostRx');
      if (el) el.innerHTML = `${n} <small>${u} masuk</small>`;
      const tx = root.querySelector('#hostTx');
      if (tx) tx.textContent = `${fmtRate(host.txRate || 0)} keluar`;
      const bar = root.querySelector('#hostBar');
      if (bar) bar.style.width = `${Math.min(100, ((host.rxRate || 0) / 1048576) * 100)}%`;
      const totals = root.querySelectorAll('.kvline b');
      if (totals[0]) totals[0].textContent = fmtBytes(host.rxTotal || 0);
      if (totals[1]) totals[1].textContent = fmtBytes(host.txTotal || 0);
    }
  });

  await load();
  return () => off();
}
