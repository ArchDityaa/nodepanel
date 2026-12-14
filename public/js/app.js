import {
  state,
  api,
  loadSession,
  connectWS,
  refreshApps,
  setActive,
  activeApp,
  navigate,
  parseRoute,
  download,
} from './api.js?v=2';
import { icon, esc, initials, toast, modal, copyText, fmtUptime, fmtBytes } from './ui.js';

const APP_PAGES = new Set([
  'konsol',
  'terminal',
  'file',
  'database',
  'jadwal',
  'backup',
  'jaringan',
  'startup',
  'anggota',
]);

const ADMIN_ONLY_PAGES = new Set(['pengguna', 'node', 'admin']);

const PAGE_LABEL = {
  beranda: 'Beranda',
  konsol: 'Konsol',
  terminal: 'Terminal',
  file: 'File',
  database: 'Database',
  jadwal: 'Jadwal',
  pengguna: 'Pengguna',
  backup: 'Backup',
  anggota: 'Anggota Server',
  jaringan: 'Jaringan',
  startup: 'Startup',
  pengaturan: 'Pengaturan',
  server: 'Semua Server',
  node: 'Node',
  template: 'Template (Egg)',
  admin: 'Admin',
  developer: 'Developer',
};

const NAV = [
  {
    group: 'Server Saya',
    items: [
      ['beranda', 'Beranda', 'home'],
      ['server', 'Semua Server', 'servers'],
    ],
  },
  {
    group: 'Kelola Server',
    items: [
      ['konsol', 'Konsol', 'terminal'],
      ['terminal', 'Terminal', 'code'],
      ['file', 'File', 'folder'],
      ['database', 'Database', 'database'],
      ['jadwal', 'Jadwal', 'clock'],
      ['backup', 'Backup', 'backup'],
      ['anggota', 'Anggota Server', 'users'],
      ['jaringan', 'Jaringan', 'network'],
    ],
  },
  {
    group: 'Pengaturan Server',
    items: [
      ['startup', 'Startup', 'play'],
    ],
  },
  {
    group: 'Panel',
    items: [
      ['pengguna', 'Pengguna', 'users'],
      ['node', 'Node', 'hexagon'],
      ['template', 'Template (Egg)', 'layers'],
      ['admin', 'Admin', 'shield'],
      ['pengaturan', 'Pengaturan', 'settings'],
      ['developer', 'Developer', 'users'],
    ],
  },
];

function visibleNavGroups() {
  const isAdmin = state.user?.role === 'admin';
  return NAV.map((group) => ({
    ...group,
    items: group.items.filter(([key]) => isAdmin || !ADMIN_ONLY_PAGES.has(key)),
  })).filter((group) => group.items.length);
}

const PAGE_MODULES = {
  beranda: () => import('./pages/beranda.js?v=3'),
  konsol: () => import('./pages/console.js?v=10'),
  terminal: () => import('./pages/terminal.js?v=2'),
  file: () => import('./pages/files.js?v=4'),
  database: () => import('./pages/database.js?v=2'),
  jadwal: () => import('./pages/schedules.js?v=2'),
  pengguna: () => import('./pages/users.js'),
  backup: () => import('./pages/backups.js?v=2'),
  anggota: () => import('./pages/anggota.js?v=1'),
  jaringan: () => import('./pages/network.js?v=2'),
  startup: () => import('./pages/startup.js?v=4'),
  pengaturan: () => import('./pages/settings.js?v=3'),
  server: () => import('./pages/servers.js?v=3'),
  node: () => import('./pages/nodes.js'),
  template: () => import('./pages/templates.js'),
  admin: () => import('./pages/admin.js?v=2'),
  developer: () => import('./pages/developer.js?v=3'),
};

let currentCleanup = null;
let currentPage = '';

// --- Sidebar rail (desktop): persist pilihan pengguna ---
function applySidebarPref() {
  let rail = false;
  try { rail = localStorage.getItem('np:side') === 'rail'; } catch {}
  document.body.classList.toggle('side-rail', rail);
  const btn = document.getElementById('sideToggle');
  if (btn) {
    btn.setAttribute('aria-expanded', String(!rail));
    btn.setAttribute('aria-label', rail ? 'Lebarkan sidebar' : 'Ciutkan sidebar');
    btn.title = rail ? 'Lebarkan sidebar' : 'Ciutkan sidebar';
  }
}

async function boot() {
  applySidebarPref();
  document.body.innerHTML = '<div class="login-page"><div class="muted">Memuat NodePanel…</div></div>';
  try {
    await loadSession();
  } catch {
    window.location.href = '/login';
    return;
  }
  await refreshApps().catch(() => {});
  connectWS();
  renderShell();
  window.addEventListener('hashchange', route);
  await route();
}

function sidebarHtml() {
  const app = activeApp();
  const node = state.nodes[0];
  const me = state.user || { name: 'Administrator', role: 'admin' };
  return `
  <aside class="side">
    <a class="brand" href="#/beranda" title="Beranda — NodePanel">${icon('brand', 'width:28px;height:28px')}${esc(state.settings.panel_name || 'NodePanel')}</a>
    <button class="srv" id="srvSwitch" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Ganti server aktif" title="Ganti server aktif">
      <span>Server aktif</span>
      <b>${esc(app ? app.name : me.role !== 'admin' ? 'Belum ada server Anda' : 'Belum ada server')}</b>
      <span>${app ? `Node.js ${esc(app.runtime_version)} · ${esc(app.node?.name || node?.name || 'sg-01')}` : 'Buat server untuk mulai'}</span>
    </button>
    <nav class="nav" id="sideNav" aria-label="Navigasi utama">
      ${visibleNavGroups().map(
        (group) => `
        <span class="grp">${group.group}</span>
        ${group.items
          .map(
            ([key, label, ico]) =>
              `<a href="#/${key}" data-nav="${key}" title="${esc(label)}" class="${currentPage === key ? 'on' : ''}"${
                currentPage === key ? ' aria-current="page"' : ''
              }>${icon(ico)}${label}</a>`
          )
          .join('')}`
      ).join('')}
    </nav>
    <button class="ib side-toggle" type="button" id="sideToggle" aria-expanded="true" aria-controls="sideNav" aria-label="Ciutkan sidebar" title="Ciutkan sidebar">${icon('chevron')}</button>
    <div class="me">
      <button type="button" class="me-profile" id="meBtn" aria-haspopup="dialog" title="Detail akun">
        <span class="av">${esc(initials(me.name))}</span>
        <span class="me-name"><b>${esc(me.name)}</b><span>${me.role === 'admin' ? 'Administrator' : 'Operator'}</span></span>
      </button>
      <button class="ib" id="logoutBtn" aria-label="Keluar" title="Keluar">${icon('logout')}</button>
    </div>
  </aside>`;
}

function topbarHtml() {
  return `
  <header class="top">
    <nav class="crumb" aria-label="Breadcrumb" id="crumb"></nav>
    <div class="searchwrap dropdown" id="searchWrap">
      <label class="search">${icon('search')}<input type="search" id="globalSearch" placeholder="Cari server, file, atau perintah…" aria-label="Cari" autocomplete="off"></label>
    </div>
    <div class="dropdown" id="bellWrap">
      <button class="ib" id="bellBtn" aria-label="Notifikasi">${icon('bell')}<span class="notif-dot"></span></button>
    </div>
    <button class="ib" id="fsBtn" aria-label="Layar penuh" title="Layar penuh">${icon('maximize')}</button>
    <button class="pill" id="nodePill">Node ${esc(state.nodes[0]?.name || 'sg-01')} · Online</button>
  </header>`;
}

function fullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function fallbackFullscreen() {
  return document.body.classList.contains('fs-fallback');
}

function fullscreenActive() {
  return !!fullscreenElement() || fallbackFullscreen();
}

function exitFallbackFullscreen() {
  if (!fallbackFullscreen()) return;
  document.body.classList.remove('fs-fallback');
  syncFullscreenButton();
}

async function toggleFullscreen() {
  if (fullscreenActive()) {
    try {
      if (fullscreenElement()) {
        const exit = document.exitFullscreen || document.webkitExitFullscreen;
        if (exit) await exit.call(document);
      } else {
        exitFallbackFullscreen();
      }
    } catch (err) {
      toast(err.message || 'Gagal keluar dari mode layar penuh.', 'err');
    }
    return;
  }

  const el = document.documentElement;
  const request = el.requestFullscreen || el.webkitRequestFullscreen;
  if (request) {
    try {
      await request.call(el);
      return;
    } catch {}
  }

  // Fallback untuk browser yang tidak mengizinkan Fullscreen API
  // (misalnya Safari iPhone): sembunyikan sidebar dan pakai seluruh viewport.
  document.body.classList.add('fs-fallback');
  syncFullscreenButton();
  toast('Mode layar penuh panel aktif. Tekan Esc atau tombol layar penuh untuk keluar.', 'ok');
}

function syncFullscreenButton() {
  const btn = document.getElementById('fsBtn');
  if (!btn) return;
  const on = fullscreenActive();
  btn.innerHTML = icon(on ? 'minimize' : 'maximize');
  const label = on ? 'Keluar layar penuh' : 'Layar penuh';
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.classList.toggle('on', on);
}

function renderShell() {
  const bottomItems = [
    ['beranda', 'Beranda', 'home'],
    ['konsol', 'Konsol', 'terminal'],
    ['file', 'File', 'folder'],
    ['terminal', 'Terminal', 'code'],
  ];
  document.body.innerHTML = `
    <div class="app">
      ${sidebarHtml()}
      <main class="main">
        ${topbarHtml()}
        <div class="view" id="view"></div>
      </main>
      <nav class="bottomnav" aria-label="Navigasi bawah">
        ${bottomItems
          .map(
            ([key, label, ico]) =>
              `<a href="#/${key}" data-nav="${key}" class="${currentPage === key ? 'on' : ''}"${currentPage === key ? ' aria-current="page"' : ''}>${icon(ico)}<span>${label}</span></a>`
          )
          .join('')}
        <button type="button" id="mNavMore" aria-expanded="false" aria-controls="sideNav">${icon('menu')}<span>Lainnya</span></button>
      </nav>
    </div>`;
  document.getElementById('logoutBtn').addEventListener('click', async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', body: {} });
    } catch {}
    window.location.href = '/login';
  });
  document.getElementById('meBtn')?.addEventListener('click', () => {
    // Di mobile blok akun ada di topbar/menu Lainnya — tutup menu dulu.
    document.querySelector('.side')?.classList.remove('mnav-open');
    document.getElementById('mNavMore')?.setAttribute('aria-expanded', 'false');
    openAccountModal();
  });
  document.getElementById('srvSwitch').addEventListener('click', (e) => {
    e.stopPropagation();
    openServerSwitch(e.currentTarget);
  });
  document.getElementById('sideToggle')?.addEventListener('click', () => {
    const rail = document.body.classList.toggle('side-rail');
    try { localStorage.setItem('np:side', rail ? 'rail' : 'full'); } catch {}
    applySidebarPref();
  });
  applySidebarPref();
  // Menu mobile "Lainnya": membuka navigasi penuh dari sidebar sebagai panel bawah bar atas.
  const sideEl = document.querySelector('.side');
  const moreBtn = document.getElementById('mNavMore');
  const setMobileMenu = (open) => {
    sideEl?.classList.toggle('mnav-open', open);
    moreBtn?.setAttribute('aria-expanded', String(open));
  };
  moreBtn?.addEventListener('click', () => setMobileMenu(!sideEl?.classList.contains('mnav-open')));
  sideEl?.addEventListener('click', (e) => {
    if (e.target.closest('[data-nav]')) setMobileMenu(false);
  });
  document.addEventListener('click', (e) => {
    if (sideEl?.classList.contains('mnav-open') && !e.target.closest('.side') && !e.target.closest('#mNavMore')) {
      setMobileMenu(false);
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setMobileMenu(false);
  });
  document.getElementById('nodePill').addEventListener('click', openTunnelModal);
  document.getElementById('fsBtn').addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreenButton);
  document.addEventListener('webkitfullscreenchange', syncFullscreenButton);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fallbackFullscreen()) {
      e.preventDefault();
      exitFallbackFullscreen();
    }
  });
  syncFullscreenButton();
  document.getElementById('bellBtn').addEventListener('click', (e) => {
    e.stopPropagation();
    openNotifications(e.currentTarget.parentElement);
  });
  setupSearch();
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      const input = document.getElementById('globalSearch');
      if (input && document.contains(input)) {
        e.preventDefault();
        input.focus();
        input.select();
      }
    }
  });
  const searchInput = document.getElementById('globalSearch');
  if (searchInput) {
    const mq = window.matchMedia('(max-width: 860px)');
    const syncPlaceholder = () => {
      searchInput.placeholder = mq.matches ? 'Cari server, file…' : 'Cari server, file, atau perintah… (Ctrl+K)';
    };
    syncPlaceholder();
    mq.addEventListener?.('change', syncPlaceholder);
  }
}

function setCrumb() {
  const el = document.getElementById('crumb');
  if (!el) return;
  const app = activeApp();
  if (APP_PAGES.has(currentPage) && app) {
    el.innerHTML = `Semua Server / ${esc(app.name)} / <b>${esc(PAGE_LABEL[currentPage])}</b>`;
  } else {
    el.innerHTML = `Panel / <b>${esc(PAGE_LABEL[currentPage] || 'Konsol')}</b>`;
  }
  document.querySelectorAll('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === currentPage;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  // Pill "Lainnya" ikut aktif bila halaman saat ini bukan salah satu tujuan utama bawah.
  const primary = ['beranda', 'konsol', 'file', 'terminal'];
  document.getElementById('mNavMore')?.classList.toggle('on', !primary.includes(currentPage));
  ensureActiveNavVisible();
}

// Sidebar tidak boleh "ikut terbawa scroll" antar-halaman: setiap ganti rute,
// pastikan item aktif terlihat DI DALAM rail dengan geseran minimal (scrollIntoView
// hanya bila item aktif benar-benar di luar area terlihat). Tanpa ini, rail yang
// sempat di-wheel pengguna tetap nyangkut di tengah (logo/Beranda tak terlihat)
// setelah pindah halaman — terasa seperti bug meski scrollTop tidak berubah.
function ensureActiveNavVisible() {
  const side = document.querySelector('.side');
  const on = side?.querySelector('.nav a.on');
  if (!side || !on) return;
  const sr = side.getBoundingClientRect();
  const ir = on.getBoundingClientRect();
  if (ir.top < sr.top) {
    side.scrollTop -= sr.top - ir.top;
  } else if (ir.bottom > sr.bottom) {
    side.scrollTop += ir.bottom - sr.bottom;
  }
}

function updateSidebar() {
  const app = activeApp();
  const srv = document.getElementById('srvSwitch');
  if (!srv) return;
  const b = srv.querySelector('b');
  const span = srv.querySelectorAll('span')[1];
  if (b) b.textContent = app ? app.name : state.user?.role !== 'admin' ? 'Belum ada server Anda' : 'Belum ada server';
  if (span) span.textContent = app
    ? `Node.js ${app.runtime_version} · ${app.node?.name || 'sg-01'}`
    : 'Buat server untuk mulai';
}

async function route() {
  const { page } = parseRoute();
  currentPage = PAGE_LABEL[page] ? page : 'beranda';
  if (ADMIN_ONLY_PAGES.has(currentPage) && state.user?.role !== 'admin') {
    toast('Halaman khusus administrator.', 'err');
    location.hash = '#/beranda';
    return;
  }
  const view = document.getElementById('view');
  if (!view) return;
  setCrumb();
  document.title = `${PAGE_LABEL[currentPage] || 'Konsol'} · ${state.settings?.panel_name || 'NodePanel'}`;
  document.querySelector('.side')?.classList.remove('mnav-open');
  document.getElementById('mNavMore')?.setAttribute('aria-expanded', 'false');
  if (typeof currentCleanup === 'function') {
    try {
      currentCleanup();
    } catch {}
  }
  currentCleanup = null;
  view.innerHTML = `<div class="card" style="padding:32px"><span class="muted small">Memuat ${esc(PAGE_LABEL[currentPage])}…</span></div>`;
  try {
    await refreshApps();
  } catch {}
  updateSidebar();
  const loader = PAGE_MODULES[currentPage];
  try {
    const mod = await loader();
    view.innerHTML = '';
    const cleanup = await mod.mount(view, { setCrumb, refreshChrome });
    currentCleanup = cleanup || null;
  } catch (err) {
    console.error(err);
    view.innerHTML = `<div class="card"><div class="empty">${icon('warning', 'width:26px;height:26px')}<h2>Gagal memuat halaman</h2><p>${esc(err.message)}</p><button class="btn" onclick="location.reload()">Muat ulang</button></div></div>`;
  }
}

function refreshChrome() {
  updateSidebar();
  setCrumb();
  const side = document.querySelector('.side');
  if (side) {
    const navHtml = side.querySelector('.nav');
    if (navHtml) {
      navHtml.innerHTML = visibleNavGroups().map(
        (group) => `
        <span class="grp">${group.group}</span>
        ${group.items
          .map(
            ([key, label, ico]) =>
              `<a href="#/${key}" data-nav="${key}" class="${currentPage === key ? 'on' : ''}">${icon(ico)}${label}</a>`
          )
          .join('')}`
      ).join('');
      setCrumb();
    }
  }
}

function closePopups(except = null) {
  document.querySelectorAll('.pop').forEach((p) => {
    if (p !== except) p.remove();
  });
  // Sheet pemilih server (.modal-back) ikut ditutup di jalur generik ini
  // agar tidak ada overlay yatim; state aria tombol disamakan.
  // Penutupan beranimasi juga berlaku di sini: bila sheet sedang terbuka
  // tanpa anchor di tangan, buat samar singkat lalu buang — tetap lewat
  // closeServerSheet agar kunci scroll selalu terbuka.
  const srvSheet = document.getElementById('srvSwitchPop');
  if (srvSheet) closeServerSheet(srvSheet, document.getElementById('srvSwitch'));
  else unlockPageScroll();
  // Samakan state tombol pemicu: popover tertutup = tidak ada yang "tertekan".
  document.getElementById('srvSwitch')?.setAttribute('aria-expanded', 'false');
}

function lockPageScroll() {
  // Kunci scroll halaman di belakang sheet. Dua lapis, karena
  // `overflow:hidden` pada <html> saja TIDAK cukup: scrollTop dokumen
  // masih bisa digeser secara terprogram (window.scrollTo tetap jalan),
  // dan roda tetikus/sentuh yang mendarat di area halaman ikut menggeser
  // viewport lewat mekanisme scroll dokumen. Lapis 1 (CSS): html
  // overflow hidden + body position fixed di koordinat scroll saat ini;
  // body tetap, jadi tidak ada yang bisa digeser. Lapis 2 (JS): gaya
  // inline top/left/width/right menyimpan posisi asli persis (tanpa
  // lompatan layout); scrollbar-gutter:stable mencadangkan lebar gutter
  // selalu agar tak ada pergeseran 15px saat scrollbar halaman hilang.
  const de = document.documentElement;
  if (de.classList.contains('modal-locked')) return;
  const y = window.scrollY || de.scrollTop || 0;
  const x = window.scrollX || de.scrollLeft || 0;
  de.classList.add('modal-locked');
  const body = document.body;
  body.style.top = `-${y}px`;
  body.style.left = `-${x}px`;
  body.style.width = '100%';
  body.style.right = 'auto';
  de.dataset.lockY = String(y);
}

function unlockPageScroll() {
  const de = document.documentElement;
  if (!de.classList.contains('modal-locked')) return;
  de.classList.remove('modal-locked');
  const body = document.body;
  body.style.top = '';
  body.style.left = '';
  body.style.width = '';
  body.style.right = '';
  const y = Number(de.dataset.lockY || 0);
  delete de.dataset.lockY;
  window.scrollTo(0, y);
}

function closeServerSheet(back, anchor) {
  // Penutupan beranimasi: mainkan animasi keluar (.srv-closing), lalu
  // buang elemen & buka kunci scroll saat animasi selesai.
  // - animationend pada backdrop = jalur normal.
  // - Penjaga 450ms: bila animationend tak pernah datang (animasi
  //   dimatikan prefers-reduced-motion, tab tak terlihat, dll), elemen
  //   tetap dibuang agar sheet tak pernah nyangkut terbuka.
  // - Idempoten: panggilan kedua saat animasi berjalan diabaikan.
  if (!back || back.dataset.closing) return;
  back.dataset.closing = '1';
  const done = () => {
    back.remove();
    unlockPageScroll();
    if (anchor) anchor.setAttribute('aria-expanded', 'false');
  };
  back.addEventListener('animationend', (e) => {
    if (e.target === back) done();
  }, { once: true });
  setTimeout(done, 450);
  window.requestAnimationFrame(() => back.classList.add('srv-closing'));
}

function openServerSwitch(anchor) {
  // ROMBAK TOTAL (ganti mekanisme popover fixed+reposition sebelumnya):
  // pemilih server kini berupa sheet modal viewport (.modal-back z-120,
  // pola yang sama dengan modal panel). Tidak ada penempatan berbasis
  // koordinat tombol, tidak ada listener scroll/mousedown/touchend —
  // scroll halaman tidak berpengaruh apa pun. Buka/tutup murni dari
  // keberadaan elemen di DOM (toggle), seperti openNotifications.
  const existing = document.getElementById('srvSwitchPop');
  if (existing) {
    closeServerSheet(existing, anchor);
    return;
  }
  closePopups();
  lockPageScroll();
  anchor.setAttribute('aria-expanded', 'true');
  const back = document.createElement('div');
  back.className = 'modal-back srv-back';
  back.id = 'srvSwitchPop';
  back.setAttribute('role', 'dialog');
  back.setAttribute('aria-modal', 'true');
  back.setAttribute('aria-label', 'Ganti server aktif');
  back.innerHTML = `
    <div class="modal srv-sheet" role="document">
      <div class="modal-h"><h2>Server</h2><span class="muted">${state.apps.length}</span></div>
      <div class="pop-list">
        ${state.apps
          .map(
            (a) => `<button class="pop-item" data-slug="${esc(a.slug)}">
              <span class="dot${a.running ? '' : ' off'}" style="margin:0 4px"></span>
              <span class="grow"><b>${esc(a.name)}</b><small>${esc(a.template_short)} · port ${a.port} · ${esc(a.status)}</small></span>
              ${a.slug === state.activeSlug ? icon('check') : ''}
            </button>`
          )
          .join('')}
        ${state.apps.length ? '<div class="pop-sep"></div>' : ''}
        <button class="pop-item" data-action="create">${icon('plus')}<span class="grow"><b>Buat server baru</b><small>Pilih template Node.js</small></span></button>
        <button class="pop-item" data-action="all">${icon('servers')}<span class="grow"><b>Semua server</b><small>Lihat dan kelola semua</small></span></button>
      </div>
    </div>`;
  document.body.appendChild(back);
  back.addEventListener('click', async (e) => {
    if (e.target === back) {
      closeServerSheet(back, anchor);
      return;
    }
    const item = e.target.closest('[data-slug],[data-action]');
    if (!item) return;
    closeServerSheet(back, anchor);
    if (item.dataset.slug) {
      setActive(item.dataset.slug);
      await route();
      navigate('#/konsol');
    } else if (item.dataset.action === 'create') {
      const { openCreateServer } = await import('./create.js');
      openCreateServer();
    } else if (item.dataset.action === 'all') {
      navigate('#/server');
    }
  });
  back.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeServerSheet(back, anchor);
    }
  });
  back.querySelector('.pop-item')?.focus();
}

function setupSearch() {
  const wrap = document.getElementById('searchWrap');
  const input = document.getElementById('globalSearch');
  if (!wrap || !input) return;
  let timer = null;
  let results = { apps: [], files: [] };
  let pop = null;
  const close = () => {
    if (pop) {
      pop.remove();
      pop = null;
    }
  };
  const render = () => {
    close();
    if (!results.apps.length && !results.files.length) {
      if (input.value.trim().length > 1) {
        pop = document.createElement('div');
        pop.className = 'pop';
        pop.style.left = '0';
        pop.style.right = 'auto';
        pop.innerHTML = '<div class="pop-head">Tidak ada hasil</div>';
        wrap.appendChild(pop);
      }
      return;
    }
    pop = document.createElement('div');
    pop.className = 'pop';
    pop.style.left = '0';
    pop.style.right = 'auto';
    pop.style.width = '100%';
    pop.innerHTML = `
      ${results.apps.length ? '<div class="pop-head">Server</div>' : ''}
      ${results.apps
        .map(
          (a) => `<button class="pop-item" data-app="${esc(a.slug)}"><span class="dot${a.status === 'running' ? '' : ' off'}"></span><span class="grow"><b>${esc(a.name)}</b><small>${esc(a.status)} · port ${a.port}</small></span></button>`
        )
        .join('')}
      ${results.files.length ? '<div class="pop-head">File di server aktif</div>' : ''}
      ${results.files
        .map(
          (f) => `<button class="pop-item" data-file="${esc(f.path)}">${icon(f.type === 'dir' ? 'folder' : 'file')}<span class="grow"><b>${esc(f.name)}</b><small>${esc(f.path)}</small></span></button>`
        )
        .join('')}`;
    wrap.appendChild(pop);
    pop.addEventListener('click', (e) => {
      const appBtn = e.target.closest('[data-app]');
      const fileBtn = e.target.closest('[data-file]');
      if (appBtn) {
        setActive(appBtn.dataset.app);
        close();
        input.value = '';
        navigate('#/konsol');
        route();
      } else if (fileBtn) {
        state.pendingFile = fileBtn.dataset.file;
        close();
        input.value = '';
        navigate('#/file');
      }
    });
  };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q) {
      close();
      return;
    }
    timer = setTimeout(async () => {
      try {
        results = await api(`/api/search?q=${encodeURIComponent(q)}&app=${encodeURIComponent(state.activeSlug)}`);
        render();
      } catch {}
    }, 220);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      input.value = '';
      close();
    }
    if (e.key === 'Enter' && pop) {
      const first = pop.querySelector('[data-app],[data-file]');
      if (first) first.click();
    }
  });
  document.addEventListener('mousedown', (e) => {
    if (!wrap.contains(e.target)) close();
  });
}

async function openNotifications(wrap) {
  closePopups();
  const existing = wrap.querySelector('.pop');
  if (existing) {
    existing.remove();
    return;
  }
  let audit = [];
  try {
    const data = await api('/api/audit?limit=10');
    audit = data.audit || [];
  } catch {}
  const pop = document.createElement('div');
  pop.className = 'pop';
  pop.innerHTML = `
    <div class="pop-head"><span>Notifikasi</span><button class="tiny muted" id="markRead" style="background:none;border:0">Tandai dibaca</button></div>
    ${
      audit.length
        ? audit
            .map(
              (a) => `<button class="pop-item" data-app-id="${esc(a.app_id || '')}">
                ${icon(a.action.includes('crash') ? 'warning' : a.action.includes('backup') ? 'backup' : a.action.includes('login') ? 'key' : 'activity')}
                <span class="grow"><b>${esc(actionLabel(a.action))}</b><small>${esc(a.detail || '')} · ${esc(a.user_name || 'sistem')}</small></span>
                <small class="muted">${timeAgoShort(a.created_at)}</small>
              </button>`
            )
            .join('')
        : '<div class="empty" style="padding:24px"><p class="small">Belum ada aktivitas.</p></div>'} `;
  wrap.appendChild(pop);
  pop.querySelector('#markRead').addEventListener('click', () => {
    const dot = wrap.querySelector('.notif-dot');
    if (dot) dot.style.display = 'none';
    pop.remove();
  });
  pop.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-app-id]');
    if (!btn) return;
    const app = state.apps.find((a) => a.id === btn.dataset.appId);
    if (app) {
      setActive(app.slug);
      navigate('#/konsol');
      route();
    }
    const dot = wrap.querySelector('.notif-dot');
    if (dot) dot.style.display = 'none';
    pop.remove();
  });
  const dot = wrap.querySelector('.notif-dot');
  if (dot) dot.style.display = 'block';
}

function actionLabel(action) {
  const map = {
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
    'settings.update': 'Pengaturan diperbarui',
    'tunnel.start': 'Tunnel dimulai',
    'tunnel.stop': 'Tunnel dihentikan',
    'tunnel.connect': 'Tunnel terhubung',
    'tunnel.disconnect': 'Tunnel terputus',
    'user.create': 'Pengguna ditambahkan',
    'user.update': 'Pengguna diperbarui',
    'user.delete': 'Pengguna dihapus',
    'system.restart': 'Panel di-restart',
    'db.write': 'Query database dijalankan',
    'node.update': 'Node diperbarui',
  };
  return map[action] || action;
}

function timeAgoShort(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  if (diff < 60000) return 'baru';
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}j`;
  return `${Math.floor(diff / 86400000)}h`;
}

function openAccountModal() {
  const me = state.user || {};
  const account = state.account || {};
  const settings = state.settings || {};
  const isAdmin = me.role === 'admin';
  const roleLabel = isAdmin ? 'Administrator' : 'Operator';
  const fmtDate = (v) => {
    if (v === null || v === undefined || v === '') return '—';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  };
  const fmtDateTime = (v) => {
    if (v === null || v === undefined || v === '') return '—';
    const d = new Date(v);
    return Number.isNaN(d.getTime())
      ? '—'
      : d.toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  };

  const expiresAt = me.expires_at ? Number(me.expires_at) : 0;
  const daysLeft = expiresAt ? Math.ceil((expiresAt - Date.now()) / 86400000) : null;
  const expiringSoon = !isAdmin && daysLeft !== null && daysLeft <= 7 && daysLeft >= 0;
  const graceDays = Number(settings.grace_period_days) || 7;
  const statusLabel = me.suspended_at ? 'Ditangguhkan' : expiresAt && expiresAt < Date.now() ? 'Tidak aktif' : 'Aktif';

  const owned = state.apps.filter((a) => a.owner_id === me.id);
  const memberOf = state.apps.filter((a) => a.owner_id !== me.id);
  const sumRes = (key) => owned.reduce((n, a) => n + (Number(a.resources?.[key] ?? a[key]) > 0 ? Number(a.resources?.[key] ?? a[key]) : 0), 0);
  const unlRes = (key) => owned.filter((a) => !(Number(a.resources?.[key] ?? a[key]) > 0)).length;
  const cpuPct = sumRes('cpu_limit');
  const cpuLabel = `${cpuPct > 0 ? `${String(cpuPct / 100).replace('.', ',')} core` : '0 core'}${unlRes('cpu_limit') ? ` + ∞×${unlRes('cpu_limit')}` : ''}`;
  const mibLabel = (key) => `${fmtBytes(sumRes(key) * 1048576)}${unlRes(key) ? ` + ∞×${unlRes(key)}` : ''}`;

  const sec = (t) => `<p class="acct-sec">${t}</p>`;
  const row = (label, value) => `<div class="kvline"><span>${label}</span><b>${value}</b></div>`;

  const body = document.createElement('div');
  body.innerHTML = `
    <div class="acct-head">
      <span class="av av-lg">${esc(initials(me.name || me.username || '?'))}</span>
      <div class="acct-head-main">
        <b>${esc(me.name || '—')}</b>
        <span class="tiny muted">@${esc(me.username || '—')}</span>
      </div>
      <span class="tag ${isAdmin ? 'on' : ''}">${roleLabel}</span>
    </div>
    ${sec('Profil')}
    ${row('Nama tampilan', esc(me.name || '—'))}
    ${row('Nama pengguna', `<span class="mono">${esc(me.username || '—')}</span>`)}
    ${row('Peran', `${roleLabel} · ${isAdmin ? 'akses penuh panel' : 'mengelola server miliknya sendiri'}`)}
    ${row('Bergabung sejak', fmtDate(me.created_at))}
    ${row('Status akun', statusLabel)}
    ${sec('Masa aktif')}
    ${
      isAdmin
        ? row('Berlaku sampai', 'Tanpa batas (administrator)')
        : expiresAt
          ? `${row('Berlaku sampai', `${fmtDate(expiresAt)} (${daysLeft > 0 ? `sisa ${daysLeft} hari` : daysLeft === 0 ? 'berakhir hari ini' : 'sudah habis'}${expiringSoon ? ' — segera perbarui' : ''})`)}
             ${row('Masa tenggang', `${graceDays} hari setelah masa aktif habis`)}`
          : row('Berlaku sampai', 'Tanpa batas')
    }
    ${sec('Keamanan')}
    ${row('Autentikasi dua faktor (2FA)', me.totp_enabled ? 'Aktif' : 'Nonaktif')}
    ${row('API key', `<span id="acctApiKeys">${account.via_api_key ? '—' : 'Memuat…'}</span>`)}
    ${account.via_api_key ? row('Sesi', 'Lewat API key') : `${row('Sesi aktif', `${account.sessions_active ?? '—'} perangkat`)}${account.session_expires_at ? row('Sesi ini berakhir', fmtDateTime(account.session_expires_at)) : ''}`}
    ${sec('Server & resource saya')}
    ${row('Server milik saya', isAdmin ? `${owned.length} server` : `${owned.length} dari ${Number(settings.max_apps_per_user) || 5} server`)}
    ${row('Server sebagai anggota', `${memberOf.length} server`)}
    ${row('Total CPU teralokasi', cpuLabel)}
    ${row('Total RAM teralokasi', mibLabel('mem_limit'))}
    ${row('Total disk teralokasi', mibLabel('disk_limit'))}
    <p class="tiny muted" style="margin:12px 0 0">Detail resource CPU/RAM/disk per server diatur administrator di halaman Startup server tersebut.</p>`;

  modal({
    title: 'Akun saya',
    body,
    footer: [
      { label: 'Tutup' },
      {
        label: 'Pengaturan & keamanan',
        cls: 'dk',
        onClick: () => {
          navigate('#/pengaturan');
        },
      },
    ],
  });

  if (!account.via_api_key) {
    api('/api/account/api-keys')
      .then((data) => {
        const keys = data.keys || [];
        const last = keys.map((k) => k.last_used_at).filter(Boolean).sort().pop();
        const el = body.querySelector('#acctApiKeys');
        if (el) el.textContent = keys.length ? `${keys.length} key aktif${last ? ` · terakhir dipakai ${fmtDateTime(last)}` : ''}` : 'Belum ada API key';
      })
      .catch(() => {
        const el = body.querySelector('#acctApiKeys');
        if (el) el.textContent = '—';
      });
  }
}

async function openTunnelModal() {
  let data = state.tunnel;
  try {
    data = await api('/api/tunnel');
    state.tunnel = data;
  } catch {}
  const app = activeApp();
  const publicApps = state.apps.filter((a) => a.public && a.running);
  const body = document.createElement('div');
  body.innerHTML = `
    <div class="banner" style="margin-bottom:14px">
      <span class="dot${data.status === 'running' ? '' : ' off'}"></span>
      <div class="grow">
        <b style="display:block">Cloudflare Quick Tunnel</b>
        <span class="tiny muted">Status: ${esc(data.status)}${data.error ? ` · ${esc(data.error)}` : ''}</span>
      </div>
    </div>
    ${
      data.url
        ? `<label class="fld"><span class="fl">Alamat publik panel</span><div class="tunnel-url">${esc(data.url)}</div></label>
           <div class="row wrap" style="margin-bottom:14px"><button class="btn sm" id="copyTunnel">${icon('copy')} Salin</button><button class="btn sm" id="openTunnel">${icon('external')} Buka</button><button class="btn sm" id="restartTunnel">${icon('refresh')} Restart</button><button class="btn sm danger" id="stopTunnel">${icon('stop')} Hentikan</button></div>`
        : `<div class="banner" style="margin-bottom:14px"><div class="grow small muted">Tunnel belum aktif. Jalankan Quick Tunnel agar panel bisa diakses dari internet.</div><button class="btn sm dk" id="startTunnel">${icon('play')} Aktifkan</button></div>`
    }
    ${
      app && data.url
        ? `<div class="kvline"><span>Alamat server aktif</span><b class="mono">${esc(app.public ? `${data.url}/s/${app.slug}/` : 'Tidak publik')}</b></div>`
        : ''
    }
    <div class="kvline"><span>Server publik</span><b>${publicApps.length} dari ${state.apps.length}</b></div>
    <p class="tiny muted" style="margin:12px 0 0">Quick Tunnel memakai subdomain acak trycloudflare.com yang berubah saat panel/tunnel di-restart. Untuk domain tetap, gunakan Named Tunnel Cloudflare.</p>`;
  const m = modal({
    title: 'Koneksi Publik',
    body,
    footer: [
      { label: 'Tutup' },
      {
        label: 'Kelola jaringan',
        cls: 'dk',
        onClick: () => {
          navigate('#/jaringan');
        },
      },
    ],
  });
  const call = async (action) => {
    try {
      const res = await api(`/api/tunnel/${action}`, { method: 'POST', body: {} });
      state.tunnel = res;
      toast(`Tunnel: ${res.status}`, 'ok');
      m.close();
      openTunnelModal();
    } catch (err) {
      toast(err.message, 'err');
    }
  };
  body.querySelector('#startTunnel')?.addEventListener('click', () => call('start'));
  body.querySelector('#stopTunnel')?.addEventListener('click', () => call('stop'));
  body.querySelector('#restartTunnel')?.addEventListener('click', () => call('restart'));
  body.querySelector('#copyTunnel')?.addEventListener('click', () => copyText(data.url));
  body.querySelector('#openTunnel')?.addEventListener('click', () => window.open(data.url, '_blank'));
}

// Perbarui status sidebar saat ada event dari server.
window.addEventListener('np:apps', () => {
  updateSidebar();
  setCrumb();
});

boot();
