#!/usr/bin/env node
/*
 * Mengekstrak font + CSS @font-face dari file mockup "NodePanel – Dashboard
 * Hosting Node.js.html" agar panel memakai tipografi yang sama persis (offline).
 * Jalankan: npm run fonts
 */
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const root = path.resolve(__dirname, '..');
const mockup = fs
  .readdirSync(root)
  .find((f) => f.startsWith('NodePanel') && f.endsWith('.html'));
if (!mockup) {
  console.error('Mockup HTML tidak ditemukan.');
  process.exit(1);
}

const html = fs.readFileSync(path.join(root, mockup), 'utf8');
const manifestMatch = html.match(/<script type="__bundler\/manifest">([\s\S]*?)<\/script>/);
const templateMatch = html.match(/<script type="__bundler\/template">([\s\S]*?)<\/script>/);
if (!manifestMatch || !templateMatch) {
  console.error('Struktur bundler tidak dikenali.');
  process.exit(1);
}
const manifest = JSON.parse(manifestMatch[1]);
const template = JSON.parse(templateMatch[1]);

const fontsDir = path.join(root, 'public', 'fonts');
fs.mkdirSync(fontsDir, { recursive: true });
fs.mkdirSync(path.join(root, 'public', 'css'), { recursive: true });

let extracted = 0;
for (const [uuid, entry] of Object.entries(manifest)) {
  if (!/^font\//.test(entry.mime)) continue;
  const raw = Buffer.from(entry.data, 'base64');
  const buf = entry.compressed ? zlib.gunzipSync(raw) : raw;
  fs.writeFileSync(path.join(fontsDir, `${uuid}.woff2`), buf);
  extracted += 1;
}

const styleMatch = template.match(/<style>([\s\S]*?)<\/style>/);
if (!styleMatch) {
  console.error('Blok @font-face tidak ditemukan.');
  process.exit(1);
}
let css = styleMatch[1];
// Space Grotesk di mockup sebagian merujuk ke fonts.gstatic.com; pakai salinan lokal.
const sgLocal = '3420117e-4e04-467f-91f0-2c3c0fb06eb7';
css = css.replace(/https:\/\/fonts\.gstatic\.com\/[^)"']+/g, `/fonts/${sgLocal}.woff2`);
css = css.replace(/url\("([0-9a-f-]{36})"\)/g, 'url("/fonts/$1.woff2")');
css = css.replace(/url\(([0-9a-f-]{36})\)/g, 'url("/fonts/$1.woff2")');
css = `/* Diekstrak otomatis dari mockup NodePanel (Google Fonts, lisensi SIL OFL). */\n${css}`;

fs.writeFileSync(path.join(root, 'public', 'css', 'fonts.css'), css);
console.log(`Selesai: ${extracted} font woff2 -> public/fonts, CSS -> public/css/fonts.css`);
