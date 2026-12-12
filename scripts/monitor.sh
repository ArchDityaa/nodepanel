#!/usr/bin/env bash
# NodePanel — monitoring sederhana (dipakai nodepanel-monitor.timer tiap 5 menit)
# - Cek /api/health; bila gagal, restart service nodepanel (sekali per run).
# - Cek pemakaian disk folder proyek: peringatan >=85%, kritis >=92%.
# - Log ringkas ke ~/.local/state/nodepanel/monitor.log
# - Bila MONITOR_WEBHOOK_URL diisi (env), alert dikirim sebagai JSON POST.
# Mode uji tanpa restart: MONITOR_NO_RESTART=1 ./scripts/monitor.sh
set -uo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PANEL_PORT:-7000}"
LOG_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/nodepanel"
LOG_FILE="$LOG_DIR/monitor.log"
mkdir -p "$LOG_DIR"

ts="$(date '+%Y-%m-%d %H:%M:%S')"
alerts=()

notify() {
  alerts+=("$1")
  if [ -n "${MONITOR_WEBHOOK_URL:-}" ]; then
    payload="$(python3 -c 'import json,sys; print(json.dumps({"text": sys.argv[1], "time": sys.argv[2]}))' "[NodePanel] $1" "$ts")"
    curl -fsS --max-time 10 -X POST -H 'Content-Type: application/json' -d "$payload" "$MONITOR_WEBHOOK_URL" >/dev/null 2>&1 || true
  fi
}

# --- Kesehatan panel ---
health=""
for i in 1 2; do
  if curl -fsS --max-time 5 "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then
    health="ok"; break
  fi
  sleep 2
done

if [ "$health" = "ok" ]; then
  echo "[$ts] health OK" >> "$LOG_FILE"
else
  msg="Panel TIDAK merespons di port $PORT"
  echo "[$ts] $msg" >> "$LOG_FILE"
  notify "$msg"
  if [ "${MONITOR_NO_RESTART:-0}" = "1" ]; then
    echo "[$ts] MONITOR_NO_RESTART=1 — restart dilewati" >> "$LOG_FILE"
  elif systemctl --user restart nodepanel.service >/dev/null 2>&1; then
    echo "[$ts] service di-restart via systemctl --user" >> "$LOG_FILE"
  else
    echo "[$ts] restart gagal (service tidak dikenal?)" >> "$LOG_FILE"
  fi
fi

# --- Disk ---
pct="$(df --output=pcent "$PROJECT_DIR" | tail -1 | tr -d ' %')"
free="$(df -h "$PROJECT_DIR" | tail -1 | awk '{print $4}')"
data_size="$(du -sh "$PROJECT_DIR/data" 2>/dev/null | cut -f1)"
echo "[$ts] disk terpakai ${pct}% (bebas ${free}), data/ ${data_size}" >> "$LOG_FILE"
if [ "${pct:-0}" -ge 92 ]; then
  notify "Disk KRITIS: terpakai ${pct}% (bebas ${free}) — bersihkan sekarang"
elif [ "${pct:-0}" -ge 85 ]; then
  notify "Disk hampir penuh: terpakai ${pct}% (bebas ${free})"
fi

# --- Umur backup terakhir ---
backup_dir="${BACKUP_DIR:-$HOME/.local/share/nodepanel/backups}"
latest="$(ls -1t "$backup_dir"/nodepanel-*.tar.gz 2>/dev/null | head -1)"
if [ -n "$latest" ]; then
  age_h=$(( ( $(date +%s) - $(stat -c %Y "$latest") ) / 3600 ))
  echo "[$ts] backup terakhir: $(basename "$latest") (${age_h} jam lalu)" >> "$LOG_FILE"
  [ "$age_h" -gt 48 ] && notify "Backup terakhir sudah ${age_h} jam — periksa timer backup"
else
  notify "Belum ada backup sama sekali di $backup_dir"
fi

tail -n 200 "$LOG_FILE" > "$LOG_FILE.tmp" && mv "$LOG_FILE.tmp" "$LOG_FILE"
if [ "${#alerts[@]}" -gt 0 ]; then
  echo "[$ts] ALERT: ${alerts[*]}" >&2
  exit 1
fi
exit 0
