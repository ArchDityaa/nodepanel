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
import { t } from '../i18n.js';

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
    return mode === 'token' ? t('mode.titleToken')
      : mode === 'named' ? t('mode.titleNamed')
      : mode === 'tailscale' ? t('mode.titleTailscale')
      : t('mode.titleQuick');
  }

  function modeNote() {
    if (tunnel.mode === 'token') return t('mode.noteToken');
    if (tunnel.mode === 'named') return t('mode.noteNamed');
    if (tunnel.mode === 'tailscale') return t('mode.noteTailscale');
    return t('mode.noteQuick');
  }

  function render() {
    const base = tunnel.url || '';
    root.innerHTML = `
      ${pageHead({
        title: t('nav.title'),
        desc: t('nav.desc'),
        pill: tunnel.status === 'running' ? `<span class="tag on"><span class="dot"></span>${t('nav.pillConnected')}</span>` : `<span class="tag off"><span class="dot off"></span>${t('nav.pillOffline')}</span>`,
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} ${t('nav.refresh')}</button>${tunnel.status === 'running' ? `<button class="btn danger" id="btnTunnelStop">${icon('stop')} ${t('tunnel.stop')}</button><button class="btn dk" id="btnTunnelRestart">${icon('refresh')} ${t('tunnel.restart')}</button>` : `<button class="btn dk" id="btnTunnelStart">${icon('play')} ${t('tunnel.start')}</button>`}`,
      })}

      <section class="grid2">
        <div class="card">
          <div class="ch"><h2>${esc(modeTitle(tunnel.mode))}</h2>${tunnel.status === 'running' ? `<span class="tag on">${t('tunnel.online')}</span>` : `<span class="tag ${tunnel.status === 'error' ? 'warn' : 'off'}">${esc(tunnel.status)}</span>`}</div>
          ${
            tunnel.url
              ? `<label class="fld"><span class="fl">${t('tunnel.publicAddr')}</span><div class="tunnel-url" id="tunnelUrl">${esc(tunnel.url)}</div></label>
                 <div class="row wrap" style="margin-bottom:14px">
                   <button class="btn sm" id="btnCopyTunnel">${icon('copy')} ${t('tunnel.copy')}</button>
                   <button class="btn sm" id="btnOpenTunnel">${icon('external')} ${t('tunnel.open')}</button>
                 </div>`
              : `<div class="banner" style="margin-bottom:14px"><div class="grow">${tunnel.error ? esc(tunnel.error) : t('tunnel.notActive')}</div></div>`
          }
          <label class="sw" style="margin:4px 0 14px;cursor:pointer"><span>${t('tunnel.auto')}</span><button class="tg ${tunnel.auto ? 'on' : ''}" id="toggleAuto" role="switch" aria-checked="${tunnel.auto ? 'true' : 'false'}"><i></i></button></label>
          <p class="tiny muted" style="margin:0">${modeNote()}</p>
        </div>
        <div class="card">
          <div class="ch"><h2>${t('host.title')}</h2>${icon('arrows')}</div>
          <b class="v" id="hostRx">${fmtRate(host.rxRate || 0).replace(/ (KB|MB)\/s/, '')} <small>${(fmtRate(host.rxRate || 0).split(' ')[1] || 'KB/s')} ${t('host.in')}</small></b>
          <div class="bar"><i id="hostBar" style="width:${Math.min(100, ((host.rxRate || 0) / 1048576) * 100)}%"></i></div>
          <p class="nt" id="hostTx" style="margin-top:12px">${fmtRate(host.txRate || 0)} ${t('host.out')}</p>
          <div class="kvline"><span>${t('host.totalIn')}</span><b>${fmtBytes(host.rxTotal || 0)}</b></div>
          <div class="kvline"><span>${t('host.totalOut')}</span><b>${fmtBytes(host.txTotal || 0)}</b></div>
          <div class="kvline"><span>${t('host.publicServers')}</span><b>${ports.filter((p) => p.public).length} / ${ports.length}</b></div>
        </div>
      </section>

      <section class="card">
        <div class="ch"><h2>${t('status.title')}</h2>${icon('shield')}</div>
        <div class="kvline"><span>${t('status.modeActive')}</span><b>${esc(tunnel.modeLabel || modeTitle(tunnel.mode))}</b></div>
        <div class="kvline"><span>${t('status.source')}</span><b>${tunnel.envLocked ? t('status.sourceEnv') : t('status.sourceDefault')}</b></div>
        <div class="kvline"><span>${t('status.publicUrl')}</span><b class="mono">${esc(tunnel.publicUrl || '—')}</b></div>
        <div class="kvline"><span>${t('status.token')}</span><b>${tunnel.tokenSet ? esc(tunnel.tokenTail) : t('status.tokenUnset')}</b></div>
        <p class="tiny muted" style="margin:12px 0 0">${t('status.note')}</p>
      </section>

      <section class="card">
        <div class="ch"><h2>${t('ports.title')}</h2><span class="tiny muted">${t('ports.proxyNote')}</span></div>
        ${
          ports.length
            ? `<div class="table-wrap"><table class="tbl">
                <thead><tr><th>${t('ports.colServer')}</th><th>${t('ports.colPort')}</th><th>${t('ports.colStatus')}</th><th>${t('ports.colPublic')}</th><th>${t('ports.colAddress')}</th><th></th></tr></thead>
                <tbody>${ports
                  .map((p) => {
                    const url = base ? `${base}/s/${p.slug}/` : '';
                    return `<tr>
                      <td><div class="namecell">${icon('hexagon')}<span>${esc(p.name)}</span></div></td>
                      <td class="mono" data-label="Port">${p.port}</td>
                      <td data-label="Status">${statusTag(p.running ? 'running' : 'stopped')}</td>
                      <td data-label="${t('ports.colPublic')}"><button class="tg ${p.public ? 'on' : ''}" role="switch" aria-checked="${p.public ? 'true' : 'false'}" data-public="${esc(p.slug)}" aria-label="${esc(t('ports.publicAria', { name: p.name }))}"><i></i></button></td>
                      <td class="mono tiny" data-label="${t('ports.colAddress')}">${p.public ? (url ? esc(url.replace(/^https?:\/\//, '')) : t('ports.waitingTunnel')) : `<span class="muted">localhost:${p.port}</span>`}</td>
                      <td class="right-align nowrap">
                        ${p.public && url ? `<button class="ib" style="width:34px;height:34px" data-copy="${esc(url)}" title="${t('ports.copyTitle')}" aria-label="${t('ports.copyTitle')}">${icon('copy')}</button><button class="ib" style="width:34px;height:34px" data-open="${esc(url)}" title="${t('ports.openTitle')}" aria-label="${t('ports.openTitle')}">${icon('external')}</button>` : ''}
                      </td>
                    </tr>`;
                  })
                  .join('')}</tbody></table></div>`
            : `<div class="empty" style="padding:32px"><p>${t('ports.empty')}</p></div>`
        }
      </section>
      <section class="banner">
        ${icon('info')}
        <span class="grow">${t('net.banner')}</span>
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnTunnelStart')?.addEventListener('click', () => action('start'));
    root.querySelector('#btnTunnelStop')?.addEventListener('click', async () => {
      const ok = await confirmDialog(t('tunnel.stopConfirm'), {
        title: t('tunnel.stopConfirmTitle'),
        danger: true,
        okLabel: t('common.stop'),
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
        toast(enabled ? t('tunnel.autoOn') : t('tunnel.autoOff'), 'ok');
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
          toast(enabled ? t('ports.publicOn') : t('ports.publicOff'), 'ok');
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
    () => toast(t('tunnel.copied'), 'ok'),
    () => toast(t('tunnel.copyFailed'), 'err')
    );
  }

  async function action(name) {
    try {
      const res = await api(`/api/tunnel/${name}`, { method: 'POST', body: {} });
      tunnel = res;
      toast(t('tunnel.statusToast', { status: res.status }), 'ok');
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
      if (el) el.innerHTML = `${n} <small>${u} ${t('host.in')}</small>`;
      const tx = root.querySelector('#hostTx');
      if (tx) tx.textContent = `${fmtRate(host.txRate || 0)} ${t('host.out')}`;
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
