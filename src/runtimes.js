'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { ensureDir } = require('./util');

const SUPPORTED = ['18', '20', '22', '24'];
const DIST = 'https://nodejs.org/dist';

// Sufiks distribusi resmi nodejs.org per arsitektur proses.
// process.arch: 'x64' | 'arm64' | 'arm' | … — hanya x64/arm64 didukung.
function distArch(arch = process.arch) {
  if (arch === 'x64') return 'x64';
  if (arch === 'arm64') return 'arm64';
  throw new Error(`Arsitektur ${arch} tidak didukung (hanya x64/arm64).`);
}

function createRuntimes(dataDir, log = () => {}, archOverride) {
  const ARCH = archOverride || process.arch;
  const base = ensureDir(path.join(dataDir, 'runtimes'));
  const indexFile = path.join(base, 'index.json');
  const pending = new Map();
  let indexCache = null;

  async function loadIndex() {
    if (indexCache) return indexCache;
    try {
      if (fs.existsSync(indexFile) && Date.now() - fs.statSync(indexFile).mtimeMs < 12 * 3600 * 1000) {
        indexCache = JSON.parse(fs.readFileSync(indexFile, 'utf8'));
        return indexCache;
      }
    } catch {}
    const res = await fetch(`${DIST}/index.json`);
    if (!res.ok) throw new Error(`Gagal mengambil daftar Node.js (${res.status})`);
    const data = await res.json();
    indexCache = data;
    fs.writeFileSync(indexFile, JSON.stringify(data));
    return data;
  }

  async function resolveVersion(major) {
    const fallback = { 18: '18.20.4', 20: '20.11.1', 22: '22.11.0', 24: '24.0.0' };
    try {
      const index = await loadIndex();
      const found = index.find((v) => String(v.version).startsWith(`v${major}.`));
      if (found) return String(found.version).slice(1);
    } catch (err) {
      log(`[node] Tidak dapat memuat index Node.js: ${err.message}`);
    }
    return fallback[major] || fallback[20];
  }

  function runtimeDir(version, arch = ARCH) {
    return path.join(base, `node-v${version}-linux-${distArch(arch)}`);
  }

  function installedVersion(major, arch = ARCH) {
    const suffix = distArch(arch);
    const re = new RegExp(`^node-v(\\d+)\\.(\\d+)\\.(\\d+)-linux-${suffix}$`);
    try {
      for (const name of fs.readdirSync(base)) {
        const m = re.exec(name);
        if (!m) continue;
        if (major && m[1] !== String(major)) continue;
        if (fs.existsSync(path.join(base, name, 'bin', 'node'))) {
          return `${m[1]}.${m[2]}.${m[3]}`;
        }
      }
    } catch {}
    return null;
  }

  function installedList(arch = ARCH) {
    const suffix = distArch(arch);
    const re = new RegExp(`^node-v(\\d+)\\.(\\d+)\\.(\\d+)-linux-${suffix}$`);
    const out = [];
    try {
      for (const name of fs.readdirSync(base)) {
        const m = re.exec(name);
        if (m && fs.existsSync(path.join(base, name, 'bin', 'node'))) out.push(`${m[1]}.${m[2]}.${m[3]}`);
      }
    } catch {}
    return out.sort();
  }

  async function download(url, dest, onProgress) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Unduhan gagal (${res.status}) ${url}`);
    const total = Number(res.headers.get('content-length')) || 0;
    let received = 0;
    const tmp = `${dest}.part`;
    await new Promise(async (resolve, reject) => {
      const stream = fs.createWriteStream(tmp);
      stream.on('error', reject);
      stream.on('finish', resolve);
      try {
        for await (const chunk of res.body) {
          received += chunk.length;
          if (!stream.write(chunk)) {
            await new Promise((r) => stream.once('drain', r));
          }
          if (onProgress) onProgress(received, total);
        }
        stream.end();
      } catch (err) {
        stream.destroy();
        reject(err);
      }
    });
    fs.renameSync(tmp, dest);
  }

  async function ensureVersion(version, arch = ARCH, opts = {}) {
    const suffix = distArch(arch);
    if (!version) version = '20';
    if (!SUPPORTED.includes(String(version))) version = '20';
    const existing = installedVersion(version, arch);
    if (existing) return { version: existing, dir: runtimeDir(existing, arch), bin: path.join(runtimeDir(existing, arch), 'bin', 'node') };

    // Progres unduhan/ekstraksi bisa ikut dikirim ke log aplikasi (Konsol)
    // lewat opts.onProgress. Bila unduhan yang sama sudah berjalan, cukup
    // menambahkan listener baru ke task yang sudah ada.
    const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
    if (pending.has(version)) {
      const entry = pending.get(version);
      if (onProgress) entry.listeners.add(onProgress);
      return entry.task;
    }
    const listeners = new Set();
    if (onProgress) listeners.add(onProgress);
    const emit = (msg) => {
      try {
        log(msg);
      } catch {}
      for (const fn of listeners) {
        try {
          fn(msg);
        } catch {}
      }
    };

    const task = (async () => {
      const exact = await resolveVersion(version);
      const dir = runtimeDir(exact, arch);
      if (fs.existsSync(path.join(dir, 'bin', 'node'))) {
        return { version: exact, dir, bin: path.join(dir, 'bin', 'node') };
      }
      emit(`[node] Mengunduh Node.js ${exact} (linux-${suffix})…`);
      const file = `node-v${exact}-linux-${suffix}.tar.gz`;
      const tmpFile = path.join(base, file);
      await download(`${DIST}/v${exact}/${file}`, tmpFile, (received, total) => {
        if (total && received % (8 * 1024 * 1024) < 65536) {
          emit(`[node] ${Math.round((received / total) * 100)}% (${(received / 1048576).toFixed(1)} MiB)`);
        }
      });
      // Verifikasi checksum resmi.
      try {
        const sums = await (await fetch(`${DIST}/v${exact}/SHASUMS256.txt`)).text();
        const line = sums.split('\n').find((l) => l.trim().endsWith(file));
        if (line) {
          const expected = line.trim().split(/\s+/)[0];
          const actual = crypto.createHash('sha256').update(fs.readFileSync(tmpFile)).digest('hex');
          if (expected !== actual) throw new Error('Checksum Node.js tidak cocok');
          emit('[node] Checksum SHA-256 terverifikasi');
        }
      } catch (err) {
        emit(`[node] Peringatan checksum: ${err.message}`);
      }
      await new Promise((resolve, reject) => {
        const p = spawn('tar', ['-xzf', tmpFile, '-C', base], { stdio: 'ignore' });
        p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error('Ekstraksi Node.js gagal'))));
        p.on('error', reject);
      });
      fs.rmSync(tmpFile, { force: true });
      if (!fs.existsSync(path.join(dir, 'bin', 'node'))) throw new Error('Runtime Node.js tidak lengkap');
      emit(`[node] Node.js ${exact} siap`);
      return { version: exact, dir, bin: path.join(dir, 'bin', 'node') };
    })();

    const entry = { task, listeners };
    pending.set(version, entry);
    try {
      return await task;
    } finally {
      pending.delete(version);
    }
  }

  return { SUPPORTED, ensureVersion, installedVersion, installedList, runtimeDir, resolveVersion, distArch };
}

module.exports = { createRuntimes, distArch };
