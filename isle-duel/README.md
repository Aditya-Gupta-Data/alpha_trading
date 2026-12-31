# Isle Duel

A two-player island strategy game for the browser: play a friend through a link, play the
computer, or share one device. It is a separate project that happens to live in this
repository. It imports nothing from the trading system, and nothing there uses it.

## Try it on any computer

Needs Node.js 22.13 or newer.

```bash
cd isle-duel
npm ci && npm run build && npm start
```

Open <http://localhost:8787>.

## Put it on the Mini PC

Handing this to an assistant that can reach the Mini PC? Point it at [deploy/MINIPC.md](deploy/MINIPC.md).

Use a separate copy, so the trading checkout and its cron jobs are untouched:

```bash
git clone --branch claude/busy-newton-hfcluy --single-branch \
  https://github.com/Aditya-Gupta-Data/alpha_trading.git ~/isle-duel-src
cd ~/isle-duel-src/isle-duel
bash deploy/install.sh
```

The game runs as its own user with no view of the home folders, no internet access, half a
CPU core and 400 MB of memory at most. It does not use the `hega` login on purpose: that login could
read the saved matches, hidden cards included.

To update later: `git pull`, then `bash deploy/install.sh` again. Matches in progress survive.

### Give it a web address

The installer leaves the game reachable from the Mini PC only. This gives it its own address,
`https://isleduel.<your-network>.ts.net`:

```bash
bash deploy/web-address.sh public     # anyone with the address can play, no app needed
bash deploy/web-address.sh private    # only through Tailscale
bash deploy/web-address.sh off        # close it again
```

It joins Tailscale as a separate device called `isleduel`, so the Mini PC keeps its own name and
settings. The script prints a link to approve it. **Public** makes a page on your home machine
reachable from the internet. For **private**, share the `isleduel` device with your friend's Tailscale
account in the admin page.

### Look after it

```bash
systemctl status isle-duel            # is it running?
sudo journalctl -u isle-duel -n 50    # recent messages
sudo journalctl -u isle-duel-web -n 50  # the web address
bash deploy/uninstall.sh              # remove it; saved games stay in /var/lib/isle-duel
```

Rooms unused for 14 days are deleted.

## For developers

| Path | What it is |
|---|---|
| `src/shared/engine.ts` | The rules, as a pure reducer. No I/O. |
| `src/shared/rules.ts` | Legal-move queries, used by server and browser alike. |
| `src/shared/ai.ts` | Computer opponent. Decides from the same sanitized view a person gets. |
| `src/shared/view.ts` | The only way match state leaves the server; hides hands, deck and seed. |
| `src/shared/protocol.ts` | Wire events and input validation. |
| `src/server/` | Rooms, seats, timers, SQLite snapshots and action log, Socket.IO. |
| `src/client/` | React interface; `Board.tsx` is the interactive map, `scenery.tsx` its artwork, `advice.ts` the next-move hints, `newyear.tsx` the names on the front page and the New Year countdown. |

```bash
npm run dev                  # live-reloading client on :5173, server on :8787
npm test                     # rules, computer player, sockets
npm run sim -- 1000          # bot soak with invariants checked after every action
npm run build && npm run e2e # two real browsers play a match by clicking (needs Playwright)
npm run replay -- ROOMCODE 1 /path/to/isle-duel.sqlite   # reproduce a recorded match
```

### Where this departs from the PRD

- **Longest road.** The PRD's pseudocode extends a path from both ends of every edge and so
  scores a three-way fork as 3. The walk here never leaves by the corner it entered: 2.
- **Compact island.** 42 corners and 52 edges is impossible for 12 joined hexes (corners − edges
  + hexes must be 1). The layout used has 37 and 48. Twelve hexes have no exact centre, so the
  desert is one of the middle three.
- **Session token.** "256-bit UUIDv4" does not exist; tokens are 256 random bits in hex. The
  server stores only their hash.
- **Simultaneous discards** skip the state-version check, which would otherwise always reject
  the slower player. They stay exactly-once through `pendingDiscards`.
- **Room codes** leave out 0, O, 1, I and L as listed, giving 31⁶ ≈ 888 million codes, not over
  a billion. Wrong guesses are rate-limited.
- **Sync** sends the whole sanitized state (a few KB) instead of differences.
- **One server process.** The PRD's diagram shows two; rooms here live in one.

### Rulings where the PRD was silent

- Setup settlements on the coast or by the desert earn trade tokens too.
- In a forced swap the random cards are drawn before yours are handed over.
- **No neutral factions (owner, 12-31).** The PRD's 19-hex map had two extra colours blocking the board. New matches
  have only the two players; a match saved under the old rule still finishes under it.
- Trading in a Knight does not use up the turn's one card play.
- A turn that times out resolves discards and the robber at random, then passes.
- The bank is unlimited (the PRD's option B).
