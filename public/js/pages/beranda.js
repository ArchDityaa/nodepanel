import { state, api, refreshApps, setActive, navigate, onWS } from '../api.js?v=2';
import { icon, esc, fmtBytes, fmtUptime, fmtDate, toast } from '../ui.js?v=3';
import { pageHead, statusTag } from './common.js?v=2';
import { openCreateServer } from '../create.js';
import { openImportServer } from '../import.js?v=2';

export async function mount(root) {
  const isAdmin = state.user?.role === 'admin';
  let depMap = {};
  let expiringUsers = [];
  let usersCount = null;

  const statsOf = (slug) => state.stats?.apps?.[slug] || {};
  const runningCount = () => (state.apps || []).filter((a) => a.running).length;

  async function loadDeps() {
    const apps = state.apps || [];
    const entries = await Promise.all(
      apps.map(async (a) => {
        try {
          const st = await api(`/api/apps/${encodeURIComponent(a.slug)}/dependencies`);
          return [a.slug, st.missing || []];
        } catch {
          return [a.slug, []];
        }
      })
    );
    depMap = Object.fromEntries(entries);
  }

  if (isAdmin) {
    try {
      const data = await api('/api/users');
      const all = data.users || [];
      usersCount = all.length;
      const now = Date.now();
      expiringUsers = all.filter(
        (u) => u.role !== 'admin' && u.expires_at && u.expires_at >= now && u.expires_at - now <= 7 * 86400000
      );
    } catch {}
  }
  await loadDeps();

  function expiryHtml() {
    const exp = state.user?.expires_at;
    if (isAdmin || !exp) return '';
    const days = Math.ceil((Number(exp) - Date.now()) / 86400000);
    if (days > 7) return '';
    return `<section class="banner" style="border-left:4px solid #8A3B2E">${icon('warning')}<span class="grow">Masa aktif akun Anda berakhir dalam <b>${days} hari</b> (s.d. ${fmtDate(exp)}). Hubungi administrator untuk memperpanjang agar bot tidak berhenti.</span></section>`;
  }

  function summaryCardsHtml() {
    const apps = state.apps || [];
    const running = runningCount();
    if (isAdmin) {
      return `
        <div class="card"><div class="sh"><span>Total Server</span>${icon('servers')}</div><b class="v">${apps.length}</b><p class="nt">di seluruh panel</p></div>
        <div class="card"><div class="sh"><span>Berjalan</span>${icon('play')}</div><b class="v">${running}<small> / ${apps.length}</small></b><p class="nt">server aktif</p></div>
        <div class="card"><div class="sh"><span>Pengguna</span>${icon('users')}</div><b class="v">${usersCount ?? '—'}</b><p class="nt">${expiringUsers.length} masa aktif ≤ 7 hari</p></div>
        <div class="card"><div class="sh"><span>Runtime Node</span>${icon('hexagon')}</div><b class="v">${(state.installed || []).length}<small> versi</small></b><p class="nt">terpasang di panel</p></div>`;
    }
    const maxApps = Number(state.settings?.max_apps_per_user) || 5;
    const exp = state.user?.expires_at;
    const daysLeft = exp ? Math.ceil((Number(exp) - Date.now()) / 86400000) : null;
    const totalDisk = apps.reduce((n, a) => n + (Number(statsOf(a.slug).disk) || 0), 0);
    return `
      <div class="card"><div class="sh"><span>Server Saya</span>${icon('servers')}</div><b class="v">${apps.length}<small> / ${maxApps}</small></b><p class="nt">kuota aplikasi akun ini</p></div>
      <div class="card"><div class="sh"><span>Berjalan</span>${icon('play')}</div><b class="v">${running}<small> / ${apps.length}</small></b><p class="nt">bot sedang aktif</p></div>
      <div class="card"><div class="sh"><span>Masa Aktif</span>${icon('clock')}</div><b class="v">${daysLeft === null ? '—' : `${Math.max(daysLeft, 0)}<small> hari</small>`}</b><p class="nt">${exp ? `berakhir ${fmtDate(exp)}` : 'tanpa batas'}</p></div>
      <div class="card"><div class="sh"><span>Total Disk</span>${icon('disk')}</div><b class="v" style="font-size:24px">${fmtBytes(totalDisk)}</b><p class="nt">semua server Anda</p></div>`;
  }

  function appCardHtml(a) {
    const s = statsOf(a.slug);
    const missing = depMap[a.slug] || [];
    const installing = !!a.installing;
    const primary = installing
      ? `<button class="btn dk" disabled>${icon('refresh')} Menginstall…</button>`
      : a.running
        ? `<button class="btn" data-act="stop" data-slug="${esc(a.slug)}">${icon('stop')} Stop</button><button class="btn" data-act="restart" data-slug="${esc(a.slug)}">${icon('refresh')} Restart</button>`
        : missing.length
          ? `<button class="btn dk" data-act="install-start" data-slug="${esc(a.slug)}">${icon('download')} Install &amp; Mulai</button>`
          : `<button class="btn dk" data-act="start" data-slug="${esc(a.slug)}">${icon('play')} Mulai</button>`;
    return `<article class="card beranda-app">
      <div class="row between" style="gap:10px;flex-wrap:wrap">
        <div class="namecell">${icon('servers')}<span><b style="font-weight:600">${esc(a.name)}</b><br><small class="muted mono">/s/${esc(a.slug)}/ · Node.js ${esc(a.runtime_version)} · port ${a.port}</small></span></div>
        ${statusTag(a.status)}
      </div>
      <div class="tiny muted" style="margin-top:8px">Uptime <span data-uptime="${esc(a.slug)}">${a.running ? fmtUptime(s.uptime || 0) : '—'}</span> · Memori ${fmtBytes(s.mem || 0)}${isAdmin && a.owner_username ? ` · Pemilik <b class="mono">${esc(a.owner_username)}</b>` : ''}${installing ? ` · <span style="color:#8A3B2E;font-weight:600">menginstall dependensi…</span>` : !a.running && missing.length ? ` · <span style="color:#8A3B2E;font-weight:600">${missing.length} dependensi belum terinstall</span>` : ''}</div>
      <div class="beranda-actions">
        <button class="btn dk" data-open="${esc(a.slug)}">${icon('terminal')} Buka Konsol</button>
        ${primary}
        <button class="btn" data-term="${esc(a.slug)}">Terminal</button>
      </div>
    </article>`;
  }

  function render() {
    const apps = state.apps || [];
    root.innerHTML = `
      ${pageHead({
        title: 'Beranda',
        desc: isAdmin
          ? 'Ringkasan semua server dan pengguna di panel ini.'
          : 'Server dan masa aktif akun Anda dalam satu tampilan.',
        pill: `<span class="tag">${isAdmin ? 'Administrator' : 'Operator'}</span>`,
        actions: `<button class="btn" id="berandaImport">${icon('archive')} Import ZIP</button><button class="btn dk" id="berandaCreate">${icon('plus')} Buat server</button>`,
      })}
      ${expiryHtml()}
      <section class="stats stats-4" aria-label="Ringkasan">${summaryCardsHtml()}</section>
      ${
        apps.length
          ? `<section>
              <div class="ch" style="margin-bottom:12px"><h2>${isAdmin ? 'Semua Server' : 'Server Saya'}</h2><button class="btn bs" data-goto="server">Lihat semua server</button></div>
              <div class="beranda-apps">${apps.map(appCardHtml).join('')}</div>
            </section>`
          : `<section class="card"><div class="empty">${icon('servers', 'width:26px;height:26px')}<h2>${isAdmin ? 'Belum ada server' : 'Belum ada server untuk akun ini'}</h2><p>${isAdmin ? 'Panel ini belum memiliki server. Buat server pertama, atau impor project dari arsip ZIP.' : 'Akun ini belum memiliki server. Buat server pertama Anda, atau impor project dari arsip ZIP.'}</p><div class="row" style="justify-content:center;gap:10px;flex-wrap:wrap"><button class="btn" id="berandaImport" >${icon('archive')} Import ZIP</button><button class="btn dk" id="berandaCreate">${icon('plus')} Buat server</button></div></div></section>`
      }
      ${
        isAdmin && expiringUsers.length
          ? `<section class="card"><div class="ch"><h2>Masa Aktif Segera Habis</h2><span class="tiny muted">≤ 7 hari</span></div>${expiringUsers
              .map((u) => `<div class="li"><div><b>${esc(u.name)} <span class="mono small">(${esc(u.username)})</span></b><small>berakhir ${fmtDate(u.expires_at)} · ${Math.ceil((Number(u.expires_at) - Date.now()) / 86400000)} hari lagi</small></div><button class="btn bs" data-goto="pengguna">Kelola</button></div>`)
              .join('')}</section>`
          : ''
      }`;
  }

  async function installAndStart(slug, clean = false) {
    const enc = encodeURIComponent(slug);
    const npmDoneCount = async () => {
      try {
        const data = await api(`/api/apps/${enc}/logs?limit=300`);
        return (data.lines || []).filter((l) => /\[npm\] Selesai dengan kode/.test(String(l?.text ?? l ?? ''))).length;
      } catch {
        return 0;
      }
    };
    const baseDone = await npmDoneCount();
    const started = await api(`/api/apps/${enc}/install`, { method: 'POST', body: clean ? { clean: true } : {} });
    toast(
      started?.alreadyRunning
        ? 'Instalasi sudah berjalan — menunggu selesai…'
        : clean
          ? 'Install ulang bersih dimulai… pantau Konsol untuk progres.'
          : 'Menginstall dependensi… pantau Konsol untuk progres.',
      'ok'
    );
    const deadline = Date.now() + 600000;
    let lastMissing = [];
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2000));
      let st = null;
      try {
        st = await api(`/api/apps/${enc}/dependencies`);
        lastMissing = st.missing || [];
        if (st.installed) {
          await api(`/api/apps/${enc}/start`, { method: 'POST', body: {} });
          return true;
        }
      } catch {}
      if ((await npmDoneCount()) > baseDone && st && !st.installed) {
        if (!clean) {
          toast(`Instalasi selesai sebagian — masih kosong: ${lastMissing.join(', ')}. Mencoba install ulang bersih…`, 'err');
          return installAndStart(slug, true);
        }
        toast(`Install bersih pun belum lengkap: ${lastMissing.join(', ')}. Periksa log di Konsol.`, 'err');
        return false;
      }
    }
    toast(`Instalasi belum selesai dalam 10 menit${lastMissing.length ? ' — masih kosong: ' + lastMissing.join(', ') : ''}. Periksa log di Konsol.`, 'err');
    return false;
  }

  async function handleClick(e) {
    if (e.target.closest('#berandaCreate')) {
      openCreateServer();
      return;
    }
    if (e.target.closest('#berandaImport')) {
      openImportServer();
      return;
    }
    const gotoBtn = e.target.closest('[data-goto]');
    if (gotoBtn) {
      navigate(`#/${gotoBtn.dataset.goto}`);
      return;
    }
    const openBtn = e.target.closest('[data-open]');
    if (openBtn) {
      setActive(openBtn.dataset.open);
      navigate('#/konsol');
      return;
    }
    const termBtn = e.target.closest('[data-term]');
    if (termBtn) {
      setActive(termBtn.dataset.term);
      navigate('#/terminal');
      return;
    }
    const actBtn = e.target.closest('[data-act]');
    if (!actBtn) return;
    const slug = actBtn.dataset.slug;
    const action = actBtn.dataset.act;
    actBtn.disabled = true;
    try {
      if (action === 'install-start') {
        actBtn.innerHTML = `${icon('refresh')} Menginstall…`;
        await installAndStart(slug);
        toast('Aplikasi dimulai setelah dependensi terinstall', 'ok');
      } else {
        await api(`/api/apps/${encodeURIComponent(slug)}/${action}`, { method: 'POST', body: {} });
        toast(`Perintah ${action} dikirim`, 'ok');
      }
      await refreshApps().catch(() => {});
      await loadDeps();
      render();
    } catch (err) {
      actBtn.disabled = false;
      if (err.code === 'DEPENDENCIES_MISSING') {
        const ok = await installAndStart(slug).catch(() => false);
        if (ok) {
          await refreshApps().catch(() => {});
          await loadDeps();
          render();
        }
      } else {
        toast(err.message, 'err');
      }
    }
  }
  root.addEventListener('click', handleClick);

  const offWS = onWS((msg) => {
    if (msg.type === 'stats') {
      document.querySelectorAll('[data-uptime]').forEach((el) => {
        const a = (state.apps || []).find((x) => x.slug === el.dataset.uptime);
        if (a?.running) el.textContent = fmtUptime(statsOf(a.slug).uptime || 0);
      });
    } else if (msg.type === 'app-status' || msg.type === 'apps-changed') {
      refreshApps()
        .then(loadDeps)
        .then(() => {
          const y = window.scrollY;
          render();
          window.scrollTo(0, y);
        })
        .catch(() => {});
    }
  });

  render();
  return () => {
    root.removeEventListener('click', handleClick);
    offWS();
  };
}
