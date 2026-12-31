#!/bin/bash
# Remove the game service and program. Saved games stay in /var/lib/isle-duel.
set -euo pipefail
sudo systemctl disable --now isle-duel || true
sudo rm -f /etc/systemd/system/isle-duel.service
sudo systemctl daemon-reload
sudo rm -rf /opt/isle-duel
echo "Removed. If you opened it through Tailscale, also run:  sudo tailscale serve reset"
echo "(That clears every Tailscale serve/funnel rule on this machine; check 'tailscale serve status' first.)"
