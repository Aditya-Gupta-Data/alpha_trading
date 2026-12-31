#!/bin/bash
# Give the game its own web address, https://isleduel.<your-network>.ts.net
#   bash deploy/web-address.sh public    # anyone with the address can open it, no app needed
#   bash deploy/web-address.sh private   # only devices on your Tailscale network
#   bash deploy/web-address.sh off       # close it again
# It appears in Tailscale as a separate device called "isleduel". This machine's own
# Tailscale name, login and settings are not touched. Run deploy/install.sh first.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
MODE="${1:-}"
NAME="${NAME:-isleduel}"
case "$MODE" in public|private|off) ;; *) sed -n '2,7p' "$0" | cut -c3-; exit 1 ;; esac
[ "$(uname -s)" = Linux ] || { echo "Run this on the Mini PC, not the Mac."; exit 1; }

if [ "$MODE" = off ]; then
    sudo systemctl disable --now isle-duel-web
    echo "The web address is closed. The game still runs on this machine only."; exit 0
fi

[ "$(curl -fsS http://127.0.0.1:8787/healthz 2>/dev/null)" = ok ] || { echo "The game is not running yet. First:  bash deploy/install.sh"; exit 1; }
TAILSCALED="$(command -v tailscaled || ls /usr/sbin/tailscaled 2>/dev/null || true)"
if [ -z "$TAILSCALED" ] || ! command -v tailscale >/dev/null; then echo "Tailscale is not installed on this machine."; exit 1; fi
case "$(readlink -f "$TAILSCALED")" in */snap*) echo "Tailscale is installed as a snap here, which this script does not support."; exit 1 ;; esac
GAME_USER="$(systemctl show -p User --value isle-duel)"
[ -n "$GAME_USER" ] || { echo "The isle-duel service was not found. First:  bash deploy/install.sh"; exit 1; }

sed -e "s|@USER@|$GAME_USER|" -e "s|@GROUP@|$(id -gn "$GAME_USER")|" -e "s|@TAILSCALED@|$TAILSCALED|" isle-duel-web.service \
    | sudo tee /etc/systemd/system/isle-duel-web.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable isle-duel-web >/dev/null
sudo systemctl restart isle-duel-web
ts() { sudo tailscale --socket=/run/isle-duel-web/tailscaled.sock "$@"; }
for _ in $(seq 1 20); do ts status --json >/dev/null 2>&1 && break; sleep 0.5; done

echo "== If a link appears below, open it in your browser and approve the new device \"$NAME\"."
ts up --hostname="$NAME" --accept-dns=false --accept-routes=false --ssh=false
echo "== Opening the address. If another link appears, open it to allow this once."
# Straight after connecting, Tailscale can still be loading its settings and refuse this.
for try in $(seq 1 15); do
    if ts serve reset 2>/dev/null; then break; fi
    [ "$try" != 15 ] || { echo "Tailscale did not become ready. Run this command again in a minute."; exit 1; }
    sleep 2
done
if [ "$MODE" = public ]; then ts funnel --bg 8787; else ts serve --bg 8787; fi
echo
ts serve status
echo
echo "Done ($MODE). A new address can take a few minutes to start working everywhere."
