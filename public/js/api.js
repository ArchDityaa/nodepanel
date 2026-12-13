// PENTING: semua file wajib mengimpor modul ini dengan query versi yang
// SAMA persis (saat ini ?v=2). URL berbeda = instance state berbeda di
// browser, yang membuat csrf kosong dan daftar app tidak terbagi
// (gejala: "Token CSRF tidak valid" terus + server tidak tampil).
export const state = {
  user: null,
  account: {},
  csrf: '',
  settings: {},
  tunnel: { status: 'stopped', url: '', auto: true },
  stats: { apps: {}, host: {}, history: {} },
  nodes: [],
  versions: [],
  installed: [],
  kinds: {},
  apps: [],
  activeSlug: localStorage.getItem('np.active') || '',
  page: null,
  ws: null,
  wsListeners: new Set(),
  online: false,
};

window.NP = state;

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const opts = {
    method,
    credentials: 'same-origin',
    headers: {
      ...headers,
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(state.csrf ? { 'x-csrf-token': state.csrf } : {}),
    },
  };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(path, opts);
  const type = res.headers.get('content-type') || '';
  if (res.status === 401 && !path.includes('/auth/login')) {
    window.location.href = '/login';
    throw new Error('Sesi berakhir.');
  }
  if (type.includes('application/json')) {
    const data = await res.json();
    if (!res.ok) {
      const err = new Error(data.error || `Permintaan gagal (${res.status})`);
      err.status = res.status;
      err.code = data.code || '';
      err.missing = data.missing || [];
      err.data = data;
      throw err;
    }
    return data;
  }
  if (!res.ok) throw new Error((await res.text()) || `Permintaan gagal (${res.status})`);
  return res;
}

export async function loadSession() {
  const me = await api('/api/me');
  state.user = me.user;
  state.account = me.account || {};
  state.csrf = me.csrf;
  state.settings = me.settings || {};
  state.tunnel = me.tunnel || state.tunnel;
  state.stats = me.stats || state.stats;
  state.nodes = me.nodes || [];
  state.versions = me.versions || [];
  state.installed = me.installed || [];
  state.kinds = me.kinds || {};
  window.NP = state;
  return me;
}

export async function refreshApps() {
  const data = await api('/api/apps');
  state.apps = data.apps || [];
  state.stats = data.stats || state.stats;
  state.tunnel = data.tunnel || state.tunnel;
  if (state.activeSlug && !state.apps.some((a) => a.slug === state.activeSlug)) {
    state.activeSlug = state.apps[0]?.slug || '';
    if (state.activeSlug) localStorage.setItem('np.active', state.activeSlug);
    else localStorage.removeItem('np.active');
  }
  if (!state.activeSlug && state.apps[0]) {
    state.activeSlug = state.apps[0].slug;
    localStorage.setItem('np.active', state.activeSlug);
  }
  return state.apps;
}

export function activeApp() {
  return state.apps.find((a) => a.slug === state.activeSlug) || null;
}

export function setActive(slug) {
  state.activeSlug = slug || '';
  if (slug) localStorage.setItem('np.active', slug);
  else localStorage.removeItem('np.active');
}

export function emitLocal(type, data) {
  for (const fn of state.wsListeners) {
    try {
      fn({ type, ...data });
    } catch {}
  }
}

export function connectWS() {
  if (state.ws && (state.ws.readyState === 0 || state.ws.readyState === 1)) return state.ws;
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  state.ws = ws;
  ws.addEventListener('open', () => {
    state.online = true;
  });
  ws.addEventListener('message', (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.type === 'stats') {
      state.stats.apps = { ...state.stats.apps, ...(msg.apps || {}) };
      state.stats.host = msg.host || state.stats.host;
      for (const [slug, sample] of Object.entries(msg.sample || {})) {
        const h = state.stats.history[slug] || (state.stats.history[slug] = []);
        h.push(sample);
        if (h.length > 150) h.splice(0, h.length - 150);
      }
    }
    if (msg.type === 'tunnel') state.tunnel = msg.tunnel;
    if (msg.type === 'settings' && msg.settings) state.settings = msg.settings;
    for (const fn of state.wsListeners) {
      try {
        fn(msg);
      } catch (err) {
        console.error(err);
      }
    }
  });
  const reconnect = () => {
    state.online = false;
    if (state.ws === ws) state.ws = null;
    setTimeout(() => {
      if (!document.hidden) connectWS();
    }, 1600);
  };
  ws.addEventListener('close', reconnect);
  ws.addEventListener('error', () => {
    try {
      ws.close();
    } catch {}
  });
  return ws;
}

export function onWS(fn) {
  state.wsListeners.add(fn);
  return () => state.wsListeners.delete(fn);
}

export function sendWS(obj) {
  try {
    if (state.ws && state.ws.readyState === 1) state.ws.send(JSON.stringify(obj));
  } catch {}
}

export function navigate(path) {
  if (location.hash === path) {
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  } else {
    location.hash = path;
  }
}

export function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '') || 'beranda';
  const [page, ...rest] = raw.split('/');
  return { page: page || 'beranda', rest };
}

export function download(url) {
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
