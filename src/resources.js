'use strict';
/**
 * Custom resource per server (ala Pterodactyl): CPU/RAM/swap/disk/PID/IO.
 *
 * Konvensi unlimited (sama seperti Pterodactyl untuk CPU/RAM/disk):
 * - cpu_limit   : persen dari 1 core (100 = 1 vCPU). 0 = unlimited.
 * - mem_limit   : MiB. 0 = unlimited.
 * - disk_limit  : MiB. 0 = unlimited (pemantau disk panel melewatkannya).
 * - swap_limit  : MiB. 0 = swap mati (batas lama), -1 = unlimited, >0 = plafon MiB.
 * - pids_limit  : jumlah proses/thread (cgroup TasksMax). 0 = unlimited.
 * - io_weight   : bobot IO relatif cgroup (10–1000). 0 = default systemd.
 *
 * Field resource hanya boleh diubah administrator; modul ini hanya
 * menormalisasi/memvalidasi nilai, penegakan hak ada di src/apps.js.
 */

const RESOURCE_FIELDS = ['cpu_limit', 'mem_limit', 'disk_limit', 'swap_limit', 'pids_limit', 'io_weight'];

// Nama alias API yang diterima selain nama kolom.
const FIELD_ALIASES = {
  cpu_percent: 'cpu_limit',
  cpu_pct: 'cpu_limit',
  memory_mb: 'mem_limit',
  memory_limit: 'mem_limit',
  disk_mb: 'disk_limit',
  swap_mb: 'swap_limit',
  tasks_limit: 'pids_limit',
  pids: 'pids_limit',
};

const FIELD_LABELS = {
  cpu_limit: 'CPU',
  mem_limit: 'Memori',
  disk_limit: 'Disk',
  swap_limit: 'Swap',
  pids_limit: 'Proses (PID)',
  io_weight: 'IO weight',
};

const DEFAULTS = {
  cpu_limit: 100,
  mem_limit: 1024,
  disk_limit: 5120,
  swap_limit: 0,
  pids_limit: 512,
  io_weight: 0,
};

function fail(message) {
  const err = new Error(message);
  err.status = 400;
  return err;
}

function toNumber(value, label) {
  if (value === 'unlimited' || value === 'infinity' || value === Infinity) return null; // penanda unlimited
  if (value === null || value === undefined || value === '') return undefined; // tidak diisi
  const n = Number(value);
  if (!Number.isFinite(n)) throw fail(`${label} harus berupa angka (atau 0 untuk unlimited).`);
  return n;
}

function normalizeCpu(value) {
  const n = toNumber(value, 'CPU');
  if (n === undefined) return undefined;
  if (n === null) return 0;
  if (n < 0) throw fail('CPU tidak boleh negatif. Gunakan 0 untuk unlimited.');
  if (n > 0 && n < 5) throw fail('CPU minimum 5% (0,05 core) atau 0 untuk unlimited.');
  if (n > 10000) throw fail('CPU maksimum 10000% (100 core).');
  return Math.round(n);
}

function normalizeMiB(value, label) {
  const n = toNumber(value, label);
  if (n === undefined) return undefined;
  if (n === null) return 0;
  if (n < 0) throw fail(`${label} tidak boleh negatif. Gunakan 0 untuk unlimited.`);
  if (n > 0 && n < 32) throw fail(`${label} minimum 32 MiB atau 0 untuk unlimited.`);
  if (n > 1024 * 1024) throw fail(`${label} maksimum 1048576 MiB (1 TiB).`);
  return Math.floor(n);
}

function normalizeSwap(value) {
  const n = toNumber(value, 'Swap');
  if (n === undefined) return undefined;
  if (n === null) return -1;
  if (n === -1 || n === 0) return n;
  if (n < 0) throw fail('Swap hanya boleh -1 (unlimited), 0 (mati), atau MiB positif.');
  if (n < 32) throw fail('Swap minimum 32 MiB, 0 untuk mati, atau -1 untuk unlimited.');
  if (n > 1024 * 1024) throw fail('Swap maksimum 1048576 MiB (1 TiB).');
  return Math.floor(n);
}

function normalizePids(value) {
  const n = toNumber(value, 'Proses (PID)');
  if (n === undefined) return undefined;
  if (n === null) return 0;
  if (n < 0) throw fail('Proses (PID) tidak boleh negatif. Gunakan 0 untuk unlimited.');
  if (n > 0 && n < 16) throw fail('Proses (PID) minimum 16 atau 0 untuk unlimited.');
  if (n > 1048576) throw fail('Proses (PID) maksimum 1048576.');
  return Math.floor(n);
}

function normalizeIoWeight(value) {
  const n = toNumber(value, 'IO weight');
  if (n === undefined) return undefined;
  if (n === null) return 0;
  if (n === 0) return 0;
  if (n < 10 || n > 1000) throw fail('IO weight harus 0 (default) atau antara 10–1000.');
  return Math.round(n);
}

const NORMALIZERS = {
  cpu_limit: normalizeCpu,
  mem_limit: (v) => normalizeMiB(v, 'Memori'),
  disk_limit: (v) => normalizeMiB(v, 'Disk'),
  swap_limit: normalizeSwap,
  pids_limit: normalizePids,
  io_weight: normalizeIoWeight,
};

/** Petakan alias API ke nama kolom resource. */
function canonicalField(key) {
  if (RESOURCE_FIELDS.includes(key)) return key;
  return FIELD_ALIASES[key] || null;
}

/**
 * Ambil subset resource dari payload (termasuk alias), dinormalisasi.
 * Field yang tidak diisi tidak ikut. Melempar error 400 untuk nilai buruk.
 */
function extractResources(input = {}) {
  const out = {};
  for (const key of Object.keys(input || {})) {
    const field = canonicalField(key);
    if (!field) continue;
    const value = NORMALIZERS[field](input[key]);
    if (value !== undefined) out[field] = value;
  }
  return out;
}

/**
 * Lengkapi resource dari payload/default.
 * - admin/trusted (canSet=true): nilai payload dipakai, sisanya dari defaults.
 * - selain itu: payload diabaikan, semua dari defaults (panel yang menentukan).
 */
function resolveResources(input = {}, { canSet = false, defaults = {} } = {}) {
  const picked = canSet ? extractResources(input) : {};
  const out = {};
  for (const field of RESOURCE_FIELDS) {
    const fallback = defaults[field] !== undefined ? defaults[field] : DEFAULTS[field];
    out[field] = picked[field] !== undefined ? picked[field] : fallback;
  }
  return out;
}

function formatValue(field, value) {
  const n = Number(value);
  switch (field) {
    case 'cpu_limit':
      return n > 0 ? `${n}%` : '∞ unlimited';
    case 'mem_limit':
    case 'disk_limit':
      return n > 0 ? `${n} MiB` : '∞ unlimited';
    case 'swap_limit':
      if (n === -1) return '∞ unlimited';
      return n > 0 ? `${n} MiB` : 'mati (0)';
    case 'pids_limit':
      return n > 0 ? `${n}` : '∞ unlimited';
    case 'io_weight':
      return n > 0 ? `${n}` : 'default (0)';
    default:
      return String(value);
  }
}

/** Ringkasan perubahan resource untuk audit, mis. "CPU 100%→0 (∞), Memori 1024 MiB→2048 MiB". */
function diffResources(before = {}, after = {}) {
  const parts = [];
  for (const field of RESOURCE_FIELDS) {
    if (after[field] === undefined) continue;
    const oldV = before[field] === undefined ? DEFAULTS[field] : Number(before[field]);
    const newV = Number(after[field]);
    if (oldV !== newV) parts.push(`${FIELD_LABELS[field]} ${formatValue(field, oldV)}→${formatValue(field, newV)}`);
  }
  return parts.join(', ');
}

/** Objek resources untuk respons API (termasuk penanda unlimited + turunan yang praktis). */
function describeResources(app = {}) {
  const cpu = Number(app.cpu_limit) || 0;
  const mem = Number(app.mem_limit) || 0;
  const disk = Number(app.disk_limit) || 0;
  const swap = Number(app.swap_limit) || 0;
  const pids = app.pids_limit === undefined || app.pids_limit === null ? DEFAULTS.pids_limit : Number(app.pids_limit);
  const io = Number(app.io_weight) || 0;
  return {
    cpu_percent: cpu,
    cpu_limit: cpu,
    cpu_cores: cpu > 0 ? cpu / 100 : null,
    mem_limit: mem,
    memory_mb: mem,
    disk_limit: disk,
    swap_limit: swap,
    pids_limit: pids,
    io_weight: io,
    backup_limit: Number(app.backup_limit) || 0,
    unlimited: {
      cpu: cpu === 0,
      memory: mem === 0,
      disk: disk === 0,
      swap: swap === -1,
      pids: pids === 0,
    },
  };
}

module.exports = {
  RESOURCE_FIELDS,
  FIELD_LABELS,
  DEFAULTS,
  canonicalField,
  extractResources,
  resolveResources,
  formatValue,
  diffResources,
  describeResources,
  normalizeCpu,
  normalizeMiB,
  normalizeSwap,
  normalizePids,
  normalizeIoWeight,
};
