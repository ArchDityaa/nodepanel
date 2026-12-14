import { state, api, activeApp, onWS, navigate, refreshApps } from '../api.js?v=2';
import {
  icon,
  esc,
  fmtBytes,
  fmtNum,
  fmtRate,
  fmtUptime,
  fmtDate,
  fmtTime,
  sparkline,
  lineChart,
  updateLineChart,
  toast,
  modal,
  confirmDialog,
  promptDialog,
  formModal,
  copyText,
} from '../ui.js?v=2';
import { openCreateServer } from '../create.js';

const TEMPLATE_FALLBACK = [
  { id: 'discord-bot', short: 'Discord Bot', description: 'Bot Discord + health check.' },
  { id: 'express-api', short: 'Express API', description: 'REST API siap pakai.' },
  { id: 'telegram-bot', short: 'Telegram Bot', description: 'Bot Telegram ringan.' },
  { id: 'blank', short: 'Blank', description: 'Node.js minimal tanpa dependency.' },
];

function limitLabel(mb) {
  const n = Number(mb) || 0;
  if (!n) return '∞ unlimited';
  if (n >= 1024 && n % 1024 === 0) return `${n / 1024} GiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1).replace('.', ',')} GiB`;
  return `${n} MiB`;
}

function swapLabel(app) {
  const n = Number(app?.swap_limit) || 0;
  if (n === -1) return '∞ unlimited';
  return n > 0 ? `${n} MiB` : 'mati';
}

function pidsLabel(app) {
  const n = app?.pids_limit === undefined || app?.pids_limit === null ? 512 : Number(app.pids_limit);
  return n > 0 ? `${n}` : '∞ unlimited';
}

function fmtCpu(value) {
  const n = Number(value) || 0;
  if (!n) return '0%';
  return `${n < 10 ? n.toFixed(1).replace('.', ',') : Math.round(n)}%`;
}

// Label kuota CPU untuk kartu statistik: nilai collector adalah persen dari
// SATU core (100% = satu core penuh), sedangkan batasnya cpu_limit dalam
// persen ala Pterodactyl (100 = 1 core, 0 = ∞). Tanpa label eksplisit,
// "0% / 100%" terbaca seperti bug/stuck padahal app memang idle — tampilkan
// kuota sebenarnya.
// app diteruskan sebagai parameter: `current` adalah closure di dalam mount(),
// tidak terjangkau dari top-level module.
function cpuQuotaLabel(app) {
  const n = Number(app?.cpu_limit) || 0;
  if (!n) return '∞ unlimited';
  const cores = n / 100;
  const coresLabel = Number.isInteger(cores) ? `${cores}` : `${String(cores).replace('.', ',')}`;
  return `${n}% · ${coresLabel} core`;
}

function fmtMem(value) {
  const n = Number(value) || 0;
  if (!n) return '0 MiB';
  return `${n < 100 ? n.toFixed(1).replace('.', ',') : Math.round(n)} MiB`;
}

function statusMeta(status) {
  const map = {
    running: ['st', 'Running'],
    starting: ['st idle', 'Starting'],
    stopping: ['st idle', 'Stopping'],
    stopped: ['st off', 'Stopped'],
    crashed: ['st idle', 'Crashed'],
  };
  return map[status] || map.stopped;
}

function machineAddress(app) {
  if (app.public_url) return app.public_url.replace(/^https?:\/\//, '');
  return `localhost:${app.port}`;
}

function localAddress(app) {
  return `localhost:${app.port}`;
}

function cronHuman(expr) {
  const map = {
    '0 4 * * *': 'Setiap hari · 04:00',
    '0 2 * * 0': 'Minggu · 02:00',
    '0 12 * * *': 'Setiap hari · 12:00',
    '*/30 * * * *': 'Setiap 30 menit',
    '0 * * * *': 'Setiap jam',
    '0 0 * * *': 'Setiap tengah malam',
  };
  if (map[expr]) return map[expr];
  return expr;
}

function logLine(entry) {
  const text = String(entry.text ?? '');
  const match = text.match(/^(\[[^\]]+\])\s?([\s\S]*)$/);
  const body = match ? `<b>${esc(match[1])}</b> ${esc(match[2])}` : esc(text);
  return `<p class="ln"><span class="tm">${fmtTime(entry.t)}</span> ${body}</p>`;
}

export async function mount(root, { refreshChrome } = {}) {
  let app = activeApp();
  if (!app) {
    // Daftar aplikasi bisa belum terisi pada navigasi tertentu; muat ulang sekali
    // sebelum menyimpulkan pengguna memang belum punya server.
    await refreshApps().catch(() => {});
    app = activeApp();
  }
  if (!app) {
    await renderOnboarding(root);
    return null;
  }

  let data;
  let logs;
  try {
    [data, logs] = await Promise.all([
      api(`/api/apps/${encodeURIComponent(app.slug)}`),
      api(`/api/apps/${encodeURIComponent(app.slug)}/logs?limit=900`),
    ]);
  } catch (err) {
    root.innerHTML = `<div class="card"><div class="empty">${icon('warning', 'width:26px;height:26px')}<h2>Server tidak tersedia</h2><p>${esc(err.message)}</p><button class="btn dk" onclick="location.hash='#/konsol';location.reload()">Kembali</button></div></div>`;
    return null;
  }

  let current = data.app;
  let tab = 'konsol';
  let logEntries = (logs.lines || []).slice(-900);
  let currentStats = (data.stats?.apps || {})[current.slug] || { cpu: 0, mem: 0, disk: 0, uptime: 0 };
  let history = (data.stats?.history || {})[current.slug] || [];
  let netHistory = [];
  let uptimeBase = currentStats.uptime || 0;
  let uptimeAt = Date.now();
  // Kontrol log mobile: jeda, filter, bungkus baris, ukuran font, fokus QR.
  let logPaused = false;
  let pendingLines = [];
  let logFilter = '';
  let logWrap = !window.matchMedia('(max-width: 860px)').matches;
  let logFont = window.matchMedia('(max-width: 560px)').matches ? 12 : 13;
  let logFocus = false;
  let depMissing = [];
  // Status instalasi dependensi (dari server, bukan hanya tombol lokal) +
  // waktu mulai, agar banner tetap benar meski halaman dibuka di tengah proses.
  let installing = !!current.installing;
  let installStartedAt = Number(current.install_started_at) || null;

  function netValues() {
    const host = data.stats?.host || {};
    return {
      rx: host.rxRate || 0,
      tx: host.txRate || 0,
      total: (host.rxTotal || 0) + (host.txTotal || 0),
    };
  }

  function statHtml() {
    const s = currentStats || {};
    const memLimit = Number(current.mem_limit) || 0;
    const diskLimit = Number(current.disk_limit) || 0;
    const cpuQuota = Number(current.cpu_limit) || 0;
    const cpu = Number(s.cpu) || 0;
    const cpuPct = cpuQuota > 0 ? Math.min(100, (cpu / cpuQuota) * 100) : Math.min(100, cpu);
    const memMb = (Number(s.mem) || 0) / 1048576;
    const memPct = memLimit > 0 ? Math.min(100, (memMb / memLimit) * 100) : 0;
    const diskBytes = Number(s.disk) || 0;
    const diskPct = diskLimit > 0 ? Math.min(100, (diskBytes / (diskLimit * 1048576)) * 100) : 0;
    const net = netValues();
    const netRate = fmtRate(net.rx);
    const [netNum, netUnit] = netRate.split(' ');
    const cpuHist = history.map((h) => h.cpu || 0);
    const memHist = history.map((h) => (h.mem || 0) / 1048576);
    const diskHist = history.map((h) => (h.disk !== undefined ? h.disk : diskBytes) / 1048576);
    return `
      <div class="card"><div class="sh"><span>CPU</span>${icon('cpu')}</div>
        <b class="v" id="cpuVal">${fmtCpu(cpu)}<small> / ${cpuQuotaLabel(current)}</small></b>
        <div class="bar"><i id="cpuBar" style="width:${cpuPct}%"></i></div>
        <span id="cpuSpark">${sparkline(cpuHist, { min: 0 })}</span></div>
      <div class="card"><div class="sh"><span>Memori</span>${icon('memory')}</div>
        <b class="v" id="memVal">${fmtMem(memMb)}<small> / ${limitLabel(memLimit)}</small></b>
        <div class="bar"><i id="memBar" style="width:${memPct}%"></i></div>
        <span id="memSpark">${sparkline(memHist, { min: 0 })}</span></div>
      <div class="card"><div class="sh"><span>Disk</span>${icon('disk')}</div>
        <b class="v" id="diskVal">${fmtBytes(diskBytes)}<small> / ${limitLabel(diskLimit)}</small></b>
        <div class="bar"><i id="diskBar" style="width:${diskPct}%"></i></div>
        <span id="diskSpark">${sparkline(diskHist, { min: 0 })}</span></div>
      <div class="card"><div class="sh"><span>Jaringan</span>${icon('arrows')}</div>
        <b class="v" id="netVal">${netNum} <small>${netUnit} masuk</small></b>
        <p class="nt" id="netSub">${fmtRate(net.tx)} keluar · total ${fmtBytes(net.total)}</p>
        <span id="netSpark">${sparkline(netHistory)}</span></div>`;
  }

  function infoHtml() {
    const node = current.node || {};
    return `
      <div class="kv"><span>Alamat</span><b class="mono" style="font-size:12px">${esc(localAddress(current))}</b></div>
      <div class="kv"><span>Template</span><b>${esc(current.template_label)}</b></div>
      <div class="kv"><span>Runtime</span><b>Node.js ${esc(current.runtime_version)}</b></div>
      <div class="kv"><span>Perintah startup</span><b class="mono">${esc(current.start_command)}</b></div>
      <div class="kv"><span>Lokasi node</span><b>${esc(node.name || 'sg-01')} · ${esc(node.location || 'Singapura')}</b></div>
      <div class="kv" style="border:0"><span>Batas sumber daya</span><b>CPU ${cpuQuotaLabel(current)} · RAM ${limitLabel(current.mem_limit)} · Disk ${limitLabel(current.disk_limit)} · Swap ${swapLabel(current)} · PID ${pidsLabel(current)}</b></div>`;
  }

  function backupsHtml() {
    const max = Number(state.settings.max_backups) || 5;
    const list = (data.backups || []).slice(0, 3);
    return list.length
      ? list
          .map(
            (b) => `<div class="li"><div><b>${esc(b.name)}</b><small>${fmtBytes(b.size)} · ${fmtDate(
              b.created_at
            )}${b.locked ? ' · terkunci' : ''}</small></div><button class="btn bs" data-restore="${esc(b.id)}">Restore</button></div>`
          )
          .join('')
      : '<p class="small muted" style="margin:6px 0">Belum ada backup.</p>';
  }

  function schedulesHtml() {
    const list = (data.schedules || []).slice(0, 3);
    return list.length
      ? list
          .map(
            (s) => `<div class="li"><div><b>${esc(s.name)}</b><small>${esc(cronHuman(s.cron))}</small></div><button class="tg ${
              s.enabled ? 'on' : ''
            }" role="switch" aria-checked="${s.enabled ? 'true' : 'false'}" aria-label="${esc(s.name)}" data-sched="${esc(s.id)}"><i></i></button></div>`
          )
          .join('')
      : '<p class="small muted" style="margin:6px 0">Belum ada jadwal.</p>';
  }

  function filesHtml() {
    const entries = (data.files?.entries || []).slice(0, 5);
    if (!entries.length) return '<p class="small muted" style="margin:6px 0">Folder masih kosong.</p>';
    return entries
      .map(
        (f) => `<a class="fr" href="#/file" data-path="${esc(f.path || f.name)}" data-type="${f.type}">
          <span>${icon(f.type === 'dir' ? 'folder' : 'file')}${esc(f.name)}</span>
          <span>${f.type === 'dir' ? '—' : fmtBytes(f.size)}</span>
          <span>${fmtDate(f.mtime)}</span>
        </a>`
      )
      .join('');
  }

  function startupHtml() {
    const versions = state.versions.length ? state.versions : ['18', '20', '22', '24'];
    return `
      <label class="fld"><span class="fl">File utama</span><input class="in mono" id="setMain" value="${esc(current.main_file)}"></label>
      <label class="fld"><span class="fl">Versi Node.js</span>
        <select class="in" id="setNode">
          ${versions
            .map((v) => {
              const inst = (state.installed || []).find((x) => String(x).startsWith(`${v}.`));
              return `<option value="${v}"${String(v) === String(current.node_version) ? ' selected' : ''}>${inst ? `${inst} LTS` : `${v} LTS`}</option>`;
            })
            .join('')}
        </select>
      </label>
      <label class="fld"><span class="fl">Package manager</span>
        <select class="in" id="setPm">
          ${['npm', 'pnpm', 'yarn']
            .map((p) => `<option value="${p}"${p === current.package_manager ? ' selected' : ''}>${p}</option>`)
            .join('')}
        </select>
      </label>
      <div class="sw"><span>Restart otomatis saat crash</span><button class="tg ${current.auto_restart ? 'on' : ''}" id="setRestart" role="switch" aria-checked="${current.auto_restart ? 'true' : 'false'}"><i></i></button></div>`;
  }

  function shellHtml() {
    const [stCls, stLabel] = statusMeta(current.status);
    return `
    <section class="head">
      <div>
        <div class="t"><h1>${esc(current.name)}</h1><span class="${stCls}" id="statusPill"><i></i>${stLabel}</span></div>
        <p id="appSub">${esc(current.template_short)} · ${esc(machineAddress(current))} · <span id="uptimeText">${current.status === 'running' ? `Uptime ${fmtUptime(currentStats.uptime)}` : 'Berhenti'}</span></p>
      </div>
      <div class="pw">
        <button class="btn" id="btnTerminal">${icon('terminal')} Terminal</button>
        <button class="btn" id="btnStart" ${current.running ? 'disabled' : ''}>Start</button>
        <button class="btn" id="btnRestart" ${current.running ? '' : 'disabled'}>Restart</button>
        <button class="btn" id="btnStop" ${current.running ? '' : 'disabled'}>Stop</button>
        <button class="btn dk" id="btnKill" ${current.running ? '' : 'disabled'}>Kill</button>
      </div>
    </section>
    <section class="stats" aria-label="Penggunaan sumber daya" id="statsGrid">${statHtml()}</section>
    <p class="tiny muted" id="statNote" aria-live="polite" style="margin:8px 2px 0">${current.running ? 'Live · diperbarui tiap 2 detik' : 'Server berhenti — grafik idle'}</p>
    <section class="install-banner" id="installBanner" aria-live="polite" ${installing ? '' : 'hidden'}>
      <span class="spin" aria-hidden="true"></span>
      <div><b>Menginstall dependensi…</b><small id="installElapsed">0 dtk</small></div>
      <span class="tiny muted">Log tahap install muncul di Konsol di bawah.</span>
    </section>
    <section class="console-actionbar" id="consoleActionBar" aria-label="Aksi cepat server">
      <div class="cab-status"><span class="dot${current.running ? '' : ' off'}" id="cabDot"></span><div><b>${esc(current.name)}</b><small id="cabMeta">${esc(statusMeta(current.status)[1])}</small></div></div>
      <div class="cab-actions">
        <button class="ib" id="cabTerminal" aria-label="Buka terminal" title="Terminal">${icon('terminal')}</button>
        <button class="btn bs" id="cabStart" ${current.running ? 'disabled' : ''}>Start</button>
        <button class="btn bs" id="cabRestart" ${current.running ? '' : 'disabled'}>Restart</button>
        <button class="btn bs" id="cabStop" ${current.running ? '' : 'disabled'}>Stop</button>
        <button class="btn bs dk" id="cabKill" ${current.running ? '' : 'disabled'}>Kill</button>
      </div>
    </section>
    <section class="cols">
      <div class="left">
        <div class="card term">
          <div class="th">
            <div class="tabs">
              <button class="tab on" data-tab="konsol" aria-current="true">Konsol</button>
              <button class="tab" data-tab="grafik">Grafik</button>
              <button class="tab" data-tab="aktivitas">Aktivitas</button>
            </div>
            <button class="ib" id="btnDownloadLog" aria-label="Unduh log">${icon('download')}</button>
          </div>
          <div id="tabContent"></div>
        </div>
        <div class="row2">
          <div class="card">
            <div class="ch"><h2>File Manager</h2><div style="display:flex;gap:8px"><button class="btn bs" id="btnNewFile">File baru</button><button class="btn bs dk" id="btnUpload">Upload</button></div></div>
            <div id="fileList">${filesHtml()}</div>
          </div>
          <div class="card">
            <div class="ch"><h2>Variabel Startup</h2></div>
            ${startupHtml()}
          </div>
        </div>
      </div>
      <aside class="right">
        <div class="card">
          <div class="ch"><h2>Info Server</h2><button class="btn bs" id="btnCopyAddress">Salin alamat</button></div>
          ${infoHtml()}
        </div>
        <div class="card">
          <div class="ch"><h2>Backup <small style="font-weight:500;font-size:13px;color:#5F5A45">${data.backups.length} / ${Number(state.settings.max_backups) || 5}</small></h2><button class="btn bs dk" id="btnNewBackup">Backup baru</button></div>
          <div id="backupList">${backupsHtml()}</div>
        </div>
        <div class="card">
          <div class="ch"><h2>Jadwal</h2><button class="btn bs" id="btnManageSchedules">Kelola</button></div>
          <div id="scheduleList">${schedulesHtml()}</div>
        </div>
      </aside>
    </section>`;
  }

  function konsolTabHtml() {
    const disabled = !current.running;
    const warn = disabled
      ? `<p class="tiny warn log-warn">Aplikasi tidak berjalan. Klik Start sebelum mengetik perintah.</p>`
      : `<p class="tiny muted log-warn">Beberapa aplikasi tidak membaca input konsol — perintah dikirim namun tidak ada respons.</p>`;
    return `
      <div class="log-tools" role="toolbar" aria-label="Kontrol log">
        <label class="search log-filter">${icon('search')}<input id="logFilter" type="search" placeholder="Filter log…" aria-label="Filter log" value="${esc(logFilter)}" autocomplete="off"></label>
        <button class="btn bs log-tool" id="btnLogPause" type="button" aria-pressed="${logPaused}">${icon(logPaused ? 'play' : 'pause')}<span>${logPaused ? 'Lanjut' : 'Jeda'}</span></button>
        <button class="btn bs log-tool" id="btnLogWrap" type="button" aria-pressed="${logWrap}">${icon('wrap')}<span>Bungkus</span></button>
        <button class="btn bs log-tool" id="btnLogCopy" type="button">${icon('copy')}<span>Salin</span></button>
        <button class="btn bs log-tool log-font-btn" id="btnLogFontDown" type="button" aria-label="Perkecil font log">A−</button>
        <button class="btn bs log-tool log-font-btn" id="btnLogFontUp" type="button" aria-label="Perbesar font log">A+</button>
        <button class="btn bs log-tool" id="btnLogFocus" type="button" aria-pressed="${logFocus}">${icon(logFocus ? 'minimize' : 'maximize')}<span>${logFocus ? 'Keluar fokus' : 'Fokus QR'}</span></button>
        <span class="log-meta" id="logMeta" aria-live="polite"></span>
      </div>
      <div class="log" role="log" aria-label="Output konsol" id="logBox">
        ${logEntries.map(logLine).join('')}
        <p><span class="cur"></span></p>
      </div>
      ${warn}
      <form class="cmd" id="cmdForm" autocomplete="off"><span>$</span><input placeholder="Ketik perintah lalu tekan Enter…" aria-label="Perintah konsol" id="cmdInput"${disabled ? ' disabled' : ''}><button class="btn bs" type="submit" aria-label="Kirim perintah"${disabled ? ' disabled' : ''}>${icon('send')}</button></form>`;
  }

  function refreshLogMeta() {
    const meta = root.querySelector('#logMeta');
    if (!meta) return;
    const box = root.querySelector('#logBox');
    const total = box ? box.querySelectorAll('p.ln').length : logEntries.length;
    const vis = box ? box.querySelectorAll('p.ln:not(.log-hidden)').length : total;
    meta.textContent = logPaused
      ? `Jeda — ${pendingLines.length} baris baru menunggu`
      : logFilter
        ? `${vis} dari ${total} baris cocok`
        : `${total} baris`;
  }

  function applyLogFilter() {
    const box = root.querySelector('#logBox');
    if (!box) return;
    box.querySelectorAll('p.ln').forEach((p) => {
      p.classList.toggle('log-hidden', !!logFilter && !p.textContent.toLowerCase().includes(logFilter));
    });
    refreshLogMeta();
  }

  async function refreshDepStatus() {
    try {
      const st = await api(`/api/apps/${current.slug}/dependencies`);
      depMissing = st.missing || [];
    } catch {
      depMissing = [];
    }
    updateHeader();
  }

  function applyLogPrefs() {
    const box = root.querySelector('#logBox');
    if (box) {
      box.classList.toggle('log-nowrap', !logWrap);
      box.classList.toggle('log-wrap', logWrap);
      box.style.fontSize = `${logFocus ? Math.min(20, logFont + 2) : logFont}px`;
    }
    const wrapBtn = root.querySelector('#btnLogWrap');
    if (wrapBtn) wrapBtn.setAttribute('aria-pressed', String(logWrap));
  }

  function setLogPaused(paused) {
    logPaused = paused;
    const btn = root.querySelector('#btnLogPause');
    if (btn) {
      btn.setAttribute('aria-pressed', String(paused));
      btn.innerHTML = `${icon(paused ? 'play' : 'pause')}<span>${paused ? 'Lanjut' : 'Jeda'}</span>`;
    }
    if (!paused && pendingLines.length) {
      const toInsert = pendingLines;
      pendingLines = [];
      insertLogLines(toInsert);
      const box = root.querySelector('#logBox');
      if (box) box.scrollTop = box.scrollHeight;
    }
    refreshLogMeta();
  }

  function onViewportResize() {
    if (logFocus) {
      const card = root.querySelector('.card.term');
      if (card && window.visualViewport) card.style.height = `${window.visualViewport.height}px`;
    }
    // Saat keyboard naik/turun, jaga input konsol tetap terlihat di viewport visual.
    const cmd = root.querySelector('#cmdInput');
    if (cmd && document.activeElement === cmd && window.matchMedia('(max-width: 860px)').matches) {
      try { cmd.scrollIntoView({ block: 'end' }); } catch {}
    }
  }

  function setLogFocus(on) {
    logFocus = on;
    const card = root.querySelector('.card.term');
    if (card) {
      card.classList.toggle('log-full', on);
      card.style.height = on && window.visualViewport ? `${window.visualViewport.height}px` : '';
    }
    document.body.classList.toggle('log-full-open', on);
    const btn = root.querySelector('#btnLogFocus');
    if (btn) {
      btn.setAttribute('aria-pressed', String(on));
      btn.innerHTML = `${icon(on ? 'minimize' : 'maximize')}<span>${on ? 'Keluar fokus' : 'Fokus QR'}</span>`;
    }
    applyLogPrefs();
    if (on) {
      const box = root.querySelector('#logBox');
      if (box) box.scrollTop = box.scrollHeight;
    }
  }

  function onConsoleKeydown(e) {
    if (e.key === 'Escape' && logFocus) setLogFocus(false);
  }

  function bindLogControls() {
    const filterInput = root.querySelector('#logFilter');
    filterInput?.addEventListener('input', (e) => {
      logFilter = e.target.value.trim().toLowerCase();
      applyLogFilter();
    });
    root.querySelector('#btnLogPause')?.addEventListener('click', () => setLogPaused(!logPaused));
    root.querySelector('#btnLogWrap')?.addEventListener('click', () => {
      logWrap = !logWrap;
      applyLogPrefs();
    });
    root.querySelector('#btnLogCopy')?.addEventListener('click', () => {
      const box = root.querySelector('#logBox');
      const lines = box
        ? [...box.querySelectorAll('p.ln:not(.log-hidden)')].map((p) => p.textContent.trim())
        : [];
      if (lines.length) copyText(lines.join('\n'));
    });
    root.querySelector('#btnLogFontDown')?.addEventListener('click', () => {
      logFont = Math.max(10, logFont - 1);
      applyLogPrefs();
    });
    root.querySelector('#btnLogFontUp')?.addEventListener('click', () => {
      logFont = Math.min(18, logFont + 1);
      applyLogPrefs();
    });
    root.querySelector('#btnLogFocus')?.addEventListener('click', () => setLogFocus(!logFocus));
    document.addEventListener('keydown', onConsoleKeydown);
    window.visualViewport?.addEventListener('resize', onViewportResize);
  }

  function chartSeries() {
    const memLimit = Number(current.mem_limit) || 0;
    const diskLimit = Number(current.disk_limit) || 0;
    const cpuQuota = Number(current.cpu_limit) || 0;
    return [
      { values: history.map((h) => (cpuQuota > 0 ? ((h.cpu || 0) / cpuQuota) * 100 : h.cpu || 0)), color: '#504B38' },
      { values: history.map((h) => (memLimit > 0 ? Math.min(100, ((h.mem || 0) / 1048576 / memLimit) * 100) : 0)), color: '#B9B28A' },
      { values: history.map((h) => (diskLimit > 0 ? Math.min(100, ((h.disk || 0) / 1048576 / diskLimit) * 100) : 0)), color: '#8A8B5C' },
    ];
  }

  function grafikTabHtml() {
    return `<div style="padding:16px 18px 22px">
      <div class="legend"><span><i></i>CPU (% kuota)</span><span><i class="alt"></i>Memori (% kuota)</span><span><i class="disk"></i>Disk (% kuota)</span><span class="muted">150 sampel terakhir · 2 dtk</span></div>
      <div id="statChartWrap">${lineChart(chartSeries(), { max: 100 })}</div>
    </div>`;
  }

  function aktivitasTabHtml() {
    const list = data.activity || [];
    return `<div class="log" style="height:300px">
      ${
        list.length
          ? list
              .map(
                (a) => `<p class="ln"><span class="tm">${fmtTime(a.created_at)}</span> <b>${esc(a.action)}</b> <span class="src">${esc(a.detail || '')}${a.user_name ? ` · ${esc(a.user_name)}` : ''}</span></p>`
              )
              .join('')
          : '<p class="small" style="opacity:.8;margin:0">Belum ada aktivitas untuk server ini.</p>'
      }
    </div>`;
  }

  function renderTab() {
    const el = root.querySelector('#tabContent');
    if (!el) return;
    if (tab === 'konsol') el.innerHTML = konsolTabHtml();
    else if (tab === 'grafik') el.innerHTML = grafikTabHtml();
    else el.innerHTML = aktivitasTabHtml();
    root.querySelectorAll('[data-tab]').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    if (tab === 'konsol') {
      applyLogPrefs();
      applyLogFilter();
      const box = root.querySelector('#logBox');
      if (box) box.scrollTop = box.scrollHeight;
      bindLogControls();
      bindCommand();
    }
  }

  function updateStatsDom() {
    const s = currentStats || {};
    const memLimit = Number(current.mem_limit) || 0;
    const diskLimit = Number(current.disk_limit) || 0;
    const cpuQuota = Number(current.cpu_limit) || 0;
    const cpu = Number(s.cpu) || 0;
    const cpuPct = cpuQuota > 0 ? Math.min(100, (cpu / cpuQuota) * 100) : Math.min(100, cpu);
    const memMb = (Number(s.mem) || 0) / 1048576;
    const diskBytes = Number(s.disk) || 0;
    const net = netValues();
    const set = (id, html) => {
      const el = root.querySelector(id);
      if (el) el.innerHTML = html;
    };
    set('#cpuVal', `${fmtCpu(cpu)}<small> / ${cpuQuotaLabel(current)}</small>`);
    set('#memVal', `${fmtMem(memMb)}<small> / ${limitLabel(memLimit)}</small>`);
    set('#diskVal', `${fmtBytes(diskBytes)}<small> / ${limitLabel(diskLimit)}</small>`);
    const netRate = fmtRate(net.rx);
    const [netNum, netUnit] = netRate.split(' ');
    set('#netVal', `${netNum} <small>${netUnit} masuk</small>`);
    set('#netSub', `${fmtRate(net.tx)} keluar · total ${fmtBytes(net.total)}`);
    const cpuBar = root.querySelector('#cpuBar');
    if (cpuBar) cpuBar.style.width = `${cpuPct}%`;
    const memBar = root.querySelector('#memBar');
    if (memBar) memBar.style.width = `${memLimit > 0 ? Math.min(100, (memMb / memLimit) * 100) : 0}%`;
    const diskBar = root.querySelector('#diskBar');
    if (diskBar) diskBar.style.width = `${diskLimit > 0 ? Math.min(100, (diskBytes / (diskLimit * 1048576)) * 100) : 0}%`;
    set('#cpuSpark', sparkline(history.map((h) => h.cpu || 0), { min: 0 }));
    set('#memSpark', sparkline(history.map((h) => (h.mem || 0) / 1048576), { min: 0 }));
    set('#diskSpark', sparkline(history.map((h) => (h.disk !== undefined ? h.disk : diskBytes) / 1048576), { min: 0 }));
    set('#netSpark', sparkline(netHistory, { min: 0 }));
    const cabMeta = root.querySelector('#cabMeta');
    if (cabMeta) cabMeta.textContent = `${statusMeta(current.status)[1]} · CPU ${fmtCpu(cpu)} · ${fmtMem(memMb)}`;
    const note = root.querySelector('#statNote');
    if (note) {
      note.textContent =
        current.status === 'running' || current.status === 'starting'
          ? 'Live · diperbarui tiap 2 detik'
          : 'Server berhenti — grafik idle';
    }
    if (tab === 'grafik') {
      const svg = root.querySelector('#statChartWrap .chart');
      if (svg) updateLineChart(svg, chartSeries(), { max: 100 });
    }
  }

  function updateHeader() {
    if (!current) return;
    const [stCls, stLabel] = statusMeta(current.status);
    const pill = root.querySelector('#statusPill');
    if (pill) {
      pill.className = stCls;
      pill.innerHTML = `<i></i>${stLabel}`;
    }
    const banner = root.querySelector('#installBanner');
    if (banner) banner.hidden = !installing;
    updateInstallElapsed();
    const running = current.status === 'running' || current.status === 'starting';
    const setDisabled = (id, disabled) => {
      const el = root.querySelector(id);
      if (el) el.disabled = disabled;
    };
    setDisabled('#btnStart', running || installing);
    setDisabled('#btnRestart', !running);
    setDisabled('#btnStop', !running);
    setDisabled('#btnKill', !running);
    setDisabled('#cabStart', running || installing);
    setDisabled('#cabRestart', !running);
    setDisabled('#cabStop', !running);
    setDisabled('#cabKill', !running);
    const cabDot = root.querySelector('#cabDot');
    if (cabDot) cabDot.classList.toggle('off', !running);
    const cabMeta = root.querySelector('#cabMeta');
    if (cabMeta) cabMeta.textContent = `${stLabel} · CPU ${fmtCpu(currentStats.cpu)} · ${fmtMem((Number(currentStats.mem) || 0) / 1048576)}`;
    const startLabel = installing
      ? 'Menginstall…'
      : depMissing.length
        ? `Start (perlu ${depMissing.length} dep.)`
        : 'Start';
    const bs = root.querySelector('#btnStart');
    if (bs) {
      bs.textContent = startLabel;
      bs.title = installing
        ? 'Dependensi sedang dipasang — tunggu sampai selesai.'
        : depMissing.length
          ? `Dependensi belum terinstall: ${depMissing.join(', ')}`
          : '';
    }
    const cabStart = root.querySelector('#cabStart');
    if (cabStart) cabStart.textContent = installing ? 'Menginstall…' : depMissing.length ? 'Perlu install' : 'Start';
    updateUptime();
  }

  function updateInstallElapsed() {
    const el = root.querySelector('#installElapsed');
    if (!el) return;
    if (!installing) {
      el.textContent = '';
      return;
    }
    const start = installStartedAt || Date.now();
    const secs = Math.max(0, Math.round((Date.now() - start) / 1000));
    el.textContent = secs < 60 ? `${secs} dtk` : `${Math.floor(secs / 60)} mnt ${secs % 60} dtk`;
  }

  function updateUptime() {
    const el = root.querySelector('#uptimeText');
    if (!el) return;
    if (current.status === 'running' || current.status === 'starting') {
      const uptime = uptimeBase + (Date.now() - uptimeAt);
      el.textContent = `Uptime ${fmtUptime(uptime)}`;
    } else {
      el.textContent = current.status === 'crashed' ? 'Berhenti tak terduga' : 'Berhenti';
    }
  }

  function insertLogLines(lines) {
    const box = root.querySelector('#logBox');
    if (!box) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
    for (const line of lines) {
      const tpl = document.createElement('div');
      tpl.innerHTML = logLine(line);
      const node = tpl.firstElementChild;
      if (logFilter && !node.textContent.toLowerCase().includes(logFilter)) node.classList.add('log-hidden');
      const cursor = box.querySelector('p:last-child .cur');
      if (cursor) box.insertBefore(node, cursor.parentElement);
      else box.appendChild(node);
    }
    if (logEntries.length > 1200) {
      logEntries = logEntries.slice(-1200);
      const paras = box.querySelectorAll('p.ln');
      for (let i = 0; i < paras.length - 1200; i += 1) paras[i].remove();
    }
    if (nearBottom) box.scrollTop = box.scrollHeight;
    refreshLogMeta();
    if (lines.some((l) => /\[npm\] Selesai dengan kode/.test(String(l?.text ?? l ?? '')))) refreshDepStatus();
  }

  function appendLogs(lines) {
    for (const line of lines) logEntries.push(line);
    if (logEntries.length > 1200) logEntries = logEntries.slice(-1200);
    if (tab !== 'konsol') return;
    if (logPaused) {
      pendingLines.push(...lines);
      if (pendingLines.length > 2000) pendingLines = pendingLines.slice(-2000);
      refreshLogMeta();
      return;
    }
    insertLogLines(lines);
  }

  function bindCommand() {
    const form = root.querySelector('#cmdForm');
    const input = root.querySelector('#cmdInput');
    if (!form || !input) return;
    const historyCmds = [];
    let idx = -1;
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const line = input.value.trim();
      if (!line) return;
      historyCmds.push(line);
      idx = historyCmds.length;
      // Jangan kosongkan input sebelum request selesai — biarkan pengguna melihat apa yang diketik jika gagal.
      try {
        await api(`/api/apps/${current.slug}/input`, { method: 'POST', body: { line } });
        // Hanya kosongkan input saat berhasil.
        input.value = '';
        // Tampilkan perintah yang dikirim di log konsol sebagai umpan balik segera.
        appendLogs([`$ ${line}`]);
      } catch (err) {
        toast(err.message || 'Gagal mengirim perintah.', 'err');
      }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') {
        if (!historyCmds.length) return;
        e.preventDefault();
        idx = Math.max(0, idx - 1);
        input.value = historyCmds[idx] || '';
      } else if (e.key === 'ArrowDown') {
        if (!historyCmds.length) return;
        e.preventDefault();
        idx = Math.min(historyCmds.length, idx + 1);
        input.value = historyCmds[idx] || '';
      }
    });
    input.addEventListener('focus', () => {
      // Di mobile, gulir input ke atas keyboard setelah keyboard selesai naik.
      if (window.matchMedia('(max-width: 860px)').matches) {
        setTimeout(() => {
          try { input.scrollIntoView({ block: 'end' }); } catch {}
        }, 350);
      }
    });
    // Jangan autofocus di mobile/touch: focus() programatik membuka keyboard
    // virtual dan memicu handler focus di atas (scrollIntoView), sehingga
    // halaman otomatis meloncat ke konsol saat halaman dibuka. Desktop tetap
    // autofocus agar bisa langsung mengetik; di mobile pengguna mengetuk
    // inputnya sendiri bila ingin memakai keyboard.
    const isTouchViewport =
      window.matchMedia('(max-width: 860px)').matches || window.matchMedia('(pointer: coarse)').matches;
    if (!isTouchViewport) input.focus();
  }

  function bindStatic() {
    root.querySelectorAll('[data-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (tab === btn.dataset.tab) return;
        tab = btn.dataset.tab;
        if (tab !== 'konsol') setLogFocus(false);
        renderTab();
        updateStatsDom();
      });
    });
    root.querySelector('#btnDownloadLog')?.addEventListener('click', () => {
      window.location.href = `/api/apps/${current.slug}/logs/download`;
    });
    const suggestInstallDeps = (missing) =>
      new Promise((resolve) => {
        let settled = false;
        const done = (v) => {
          if (!settled) {
            settled = true;
            resolve(v);
          }
        };
        const list = (missing && missing.length ? missing : ['(dependensi proyek)']).map(esc).join('<br>');
        modal({
          title: 'Dependensi belum terinstall',
          body: `<p style="margin:0 0 10px;font-size:14px;line-height:1.6">Aplikasi membutuhkan dependensi berikut yang belum terinstall:</p><div class="mono-box">${list}</div><p class="tiny muted" style="margin:10px 0 0">Panel menunda start agar aplikasi tidak crash berulang. Install sekarang, atau mulai juga secara paksa bila Anda yakin dependensi tidak diperlukan.</p>`,
          footer: [
            { label: 'Batal', onClick: () => done('cancel') },
            { label: 'Mulai juga', onClick: () => done('force') },
            { label: 'Install saja', onClick: () => done('install') },
            { label: 'Install & Mulai', cls: 'dk', onClick: () => done('install-start') },
            { label: 'Install Ulang Bersih & Mulai', onClick: () => done('clean-start') },
          ],
          onClose: () => done('cancel'),
        });
      });

    // Mengembalikan true | 'incomplete' | false.
    // 'incomplete' = npm selesai kode 0 tetapi dependensi masih kosong
    // (lockfile rusak dari install yang pernah gagal di tengah).
    const waitForDeps = async (clean = false) => {
      try {
        const started = await api(`/api/apps/${current.slug}/install`, { method: 'POST', body: clean ? { clean: true } : {} });
        if (started?.alreadyRunning) {
          toast('Instalasi sudah berjalan — menunggu yang itu selesai…', 'ok');
        } else {
          toast(clean ? 'Install ulang bersih dimulai… pantau progres di Konsol.' : 'Menginstall dependensi… pantau progres di Konsol.', 'ok');
        }
      } catch (err) {
        toast(err.message, 'err');
        return false;
      }
      const npmDone = () =>
        logEntries.filter((l) => /\[npm\] Selesai dengan kode/.test(String(l?.text ?? l ?? '')));
      const baseDone = npmDone().length;
      const deadline = Date.now() + 600000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        let st = null;
        try {
          st = await api(`/api/apps/${current.slug}/dependencies`);
          if (st.installed) return true;
        } catch {}
        const dones = npmDone();
        if (dones.length > baseDone) {
          const last = String(dones[dones.length - 1]?.text ?? dones[dones.length - 1] ?? '');
          const code = (last.match(/kode (\d+)/) || [])[1];
          if (code && code !== '0') {
            toast('Instalasi dependensi gagal (npm keluar kode ' + code + '). Periksa log Konsol.', 'err');
            return false;
          }
          if (code === '0' && st && !st.installed) {
            toast(`Instalasi tampak selesai tetapi masih kosong: ${(st.missing || []).join(', ')}`, 'err');
            return 'incomplete';
          }
        }
      }
      toast('Instalasi belum selesai dalam 10 menit. Periksa log Konsol — instalasi mungkin masih berjalan di latar belakang.', 'err');
      return false;
    };

    const act = async (action) => {
      try {
        await api(`/api/apps/${current.slug}/${action}`, { method: 'POST', body: {} });
        toast(action === 'kill' ? 'Proses dimatikan paksa' : `Perintah ${action} dikirim`, 'ok');
      } catch (err) {
        if (err.code === 'DEPENDENCIES_MISSING' && (action === 'start' || action === 'restart')) {
          const choice = await suggestInstallDeps(err.missing || []);
          if (choice === 'force') {
            try {
              await api(`/api/apps/${current.slug}/${action}`, { method: 'POST', body: { force: true } });
              toast('Aplikasi dimulai tanpa dependensi (dipaksa)', 'ok');
            } catch (e2) {
              toast(e2.message, 'err');
            }
          } else if (choice === 'install' || choice === 'install-start' || choice === 'clean-start') {
            let ok = await waitForDeps(choice === 'clean-start');
            if (ok === 'incomplete' && choice !== 'clean-start') {
              const redo = await confirmDialog(
                'Instalasi selesai tetapi sebagian dependensi masih kosong — biasanya karena lockfile rusak dari install sebelumnya yang gagal di tengah. Install ulang bersih akan menghapus node_modules dan package-lock.json lalu memasang semuanya dari nol. Lanjutkan?',
                { title: 'Dependensi belum lengkap', okLabel: 'Install Ulang Bersih' }
              );
              if (redo) ok = await waitForDeps(true);
            }
            if (ok === true && choice !== 'install') {
              try {
                await api(`/api/apps/${current.slug}/${action}`, { method: 'POST', body: {} });
                toast(`Perintah ${action} dikirim`, 'ok');
              } catch (e2) {
                toast(e2.code === 'DEPENDENCIES_MISSING' ? 'Dependensi masih belum lengkap. Coba install ulang sebentar lagi.' : e2.message, 'err');
              }
            }
          }
          return;
        }
        toast(err.message, 'err');
      }
    };
    root.querySelector('#btnTerminal')?.addEventListener('click', () => navigate('#/terminal'));
    // Bar aksi lengket mendelegasikan ke tombol utama yang sama (termasuk konfirmasi Kill).
    root.querySelector('#cabTerminal')?.addEventListener('click', () => navigate('#/terminal'));
    root.querySelector('#cabStart')?.addEventListener('click', () => root.querySelector('#btnStart')?.click());
    root.querySelector('#cabRestart')?.addEventListener('click', () => root.querySelector('#btnRestart')?.click());
    root.querySelector('#cabStop')?.addEventListener('click', () => root.querySelector('#btnStop')?.click());
    root.querySelector('#cabKill')?.addEventListener('click', () => root.querySelector('#btnKill')?.click());
    root.querySelector('#btnStart')?.addEventListener('click', () => act('start'));
    root.querySelector('#btnStop')?.addEventListener('click', () => act('stop'));
    root.querySelector('#btnRestart')?.addEventListener('click', () => act('restart'));
    root.querySelector('#btnKill')?.addEventListener('click', async () => {
      const ok = await confirmDialog('Matikan proses secara paksa? Data yang belum tersimpan bisa hilang.', {
        title: 'Kill proses',
        danger: true,
        okLabel: 'Kill',
      });
      if (ok) act('kill');
    });
    root.querySelector('#btnCopyAddress')?.addEventListener('click', () => {
      const url = current.public_url || `http://${current.address}`;
      copyText(url);
    });
    root.querySelector('#btnNewFile')?.addEventListener('click', createEntry);
    root.querySelector('#btnUpload')?.addEventListener('click', uploadFiles);
    root.querySelector('#btnNewBackup')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Membuat…';
      try {
        await api(`/api/apps/${current.slug}/backups`, { method: 'POST', body: {} });
        toast('Backup dibuat', 'ok');
        await reload();
      } catch (err) {
        toast(err.message, 'err');
        btn.disabled = false;
        btn.textContent = 'Backup baru';
      }
    });
    root.querySelector('#btnManageSchedules')?.addEventListener('click', () => navigate('#/jadwal'));

    // file rows
    root.querySelectorAll('#fileList [data-path]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        if (a.dataset.type === 'dir') state.pendingDir = a.dataset.path;
        else state.pendingFile = a.dataset.path;
        navigate('#/file');
      });
    });

    // backup restore
    root.querySelectorAll('[data-restore]').forEach((b) => {
      b.addEventListener('click', async () => {
        const ok = await confirmDialog('Pulihkan backup ini? Folder aplikasi saat ini akan diganti.', {
          title: 'Restore backup',
          danger: true,
          okLabel: 'Restore',
        });
        if (!ok) return;
        try {
          await api(`/api/backups/${b.dataset.restore}/restore`, { method: 'POST', body: {} });
          toast('Backup dipulihkan', 'ok');
          await reload();
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });

    // schedule toggles
    root.querySelectorAll('[data-sched]').forEach((b) => {
      b.addEventListener('click', async () => {
        const enabled = !b.classList.contains('on');
        try {
          await api(`/api/schedules/${b.dataset.sched}`, { method: 'PATCH', body: { enabled } });
          b.classList.toggle('on', enabled);
          b.setAttribute('aria-checked', enabled ? 'true' : 'false');
          toast(enabled ? 'Jadwal diaktifkan' : 'Jadwal dinonaktifkan', 'ok');
        } catch (err) {
          toast(err.message, 'err');
        }
      });
    });

    // startup auto-save
    const save = async (patch, message = 'Tersimpan') => {
      try {
        const res = await api(`/api/apps/${current.slug}`, { method: 'PATCH', body: patch });
        current = res.app;
        Object.assign(state.apps.find((a) => a.slug === current.slug) || {}, res.app);
        updateHeader();
        if (message) toast(message, 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    };
    root.querySelector('#setMain')?.addEventListener('change', (e) => save({ main_file: e.target.value }));
    root.querySelector('#setPm')?.addEventListener('change', (e) => save({ package_manager: e.target.value }));
    root.querySelector('#setNode')?.addEventListener('change', async (e) => {
      await save({ node_version: e.target.value }, `Node.js ${e.target.value} dipilih`);
      api(`/api/runtimes/${e.target.value}/install`, { method: 'POST', body: {} }).catch(() => {});
    });
    root.querySelector('#setRestart')?.addEventListener('click', (e) => {
      const b = e.currentTarget;
      const enabled = !b.classList.contains('on');
      b.classList.toggle('on', enabled);
      b.setAttribute('aria-checked', enabled ? 'true' : 'false');
      save({ auto_restart: enabled }, enabled ? 'Restart otomatis aktif' : 'Restart otomatis nonaktif');
    });
  }

  async function createEntry() {
    const values = await formModal({
      title: 'File baru',
      fields: [
        { name: 'name', label: 'Nama', placeholder: 'contoh: config.js', required: true },
        { name: 'kind', label: 'Jenis', type: 'select', value: 'file', options: [
          { value: 'file', label: 'File' },
          { value: 'dir', label: 'Folder' },
        ] },
      ],
      submitLabel: 'Buat',
      onSubmit: async (v) => {
        const name = v.name.trim().replace(/^\/+/, '');
        if (!name) throw new Error('Nama wajib diisi');
        if (v.kind === 'dir') {
          await api(`/api/apps/${current.slug}/files/mkdir`, { method: 'POST', body: { path: name } });
        } else {
          await api(`/api/apps/${current.slug}/files`, { method: 'PUT', body: { path: name, content: '' } });
        }
        return name;
      },
    });
    if (values) {
      toast(values.kind === 'dir' ? 'Folder dibuat' : 'File dibuat', 'ok');
      state.pendingFile = values.kind === 'dir' ? undefined : values.name;
      state.pendingDir = undefined;
      navigate('#/file');
    }
  }

  function uploadFiles() {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.addEventListener('change', async () => {
      if (!input.files?.length) return;
      const fd = new FormData();
      for (const f of input.files) fd.append('file', f, f.name);
      try {
        const res = await fetch(`/api/apps/${current.slug}/files/upload?path=`, {
          method: 'POST',
          headers: { 'x-csrf-token': state.csrf },
          body: fd,
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Upload gagal');
        toast(`${input.files.length} file diunggah`, 'ok');
        await reload();
      } catch (err) {
        toast(err.message, 'err');
      }
    });
    input.click();
  }

  async function reload() {
    try {
      const [fresh, freshLogs] = await Promise.all([
        api(`/api/apps/${encodeURIComponent(current.slug)}`),
        api(`/api/apps/${encodeURIComponent(current.slug)}/logs?limit=900`),
      ]);
      data = fresh;
      current = fresh.app;
      installing = !!current.installing;
      installStartedAt = Number(current.install_started_at) || null;
      logEntries = (freshLogs.lines || []).slice(-900);
      currentStats = (fresh.stats?.apps || {})[current.slug] || currentStats;
      history = (fresh.stats?.history || {})[current.slug] || history;
      uptimeBase = currentStats.uptime || 0;
      uptimeAt = Date.now();
      render();
    } catch (err) {
      toast(err.message, 'err');
      navigate('#/konsol');
    }
  }

  function render() {
    root.innerHTML = shellHtml();
    renderTab();
    bindStatic();
    updateStatsDom();
    updateHeader();
  }

  render();
  refreshDepStatus();

  const offWS = onWS((msg) => {
    if (msg.type === 'log' && msg.slug === current.slug) {
      appendLogs(msg.lines || []);
    } else if (msg.type === 'app-status' && msg.app?.slug === current.slug) {
      current.status = msg.app.status;
      current.pid = msg.app.pid;
      if (msg.app.status === 'running') {
        current.running = true;
        uptimeBase = Math.max(0, Date.now() - (msg.app.startedAt || Date.now()));
        uptimeAt = Date.now();
      } else {
        current.running = false;
      }
      updateHeader();
      updateStatsDom();
      if (tab === 'konsol') renderTab();
      if (msg.app.status === 'crashed') {
        root.querySelector('#fileList');
      }
    } else if (msg.type === 'app-install' && msg.slug === current.slug) {
      installing = !!msg.installing;
      installStartedAt = msg.startedAt || (installing ? Date.now() : null);
      current.installing = installing;
      current.install_started_at = installStartedAt;
      updateHeader();
      if (!installing) refreshDepStatus();
    } else if (msg.type === 'stats') {
      const entry = msg.apps?.[current.slug];
      if (entry) {
        currentStats = entry;
        if (entry.uptime !== undefined) {
          uptimeBase = entry.uptime;
          uptimeAt = Date.now();
        }
        if (msg.host) {
          netHistory.push(msg.host.rxRate || 0);
          if (netHistory.length > 150) netHistory.shift();
          data.stats = { ...(data.stats || {}), host: msg.host };
        }
        if (msg.sample?.[current.slug]) {
          history.push(msg.sample[current.slug]);
          if (history.length > 150) history.shift();
        }
        updateStatsDom();
        updateUptime();
      }
    } else if (msg.type === 'tunnel') {
      current.public_url = msg.tunnel.url ? `${msg.tunnel.url}/s/${current.slug}/` : '';
      const sub = root.querySelector('#appSub');
      if (sub) {
        sub.innerHTML = `${esc(current.template_short)} · ${esc(machineAddress(current))} · <span id="uptimeText">${current.status === 'running' ? `Uptime ${fmtUptime(currentStats.uptime)}` : 'Berhenti'}</span>`;
      }
    } else if (msg.type === 'apps-changed') {
      refreshApps().then(() => {
        if (!state.apps.some((a) => a.slug === current.slug)) navigate('#/konsol');
      }).catch(() => {});
    }
  });

  const tick = setInterval(() => {
    updateUptime();
    updateInstallElapsed();
  }, 1000);

  return () => {
    clearInterval(tick);
    offWS();
    document.removeEventListener('keydown', onConsoleKeydown);
    window.visualViewport?.removeEventListener('resize', onViewportResize);
    document.body.classList.remove('log-full-open');
  };
}

async function renderOnboarding(root) {
  let templates = TEMPLATE_FALLBACK;
  let versions = state.versions || [];
  try {
    const data = await api('/api/templates');
    if (data.templates?.length) templates = data.templates;
    versions = data.versions || versions;
  } catch {}
  const cards = templates
    .slice(0, 4)
    .map(
      (t) => `<button class="tpl" data-tpl="${esc(t.id)}">
        <span class="ico">${icon(t.id === 'express-api' ? 'api' : t.id === 'discord-bot' ? 'bot' : t.id === 'telegram-bot' ? 'send' : 'node', 'width:20px;height:20px')}</span>
        <b>${esc(t.short)}</b><small>${esc(t.description)}</small>
      </button>`
    )
    .join('');
  const isOperator = state.user?.role !== 'admin';
  root.innerHTML = `
    <section class="pagehead">
      <div>
        <div class="t"><h1>${isOperator ? 'Belum ada server untuk akun ini' : 'Mulai dengan server pertama'}</h1><span class="st"><i></i>Siap</span></div>
        <p>${isOperator ? 'Akun ini belum memiliki server. Server milik akun lain tidak ditampilkan di sini.' : 'Panel hosting Node.js dengan proses nyata, konsol langsung, dan akses publik lewat Cloudflare.'}</p>
      </div>
      <div class="pw"><button class="btn dk" id="onbCreate">${icon('plus')} Buat server</button></div>
    </section>
    <section class="hero">
      <div class="hero-main">
        <span class="tag on" style="align-self:flex-start;background:#F8F3D9;color:#504B38;border-color:#F8F3D9">Node.js ${esc(versions[0] || '20')}+</span>
        <h2>${isOperator ? 'Buat server pertama Anda dan jalankan bot Anda dari sini.' : 'Jalankan Node.js di mesin ini, kelola dari satu panel.'}</h2>
        <p>Setiap server berjalan sebagai proses nyata dengan port sendiri, log real-time, backup, jadwal, dan file manager — tanpa VPS tambahan.</p>
        <button class="btn dk" id="onbCreate2">${isOperator ? 'Buat server Anda' : 'Buat server pertama'} ${icon('send')}</button>
      </div>
      <div class="card" style="margin:0">
        <div class="ch"><h2>Template siap pakai</h2><span class="tiny muted">${templates.length} template</span></div>
        <div class="grid2" style="gap:10px">${cards}</div>
      </div>
    </section>
    <section class="card">
      <div class="ch"><h2>Setelah server dibuat</h2><span class="tiny muted">Semua fitur langsung aktif</span></div>
      <div class="grid3" style="gap:22px">
        <div class="steps">
          <div class="step"><span class="n">1</span><div><b>Jalankan & pantau</b><small>Start, stop, restart, kill, dan kirim perintah langsung ke stdin proses.</small></div></div>
          <div class="step"><span class="n">2</span><div><b>Kelola file & startup</b><small>Edit file, unggah aset, atur versi Node.js dan package manager.</small></div></div>
        </div>
        <div class="steps">
          <div class="step"><span class="n">3</span><div><b>Backup & jadwal</b><small>Buat snapshot tar.gz dan otomatiskan restart, backup, atau perintah.</small></div></div>
          <div class="step"><span class="n">4</span><div><b>Buka ke publik</b><small>Bagikan lewat reverse proxy /s/nama-server/ melalui Cloudflare Quick Tunnel.</small></div></div>
        </div>
        <div class="card" style="background:#F8F3D9;margin:0">
          <div class="kvline"><span>Node tersedia</span><b>${esc(versions.join(', ') || '18, 20, 22, 24')}</b></div>
          <div class="kvline"><span>Tunnel</span><b>${state.tunnel?.status === 'running' ? 'Aktif' : 'Siap diaktifkan'}</b></div>
          <div class="kvline"><span>Data panel</span><b class="mono" style="font-size:12px">${esc(state.settings?.panel_name || 'NodePanel')}</b></div>
        </div>
      </div>
    </section>`;
  const open = (tpl) => openCreateServer(tpl ? { template: tpl } : {});
  root.querySelector('#onbCreate')?.addEventListener('click', () => open());
  root.querySelector('#onbCreate2')?.addEventListener('click', () => open());
  root.querySelectorAll('[data-tpl]').forEach((b) => {
    b.addEventListener('click', () => open(b.dataset.tpl));
  });
  return null;
}
