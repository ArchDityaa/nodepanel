import { icon, esc } from '../ui.js';
import { pageHead } from './common.js';

// Data statis developer — sumber: profil publik GitHub API (2026-12-13),
// sama dengan seksi "Pembuat & Developer" di README.md. Jangan tambahkan
// kontak pribadi (email dsb.) yang tidak tertera di profil publik.
const DEVELOPERS = [
  {
    name: 'NPX Rdityaa',
    username: 'ArchDityaa',
    avatar: 'https://avatars.githubusercontent.com/u/207887164?v=4',
    initials: 'AR',
    role: 'Pembuat & maintainer',
    desc: 'Arsitektur panel, process engine, terminal PTY, dan seluruh fitur inti.',
    contributions: 32,
    profile: 'https://github.com/ArchDityaa',
    repo: 'https://github.com/ArchDityaa/nodepanel',
  },
  {
    name: 'Airaa Cheisyaa',
    username: 'syaaikoo',
    avatar: 'https://avatars.githubusercontent.com/u/182277486?v=4',
    initials: 'AC',
    role: 'Kontributor awal',
    desc: 'Fondasi awal panel & perbaikan awal. Surabaya, Jawa Timur.',
    contributions: 6,
    profile: 'https://github.com/syaaikoo',
    repo: '',
  },
];

function devCard(d) {
  return `<div class="card dev-card">
    <div class="ch"><h2>${esc(d.name)}</h2><span class="tag">${esc(d.role)}</span></div>
    <div class="dev-head">
      <span class="dev-avatar" aria-hidden="true">${esc(d.initials)}</span>
      <img class="dev-photo" src="${esc(d.avatar)}" width="96" height="96" alt="Avatar ${esc(d.username)}" decoding="async" referrerpolicy="no-referrer"
        onload="this.classList.add('ok');this.previousElementSibling.classList.add('hide')"
        onerror="this.remove()">
      <div class="dev-id">
        <b>${esc(d.name)}</b>
        <span class="muted mono">@${esc(d.username)}</span>
        <span class="muted">${esc(d.desc)}</span>
      </div>
    </div>
    <div class="kvline"><span>GitHub</span><b class="mono">${esc(d.username)}</b></div>
    <div class="kvline"><span>Kontribusi di repo ini</span><b>${d.contributions} commit</b></div>
    <div class="row wrap" style="margin-top:14px">
      <a class="btn" href="${esc(d.profile)}" target="_blank" rel="noopener">${icon('external')} Profil GitHub</a>
      ${d.repo ? `<a class="btn dk" href="${esc(d.repo)}" target="_blank" rel="noopener">${icon('hexagon')} Repo NodePanel</a>` : ''}
    </div>
  </div>`;
}

export async function mount(root) {
  root.innerHTML = `
    ${pageHead({
      title: 'Developer',
      desc: 'Pembuat dan developer NodePanel — profil publik dan kontribusi mereka di repo ini.',
      pill: `<span class="tag">${icon('users')} ${esc(String(DEVELOPERS.length))} developer</span>`,
    })}
    <section class="grid2">${DEVELOPERS.map(devCard).join('')}</section>
    <section class="card">
      <div class="ch"><h2>Tentang NodePanel</h2>${icon('hexagon')}</div>
      <div class="kvline"><span>Lisensi</span><b>MIT — lihat berkas LICENSE di repo</b></div>
      <div class="kvline"><span>Teknologi inti</span><b>Node.js · Express · SQLite (node:sqlite) · WebSocket · xterm.js</b></div>
      <div class="kvline"><span>Repo</span><b class="mono"><a href="https://github.com/ArchDityaa/nodepanel" target="_blank" rel="noopener">github.com/ArchDityaa/nodepanel</a></b></div>
      <p class="muted small" style="margin:12px 0 0">Info yang sama (termasuk tautan profil) juga tersedia di README.md bagian “Pembuat &amp; Developer”. Angka kontribusi adalah snapshot dari GitHub pada Desember 2026.</p>
    </section>`;
}
