#!/usr/bin/env bash
# Copot unit systemd user NodePanel (data & backup TIDAK dihapus).
set -euo pipefail
UNIT_DIR="$HOME/.config/systemd/user"
set +e
systemctl --user disable --now nodepanel.service nodepanel-backup.timer nodepanel-monitor.timer >/dev/null 2>&1
set -e
for u in nodepanel.service nodepanel-backup.service nodepanel-backup.timer \
         nodepanel-monitor.service nodepanel-monitor.timer; do
  rm -f "$UNIT_DIR/$u"
done
systemctl --user daemon-reload
echo "[p0] unit dicopot ✓ (data/, backups, dan ~/.config/nodepanel/env tetap ada)"
