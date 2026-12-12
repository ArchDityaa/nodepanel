import { api, state, refreshApps, setActive, navigate, onWS } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  fmtNum,
  fmtUptime,
  toast,
  confirmDialog,
} from '../ui.js';
import { pageHead, statusTag } from './common.js';
import { openCreateServer } from '../create.js';
import { openImportServer } from '../import.js?v=2';

export async function mount(root) {
  let query = '';
  let filter = 'all';

  async function load() {
    try {
      await refreshApps();
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function rows() {
    let list = state.apps.slice();
    if (filter !== 'all') {
      list = list.filter((a) => (filter === 'running' ? a.running : !a.running));
    }
    if (query.trim()) {
      const q = query.trim().toLowerCase();
      list = list.filter(
        (a) =>
          a.name.toLowerCase().includes(q) ||
          a.slug.includes(q) ||
          String(a.port).includes(q) ||
          (a.template_short || '').toLowerCase().includes(q)
      );
    }
    return list;
  }

  function render() {
    const apps = state.apps;
    const running = apps.filter((a) => a.running).length;
    const totalMem = apps.reduce((n, a) => n + (state.stats?.apps?.[a.slug]?.mem || 0), 0);
    const publicCount = apps.filter((a) => a.public).length;
    const list = rows();
    root.innerHTML = `
      ${pageHead({
        title: 'Semua Server',
        desc: 'Pantau dan kelola seluruh server Node.js di node ini dari satu tampilan.',
        pill: `<span class="tag">${apps.length} server</span>`,
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button><button class="btn" id="btnImport">${icon('archive')} Import ZIP</button><button class="btn dk" id="btnNew">${icon('plus')} Buat server</button>`,
      })}
      <section class="stats stats-4">
        <div class="card"><div class="sh"><span>Total server</span>${icon('servers')}</div><b class="v">${apps.length}</b><p class="nt">${publicCount} publik · ${apps.length - publicCount} privat</p></div>
        <div class="card"><div class="sh"><span>Berjalan</span>${icon('activity')}</div><b class="v">${running}<small> / ${apps.length}</small></b><div class="bar"><i style="width:${apps.length ? (running / apps.length) * 100 : 0}%"></i></div></div>
        <div class="card"><div class="sh"><span>Memori terpakai</span>${icon('memory')}</div><b class="v">${fmtBytes(totalMem)}</b><p class="nt">dari ${apps.length} proses</p></div>
        <div class="card"><div class="sh"><span>Node host</span>${icon('hexagon')}</div><b class="v" style="font-size:24px">${esc(state.nodes[0]?.name || 'sg-01')}</b><p class="nt">${esc(state.nodes[0]?.location || 'Singapura')} · online</p></div>
      </section>
      <section class="card">
        <div class="row between wrap" style="margin-bottom:14px">
          <div class="row wrap">
            <div class="tabs-line" style="margin:0;border:0">
              ${[
                ['all', 'Semua'],
                ['running', 'Berjalan'],
                ['stopped', 'Berhenti'],
              ]
                .map(
                  ([k, l]) =>
                    `<button data-filter="${k}" class="${filter === k ? 'on' : ''}">${l}</button>`
                )
                .join('')}
            </div>
          </div>
          <div class="row">
            <label class="search" style="min-height:40px;width:250px">${icon('search')}<input id="srvSearch" placeholder="Cari server…" value="${esc(query)}" aria-label="Cari server"></label>
          </div>
        </div>
        ${
          list.length
            ? `<div class="table-wrap"><table class="tbl">
                <thead><tr><th>Server</th><th>Status</th><th>Template</th><th>Port</th><th>Memori</th><th>Uptime</th><th></th></tr></thead>
                <tbody>${list
                  .map((a) => {
                    const s = state.stats?.apps?.[a.slug] || {};
                    return `<tr>
                      <td><div class="namecell"><span style="width:30px;height:30px;border-radius:8px;background:#F8F3D9;border:1px solid #B9B28A;display:grid;place-items:center;flex:none">${icon(a.template === 'discord-bot' ? 'bot' : a.template === 'telegram-bot' ? 'send' : a.template === 'express-api' ? 'api' : 'code')}</span>
                        <span><b style="font-weight:600">${esc(a.name)}</b><br><small class="muted mono">/s/${esc(a.slug)}/</small></span></div></td>
                      <td data-label="Status">${statusTag(a.status)}</td>
                      <td class="muted nowrap" data-label="Template">${esc(a.template_short)}</td>
                      <td class="mono" data-label="Port">${a.port}</td>
                      <td class="nowrap" data-label="Memori">${fmtBytes(s.mem || 0)}</td>
                      <td class="muted nowrap" data-label="Uptime">${a.running ? fmtUptime(s.uptime || 0) : '—'}</td>
                      <td class="right-align nowrap">
                        <button class="ib" style="width:34px;height:34px" data-open="${esc(a.slug)}" title="Buka konsol" aria-label="Buka konsol">${icon('terminal')}</button>
                        ${
                          a.running
                            ? `<button class="ib" style="width:34px;height:34px" data-action="stop" data-slug="${esc(a.slug)}" title="Stop" aria-label="Stop">${icon('stop')}</button>
                               <button class="ib" style="width:34px;height:34px" data-action="restart" data-slug="${esc(a.slug)}" title="Restart" aria-label="Restart">${icon('refresh')}</button>`
                            : `<button class="ib" style="width:34px;height:34px" data-action="start" data-slug="${esc(a.slug)}" title="Start" aria-label="Start">${icon('play')}</button>`
                        }
                        <button class="ib" style="width:34px;height:34px" data-delete="${esc(a.slug)}" data-name="${esc(a.name)}" title="Hapus" aria-label="Hapus">${icon('trash')}</button>
                      </td>
                    </tr>`;
                  })
                  .join('')}</tbody>
              </table></div>`
            : `<div class="empty">${icon('servers', 'width:26px;height:26px')}<h2>${query || filter !== 'all' ? 'Tidak ada server yang cocok' : state.user?.role !== 'admin' ? 'Belum ada server untuk akun ini' : 'Belum ada server'}</h2><p>${query || filter !== 'all' ? 'Ubah kata kunci atau filter untuk melihat server lain.' : 'Buat server Node.js pertama Anda, atau impor project dari arsip ZIP.'}</p><div class="row" style="justify-content:center;gap:10px;flex-wrap:wrap"><button class="btn" id="btnEmptyImport">${icon('archive')} Import ZIP</button><button class="btn dk" id="btnEmptyNew">${icon('plus')} Buat server</button></div></div>`
        }
      </section>
      <section class="banner">
        ${icon('info')}
        <span class="grow">Setiap server berjalan sebagai proses Node.js terpisah dengan port sendiri. Gunakan <b>Start</b>, <b>Stop</b>, atau <b>Restart</b> untuk mengontrol proses.</span>
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnNew')?.addEventListener('click', () => openCreateServer());
    root.querySelector('#btnImport')?.addEventListener('click', () => openImportServer());
    root.querySelector('#btnEmptyNew')?.addEventListener('click', () => openCreateServer());
    root.querySelector('#btnEmptyImport')?.addEventListener('click', () => openImportServer());
    root.querySelector('#srvSearch')?.addEventListener('input', (e) => {
      query = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const input = root.querySelector('#srvSearch');
      if (input) {
        input.focus();
        input.setSelectionRange(pos, pos);
      }
    });
    root.querySelectorAll('[data-filter]').forEach((b) => {
      b.addEventListener('click', () => {
        filter = b.dataset.filter;
        render();
      });
    });
    root.querySelectorAll('[data-open]').forEach((b) => {
      b.addEventListener('click', () => {
        setActive(b.dataset.open);
        navigate('#/konsol');
      });
    });
    root.querySelectorAll('[data-action]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          b.disabled = true;
          await api(`/api/apps/${b.dataset.slug}/${b.dataset.action}`, { method: 'POST', body: {} });
          toast(`Perintah ${b.dataset.action} dikirim`, 'ok');
          setTimeout(load, 500);
        } catch (err) {
          toast(err.message, 'err');
          b.disabled = false;
        }
      });
    });
    root.querySelectorAll('[data-delete]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog(
          `Hapus server "${b.dataset.name}"? Folder, backup, jadwal, dan log akan hilang permanen.`,
          { title: 'Hapus server', danger: true, okLabel: 'Hapus permanen' }
        );
        if (!ok) return;
        try {
          await api(`/api/apps/${b.dataset.delete}`, { method: 'DELETE' });
          toast('Server dihapus', 'ok');
          if (state.activeSlug === b.dataset.delete) setActive('');
          window.dispatchEvent(new CustomEvent('np:apps'));
          load();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });
  }

  const off = onWS((msg) => {
    if (msg.type === 'stats') {
      const cards = root.querySelectorAll('.stats .card .v');
      if (cards[2]) {
        const totalMem = state.apps.reduce((n, a) => n + (state.stats?.apps?.[a.slug]?.mem || 0), 0);
        cards[2].textContent = fmtBytes(totalMem);
      }
      renderRowStats();
    }
    if (msg.type === 'app-status' || msg.type === 'apps-changed') {
      refreshApps().then(render).catch(() => {});
    }
    if (msg.type === 'log' || msg.type === 'audit') {
      /* tidak perlu render penuh */
    }
    if (msg.type === 'tunnel') {
      render();
    }
  });

  function renderRowStats() {
    root.querySelectorAll('tbody tr').forEach((tr) => {
      const open = tr.querySelector('[data-open]');
      if (!open) return;
      const s = state.stats?.apps?.[open.dataset.open];
      if (!s) return;
      const cells = tr.querySelectorAll('td');
      if (cells[4]) cells[4].textContent = fmtBytes(s.mem || 0);
      if (cells[5] && s.status === 'running') cells[5].textContent = fmtUptime(s.uptime || 0);
    });
  }

  await load();
  return () => off();
}
