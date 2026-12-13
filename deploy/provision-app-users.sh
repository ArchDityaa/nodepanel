#!/usr/bin/env bash
# NodePanel — buat user Unix khusus per aplikasi (isolasi OS P1).
# Panel membuat user ini otomatis (best-effort via sudo) saat aplikasi
# pertama dijalankan; skrip ini untuk provisioning manual/massal:
#
#   sudo ./deploy/provision-app-users.sh              # semua folder di data/apps
#   sudo ./deploy/provision-app-users.sh hoshino-bot  # aplikasi tertentu saja
#   PANEL_USER=adityaxy sudo -E ./deploy/provision-app-users.sh
#
# Hasil per aplikasi <slug>: user np_<slug> (tanpa login interaktif),
# folder data/apps/<slug> milik user itu mode 2770 (grupnya sendiri),
# file di dalamnya group-rw + tanpa akses other, dan PANEL_USER menjadi
# anggota grup aplikasi agar file manager panel tetap bisa mengelola.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APPS_DIR="${APPS_DIR:-$PROJECT_DIR/data/apps}"
PANEL_USER="${PANEL_USER:-${SUDO_USER:-$(id -un)}}"

user_for() {
  local clean
  clean="$(printf '%s' "$1" | tr '[:upper:]' 'lower' | sed 's/[^a-z0-9_]/_/g; s/^_*//; s/_*$//')"
  [ -n "$clean" ] || clean="app"
  printf 'np_%s' "$clean" | cut -c1-30
}

provision() {
  local slug="$1" root="$2" user
  user="$(user_for "$slug")"
  [ -d "$root" ] || { echo "[provision] lewati $slug (folder tidak ada)"; return; }
  if ! id "$user" >/dev/null 2>&1; then
    useradd -d "$root" -s /bin/bash "$user"
    echo "[provision] user dibuat: $user"
  fi
  usermod -aG "$user" "$PANEL_USER" || true
  chown -R "$user:$user" "$root"
  find "$root" -type d -exec chmod 2770 {} +
  find "$root" -type f -exec chmod g=rwX,o-rwx {} +
  chmod o-rwx "$root"
  # ACL untuk user panel: systemd user service tidak membaca grup baru yang
  # ditambahkan selagi berjalan, ACL membuat file manager tetap bekerja.
  if command -v setfacl >/dev/null 2>&1; then
    setfacl -R -m "u:$PANEL_USER:rwX,m::rwx" "$root" || true
    setfacl -d -m "u:$PANEL_USER:rwx,m::rwx" "$root" || true
    # Rantai path menuju folder aplikasi harus bisa DILALUI user aplikasi
    # (mis. home user panel 750 menghalangi binary runtime Node):
    # beri ACL traverse-saja pada induk yang tidak world-executable.
    local dir="$root"
    while [ "$dir" != "/" ]; do
      dir="$(dirname "$dir")"
      local perm other
      perm="$(stat -c %a "$dir" 2>/dev/null || echo 755)"
      other="${perm: -1}"
      if [ $((other % 2)) -eq 0 ]; then
        setfacl -m "u:$user:--x" "$dir" || true
      fi
    done
  fi
  echo "[provision] $slug → $user (panel user $PANEL_USER masuk grup) ✓"
}

if [ "$#" -gt 0 ]; then
  for slug in "$@"; do provision "$slug" "$APPS_DIR/$slug"; done
else
  for dir in "$APPS_DIR"/*/; do
    [ -d "$dir" ] || continue
    provision "$(basename "$dir")" "${dir%/}"
  done
fi

cat <<EOF

Sudoers yang dibutuhkan panel agar bisa menjalankan aplikasi sebagai
user aplikasinya (sekali, file terpisah — sesuaikan PANEL_USER):

  $PANEL_USER ALL=(np_*) NOPASSWD: ALL
  $PANEL_USER ALL=(root) NOPASSWD: /usr/sbin/useradd, /usr/sbin/usermod, /usr/bin/chown, /usr/bin/find, /usr/bin/setfacl, /usr/bin/rm, /usr/bin/kill

Tulis ke /etc/sudoers.d/nodepanel-apps lalu validasi: visudo -cf <file>
Tanpa ini panel tetap berjalan, hanya tanpa isolasi user (ada peringatan
di log Konsol aplikasi).
EOF
