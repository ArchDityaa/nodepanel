const SVG_OPEN = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true" focusable="false">';

export const ICONS = {
  brand: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 8v8M8.5 10l7 4"/>',
  terminal: '<path d="M4 17l6-6-6-6M12 19h8"/>',
  folder: '<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>',
  file: '<path d="M6 3h8l5 5v13H6zM14 3v5h5"/>',
  database: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 3-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 010 7M18 14c2.2.6 3.5 2.6 3.5 6"/>',
  backup: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10h14V9M10 13h4"/>',
  network: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M12 7.5v4M12 11.5H5v5M12 11.5h7v5"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  servers: '<rect x="3" y="4" width="18" height="6" rx="1.5"/><rect x="3" y="14" width="18" height="6" rx="1.5"/><path d="M7 7h.01M7 17h.01"/>',
  hexagon: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/>',
  node: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 8v8M8.5 10l7 4"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  bell: '<path d="M6 17V11a6 6 0 1112 0v6l2 2H4zM10 21h4"/>',
  logout: '<path d="M9 4H5a1 1 0 00-1 1v14a1 1 0 001 1h4M16 8l4 4-4 4M20 12H9"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
  memory: '<rect x="3" y="7" width="18" height="10" rx="1.5"/><path d="M7 11v2M11 11v2M15 11v2M7 17v3M17 17v3"/>',
  disk: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6"/>',
  arrows: '<path d="M7 4v14M3 14l4 4 4-4M17 20V6M13 10l4-4 4 4"/>',
  download: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 13l5-5 5 5M5 4h14"/>',
  send: '<path d="M4 12l16-8-6 16-3-7z"/>',
  chevron: '<path d="M6 9l6 6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
  edit: '<path d="M4 20h4L20 8l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  refresh: '<path d="M20 5v6h-6M4 19v-6h6"/><path d="M19 11a7 7 0 00-12-4L4 11M5 13a7 7 0 0012 4l3-4"/>',
  lock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 018 0v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 017.5-2"/>',
  restore: '<path d="M3 12a9 9 0 109-9 9 9 0 00-7.4 3.8M3 4v5h5"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5"/>',
  maximize: '<path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/>',
  minimize: '<path d="M3 9h6V3M21 9h-6V3M3 15h6v6M21 15h-6v6"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V2h6v2M9 10h6M9 14h6M9 18h4"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>',
  power: '<path d="M12 3v9M6.5 6.5a8 8 0 1011 0"/>',
  chart: '<path d="M4 19V5M4 19h16M8 15l3-4 3 3 5-7"/>',
  activity: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
  code: '<path d="M8 6l-5 6 5 6M16 6l5 6-5 6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  link: '<path d="M10 13a5 5 0 007 0l2-2a5 5 0 00-7-7l-1 1M14 11a5 5 0 00-7 0l-2 2a5 5 0 007 7l1-1"/>',
  warning: '<path d="M12 3l10 18H2z"/><path d="M12 9v5M12 17h.01"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  home: '<path d="M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6h-6v6H4a1 1 0 01-1-1z"/>',
  dots: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  rocket: '<path d="M14 3c4 1 7 4 7 7-2 5-7 9-12 11l-3-3C8 13 9 5 14 3z"/><circle cx="14.5" cy="9.5" r="1.8"/><path d="M6 18l-3 3M3 15l3 3"/>',
  bot: '<rect x="4" y="8" width="16" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01M9 16h6M2 12h2M20 12h2"/>',
  api: '<path d="M8 4h5l5 5v11H8zM13 4v5h5"/><path d="M11 13h4M11 16h4"/>',
  archive: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v11h14V9M10 12h4M10 15h4"/>',
  clock2: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  filter: '<path d="M3 5h18l-7 8v6l-4-2v-4z"/>',
  sort: '<path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/>',
  eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 8h.01"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  wrap: '<path d="M4 6h13M4 12h10M4 18h16M14 14l4 4-4 4"/>',
};

export function icon(name, extra = '') {
  const body = ICONS[name] || ICONS.file;
  return SVG_OPEN.replace('class="i"', `class="i"${extra ? ` style="${extra}"` : ''}`) + body + '</svg>';
}

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function fmtBytes(bytes, digits = 1) {
  const n = Number(bytes) || 0;
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let v = Math.abs(n);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const text = i === 0 ? String(Math.round(v)) : v.toFixed(digits).replace('.', ',');
  return `${n < 0 ? '-' : ''}${text} ${units[i]}`;
}

export function fmtNum(n, digits = 0) {
  return Number(n || 0)
    .toFixed(digits)
    .replace('.', ',');
}

export function fmtRate(bytesPerSec) {
  const kb = (Number(bytesPerSec) || 0) / 1024;
  if (kb >= 1024) return `${(kb / 1024).toFixed(1).replace('.', ',')} MB/s`;
  if (kb >= 10) return `${Math.round(kb)} KB/s`;
  return `${kb.toFixed(1).replace('.', ',')} KB/s`;
}

export function fmtUptime(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}h ${h}j`;
  if (h > 0) return `${h}j ${m}m`;
  if (m > 0) return `${m}m ${s}d`;
  return `${s} dtk`;
}

export function timezone() {
  try {
    return window.NP?.settings?.timezone || 'Asia/Jakarta';
  } catch {
    return 'Asia/Jakarta';
  }
}

export function fmtDate(iso, opts = {}) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: opts.timeZone || timezone(),
    }).format(new Date(iso));
  } catch {
    return String(iso).slice(0, 10);
  }
}

export function fmtDateTime(iso) {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: timezone(),
    }).format(new Date(iso));
  } catch {
    return String(iso);
  }
}

export function fmtTime(iso) {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone(),
    })
      .format(new Date(iso))
      .replace(/\./g, ':');
  } catch {
    return '--:--:--';
  }
}

export function timeAgo(iso) {
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return '—';
  if (diff < 60000) return 'baru saja';
  if (diff < 3600000) return `${Math.floor(diff / 60000)} menit lalu`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} jam lalu`;
  return `${Math.floor(diff / 86400000)} hari lalu`;
}

export function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]?.toUpperCase() || '').join('') || '?';
}

export function sparkline(values, { width = 120, height = 28, min = 0, max = null } = {}) {
  const raw = values && values.length ? values.slice(-40) : [0, 0];
  // Satu titik tidak membentuk garis; duplikasi agar tetap terlihat.
  const data = raw.length === 1 ? [raw[0], raw[0]] : raw;
  const lo = Number.isFinite(min) ? min : Math.min(...data, 0);
  const hiRaw = max === null || max === undefined ? Math.max(...data, lo + 1) : Number(max);
  const hi = hiRaw > lo ? hiRaw : lo + 1;
  const span = hi - lo;
  const step = width / Math.max(1, data.length - 1);
  const points = data
    .map((value, i) => {
      const v = Math.max(lo, Math.min(hi, Number(value) || 0));
      const x = (i * step).toFixed(1);
      const y = (height - 2 - ((v - lo) / span) * (height - 4)).toFixed(1);
      return `${x},${y}`;
    })
    .join(' ');
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${points}"></polyline></svg>`;
}

function lineMax(series, max) {
  if (max !== null && max !== undefined) return Math.max(1, Number(max) || 1);
  return Math.max(...series.flatMap((s) => s.values), 1);
}

function linePoints(values, pad, w, h, max) {
  const data = values.length ? values : [0];
  const step = w / Math.max(1, data.length - 1);
  return data
    .map((value, i) => {
      const v = Math.max(0, Math.min(max, Number(value) || 0));
      return `${(pad + i * step).toFixed(1)},${(pad + h - (v / max) * h).toFixed(1)}`;
    })
    .join(' ');
}

export function lineChart(series, { width = 900, height = 280, max = null, unit = '%' } = {}) {
  const top = lineMax(series, max);
  const pad = 28;
  const w = width - pad * 2;
  const h = height - pad * 2;
  const grid = [0, 0.25, 0.5, 0.75, 1]
    .map((f) => {
      const y = pad + h * f;
      return `<line x1="${pad}" y1="${y}" x2="${width - pad}" y2="${y}" stroke="#B9B28A" stroke-width="1" stroke-dasharray="3 5" opacity=".55"/>
      <text data-level="${f}" x="${width - pad + 4}" y="${y + 4}" font-size="10" fill="#5F5A45" font-family="Inter">${Math.round(top * (1 - f))}${unit}</text>`;
    })
    .join('');
  const paths = series
    .map((s, i) => {
      return `<polyline data-series="${i}" points="${linePoints(s.values, pad, w, h, top)}" fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.dashed ? ' stroke-dasharray="4 5"' : ''}/>`;
    })
    .join('');
  return `<svg class="chart" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="Grafik penggunaan">${grid}${paths}</svg>`;
}

// Perbarui chart tanpa menggambar ulang seluruh tab (menghindari kedip).
export function updateLineChart(svg, series, { width = 900, height = 280, max = null, unit = '%' } = {}) {
  if (!svg) return;
  const top = lineMax(series, max);
  const pad = 28;
  const w = width - pad * 2;
  const h = height - pad * 2;
  svg.querySelectorAll('text[data-level]').forEach((el) => {
    const f = Number(el.dataset.level) || 0;
    el.textContent = `${Math.round(top * (1 - f))}${unit}`;
  });
  series.forEach((s, i) => {
    const el = svg.querySelector(`polyline[data-series="${i}"]`);
    if (el) el.setAttribute('points', linePoints(s.values, pad, w, h, top));
  });
}

export function toast(message, type = '') {
  let wrap = document.querySelector('.toasts');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.className = 'toasts';
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity .2s';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

export function modal({ title, body = '', footer = [], wide = false, onClose = null }) {
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.innerHTML = `
    <div class="modal${wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-h"><h2>${esc(title)}</h2><button class="ib" data-close aria-label="Tutup">${icon('x')}</button></div>
      <div class="modal-b"></div>
      <div class="modal-f"></div>
    </div>`;
  const bodyEl = back.querySelector('.modal-b');
  const footEl = back.querySelector('.modal-f');
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);
  const close = () => {
    back.remove();
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = '';
    if (onClose) onClose();
  };
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }
  document.addEventListener('keydown', onKey);
  back.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  back.addEventListener('mousedown', (e) => {
    if (e.target === back) close();
  });
  for (const item of footer) {
    const btn = document.createElement('button');
    btn.className = `btn ${item.cls || ''}`;
    btn.textContent = item.label;
    if (item.disabled) btn.disabled = true;
    btn.addEventListener('click', async () => {
      if (item.onClick) {
        const result = await item.onClick({ close, button: btn, body: bodyEl });
        if (result === false) return;
      }
      if (!item.keepOpen) close();
    });
    footEl.appendChild(btn);
  }
  if (!footer.length) footEl.style.display = 'none';
  document.body.appendChild(back);
  document.body.style.overflow = 'hidden';
  setTimeout(() => {
    const focusable = back.querySelector('input,select,textarea,button.btn');
    if (focusable) focusable.focus();
  }, 30);
  return { el: back, body: bodyEl, footer: footEl, close };
}

export function confirmDialog(message, { title = 'Konfirmasi', danger = false, okLabel = 'Lanjutkan' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal({
      title,
      body: `<p style="margin:0;font-size:14.5px;line-height:1.6">${esc(message)}</p>`,
      footer: [
        { label: 'Batal', onClick: () => { answered = true; resolve(false); } },
        {
          label: okLabel,
          cls: danger ? 'dk danger' : 'dk',
          onClick: () => { answered = true; resolve(true); },
        },
      ],
      onClose: () => { if (!answered) resolve(false); },
    });
    m.el.querySelector('[data-close]').addEventListener('click', () => {});
  });
}

export function promptDialog({ title, label, value = '', placeholder = '', hint = '', type = 'text', okLabel = 'Simpan' }) {
  return new Promise((resolve) => {
    let answered = false;
    const m = modal({
      title,
      body: `<label class="fld"><span class="fl">${esc(label)}</span><input class="in" id="pd-input" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}">${hint ? `<span class="tiny muted" style="display:block;margin-top:6px">${esc(hint)}</span>` : ''}</label>`,
      footer: [
        { label: 'Batal', onClick: () => { answered = true; resolve(null); } },
        {
          label: okLabel,
          cls: 'dk',
          onClick: () => {
            const input = m.body.querySelector('#pd-input');
            answered = true;
            resolve(input.value);
          },
        },
      ],
      onClose: () => { if (!answered) resolve(null); },
    });
    const input = m.body.querySelector('#pd-input');
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        answered = true;
        resolve(input.value);
        m.close();
      }
    });
  });
}

export function formModal({ title, fields, submitLabel = 'Simpan', onSubmit, wide = false, note = '' }) {
  return new Promise((resolve) => {
    const body = document.createElement('div');
    body.innerHTML =
      fields
        .map((f) => {
          const id = `f-${f.name}`;
          if (f.type === 'select') {
            return `<label class="fld"><span class="fl">${esc(f.label)}</span><select class="in" id="${id}" name="${esc(f.name)}">${(f.options || [])
              .map((o) => `<option value="${esc(o.value)}"${String(o.value) === String(f.value) ? ' selected' : ''}>${esc(o.label)}</option>`)
              .join('')}</select>${f.hint ? `<span class="tiny muted" style="display:block;margin-top:6px">${esc(f.hint)}</span>` : ''}</label>`;
          }
          if (f.type === 'textarea') {
            return `<label class="fld"><span class="fl">${esc(f.label)}</span><textarea class="in" id="${id}" name="${esc(f.name)}" rows="${f.rows || 5}" placeholder="${esc(f.placeholder || '')}" style="${f.mono ? "font-family:'JetBrains Mono',monospace;font-size:13px" : ''}">${esc(f.value || '')}</textarea>${f.hint ? `<span class="tiny muted" style="display:block;margin-top:6px">${esc(f.hint)}</span>` : ''}</label>`;
          }
          if (f.type === 'switch' || f.type === 'checkbox') {
            return `<div class="sw" style="margin:4px 0 16px"><span>${esc(f.label)}${f.hint ? `<span class="tiny muted" style="display:block;font-weight:400;margin-top:3px">${esc(f.hint)}</span>` : ''}</span><button type="button" class="tg ${f.value ? 'on' : ''}" id="${id}-tg" data-input="${id}" role="switch" aria-checked="${f.value ? 'true' : 'false'}" aria-label="${esc(f.label)}"><i></i></button><input type="checkbox" id="${id}" name="${esc(f.name)}" ${f.value ? 'checked' : ''} hidden></div>`;
          }
          return `<label class="fld"><span class="fl">${esc(f.label)}</span><input class="in${f.mono ? ' mono' : ''}" id="${id}" name="${esc(f.name)}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}" ${f.min !== undefined ? `min="${f.min}"` : ''} ${f.max !== undefined ? `max="${f.max}"` : ''} ${f.required ? 'required' : ''}>${f.hint ? `<span class="tiny muted" style="display:block;margin-top:6px">${esc(f.hint)}</span>` : ''}</label>`;
        })
        .join('') + (note ? `<p class="tiny muted" style="margin:0">${esc(note)}</p>` : '');
    body.querySelectorAll('.tg[data-input]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = body.querySelector(`#${btn.dataset.input}`);
        const on = !btn.classList.contains('on');
        btn.classList.toggle('on', on);
        btn.setAttribute('aria-checked', on ? 'true' : 'false');
        if (input) input.checked = on;
      });
    });
    const m = modal({
      title,
      body,
      wide,
      footer: [
        { label: 'Batal', onClick: () => resolve(null) },
        {
          label: submitLabel,
          cls: 'dk',
          onClick: async ({ button }) => {
            const values = {};
            for (const f of fields) {
              const input = body.querySelector(`#f-${f.name}`);
              values[f.name] = f.type === 'switch' || f.type === 'checkbox' ? input.checked : input.value;
            }
            try {
              button.disabled = true;
              await onSubmit(values, { close: m.close, body });
              resolve(values);
            } catch (err) {
              button.disabled = false;
              toast(err.message || 'Gagal menyimpan', 'err');
              return false;
            }
          },
        },
      ],
    });
  });
}

export function copyText(text) {
  const done = () => toast('Disalin ke papan klip', 'ok');
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallback());
  } else fallback();
  function fallback() {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      done();
    } catch {
      toast('Gagal menyalin', 'err');
    }
    ta.remove();
  }
}

export function statusTag(status) {
  const map = {
    running: ['on', 'Running'],
    starting: ['on', 'Starting'],
    stopping: ['idle', 'Stopping'],
    stopped: ['off', 'Stopped'],
    crashed: ['warn', 'Crashed'],
  };
  const [cls, label] = map[status] || ['off', status || 'Unknown'];
  return `<span class="tag ${cls}"><span class="dot${cls === 'off' ? ' off' : ''}" style="${cls === 'on' || cls === 'warn' ? 'background:#F8F3D9' : ''}"></span>${label}</span>`;
}

export function emptyState({ iconName = 'rocket', title, message, action = '' }) {
  return `<div class="empty"><div class="ico">${icon(iconName, 'width:26px;height:26px')}</div><h2>${esc(title)}</h2><p>${esc(message)}</p>${action}</div>`;
}
