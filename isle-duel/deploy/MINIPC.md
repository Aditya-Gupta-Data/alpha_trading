# Put Isle Duel on the Mini PC: instructions for an agent (or person) with access

You are helping the owner install a small browser game on their home server. The owner is not
technical: explain in plain English, and show them any link or password prompt to handle themselves.

**Result:** the game runs on the Mini PC (`minipc1`) as its own service, the Mac can be off, and it
opens at `https://isleduel.<their-network>.ts.net`.

## Rules

1. Work only in `~/isle-duel-src` and through the two scripts below. Do not touch
   `~/alpha_trading`, its `.env`, `data/`, `logs/`, any crontab, `ufw`, SSH settings, the
   `hega-ttyd` service, or this machine's own Tailscale login, name or settings.
2. Never ask for, print or type a password or key. If `sudo` asks, the owner types it.
3. Do not run the game as the `hega` login. Hega may be the opponent, and that login could then read
   the saved matches, hidden cards included. The scripts create a separate `isleduel` user.
4. **Ask the owner "public or private?" before step 4 and use their answer.** Public puts a page on
   their home server on the open internet.
5. If something unexpected appears, stop and report it instead of improvising.

## Steps

1. From the owner's Mac: `ssh mini_pc1@192.168.29.158`, or `ssh mini_pc1@100.72.160.38` away from home.
2. Look first, and show the output:
   ```bash
   hostname; node --version; tailscale version | head -1; free -h | head -2; df -h / | tail -1
   ss -ltn | grep -E ':(8787) ' || echo "port 8787 is free"
   systemctl --failed --no-pager
   ```
   The game needs Node 22.13 or newer. If it is missing: `sudo snap install node --classic --channel=22`.
   If another version is already installed and something uses it, stop and ask.
3. Install the game (builds it, runs its tests, starts the service):
   ```bash
   git clone --branch claude/busy-newton-hfcluy --single-branch \
     https://github.com/Aditya-Gupta-Data/alpha_trading.git ~/isle-duel-src
   cd ~/isle-duel-src/isle-duel && bash deploy/install.sh
   ```
   If the clone asks for a GitHub login, copy the folder from the Mac's own clone with `scp` instead.
4. Give it its address, with the owner's choice:
   ```bash
   bash deploy/web-address.sh public     # anyone with the address, no app needed
   bash deploy/web-address.sh private    # only through Tailscale
   ```
   It can print one or two `https://login.tailscale.com/…` links. Give each to the owner to open and
   approve; the script waits. For private, the owner then shares the `isleduel` device with Hega's
   Tailscale account in the Tailscale admin page (Machines → isleduel → Share).
5. Check and report:
   ```bash
   systemctl is-active isle-duel isle-duel-web hega-ttyd
   curl -s http://127.0.0.1:8787/healthz; echo
   sudo tailscale --socket=/run/isle-duel-web/tailscaled.sock serve status
   sudo -u isleduel ls /home/mini_pc1      # must say Permission denied
   tailscale status --self --peers=false   # this machine must still be called minipc1
   systemctl --failed --no-pager
   ```

Then tell the owner the address, what changed, and anything that looked wrong. A new address can
take a few minutes to start working. Ask them to open it on a phone using mobile data.

## Later

- Update: `cd ~/isle-duel-src && git pull && cd isle-duel && bash deploy/install.sh`
- Close the address: `bash deploy/web-address.sh off`. Remove everything: `bash deploy/uninstall.sh`
