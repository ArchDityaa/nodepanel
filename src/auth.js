'use strict';
const crypto = require('node:crypto');
const { verifyPassword, hashPassword, randomId } = require('./util');
const totpModule = require('./totp');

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

  const DAY_MS = 86400000;

  function getSettingDirect(key, fallback = null) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value);
    } catch {
      return row.value;
    }
  }

  // Akun operator yang masa aktifnya habis tidak dianggap masuk (di semua jalur).
  function accountExpired(user, now = Date.now()) {
    return !!(user && user.role !== 'admin' && user.expires_at && Number(user.expires_at) < now);
  }

  function sessionUser(req) {
    const sid = parseCookies(req)[COOKIE];
    if (!sid) return null;
    const row = db
      .prepare(
        'SELECT s.id AS sid, s.csrf, s.expires_at AS session_expires_at, u.id, u.username, u.name, u.role, u.expires_at, u.suspended_at, u.purged_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?'
      )
      .get(sid);
    if (!row) return null;
    if (Number(row.session_expires_at) < Date.now() || accountExpired(row)) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
      return null;
    }
    return {
      csrf: row.csrf,
      id: row.id,
      username: row.username,
      name: row.name,
      role: row.role,
      expires_at: row.expires_at || null,
      suspended_at: row.suspended_at || null,
      session_expires_at: row.session_expires_at || null,
    };
  }

  // API key (Bearer npk_...) sebagai alternatif sesi: hash SHA-256 disimpan.
  function apiKeyUser(req) {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) return null;
    const key = header.slice(7).trim();
    if (!key.startsWith('npk_') || key.length < 20) return null;
    const hash = crypto.createHash('sha256').update(key).digest('hex');
    const row = db
      .prepare(
        `SELECT k.id AS key_id, k.last_used_at, u.id, u.username, u.name, u.role, u.expires_at, u.suspended_at
         FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.key_hash = ?`
      )
      .get(hash);
    if (!row) return null;
    const user = { id: row.id, username: row.username, name: row.name, role: row.role, expires_at: row.expires_at || null, suspended_at: row.suspended_at || null };
    if (accountExpired(user)) return null;
    const last = row.last_used_at ? Date.parse(row.last_used_at) : 0;
    if (!Number.isFinite(last) || Date.now() - last > 60000) {
      try { db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(new Date().toISOString(), row.key_id); } catch {}
    }
    return { ...user, csrf: null, apiKey: true, apiKeyId: row.key_id };
  }

  function attach(req, _res, next) {
    req.user = apiKeyUser(req) || sessionUser(req);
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
    if (req.user.apiKey) return next(); // bearer tidak rentan CSRF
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

  function login(req, username, password, totpCode = '') {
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
    if (accountExpired(user)) {
      const err = new Error('Masa aktif akun ini telah habis. Hubungi administrator untuk memperpanjang.');
      err.status = 403;
      throw err;
    }
    // Langkah kedua: kode TOTP bila akun mengaktifkannya.
    if (user.totp_enabled) {
      if (!totpCode) {
        return { requires2fa: true, user: { id: user.id, username: user.username, name: user.name, role: user.role } };
      }
      if (!totpModule.verify(user.totp_secret, totpCode)) {
        const err = new Error('Kode 2FA salah atau sudah kedaluwarsa.');
        err.status = 401;
        throw err;
      }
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
      user: { id: user.id, username: user.username, name: user.name, role: user.role, expires_at: user.expires_at || null },
    };
  }

  function logout(req) {
    const sid = parseCookies(req)[COOKIE];
    if (sid) db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }

  function parseExpiryValue(raw) {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const t = typeof raw === 'number' ? raw : Date.parse(String(raw));
    if (!Number.isFinite(t)) {
      const err = new Error('Tanggal masa aktif tidak valid.');
      err.status = 400;
      throw err;
    }
    return t;
  }

  function daysValue(...vals) {
    for (const v of vals) {
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  }

  function expiryFromDays(rawDays, base = Date.now()) {
    const d = Number(rawDays);
    if (!Number.isFinite(d) || d <= 0) {
      const err = new Error('Durasi masa aktif harus berupa jumlah hari positif.');
      err.status = 400;
      throw err;
    }
    return base + d * DAY_MS;
  }

  function defaultExpiry() {
    const def = Number(getSettingDirect('default_expiry_days', 30)) || 30;
    return Date.now() + def * DAY_MS;
  }

  function listUsers() {
    return db
      .prepare('SELECT id, username, name, role, created_at, expires_at, suspended_at, purged_at FROM users ORDER BY created_at ASC')
      .all();
  }

  function createUser({ username, name, password, role, expiresAt, expires_at, durationDays, duration_days, expiresDays, expires_days, days }) {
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
    const cleanRole = role === 'admin' ? 'admin' : 'operator';
    let expiresAtVal = null;
    if (cleanRole !== 'admin') {
      const rawExp = expiresAt !== undefined ? expiresAt : expires_at;
      const parsed = parseExpiryValue(rawExp);
      const rawDays = daysValue(durationDays, duration_days, expiresDays, expires_days, days);
      if (parsed !== undefined) expiresAtVal = parsed;
      else if (rawDays !== undefined) expiresAtVal = expiryFromDays(rawDays);
      else expiresAtVal = defaultExpiry();
      if (expiresAtVal !== null && expiresAtVal < Date.now()) expiresAtVal = Date.now();
    }
    const id = randomId();
    db.prepare(
      'INSERT INTO users (id, username, name, password, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(
      id,
      clean,
      String(name || clean).trim(),
      hashPassword(password),
      cleanRole,
      new Date().toISOString(),
      expiresAtVal
    );
    return db
      .prepare('SELECT id, username, name, role, created_at, expires_at, suspended_at, purged_at FROM users WHERE id = ?')
      .get(id);
  }

  function updateUser(id, input = {}) {
    const { name, password, role } = input;
    const {
      expiresAt, expires_at, durationDays, duration_days, expiresDays, expires_days, days,
      extendDays, extend_days, clearExpiry,
    } = input;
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
    // --- Masa aktif: admin tidak pernah kedaluwarsa; operator bisa diperpanjang/dibersihkan ---
    const finalRole = role !== undefined ? (role === 'admin' ? 'admin' : 'operator') : user.role;
    const rawExp = expiresAt !== undefined ? expiresAt : expires_at;
    const rawExtend = daysValue(extendDays, extend_days, durationDays, duration_days, expiresDays, expires_days, days);
    let newExpires = user.expires_at || null;
    let expiryTouched = false;
    if (finalRole === 'admin') {
      newExpires = null;
      expiryTouched = true;
    } else if (clearExpiry) {
      newExpires = null;
      expiryTouched = true;
    } else if (rawExp !== undefined) {
      const parsed = parseExpiryValue(rawExp);
      newExpires = parsed === undefined ? null : parsed;
      expiryTouched = true;
    } else if (rawExtend !== undefined) {
      const base = user.expires_at && Number(user.expires_at) > Date.now() ? Number(user.expires_at) : Date.now();
      newExpires = expiryFromDays(rawExtend, base);
      expiryTouched = true;
    } else if (user.role === 'admin' && finalRole !== 'admin') {
      newExpires = defaultExpiry();
      expiryTouched = true;
    }
    if (expiryTouched) {
      const renewed = newExpires && Number(newExpires) > Date.now();
      db.prepare('UPDATE users SET expires_at = ?, suspended_at = ?, purged_at = ? WHERE id = ?').run(
        newExpires,
        renewed ? null : user.suspended_at || null,
        renewed ? null : user.purged_at || null,
        id
      );
    }
    return db
      .prepare('SELECT id, username, name, role, created_at, expires_at, suspended_at, purged_at FROM users WHERE id = ?')
      .get(id);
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

  // ---------- 2FA (TOTP) ----------
  function totpStatus(userId) {
    const user = db.prepare('SELECT totp_secret, totp_enabled FROM users WHERE id = ?').get(userId);
    return { enabled: !!user?.totp_enabled, pending: !!user?.totp_secret && !user?.totp_enabled };
  }

  function setupTotp(userId) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) throw Object.assign(new Error('Pengguna tidak ditemukan.'), { status: 404 });
    const secret = totpModule.generateSecret();
    db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 0 WHERE id = ?').run(secret, userId);
    return {
      secret,
      otpauth_url: totpModule.otpauthUrl({ secret, account: user.username }),
    };
  }

  function confirmTotp(userId, code) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user?.totp_secret || !totpModule.verify(user.totp_secret, code)) {
      const err = new Error('Kode tidak cocok. Pastikan jam perangkat sinkron lalu coba lagi.');
      err.status = 400;
      throw err;
    }
    db.prepare('UPDATE users SET totp_enabled = 1 WHERE id = ?').run(userId);
    return { enabled: true };
  }

  function disableTotp(userId, { code = '', password = '' } = {}) {
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!user) throw Object.assign(new Error('Pengguna tidak ditemukan.'), { status: 404 });
    if (user.totp_enabled) {
      const okCode = code && totpModule.verify(user.totp_secret, code);
      const okPass = password && verifyPassword(password, user.password);
      if (!okCode && !okPass) {
        const err = new Error('Masukkan kode 2FA saat ini atau kata sandi untuk menonaktifkan.');
        err.status = 401;
        throw err;
      }
    }
    db.prepare('UPDATE users SET totp_secret = NULL, totp_enabled = 0 WHERE id = ?').run(userId);
    return { enabled: false };
  }

  // ---------- API key ----------
  function createApiKey(userId, name) {
    const cleanName = String(name || 'API key').trim().slice(0, 60) || 'API key';
    const secret = `npk_${crypto.randomBytes(24).toString('hex')}`;
    const hash = crypto.createHash('sha256').update(secret).digest('hex');
    const id = randomId();
    const prefix = secret.slice(0, 12);
    db.prepare('INSERT INTO api_keys (id, user_id, name, prefix, key_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      id,
      userId,
      cleanName,
      prefix,
      hash,
      new Date().toISOString()
    );
    return { key: { id, name: cleanName, prefix, created_at: new Date().toISOString() }, secret };
  }

  function listApiKeys(userId) {
    return db
      .prepare('SELECT id, name, prefix, created_at, last_used_at FROM api_keys WHERE user_id = ? ORDER BY created_at DESC')
      .all(userId);
  }

  function deleteApiKey(userId, id) {
    db.prepare('DELETE FROM api_keys WHERE id = ? AND user_id = ?').run(id, userId);
    return { ok: true };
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
    accountExpired,
    totpStatus,
    setupTotp,
    confirmTotp,
    disableTotp,
    createApiKey,
    listApiKeys,
    deleteApiKey,
  };
}

module.exports = { createAuth };
