'use strict';
const { randomId } = require('./util');

function createAudit(db, onEvent) {
  function log({ appId = null, userId = null, action, detail = '' }) {
    const entry = {
      id: randomId(),
      app_id: appId,
      user_id: userId,
      action,
      detail: String(detail || ''),
      created_at: new Date().toISOString(),
    };
    db.prepare(
      'INSERT INTO audit (id, app_id, user_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(entry.id, entry.app_id, entry.user_id, entry.action, entry.detail, entry.created_at);
    // Simpan 5.000 entri terakhir.
    db.prepare(
      'DELETE FROM audit WHERE id NOT IN (SELECT id FROM audit ORDER BY created_at DESC LIMIT 5000)'
    ).run();
    if (onEvent) onEvent(entry);
    return entry;
  }

  function list({ appId = null, limit = 100, user = null } = {}) {
    if (appId) {
      return db
        .prepare(
          'SELECT a.*, u.name AS user_name FROM audit a LEFT JOIN users u ON u.id = a.user_id WHERE a.app_id = ? ORDER BY a.created_at DESC LIMIT ?'
        )
        .all(appId, limit);
    }
    if (user && user.role !== 'admin') {
      return db
        .prepare(
          `SELECT a.*, u.name AS user_name FROM audit a
           LEFT JOIN users u ON u.id = a.user_id
           LEFT JOIN apps ap ON ap.id = a.app_id
           WHERE ap.owner_id = ? OR a.user_id = ?
           ORDER BY a.created_at DESC LIMIT ?`
        )
        .all(user.id, user.id, limit);
    }
    return db
      .prepare(
        'SELECT a.*, u.name AS user_name FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.created_at DESC LIMIT ?'
      )
      .all(limit);
  }

  function clear() {
    db.prepare('DELETE FROM audit').run();
  }

  return { log, list, clear };
}

module.exports = { createAudit };
