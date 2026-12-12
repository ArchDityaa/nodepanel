#!/usr/bin/env bash
# NodePanel — restore data/ dari arsip hasil scripts/backup.sh
#   ./scripts/restore.sh <arsip.tar.gz>            (tanya konfirmasi)
#   ./scripts/restore.sh <arsip.tar.gz> --yes      (tanpa konfirmasi)
# Data lama TIDAK dihapus: dipindah ke data.pre-restore-<timestamp>.
# runtimes/, tmp/, bin/ yang ada dibiarkan (arsip memang tak memuatnya).
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$PROJECT_DIR/data}"
ARCHIVE="${1:-}"
YES="${2:-}"
if [ -z "$ARCHIVE" ] || [ ! -f "$ARCHIVE" ]; then
  echo "Pakai: $0 <arsip.tar.gz> [--yes]" >&2; exit 1
fi

# --- Panel harus mati agar tidak ada proses menulis data saat restore ---
if curl -fsS --max-time 3 "http://127.0.0.1:${PANEL_PORT:-7000}/api/health" >/dev/null 2>&1; then
  echo "[restore] Panel masih berjalan di port ${PANEL_PORT:-7000}. Matikan dulu:" >&2
  echo "[restore]   systemctl --user stop nodepanel.service   (atau Ctrl+C pada start.sh)" >&2
  exit 1
fi
if pgrep -f "node .*server\.js" >/dev/null 2>&1; then
  echo "[restore] Masih ada proses server.js berjalan (pgrep). Matikan dulu." >&2; exit 1
fi

# --- Verifikasi arsip & checksum bila ada ---
echo "[restore] memeriksa $ARCHIVE …"
tar -tzf "$ARCHIVE" >/dev/null || { echo "[restore] arsip rusak" >&2; exit 1; }
if [ -f "$ARCHIVE.sha256" ]; then
  ( cd "$(dirname "$ARCHIVE")" && sha256sum -c "$(basename "$ARCHIVE").sha256" >/dev/null ) \
    && echo "[restore] checksum cocok ✓" || { echo "[restore] checksum TIDAK cocok" >&2; exit 1; }
fi

if [ "$YES" != "--yes" ]; then
  printf "[restore] Timpa isi %s (data lama disimpan sebagai .pre-restore)? [y/N] " "$DATA_DIR"
  read -r ans
  case "$ans" in y|Y|yes|YES) ;; *) echo "[restore] batal."; exit 1;; esac
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
PREV="$PROJECT_DIR/data.pre-restore-$STAMP"
mkdir -p "$DATA_DIR"

# Pindahkan isi lama (kecuali yang dipertahankan) ke folder pre-restore,
# supaya rollback tinggal memindahkannya kembali.
mkdir -p "$PREV"
for item in "$DATA_DIR"/* "$DATA_DIR"/.[!.]*; do
  [ -e "$item" ] || continue
  base="$(basename "$item")"
  case "$base" in runtimes|tmp|bin) continue;; esac
  mv "$item" "$PREV/" 2>/dev/null || true
done
echo "[restore] data lama disimpan di $PREV"

# Ekstrak arsip (isi: folder data/)
TMPX="$(mktemp -d /tmp/opencode/nodepanel-restore.XXXXXX)"
tar -xzf "$ARCHIVE" -C "$TMPX"
if [ ! -d "$TMPX/data" ]; then echo "[restore] arsip tidak berisi folder data/" >&2; rm -rf "$TMPX"; exit 1; fi
tar -cf - -C "$TMPX/data" . | tar -xf - -C "$DATA_DIR"
rm -rf "$TMPX"

# --- Uji integritas database hasil restore ---
if [ -f "$DATA_DIR/panel.db" ]; then
  python3 - "$DATA_DIR/panel.db" <<'PY'
import sqlite3, sys
c = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True)
r = c.execute("PRAGMA integrity_check").fetchone()
print("[restore] integrity_check:", r[0] if r else "?")
assert r and r[0] == "ok", "integritas database gagal"
PY
fi

echo "[restore] selesai ✓  — nyalakan lagi: systemctl --user start nodepanel.service"
echo "[restore] rollback bila perlu: pindahkan isi $PREV kembali ke $DATA_DIR"
