<div align="center">

<img src="docs/screenshots/konsol.png" alt="NodePanel — Konsol server dengan log real-time" width="100%">

<h1>NodePanel</h1>

<p><strong>Dashboard hosting Node.js yang berjalan sepenuhnya di mesin Anda.</strong><br>
Proses nyata, konsol log real-time, file manager, SQLite, backup, cron, dan akses publik lewat Cloudflare Quick Tunnel.</p>

<p>
  <img alt="Node.js" src="https://img.shields.io/badge/Node.js-%E2%89%A520-3C873A?logo=node.js&logoColor=white">
  <img alt="Express" src="https://img.shields.io/badge/Express-4.x-000000?logo=express&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?logo=sqlite&logoColor=white">
  <img alt="Cloudflare" src="https://img.shields.io/badge/Cloudflare-Quick%20Tunnel-F38020?logo=cloudflare&logoColor=white">
  <img alt="License" src="https://img.shields.io/badge/License-MIT-504B38">
  <img alt="No build step" src="https://img.shields.io/badge/frontend-vanilla%20JS-B9B28A">
</p>

<p>
  <a href="#mulai-cepat">Mulai cepat</a> ·
  <a href="#tangkapan-layar">Tangkapan layar</a> ·
  <a href="#fitur">Fitur</a> ·
  <a href="#api">API</a> ·
  <a href="#arsitektur">Arsitektur</a>
</p>

</div>

---

## Tentang

**NodePanel** adalah panel hosting Node.js *local-first*: seluruh kontrol ada di satu mesin,
tanpa VPS berbayar, tanpa layanan pihak ketiga berbayar, dan tanpa langkah build frontend.
Anda membuat server, memilih template, lalu panel menjalankan proses Node.js sungguhan —
lengkap dengan log, statistik resource, file manager, database SQLite, backup arsip, dan
penjadwal cron.

Antarmuka mengikuti mockup desain **NodePanel – Dashboard Hosting Node.js** secara presisi:
palet krem-olive (`#F8F3D9`, `#EBE5C2`, `#B9B28A`, `#504B38`, `#5F5A45`), tipografi
**Inter / Space Grotesk / JetBrains Mono** yang diekstrak langsung dari mockup, serta tata
letak kartu, terminal, dan sidebar yang identik.

> **Cocok untuk:** demo, homelab, pengembangan internal, kelas/workshop, dan prototipe
> produk hosting. Bukan pengganti orkestrator produksi multi-tenant.

---

## Tangkapan layar

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/konsol.png" alt="Halaman Konsol"><br><sub><b>Konsol</b> — log real-time, statistik CPU/RAM/disk/jaringan, kontrol proses.</sub></td>
    <td width="50%"><img src="docs/screenshots/file.png" alt="Halaman File"><br><sub><b>File manager</b> — jelajah, edit, unggah, unduh, ganti nama, hapus.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/database.png" alt="Halaman Database"><br><sub><b>Database</b> — buka SQLite, lihat skema, jalankan query.</sub></td>
    <td><img src="docs/screenshots/jaringan.png" alt="Halaman Jaringan"><br><sub><b>Jaringan</b> — port, URL publik, reverse proxy <code>/s/&lt;slug&gt;/</code>.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/backup.png" alt="Halaman Backup"><br><sub><b>Backup</b> — arsip tar.gz, kunci, unduh, pulihkan.</sub></td>
    <td><img src="docs/screenshots/template.png" alt="Halaman Template"><br><sub><b>Template (Egg)</b> — Discord, Express, Telegram, dan blank.</sub></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/server.png" alt="Halaman Semua Server"><br><sub><b>Semua Server</b> — daftar, status, port, dan aksi cepat.</sub></td>
    <td><img src="docs/screenshots/admin.png" alt="Halaman Admin"><br><sub><b>Admin</b> — audit log, info sistem, kelola akun, restart panel.</sub></td>
  </tr>
  <tr>
    <td colspan="2" align="center"><img src="docs/screenshots/login.png" alt="Halaman login" width="72%"><br><sub><b>Login</b> — sesi cookie <code>HttpOnly</code>, CSRF, dan rate limit.</sub></td>
  </tr>
</table>

<sub>Data pada tangkapan layar adalah data demo. Tampilan sebenarnya identik dengan mockup desain.</sub>

---

## Fitur

### Server & runtime
- **Proses nyata** — spawn `node` dari runtime resmi, PID nyata, stop/restart/kill dengan grace period.
- **Runtime resmi** — unduh Node.js **18 / 20 / 22 / 24** (linux-x64) sesuai permintaan, diverifikasi **SHA-256**.
- **Konsol real-time** — streaming log via WebSocket, kirim stdin, unduh log, tab Grafik & Aktivitas.
- **Statistik langsung** — CPU, RAM, disk, dan lalu lintas jaringan dari `/proc`, diperbarui tiap 2 detik.
- **Startup fleksibel** — versi Node, file utama, argumen, variabel lingkungan, auto-start, restart saat crash.

### Pengelolaan
- **File manager** — jelajah direktori, editor teks, unggah multi-file (batas ukuran), unduh, rename, hapus, pencarian.
- **Import ZIP / TAR.GZ** — buat server baru dari arsip atau ekstrak ke server yang sudah ada; deteksi `package.json`, opsi merge/replace, backup otomatis, dan pengaman zip-slip/symlink/zip-bomb.
- **Database** — deteksi file SQLite, skema tabel, eksekusi SQL, hasil dalam tabel.
- **Backup** — arsip `tar.gz` (tanpa `node_modules`), retensi, kunci anti-hapus, unduh, pulihkan.
- **Jadwal** — cron job untuk restart/start/stop, backup, bersihkan log, atau perintah kustom; uji manual.
- **Pengguna** — peran admin/operator, tambah, ubah, reset kata sandi, hapus (minimal satu admin).
- **Audit log** — setiap aksi penting tercatat dan dapat dibersihkan dari halaman Admin.

### Akses publik
- **Cloudflare Quick Tunnel** — `cloudflared` diunduh otomatis, URL `https://*.trycloudflare.com` tanpa akun.
- **Reverse proxy per aplikasi** — `https://<tunnel>/s/<slug>/` meneruskan HTTP **dan WebSocket**, redirect absolut ditulis ulang.
- **Kontrol tunnel** — start / stop / restart, status langsung, opsi aktif otomatis saat panel mulai.

### Desain
- **Identik mockup** — CSS mockup asli + font woff2 yang diekstrak, tanpa framework dan tanpa build step.
- **SPA vanilla JS** — 13 halaman termuat tanpa error, navigasi hash, pencarian global, notifikasi.
- **Responsif** — layout menyesuaikan layar kecil; sidebar tetap dapat diakses.

---

## Arsitektur

```text
                          ┌──────────────────────────────┐
                          │        Browser (SPA)         │
                          │  public/ · vanilla JS + CSS  │
                          └──────────────┬───────────────┘
                                         │ HTTPS
                          ┌──────────────▼───────────────┐
                          │ Cloudflare Quick Tunnel      │
                          │ https://*.trycloudflare.com  │
                          └──────────────┬───────────────┘
                                         │
┌────────────────────────────────────────▼────────────────────────────────────────┐
│  NodePanel · Express 4 + ws · :7000                                             │
│                                                                                 │
│  /api/*        REST + sesi cookie + CSRF + rate limit                           │
│  /ws           telemetri & event real-time                                      │
│  /s/:slug/*    reverse proxy HTTP + WebSocket ke aplikasi                        │
│  /             SPA statis (public/)                                             │
│                                                                                 │
│  data/                                                                          │
│   ├── panel.db        SQLite (node:sqlite): user, app, backup, jadwal, audit     │
│   ├── apps/<slug>/    kode & file aplikasi                                      │
│   ├── backups/        arsip tar.gz                                              │
│   ├── logs/           log proses                                                │
│   ├── runtimes/       Node.js 18/20/22/24                                       │
│   └── bin/cloudflared                                                           │
└────────────────────────────────────┬────────────────────────────────────────────┘
                                     │ child_process.spawn
                          ┌──────────▼──────────┐
                          │  Node.js app :3001+ │
                          │  (proses nyata)     │
                          └─────────────────────┘
```

---

## Mulai cepat

### Prasyarat

- **Node.js ≥ 20** (disarankan 22/24)
- Linux x64 (statistik memakai `/proc`; runtime yang diunduh adalah linux-x64)
- `tar`, `bash`, dan koneksi internet untuk unduhan runtime/cloudflared pertama kali

### Jalankan

```bash
git clone https://github.com/ArchDityaa/nodepanel.git
cd nodepanel
./start.sh
```

`start.sh` akan memeriksa Node.js, memasang dependency, mengekstrak font mockup bila perlu,
lalu menjalankan panel di `http://localhost:7000`.

Atau secara manual:

```bash
npm install
node server.js
```

### Konfigurasi

| Variabel     | Default  | Keterangan                                                          |
| ------------ | -------- | ------------------------------------------------------------------- |
| `PANEL_PORT` | `7000`   | Port panel sekaligus target Cloudflare Quick Tunnel                 |
| `DATA_DIR`   | `./data` | Database, aplikasi, log, backup, runtime Node, dan binary cloudflared |

Contoh:

```bash
PANEL_PORT=8080 DATA_DIR="$HOME/nodepanel-data" ./start.sh
```

---

## Login pertama

| Username | Password |
| -------- | -------- |
| `admin`  | `admin`  |

1. Buka panel, masuk dengan kredensial di atas.
2. Buka **Admin → Akun** dan **ganti kata sandi** sebelum membagikan URL publik.
3. Buat server pertama lewat tombol **Buat server** (pilih template, versi Node, port opsional).

> Petunjuk `admin/admin` hanya tampil di halaman login saat diakses dari localhost.

---

## Akses publik

Saat panel berjalan, **Cloudflare Quick Tunnel** dapat dinyalakan dari halaman **Jaringan**
(atau otomatis bila `tunnel_auto` aktif). Panel mengunduh `cloudflared` linux-amd64 ke
`DATA_DIR/bin/` pada pemakaian pertama.

- Panel: `https://<acak>.trycloudflare.com`
- Aplikasi: `https://<acak>.trycloudflare.com/s/<slug>/`
- URL terbaru: halaman **Jaringan** atau `GET /api/tunnel` (perlu login)

> Quick Tunnel bersifat **ephemeral** — URL berubah setiap tunnel di-restart dan tidak
> dimaksudkan untuk produksi jangka panjang. Untuk URL tetap, gunakan Named Tunnel
> Cloudflare atau reverse proxy sendiri.

---

## Halaman & fitur

| Grup | Halaman | Fungsi utama |
| --- | --- | --- |
| Server | **Konsol** | Log real-time, kontrol proses, statistik, file ringkas, backup, jadwal |
| Server | **File** | File manager lengkap dengan editor dan unggahan |
| Server | **Database** | SQLite: skema, query, hasil |
| Server | **Jadwal** | CRUD cron, uji jalan manual |
| Server | **Pengguna** | Akun panel dan peran |
| Server | **Backup** | Buat, kunci, unduh, pulihkan, hapus |
| Server | **Jaringan** | Port, URL lokal/publik, kontrol tunnel |
| Server | **Startup** | Runtime, perintah, env, auto-start |
| Server | **Pengaturan** | Nama panel, batas unggah, retensi backup, Node default |
| Administrasi | **Semua Server** | Ringkasan seluruh aplikasi |
| Administrasi | **Node** | Pasang/hapus runtime Node |
| Administrasi | **Template (Egg)** | Empat template aplikasi |
| Administrasi | **Admin** | Audit, sistem, akun, restart panel |

---

## API

Semua endpoint mengubah data mewajibkan header `x-csrf-token` (nilai dari `GET /api/me`).
Autentikasi memakai cookie sesi `np_session` (`HttpOnly`, `SameSite=Lax`, 7 hari).

| Metode | Endpoint | Fungsi |
| --- | --- | --- |
| `GET` | `/api/health` | Status panel (publik) |
| `POST` | `/api/auth/login`, `/api/auth/logout` | Masuk / keluar |
| `GET` | `/api/me` | Profil, CSRF, sesi |
| `GET` / `POST` | `/api/apps` | Daftar / buat aplikasi |
| `GET` / `PATCH` / `DELETE` | `/api/apps/:slug` | Detail / ubah / hapus |
| `POST` | `/api/apps/:slug/start` · `stop` · `restart` · `kill` | Kontrol proses |
| `POST` | `/api/apps/:slug/input` | Kirim stdin |
| `POST` | `/api/apps/:slug/install` | Jalankan instalasi dependency |
| `GET` | `/api/apps/:slug/logs` (+ `/download`) | Log aplikasi |
| `GET` | `/api/apps/:slug/stats` | Statistik proses |
| `GET` / `PUT` / `POST` / `DELETE` | `/api/apps/:slug/files*` | File manager |
| `POST` | `/api/import/inspect` | Unggah arsip untuk wizard import (ZIP/TAR.GZ) |
| `DELETE` | `/api/import/:token` | Batalkan sesi unggahan import |
| `POST` | `/api/apps/import` | Buat server baru dari arsip |
| `POST` | `/api/apps/:slug/files/import` | Impor arsip ke server yang ada |
| `GET` / `POST` | `/api/apps/:slug/files/archive` · `/extract` | Pratinjau & ekstrak arsip di file manager |
| `GET` / `POST` | `/api/apps/:slug/databases*` | SQLite |
| `GET` / `POST` | `/api/apps/:slug/backups`, `/api/backups/:id*` | Backup |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/schedules`, `/api/schedules/:id` | Jadwal |
| `POST` | `/api/schedules/:id/run` | Jalankan jadwal manual |
| `GET` / `POST` / `PATCH` / `DELETE` | `/api/users` | Pengguna |
| `GET` / `PATCH` | `/api/settings` | Pengaturan |
| `GET` / `POST` | `/api/tunnel`, `/api/tunnel/:action` | Tunnel |
| `POST` | `/api/runtimes/:version/install` | Pasang runtime Node |
| `GET` | `/api/templates`, `/api/nodes`, `/api/ports`, `/api/search`, `/api/audit`, `/api/system` | Pendukung |

Contoh:

```bash
# Login dan ambil CSRF
curl -c cookies.txt -H 'content-type: application/json' \
  -d '{"username":"admin","password":"admin"}' \
  http://localhost:7000/api/auth/login

CSRF=$(curl -s -b cookies.txt http://localhost:7000/api/me | jq -r .csrf)

# Buat server dari template
curl -b cookies.txt -H "x-csrf-token: $CSRF" -H 'content-type: application/json' \
  -d '{"name":"hello-node","template":"blank","node_version":"20","install":true,"start":true}' \
  http://localhost:7000/api/apps
```

---

## Struktur proyek

```text
.
├── server.js                  # Bootstrap HTTP + WebSocket + static + proxy
├── start.sh                   # Launcher satu perintah
├── src/
│   ├── db.js                  # Skema SQLite (node:sqlite) + setting default
│   ├── auth.js                # Login, sesi, CSRF, rate limit, pengguna
│   ├── audit.js               # Pencatatan aktivitas
│   ├── runtimes.js            # Unduh/pasang runtime Node + SHA-256
│   ├── processes.js           # Spawn/stop/restart, log, stdin
│   ├── stats.js               # Sampling /proc (CPU, RAM, disk, jaringan)
│   ├── apps.js                # CRUD aplikasi, port, npm install
│   ├── templates.js           # Template file aplikasi
│   ├── files.js               # Sandbox file manager
│   ├── backups.js             # Arsip tar.gz, restore, lock
│   ├── schedules.js           # Cron (node-cron)
│   ├── proxy.js               # Reverse proxy /s/<slug>/ (HTTP + WS)
│   ├── tunnel.js              # Supervisi cloudflared Quick Tunnel
│   └── routes.js              # Seluruh endpoint /api/*
├── public/
│   ├── index.html             # Shell SPA
│   ├── login.html             # Halaman login
│   ├── css/app.css            # CSS mockup + tambahan
│   ├── css/fonts.css          # @font-face hasil ekstraksi
│   ├── fonts/*.woff2          # Font mockup (offline)
│   └── js/
│       ├── app.js             # Routing, sidebar, pencarian, notifikasi
│       ├── api.js             # State, klien API, WebSocket
│       ├── ui.js              # Ikon, formatter, modal, toast
│       ├── create.js          # Modal buat server
│       └── pages/*.js         # 13 halaman
├── scripts/
│   └── extract-mockup-fonts.js
├── docs/screenshots/          # Gambar untuk README
└── data/                      # Dibuat saat pertama jalan (tidak di-commit)
```

---

## Data & penyimpanan

| Path | Isi |
| --- | --- |
| `DATA_DIR/panel.db` | SQLite: pengguna, sesi, aplikasi, backup, jadwal, audit, pengaturan |
| `DATA_DIR/apps/<slug>/` | Kode dan file setiap aplikasi |
| `DATA_DIR/logs/` | Log proses aplikasi |
| `DATA_DIR/backups/` | Arsip `tar.gz` |
| `DATA_DIR/runtimes/` | Runtime Node.js yang dipasang |
| `DATA_DIR/bin/cloudflared` | Binary tunnel |
| `DATA_DIR/cloudflared.log` | Log tunnel |

Menghapus `DATA_DIR` mengosongkan panel sepenuhnya. Data awal sengaja kosong: hanya akun
`admin` dan node lokal `sg-01`; onboarding akan memandu membuat server pertama.

---

## Skrip

```bash
npm start        # jalankan panel
npm run dev      # jalankan dengan --watch
npm run fonts    # ekstrak ulang font dari mockup HTML
./start.sh       # launcher produksi lokal (install + font + start)
```

---

## Troubleshooting

| Gejala | Solusi |
| --- | --- |
| `EADDRINUSE` saat start | Port terpakai. Jalankan `PANEL_PORT=8080 ./start.sh`. |
| `./start.sh: Permission denied` | `chmod +x start.sh`. |
| Tunnel gagal / `cloudflared` tidak terunduh | Unduh manual binary linux-amd64 ke `DATA_DIR/bin/cloudflared`, `chmod +x`, lalu start tunnel dari halaman Jaringan. |
| Unduhan runtime Node gagal | Periksa koneksi/DNS; runtime diunduh sekali per versi ke `DATA_DIR/runtimes/`. |
| Login berhasil tapi kembali ke halaman login | Pastikan cookie tidak diblokir dan akses lewat hostname yang konsisten (localhost vs IP). |
| Aplikasi 502 di `/s/<slug>/` | Pastikan proses berjalan dan mendengarkan `127.0.0.1:<port>` (env `PORT`). |
| Ingin reset total | Hentikan panel, hapus `DATA_DIR`, jalankan lagi. |

---

## Keamanan

- **Ganti kata sandi default** sebelum mengekspos panel ke internet.
- Login dibatasi **10 percobaan / 10 menit per IP**; sesi berumur 7 hari.
- Cookie sesi `HttpOnly`, `SameSite=Lax`, dan `Secure` saat diakses via HTTPS.
- Semua mutasi API memakai **CSRF token**; peran `operator` tidak dapat mengakses endpoint admin.
- Quick Tunnel memberi URL publik acak — siapa pun yang memiliki URL dapat membuka halaman login,
  jadi gunakan kata sandi kuat dan hentikan tunnel bila tidak dipakai.
- File manager di-sandbox per direktori aplikasi; path traversal ditolak.
- Import arsip menolak path absolut/traversal, symlink/hardlink, arsip terenkripsi, jumlah entri berlebih,
  dan rasio kompresi ekstrem (zip bomb). Ekstraksi memakai staging + verifikasi `lstat` sebelum dipindahkan,
  serta membatasi ukuran unggahan dan hasil ekstrak lewat pengaturan panel.

---

## Roadmap

- [ ] Named Cloudflare Tunnel + domain kustom
- [ ] Dukungan runtime arm64
- [ ] Terminal shell interaktif penuh (PTY)
- [ ] Multi-node/agent jarak jauh
- [ ] Backup terjadwal ke object storage (S3-compatible)
- [ ] 2FA (TOTP) untuk akun admin
- [ ] Internasionalisasi (ID/EN)

---

## Kontribusi

Kontribusi terbuka! Silakan buka *issue* untuk bug/ide, atau kirim *pull request* dengan
penjelasan singkat dan langkah reproduksi. Gaya kode: JavaScript CommonJS, tanpa build step,
dan jaga tampilan tetap konsisten dengan mockup.

```bash
git checkout -b feat/nama-fitur
# ...ubah kode...
npm start
git commit -m "feat: deskripsi singkat"
git push origin feat/nama-fitur
```

---

## Lisensi

Dirilis di bawah **MIT License** — lihat [LICENSE](LICENSE).

## Penghargaan

- Desain antarmuka: mockup **NodePanel – Dashboard Hosting Node.js**.
- Font: Inter, Space Grotesk, JetBrains Mono (diekstrak dari mockup untuk penggunaan offline).
- Runtime: [Node.js](https://nodejs.org) · Tunnel: [Cloudflare](https://www.cloudflare.com/products/tunnel/) · Cron: [node-cron](https://github.com/node-cron/node-cron).

<div align="center"><sub>Dibuat untuk belajar, bereksperimen, dan menjalankan Node.js tanpa ribet.</sub></div>
