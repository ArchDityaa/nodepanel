import { state, api, activeApp, navigate, refreshApps } from '../api.js?v=2';
import { icon, esc, toast, confirmDialog, copyText } from '../ui.js';
import { openCreateServer } from '../create.js';

let xtermModule = null;
let fitModule = null;

async function loadXterm() {
  if (!xtermModule) xtermModule = await import('/vendor/xterm/xterm.mjs');
  if (!fitModule) fitModule = await import('/vendor/xterm/addon-fit.mjs');
  return { Terminal: xtermModule.Terminal, FitAddon: fitModule.FitAddon };
}

function setCrumb(scope, app) {
  const el = document.getElementById('crumb');
  if (!el) return;
  if (scope === 'host') el.innerHTML = 'Panel / <b>Terminal Host</b>';
  else if (app) el.innerHTML = `Server / ${esc(app.name)} / <b>Terminal</b>`;
  else el.innerHTML = 'Panel / <b>Terminal</b>';
}

export async function mount(root, { refreshChrome } = {}) {
  let app = activeApp();
  if (!app) {
    await refreshApps().catch(() => {});
    app = activeApp();
  }
  const isAdmin = state.user?.role === 'admin';
  let info = { available: false, engine: null, shell: '', scopes: { app: true, host: false } };
  try {
    info = await api('/api/terminal/info');
  } catch (err) {
    toast(err.message, 'err');
  }

  let scope = app ? 'app' : isAdmin ? 'host' : 'app';
  let term = null;
  let fitAddon = null;
  let socket = null;
  let observer = null;
  let resizeTimer = null;
  let disposed = false;
  let status = 'idle';
  let connectToken = 0;
  let stageEl = null;
  let mountEl = null;
  let overlayEl = null;
  let pageEl = null;

  root.innerHTML = pageHtml();
  stageEl = root.querySelector('#termStage');
  mountEl = root.querySelector('#termMount');
  overlayEl = root.querySelector('#termOverlay');
  pageEl = root.querySelector('#termPage');

  const scopeSelect = root.querySelector('#termScope');
  const metaEngine = root.querySelector('#metaEngine');
  const metaShell = root.querySelector('#metaShell');
  const metaCwd = root.querySelector('#metaCwd');
  const overlayTitle = root.querySelector('#termOverlayTitle');
  const overlayText = root.querySelector('#termOverlayText');
  const overlayBtn = root.querySelector('#termOverlayBtn');
  const limitEl = root.querySelector('#termLimit');

  if (!info.available) {
    renderUnavailable();
    return null;
  }

  if (!app && scope === 'app') {
    renderNoApp();
    return null;
  }

  setCrumb(scope, app);
  updateSubtitle();
  updateMeta({ engine: info.engine, shell: info.shell, cwd: app && scope === 'app' ? `apps/${app.slug}` : '~' });
  updateLimit();
  bindStatic();
  connect();

  function pageHtml() {
    const options = [
      `<option value="app"${scope === 'app' ? ' selected' : ''}${!app ? ' disabled' : ''}>Aplikasi${app ? ` · ${esc(app.name)}` : ''}</option>`,
      isAdmin
        ? `<option value="host"${scope === 'host' ? ' selected' : ''}>Host server</option>`
        : '',
    ].join('');
    return `
    <section class="pagehead term-head">
      <div>
        <div class="t"><h1>Terminal</h1><span class="st" id="termStatus"><i></i>Memuat…</span></div>
        <p id="termSub">Shell interaktif berbasis PTY.</p>
      </div>
      <div class="pw term-actions">
        <select class="in term-scope" id="termScope" aria-label="Scope terminal">${options}</select>
        <button class="btn" id="termReconnect">${icon('refresh')} Hubungkan ulang</button>
      </div>
    </section>
    <section class="card term term-page" id="termPage">
      <div class="th term-toolbar">
        <div class="term-meta" id="termMeta">
          <span><b>Engine</b> <i id="metaEngine">—</i></span>
          <span><b>Shell</b> <i id="metaShell">—</i></span>
          <span><b>CWD</b> <i id="metaCwd">—</i></span>
        </div>
        <div class="row wrap term-tools">
          <button class="btn bs" id="termClear">${icon('trash')} Bersihkan</button>
          <button class="btn bs" id="termCopy">${icon('copy')} Salin</button>
          <button class="btn bs" id="termPaste">${icon('clipboard')} Tempel</button>
          <button class="btn bs" id="termFullscreen">${icon('maximize')} Layar penuh</button>
        </div>
      </div>
      <div class="term-stage" id="termStage">
        <div class="term-mount" id="termMount" aria-label="Terminal interaktif"></div>
        <div class="term-overlay" id="termOverlay" hidden>
          <div class="term-overlay-card">
            <b id="termOverlayTitle">Terminal terputus</b>
            <p id="termOverlayText">Koneksi ke server terputus.</p>
            <button class="btn dk" id="termOverlayBtn">${icon('refresh')} Hubungkan ulang</button>
          </div>
        </div>
      </div>
      <div class="term-foot">
        <span id="termHint">Ketik perintah langsung. Ctrl+Shift+C / Ctrl+Shift+V untuk salin &amp; tempel.</span>
        <span id="termLimit"></span>
      </div>
    </section>`;
  }

  function renderUnavailable() {
    root.querySelector('#termPage').innerHTML = `
      <div class="empty term-empty">
        ${icon('warning', 'width:26px;height:26px')}
        <h2>Engine PTY tidak tersedia</h2>
        <p>Panel tidak menemukan <b>node-pty</b> maupun <b>python3 pty</b>. Pasang node-pty dengan build tools, atau pastikan Python 3 tersedia di server.</p>
        <div class="row wrap" style="justify-content:center">
          <button class="btn dk" id="termRetry">${icon('refresh')} Muat ulang</button>
          <button class="btn" id="termBackConsole">${icon('terminal')} Kembali ke Konsol</button>
        </div>
      </div>`;
    setStatus('error', 'Tidak tersedia');
    root.querySelector('#termRetry')?.addEventListener('click', () => window.location.reload());
    root.querySelector('#termBackConsole')?.addEventListener('click', () => navigate('#/konsol'));
  }

  function renderNoApp() {
    root.querySelector('#termPage').innerHTML = `
      <div class="empty term-empty">
        ${icon('servers', 'width:26px;height:26px')}
        <h2>Belum ada server</h2>
        <p>Terminal aplikasi membutuhkan server aktif. Buat server terlebih dahulu, lalu buka terminal dari halaman Konsol.</p>
        <button class="btn dk" id="termCreate">${icon('plus')} Buat server</button>
      </div>`;
    setStatus('off', 'Tanpa server');
    root.querySelector('#termCreate')?.addEventListener('click', () => openCreateServer());
  }

  function setStatus(kind, label) {
    status = kind;
    const el = root.querySelector('#termStatus');
    if (!el) return;
    el.className = kind === 'connected' ? 'st' : kind === 'connecting' ? 'st idle' : 'st off';
    el.innerHTML = `<i></i>${esc(label)}`;
  }

  function updateSubtitle() {
    const el = root.querySelector('#termSub');
    if (!el) return;
    if (scope === 'host') {
      el.innerHTML = '<b>Terminal Host</b> menjalankan shell langsung di server. Akses penuh ke host — gunakan dengan hati-hati.';
    } else if (app) {
      el.innerHTML = `Shell interaktif di folder <b>${esc(app.name)}</b>. Terminal aplikasi bukan sandbox; operator dapat mengakses file yang dapat dibaca proses panel.`;
    } else {
      el.textContent = 'Shell interaktif berbasis PTY.';
    }
  }

  function updateMeta(meta = {}) {
    if (meta.engine !== undefined && metaEngine) metaEngine.textContent = meta.engine || '—';
    if (meta.shell !== undefined && metaShell) metaShell.textContent = meta.shell || '—';
    if (meta.cwd !== undefined && metaCwd) metaCwd.textContent = meta.cwd || '—';
  }

  function updateLimit(next = info) {
    if (!limitEl) return;
    const userPart = Number.isFinite(next.userSessions)
      ? `${next.userSessions}/${next.maxPerUser} sesi akun`
      : '';
    const totalPart = Number.isFinite(next.activeSessions)
      ? `${next.activeSessions}/${next.maxSessions} total`
      : '';
    limitEl.textContent = [userPart, totalPart].filter(Boolean).join(' · ');
  }

  async function refreshInfo() {
    try {
      info = await api('/api/terminal/info');
      updateLimit(info);
    } catch {}
  }

  function hideOverlay() {
    if (overlayEl) overlayEl.hidden = true;
  }

  function showOverlay(title, text, label = 'Hubungkan ulang') {
    if (!overlayEl) return;
    overlayEl.hidden = false;
    if (overlayTitle) overlayTitle.textContent = title;
    if (overlayText) overlayText.textContent = text;
    if (overlayBtn) overlayBtn.innerHTML = `${icon('refresh')} ${esc(label)}`;
  }

  async function ensureTerminal() {
    if (term) return;
    const { Terminal, FitAddon } = await loadXterm();
    if (disposed || !mountEl || !mountEl.isConnected) return;
    term = new Terminal({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 13,
      lineHeight: 1.2,
      scrollback: 8000,
      allowProposedApi: false,
      rightClickSelectsWord: true,
      macOptionIsMeta: true,
      theme: {
        background: '#504B38',
        foreground: '#EBE5C2',
        cursor: '#F8F3D9',
        cursorAccent: '#504B38',
        selectionBackground: 'rgba(248,243,217,0.28)',
        black: '#504B38',
        red: '#C97B63',
        green: '#9FB37A',
        yellow: '#D9C77A',
        blue: '#8FA9B8',
        magenta: '#B79AB5',
        cyan: '#8FB5A8',
        white: '#EBE5C2',
        brightBlack: '#7A745C',
        brightRed: '#E39A82',
        brightGreen: '#B8CC93',
        brightYellow: '#EAD98F',
        brightBlue: '#A9C2D1',
        brightMagenta: '#CDB3CA',
        brightCyan: '#A8CCBF',
        brightWhite: '#F8F3D9',
      },
    });
    fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(mountEl);
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true;
      if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'c') {
        const sel = term?.getSelection();
        if (sel) copyText(sel);
        return false;
      }
      if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === 'v') {
        paste();
        return false;
      }
      return true;
    });
    term.onData((data) => {
      if (socket && socket.readyState === 1) {
        socket.send(JSON.stringify({ type: 'input', data }));
      }
    });
    term.onResize(({ cols, rows }) => {
      if (socket && socket.readyState === 1) {
        socket.send(JSON.stringify({ type: 'resize', cols, rows }));
      }
    });
    observer = new ResizeObserver(() => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(fit, 90);
    });
    observer.observe(stageEl);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    stageEl.addEventListener('pointerdown', () => term?.focus());
  }

  function fit() {
    if (!fitAddon || !term || disposed) return;
    try {
      fitAddon.fit();
    } catch {}
  }

  function onFullscreenChange() {
    setTimeout(fit, 80);
  }

  function closeSocket() {
    if (!socket) return Promise.resolve();
    const old = socket;
    socket = null;
    if (old.readyState > 1) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      old.addEventListener('close', finish, { once: true });
      old.addEventListener('error', finish, { once: true });
      try {
        old.close(1000, 'reconnect');
      } catch {
        finish();
      }
      setTimeout(finish, 500);
    });
  }

  async function connect() {
    if (disposed) return;
    if (scope === 'app' && !app) return;
    const token = ++connectToken;
    await closeSocket();
    if (disposed || token !== connectToken) return;
    setStatus('connecting', 'Menghubungkan…');
    hideOverlay();
    try {
      await ensureTerminal();
    } catch (err) {
      if (token !== connectToken) return;
      setStatus('error', 'Gagal memuat');
      showOverlay('Gagal memuat xterm.js', err.message || 'Modul terminal tidak dapat dimuat.', 'Muat ulang');
      return;
    }
    if (disposed || token !== connectToken || !term) return;
    fit();

    const params = new URLSearchParams({
      scope,
      cols: String(term.cols || 80),
      rows: String(term.rows || 24),
    });
    if (scope === 'app') params.set('slug', app.slug);
    if (disposed || token !== connectToken) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    let current;
    try {
      current = new WebSocket(`${proto}://${location.host}/ws/pty?${params.toString()}`);
    } catch (err) {
      setStatus('error', 'Gagal terhubung');
      showOverlay('Tidak dapat membuka WebSocket', err.message || 'Periksa koneksi ke panel.');
      return;
    }
    socket = current;
    current.binaryType = 'arraybuffer';

    current.addEventListener('open', () => {
      if (socket !== current) return;
      setStatus('connecting', 'Menunggu shell…');
    });
    current.addEventListener('message', (ev) => onMessage(current, ev));
    current.addEventListener('close', () => {
      if (socket !== current) return;
      socket = null;
      if (disposed) return;
      if (status === 'exited' || status === 'error') return;
      setStatus('disconnected', 'Terputus');
      showOverlay('Koneksi terminal terputus', 'Sesi shell lama sudah dihentikan. Hubungkan ulang untuk membuka shell baru.');
    });
    current.addEventListener('error', () => {
      if (socket !== current) return;
      setStatus('disconnected', 'Terputus');
      showOverlay('Koneksi terminal bermasalah', 'Periksa jaringan, lalu hubungkan ulang. Jika memakai reverse proxy, pastikan header Upgrade diteruskan.');
    });
    setTimeout(() => {
      if (socket === current && current.readyState === 0) {
        setStatus('connecting', 'Menunggu koneksi…');
      }
    }, 2500);
  }

  function onMessage(current, ev) {
    if (socket !== current) return;
    if (typeof ev.data === 'string') {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === 'ready') {
        updateMeta(msg);
        setStatus('connected', 'Terhubung');
        hideOverlay();
        if (socket?.readyState === 1) {
          socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
        term?.focus();
        refreshInfo();
      } else if (msg.type === 'exit') {
        const idle = msg.reason === 'idle';
        setStatus('exited', idle ? 'Idle timeout' : 'Shell selesai');
        const suffix = msg.signal ? ` (signal ${msg.signal})` : '';
        showOverlay(
          idle ? 'Sesi idle dihentikan' : 'Shell selesai',
          idle
            ? 'Terminal ditutup karena tidak ada aktivitas. Hubungkan ulang untuk membuka shell baru.'
            : `Proses keluar dengan kode ${msg.code}${suffix}.`,
          'Buka shell baru'
        );
      } else if (msg.type === 'error') {
        setStatus('error', 'Error');
        showOverlay('Terminal gagal dibuka', msg.message || 'Terjadi kesalahan pada server.', 'Coba lagi');
        refreshInfo();
      }
      return;
    }
    if (ev.data instanceof ArrayBuffer) {
      term?.write(new Uint8Array(ev.data));
    } else if (ev.data instanceof Blob) {
      ev.data
        .arrayBuffer()
        .then((buf) => term?.write(new Uint8Array(buf)))
        .catch(() => {});
    }
  }

  async function paste() {
    try {
      const text = await navigator.clipboard.readText();
      if (text && term) term.paste(text);
    } catch {
      toast('Browser menolak akses clipboard. Gunakan Ctrl+Shift+V atau tempel lewat keyboard.', 'err');
    }
  }

  async function switchScope() {
    const next = scopeSelect.value;
    if (next === scope) return;
    if (next === 'host' && !isAdmin) {
      scopeSelect.value = scope;
      return;
    }
    if (next === 'host') {
      const ok = await confirmDialog(
        'Terminal Host menjalankan shell langsung di server dengan hak akses proses panel. Siapa pun yang memegang sesi admin dapat mengubah seluruh server. Lanjutkan?',
        { title: 'Buka Terminal Host', danger: true, okLabel: 'Buka Terminal Host' }
      );
      if (!ok) {
        scopeSelect.value = scope;
        return;
      }
    }
    scope = next;
    scopeSelect.value = scope;
    term?.reset();
    setCrumb(scope, app);
    updateSubtitle();
    updateMeta({ engine: info.engine, shell: info.shell, cwd: scope === 'app' && app ? `apps/${app.slug}` : '~' });
    await connect();
  }

  function bindStatic() {
    scopeSelect?.addEventListener('change', switchScope);
    root.querySelector('#termReconnect')?.addEventListener('click', () => {
      connect();
    });
    overlayBtn?.addEventListener('click', () => {
      connect();
    });
    root.querySelector('#termClear')?.addEventListener('click', () => {
      term?.clear();
      term?.focus();
    });
    root.querySelector('#termCopy')?.addEventListener('click', () => {
      const sel = term?.getSelection();
      if (sel) copyText(sel);
      else toast('Pilih teks di terminal terlebih dahulu.', 'err');
    });
    root.querySelector('#termPaste')?.addEventListener('click', () => paste());
    root.querySelector('#termFullscreen')?.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else if (pageEl?.requestFullscreen) await pageEl.requestFullscreen();
        else toast('Layar penuh tidak didukung browser ini.', 'err');
      } catch (err) {
        toast(err.message || 'Gagal masuk layar penuh.', 'err');
      }
    });
  }

  return () => {
    disposed = true;
    clearTimeout(resizeTimer);
    observer?.disconnect();
    document.removeEventListener('fullscreenchange', onFullscreenChange);
    if (document.fullscreenElement === pageEl) {
      document.exitFullscreen().catch(() => {});
    }
    closeSocket();
    try {
      term?.dispose();
    } catch {}
    term = null;
    fitAddon = null;
  };
}
