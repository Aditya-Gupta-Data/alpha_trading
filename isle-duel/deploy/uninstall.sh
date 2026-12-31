#!/bin/bash
# Remove the game service and program. Saved games stay in /var/lib/isle-duel.
set -euo pipefail
sudo systemctl disable --now isle-duel-web 2>/dev/null || true
sudo systemctl disable --now isle-duel || true
sudo rm -f /etc/systemd/system/isle-duel.service /etc/systemd/system/isle-duel-web.service
sudo systemctl daemon-reload
sudo rm -rf /opt/isle-duel
echo "Removed. If you had a web address, also delete the device \"isleduel\" in the Tailscale admin page."
