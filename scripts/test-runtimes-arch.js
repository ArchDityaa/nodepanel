'use strict';
// Uji pemetaan arsitektur Fase H tanpa mesin ARM & tanpa unduhan.
// Jalankan: node scripts/test-runtimes-arch.js  →  semua baris PASS
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRuntimes, distArch } = require('../src/runtimes');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'np-arch-'));
assert.strictEqual(distArch('x64'), 'x64', 'distArch x64');
assert.strictEqual(distArch('arm64'), 'arm64', 'distArch arm64');
assert.throws(() => distArch('ia32'), /tidak didukung/, 'distArch arch lain: error eksplisit');

function fakeInstalled(rt, version) {
  const dir = rt.runtimeDir(version);
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin', 'node'), '#!/bin/sh\nexit 0\n');
  return dir;
}

const arm = createRuntimes(tmp, () => {}, 'arm64');
fakeInstalled(arm, '20.20.2');
assert.strictEqual(arm.installedVersion('20'), '20.20.2', 'arm64: versi terdeteksi');
assert.deepStrictEqual(arm.installedList(), ['20.20.2'], 'arm64: list');
assert.ok(arm.runtimeDir('20.20.2').endsWith('linux-arm64'), 'arm64: suffix folder');

const x64 = createRuntimes(tmp, () => {}, 'x64');
assert.strictEqual(x64.installedVersion('20'), null, 'x64: folder arm64 tidak terbaca sebagai x64');

assert.throws(() => createRuntimes(tmp, () => {}, 'ia32').runtimeDir('20.0.0'), /tidak didukung/, 'arch lain: error eksplisit');

console.log('PASS semua uji arsitektur Fase H');
fs.rmSync(tmp, { recursive: true, force: true });
