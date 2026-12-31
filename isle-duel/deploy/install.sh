#!/bin/bash
# Install or update Isle Duel on the Linux Mini PC. Run from the isle-duel folder:
#   bash deploy/install.sh                     # runs the game as its own user, "isleduel"
#   GAME_USER=somename bash deploy/install.sh  # or as a login that already exists
# Touches only /opt/isle-duel, /var/lib/isle-duel and one systemd service. It does not
# edit cron, the trading checkout or Tailscale; opening the game to others is a separate step.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
GAME_USER="${GAME_USER:-isleduel}"

[ "$(uname -s)" = Linux ] || { echo "Run this on the Mini PC, not the Mac."; exit 1; }
if [ "$(id -u)" = 0 ]; then echo "Run this as your normal user; it asks for sudo itself."; exit 1; fi
if [ "$GAME_USER" = "$(id -un)" ] || [ "$GAME_USER" = root ]; then
    echo "Pick a user other than your own: the game must not run with access to the trading files."; exit 1
fi
NODE="$(command -v node || true)"
if [ -z "$NODE" ] || ! "$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; then
    echo "Node.js 22.13 or newer is needed (found: ${NODE:-none})."
    echo "Install it with:  sudo snap install node --classic --channel=22"
    exit 1
fi
NODE="$(readlink -f "$NODE")"
case "$NODE" in
    /home/*|/root/*) echo "Node lives in a home folder ($NODE), which the locked-down service cannot see."
        echo "Install a system-wide copy:  sudo snap install node --classic --channel=22"; exit 1 ;;
    /usr/bin/snap) NODE=/snap/node/current/bin/node ;;
esac
if ! systemctl is-active --quiet isle-duel && ss -ltnH 'sport = :8787' | grep -q .; then
    echo "Port 8787 is already used by something else on this machine. Nothing was changed."; exit 1
fi

echo "== Building"
npm ci --no-audit --no-fund
npm run build
echo "== Testing"
npm test

echo "== Installing (sudo)"
id -u "$GAME_USER" >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin "$GAME_USER"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp -r dist package.json package-lock.json "$STAGE/"
(cd "$STAGE" && npm ci --omit=dev --no-audit --no-fund >/dev/null)
sudo install -d -m 755 /opt/isle-duel
sudo rm -rf /opt/isle-duel/dist /opt/isle-duel/node_modules
sudo cp -r "$STAGE/." /opt/isle-duel/
sudo chown -R root:root /opt/isle-duel
sudo chmod -R a+rX /opt/isle-duel
sed -e "s|@USER@|$GAME_USER|" -e "s|@GROUP@|$(id -gn "$GAME_USER")|" -e "s|@NODE@|$NODE|" deploy/isle-duel.service \
    | sudo tee /etc/systemd/system/isle-duel.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable isle-duel >/dev/null
sudo systemctl restart isle-duel

for _ in $(seq 1 20); do
    if [ "$(curl -fsS http://127.0.0.1:8787/healthz 2>/dev/null)" = ok ]; then
        echo; echo "Isle Duel is running on this machine as '$GAME_USER'. Saved games survive reboots."
        echo "Next, give it a web address:  bash deploy/web-address.sh public   (or private)"
        exit 0
    fi
    sleep 0.5
done
echo "The service did not answer. Last log lines:"; sudo journalctl -u isle-duel -n 30 --no-pager; exit 1
