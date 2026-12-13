'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { safeJoin } = require('./util');

function createFiles({ appsDir, sandbox = null }) {
  // Pohon aplikasi dimiliki user Unix `np_<slug>`; panel mengaksesnya lewat
  // ACL. Operasi file-manager tidak boleh mengasumsikan ACL induk selalu
  // cukup (subfolder buatan proses aplikasi bisa termask `r-x`), jadi setiap
  // operasi memeriksa/memperbaiki akses path targetnya lewat sandbox, dan
  // file/folder BARU buatan panel diserahkan kepemilikannya ke user aplikasi
  // agar prosesnya tetap bisa menulisnya. Tanpa sandbox (pemakaian lama)
  // semua helper ini no-op.
  const grant = (target, opts) => sandbox?.grantPanelAccess?.(target, opts);
  const chown = (slug, target, opts) => sandbox?.chownToAppUser?.(slug, target, opts);

  function chownNewDirs(slug, dir) {
    if (!sandbox?.chownToAppUser) return;
    const base = path.resolve(root(slug));
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    let cur = path.resolve(dir);
    while (cur.startsWith(base)) {
      let st;
      try {
        st = fs.statSync(cur);
      } catch {
        break;
      }
      if (uid !== null && st.uid !== uid) break; // sudah milik user aplikasi — berhenti
      chown(slug, cur);
      if (cur === base) break;
      cur = path.dirname(cur);
    }
  }

  function enoent(err) {
    if (err && err.code === 'ENOENT') {
      const e = new Error('File atau folder tidak ditemukan.');
      e.status = 404;
      return e;
    }
    return err;
  }

  function prepareWrite(slug, rel) {
    const target = resolve(slug, rel);
    // Folder induk dulu: lstat/stat target di subfolder yang belum bisa
    // ditembus panel akan EACCES sebelum sempat diperbaiki di targetnya.
    grant(path.dirname(target));
    const existedStat = fs.lstatSync(target, { throwIfNoEntry: false });
    if (existedStat && existedStat.isDirectory()) {
      const err = new Error('Target adalah direktori.');
      err.status = 400;
      throw err;
    }
    grant(path.dirname(target));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (existedStat) grant(target);
    return { target, existed: !!existedStat };
  }

  function finishWrite(slug, rel, existed) {
    if (existed) return;
    const target = resolve(slug, rel);
    chownNewDirs(slug, path.dirname(target));
    chown(slug, target);
  }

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
    grant(path.dirname(target));
    grant(target);
    let stat;
    try {
      stat = fs.statSync(target);
    } catch (err) {
      throw enoent(err);
    }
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
    // Perbaiki akses traversal folder induk SEBELUM stat target — stat pada
    // file di subfolder yang ACL panel-nya termask akan EACCES mentah.
    grant(path.dirname(target));
    grant(target);
    let stat;
    try {
      stat = fs.statSync(target);
    } catch (err) {
      throw enoent(err);
    }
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
    let buf;
    try {
      buf = fs.readFileSync(target);
    } catch (err) {
      throw enoent(err);
    }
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
    const { target, existed } = prepareWrite(slug, rel);
    fs.writeFileSync(target, String(content ?? ''));
    finishWrite(slug, rel, existed);
    return { path: rel, size: fs.statSync(target).size };
  }

  function mkdir(slug, rel) {
    const target = resolve(slug, rel);
    grant(path.dirname(target));
    fs.mkdirSync(target, { recursive: true });
    chownNewDirs(slug, target);
    return { path: rel };
  }

  function rename(slug, from, to) {
    const source = resolve(slug, from);
    const dest = resolve(slug, to);
    grant(path.dirname(source));
    grant(path.dirname(dest));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    chownNewDirs(slug, path.dirname(dest));
    fs.renameSync(source, dest);
    // inode hasil rename bisa milik panel (file baru hasil upload/edit) yang
    // menimpa file aplikasi — serahkan ke user aplikasi bila demikian.
    try {
      const uid = typeof process.getuid === 'function' ? process.getuid() : null;
      if (uid !== null && fs.statSync(dest).uid === uid) chown(slug, dest, { recursive: true });
    } catch {}
    return { from, to };
  }

  function remove(slug, rel) {
    if (!rel || rel === '.' || rel === '/') {
      const err = new Error('Tidak dapat menghapus direktori akar.');
      err.status = 400;
      throw err;
    }
    const target = resolve(slug, rel);
    // Menghapus pohon milik user aplikasi butuh tulis+x pada SETIAP
    // subfoldernya; ACL warisan yang termask bisa kurang — perbaiki dulu,
    // dan bila rmSync panel tetap gagal, fallback hapus lewat sudo.
    let isDir = false;
    try {
      isDir = fs.statSync(target).isDirectory();
    } catch {}
    if (isDir) grant(target, { recursive: true });
    else {
      grant(path.dirname(target));
      grant(target);
    }
    try {
      fs.rmSync(target, { recursive: true, force: true });
    } catch {}
    if (fs.existsSync(target) && sandbox?.removeTree?.(target)) {
      // terhapus lewat sudo
    }
    if (fs.existsSync(target)) {
      const err = new Error(`Gagal menghapus ${rel}: izin ditolak. Pastikan paket acl dan sudo panel terpasang.`);
      err.status = 500;
      throw err;
    }
    return { path: rel };
  }

  function stat(slug, rel) {
    const target = resolve(slug, rel);
    grant(path.dirname(target));
    let s;
    try {
      s = fs.statSync(target);
    } catch (err) {
      grant(path.dirname(target));
      grant(target);
      try {
        s = fs.statSync(target);
      } catch (err2) {
        throw enoent(err2);
      }
    }
    return { path: rel, size: s.size, mtime: s.mtime.toISOString(), dir: s.isDirectory() };
  }

  function search(slug, query, limit = 25) {
    const base = root(slug);
    const q = String(query || '').toLowerCase();
    if (!q) return [];
    const out = [];
    const walk = (dir, depth) => {
      if (out.length >= limit || depth > 6) return;
      grant(dir);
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

  return { list, read, write, mkdir, rename, remove, stat, search, resolve, root, prepareWrite, finishWrite };
}

module.exports = { createFiles };
