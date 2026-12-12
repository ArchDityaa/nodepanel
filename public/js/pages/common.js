import { state, api, activeApp, refreshApps } from '../api.js?v=2';
import { icon, esc, emptyState, toast } from '../ui.js';
import { openCreateServer } from '../create.js';

export function pageHead({ title, desc = '', pill = '', actions = '' }) {
  return `<section class="pagehead">
    <div>
      <div class="t"><h1>${esc(title)}</h1>${pill}</div>
      ${desc ? `<p>${desc}</p>` : ''}
    </div>
    ${actions ? `<div class="pw">${actions}</div>` : ''}
  </section>`;
}

export function noAppState(root, { title = 'Belum ada server', message = 'Buat server Node.js terlebih dahulu untuk membuka halaman ini.' } = {}) {
  root.innerHTML = `<section class="pagehead"><div><div class="t"><h1>${esc(title)}</h1></div><p>${esc(message)}</p></div></section>
    <section class="card">${emptyState({
      iconName: 'rocket',
      title: 'Mulai dari satu server',
      message,
      action:
        '<button class="btn dk" id="goCreate">' +
        icon('plus') +
        ' Buat server</button> <button class="btn" id="goRefresh">' +
        icon('refresh') +
        ' Muat ulang daftar server</button>',
    })}</section>`;
  root.querySelector('#goCreate')?.addEventListener('click', () => openCreateServer());
  root.querySelector('#goRefresh')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    const original = btn.innerHTML;
    btn.textContent = 'Memuat…';
    await refreshApps().catch(() => {});
    if (activeApp()) {
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    } else {
      btn.disabled = false;
      btn.innerHTML = original;
      toast('Masih belum ada server untuk akun ini.', 'err');
    }
  });
  return true;
}

export function appPill(app) {
  return `<span class="tag">${icon('hexagon')} ${esc(app.name)}</span>`;
}

export function appBadge() {
  const app = activeApp();
  return app ? appPill(app) : '';
}

export async function currentApp(root) {
  let app = activeApp();
  if (!app) {
    // Daftar di memori bisa basi (tab lama/sebelum server dibuat di tab lain);
    // muat ulang sekali sebelum menyimpulkan akun ini tidak punya server.
    await refreshApps().catch(() => {});
    app = activeApp();
  }
  if (!app) {
    noAppState(root);
    return null;
  }
  return app;
}

export function statusTag(status) {
  const map = {
    running: ['on', 'Running'],
    starting: ['idle', 'Starting'],
    stopping: ['idle', 'Stopping'],
    stopped: ['off', 'Stopped'],
    crashed: ['warn', 'Crashed'],
  };
  const [cls, label] = map[status] || ['off', status || 'Unknown'];
  return `<span class="tag ${cls}"><span class="dot${cls === 'off' ? ' off' : ''}"></span>${label}</span>`;
}

export function cronHuman(expr) {
  const map = {
    '0 4 * * *': 'Setiap hari · 04:00',
    '0 2 * * 0': 'Minggu · 02:00',
    '0 12 * * *': 'Setiap hari · 12:00',
    '*/30 * * * *': 'Setiap 30 menit',
    '0 * * * *': 'Setiap jam',
    '0 0 * * *': 'Setiap tengah malam',
    '0 3 * * 1': 'Senin · 03:00',
  };
  return map[expr] || expr;
}

export function joinPath(dir, name) {
  return dir ? `${dir}/${name}` : name;
}

export function parentPath(p) {
  if (!p) return '';
  const idx = p.lastIndexOf('/');
  return idx < 0 ? '' : p.slice(0, idx);
}

export { api, state, activeApp };
