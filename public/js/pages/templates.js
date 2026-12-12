import { api, state } from '../api.js?v=2';
import { icon, esc, toast, modal } from '../ui.js';
import { pageHead } from './common.js';
import { openCreateServer } from '../create.js';

const META = {
  'discord-bot': {
    iconName: 'bot',
    accent: '#5865F2',
    files: ['index.js', 'commands/ping.js', 'events/ready.js', 'config.json', 'package.json'],
    hint: 'Bot Discord dengan slash command, health check HTTP, dan reconnect otomatis.',
  },
  'express-api': {
    iconName: 'api',
    accent: '#3F7D4E',
    files: ['index.js', 'routes/health.js', 'routes/items.js', 'package.json'],
    hint: 'REST API Express dengan CRUD contoh, health check, dan logger ringan.',
  },
  'telegram-bot': {
    iconName: 'send',
    accent: '#2AABEE',
    files: ['index.js', 'handlers/start.js', 'package.json'],
    hint: 'Bot Telegram polling dengan perintah /start, /help, dan webhook opsional.',
  },
  blank: {
    iconName: 'code',
    accent: '#504B38',
    files: ['index.js', 'package.json'],
    hint: 'Server Node.js minimal tanpa dependency. Mulai dari nol.',
  },
};

export async function mount(root) {
  let templates = [];
  let versions = state.versions || ['18', '20', '22', '24'];
  let installed = state.installed || [];

  async function load() {
    try {
      const data = await api('/api/templates');
      templates = data.templates || [];
      versions = data.versions || versions;
      installed = data.installed || installed;
      render();
    } catch (err) {
      toast(err.message, 'err');
    }
  }

  function render() {
    root.innerHTML = `
      ${pageHead({
        title: 'Template (Egg)',
        desc: 'Template siap pakai untuk membuat server Node.js. Setiap template menentukan file awal, perintah startup, dan dependency.',
        pill: `<span class="tag">${templates.length} template</span>`,
        actions: `<button class="btn" id="btnRefresh">${icon('refresh')} Muat ulang</button><button class="btn dk" id="btnCreate">${icon('plus')} Buat dari template</button>`,
      })}
      <section class="grid2">
        ${templates
          .map((t) => {
            const meta = META[t.id] || META.blank;
            return `<div class="card">
              <div class="ch" style="align-items:flex-start">
                <div class="row" style="gap:12px;align-items:flex-start">
                  <span style="width:44px;height:44px;border-radius:12px;background:#F8F3D9;border:1px solid #B9B28A;display:grid;place-items:center;flex:none;color:${meta.accent}">${icon(meta.iconName, 'width:22px;height:22px')}</span>
                  <div><h2 style="font-size:18px">${esc(t.short)}</h2><span class="tiny muted mono">${esc(t.id)}</span></div>
                </div>
                <span class="tag">Node.js</span>
              </div>
              <p class="small muted" style="margin:4px 0 12px;line-height:1.6">${esc(t.description || meta.hint)}</p>
              <div class="kvline"><span>File utama</span><b class="mono">${esc(t.mainFile || 'index.js')}</b></div>
              <div class="kvline"><span>Perintah startup</span><b class="mono">${esc(t.startCommand || `node ${t.mainFile || 'index.js'}`)}</b></div>
              <div class="kvline"><span>Isi awal</span><b>${meta.files.length} file</b></div>
              <div class="row wrap" style="margin-top:14px">
                <button class="btn bs dk" data-use="${esc(t.id)}">${icon('plus')} Buat server</button>
                <button class="btn bs" data-detail="${esc(t.id)}">${icon('eye')} Lihat detail</button>
              </div>
            </div>`;
          })
          .join('')}
      </section>
      <section class="card">
        <div class="ch"><h2>Runtime yang didukung</h2><span class="tiny muted">${installed.length} terpasang</span></div>
        <div class="grid4" style="gap:12px">
          ${versions
            .map((v) => {
              const inst = installed.find((x) => String(x).startsWith(`${v}.`));
              return `<div style="padding:14px;border:1px solid #B9B28A;border-radius:12px;background:#F8F3D9">
                <div class="row between"><b class="small">Node.js ${v}</b>${icon('hexagon')}</div>
                <div class="tiny muted" style="margin-top:6px">${inst ? esc(inst) : 'Belum terpasang'}</div>
                <div style="margin-top:10px">${inst ? '<span class="tag on">Siap</span>' : `<button class="btn bs" data-install="${v}">${icon('download')} Unduh</button>`}</div>
              </div>`;
            })
            .join('')}
        </div>
      </section>
      <section class="banner">
        ${icon('info')}
        <span class="grow">Template bisa disesuaikan setelah server dibuat. Semua file berada di folder aplikasi dan dapat diedit lewat File Manager.</span>
      </section>`;
    bind();
  }

  function bind() {
    root.querySelector('#btnRefresh')?.addEventListener('click', load);
    root.querySelector('#btnCreate')?.addEventListener('click', () => openCreateServer());
    root.querySelectorAll('[data-use]').forEach((b) => {
      b.addEventListener('click', () => openCreateServer({ template: b.dataset.use }));
    });
    root.querySelectorAll('[data-detail]').forEach((b) => {
      b.addEventListener('click', () => {
        const t = templates.find((x) => x.id === b.dataset.detail);
        if (!t) return;
        const meta = META[t.id] || META.blank;
        modal({
          title: t.short,
          body: `<p class="small" style="margin:0 0 14px;line-height:1.6">${esc(t.description || meta.hint)}</p>
            <div class="kvline"><span>ID template</span><b class="mono">${esc(t.id)}</b></div>
            <div class="kvline"><span>File utama</span><b class="mono">${esc(t.mainFile || 'index.js')}</b></div>
            <div class="kvline"><span>Perintah startup</span><b class="mono">${esc(t.startCommand || `node ${t.mainFile || 'index.js'}`)}</b></div>
            <div class="kvline"><span>Dependency awal</span><b>${esc(t.id === 'blank' ? 'tidak ada' : t.id === 'discord-bot' ? 'discord.js' : t.id === 'express-api' ? 'express' : 'node-telegram-bot-api')}</b></div>
            <div style="margin-top:14px"><span class="fl">Struktur file</span><div class="mono-box">${meta.files.map((f) => esc(f)).join('<br>')}</div></div>
            <p class="tiny muted" style="margin:14px 0 0">Runtime Node.js dipilih saat membuat server. Versi yang belum terpasang akan diunduh otomatis.</p>`,
          footer: [
            { label: 'Tutup' },
            {
              label: 'Gunakan template',
              cls: 'dk',
              onClick: ({ close }) => {
                close();
                openCreateServer({ template: t.id });
              },
            },
          ],
        });
      });
    });
    root.querySelectorAll('[data-install]').forEach((b) => {
      b.addEventListener('click', async () => {
        try {
          b.disabled = true;
          b.textContent = 'Mengunduh…';
          await api(`/api/runtimes/${b.dataset.install}/install`, { method: 'POST', body: {} });
          toast(`Node.js ${b.dataset.install} sedang diunduh`, 'ok');
        } catch (err) {
          toast(err.message, 'err');
          b.disabled = false;
          b.textContent = 'Unduh';
        }
      });
    });
  }

  await load();
  return null;
}
