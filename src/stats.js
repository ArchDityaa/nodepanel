'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');

function readProcStat(pid) {
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const end = raw.lastIndexOf(')');
    if (end < 0) return null;
    const parts = raw.slice(end + 2).split(' ');
    // parts[0]=state, parts[1]=ppid, utime=field14 -> index 11, stime -> 12, starttime=field22 -> index 19
    const ppid = Number(parts[1]);
    const utime = Number(parts[11]);
    const stime = Number(parts[12]);
    const starttime = Number(parts[19]);
    return { pid, ppid, ticks: utime + stime, starttime };
  } catch {
    return null;
  }
}

function readRss(pid) {
  try {
    const statm = fs.readFileSync(`/proc/${pid}/statm`, 'utf8').trim().split(' ');
    return Number(statm[1]) * 4096;
  } catch {
    return 0;
  }
}

function buildTree() {
  let entries = [];
  try {
    entries = fs.readdirSync('/proc').filter((n) => /^\d+$/.test(n));
  } catch {
    return { byParent: new Map(), stats: new Map() };
  }
  const byParent = new Map();
  const stats = new Map();
  for (const name of entries) {
    const s = readProcStat(Number(name));
    if (!s) continue;
    stats.set(s.pid, s);
    if (!byParent.has(s.ppid)) byParent.set(s.ppid, []);
    byParent.get(s.ppid).push(s.pid);
  }
  return { byParent, stats };
}

function collectTree(rootPid, tree) {
  const out = [];
  const stack = [rootPid];
  while (stack.length) {
    const pid = stack.pop();
    if (!pid || out.includes(pid)) continue;
    out.push(pid);
    for (const child of tree.byParent.get(pid) || []) stack.push(child);
  }
  return out;
}

function readNet() {
  try {
    const raw = fs.readFileSync('/proc/net/dev', 'utf8');
    let rx = 0;
    let tx = 0;
    for (const line of raw.split('\n').slice(2)) {
      const idx = line.indexOf(':');
      if (idx < 0) continue;
      const name = line.slice(0, idx).trim();
      if (name === 'lo') continue;
      const nums = line.slice(idx + 1).trim().split(/\s+/).map(Number);
      rx += nums[0] || 0;
      tx += nums[8] || 0;
    }
    return { rx, tx };
  } catch {
    return { rx: 0, tx: 0 };
  }
}

function createStats({ db, dataDir, manager, broadcast }) {
  const history = new Map(); // slug -> [{t, cpu, mem}]
  const lastCpu = new Map(); // slug -> {ticks, at}
  const diskCache = new Map(); // slug -> {bytes, at}
  const host = { rx: 0, tx: 0, rxTotal: 0, txTotal: 0, rxRate: 0, txRate: 0, at: Date.now() };
  let last = { apps: {}, host: {} };
  let timer = null;
  let sampling = false;

  async function diskUsage(slug, force = false) {
    const cached = diskCache.get(slug);
    if (!force && cached && Date.now() - cached.at < 15000) return cached.bytes;
    const dir = path.join(dataDir, 'apps', slug);
    const bytes = await new Promise((resolve) => {
      execFile('du', ['-sb', dir], { timeout: 15000 }, (err, stdout) => {
        if (err) return resolve(cached?.bytes || 0);
        const n = Number(String(stdout).split(/\s+/)[0]);
        resolve(Number.isFinite(n) ? n : 0);
      });
    });
    diskCache.set(slug, { bytes, at: Date.now() });
    return bytes;
  }

  async function sample() {
    // Hindari sampel bertumpuk ketika pemindaian disk (du) lambat.
    if (sampling) return;
    sampling = true;
    try {
      const now = Date.now();
      const tree = buildTree();
      const apps = db.prepare('SELECT id, slug, name, port, mem_limit, disk_limit, node_version FROM apps').all();
      const out = {};
      const prevNet = readNet();
      if (host.at) {
        const dt = Math.max(0.5, (now - host.at) / 1000);
        if (prevNet.rx >= host.rx) host.rxRate = Math.max(0, (prevNet.rx - host.rx) / dt);
        if (prevNet.tx >= host.tx) host.txRate = Math.max(0, (prevNet.tx - host.tx) / dt);
      }
      host.rxTotal += Math.max(0, prevNet.rx - host.rx);
      host.txTotal += Math.max(0, prevNet.tx - host.tx);
      host.rx = prevNet.rx;
      host.tx = prevNet.tx;
      host.at = now;

      // Disk dihitung untuk semua app (termasuk yang berhenti) agar kartu disk
      // tidak tertahan di 0 setelah panel restart. Cache 15 detik di diskUsage.
      const diskBySlug = {};
      await Promise.all(
        apps.map(async (app) => {
          diskBySlug[app.slug] = await diskUsage(app.slug).catch(() => diskCache.get(app.slug)?.bytes || 0);
        })
      );

      const updates = {};
      for (const app of apps) {
        const st = manager.states.get(app.slug);
        const running = st && st.child && st.pid;
        let disk = diskBySlug[app.slug] || 0;
        if (!running) {
          const entry = { cpu: 0, mem: 0, disk, uptime: 0, pid: null, status: st?.status || 'stopped' };
          out[app.slug] = entry;
          push(app.slug, now, 0, 0, disk);
          // Tetap kirim sampel agar grafik client ikut turun ke nol saat berhenti.
          updates[app.slug] = { t: now, cpu: 0, mem: 0, disk };
          continue;
        }
        // Kuota disk per aplikasi (kolom disk_limit, satuan MiB): hentikan bila terlampaui.
        // Nilai dari cache bisa basi (mis. file baru saja dihapus) — verifikasi dengan
        // pengukuran segar sebelum menghentikan aplikasi agar restart tidak terbunuh ulang.
        const diskLimitBytes = Number(app.disk_limit) > 0 ? Number(app.disk_limit) * 1024 * 1024 : 0;
        if (diskLimitBytes && disk > diskLimitBytes) {
          disk = await diskUsage(app.slug, true).catch(() => disk);
        }
        if (diskLimitBytes && disk > diskLimitBytes) {
          manager.append(
            app.slug,
            `[daemon] Kuota disk terlampaui (${(disk / 1048576).toFixed(0)} MiB > ${app.disk_limit} MiB). Aplikasi dihentikan.`,
            'daemon'
          );
          manager.stop(app.slug).catch(() => {});
          const entry = { cpu: 0, mem: 0, disk, uptime: 0, pid: null, status: 'stopped' };
          out[app.slug] = entry;
          push(app.slug, now, 0, 0, disk);
          updates[app.slug] = { t: now, cpu: 0, mem: 0, disk };
          continue;
        }
        const pids = collectTree(st.pid, tree);
        let ticks = 0;
        let rss = 0;
        for (const pid of pids) {
          const s = tree.stats.get(pid);
          if (s) ticks += s.ticks;
          rss += readRss(pid);
        }
        const prev = lastCpu.get(app.slug);
        let cpu = 0;
        if (prev && now > prev.at) {
          const dt = (now - prev.at) / 1000;
          cpu = ((ticks - prev.ticks) / 100 / dt) * 100;
        }
        // Persen dari SATU core; app multi-core (custom resource >100%) bisa
        // melewati 100 — UI membandingkannya terhadap kuota cpu_limit.
        cpu = Math.max(0, Math.round(cpu * 10) / 10);
        lastCpu.set(app.slug, { ticks, at: now });
        const entry = {
          cpu,
          mem: rss,
          disk,
          uptime: st.startedAt ? now - st.startedAt : 0,
          pid: st.pid,
          status: st.status,
        };
        out[app.slug] = entry;
        push(app.slug, now, cpu, rss, disk);
        updates[app.slug] = { t: now, cpu, mem: rss, disk };
      }

      // Bersihkan app yang sudah dihapus.
      for (const slug of history.keys()) {
        if (!out[slug]) {
          history.delete(slug);
          lastCpu.delete(slug);
          diskCache.delete(slug);
        }
      }

      last = { apps: out, host: { ...host } };
      broadcast({ type: 'stats', apps: out, host: last.host, sample: updates });
    } finally {
      sampling = false;
    }
  }

  function push(slug, t, cpu, mem, disk) {
    let list = history.get(slug);
    if (!list) {
      list = [];
      history.set(slug, list);
    }
    list.push({ t, cpu, mem, disk });
    if (list.length > 150) list.splice(0, list.length - 150);
  }

  function start() {
    if (timer) return;
    sample().catch(() => {});
    timer = setInterval(() => sample().catch(() => {}), 2000);
    timer.unref?.();
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
  }

  function snapshot() {
    return {
      apps: last.apps,
      host: last.host,
      history: Object.fromEntries(history),
    };
  }

  return { start, stop, snapshot, diskUsage };
}

module.exports = { createStats };
