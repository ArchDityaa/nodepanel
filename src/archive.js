'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { spawn, execFileSync } = require('node:child_process');
const busboy = require('busboy');
const { ensureDir, randomId } = require('./util');

const MiB = 1024 * 1024;

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

const toolCache = new Map();
function hasTool(name) {
  if (toolCache.has(name)) return toolCache.get(name);
  let ok = false;
  try {
    execFileSync('which', [name], { stdio: ['ignore', 'ignore', 'ignore'] });
    ok = true;
  } catch {
    ok = false;
  }
  toolCache.set(name, ok);
  return ok;
}

function run(cmd, args, { cwd, maxBuffer = 32 * MiB, timeout = 10 * 60 * 1000 } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(httpError(500, `Tidak dapat menjalankan ${cmd}: ${err.message}`));
    }
    let stdout = '';
    let stderr = '';
    let outLen = 0;
    let settled = false;
    let timer = null;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      fn(value);
    };
    const kill = (err) => {
      try {
        child.kill('SIGKILL');
      } catch {}
      finish(reject, err);
    };
    if (timeout) {
      timer = setTimeout(() => kill(httpError(408, `Operasi ${path.basename(cmd)} melebihi batas waktu.`)), timeout);
      timer.unref?.();
    }
    child.stdout.on('data', (buf) => {
      outLen += buf.length;
      if (outLen > maxBuffer) return kill(httpError(413, 'Keluaran arsip terlalu besar untuk diproses.'));
      stdout += buf.toString('utf8');
    });
    child.stderr.on('data', (buf) => {
      if (stderr.length < maxBuffer) stderr += buf.toString('utf8');
    });
    child.on('error', (err) => kill(httpError(500, `Gagal menjalankan ${cmd}: ${err.message}`)));
    // 'close' (bukan 'exit') agar seluruh output stdout/stderr sudah terkumpul.
    child.on('close', (code) => {
      if (settled) return;
      if (code !== 0) {
        const detail = stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400);
        return finish(
          reject,
          httpError(422, `${path.basename(cmd)} gagal (kode ${code})${detail ? `: ${detail}` : '.'}`)
        );
      }
      finish(resolve, { stdout, stderr });
    });
  });
}

function kindOf(file, filename = '') {
  const name = String(filename || file || '').toLowerCase();
  if (name.endsWith('.tar.gz') || name.endsWith('.tgz') || name.endsWith('.tar')) return 'tar';
  return 'zip';
}

function tarIsGzip(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(2);
    fs.readSync(fd, buf, 0, 2, 0);
    fs.closeSync(fd);
    return buf[0] === 0x1f && buf[1] === 0x8b;
  } catch {
    return true;
  }
}

function entryName(raw) {
  return String(raw || '')
    .replace(/\r$/, '')
    .replace(/ -> .*$/, '')
    .replace(/\\/g, '/');
}

function parseUnzipLong(text) {
  const out = [];
  const re = /^(\S{10})\s+\S+\s+\S+\s+(\d+)\s+\S+\s+(\d+)\s+\S+\s+\S+\s+\S+\s+(.+)$/;
  for (const line of String(text || '').split('\n')) {
    const m = line.match(re);
    if (!m) continue;
    const mode = m[1];
    const name = entryName(m[4]);
    if (!name) continue;
    out.push({
      name,
      size: Number(m[2]) || 0,
      dir: mode.startsWith('d') || name.endsWith('/'),
      symlink: mode.startsWith('l') || mode.startsWith('h'),
    });
  }
  return out;
}

function parseTarLong(text) {
  const out = [];
  const re = /^(\S{10})\s+\S+\s+(\d+)\s+\S+\s+\S+\s+(.+)$/;
  for (const line of String(text || '').split('\n')) {
    const m = line.match(re);
    if (!m) continue;
    const mode = m[1];
    const name = entryName(m[3]);
    if (!name) continue;
    out.push({
      name,
      size: Number(m[2]) || 0,
      dir: mode.startsWith('d') || name.endsWith('/'),
      symlink: mode.startsWith('l') || mode.startsWith('h'),
    });
  }
  return out;
}

function parse7zSlt(text) {
  const out = [];
  const marker = String(text || '').search(/^\s*-{5,}\s*$/m);
  const body = marker >= 0 ? String(text).slice(marker).replace(/^\s*-{5,}\s*$/m, '') : '';
  for (const block of body.split(/\n\s*\n/)) {
    const obj = {};
    for (const line of block.split('\n')) {
      const idx = line.indexOf(' = ');
      if (idx < 1) continue;
      obj[line.slice(0, idx).trim()] = line.slice(idx + 3).trim();
    }
    if (!obj.Path || obj.Size === undefined) continue;
    const name = entryName(obj.Path);
    if (!name) continue;
    const attr = String(obj.Attributes || '').trim();
    out.push({
      name,
      size: Number(obj.Size) || 0,
      dir: obj.Folder === '+' || attr.startsWith('d') || name.endsWith('/'),
      symlink: obj.Folder !== '+' && (attr.startsWith('l') || attr.startsWith('h')),
      encrypted: obj.Encrypted === '+',
    });
  }
  return out;
}

function detectRoot(entries) {
  const roots = new Set();
  for (const item of entries) {
    const name = entryName(item.name).replace(/\/+$/, '');
    if (!name) continue;
    const segs = name.split('/').filter(Boolean);
    if (!segs.length) continue;
    if (segs[0] === '__MACOSX' || segs[0] === '.DS_Store') continue;
    roots.add(segs[0]);
  }
  if (roots.size !== 1) return { root: null, stripRoot: false };
  const root = [...roots][0];
  const nested = entries.some((item) => {
    const name = entryName(item.name).replace(/\/+$/, '');
    return name.split('/').filter(Boolean).length > 1 && name.startsWith(`${root}/`);
  });
  return { root, stripRoot: nested };
}

/**
 * Salin pohon `source` (staging milik panel) ke `dest` secara merge TANPA
 * cpSync. `fs.cpSync` gagal EPERM pada pohon aplikasi milik user Unix
 * `np_<slug>`: ia mencoba memberi chmod pada direktori/file existing yang
 * bukan milik panel (ACL tulis tidak mengizinkan chmod), dan kegagalan itu
 * terjadi setelah file existing terlanjur dibuka truncate — isi file bisa
 * menjadi 0 byte. Di sini file existing hanya di-stream-tulis (truncate +
 * isi baru, owner/mode tidak diubah), dan chmod hanya dilakukan pada file
 * BARU buatan panel sendiri; file non-reguler selain symlink dilewati.
 */
async function copyTreeMerge(source, dest) {
  async function walk(srcDir, dstDir) {
    fs.mkdirSync(dstDir, { recursive: true });
    const entries = fs.readdirSync(srcDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const src = path.join(srcDir, entry.name);
      const dst = path.join(dstDir, entry.name);
      const st = fs.lstatSync(src);
      if (st.isSymbolicLink()) {
        const link = fs.readlinkSync(src);
        if (fs.existsSync(dst) || fs.lstatSync(dst, { throwIfNoEntry: false })) fs.rmSync(dst, { recursive: true, force: true });
        fs.symlinkSync(link, dst);
        continue;
      }
      if (st.isDirectory()) {
        const dstStat = fs.lstatSync(dst, { throwIfNoEntry: false });
        if (dstStat && !dstStat.isDirectory()) fs.rmSync(dst, { recursive: true, force: true });
        await walk(src, dst);
        continue;
      }
      if (!st.isFile()) continue;
      const dstStat = fs.lstatSync(dst, { throwIfNoEntry: false });
      if (dstStat && dstStat.isDirectory()) fs.rmSync(dst, { recursive: true, force: true });
      const existed = !!(dstStat && !dstStat.isDirectory());
      await pipeline(fs.createReadStream(src), fs.createWriteStream(dst));
      if (!existed) {
        try {
          fs.chmodSync(dst, st.mode & 0o111 ? 0o775 : 0o664);
        } catch {}
      }
    }
  }
  await walk(source, dest);
}

function createArchive({ dataDir, getSetting, sandbox = null }) {
  const tmpRoot = ensureDir(path.join(dataDir, 'tmp'));

  // Slug dari path tujuan di bawah DATA_DIR/apps (untuk normalisasi owner
  // lewat sandbox setelah ekstrak); null bila dest di luar sana.
  function slugFromDest(dest) {
    const rel = path.relative(path.join(dataDir, 'apps'), dest);
    if (!rel || rel.startsWith(`..${path.sep}`) || rel === '..') return null;
    return rel.split(path.sep)[0] || null;
  }
  const cleanupInterval = setInterval(() => cleanupTmp(2 * 60 * 60 * 1000), 30 * 60 * 1000);
  cleanupInterval.unref?.();

  function cleanupTmp(maxAgeMs = 0) {
    try {
      for (const name of fs.readdirSync(tmpRoot)) {
        const target = path.join(tmpRoot, name);
        let stat;
        try {
          stat = fs.statSync(target);
        } catch {
          continue;
        }
        if (maxAgeMs === 0 || Date.now() - stat.mtimeMs > maxAgeMs) {
          try {
            fs.rmSync(target, { recursive: true, force: true });
          } catch {}
        }
      }
    } catch {}
  }

  function cleanupFile(file) {
    if (!file) return;
    try {
      fs.rmSync(file, { force: true });
    } catch {}
  }

  function maxZipMb() {
    return Math.max(1, Number(getSetting('max_zip_mb', 512)) || 512);
  }

  function saveUpload(req, { maxMb = maxZipMb(), label = 'upload' } = {}) {
    const limit = Math.max(1, Number(maxMb) || 512) * MiB;
    const length = Number(req.headers['content-length'] || 0);
    if (length && length > limit + 1 * MiB) {
      return Promise.reject(httpError(413, `Ukuran unggahan melebihi ${maxMb} MiB.`));
    }
    return new Promise((resolve, reject) => {
      const fields = {};
      let target = null;
      let filename = '';
      let writeDone = null;
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        cleanupFile(target);
        reject(err);
      };
      let bb;
      try {
        bb = busboy({
          headers: req.headers,
          limits: { fileSize: limit, files: 1, fields: 20, fieldSize: 1024 * 1024 },
        });
      } catch {
        return reject(httpError(400, 'Permintaan unggahan tidak valid.'));
      }
      bb.on('field', (key, value) => {
        fields[key] = value;
      });
      bb.on('file', (_name, stream, info) => {
        if (target) {
          stream.resume();
          return;
        }
        filename = path.basename(info.filename || `${label}.zip`);
        target = path.join(tmpRoot, `${label}-${randomId(8)}`);
        const ws = fs.createWriteStream(target);
        writeDone = new Promise((resolveWrite, rejectWrite) => {
          let done = false;
          const end = (fn, value) => {
            if (done) return;
            done = true;
            fn(value);
          };
          stream.on('limit', () => {
            ws.destroy();
            end(rejectWrite, httpError(413, `Ukuran file melebihi ${maxMb} MiB.`));
          });
          ws.on('finish', () => end(resolveWrite));
          ws.on('error', (err) => end(rejectWrite, err));
        });
        writeDone.catch(() => {});
        stream.pipe(ws);
      });
      bb.on('filesLimit', () => fail(httpError(400, 'Hanya satu arsip yang dapat diunggah.')));
      req.on('aborted', () => fail(httpError(400, 'Unggahan dibatalkan.')));
      req.on('error', () => fail(httpError(400, 'Koneksi unggahan bermasalah.')));
      bb.on('error', (err) => fail(httpError(400, `Gagal membaca unggahan: ${err.message}`)));
      bb.on('finish', async () => {
        try {
          if (!target) throw httpError(400, 'File arsip tidak ditemukan dalam permintaan.');
          await writeDone;
          if (!fs.existsSync(target)) throw httpError(400, 'Unggahan gagal disimpan.');
          const size = fs.statSync(target).size;
          if (!size) throw httpError(400, 'File arsip kosong.');
          if (settled) return;
          settled = true;
          resolve({ file: target, size, filename, fields });
        } catch (err) {
          fail(err);
        }
      });
      req.pipe(bb);
    });
  }

  async function listEntries(file, kind, gzip = true) {
    if (kind === 'tar') {
      if (!hasTool('tar')) throw httpError(500, 'Binary tar tidak tersedia di sistem.');
      const { stdout } = await run('tar', [`-tv${gzip ? 'z' : ''}f`, file], { maxBuffer: 32 * MiB, timeout: 120000 });
      const entries = parseTarLong(stdout);
      if (!entries.length) throw httpError(400, 'Arsip tar kosong atau tidak valid.');
      return { entries, encrypted: false };
    }
    if (hasTool('unzip')) {
      const [{ stdout: namesOut }, longRes] = await Promise.all([
        run('unzip', ['-Z1', file], { maxBuffer: 16 * MiB, timeout: 120000 }),
        run('unzip', ['-Z', '-l', file], { maxBuffer: 32 * MiB, timeout: 120000 }).catch(() => null),
      ]);
      const names = namesOut.split('\n').map(entryName).filter(Boolean);
      if (!names.length) throw httpError(400, 'Arsip ZIP kosong atau tidak valid.');
      let entries = longRes ? parseUnzipLong(longRes.stdout) : [];
      if (entries.length !== names.length) {
        entries = names.map((name) => ({ name, size: 0, dir: name.endsWith('/'), symlink: false }));
      }
      return { entries, encrypted: false };
    }
    if (hasTool('7z')) {
      const { stdout } = await run('7z', ['l', '-slt', file], { maxBuffer: 32 * MiB, timeout: 120000 });
      const entries = parse7zSlt(stdout);
      if (!entries.length) throw httpError(400, 'Arsip ZIP kosong atau tidak valid.');
      return { entries, encrypted: entries.some((e) => e.encrypted) };
    }
    throw httpError(500, 'Tidak ada unzip/7z/tar yang tersedia untuk membaca arsip.');
  }

  function validateEntries(entries) {
    for (const item of entries) {
      const name = entryName(item.name);
      if (!name) continue;
      if (name.includes('\0')) throw httpError(400, 'Nama file di arsip mengandung karakter tidak valid.');
      if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) {
        throw httpError(400, `Arsip berisi path absolut (${name.slice(0, 120)}).`);
      }
      if (name.split('/').includes('..')) {
        throw httpError(400, `Arsip berisi path traversal (${name.slice(0, 120)}).`);
      }
      if (item.symlink) {
        throw httpError(400, `Arsip berisi symlink (${name.slice(0, 120)}); tidak didukung.`);
      }
    }
  }

  async function readEntryText(file, kind, gzip, name) {
    if (kind === 'tar') {
      return (await run('tar', [`-xO${gzip ? 'z' : ''}f`, file, name], { maxBuffer: MiB, timeout: 60000 })).stdout;
    }
    if (hasTool('unzip')) {
      return (await run('unzip', ['-p', file, name], { maxBuffer: MiB, timeout: 60000 })).stdout;
    }
    return (await run('7z', ['x', '-so', file, name], { maxBuffer: MiB, timeout: 60000 })).stdout;
  }

  function waLibraryLabel(name) {
    const n = String(name || '').toLowerCase();
    if (n.includes('@whiskeysockets/baileys')) return 'Baileys (@whiskeysockets/baileys)';
    if (n.includes('baileys')) return 'Baileys (fork/lama)';
    if (n.includes('whatsapp-web.js')) return 'WhatsApp Web.js (Puppeteer)';
    if (n.includes('@open-wa/wa-automate')) return 'WA Automate (Open WA)';
    return null;
  }

  async function readPackage(file, kind, gzip, entries, rootInfo) {
    const names = new Set(entries.map((e) => e.name));
    const candidates = [];
    if (rootInfo.stripRoot && rootInfo.root) candidates.push(`${rootInfo.root}/package.json`);
    candidates.push('package.json');
    const hit = candidates.find((c) => names.has(c));
    if (!hit) return null;
    try {
      const text = await readEntryText(file, kind, gzip, hit);
      const pkg = JSON.parse(text);
      const deps = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {};
      const devDeps = pkg.devDependencies && typeof pkg.devDependencies === 'object' ? pkg.devDependencies : {};
      const waDependencies = Object.entries({ ...deps, ...devDeps })
        .map(([name, spec]) => {
          const label = waLibraryLabel(name);
          return label ? { name, spec: String(spec).slice(0, 80), label } : null;
        })
        .filter(Boolean)
        .slice(0, 10);
      return {
        name: typeof pkg.name === 'string' ? pkg.name : '',
        version: typeof pkg.version === 'string' ? pkg.version : '',
        main: typeof pkg.main === 'string' ? pkg.main : '',
        start: pkg.scripts && typeof pkg.scripts.start === 'string' ? pkg.scripts.start : '',
        dependencies: Object.keys(deps).length,
        waDependencies,
        enginesNode: pkg.engines && typeof pkg.engines.node === 'string' ? pkg.engines.node.slice(0, 80) : '',
      };
    } catch {
      return { invalid: true };
    }
  }

  function relativeEntryName(name, rootInfo) {
    let n = entryName(name).replace(/\/+$/, '');
    if (rootInfo.stripRoot && rootInfo.root && n.startsWith(`${rootInfo.root}/`)) {
      n = n.slice(rootInfo.root.length + 1);
    }
    return n;
  }

  function isSessionSegment(seg) {
    return (
      /^(auth_info(_baileys)?|auth[-_]session|\.wwebjs_auth|wwebjs_auth)$/i.test(seg) ||
      (/baileys/i.test(seg) && /auth/i.test(seg))
    );
  }

  async function scanWhatsAppCode(file, kind, gzip, entries, rootInfo, pkg) {
    const preferred = ['index.js', 'index.ts', 'main.js', 'main.ts', 'app.js', 'app.ts', 'server.js', 'src/index.js', 'src/main.js', 'src/app.js', 'bot.js'];
    const mainRel = pkg && pkg.main ? String(pkg.main).replace(/^\.\//, '') : '';
    const candidates = entries
      .filter((e) => !e.dir && /\.(js|mjs|cjs|ts)$/i.test(e.name) && Number(e.size || 0) <= 256 * 1024)
      .map((e) => ({ entry: e, rel: relativeEntryName(e.name, rootInfo) }))
      .filter((c) => !c.rel.split('/').includes('node_modules'))
      .sort((a, b) => {
        const score = (c) => (mainRel && c.rel === mainRel ? -1 : preferred.includes(c.rel) ? preferred.indexOf(c.rel) : 100);
        return score(a) - score(b) || a.rel.localeCompare(b.rel);
      });
    const selected = [];
    let total = 0;
    for (const c of candidates) {
      if (selected.length >= 12 || total + Number(c.entry.size || 0) > 2 * MiB) break;
      selected.push(c);
      total += Number(c.entry.size || 0);
    }
    const WA_CODE_RE = /makeWASocket|useMultiFileAuthState|@whiskeysockets\/baileys|@adiwajshing\/baileys|(?:from|require\(|import\()\s*['"][^'"]*(?:baileys|whatsapp-web\.js|@open-wa\/wa-automate)/i;
    const codeHints = [];
    const authFolders = [];
    const hardcodedPorts = [];
    const seenPorts = new Set();
    for (const c of selected) {
      let text;
      try {
        text = await readEntryText(file, kind, gzip, c.entry.name);
      } catch {
        continue;
      }
      if (WA_CODE_RE.test(text) && codeHints.length < 5) codeHints.push(c.rel);
      for (const m of text.matchAll(/useMultiFileAuthState\(\s*['"`]([^'"`]+)['"`]/g)) {
        const folder = String(m[1] || '').replace(/\/+$/, '');
        if (folder && !folder.includes('..') && !folder.startsWith('/') && !authFolders.includes(folder)) {
          authFolders.push(folder);
        }
      }
      const portRes = [/\.listen\(\s*(\d{2,5})\b/g, /\bport\s*[:=]\s*(\d{2,5})\b/g];
      for (const re of portRes) {
        for (const m of text.matchAll(re)) {
          const port = Number(m[1]);
          const key = `${c.rel}:${port}`;
          if (port >= 1024 && port <= 65535 && !seenPorts.has(key) && hardcodedPorts.length < 10) {
            seenPorts.add(key);
            hardcodedPorts.push({ file: c.rel, port });
          }
        }
      }
    }
    hardcodedPorts.sort((a, b) => a.file.localeCompare(b.file) || a.port - b.port);
    return { codeHints, authFolders: authFolders.slice(0, 10), hardcodedPorts };
  }

  function detectWhatsApp(entries, rootInfo, pkg, scan) {
    const sessionMap = new Map();
    for (const e of entries) {
      const rel = relativeEntryName(e.name, rootInfo);
      const segs = rel.split('/').filter(Boolean);
      const idx = segs.findIndex(isSessionSegment);
      if (idx < 0) continue;
      const dir = segs.slice(0, idx + 1).join('/');
      const cur = sessionMap.get(dir) || { path: dir, files: 0 };
      if (!e.dir) cur.files += 1;
      sessionMap.set(dir, cur);
    }
    for (const folder of scan.authFolders) {
      if (!sessionMap.has(folder)) sessionMap.set(folder, { path: folder, files: 0 });
    }
    const sessionFolders = [...sessionMap.values()].sort((a, b) => a.path.localeCompare(b.path));
    const libraries = (pkg && pkg.waDependencies) || [];
    const detected = libraries.length > 0 || scan.codeHints.length > 0 || sessionFolders.length > 0;
    const warnings = [];
    if (sessionFolders.length) warnings.push('session-in-archive');
    if (scan.hardcodedPorts.length) warnings.push('hardcoded-port');
    if (libraries.some((l) => String(l.name).toLowerCase().includes('whatsapp-web.js'))) warnings.push('puppeteer-heavy');
    return {
      detected,
      libraries,
      codeHints: scan.codeHints,
      sessionFolders,
      hardcodedPorts: scan.hardcodedPorts,
      warnings,
      recommendedNodeMajors: detected ? ['20', '22'] : [],
      enginesNode: (pkg && pkg.enginesNode) || '',
    };
  }

  async function inspect(file, { filename = '' } = {}) {
    const kind = kindOf(file, filename);
    const gzip = kind === 'tar' ? tarIsGzip(file) : true;
    const { entries, encrypted } = await listEntries(file, kind, gzip);
    validateEntries(entries);
    if (encrypted) throw httpError(400, 'Arsip terenkripsi; hapus kata sandi lalu unggah ulang.');

    const maxEntries = Math.max(1, Number(getSetting('max_zip_entries', 10000)) || 10000);
    if (entries.length > maxEntries) {
      throw httpError(413, `Arsip berisi ${entries.length} entri; batas ${maxEntries}.`);
    }
    const totalBytes = entries.reduce((n, e) => n + (e.dir ? 0 : Number(e.size) || 0), 0);
    const maxExtractMb = Math.max(1, Number(getSetting('max_extract_mb', 2048)) || 2048);
    if (totalBytes > maxExtractMb * MiB) {
      throw httpError(413, `Ukuran hasil ekstrak ${(totalBytes / MiB).toFixed(1)} MiB melebihi batas ${maxExtractMb} MiB.`);
    }
    const compressed = fs.statSync(file).size;
    if (totalBytes > 64 * MiB && compressed > 0 && totalBytes > compressed * 150) {
      throw httpError(413, 'Arsip mencurigakan (rasio kompresi ekstrem), kemungkinan zip bomb.');
    }

    const rootInfo = detectRoot(entries);
    const pkg = await readPackage(file, kind, gzip, entries, rootInfo);
    const waScan = await scanWhatsAppCode(file, kind, gzip, entries, rootInfo, pkg);
    const whatsapp = detectWhatsApp(entries, rootInfo, pkg, waScan);
    return {
      kind,
      gzip,
      entries: entries.length,
      files: entries.filter((e) => !e.dir).length,
      bytes: totalBytes,
      compressed,
      root: rootInfo.root,
      stripRoot: rootInfo.stripRoot,
      package: pkg,
      whatsapp,
      hasStartScript: !!(pkg && pkg.start),
      mainFile: (pkg && pkg.main) || '',
    };
  }

  function findSource(staging, info, stripRoot) {
    if (!stripRoot || !info.root) return staging;
    const candidate = path.join(staging, info.root);
    try {
      if (fs.statSync(candidate).isDirectory()) return candidate;
    } catch {}
    return staging;
  }

  function scanTree(dir) {
    let files = 0;
    let bytes = 0;
    const stack = [dir];
    while (stack.length) {
      const current = stack.pop();
      let list = [];
      try {
        list = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const item of list) {
        const full = path.join(current, item.name);
        const stat = fs.lstatSync(full);
        if (stat.isSymbolicLink()) {
          const rel = path.relative(dir, full).split(path.sep).join('/');
          throw httpError(400, `Arsip menghasilkan symlink (${rel}); dibatalkan.`);
        }
        if (stat.isDirectory()) stack.push(full);
        else if (stat.isFile()) {
          files += 1;
          bytes += stat.size;
        }
      }
    }
    return { files, bytes };
  }

  function countOverwrite(source, dest) {
    let count = 0;
    const stack = [['', source]];
    while (stack.length) {
      const [rel, current] = stack.pop();
      let list = [];
      try {
        list = fs.readdirSync(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const item of list) {
        const childRel = rel ? `${rel}/${item.name}` : item.name;
        const full = path.join(current, item.name);
        const stat = fs.lstatSync(full);
        if (stat.isDirectory()) stack.push([childRel, full]);
        else if (fs.existsSync(path.join(dest, childRel))) count += 1;
      }
    }
    return count;
  }

  async function extractFromArchive(file, kind, gzip, staging, excludeNodeModules) {
    if (kind === 'tar') {
      if (!hasTool('tar')) throw httpError(500, 'Binary tar tidak tersedia di sistem.');
      const args = [`-x${gzip ? 'z' : ''}f`, file, '-C', staging, '--no-same-owner', '--no-same-permissions'];
      if (excludeNodeModules) {
        for (const pat of ['node_modules', '*/node_modules/*', '.git', '*/.git/*', '.cache', '*/.cache/*', '__MACOSX', '*/.DS_Store', '.DS_Store']) {
          args.push(`--exclude=${pat}`);
        }
      }
      await run('tar', args, { timeout: 15 * 60 * 1000 });
      return;
    }
    const excludes = ['__MACOSX/*', '*/.DS_Store', '.DS_Store'];
    if (excludeNodeModules) excludes.push('node_modules/*', '*/node_modules/*', '.git/*', '*/.git/*', '.cache/*', '*/.cache/*');
    if (hasTool('unzip')) {
      await run('unzip', ['-qq', '-o', file, '-d', staging, '-x', ...excludes], { timeout: 15 * 60 * 1000 });
      return;
    }
    if (hasTool('7z')) {
      const args = ['x', '-y', `-o${staging}`, file];
      for (const pat of excludes) args.push(`-x!${pat}`);
      await run('7z', args, { timeout: 15 * 60 * 1000 });
      return;
    }
    throw httpError(500, 'Tidak ada unzip/7z yang tersedia untuk mengekstrak arsip.');
  }

  async function extract(file, { info, dest, mode = 'merge', stripRoot = true, excludeNodeModules = true, onProgress } = {}) {
    if (!dest) throw httpError(400, 'Tujuan ekstrak tidak ditentukan.');
    const meta = info || (await inspect(file));
    const kind = meta.kind || kindOf(file);
    const gzip = kind === 'tar' ? (meta.gzip !== undefined ? !!meta.gzip : tarIsGzip(file)) : true;
    const staging = ensureDir(path.join(tmpRoot, `extract-${randomId(8)}`));
    try {
      onProgress?.('extract');
      await extractFromArchive(file, kind, gzip, staging, excludeNodeModules !== false);
      const source = findSource(staging, meta, stripRoot !== false);
      onProgress?.('verify');
      const stats = scanTree(source);
      const overwritten = mode === 'replace' ? 0 : countOverwrite(source, dest);
      onProgress?.('finalize');
      ensureDir(path.dirname(dest));
      if (mode === 'replace') {
        const trash = `${dest}.trash-${Date.now()}`;
        let moved = false;
        if (fs.existsSync(dest)) {
          sandbox?.grantPanelAccess(path.dirname(dest));
          fs.renameSync(dest, trash);
          moved = true;
        }
        try {
          fs.renameSync(source, dest);
        } catch (err) {
          if (moved) {
            try {
              fs.renameSync(trash, dest);
            } catch {}
          }
          throw err;
        }
        if (moved) {
          sandbox?.grantPanelAccess(trash, { recursive: true });
          fs.rmSync(trash, { recursive: true, force: true });
          if (fs.existsSync(trash)) sandbox?.removeTree(trash);
        }
      } else {
        ensureDir(dest);
        sandbox?.grantPanelAccess(dest);
        await copyTreeMerge(source, dest);
      }
      // Normalisasi kepemilikan pohon hasil ekstrak: bila user Unix aplikasi
      // sudah ada, file/folder hasil salinan (buatan panel) diserahkan
      // kepadanya dan ACL panel diperbaiki (mask rwx) untuk operasi
      // file-manager berikutnya. App baru yang belum pernah start: no-op, provisioning
      // saat start pertama yang akan men-chown.
      const slug = slugFromDest(dest);
      if (sandbox && slug) {
        sandbox.chownToAppUser(slug, dest, { recursive: true });
        sandbox.grantPanelAccess(dest, { recursive: true, force: true });
      }
      return { ...stats, overwritten, mode, kind, gzip, entries: meta.entries || 0 };
    } finally {
      try {
        fs.rmSync(staging, { recursive: true, force: true });
      } catch {}
    }
  }

  return {
    tmpRoot,
    inspect,
    extract,
    saveUpload,
    cleanupTmp,
    cleanupFile,
    kindOf,
    maxZipMb,
    hasTool,
  };
}

module.exports = { createArchive };
