# Operasional P0 — autostart, tunnel tetap, backup, monitoring

Urutan implementasi untuk membawa NodePanel dari "jalan manual" menjadi
layanan yang layak dijual skala kecil. Semua unit memakai **systemd user**
(`--user`) agar tidak butuh root; dengan `loginctl enable-linger` aktif,
service ikut menyala saat boot walau tidak ada yang login.

## 1. Pasang service

```bash
cd /home/adityaxy/project
./deploy/install-p0.sh            # pasang + enable, panel TIDAK langsung jalan
./deploy/install-p0.sh --start    # pasang + enable + langsung nyalakan
```

Kendali sehari-hari:

```bash
systemctl --user status nodepanel        # status panel
systemctl --user start|stop|restart nodepanel
journalctl --user -u nodepanel -f        # log panel
systemctl --user list-timers 'nodepanel-*'
```

Copot: `./deploy/uninstall-p0.sh` (data & backup tidak ikut terhapus).

File unit ter-render ke `~/.config/systemd/user/` dari template di
`deploy/` (placeholder `__PROJECT__`, `__NODE__` diganti saat pemasangan).

## 2. Tunnel tetap (domain sendiri) — butuh akun/domain Anda

Quick Tunnel (`*.trycloudflare.com`) berganti alamat setiap restart; untuk
pelanggan perlu **named tunnel** dengan domain Anda sendiri. Panel kini
mendukung tiga mode lewat env di `~/.config/nodepanel/env` (dibuatkan
installer, izin 600):

| Mode | Env | Catatan |
|---|---|---|
| `quick` (default) | — | Tanpa konfigurasi, URL berganti-ganti |
| `token` | `TUNNEL_MODE=token`, `TUNNEL_TOKEN=…`, `PUBLIC_URL=https://panel.domainanda.com` | Paling mudah: buat tunnel di dashboard Cloudflare Zero Trust → Networks → Tunnels → buat tunnel → salin token; tambah Public Hostname `panel.domainanda.com` → `http://127.0.0.1:7000` |
| `named` | `TUNNEL_MODE=named`, `PUBLIC_URL=…`, opsional `TUNNEL_NAME`/`TUNNEL_CONFIG` | Config lokal, contoh di `deploy/cloudflared-config.example.yml`; butuh `cloudflared tunnel login` (interaktif browser) |

Setelah mengisi env: `systemctl --user restart nodepanel`, lalu alamat
tetap muncul di panel (status tunnel) menggantikan URL acak. Verifikasi dari
luar mesin: `curl https://panel.domainanda.com/api/health`.

> Syarat yang hanya Anda yang bisa lakukan: akun Cloudflare + domain yang
> DNS-nya di Cloudflare. Tanpa itu, tetap pakai Quick Tunnel untuk beta
> manual (bagikan URL terbaru dari panel setiap kali restart).

### Alternatif tanpa domain: Tailscale Funnel (gratis)

Bila belum punya domain, panel mendukung `TUNNEL_MODE=tailscale`
(Tailscale Funnel) — alamat tetap `https://<mesin>.<tailnet>.ts.net`
yang tidak berganti selama akun yang sama dipakai.

1. Login sekali (interaktif browser, hanya Anda yang bisa):
   `tailscale up` lalu buka URL yang dicetak perintah itu.
2. Isi `~/.config/nodepanel/env`: `TUNNEL_MODE=tailscale`
3. `systemctl --user restart nodepanel` — panel menjalankan
   `tailscale funnel --bg 7000` dan menampilkan URL `*.ts.net` di status tunnel.
   Menghentikan tunnel dari panel menjalankan `tailscale funnel reset`.

Catatan jujur: trik subdomain gratis biasa (DuckDNS dll) **tidak** bisa
untuk named tunnel Cloudflare — hostname harus di zona akun Anda, dan
"partial setup" DNS eksternal hanya paket Business ($200/bulan). Funnel
juga perlu dicek syarat pemakaian komersialnya di Tailscale sebelum
dipakai sebagai alamat layanan berbayar; untuk beta/jualan kecil umumnya
cukup, dan domain asli tetap tujuan akhirnya.

## 3. Backup terjadwal

- Timer `nodepanel-backup.timer`: **setiap hari 03:30** (`Persistent=true`,
  terlewat saat mesin mati akan dikejar saat menyala lagi).
- Isi: `scripts/backup.sh` — database konsisten via SQLite backup API +
  folder aplikasi (dikecualikan yang bisa dibuat ulang: `runtimes/`, `tmp/`,
  `bin/`, log).
- Tujuan: `~/.local/share/nodepanel/backups/nodepanel-<timestamp>.tar.gz`
  (+ `.sha256`), disimpan **7 terakhir**. Jalankan manual kapan pun:
  `./scripts/backup.sh`.
- Uji restore **sebelum** dibutuhkan: lihat §4.

## 4. Restore

```bash
systemctl --user stop nodepanel          # wajib mati saat restore
./scripts/restore.sh ~/.local/share/nodepanel/backups/nodepanel-YYYYMMDD-HHMMSS.tar.gz
systemctl --user start nodepanel
```

Skrip menolak jalan bila panel masih hidup, memeriksa checksum & integritas
SQLite (`PRAGMA integrity_check`), dan **menyimpan data lama** ke
`data.pre-restore-<timestamp>` untuk rollback. `runtimes/` yang terpasang
dibiarkan apa adanya.

## 5. Monitoring

- Timer `nodepanel-monitor.timer` tiap **5 menit** menjalankan
  `scripts/monitor.sh`: cek `/api/health` (gagal 2× → restart service
  sekali), pemakaian disk (peringatan ≥85%, kritis ≥92%), umur backup
  terakhir (>48 jam → alert). Log: `~/.local/state/nodepanel/monitor.log`.
- Alert opsional ke webhook Anda: isi `MONITOR_WEBHOOK_URL` di
  `~/.config/nodepanel/env` (POST JSON `{"text": …, "time": …}`) — cocok
  untuk Discord/Telegram bridge/n8n.
- Uji tanpa restart: `MONITOR_NO_RESTART=1 ./scripts/monitor.sh`.

## 6. Daftar periksa setelah langkah ini

- [ ] Domain Cloudflare + named tunnel aktif (§2)
- [ ] Backup pertama terbuat & satu kali **uji restore ke folder sementara**
- [ ] Monitor timer aktif; coba matikan panel lalu pastikan monitor menyalakannya lagi
- [ ] Salin folder backups ke lokasi kedua (disk eksternal/cloud) — satu disk sama bukan backup penuh
- [ ] Kata sandi admin kuat & tidak dipakai ulang

## P1 — penegakan CPU/RAM + isolasi OS per aplikasi

Diimplementasikan di `src/sandbox.js`, berlaku untuk proses utama
aplikasi, instalasi dependensi, perintah jadwal kustom, dan (user-nya
saja) Terminal aplikasi:

- **CPU/RAM ditegakkan lewat cgroup v2** (`systemd-run --user --scope`):
  `CPUQuota = cpu_limit%`, `MemoryMax = mem_limit MiB`,
  `MemorySwapMax` dari `swap_limit`, `TasksMax` dari `pids_limit`, dan
  `IOWeight` dari `io_weight` (detail Fase R di bawah). Batas diambil dari kolom per
  server yang diatur di halaman Startup. Aplikasi yang melampaui RAM
  dihentikan kernel (OOM, exit 137) — itu penegakannya, bukan sekadar
  tampilan. Toggle: Pengaturan → "Penegakan CPU/RAM per aplikasi (cgroup)".
  Bila systemd-run tidak tersedia, proses jalan tanpa bungkus dan log
  Konsol mencatatnya; start tidak pernah digagalkan karenanya.
- **Isolasi user OS**: proses berjalan sebagai user Unix `np_<slug>`.
  User dibuat otomatis (best-effort) saat aplikasi pertama dijalankan;
  provisioning massal/manual: `sudo ./deploy/provision-app-users.sh`.
  Folder aplikasi menjadi mode 2770 milik user aplikasinya. User panel
  ditambahkan ke grup aplikasi (berlaku penuh pada sesi panel berikutnya)
  **dan** panel memasang ACL POSIX `u:<user-panel>:rwX` + mask `m::rwx` +
  default ACL lewat `setfacl` — lapis ACL inilah yang membuat file manager
  tetap bekerja untuk proses panel yang sudah terlanjur berjalan sebelum
  grup dibuat. Aplikasi lain tidak punya izin baca. Toggle: Pengaturan →
  "Isolasi user OS per aplikasi".
- **Butuh paket `acl` + sudo NOPASSWD** dari user panel: menjalankan proses
  sebagai `np_*` dan perintah root terbatas (`useradd`, `usermod`, `chown`,
  `find`, `setfacl`, `rm`, `kill`) — tulis `/etc/sudoers.d/nodepanel-apps`
  seperti dicetak skrip provisioning (`deploy/provision-app-users.sh`).
  Tanpa `acl`, ACL tidak bisa dipasang dan operasi file bisa `EACCES`;
  tanpa sudo, panel berjalan sebagai user panel dengan peringatan di log.
- **Scope yatim dibersihkan otomatis**: bila panel sebelumnya berhenti
  tanpa sempat menghentikan proses (kill -9, crash), scope
  `nodepanel-<slug>.scope` bisa tertinggal dan menempati nama unit yang
  sama. Sebelum spawn, panel kini memeriksa unit itu — bila aktif padahal
  tidak ada proses terlacak, scope-nya dihentikan beserta sisa proses di
  cgroup-nya (`src/sandbox.js`: `clearStaleScope`/`stopScope`). Shutdown
  panel (SIGINT/SIGTERM) juga menunggu proses aplikasi berhenti termasuk
  scope-nya sebelum keluar. Manual bila perlu:
  `systemctl --user stop nodepanel-<slug>.scope` lalu
  `systemctl --user reset-failed nodepanel-<slug>.scope`.

Sisa batas yang masih terbuka: Terminal **Host** (admin saja) tetap
sebagai user panel; kuota disk tetap ditegakkan pemantau panel
(bukan cgroup). Tetap pasarkan sebagai beta terbatas sampai isolasi
ini teruji di trafik nyata.

## Fase R — Custom resource per server (ala Pterodactyl)

Setiap server punya alokasi resource sendiri yang **hanya administrator**
yang boleh mengubahnya (pemilik/anggota hanya melihat read-only):

- `cpu_limit` — persen dari 1 core (`100` = 1 vCPU, `50` = 0,5 core).
  Migrasi dari skema lama (vCPU integer) dikali 100 secara otomatis.
- `mem_limit` / `disk_limit` — MiB; disk tetap ditegakkan pemantau panel.
- `swap_limit` — MiB; `0` = swap mati, `-1` = unlimited.
- `pids_limit` — cgroup `TasksMax`; `io_weight` — bobot IO relatif (10–1000, `0` = default).
- **Unlimited**: CPU/memori/disk/PID bernilai `0` (swap `-1`) membuat properti
  cgroup terkait tidak ditulis / `infinity` — ala Pterodactyl. Satu app
  unlimited dapat menghabiskan host, jadi UI meminta konfirmasi implisit
  lewat toggle ∞ yang disengaja; jangan beri unlimited ke tenant tak tepercaya.

Diatur dari: modal **Buat Server** (admin saja, operator mendapat default
panel), halaman **Startup** (kartu Batas sumber daya), endpoint khusus
`PATCH /api/apps/:slug/resources` (admin), dan default panel di
**Pengaturan → Default resource server baru**. Perubahan tercatat di audit
(`app.update` dengan diff lama→baru) dan berlaku mulai **restart proses
berikutnya**; halaman Startup menawarkan restart cepat setelah simpan.
Alias API yang diterima: `cpu_percent`, `memory_mb`, `disk_mb`, `swap_mb`,
`tasks_limit`. Validasi & normalisasi terpusat di `src/resources.js`;
properti cgroup dibangun fungsi murni `buildCgroupProps()` di
`src/sandbox.js`. Bila `systemd-run` tidak tersedia, penegakan CPU/RAM tetap
nonaktif seperti sebelumnya (tercatat di log konsol) — unlimited/finite
tidak mengubah fallback itu.

## Fase C — Anggota server (subusers) dengan izin granul

Pemilik server dapat mengundang operator lain ke servernya tanpa membagi
kata sandi, dari halaman **Anggota Server** (menu Kelola Server):

- Izin: `console` (log), `power` (start/stop/restart/kill/input/install),
  `terminal`, `files.read`, `files.write`, `database`, `schedules`,
  `backups`, `startup` (pengaturan server; limit resource tetap khusus
  admin panel — lihat Fase R), `users` (kelola anggota).
- Preset: **Pemantau** (console + files.read), **Operator Bot**
  (console, power, terminal, file, jadwal, backup), **Teknisi**
  (semua kecuali kelola anggota), atau kustom per centang.
- Ditegakkan di server pada semua endpoint (bukan hanya UI): anggota
  tanpa izin mendapat 403, bukan-seorang-anggota 404. Menghapus server
  tetap khusus pemilik/admin. Anggota juga hanya login selama masa
  aktif akunnya sendiri berlaku.
- Aktivitas anggota tercatat di audit dengan label Anggota/Izin.

## Fase F — Dasbor admin, batas backup per server, 2FA, API key

- **Dasbor admin**: halaman Admin kini memuat ringkasan bisnis (server
  berjalan, masa aktif ≤7 hari & yang sudah habis, total anggota server,
  backup tersimpan, kuota CPU terjual) plus tabel **Node & kapasitas**
  (server jalan/total dan jumlah kuota CPU/RAM/disk per node).
- **Batas backup per server**: kolom `backup_limit` di halaman Startup
  (0 = ikuti global `max_backups` panel). Retensi otomatis menghormati
  batas per server ini.
- **2FA (TOTP)**: Pengaturan → kartu Autentikasi dua faktor. Aktifkan
  dengan memindai QR (Google Authenticator/Authy/dll) atau kunci manual,
  konfirmasi dengan kode 6 digit. Login memakai kata sandi dulu, lalu
  meminta kode; API dan skrip yang sudah memakai sesi tetap sama. Nonaktifkan
  dengan kode saat ini. Implementasi TOTP ada di `src/totp.js` (sesuai
  RFC 6238, tanpa layanan eksternal; hanya paket `qrcode` untuk gambar QR).
- **API key**: Pengaturan → kartu API key. Buat key untuk skrip/monitoring
  Anda sendiri: kirim sebagai `Authorization: Bearer npk_…` pada
  pemanggilan `/api/*` (bebas CSRF, tercatat `last_used_at`, bisa dicabut
  kapan pun). Secret hanya ditampilkan sekali saat pembuatan dan hanya
  hash SHA-256 yang disimpan. Key tidak bisa membuat/mencabut key lain
  atau mengubah 2FA — itu khusus sesi login.
