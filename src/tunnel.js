'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { ensureDir } = require('./util');

function cloudflaredAsset(arch = process.arch) {
  if (arch === 'x64') return 'cloudflared-linux-amd64';
  if (arch === 'arm64') return 'cloudflared-linux-arm64';
  throw new Error(`Arsitektur ${arch} tidak didukung untuk unduhan cloudflared.`);
}

function createTunnel({ dataDir, port, broadcast, audit, getSetting, setSetting }) {
  const binDir = ensureDir(path.join(dataDir, 'bin'));
  const binFile = path.join(binDir, 'cloudflared');
  const logFile = path.join(dataDir, 'cloudflared.log');
  // Mode tunnel: 'quick' (default, URL berganti tiap restart),
  // 'token' (remote-managed, andal: TUNNEL_TOKEN + PUBLIC_URL),
  // 'named' (config lokal: TUNNEL_NAME / TUNNEL_CONFIG + PUBLIC_URL),
  // 'tailscale' (Tailscale Funnel: URL tetap *.ts.net, tanpa domain; butuh `tailscale up`).
  const mode = String(process.env.TUNNEL_MODE || 'quick').toLowerCase();
  const publicUrl = String(process.env.PUBLIC_URL || getSetting('tunnel_public_url', '') || '').replace(/\/+$/, '');
  const modeLabel =
    mode === 'token' ? 'Named Tunnel (token)'
    : mode === 'named' ? 'Named Tunnel'
    : mode === 'tailscale' ? 'Tailscale Funnel'
    : 'Quick Tunnel';
  const tailscaleBin = process.env.TAILSCALE_BIN || 'tailscale';

  function spawnArgs() {
    if (mode === 'token') return ['tunnel', '--no-autoupdate', 'run', '--token', process.env.TUNNEL_TOKEN || ''];
    if (mode === 'named') {
      const args = ['tunnel', '--no-autoupdate'];
      const cfg = process.env.TUNNEL_CONFIG || path.join(process.env.HOME || '', '.cloudflared', 'config.yml');
      if (cfg) args.push('--config', cfg);
      args.push('run');
      if (process.env.TUNNEL_NAME) args.push(process.env.TUNNEL_NAME);
      return args;
    }
    return ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'];
  }

  function configError() {
    if (mode === 'token' && !process.env.TUNNEL_TOKEN) return 'TUNNEL_MODE=token tetapi TUNNEL_TOKEN belum diisi. Isi di ~/.config/nodepanel/env lalu restart service panel.';
    if (mode === 'named' && !publicUrl) return 'TUNNEL_MODE=named butuh PUBLIC_URL. Isi di ~/.config/nodepanel/env lalu restart service panel.';
    if (mode === 'token' && !publicUrl) return 'TUNNEL_MODE=token butuh PUBLIC_URL. Isi di ~/.config/nodepanel/env lalu restart service panel.';
    return '';
  }
  let child = null;
  let retryTimer = null;
  let intentional = false;
  let state = { status: 'stopped', url: '', error: '', pid: null, startedAt: null };

  function update(patch) {
    state = { ...state, ...patch };
    broadcast({ type: 'tunnel', tunnel: publicState() });
  }

  function publicState() {
    const tok = String(process.env.TUNNEL_TOKEN || '');
    return {
      status: state.status,
      url: state.url,
      error: state.error,
      pid: state.pid,
      startedAt: state.startedAt,
      auto: !!getSetting('tunnel_auto', true),
      mode,
      modeLabel,
      publicUrl,
      tokenSet: tok.length > 0,
      tokenTail: tok ? '••••' + tok.slice(-4) : '',
      envLocked: !!String(process.env.TUNNEL_MODE || '').trim(),
    };
  }

  function systemBinary() {
    try {
      return execFileSync('which', ['cloudflared'], { encoding: 'utf8' }).trim() || null;
    } catch {
      return null;
    }
  }

  async function ensureBinary() {
    if (fs.existsSync(binFile)) return binFile;
    const sys = systemBinary();
    if (sys) return sys;
    update({ status: 'downloading', error: '' });
    const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${cloudflaredAsset()}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Unduhan cloudflared gagal (${res.status})`);
    const tmp = `${binFile}.part`;
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(tmp, buf);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, binFile);
    return binFile;
  }

  function writeLog(text) {
    try {
      fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${text}\n`);
    } catch {}
  }

  function startTailscaleFunnel() {
    execFileSync(tailscaleBin, ['funnel', '--bg', String(port)], { encoding: 'utf8', timeout: 30000 });
    const raw = execFileSync(tailscaleBin, ['status', '--json'], { encoding: 'utf8', timeout: 15000 });
    const info = JSON.parse(raw);
    const dns = String(info?.Self?.DNSName || '').replace(/\.$/, '');
    if (!dns) throw new Error('DNSName Tailscale tidak ditemukan dari `tailscale status`.');
    return `https://${dns}`;
  }

  async function start({ manual = false } = {}) {
    if (child) return publicState();
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (mode === 'tailscale') {
      intentional = false;
      update({ status: 'starting', error: '', url: '' });
      try {
        const url = startTailscaleFunnel();
        update({ status: 'running', url, error: '', pid: null, startedAt: Date.now() });
        setSetting('tunnel_url', url);
        audit.log({ action: 'tunnel.connect', detail: url });
        if (manual) audit.log({ action: 'tunnel.start', detail: modeLabel });
      } catch (err) {
        const out = String(err.stderr || err.stdout || err.message || err);
        const url = out.match(/https:\/\/login\.tailscale\.com\/\S+/)?.[0] || '';
        const detail = url
          ? `Funnel belum diaktifkan di tailnet. Aktifkan sekali di ${url}`
          : String(out || '').split('\n').filter(Boolean).slice(-2).join(' ');
        update({
          status: 'error',
          error: `Tailscale Funnel gagal: ${detail}${url ? '' : ' — pastikan sudah login (`tailscale up`) dan daemon berjalan.'}`,
        });
      }
      return publicState();
    }
    const cfgErr = configError();
    if (cfgErr) {
      update({ status: 'error', error: cfgErr });
      return publicState();
    }
    intentional = false;
    update({ status: 'starting', error: '', url: '' });
    let bin;
    try {
      bin = await ensureBinary();
    } catch (err) {
      update({ status: 'error', error: err.message });
      return publicState();
    }
    update({ status: 'starting' });
    child = spawn(bin, spawnArgs(), {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    update({ pid: child.pid, startedAt: Date.now(), status: 'starting' });

    const handle = (buf) => {
      const text = buf.toString();
      writeLog(text.trim());
      const match = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (match && match[0] !== state.url) {
        update({ url: match[0], status: 'running', error: '' });
        setSetting('tunnel_url', match[0]);
        audit.log({ action: 'tunnel.connect', detail: match[0] });
      } else if (mode !== 'quick' && publicUrl && /Registered tunnel connection|Connection .* registered/i.test(text)) {
        if (state.url !== publicUrl || state.status !== 'running') {
          update({ url: publicUrl, status: 'running', error: '' });
          setSetting('tunnel_url', publicUrl);
          audit.log({ action: 'tunnel.connect', detail: publicUrl });
        }
      }
    };
    child.stdout.on('data', handle);
    child.stderr.on('data', handle);
    child.on('error', (err) => {
      writeLog(`error: ${err.message}`);
      update({ status: 'error', error: err.message });
    });
    child.on('exit', (code, signal) => {
      child = null;
      if (intentional) {
        update({ status: 'stopped', pid: null });
        return;
      }
      update({
        status: 'error',
        pid: null,
        error: `Tunnel berhenti (kode ${code}${signal ? `, ${signal}` : ''}). Mencoba lagi…`,
      });
      audit.log({ action: 'tunnel.disconnect', detail: `kode ${code}` });
      retryTimer = setTimeout(() => start(), 5000);
      retryTimer.unref?.();
    });
    if (manual) audit.log({ action: 'tunnel.start', detail: modeLabel });
    return publicState();
  }

  function stop({ manual = false } = {}) {
    intentional = true;
    if (mode === 'tailscale') {
      try {
        execFileSync(tailscaleBin, ['funnel', 'reset'], { encoding: 'utf8', timeout: 15000 });
      } catch {}
      update({ status: 'stopped', url: '', pid: null, error: '' });
      if (manual) audit.log({ action: 'tunnel.stop', detail: modeLabel });
      return publicState();
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (child) {
      try {
        child.kill('SIGTERM');
      } catch {}
      setTimeout(() => {
        if (child) {
          try {
            child.kill('SIGKILL');
          } catch {}
        }
      }, 4000).unref?.();
    }
    update({ status: 'stopped', url: '', pid: null, error: '' });
    if (manual) audit.log({ action: 'tunnel.stop', detail: modeLabel });
    return publicState();
  }

  function restart() {
    stop({ manual: true });
    setTimeout(() => start({ manual: true }), 800);
    return publicState();
  }

  function getUrl() {
    return state.status === 'running' ? state.url : state.url || '';
  }

  function autoStart() {
    const enabled = getSetting('tunnel_auto', true);
    if (enabled) start().catch(() => {});
  }

  return { start, stop, restart, getUrl, autoStart, publicState, ensureBinary, cloudflaredAsset };
}

module.exports = { createTunnel, cloudflaredAsset };
