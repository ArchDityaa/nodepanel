'use strict';
const httpProxy = require('http-proxy');

function createProxy({ db, auth }) {
  const proxy = httpProxy.createProxyServer({ xfwd: true, ws: true, changeOrigin: false });
  proxy.on('error', (err, req, res) => {
    if (res && res.writeHead && !res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
      res.end(
        `<!doctype html><meta charset="utf-8"><title>502 · NodePanel</title>` +
          `<body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#F8F3D9;color:#504B38;font-family:Inter,system-ui,sans-serif">` +
          `<div style="text-align:center;max-width:480px;padding:32px;border:1px solid #B9B28A;background:#EBE5C2;border-radius:14px">` +
          `<h1 style="font-family:'Space Grotesk',Inter,sans-serif;margin:0 0 8px">Aplikasi tidak merespons</h1>` +
          `<p style="margin:0;color:#5F5A45">Pastikan server berjalan dan mendengarkan di port yang benar.</p>` +
          `<p style="font:12px 'JetBrains Mono',monospace;color:#5F5A45">${String(err.message).replace(/</g, '&lt;')}</p>` +
          `</div></body>`
      );
    } else if (res && res.destroy) {
      res.destroy();
    }
  });

  // Tulis ulang redirect absolut dari aplikasi agar tetap berada di bawah /s/<slug>/.
  proxy.on('proxyRes', (proxyRes, req) => {
    const slug = req._npSlug;
    const loc = proxyRes.headers.location;
    if (!slug || !loc) return;
    if (loc.startsWith('/') && !loc.startsWith('/s/')) {
      proxyRes.headers.location = `/s/${slug}${loc}`;
    }
  });

  function findApp(slug) {
    return db.prepare('SELECT * FROM apps WHERE slug = ?').get(slug);
  }

  function canProxy(user, app) {
    if (app.public) return true;
    return !!(user && (user.role === 'admin' || app.owner_id === user.id));
  }

  function middleware(req, res, next) {
    if (!req.path.startsWith('/s/')) return next();
    const parts = req.path.split('/').filter(Boolean); // ['s', slug, ...rest]
    const slug = parts[1];
    const app = slug ? findApp(slug) : null;
    if (!app) return next();
    if (!canProxy(req.user, app)) {
      res.status(401).send('<meta charset="utf-8"><body style="font-family:system-ui">Butuh login NodePanel.</body>');
      return;
    }
    const prefix = `/s/${slug}`;
    if (req.path === prefix) return res.redirect(`${prefix}/`);
    const rest = req.url.slice(prefix.length) || '/';
    req._npSlug = slug;
    req.url = rest.startsWith('/') ? rest : `/${rest}`;
    proxy.web(req, res, { target: `http://127.0.0.1:${app.port}` });
  }

  function upgrade(req, socket, head) {
    const url = req.url || '';
    const match = /^\/s\/([^/?#]+)(\/.*)?$/.exec(url);
    if (!match) return false;
    const app = findApp(decodeURIComponent(match[1]));
    if (!app || !canProxy(auth.sessionUser(req), app)) {
      if (app) socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return true;
    }
    req.url = match[2] || '/';
    proxy.ws(req, socket, head, { target: `ws://127.0.0.1:${app.port}` });
    return true;
  }

  return { middleware, upgrade };
}

module.exports = { createProxy };
