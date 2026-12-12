#!/usr/bin/env bash
# NodePanel — pasang service systemd user (autostart + backup + monitor).
#   ./deploy/install-p0.sh           pasang & enable, TIDAK menyalakan panel
#   ./deploy/install-p0.sh --start   pasang, enable, dan langsung nyalakan
# Copot: ./deploy/uninstall-p0.sh
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
UNIT_DIR="$HOME/.config/systemd/user"
NODE_BIN="${NODE_BIN:-$(command -v node || true)}"
[ -n "$NODE_BIN" ] || { echo "node tidak ditemukan di PATH; set NODE_BIN=/path/ke/node" >&2; exit 1; }
NODE_DIR="$(dirname "$NODE_BIN")"

mkdir -p "$UNIT_DIR" "$HOME/.config/nodepanel" "$HOME/.local/share/nodepanel/backups"
chmod 700 "$HOME/.config/nodepanel" 2>/dev/null || true

render() {
  sed -e "s#__PROJECT__#$PROJECT_DIR#g" \
      -e "s#__NODE_DIR__#$NODE_DIR#g" \
      -e "s#__NODE__#$NODE_BIN#g" \
      "$PROJECT_DIR/deploy/$1" > "$UNIT_DIR/$1"
  echo "  terpasang: $UNIT_DIR/$1"
}

echo "[p0] proyek : $PROJECT_DIR"
echo "[p0] node   : $NODE_BIN ($(node -v))"
for u in nodepanel.service nodepanel-backup.service nodepanel-backup.timer \
         nodepanel-monitor.service nodepanel-monitor.timer; do
  render "$u"
done

if [ ! -f "$HOME/.config/nodepanel/env" ]; then
  cat > "$HOME/.config/nodepanel/env" <<'EOF'
# NodePanel — variabel lingkungan (rahasia, jangan commit)
# Aktifkan named tunnel bila sudah punya domain di Cloudflare:
# TUNNEL_MODE=token
# TUNNEL_TOKEN=<token dari dashboard Cloudflare Zero Trust>
# PUBLIC_URL=https://panel.example.com
# — atau tanpa domain sama sekali (URL tetap *.ts.net, akun Tailscale gratis):
# TUNNEL_MODE=tailscale
# MONITOR_WEBHOOK_URL=https://example.com/hook-alert   (opsional)
EOF
  chmod 600 "$HOME/.config/nodepanel/env"
  echo "[p0] dibuat: ~/.config/nodepanel/env (600)"
fi

systemctl --user daemon-reload
# Enable = menyala otomatis saat boot/login (linger). Panel TIDAK langsung
# dijalankan kecuali --start, agar tidak mengejutkan sesi yang sedang mati.
systemctl --user enable nodepanel.service nodepanel-backup.timer nodepanel-monitor.timer >/dev/null
echo "[p0] enabled: nodepanel.service, nodepanel-backup.timer, nodepanel-monitor.timer"

if [ "${1:-}" = "--start" ]; then
  systemctl --user start nodepanel.service
  systemctl --user start nodepanel-backup.timer nodepanel-monitor.timer
  echo "[p0] panel & timer dinyalakan. Cek: systemctl --user status nodepanel"
else
  systemctl --user start nodepanel-backup.timer >/dev/null 2>&1 || true
  echo "[p0] panel TIDAK dinyalakan (enable saja). Nyalakan kapan pun:"
  echo "[p0]   systemctl --user start nodepanel"
  echo "[p0]   systemctl --user enable --now nodepanel-monitor.timer"
fi
echo "[p0] selesai ✓"
