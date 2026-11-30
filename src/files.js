'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { safeJoin } = require('./util');

function createFiles({ appsDir }) {
  function root(slug) {
    const dir = path.join(appsDir, slug);
    if (!fs.existsSync(dir)) {
      const err = new Error('Direktori aplikasi tidak ditemukan.');
      err.status = 404;
      throw err;
    }
    return dir;
  }

  function resolve(slug, rel) {
    return safeJoin(root(slug), rel);
  }

  function list(slug, rel = '') {
    const base = root(slug);
    const target = resolve(slug, rel);
    const stat = fs.statSync(target);
    if (!stat.isDirectory()) {
      const err = new Error('Bukan direktori.');
      err.status = 400;
      throw err;
    }
    const entries = fs
      .readdirSync(target, { withFileTypes: true })
      .map((d) => {
        const full = path.join(target, d.name);
        let size = 0;
        let mtime = null;
        try {
          const s = fs.statSync(full);
          size = s.size;
          mtime = s.mtime.toISOString();
        } catch {}
        return {
          name: d.name,
          type: d.isDirectory() ? 'dir' : 'file',
          size,
          mtime,
        };
      })
      .sort((a, b) => {
        const rank = (e) => (e.type === 'dir' ? 0 : e.name.startsWith('.') ? 2 : 1);
        const ra = rank(a);
        const rb = rank(b);
        if (ra !== rb) return ra - rb;
        return a.name.localeCompare(b.name);
      });
    const relClean = path.relative(base, target).split(path.sep).join('/');
    return {
      path: relClean,
      entries,
      parent: relClean ? path.posix.dirname(relClean) : null,
      isRoot: !relClean,
    };
  }

  function read(slug, rel) {
    const target = resolve(slug, rel);
    const stat = fs.statSync(target);
    if (stat.isDirectory()) {
      const err = new Error('Target adalah direktori.');
      err.status = 400;
      throw err;
    }
    if (stat.size > 2 * 1024 * 1024) {
      const err = new Error('File lebih dari 2 MiB. Unduh untuk mengedit.');
      err.status = 413;
      throw err;
    }
    const buf = fs.readFileSync(target);
    const binary = buf.subarray(0, 4096).includes(0);
    return {
      path: rel,
      size: stat.size,
      mtime: stat.mtime.toISOString(),
      binary,
      content: binary ? '' : buf.toString('utf8'),
    };
  }

  function write(slug, rel, content) {
    const target = resolve(slug, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, String(content ?? ''));
    return { path: rel, size: fs.statSync(target).size };
  }

  function mkdir(slug, rel) {
    const target = resolve(slug, rel);
    fs.mkdirSync(target, { recursive: true });
    return { path: rel };
  }

  function rename(slug, from, to) {
    const source = resolve(slug, from);
    const dest = resolve(slug, to);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.renameSync(source, dest);
    return { from, to };
  }

  function remove(slug, rel) {
    if (!rel || rel === '.' || rel === '/') {
      const err = new Error('Tidak dapat menghapus direktori akar.');
      err.status = 400;
      throw err;
    }
    const target = resolve(slug, rel);
    fs.rmSync(target, { recursive: true, force: true });
    return { path: rel };
  }

  function stat(slug, rel) {
    const target = resolve(slug, rel);
    const s = fs.statSync(target);
    return { path: rel, size: s.size, mtime: s.mtime.toISOString(), dir: s.isDirectory() };
  }

  function search(slug, query, limit = 25) {
    const base = root(slug);
    const q = String(query || '').toLowerCase();
    if (!q) return [];
    const out = [];
    const walk = (dir, depth) => {
      if (out.length >= limit || depth > 6) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const d of entries) {
        if (d.name === 'node_modules' || d.name === '.git') continue;
        const full = path.join(dir, d.name);
        const rel = path.relative(base, full).split(path.sep).join('/');
        if (d.name.toLowerCase().includes(q)) {
          out.push({ name: d.name, path: rel, type: d.isDirectory() ? 'dir' : 'file' });
          if (out.length >= limit) return;
        }
        if (d.isDirectory()) walk(full, depth + 1);
      }
    };
    walk(base, 0);
    return out;
  }

  return { list, read, write, mkdir, rename, remove, stat, search, resolve, root };
}

module.exports = { createFiles };
