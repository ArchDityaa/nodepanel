'use strict';
const crypto = require('node:crypto');
const { verifyPassword, hashPassword, randomId } = require('./util');

const COOKIE = 'np_session';
const SESSION_TTL = 7 * 24 * 60 * 60 * 1000;

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isSecure(req) {
  return (
    req.secure ||
    String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim() === 'https'
  );
}

function createAuth(db) {
  const attempts = new Map();

  function sessionUser(req) {
    const sid = parseCookies(req)[COOKIE];
    if (!sid) return null;
    const row = db
      .prepare(
        'SELECT s.id AS sid, s.csrf, s.expires_at, u.id, u.username, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?'
      )
      .get(sid);
    if (!row) return null;
    if (Number(row.expires_at) < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
      return null;
    }
    return {
      csrf: row.csrf,
      id: row.id,
      username: row.username,
      name: row.name,
      role: row.role,
    };
  }

  function attach(req, _res, next) {
    req.user = sessionUser(req);
    next();
  }

  function requireAuth(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Sesi berakhir. Silakan masuk kembali.' });
    next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user) return res.status(401).json({ error: 'Sesi berakhir.' });
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Butuh akses administrator.' });
    next();
  }

  function requireCsrf(req, res, next) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (!req.user) return res.status(401).json({ error: 'Sesi berakhir.' });
    const token = req.headers['x-csrf-token'];
    if (!token || token !== req.user.csrf) {
      return res.status(403).json({ error: 'Token CSRF tidak valid. Muat ulang halaman.' });
    }
    next();
  }

  function rateLimited(ip) {
    const now = Date.now();
    const entry = attempts.get(ip) || { count: 0, first: now };
    if (now - entry.first > 10 * 60 * 1000) {
      entry.count = 0;
      entry.first = now;
    }
    entry.count += 1;
    attempts.set(ip, entry);
    return entry.count > 10;
  }

  function login(req, username, password) {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (rateLimited(ip)) {
      const err = new Error('Terlalu banyak percobaan masuk. Coba lagi dalam 10 menit.');
      err.status = 429;
      throw err;
    }
    const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim());
    if (!user || !verifyPassword(password, user.password)) {
      const err = new Error('Nama pengguna atau kata sandi salah.');
      err.status = 401;
      throw err;
    }
    const id = crypto.randomBytes(32).toString('hex');
    const csrf = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    db.prepare(
      'INSERT INTO sessions (id, user_id, csrf, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(id, user.id, csrf, now, now + SESSION_TTL);
    attempts.delete(ip);
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
    return {
      cookie: `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.floor(
        SESSION_TTL / 1000
      )}${isSecure(req) ? '; Secure' : ''}`,
      user: { id: user.id, username: user.username, name: user.name, role: user.role },
    };
  }

  function logout(req) {
    const sid = parseCookies(req)[COOKIE];
    if (sid) db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }

  function listUsers() {
    return db
      .prepare('SELECT id, username, name, role, created_at FROM users ORDER BY created_at ASC')
      .all();
  }

  function createUser({ username, name, password, role }) {
    const clean = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,32}$/.test(clean)) {
      const err = new Error('Username 3–32 karakter, hanya huruf kecil, angka, titik, garis.');
      err.status = 400;
      throw err;
    }
    if (!password || String(password).length < 6) {
      const err = new Error('Kata sandi minimal 6 karakter.');
      err.status = 400;
      throw err;
    }
    if (db.prepare('SELECT id FROM users WHERE username = ?').get(clean)) {
      const err = new Error('Username sudah dipakai.');
      err.status = 409;
      throw err;
    }
    const id = randomId();
    db.prepare(
      'INSERT INTO users (id, username, name, password, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      clean,
      String(name || clean).trim(),
      hashPassword(password),
      role === 'admin' ? 'admin' : 'operator',
      new Date().toISOString()
    );
    return db.prepare('SELECT id, username, name, role, created_at FROM users WHERE id = ?').get(id);
  }

  function updateUser(id, { name, password, role }) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!user) {
      const err = new Error('Pengguna tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    if (name !== undefined) {
      db.prepare('UPDATE users SET name = ? WHERE id = ?').run(String(name).trim() || user.name, id);
    }
    if (role !== undefined) {
      const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
      if (user.role === 'admin' && role !== 'admin' && admins <= 1) {
        const err = new Error('Minimal satu administrator harus tersisa.');
        err.status = 400;
        throw err;
      }
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role === 'admin' ? 'admin' : 'operator', id);
    }
    if (password) {
      if (String(password).length < 6) {
        const err = new Error('Kata sandi minimal 6 karakter.');
        err.status = 400;
        throw err;
      }
      db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashPassword(password), id);
      db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(id, '');
    }
    return db.prepare('SELECT id, username, name, role, created_at FROM users WHERE id = ?').get(id);
  }

  function deleteUser(id, currentId) {
    if (id === currentId) {
      const err = new Error('Tidak dapat menghapus akun yang sedang dipakai.');
      err.status = 400;
      throw err;
    }
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!user) {
      const err = new Error('Pengguna tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    const admins = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;
    if (user.role === 'admin' && admins <= 1) {
      const err = new Error('Minimal satu administrator harus tersisa.');
      err.status = 400;
      throw err;
    }
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }

  function changePassword(userId, oldPassword, newPassword) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user || !verifyPassword(oldPassword, user.password)) {
      const err = new Error('Kata sandi lama salah.');
      err.status = 400;
      throw err;
    }
    if (!newPassword || String(newPassword).length < 6) {
      const err = new Error('Kata sandi baru minimal 6 karakter.');
      err.status = 400;
      throw err;
    }
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hashPassword(newPassword), userId);
  }

  return {
    sessionUser,
    attach,
    requireAuth,
    requireAdmin,
    requireCsrf,
    login,
    logout,
    listUsers,
    createUser,
    updateUser,
    deleteUser,
    changePassword,
  };
}

module.exports = { createAuth };
