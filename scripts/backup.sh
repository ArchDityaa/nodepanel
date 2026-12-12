#!/usr/bin/env bash
# NodePanel — backup data/ (DB konsisten via SQLite backup API + folder aplikasi)
# Dipakai systemd timer (nodepanel-backup.timer) atau manual:
#   ./scripts/backup.sh
# Hasil: $BACKUP_DIR/nodepanel-<timestamp>.tar.gz (+ .sha256), rotasi RETAIN terakhir.
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$PROJECT_DIR/data}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/.local/share/nodepanel/backups}"
RETAIN="${BACKUP_RETAIN:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
WORK="$(mktemp -d /tmp/opencode/nodepanel-backup.XXXXXX)"
trap 'rm -rf "$WORK"' EXIT
STAGE="$WORK/stage/data"
mkdir -p "$STAGE" "$BACKUP_DIR"

echo "[backup] NodePanel $STAMP"
echo "[backup] DATA_DIR=$DATA_DIR"
echo "[backup] BACKUP_DIR=$BACKUP_DIR (simpan $RETAIN terakhir)"

# --- 1) Salin data/, kecuali yang bisa dibuat ulang ---
# Dikecualikan: runtimes/ (unduhan Node), tmp/, bin/ (cloudflared),
# log panel, dan file WAL/SHM SQLite (sudah tercakup salinan panel.db).
tar --exclude='./runtimes' --exclude='./tmp' --exclude='./bin' \
    --exclude='./cloudflared.log' --exclude='*.sqlite-wal' --exclude='*.sqlite-shm' \
    --exclude='*.log' \
    -cf - -C "$DATA_DIR" . | tar -xf - -C "$STAGE"

# --- 2) Database konsisten menimpa versi salinan (aman walau panel berjalan) ---
if [ -f "$DATA_DIR/panel.db" ]; then
  python3 - "$DATA_DIR/panel.db" "$STAGE/panel.db" <<'PY'
import sqlite3, sys
src, dst = sys.argv[1], sys.argv[2]
s = sqlite3.connect(f"file:{src}?mode=ro", uri=True)
d = sqlite3.connect(dst)
s.backup(d)
d.close(); s.close()
print("[backup] panel.db disalin via SQLite backup API")
PY
else
  echo "[backup] PERINGATAN: panel.db tidak ada, backup tanpa database" >&2
fi

# --- 3) Arsip + checksum + verifikasi ---
ARCHIVE_NAME="nodepanel-$STAMP.tar.gz"
tar -czf "$BACKUP_DIR/$ARCHIVE_NAME" -C "$WORK/stage" data
( cd "$BACKUP_DIR" && sha256sum "$ARCHIVE_NAME" > "$ARCHIVE_NAME.sha256" )
SIZE="$(du -h "$BACKUP_DIR/$ARCHIVE_NAME" | cut -f1)"
echo "[backup] $BACKUP_DIR/$ARCHIVE_NAME ($SIZE)"
tar -tzf "$BACKUP_DIR/$ARCHIVE_NAME" >/dev/null && echo "[backup] arsip utuh ✓"

# --- 4) Rotasi ---
count="$(ls -1 "$BACKUP_DIR"/nodepanel-*.tar.gz 2>/dev/null | wc -l)"
if [ "$count" -gt "$RETAIN" ]; then
  ls -1t "$BACKUP_DIR"/nodepanel-*.tar.gz | tail -n +$((RETAIN + 1)) | while read -r old; do
    rm -f "$old" "$old.sha256"; echo "[backup] rotasi: hapus $old"
  done
fi
echo "[backup] selesai ✓"
