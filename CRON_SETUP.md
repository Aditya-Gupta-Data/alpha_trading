# CRON_SETUP.md — Who Runs What, Where

Ground truth for every schedule is `scripts/setup_cron.sh` (VM) and the Mac
crontab block below — this file is the human/LLM-readable mirror. If a count or
time here ever disagrees with `setup_cron.sh`, the script wins; fix this file.

Since decision #47 the **VM is the trading engine** — the Mac is not required
for anything market-hours. Token-renewal cadence + rationale: `docs/token_renewal_cadence.md`
and `DECISIONS.md` #48/#51.

## The VM (the engine — always on)

Every VM job is installed by the idempotent script (safe to re-run after every
`git pull`). On 2026-11-06 the script's jobs are numbered 1–38; #39 (alt-data
fleet) and #40 (alt-data → GraphRAG) are deliberately NOT installed on the VM
and run from a manual crontab line on the Mini PC. Jobs added after July
(#33, #35–#38) are described in their own sections at the end of this file.

```bash
# on the VM (SSH from the Mac: gcloud compute ssh adigupta1998@alpha-trading-vm \
#   --project=project-37632031-10d0-47dd-b6f --zone=us-central1-a)
cd ~/alpha_trading && bash scripts/setup_cron.sh
```

Ordered by IST fire time (`CRON_TZ=Asia/Kolkata`; the script refuses to install
unless the host clock is +0530 — Debian cron ignores `CRON_TZ`, ledger Issue 1):

| IST | Job | What |
|---|---|---|
| 07:00 daily | `src.renew_token` | Mints the day's Dhan token — V2 creds fetched from **GCP Secret Manager** at runtime, never on disk. THE only scheduled renewal (never add a second — #48). |
| 08:00 Mon-Fri | `src.suggest` | Daily momentum/trend suggestions digest (per-ticker technical read). |
| 08:05 Mon-Fri | `src.morning_brief` | **NEW (Directive 2, 2026-07-27):** the distinct pre-open account-level card — last night's macro read (gated: never names an analog unless `macro_regime.declare()` actually declared one, never claims execution — the engine has zero execution authority, Rule 5), today's watchlist/book results-date proximity, and the book going into the session. Reads only overnight artifacts, no live quotes. |
| 09:10 Mon-Fri | `src.master_scheduler` | The full automated paper session; waits for the 09:15 open, self-terminates 15:30 (#45). |
| every 15m, mkt hrs Mon-Fri | `src.ingestion.intraday_tracker` | Read-only 15-min price snapshot → `data/lake/intraday_15m.jsonl` (not traded on yet). Self-gates to 09:15–15:30; fail-open per ticker. All calls share the host-wide `_throttle()` gate (DH-905 fix). |
| 15:35 Mon-Fri | `src.main` | Watchlist alert checks. |
| 15:40 Mon-Fri | `src.ingestion.chain_archiver` | EOD option-chain capture — unbuyable later (#36). After the 15:30 self-termination ⇒ zero token contention. |
| (live loop, 60 s) | `execution.live_pricer.tick` via `live_bridge` | **#120:** PAPER_2L_LIVE marks/exits on crossed bid/ask — ≤ 3 option-chain fetches per tick, ≥ 3 s apart, one per (underlying, expiry) per 5 min, none at/after 15:27. |
| 15:42 Mon-Fri | `src.execution.recon_engine` | **Broker recon (#118, was manual-only).** GET-only positions/holdings/funds vs the paper book → `logs/recon.jsonl`; 🔴 card only on a mismatch. Before the 15:45 mirror push so the desk's Compliance tab is fresh daily. Log: `logs/recon_engine.log` |
| 15:45 Mon-Fri | `src.eod_summary` | MTM P&L + active positions + net-delta card. Journal + brain_map only (no Dhan token). |
| 16:30 Mon-Fri | `src.ceo_brief` | ONE cross-department card (ops / issues / deploys / risk / P&L). Reuses eod_summary's numbers. |
| 16:35 Mon-Fri | `src.reporting.markdown_ledger` | **NEW 2026-09-19 (cron #32):** renders the LIVE TRADE BOOK `docs/LIVE_TRADE_BOOK.md` (account line, open trades with margin/age, last 50 resolved with P&L/R/verdict) from the journal + equity events + brain_map.db (read-only). After the CEO brief so the day's settlements are in. The Mac's launchd sync agent pulls it down (`mac_auto_sync.sh` stage 3). Log: `logs/markdown_ledger.log` |
| 18:50 daily | `src.ingestion.rss_ingester` | Publishers' own RSS → dedup → classify NEW via Text Intelligence Manager (#75). Cost-safe: inherits the `ollama` backend ⇒ zero API spend on the VM until enabled. |
| 19:10 daily | `src.news_processor` | Google-News RSS → Gemini → `data/news_sentiment.json` (the cloud LLM the VM can reach). Feeds `forecast.py`. |
| 19:15 daily | `src.ingestion.bhavcopy_clerk --backfill 5` | NSE EOD bhavcopy into the lake (moved Mac → VM 08-04). `--backfill 5` self-heals up to 5 missing days. NSE, not Dhan: no token. Log: `logs/bhavcopy_clerk.log`. Indexed here 2026-11-06. |
| 19:20 daily | `src.ingestion.earnings_calendar` | `days_to_results` feed; whole-calendar overwrite so postponements heal. |
| 19:25 daily | `src.ingestion.corporate_events` | NSE corporate announcements into `data/lake/events/` (job 28, wired 08-05). The evidence for `corporate_risk_halt`, which fails CLOSED on a stale feed, so this job is what makes the halt work; labels triaged by #176. Log: `logs/corporate_events.log`. Indexed here 2026-11-06. |
| 19:30 daily | `src.ingestion.deals_tracker` | EOD bulk & block deals footprint → `data/bulk_deals.json`. Advisory-only (#60), fails open. |
| 19:35 daily | `src.ingestion.flows_tracker` | FII/DII daily cash flows; one row/day into `data/` + the lake. |
| 19:40 daily | `src.ingestion.cross_asset` | MCX commodities + global indices into `data/lake/cross_asset/` (job 29). Capture-only: nothing in Dept 2/3 imports it. Expired MCX ids return no bars, so contracts are rolled (`scrip_master` roller, state in `data/state/active_mcx_contracts.json`). Log: `logs/cross_asset.log`. Indexed here 2026-11-06. |
| 19:45 daily | `src.ingestion.daily_archiver` | Snapshots perishable news/macro artifacts into the lake before sleep_phase. |
| 19:50 Mon-Fri | `src.firm_treasury --rotate` | Re-routes the equity desk's budget after the Mac's ~19:20 artifact ship (#83). |
| 19:50 daily | `src.analysis.macro_nightly` | The Dept-8 macro heartbeat: FRED ingest → NSE indices ingest → regime `declare()` → Stage-B forward scoring (fail-open last). No Dhan token, so the shared 19:50 slot is contention-free. |
| 20:00 daily | `src.sleep_phase` | Brain Map pass — decay-only on the VM (no Ollama; edge mining runs opportunistically from the Mac). |
| 20:20 daily | `src.discovery.nightly` | Gated Phase-5 miner pass (#76): skips (exit 0) unless ops heartbeats green + no INGESTION problems + `daily_context` ≥ 40 frames (60 → 50 → 40 on 2026-08-16, decisions #87/#88). Every 7th skip fires one Discord note. |
| 20:30 daily | `src.ops_monitor` | Log sweep + job heartbeats → Discord health card. |
| 20:40 daily | `src.bug_ledger` | Folds the ops sweep's problem lines + silent rejections/halts into `logs/autonomous_bug_report.jsonl` for the Thursday Protocol (#84). |
| 21:00 daily | `src.validation.run_proving_court` | **The Proving Court (#97).** Ages CANDIDATEs → TRIAL, enrols the Glassbreaking primitives, seeds a weekly placebo batch, runs the shadow strategies over the bhavcopy universe priced from the 15:40 archived chain, grades open shadows, writes n/wins/Wilson LB + placebo FDR to `data/proving_court.json` for the 16:30 CEO brief. Shadow only. Log: `logs/proving_court.log` |
| every 2h :00 | `src.portfolio_report` | Report card; the SCRIPT self-gates to market hours and exits quietly otherwise. Even-hour slots never touch the 07:00 renewal minute. |
| every 2h :30 | `src.portfolio_greeks` | Book-level net delta/vega budget advisory (#71); self-gates like the report. One card/day only on a breach. Kill switch in `config.json`. |
| Sat 10:00 | `src.validation.digest` | Weekly proving-harness digest — what's in trial, what validated/died, the placebo false-discovery rate. Read-only. |
| Sat 10:05 | `src.performance` | Weekly Sharpe/Sortino/max-drawdown over the REAL resolved paper trades (#72); abstains silently below the floor. |

Also on the VM (systemd, `Restart=always`, enabled on boot): the API gateway
(`alpha-trading`), the Discord bot (`alpha-discord-bot`), and the Cloudflare
tunnel (`cloudflared-tunnel`). The old `alpha-market-loop` service is
**disabled — do not re-enable** (superseded by the scheduler).

Requirements baked into the VM already: `cloud-platform` OAuth scope (needed for
Secret Manager; changing scopes requires a stop/start) and per-secret IAM grants
for `dhan-pin` / `dhan-totp-secret` / `dhan-api-key` / `dhan-api-secret`.

`src.evolution` is deliberately NOT on the VM (it needs a local Ollama) — it runs
on the Mac via launchd (`scripts/com.alphatrading.evolution.plist`).

## The home node — the always-on Linux Mini PC (decision #99, 2026-09-16)

**This box replaces the Mac's role, and nothing else.** Every job below is
one the Mac used to run from a LaunchAgent or its crontab and missed whenever
the lid was shut (the sync shipped 2/7 on 09-15; the Saturday recalibration
had not run since 08-01). The VM's schedule above is untouched. The node
NEVER renews or pushes a Dhan token (#48) and never runs `setup_cron.sh`.

**2026-10-10 — the node goes live in two steps (decision #143): a SHADOW
week beside the Mac first, promotion only on a clean report.** The box sits
on a UPS and a LAN cable but will still lose power or the network now and
then, so the schedule is built for a box that is *almost* always on.

**Building the box from a blank Ubuntu Server install: `docs/HOME_NODE_SETUP.md`** (BIOS, OS, no-sleep, packages, repo, venv, the corpus and `.env` copy from the Mac, gcloud, optional Ollama, verification). `bash scripts/node_preflight.sh` checks all of it read-only and names each fix. Then:

Step 1 — the shadow trial (clock must be IST — `sudo timedatectl set-timezone
Asia/Kolkata` first; the installer refuses macOS, the VM and a non-IST clock):

```bash
cd ~/alpha_trading && bash scripts/setup_mininode_cron.sh --shadow
```

Same jobs, same times, full work — but `ALPHA_NODE_SHADOW=1` in the crontab
makes the sync **ship nothing** (it logs `SHADOW: would have shipped k/7`),
the miner **apply nothing** on the VM (`--no-apply`) and the scrip master
post **no Discord card** (`--quiet`). The Mac keeps its LaunchAgents and owns
the lane all week; the node only proves it can keep the clock. After seven
full days, read the week from the node's own logs:

```bash
cd ~/alpha_trading && python3 scripts/node_trial_report.py
```

One row per day (which of the three slots fired, producer failures,
would-have-shipped k/7, the read-only pull, the miner, reboots) and a verdict.
`RELIABLE` means every slot fired, every producer succeeded and every ship
would have been 7/7. Anything else lists exactly what went wrong.

Step 2 — promotion, only on `RELIABLE`: re-run **without** `--shadow`
(`bash scripts/setup_mininode_cron.sh`), hand-run `bash scripts/mac_auto_sync.sh
--force` once and confirm `shipped 7/7`, then retire the Mac's copies with the
command below so two machines never ship the same files.

| IST | Job | Replaces | Log |
|---|---|---|---|
| 07:30, 12:30, 19:20 daily | `scripts/mac_auto_sync.sh` | the `com.aditrader.sync` LaunchAgent (sector bars, valuation, F&O bundle, darling ids, bars cache → the 7-file ship to the VM; keeps its own 180-min throttle) | `logs/mac_auto_sync.log` (+ `.cron.log`) |
| `@reboot` + 90 s | `scripts/mac_auto_sync.sh` | **NEW 10-10:** catch-up after a power cut — plain cron never replays a slot it slept through; the 180-min throttle makes a boot-time run free | same |
| 21:00 daily | `scripts/mine_edges.sh` | the edge-miner LaunchAgent (local Ollama, self-gates on > 20 h) | `logs/edge_miner.log` |
| `@reboot` + 120 s | `scripts/mine_edges.sh` | **NEW 10-10:** same catch-up; the > 20 h self-gate makes it free | same |
| 02:00 Saturday | `scripts/run_evolution.sh` | the evolution LaunchAgent (local Ollama, never auto-applies) | `logs/evolution.log` |
| 09:30 Saturday | `src.ingestion.scrip_master` | Mac crontab | `logs/scrip_master.log` |
| ~~10:00 Saturday~~ | ~~`src.analysis.weekly_recalibration`~~ | **REMOVED 10-10** — Architect ruling E3 moved it to VM cron #36 (Friday 22:00) on 10-09; a node copy would recalibrate against a stale journal every week | — |

**What a dark box costs, job by job.** One missed slot is harmless: three
slots a day, the bhavcopy fetch walks back five weekdays, sector bars only
extend forward. The VM protects itself when the ship stops: the sector veto
abstains, darling entries stop after 3 stale days, the liquidity check fails
closed after 7, and the ops card names the stale artifact (by design only
after ~3 missed days — so a dead node is not noticed the same day). The
Ollama jobs are safe to miss. Prerequisites for a box that comes back on its
own: the router and fibre box on the **same UPS** (a box that is up with no
internet fails every fetch and only logs it), BIOS "Restore on AC Power Loss
= Power On" (the UPS only delays the outage; when its battery dies this is
what brings the box back), and the suspend masking below.

Every script resolves ONE explicit interpreter through `scripts/node_env.sh`
(`$ALPHA_PY` → the repo `venv/bin/python` → the Mac framework python →
`command -v python3`, and it logs which), pins `CLOUDSDK_PYTHON` to it, and
`config.GCLOUD_PATH` falls back from the Mac's Homebrew path to the first
`gcloud` on a widened PATH. Prerequisites on the node: **automatic suspend disabled** (the box must
never sleep — `sudo systemctl mask sleep.target suspend.target
hibernate.target hybrid-sleep.target`, `IdleAction=ignore` in
`/etc/systemd/logind.conf`, GNOME `sleep-inactive-ac-type 'nothing'`, and in
the BIOS "Restore on AC Power Loss = Power On" with any auto power-off timer
off), python 3.12+, a
`venv` with `requirements.txt`, `.env` copied from the Mac by USB/scp (never
through chat), `gcloud auth login` + `gcloud config set project
project-37632031-10d0-47dd-b6f`, optionally `ollama` for the two LLM jobs.

**Once the node's first sync ships 7/7, retire the Mac's copies** so two
machines never ship the same files:

```bash
launchctl unload ~/Library/LaunchAgents/com.aditrader.sync.plist ~/Library/LaunchAgents/com.adityagupta.alpha-edge-miner.plist ~/Library/LaunchAgents/com.alphatrading.evolution.plist 2>/dev/null; ( crontab -l 2>/dev/null | grep -v -e 'src.analysis.patience_basket' -e 'src.analysis.weekly_recalibration' -e 'src.ingestion.scrip_master' -e 'fetch_sector_bars' ) | crontab -
```

> **The Mac section below is HISTORY once the node is live** — kept for the
> lessons in it (absolute interpreter paths, the gcloud python trap).

## The node replica — the VM's analytics schedule, run in parallel (decision #144, narrowed by #146)

**What and why.** Role separation (#146, 2026-10-17): the GCP VM is the ONLY execution
node, the Mini PC is the analytics hub. The block runs the VM's schedule MINUS the live
session lane (`master_scheduler`, `recon_engine`, `intraday_tracker` ×2, `chain_archiver`)
and the book jobs (#147: briefs, EOD/CEO cards, portfolio reports, treasury rotation),
so the two hosts never run the session for one Dhan account at once; the heavy nightly
work (Proving Court, macro nightly, discovery, backfills) runs on the node's own database.
`master_scheduler` and `live_bridge` also refuse to start on the node by themselves
(`src/node_role.py`), and `setup_cron.sh` refuses to install there. The VM changes in no
way, and every night the node reconciles itself against the VM. The home-lane block
above (sync, miner, evolution, scrip master) keeps running beside it.

**Order, once the node passes `scripts/node_preflight.sh` (weekend, market closed):**

```bash
cd ~/alpha_trading
bash scripts/node_seed_from_vm.sh --yes          # start from the VM's live book (read-only on the VM)
bash scripts/setup_node_replica_cron.sh          # the VM's schedule + heartbeat + nightly reconcile
bash scripts/setup_node_replica_cron.sh --dry-run   # (optional first) print the block
```

`--with-token` is a separate, deliberate step: it adds a 07:15 job that READS the
token the VM already renewed. The node never renews (decision #48: one active token).
It also makes the node a second consumer of the Dhan account's call budget, so do not
enable it on a day the VM's own session is the thing being watched. Without it the
node's market-hours jobs abstain with named reasons and the reconcile says so.

| IST | Job | Notes |
|---|---|---|
| the VM's other lines | rendered from `scripts/setup_cron.sh` by `scripts/node_replica_block.py` | never retyped, cannot drift. Left off (`node_role.NEVER_ON_NODE`, 18 lines): `src.renew_token`, `publish_dashboard_mirror.sh` ×2; the live lane — `src.master_scheduler`, `src.execution.recon_engine`, `src.ingestion.intraday_tracker` ×2, `src.ingestion.chain_archiver` (#146); the book jobs — `src.main`, `src.suggest`, `src.morning_brief`, `src.eod_summary`, `src.ceo_brief`, `src.portfolio_report`, `src.portfolio_greeks`, `src.performance`, `src.firm_treasury --rotate`, `src.reporting.markdown_ledger` (#147). 19 lines remain |
| every minute | `scripts/node_heartbeat.sh` | `logs/node_heartbeat.log` — the outage record |
| 23:30 | `python -m src.node_reconcile` | `logs/node_reconcile/<day>.md` + one `[minipc1]` Discord card |
| 07:15 (only `--with-token`) | `scripts/node_token_mirror.sh` | read-only copy of the VM's current token |

The block also sets `ALPHA_NODE_LABEL=minipc1` (every Discord card, plain message and
email from the node carries it), `ALPHA_NODE_ROLE=analytics`, `ALPHA_NODE_REPLICA=1`, and an
`OPS_EXPECTED_JOBS` derived from the VM's heartbeat list minus the logs of the jobs left off. There are **no `@reboot`
catch-up lines** in this block on purpose: a job the node missed is the measurement.

**Reading the reports.** `logs/node_reconcile/<day>.md`: node uptime and dark windows,
jobs (ran on both / missing on node / no evidence), differences (area, subject, VM, node,
explained), then for-information items, then the limits. Verdicts: `MATCH`;
`MATCH_WITH_OUTAGE_GAPS` (every difference overlaps a node outage); `DIVERGED` (something
differs with no outage to blame — read it); `INCONCLUSIVE` (the VM could not be read).
Saturday's report adds the week. `python3 -m src.node_reconcile --week` prints it any time;
`--date YYYY-MM-DD --no-notify` re-files a day without posting.

**What the VM sees.** Once a night, one `gcloud compute scp` of a single file to `/tmp`, one
`gcloud compute ssh` that runs it read-only (sqlite `mode=ro`) and deletes it. No VM repo file,
cron line, service or database is touched. With `--with-token`, one more read-only `grep` of
one line, at 07:15. The seed script (once) takes a consistent snapshot into `/tmp/node_seed` and
removes it.

**Honest limits (printed in every report):** no human presses Approve on the node, so decisions
that wait for a person differ by construction unless paper auto-approve is on; artifacts built
from live fetches differ by fetch timing; a silent cron job leaves no log movement.

## LLM jobs on the Mini PC (decision #149, 2026-10-17)

The edge miner and the weekly evolution run **only on the Mini PC**, from the replica
block: `scripts/mine_edges.sh` daily 21:00 (the VM graph's one miner) and
`scripts/run_evolution.sh` Saturday 02:00, through the local FreeLLMAPI router (#148,
`docs/HOME_NODE_SETUP.md` §13). Both refuse to start on any other host. The Mac's two
LaunchAgents for them are retired with one command, run on the Mac (the plists are kept
in the existing `retired-alphatrading` folder, so this is reversible):

```bash
cd ~/Library/LaunchAgents && launchctl unload com.adityagupta.alpha-edge-miner.plist com.alphatrading.evolution.plist; mkdir -p retired-alphatrading && mv com.adityagupta.alpha-edge-miner.plist com.alphatrading.evolution.plist retired-alphatrading/ && launchctl list | grep -E 'alpha-edge-miner|alphatrading.evolution' || echo "both retired"
```

The Mac keeps `com.aditrader.sync` (the artifact ship) and its crontab, plus (from 2026-11-06) `com.alphatrading.notebooklm-sync`: at login and hourly it rebuilds the owner's NotebookLM Google Docs from `origin/main` when main has moved (`scripts/install_notebooklm_autosync.sh`; log `~/Library/Logs/alpha_trading_notebooklm.log`). Not part of trading.

## The Mac (development + chat agent; the miner moved to the Mini PC, #149)

**RETIRED by #149 — LaunchAgent** (`~/Library/LaunchAgents/com.adityagupta.alpha-edge-miner.plist`):
ran `scripts/mine_edges.sh` at every login and daily at 21:00. The miner itself
decides whether it's due (>20h since last success, Ollama up) and skips silently
otherwise — so the Mac being open more often costs nothing. Reinstall if needed:

```bash
launchctl load ~/Library/LaunchAgents/com.adityagupta.alpha-edge-miner.plist
```

**Crontab (as of 2026-07-20): TWO Dept-8 jobs — the Darling two-clock
architecture (decision #77)**, plus the weekly scrip reconciliation. All Mac-only
by the boundary doctrine (the bhavcopy lake, pricer and valuation engine live
here; the VM holds none of it) and NSE-crawling, which must never run from the
VM's IP:

| When | Job | What |
|---|---|---|
> **⚠️ SUPERSEDED 2026-08-11 — the two Mac rows below are HISTORY.**
> `fetch_sector_bars.py` and `valuation_scorer` now run from
> `scripts/mac_auto_sync.sh` under the `com.aditrader.sync` LaunchAgent
> (at login + hourly while awake), because macOS cron does not fire while
> the machine is asleep and never catches up — audited 08-04, the Mac
> missed 4 of 11 weekdays with no log line at all. The PRICE half of the
> 19:15 chain (`dynamic_pricer` → `darling_tiers`) moved to VM cron at
> 19:18 / 19:22. `patience_basket --eod` still works if run by hand, and
> its ship leg is harmless; nothing schedules it any more.

| 19:10 Mon–Fri | `scripts/fetch_sector_bars.py` | **NEW 2026-08-05:** THE producer for `data/sector_index_bars.json` — the artifact that had none, and that feeds the live sector veto. Runs BEFORE the 19:15 chain so that chain ships a same-day file. Mac-only (yfinance is a Mac-lane dep; Yahoo blocks datacentre IPs). Log: `logs/sector_bars.log` |
| 19:15 Mon–Fri | `src.analysis.patience_basket --eod` | THE DAILY CLOCK: today's bhavcopy → F&O bundle → pricer → valuation → 7-tier grading → darling shadow leg (Buy-tier entries, Strong-Sell forced exits). Log: `logs/patience_eod.log` |
| 10:00 Saturday | `src.analysis.weekly_recalibration` | THE WEEKLY CLOCK: refresh quarterly filings → re-screen fundamentals → No-Orphan pins → rebuild pricer/valuation/tiers → one summary card. Log: `logs/weekly_recalibration.log` |
| 09:30 Saturday | `src.ingestion.scrip_master` | SCRIP RECONCILIATION: diffs every `SECURITY_ID_MAP` id against Dhan's public scrip master; de-duped review card on any mismatch. Log: `logs/scrip_master.log` |

Installed by the owner from their own Terminal (Mac cron install is blocked for
Claude by TCC — the edge-miner precedent). The crontab carries `SHELL=/bin/bash`
so cron inherits the Full Disk Access granted to bash during the edge-miner fix,
and both lines invoke python by ABSOLUTE path
(`/Library/Frameworks/Python.framework/Versions/3.14/bin/python3`). Re-install
safely (replaces rather than duplicates):

```bash
( crontab -l 2>/dev/null | grep -v -e 'src.analysis.patience_basket' -e 'src.analysis.weekly_recalibration' -e 'src.ingestion.scrip_master' -e 'fetch_sector_bars' -e '^SHELL='; echo 'SHELL=/bin/bash'; echo '10 19 * * 1-5 /Library/Frameworks/Python.framework/Versions/3.14/bin/python3 scripts/fetch_sector_bars.py >> logs/sector_bars.log 2>&1'; echo '15 19 * * 1-5 cd /Users/adityagupta/Documents/Claude/alpha_trading && /Library/Frameworks/Python.framework/Versions/3.14/bin/python3 -m src.analysis.patience_basket --eod >> logs/patience_eod.log 2>&1'; echo '30 9 * * 6 cd /Users/adityagupta/Documents/Claude/alpha_trading && /Library/Frameworks/Python.framework/Versions/3.14/bin/python3 -m src.ingestion.scrip_master >> logs/scrip_master.log 2>&1'; echo '0 10 * * 6 cd /Users/adityagupta/Documents/Claude/alpha_trading && /Library/Frameworks/Python.framework/Versions/3.14/bin/python3 -m src.analysis.weekly_recalibration >> logs/weekly_recalibration.log 2>&1' ) | crontab -
```

**2026-08-05 — why every Mac job must invoke python by ABSOLUTE path, and why
that was still not enough.** The crontab already pinned the interpreter for
its own python. It did NOT pin the interpreter `gcloud` picks: `gcloud` is a
`/bin/sh` wrapper that searches PATH, and under cron's minimal PATH it finds
macOS's `/usr/bin/python3` (**3.9.6**), which gcloud refuses to load. That
silently killed the Mac→VM artifact ship from 2026-07-21 to 2026-08-05.
`src/config.gcloud_env()` now pins `CLOUDSDK_PYTHON` for every gcloud
subprocess `src/` starts. **Any NEW code that shells out to gcloud must use
it** — a bare `subprocess.run([GCLOUD_PATH, ...])` from cron is broken and
will not say so.

**NEVER schedule on the Mac:** token renewal or push. The Mac used to run its own
07:00 renewal + 07:10 push as "redundancy" — removed 2026-07-09 after discovering
DhanHQ allows only one active token per account, so the Mac's unattended renewal
could invalidate and overwrite the VM's currently-valid token (decision #48). The
VM's Secret-Manager renewal needs no backup. `scripts/push_token_to_vm.sh` still
exists for manual troubleshooting — just never schedule it again.

## Watching it work

```bash
# VM session log (live), from the Mac:
gcloud compute ssh adigupta1998@alpha-trading-vm --project=project-37632031-10d0-47dd-b6f \
  --zone=us-central1-a --command='tail -20 ~/alpha_trading/logs/master_scheduler.log'

# Mac miner log:
tail -20 logs/edge_miner.log
```

A healthy day: 🟢 session-open card at 09:15 and 🔴 close card at 15:30 (both from
the VM), the 20:30 ops health card, and — whenever the Mac was on that day — an
edge-miner line in its log around login/21:00.


## Job 33 — Showcase mirror publish (added 2026-09-24, decision #112)

`*/15 9-16 * * 1-5` and `5 21 * * *` → `bash scripts/publish_dashboard_mirror.sh`
(log `logs/dashboard_mirror.log`). **Since 2026-10-09 it first records each paper account's true net equity** (`python -m src.equity_history --record` → table `net_equity_history` in `brain_map.db`; the dashboard's multi-portfolio graph reads it; fail-open, nothing on a non-trading day). Rsync-pushes the five ledger files the
always-on dashboard reads (`brain_map.db`, `journal.jsonl`,
`equity_shadow_journal.jsonl`, `market_snapshot.json`, `recon.jsonl`, plus
`dashboard_benchmarks.json`, which the script rebuilds from the lakes first — #119) to the
Oracle free VM (`~/.dashboard_target`, key `~/.ssh/dashboard_push`). Read-only
on the engine; a missing target is a named no-op; a failed push is one log
line, never an alert. The dashboard box itself runs the `alpha-dashboard`
systemd service (Streamlit on :8501) and a 03:05 `git pull` of code only.


## Job 35 — Log rotation (added 2026-10-09, audit Chunk 5 F6)

`30 3 * * *` → `bash scripts/rotate_logs.sh`. Any `logs/*.log` over 20 MB keeps its last 5 MB; `*.drained` digest archives older than 90 days are removed. Nothing had ever bounded the logs on the e2-micro. Install by re-running `scripts/setup_cron.sh` on the VM (the owner pastes it).


## Job 36 — Weekly recalibration on the VM (added 2026-10-09, Architect ruling E3)

`0 22 * * 5` → `src.analysis.weekly_recalibration`. Moved from the Mac's Saturday 10:00 crontab: the No-Orphan pins are now built against the VM's live `logs/equity_shadow_journal.jsonl`. **On the Mac:** `( crontab -l | grep -v src.analysis.weekly_recalibration ) | crontab -`. Install on the VM by re-running `scripts/setup_cron.sh`.


## Job 41 — #tip-desk manager (added 2026-11-23, decision #189)

`14 9 * * 1-5` → `src.tip_desk.manager` (log `logs/tip_desk_manager.log`). One process from 09:14 to 15:30 that
marks every open `PAPER_TIP_SANDBOX` position every 30 s (`tip_desk.poll_seconds`) and applies its stop loss,
T1/T2/T3 booking and trail, and the 15:15 expiry-day square-off. It exits at once on an NSE holiday, while
`tip_desk.enabled` is false, or on the analytics node (`node_role.EXECUTION_JOBS`). Cards and confirms do not
need it: they run in the API gateway (`alpha-trading`) when the owner taps a button. Install on the VM by
re-running `scripts/setup_cron.sh`.


## Job 42 — Tipster direction calls graded (added 2026-11-23, decision #190)

`40 20 * * 1-5` → `src.tip_desk.calls --grade --notify` (log `logs/tip_calls.log`). Grades every logged tipster
call whose 1- or 5-session window has closed on the 19:15 bhavcopy close, and posts one report card when new
grades land. Read-only on every book; a `BOOK_JOBS` entry, so the node never runs it. By hand:
`venv/bin/python -m src.tip_desk.calls --report`.


## Job 37 — Event engine 1.1, VM half (added 2026-10-21, decision #156)

`35 9 * * 1-5` → `src.event_engine.executor` (log `logs/event_executor.log`) and `5 11,13,15 * * 1-5` →
`src.event_engine.settler` (log `logs/event_settler.log`). The executor turns the event cards the Mini PC
ships (`data/event_card__<id>.json`) into long OTM options on the isolated `PAPER_EVENTS` book — both A/B
strike paths, ₹5,000 max loss a trade — and exits quietly while `event_engine.execute_enabled` is false
(the shipped default). The settler marks at the bid and closes on the pre-expiry rule, 5× take profit,
the card's horizon, or expiry. Both are `node_role.EXECUTION_JOBS`: the node never runs them.
**Node side:** `src.event_engine.emit` runs on the Mini PC at 08:40 Mon–Fri and 21:40 daily (node-only lines
in `scripts/setup_node_replica_cron.sh`). Install both by re-running the installers on each machine.
**Since 2026-10-23 (#158):** `execute_enabled` is **true** (the executor trades PAPER_EVENTS at 09:35), and every emit
run ends with a no-LLM re-assessment of the last 5 days' zero-suggestion cards — the 21:40 run is the one that sees
the announcement day's close (bhavcopy 19:15). By hand: `venv/bin/python -m src.event_engine.emit --reassess-only`.
**Since 2026-10-28 (#162, Phase 1 GraphRAG) — code default OFF; ON from 2026-10-29 via `config.json`
`event_engine.graphrag_enabled: true` (#169, owner, after five Mini PC dry-runs). Only the analytics node runs it
(`node_role.llm_jobs_refusal()`); out-of-vocabulary predicates are appended to `logs/rejected_predicates.log`.** When on, on the Mini PC (`node_role.llm_jobs_refusal()`), `src.event_engine.emit`
also runs `src.knowledge_graph.graphrag_extract` (daily cap `event_engine.graphrag_daily_cap` = 100) and 3-hop
`spreading_activation` after `detect.in_universe` + `classify`, stamping a read-only `second_order_read` /
`second_order_nodes` block onto emitted event cards (context only, zero execution authority). Manual 7-day dry-run on
the Mini PC: `venv/bin/python -m src.knowledge_graph.graphrag_extract --days 7 --rss > /tmp/graphrag_dryrun.json` (`--apply` to persist; stdout is JSON only, logs on stderr).

## Mini PC: GraphRAG news shadow (added 2026-10-31, decision #174)

`15 7-23/2 * * *` (node replica block, node-only line) → `python -m src.knowledge_graph.graphrag_news_shadow`, log
`logs/graphrag_shadow.log` (one JSON line a run). Sends every NEW RSS headline (no policy-event gate) through the GraphRAG
extractor into a SEPARATE graph, `data/graphrag_shadow.db`; no card, no spreading activation and no Discord read it.
Code default OFF: it runs only with `config.json` `event_engine.graphrag_shadow_enabled: true` on the Mini PC; daily cap
`graphrag_shadow_daily_cap` = 300, its own call ledger `logs/graphrag_shadow_calls.jsonl` (the live 100/day cap is
untouched). Since 2026-11-01 (#175) every run first seeds `config/nse_companies.json` (2,590 NSE companies, in_universe=0)
into the shadow graph only. Since 2026-11-06 (#184) it also reads the 15 `shadow_feeds` in `config/rss_feeds.json`
(the event engine does not) and `config.json` sets its cap to 600/day. What it holds: `venv/bin/python -m src.knowledge_graph.graphrag_news_shadow --report`.

## Mini PC: GraphRAG shadow forward test (added 2026-11-06, decision #185)

`10 22 * * 1-5` (node replica block, node-only line) → `python -m src.knowledge_graph.graphrag_shadow_forward`, log
`logs/graphrag_shadow_forward.log` + one JSON line per horizon in `logs/graphrag_shadow_forward.jsonl`. No LLM, no network:
reads the shadow graph read-only and the bhavcopy lake (19:15). Verdicts only; nothing reads them.

## Mini PC: sector bars (added 2026-10-28, decision #160)

`10 16 * * 1-5` and `30 8 * * 1-5` (node replica block, node-only lines) → `scripts/node_sector_bars.sh`:
`fetch_sector_bars.py` (yfinance, home IP) then `firm_treasury.vm_push_file` to the VM's `data/`. Log
`logs/sector_bars.log`. The Mac's auto-sync no longer fetches or ships `sector_index_bars.json` — that takes
effect on the Mac only once its checkout runs this `scripts/mac_auto_sync.sh` (it is on an older branch).

## Mini PC: F&O liquidity file (added 2026-12-04, decision #192)

`30 19-23 * * 1-5`, `0 7,8 * * *` and `@reboot sleep 300` (node replica block, node-only lines) →
`scripts/node_fo_liquidity.sh` → `python -m src.ingestion.fo_bhavcopy --node-refresh`: fetch the last 5 weekdays of
NSE's F&O bhavcopy (home IP), rebuild `data/fo_liquidity.json`, ship it to the VM's `data/`. A lake day already
shipped is skipped, so the retries and the boot line cost one small check. It never ships an older day than the last
one, or one more than 5 days old. Log `logs/fo_liquidity.log`. The Mac's 19:15 chain no longer fetches or ships this
file. The VM reads it at 09:10 (main books) and 09:35 (event book).

## Job 38 — Daily participant OI + GEX profiles (added 2026-10-23, decision #157)

`45 18 * * 1-5` → `src.ingestion.participant_oi --today` (NSE's participant-wise OI file for today plus any
of the last 5 sessions still missing — a late file is picked up the next evening), then
`scripts/backfill_gex_profiles.py --today` (the last 7 days' GEX profiles from the 15:40 chain archive into
`data/lake/gex/<slug>/`). Both write to `logs/gex_daily.log` (heartbeat, weekdays). Advisory only: nothing on
the trade path reads either. 18:45 holds no other NSE job and lands before the 20:30 sweep. The node replica
renders it too; there it fills the node's own participant-OI lake (the node has no fresh chains).
**08:50 re-run (2026-10-28, #159):** `50 8 * * 1-5`, the same two commands. NSE posts the day's participant
file after 18:45, so the morning run folds it into yesterday's profile before the 09:15 session playbook
reads it (`master_scheduler.latest_gex`).

