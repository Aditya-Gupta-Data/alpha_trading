# Observation Week Ledger (2026-07-09 → triage)

Running log of every operational anomaly, error, and hotfix during the
observation week. One entry per issue, **verified against logs/DBs before
being written** — this file feeds next week's triage review, so no
unconfirmed claims. Newest issues appended under their date.

Conventions: `Symptom` = what was observed (Discord/logs), `Root cause` =
confirmed mechanism, `Resolution` = what was actually done + commit ids,
`Follow-up` = anything the triage should still decide.

**What code was live at the time:** since 2026-07-13 every service
startup on the VM appends its running commit to `logs/deploy_log.jsonl`
(VM-local, git-ignored) — view with `python3 -m src.deploy_log` on the
VM. New issue entries should cite the sha that was live when the
symptom appeared, so triage can tell "broke after deploy X" apart from
"was always broken". Deploys before 07-13 predate the log; the only
verified deploy timestamp is the full scratchpad-phases deploy Fri
2026-07-10 ~21:45 IST (per HANDOVER) — the 07-12 ops fixes' exact
deploy time went unrecorded, which is precisely the gap this log closes.

---

## Date: 2026-07-09

### Issue 5 — Mid-session token death (DH-906 again) after the timezone fix
- **Symptom:** ~1h after the manually-launched 11:00 IST session started
  successfully, `master_scheduler.log` began repeating "no market state
  this cycle" with `DH-906 Invalid Token` underneath, at ~12:08 IST.
- **Root cause:** confirmed the token ON DISK was actually valid the
  whole time (a fresh process using it worked immediately) — the
  RUNNING session process had simply loaded an older, since-superseded
  token into memory at its 11:00 IST startup and never re-reads `.env`.
  **What superseded it remains unidentified**: `renew_token.log` was
  empty (cron never fired), no code path in this repo auto-calls
  `renew_token`, and the Mac's own token was untouched — so some
  renewal outside our tracked automation happened around 12:00 IST.
  Given decision #48 (Dhan allows one active token per account), any
  external renewal — a Dhan mobile/web app login, for instance — would
  produce exactly this symptom.
- **Resolution:** killed and relaunched `master_scheduler` so it picked
  up the current valid token. (Process-management note: `pkill -f
  master_scheduler` / `kill $(pgrep -f master_scheduler)` twice killed
  the SSH shell itself, since the remote command's own text contains
  that string and `-f` matches full command lines — use `ps -eo
  pid,comm,args | awk '$2=="python3"'` to target only the real process
  next time.) One genuine bright spot: the scheduler's SIGTERM handler
  fired exactly as designed both times — clean "session stopped" log
  line, no corrupted state.
- **Follow-up:** if this recurs, it's worth adding a periodic re-read of
  `DHAN_ACCESS_TOKEN` from `.env` inside the long-running session
  instead of loading it once at startup — would make the process
  self-healing against any future external-renewal race.

### Issue 6 — `get_expiry_list` double-nesting silently blocked EVERY proposal
- **Symptom:** even once Issue 5's fresh token was flowing, the loop
  logged "no proposal (no usable expiry (need >= 7 days out))" every
  cycle, for both underlyings, despite NIFTY 50 having 18 listed
  expiries and the nearest qualifying one (`2026-07-21`) being 12 days
  out — well past the 7-day minimum.
- **Root cause:** Dhan's actual SDK response for `expiry_list` is
  doubly nested — `{"data": {"data": [...dates...], "status": ...}}` —
  but `dhan_client.get_expiry_list` only unwrapped one layer, handing
  `pick_expiry` a dict instead of a list. Iterating a dict yields its
  KEYS ("data", "status"), neither of which parses as a date, so
  `pick_expiry` silently matched nothing and returned `None` on every
  call. This looked exactly like "the market's just quiet" but was
  actually blocking every proposal outright, all day, regardless of
  setup quality — likely broken since whenever Dhan's API took on this
  shape, not just today.
- **Resolution:** commit `5fe5647` — unwrap defensively (handles the
  current double-nested shape, a plain single-nested shape in case Dhan
  reverts, and degrades to `[]` on anything else). New test file
  `tests/test_dhan_client.py` (6 tests; no dhan_client tests existed
  before this). Deployed to the VM mid-session; verified live —
  `get_expiry_list("NIFTY 50")` now returns 18 real dates and
  `pick_expiry` correctly selects `2026-07-21`.
- **Follow-up:** watch today's remaining cycles for a real proposal
  firing now that both blockers (token + expiry parsing) are cleared —
  a quiet rest-of-day is now genuinely "no qualifying setup," not a bug.

### Issue 1 — No trading session / no Approve-Reject cards this morning
- **Symptom:** No 🟢 session-open card at 09:15 IST and no proposal cards.
  The overnight ops card arrived at 02:00 IST labeled "20:30". The 07:00
  token renewal and 08:00 suggestions also hadn't run by mid-morning.
- **Root cause:** The VM's system clock is (was) UTC, and **Debian's stock
  `cron` does not support the `CRON_TZ=Asia/Kolkata` line** that
  `scripts/setup_cron.sh` relies on (that works on cronie/RHEL-family
  only — the script's own comment claiming "any VM" was wrong). Every
  "IST" schedule silently fired 5h30m late: the "09:10 session" was
  actually scheduled for 14:40 IST, the "20:30 ops sweep" ran at 02:00
  IST, etc.
- **Resolution:** `sudo timedatectl set-timezone Asia/Kolkata` on the VM +
  `systemctl restart cron` (11:00 IST) — cron's clock now IS IST, making
  the CRON_TZ line harmless. Today's already-missed session was launched
  manually at 11:00 IST (`nohup venv/bin/python3 -m src.master_scheduler`)
  and confirmed running (entry + exit loops armed). ~1h45m of today's
  market window was lost (09:15–11:00).
- **Follow-up:** none needed if tomorrow's cards appear on schedule;
  optionally the setup script could assert the host timezone at install.

### Issue 2 — The same trade-closed cards repeating every hour
- **Symptom:** Identical "Stop-Loss Hit — TCS (Rs.-775)" and "Trade
  Closed — MARUTI (Rs.+32,098, MISSED GAIN)" embeds posted at 08:30,
  09:30, 10:30 IST (and hourly before that).
- **Root cause (two bugs interlocking):** (a) the tracker's digest
  formatter crashed on a legitimate `r_multiple=None` (hypothetical
  resolution of the rejected MARUTI entry) — `NoneType.__format__`;
  (b) the journal rewrite lived at the very END of the sweep, so the
  crash meant outcomes were computed and broadcast but never SAVED. The
  api's hourly auto-sync loop then re-resolved and re-announced the same
  trades every hour (`[Auto-Sync] refresh failed … NoneType.__format__`
  in journalctl). A stale code comment even claimed the outcome "is
  already written above" — it wasn't.
- **Resolution:** hotfix commit `f8245f3` — None-safe digest formatting
  (`_fmt_signed`, renders "n/a") and `journal.rewrite_all` immediately
  after EACH resolution in both sweeps (a broadcast resolution can never
  be un-resolved by a later crash). Deployed to the VM, service
  restarted, and one muzzled tracker pass persisted the stuck outcomes
  (TCS loss, MARUTI missed-gain, plus an ONGC "GOOD SKIP" that had been
  invisibly wedged behind the same crash). Regression test added.
- **Follow-up:** none — verified: all journal outcomes persisted, only
  the live ONGC.NS position remains open.

### Issue 3 — Yesterday's DH-906 "Invalid Token" flood in suggest.log
- **Symptom:** The 21:40 IST (2026-07-08) ops card quoted dozens of
  DH-906 / connection-reset errors from `suggest.log` (Mac).
- **Root cause:** Two FORGOTTEN Phase-1/2-era macOS LaunchAgents
  (`com.alphatrading.dailyalert`, `com.alphatrading.dailysuggestions`)
  were still running `src.main`/`src.suggest` on the Mac daily with the
  Mac's dead token — the Mac token had been invalidated by the VM's
  renewal, because **DhanHQ allows only ONE active token per client id**
  (decision #48; the same fact that forced removing the Mac's renew/push
  crons at ~00:30 IST today).
- **Resolution:** both LaunchAgents unloaded and archived
  (`~/Library/LaunchAgents/retired-alphatrading/`), Mac crontab emptied.
  The Mac now runs NOTHING scheduled except the edge-miner agent.
- **Follow-up:** lesson recorded — a Mac task audit must include
  `launchctl list`, not just `crontab -l`.

### Issue 4 — Sleep phase "Ollama call failed: Connection refused" (VM)
- **Symptom:** the 02:00 IST ops card flagged
  `sleep_phase.log: (local parser: Ollama call failed: [Errno 111])`.
- **Root cause:** **expected behavior, not a bug** — the VM has no Ollama
  (1GB RAM) by design (decision #47); the sleep phase there degrades to
  the decay-only pass, and ingestion correctly skipped 5 duplicates.
  Causal mining runs from the Mac opportunistically instead.
- **Resolution:** none needed. Noted so nightly cards quoting this line
  aren't re-triaged. (A quieter log message on the VM is a triage-week
  candidate if the noise annoys.)

### Issue 7 — Analyst "/analyze" reports missing history for TCS.NS (message blames Yahoo; it's actually Dhan)
- **Symptom (user-reported):** Discord `/analyze` returned "TCS.NS: not
  enough price history to forecast (needs 200+ trading days on Yahoo
  Finance)" for a mega-cap with decades of history.
- **User's proposed root cause:** Yahoo Finance rate-limiting/blocking the
  GCP VM IP, returning empty dataframes (cf. the earlier TATAMOTORS
  "possibly delisted" Yahoo error in run.log).
- **VERIFIED root cause — DIFFERENT from the proposal (flagged to user
  2026-07-09):** the "on Yahoo Finance" text is a STALE HARDCODED STRING
  in `src/discord_bot.py:111`, never updated during the 2026-07-06
  yfinance→DhanHQ migration. The real data path for `/analyze` is
  `forecast() → suggestions.analyze() → dhan_client.get_daily_closes()`
  — pure DhanHQ (confirmed by reading the source; `suggestions.py:13`
  imports `get_daily_closes`, no yfinance). So this failure is a **DhanHQ
  fetch returning <200 closes for TCS.NS**, NOT Yahoo blocking. Consistent
  with today's confirmed Dhan trouble (the DH-906 token deaths, Issues 5
  & the suggest.log connection-reset flood) rather than a Yahoo issue.
  The precise reason Dhan returned short history for TCS.NS specifically
  (rate-limit vs. a SECURITY_ID_MAP gap for `TCS.NS` vs. a token blip at
  that moment) was NOT chased — requires a VM log check, deferred to
  triage to honor the standby directive.
- **NOTE on the TATAMOTORS "delisted" error:** that one came from a
  DIFFERENT, still-yfinance code path (real Yahoo error text in run.log),
  so a residual yfinance dependency DOES appear to exist somewhere — but
  it is NOT the source of this TCS.NS `/analyze` error. Don't conflate
  them at triage.
- **Proposed triage fix (revised):** (a) fix the lying error string in
  `discord_bot.py` first — it actively misdirected diagnosis; (b) then
  investigate why Dhan returned short history for TCS.NS (check
  SECURITY_ID_MAP coverage + the rate-limit retry in `get_daily_closes`);
  (c) SEPARATELY, hunt down and migrate the residual yfinance path that
  produced the genuine TATAMOTORS Yahoo error. The user's "migrate off
  Yahoo" instinct is right for (c) but moot for this specific issue,
  which is already on Dhan.
- **DO NOT FIX THIS WEEK** — logged for triage only (user directive).

### Issue 8 — Session restart resets the in-memory cool-down → duplicate proposals (positions doubled)
- **Symptom:** four approved positions at day's end instead of two — the
  12:16 IST session proposed NIFTY 50 + NIFTY BANK spreads (`25da25ec`,
  `7b84bd44`, user approved), then after the 12:34 restart (deployed the
  expiry-parser hotfix) the NEW session immediately re-proposed both
  indices (`1d796dd6`, `af18c8cf`, also approved).
- **Root cause:** `market_loop.CooldownRegistry` is **in-memory only** —
  a restarted session has no memory of proposals the previous process
  made minutes earlier, so the 2h-per-index cool-down silently resets.
  Any mid-session restart (crash, deploy, token refresh) can double
  positions.
- **Impact:** contained by design — the 6G margin gate priced and locked
  all four honestly (₹79,942.75 total, ~8% of pool), and the user did
  explicitly approve all four cards. But the doubling was unintended
  and would scale badly with more restarts.
- **Resolution:** none this week (no-build boundary). **Triage fix
  candidate:** persist the cool-down (e.g. derive it from the journal —
  "was a proposal for this underlying journaled in the last 2h?" — which
  survives restarts with no new state file).
- **Follow-up:** queued for triage; positions themselves are fine.

### Day-1 wrap — 20:30 IST ops sweep triage (all 10 lines accounted for)
- ⏰ renew_token / suggest "did not run today" → **Issue 1** (the
  timezone fix landed at 11:00 IST, after both jobs' 07:00/08:00 IST
  slots had already passed). One-time; both fire correctly tomorrow.
- `master_scheduler.log` DH-906 ×2 → **Issue 5** (the morning token
  death, pre-fix lines; first VM sweep since 02:00 IST reports the whole
  day). No DH-906 after the 12:34 restart.
- "option chain unavailable" ×2 → **Issue 6** (pre-hotfix lines, same
  recap effect).
- `sleep_phase.log` Ollama refused ×5 + `failed: 4` → **Issue 4**
  (expected VM degradation, no Ollama there). The 4 "failed" ingestions
  are today's new journal entries awaiting LLM ingestion — which
  currently happens NOWHERE, because the Mac-side edge miner is still
  blocked on the Full Disk Access grant (see 2026-07-08 note). The
  system trades fine; it just isn't learning until that one-click grant
  happens.
- **Afternoon health confirmed independently:** session self-completed
  cleanly at 15:30 IST (first full graceful close on the VM), proposals
  fired normally post-fix, and the live bridge fired its **first-ever
  real-time exit advisory** — NIFTY 50 spread at 93% of max profit
  intraday. Positions stay open per design (spreads resolve on daily
  bars, never same-day); the tracker acts on tomorrow's data.
- **Token runway verified for tomorrow:** on-disk token expires 12:00
  IST 2026-07-10; the (now correctly-timed) 07:00 IST renewal precedes
  both the expiry and the 09:15 open. (That expiry timestamp also dates
  the Issue-5 mystery renewal to ~12:00 IST today — consistent with the
  12:35 IST residential-IP SSH login; still unattributed, still open.)

### Issue 9 — Edge miner's first "successful" run was a silent no-op (third unpinned-interpreter incident this week)
- **Symptom:** after the user granted `/bin/bash` Full Disk Access (fixing
  Issue "edge miner TCC block" from 2026-07-08), the LaunchAgent run
  completed with `status: ok` — but line 1 of its output was
  `(local parser skipped: httpx not installed)` and it extracted
  **0 patterns from 10 outcomes**.
- **Root cause:** `scripts/mine_edges.sh` resolved `python3` from PATH,
  and its own PATH export puts `/opt/homebrew/bin` (which contains a
  bare, package-less Homebrew python3) ahead of the Framework python.
  **Third variant of the same disease in 48 hours:** Mac cron resolved
  CommandLineTools python (2026-07-08), VM cron needed the venv path,
  now the LaunchAgent resolved Homebrew python. Manual terminal runs
  always worked because interactive shells order PATH differently —
  which is exactly why this class of bug survives testing.
- **Secondary finding (honesty gap, triage item):** the miner reported
  `"status": "ok"` while its LLM extractor was completely
  non-functional. Its guard checks the Ollama *server* (stdlib urllib —
  passed) but not whether the extractor itself can make calls (httpx —
  absent). An "ok" that silently did nothing defeats the ops-monitor
  heartbeat model. Triage fix: the miner should verify the extractor
  end-to-end in its guard and report `skipped: extractor unavailable`.
- **Resolution:** interpreter PINNED in `mine_edges.sh` (absolute
  Framework-python path, never `python3`-from-PATH) with an in-file
  comment naming all three incidents. Verified with a forced full run:
  **10 outcomes considered → 12 triples mined → 5 new edges applied to
  the VM's live graph (3 → 8)** — the first genuinely end-to-end
  learning cycle in the system's history, and also the first live
  exercise of the ship-as-file remote-apply path (fixed 2026-07-09
  early hours) with a non-zero payload. Cross-checked on the VM: all 8
  edges present, including newly mined semantic links
  (`fresh_cross CONTRADICTS bullish_thesis` from the TCS stop-loss
  post-mortem).
- **Standing lesson for triage:** every scheduled/agent-launched entry
  point in this system must invoke its interpreter by ABSOLUTE PATH.
  A sweep of all remaining launchers for bare `python3` is a cheap,
  high-value triage-week item.

### Context for triage (not an issue)
- The ops sweep's "silent job" heartbeats from the 02:00 IST card
  (renew/suggest/main/master_scheduler "did not run today") were all
  downstream of Issue 1's timezone shift, not independent failures.
- Issue numbering here is chronological-append, not the sequence the
  user quotes in chat — this "Issue 7" is what the user called the
  forecast/"Issue #3" report on 2026-07-09.

---

## Date: 2026-07-10

### Context for triage (not an issue)
- Today's two approved journal entries (`f0ae401e` NIFTY 50,
  `2df15c4d` NIFTY BANK) carry `"why": "Test"` — confirmed with the
  user this is an intentional label they're entering by hand during
  the observation week, not a pipeline bug or default string. Noting
  it here so a future triage pass doesn't misread it as a defect.

### Issue 10 — 07:00 IST token renewal failed ("Invalid TOTP"); real cause is a second, undocumented renewal cron racing the documented one
- **Symptom:** `logs/renew_token.log` (the officially documented
  07:00 IST renewal job, per [[project_gcp_vm_deployment]]) shows a
  failure this morning: `Token renewal failed: no token in Dhan's V2
  reply — .env left untouched`, with Dhan's response `{"message":
  "Invalid TOTP", "status": "error"}`.
- **Root cause — CONFIRMED, two independent renewal crons exist on
  the VM, not one:** (a) the documented user-crontab job, `0 7 * * *`
  → `src.renew_token` → `logs/renew_token.log`; (b) a SEPARATE,
  previously-undocumented **root** crontab entry
  (`/var/spool/cron/crontabs/root`, file dated 2026-07-06 17:16 —
  predates the observation week, evidently a leftover from initial
  Phase 9 deployment that was never recorded in project memory)
  running `src.renew_token.py` every 12h at local 00:00 and 12:00 IST
  (`0 */12 * * *`; root's crontab has no `CRON_TZ` line, but the VM's
  system timezone is now Asia/Kolkata per Issue 1's fix, so the
  schedule resolves to IST wall-clock — confirmed via `timedatectl`
  and a matching `journalctl` cron-fire entry at
  `2026-07-09T18:30:01 UTC` = `00:00 IST`), logging to a separate file
  (`~/renew.log`) and always chaining `systemctl restart alpha-trading`
  after a successful mint. Both crons independently call the same Dhan
  V2 PIN+TOTP mint endpoint against the same account. Confirmed via
  `renew.log`: the root job's 00:00 IST run succeeded ("Token renewed
  successfully. New expiry: 2026-07-10T12:00:02") — hours before the
  documented 07:00 IST job ran and got rejected. The exact rejection
  mechanism (TOTP single-use/replay window vs. Dhan-side lockout from
  two callers sharing one TOTP secret) was NOT chased further —
  deferred to triage.
- **Impact:** none observed — `renew_token.py` fails closed (`.env`
  left untouched on failure), and the token was already fresh from the
  root job's midnight renewal, so the 07:00 failure never left a stale
  token in place. Also confirmed: `systemctl restart alpha-trading`
  only restarts the FastAPI gateway (`uvicorn src.api_server:app`,
  verified via `ps` as a distinct PID from `master_scheduler`) — it
  does NOT touch the trading loop process, so this does not carry
  Issue 8's cooldown-reset risk. It would, however, cause a
  few-second Discord-bridge/API outage if the 12:00 IST firing lands
  mid-market-hours (09:15–15:30 IST) — worth a same-day watch, not
  confirmed either way as of this writing (10:09 IST, before today's
  12:00 firing).
- **Resolution:** none this week (no-build boundary). Logged here for
  triage.
- **Follow-up:** triage should decide whether to (a) remove the
  undocumented root cron now that it's identified, keeping only the
  documented 07:00 IST path, or (b) formally adopt the 12h cadence and
  retire the 07:00 one — but NOT keep both, since decision #48
  established that any redundant renewal against the same Dhan account
  races the other, and this morning's failure is consistent with
  exactly that race.

### Issue 10 — UPDATE 2026-07-10 ~13:35 IST: the 12:00 IST firing DID land mid-session and BLINDED the live trading loop (Issue 5 recurrence). The morning "impact: none observed" assessment was incomplete.
- **Symptom (verified now, read-only):** today's running
  `master_scheduler` session (log line 45 `[Scheduler] session open`,
  started ~09:10 IST) is logging `[Market Loop] NIFTY 50: no market
  state this cycle` / `NIFTY BANK: no market state this cycle`
  continuously on every cycle in `logs/master_scheduler.log`, with a
  `DH-906 Invalid Token` on the Dhan data path. The loop is fetching
  no market data — so no entry proposals and no Live-Bridge advisory
  exit alerts on the 4 open spreads for the rest of today's session.
- **Root cause (mechanism confirmed; onset-minute inferred):** the
  on-disk `.env` token is CURRENTLY VALID (decoded JWT `exp`
  1783751402, in the future) — so this is NOT bad-token-on-disk. It is
  Issue 5's stale-in-memory token: the deployed VM code predates the
  scratchpad's `token_provider` live-`.env`-reread, so the process
  keeps the token it loaded at 09:10 startup and never re-reads. Per
  `renew.log`, renewals landed at expiry `2026-07-11T00:00:02` (minted
  ~12:00 IST today) and `2026-07-11T12:00:02` — i.e. the root cron's
  12:00 IST firing (flagged in the entry above as "worth a same-day
  watch") minted a fresh token, which under decision #48 invalidated
  the one the 09:10 process holds → DH-906 → blind. Exact blind-onset
  minute not pinned (the loop only logs the negative "no market state"
  line, so there is no positive mark to bracket against), but it is
  consistent with the ~12:00 renewal.
- **Correction to the morning Impact note:** that note scoped the
  12:00 firing's risk to "a few-second Discord-bridge/API outage" from
  the chained `systemctl restart alpha-trading`, and "none observed"
  for the trading loop. That under-counted the failure: the renewal
  ALSO mints a new token, and via Issue 5 that silently blinds the
  separately-running `master_scheduler` for the remainder of the
  session. The duplicate-root-cron race therefore has a second, larger
  failure mode than the gateway blip — it takes the live loop offline
  every afternoon the 12:00 renewal fires mid-session.
- **NOT caused by this session's Mac dashboard work:** a Mac-side task
  copied the VM's current (valid) `.env` token to the Mac at ~13:21
  IST for read-only local quotes. That is a READ — it mints nothing
  and cannot invalidate a token; the loop's DH-906 is renewal-driven
  and independent, and the ~12:00 onset predates the copy. Verified
  the copied token still returns live quotes from a fresh process, i.e.
  the token is good — only the long-running VM process cannot see it.
- **Resolution (HOTFIX APPLIED 2026-07-10 ~15:24 IST, on the user's
  explicit "fix this asap" instruction — config-only, no code deployed,
  no service restarted, freeze on code otherwise intact):** stopped the
  recurrence by making sure no token mint can ever land mid-session,
  while keeping the renewal path that is actually proven to work:
    1. root's renewal cron rescheduled `0 */12 * * *` (00:00/12:00 IST;
       the 12:00 firing is the blinder) → `30 6,18 * * *` (06:30/18:30
       IST, both outside 09:15–15:30). Command byte-identical, only the
       schedule field changed; its chained `systemctl restart
       alpha-trading` now also lands off-hours only (kills the Issue-10
       gateway-blip concern too).
    2. the documented 07:00 IST user-cron renewal DISABLED (commented
       in place, not deleted): it failed this morning with `Invalid
       TOTP`, and per decision #48 / docs/token_renewal_cadence.md two
       schedules racing one Dhan account is the underlying disease.
       Single renewal now = root's, at safe hours. This inverts the
       cadence doc's deploy-day plan (which keeps 07:00 and removes
       root) — deliberately, because the retry hardening that makes the
       07:00 job trustworthy is still undeployed; triage flips it back
       when that ships.
  Backups on the VM: `~/root_crontab.bak-20260710-152339`,
  `~/user_crontab.bak-20260710-152339` (restore = `sudo crontab
  <file>` / `crontab <file>`). Today's blinded `master_scheduler` was
  deliberately NOT restarted (~15 min to close, defined-risk spreads);
  it self-terminates at 15:30 by design and tomorrow's 09:10 launch
  reads the valid on-disk token.
- **Follow-up:** (a) ✅ VERIFIED 2026-07-10 ~20:35 IST — the rescheduled
  cron's first firing at 18:30 IST succeeded: `~/renew.log` shows "Token
  renewed successfully. New expiry: 2026-07-11T18:30:02", the `.env`
  token decodes valid (~21h left), and `sudo crontab -l` confirms the
  `30 6,18` schedule. (The Invalid TOTP that surfaced in tonight's 20:30
  ops sweep is the 07:00 USER job from THIS MORNING — `logs/
  renew_token.log` mtime 07:00:13 — now disabled, not a tonight failure;
  the ops sweep scans `logs/*.log`, not root's `~/renew.log`, so it can't
  see the successful 18:30 mint.) Still to watch: a clean full session
  post-deploy with NO "no market state" runs after 12:00; (b) triage still owns the real
  fix — deploy the self-healing token re-read + renewal retry
  (scratchpad Phase 1), then restore the documented single-07:00
  cadence and remove the root cron per docs/token_renewal_cadence.md;
  (c) note the Mac's copied dashboard token gets invalidated by the
  18:30 mint (expected; the phase-8 snapshot sync is the durable
  answer there, not token sharing).

### Issue 10 — RESOLVED 2026-07-10 ~21:45–22:00 IST: weekend deploy executed, single-07:00 cadence restored (all steps verified on the VM)

- **What ran (deploy, markets closed):** the 13 unpushed commits
  (`dfcdf9b` → `bf9dc77`) were pushed and pulled onto the VM
  (`git pull` fast-forward `e0dcfba` → `bf9dc77`), deps installed,
  `PAPER_AUTO_APPROVE=1` set in `.env` (decision from deploy-day
  choices), `scripts/setup_cron.sh` re-ran clean (IST assertion passed;
  7-job block incl. the 07:00 renewal + 2h report card installed),
  root's interim `30 6,18` crontab REMOVED whole (`sudo crontab -l` →
  "no crontab for root"; it held only the renewal entry — verified
  before removal; backups from the hotfix remain in `~`), all 3
  services restarted and active, regime backfill tagged 366/366
  simulated trades (bars cache scp'd from the Mac).
- **Verified working on the new build (not assumed):** manual
  `src.renew_token` run minted a REAL new token through the
  retry-hardened path (exit 0, expiry 2026-07-11T21:47, `.env`
  fingerprint changed, `.env.bak` written); a fresh
  `dhan_client.get_live_price("RELIANCE.NS")` returned 1307.8 on that
  token; the gateway kept answering keyed `/api/health` after the mint
  with NO restart; `view_positions` lists the 7 open paper spreads;
  Discord bot reconnected to the gateway; external checks THROUGH the
  quick tunnel from the Mac: keyed `/api/health` 200-ok,
  `/dashboard?api_key=` 200, unauthenticated `/dashboard` 401. New
  tunnel URL (rotated by the restart, expected):
  `https://generates-edgar-scored-cancel.trycloudflare.com`.
- **Still to watch (the only unproven pieces):** (a) Sat 2026-07-11
  07:00 IST — first CRON-fired renewal on the new code (check
  `logs/renew_token.log`); (b) Mon 2026-07-13 — first live session on
  the new build, especially a clean afternoon past 12:00 (the old
  blinding hour) and the in-session token_provider re-read under a real
  mid-session mint; (c) auto-approve behaviour (`/pending` stays empty
  by design — proposals journal straight to APPROVED).

### Issue 11 — FOUND AND FIXED 2026-07-11 ~11:30 IST: NSE deals fetch was broken three ways (caught on the first real backfill run)

- **What happened:** the first 3-year deals backfill attempt
  (HOLY_GRAIL Phase 1, run from the Mac) failed every window. Root
  causes, each verified by hand against nseindia.com before fixing:
  (1) the module's `/api/historical/{bulk,block}-deals` endpoints are
  RETIRED — they now serve an HTML challenge page / plain 503 even to
  a real browser fingerprint; the live endpoint is
  `/api/historicalOR/bulk-block-short-deals?optionType=...`;
  (2) that JSON API silently TRUNCATES every response to ~70 rows no
  matter how small the from/to window (a 1-day window still capped) —
  only the `&csv=true` download variant returns the complete window
  (763 vs 74 rows over the same test week);
  (3) NSE's homepage now 403s non-browser clients, and the daily
  pull's cookie warm-up ran INSIDE the same try as the API call — the
  403 would have aborted tonight's first VM 19:30 pull into snapshot
  fallback even though the API answers fine without cookies.
- **Fix (commit `4aac239`, deployed to the VM the same hour):**
  historical fetch switched to the csv=true endpoint with era-tolerant
  substring header mapping into the same `normalize_deal`; raw CSV
  windows archived to the lake as `.csv`; homepage warm-up made
  best-effort in the daily path; regression tests for all three.
- **Verified outcome (not assumed):** full 3-year crawl then ran clean
  from the Mac — 75,600 deals / 742 trading days spanning 2023-07-11
  → 2026-07-10, 0 failed windows; JSONL shipped to the VM; VM's
  entity-affinity ingest folded all 75,600 (742 new days) and
  projected 16 `concentrates_in` edges across 6 linked promoter
  groups, each carrying its true historical `valid_from` (as-of
  projection working — no born-today lie on 2023 links).
- **Also verified this morning (watch item (a) of Issue 10):** the Sat
  07:00 IST cron-fired renewal on new code WORKED — first attempt got
  "Invalid TOTP", the retry waited for the next TOTP window and minted
  clean (expiry 2026-07-12T07:00). The retry hardening earned its keep
  on its very first scheduled firing.

## Issue 12 — correlated duplicate-exposure pileup (2026-07-13, first live Monday)

- **Observed (verified against the VM's journal + margin_locks):** the live
  paper book held NINE open bear put spreads accumulated over three sessions
  (Jul 9 ×4 — user's own manual "Test" entries; Jul 10 ×3 and Jul 13 ×2 —
  engine proposals, the Jul-13 pair auto-approved). All nine expressed the
  same bearish index view (4× NIFTY 50, 5× NIFTY BANK), ~Rs.49.4k combined
  max loss, ~Rs.1.79L margin locked. At the 11:02 IST mark, 7 of 9 were
  underwater (combined open P&L ≈ −Rs.11.3k) while spot chopped sideways.
- **Root cause:** nothing between the 2h per-underlying cooldown and the
  margin gate inspects open positions at proposal time. The binary trend
  read (SMA50<SMA200) stays "bearish" across sessions, so each morning
  re-proposes the same trade; with PAPER_AUTO_APPROVE=1 the human judgment
  that used to catch duplicates is out of the loop (exactly the gap the
  deploy-day handover note flagged).
- **Fix (decision #68, built + tested this session, 25 new tests, suite
  949 green; NOT yet deployed to the VM at the time of this entry):**
  `src/exposure_gate.py` — one open spread per underlying+direction,
  enforced in `run_headless` before the margin gate, fail-open,
  sandbox-exempt; blocks ledgered to `logs/exposure_blocks.jsonl` with a
  once-per-day Discord note. Companion trend-flip exit advisory in the
  live loop (advisory only, one de-duped card per flip). Confidence-based
  trade prioritisation deliberately deferred to the Phase-4 harness.
- **Also this session (separate, minor):** the Jul-3 ONGC.NS "testing
  default suggestions" equity entry was removed from the VM journal
  (backup `data/journal.jsonl.bak-20260713-100420`); the Jul-9 "Test"
  spreads were left in place by user decision. A `rejected` spread
  (`f2b9edbd`, Jul 10) was found to have locked margin for ~2 minutes
  before releasing at Rs.0 — self-healed, logged here as a watch item on
  the reject path.

## Issue 13 — stale NSE lot sizes in the live engine (2026-07-15, research-audit catch)

- **Observed (verified 2026-07-15 against NSE lot-size bulletins):** the
  SEBI Jan-2026 index-derivatives revision cut lot sizes — NIFTY 50 from
  75 to **65**, NIFTY BANK from 35 to **30** — live since the Jan-2026
  contract series. `LOT_SIZES` in `src/options_proposer.py` still held the
  pre-revision `{"NIFTY 50": 75, "NIFTY BANK": 35}`, so for ~6 months the
  live proposer priced `max_loss` / `max_profit` / SPAN margin / lot
  sizing on contract sizes ~13–15% too large. Same-expiry defined-risk
  structures only, so no naked exposure resulted; the error was in the
  rupee economics and margin reservation, not in trade safety.
- **Root cause:** lot sizes are a hardcoded contract-spec constant (Dhan's
  option-chain payload carries no lot-size field to read dynamically), and
  the constant was written before the Jan-2026 revision. Surfaced by the
  Gemini deep-research regulatory audit (`docs/gemini_research_gap_analysis.md`
  §3), then confirmed against primary sources before changing code.
- **Fix (decision-free correctness patch, 2026-07-15):** `LOT_SIZES` →
  `{"NIFTY 50": 65, "NIFTY BANK": 30}` with a dated provenance comment;
  two `test_trade_planner.py` assertions updated (75→65, 35→30). Full
  suite 970 green (the one unrelated `test_market_loop` failure predates
  this change — separate task). The simulator uses the same current sizes
  for historical replays; this only scales absolute-rupee P&L, never the
  R-multiples/win-rates the validation harness scores (both lot-size-
  invariant), so the learning corpus is unaffected.
- **Also verified N/A in the same audit:** the 2% expiry-day ELM (we exit
  ≥2 days before expiry, never hold 0-DTE shorts), calendar-spread margin
  removal (we trade no calendar spreads), and BANKNIFTY weekly
  discontinuation (`pick_expiry` adapts to whatever Dhan serves — now
  monthlies for BANKNIFTY).

## Issue 14 — no proactive pacing on Dhan data calls ("DH-905 rate-limit", 2026-07-17, owner-reported)

- **Observed (code-verified 2026-07-17):** every Dhan API call site in
  `src/dhan_client.py` (`_fetch_daily`, `_quote_sec`, `get_expiry_list`,
  `get_option_chain`) fired back-to-back with no spacing between
  consecutive calls — the only defence was a retry-once after a 1.1s
  pause *inside* each call. With the tracked universe now at 18+ cash
  equities, watchlist loops hit Dhan's ~1/sec data-API limit on the
  first attempt of nearly every call, burning a rejection + 1.1s retry
  per instrument. Owner reported this as "DH-905" from a parallel
  session; note the DH-905 code itself is classed as auth/input in
  `src/dhan_guard.py` — the live symptom (blocked fetches during
  session) is what was fixed, the label is unconfirmed.
- **Fix (2026-07-17, pre-deploy):** module-level `_throttle()` in
  `src/dhan_client.py` — enforces a minimum `_RATE_PAUSE` (1.1s) gap
  since the previous Dhan call, process-wide, called in front of all
  four API call sites. Retry-once kept as the recovery layer.

## Issue 15 — stale symbols in the sector-expansion watchlist (2026-07-17, test-suite catch, deploy-blocking)

- **Observed (verified 2026-07-17 against Dhan's live scrip master):** the
  2026-07-16 sector-universe expansion added `LTIM.NS` and
  `TATAMOTORS.NS` to `config/watchlist.yaml` + `config/sector_universe.json`
  without SECURITY_ID_MAP entries. `test_every_watchlist_ticker_resolves...`
  failed (the only red in an otherwise 1087-green suite). Scrip-master
  lookup showed BOTH symbols no longer exist on NSE: Tata Motors demerged
  into TMPV (passenger vehicles, kept old id 3456) + TMCV (commercial
  vehicles, id 759782), and LTIM has no NSE EQ listing at all in the
  current scrip master.
- **Fix (2026-07-17, pre-deploy):** LTIM removed from both configs;
  TATAMOTORS → TMPV in the watchlist (EV-sector thesis), TMPV+TMCV in the
  AUTO sector basket; TMCV.NS added to SECURITY_ID_MAP with the verified
  id. Had this shipped, the live engine would have burned two unresolvable
  fetch slots every loop all session.

## Issue 16 — analysis decision-day derived from host timezone (2026-07-19, review-#2 follow-up, code-verified)

- **Observed (code-verified 2026-07-19):** `src/analysis/regime_filters.py`'s
  `_distribution()` computed its decision day with `datetime.date.today()` —
  the HOST timezone's date. The live engine runs on the GCP VM, which keeps
  UTC: between midnight IST and 05:30 IST, `date.today()` there returns
  *yesterday's* IST date, shifting the smart-money veto's 90-day deals window
  by one day. Materiality is low during market hours (the loop runs
  09:15–15:30 IST, when the two dates agree) — but the repo's own rule is
  that all timing is IST regardless of host (`market_loop`'s design note),
  and the analysis package claims strict point-in-time discipline. Found
  while writing the Department 8 test coverage mandated by review #2 —
  the package had ZERO dedicated tests when this shipped live in `6d89eb4`.
- **Fix (2026-07-19):** `_distribution()` now derives its default decision
  day from the shared IST clock (`market_loop.ist_now`), and `advise()`
  threads its existing `as_of` parameter through to `_distribution` so
  point-in-time callers pin the date explicitly. Pinned by
  `tests/test_analysis_signals.py` (a 01:00-IST clock must see an
  IST-yesterday deal that a UTC clock would miss) alongside the new
  58-test Department 8 coverage (`test_regime_filters.py` +
  `test_analysis_signals.py`).

- **Issue 16 addendum (2026-07-19, same bug class, second module):** the
  merge of the daily circuit breaker exposed that
  `src/portfolio_manager.py`'s `_now_iso()` also stamped host-timezone
  wall-clock (`datetime.now()`) into `margin_locks.locked_at/released_at`
  and `account_events.ts` — and the breaker's "today" boundary reads
  `released_at` back, so on the UTC VM a post-19:30-IST settlement would
  have landed on the wrong day. Fixed with the merge: `_now_iso()` now
  stamps IST wall-clock (naive format unchanged); test-pinned in
  `tests/test_margin_stress.py` (stamp prefix must equal the IST date).

## Issue 17 — needle grading aimed at printed page numbers, not extracted indices (2026-07-19, sniper-recon catch)

- **Observed (verified 2026-07-19):** the model-matchup benchmark graded
  "caught the eMudhra R&D needle" against pages 153-155 because the
  human benchmark JSON cites "page 154" — but that is the report's
  PRINTED page number. The ₹476.38 Mn product-development sentence
  lives on EXTRACTED page 156 (pypdf indexing; offset 2 from cover
  inserts). All three models were graded against a window two pages
  left of the target. Scope: confirmed for EMUDHRA FY26; the other
  benchmark reports' cited pages were content-verified against
  extracted indices during condenser tuning (VEDL 289/291, AZAD 120,
  NALCO 34-71) and matched.
- **Also established by the same sniper test:** the needle is NOT in a
  table — it is clean MD&A cash-flow prose with no "capitalised"
  keyword nearby. Layout-preserving extraction tripled the text and
  blew the 4096-token context; aimed at the single page with a
  targeted forensic-accountant prompt, llama3.2:3b quoted the correct
  sentence region verbatim but chose the headline cash-outflow figure
  — the analyst's finding requires the inference "investing outflow on
  product development = capitalized R&D," which is a synthesis step a
  3B does not make. The "synthesis wall" is real and now precisely
  located; the aim bug was ours.
- **Fix (2026-07-19):** `model_benchmarker.needle_checks` window
  corrected to extracted 154-158; saved bench outputs re-graded
  offline (verdict unchanged — llama3.2:3b's YES strengthens: it had
  validated findings ON extracted p156; phi3/qwen still zero there).

## Issue 18 — Issue 17's root cause also broke the human lake JSON itself, not just the benchmarker's grading window (2026-07-18, Chief Forensic Auditor acid test)

- **Observed (verified 2026-07-18):** Issue 17 fixed `model_benchmarker`'s
  grading window but never touched `data/lake/fundamental_reports/EMUDHRA/FY26.json`
  (analyst `claude-fable-5`) — the file the ledger entry itself was diagnosing.
  Running the mandated acid test (condense the eMudhra FY26 PDF, verify every
  citation's quote against the raw extracted page it names) found the
  contamination was worse than the one known page: of 6 checkable findings,
  only 1 (`Total Borrowings`, p344) had a citation that actually verified.
  The other 5: the capitalized-development flag cites p154 (real page 156 —
  Issue 17's exact bug, still live in the file); the unbilled-revenue flag
  cites p331 with an ellipsis-joined, non-verbatim "quote" (real sentence is
  on p268); the DSO flag cites p101 (real page 154 — ironically the SAME
  page number Issue 17 flagged as wrong for a *different* finding); the
  revenue-growth quote doesn't appear verbatim anywhere in the document at
  all (real page 55, but the JSON's exact text — hyphen instead of em-dash,
  "diversified" instead of the ligature-broken "diversifi ed" — was
  retyped, not copied); the director-resignation flag cites p310 (real page
  124). Method: `extract_pages()` on the source PDF + exact substring
  search against the RAW per-page text (not the condensed corpus) for every
  finding's `quote` field, cross-checked by re-running all 7 corrected
  findings through the pipeline's own `validate_findings()` guard (0 dropped).
- **Root cause:** unconfirmed for certain, but consistent with Issue 17's
  standing hypothesis — a manual read that tracked printed footer numbers
  rather than the extracted-page index pypdf actually assigns (this report's
  offset is not even constant: p154-printed→p156-extracted for one finding,
  p101-printed→p154-extracted for another, suggesting hand-transcription
  error compounded the footer/index mismatch, not a single fixed offset).
- **Impact:** advisory-only research lake data, never touched a live
  decision (Dept 8 iron rule) — no trading impact. But it is exactly the
  failure mode this department's "a finding without a quote does not
  exist" rule exists to prevent, and it was sitting in a file another
  session had already labeled an acid-test reference case.
- **Resolution (2026-07-18):** per the standing hard rule (never overwrite
  another session's lake JSON), wrote
  `data/lake/fundamental_reports/EMUDHRA/FY26.v2.json` — same substantive
  thesis (fast grower, QoE concern from capitalized development + rising
  unbilled revenue) preserved, all citations independently re-verified,
  plus one new finding (management's own "Organic IP Investment" framing
  of the identical ₹601 Mn capitalised spend on the FY26 highlights page,
  p55) that strengthens the existing thesis rather than changing it. Both
  files now coexist; `FY26.v2.json` carries a `conflict_note` field
  documenting the discrepancy for whoever reconciles them.
- **Follow-up:** triage should decide which file is canonical (or merge),
  and whether the SAME citation-integrity check (re-verify every existing
  lake JSON's quotes against `extract_pages()`) is worth running across
  the other three on-disk benchmarks (AZAD, JWL, VEDL FY25) before they're
  trusted as ground truth for future model-benchmarker runs.

## Issue 19 — the citation rot is ALL FOUR manual benchmarks, not just eMudhra (2026-07-18, triage of Issue 18's follow-up)

- **Observed (verified 2026-07-18):** ran Issue 18's citation-integrity
  method (every finding's `quote` substring-checked, whitespace/ligature-
  normalized, against the RAW `extract_pages()` text of the source PDF)
  across every human-authored benchmark lake JSON. Verify rates:
  AZAD/FY25 2/5, JWL/FY25 3/6, VEDL/FY25 2/11, EMUDHRA/FY26 1/6. Only
  `EMUDHRA/FY26.v2.json` — the condenser+`validate_findings`-assisted
  rebuild — passed clean (7/7). The failure modes mix: some cite the
  wrong extracted page (EMUDHRA p154→156, JWL p30→73), most have quotes
  that appear NOWHERE verbatim (VEDL 9/11), i.e. hand-transcribed
  summaries typed as if they were copied quotes.
- **Root pattern:** all four originals were MANUAL reads (a human/chat
  session reading the PDF and typing JSON). The single clean file is the
  one built THROUGH the coded pipeline's quote-validator. This is direct
  evidence for consolidating onto the automated read — hand-transcription
  is the contamination source, and `validate_findings` structurally
  cannot emit an unquotable citation.
- **Impact (bounded):** advisory-only research data — never touched a
  live trade (Dept 8 iron rule). BUT it is trusted as GROUND TRUTH by
  (a) `tests/test_annual_report_analyzer.py`, which reads needle pages
  dynamically from these JSONs to assert condenser recall, and (b) the
  `model_matchup.md` "analyst benchmark" row (built on the contaminated
  EMUDHRA/FY26). Neither is corrected yet — flagged here.
- **Ruling (triage):** (1) `EMUDHRA/FY26.v2.json` is CANONICAL; the
  original `FY26.json` is superseded (retain for provenance, mark
  deprecated). (2) AZAD/JWL/VEDL FY25 are NOT trustworthy as ground
  truth until regenerated the same machine-assisted way v2 was —
  condense → read → every citation `validate_findings`-checked before
  write. Do NOT let the 50-company parallel run anchor on them meanwhile.
- **Resolution:** pending — regeneration folds into the Gemini-synthesis
  pipeline consolidation (the automated read replaces the manual one).

## Issue 20 — RD-404 stale-symbol outages during the owner's small/micro-cap diligence run (2026-07-18)

- **Observed (verified 2026-07-18, `logs/report_downloader.jsonl`):** while
  fetching annual reports for three owner-supplied small/micro-cap ticker
  lists, `report_downloader` returned honest RD-404 ("no usable
  annual-report rows") for 9 symbols across two batches: `PREVEST`,
  `COOLCAPS`, `SIKA`, `CHEMTECH` (batch 2), and `LGBROSLTD`, `NITTAGELA`,
  `SAVAITAOIL`, `RPITECH`, `HAWKINCOOK` (batch 3). Per the LTIM/TATAMOTORS
  lesson (Issue 15), this means NSE's
  annual-reports API has nothing filed under exactly that symbol — not
  necessarily that the company doesn't exist, since small/SME-listed
  names are more prone to symbol drift (BSE-vs-NSE listing, SME-platform
  vs mainboard, a recent rename/relisting) than the large-cap watchlist
  this clerk was originally built against.
- **Not investigated further this session** (out of scope for a Dept 8
  research pass — this is a data-availability gap, not a code bug): each
  symbol was logged and skipped per the downloader's fail-open design;
  the owner was told inline which tickers had no report available rather
  than the loop silently omitting them from the forensic batch.
- **Follow-up (if this recurs on the next batch):** worth a quick manual
  NSE-symbol-search check on 1-2 of these to confirm whether it's a true
  gap or a symbol variant (e.g. `SIKA` vs `SIKAINTER`, `CHEMTECH` vs a
  different exchange code) before assuming the company has no annual
  report filed at all.

## Observation — benchmark PDFs removed from the Mac (2026-07-19 night, data note, not a bug)

- **Verified:** the Desktop "annual reports" folder is empty and none of
  the 16 benchmark PDFs (VEDL/RELIANCE/NALCO/ADANIPORTS/AZAD/JWL/EMUDHRA
  FY24-FY26) exist anywhere on the Mac — removed outside the build
  sessions (Desktop cleanup, presumably). Effect: the 4 benchmark-corpus
  tests in tests/test_annual_report_analyzer.py now SKIP (cleanly, by
  their design — they gate on file presence). The lake deep-reads are
  intact; no pipeline is affected.
- **Restore path (queued for tonight, after the results re-sweep):** the
  originals are all NSE-archive fetches — `report_downloader --tickers
  ... [--fiscal YYYY]` re-fills them into data/fundamental_reports/; the
  corpus tests' glob then needs updating from the Desktop path to the
  dropzone path (they were written against the Desktop location).

## Issue 21 — NSE results-comparision API serves a FROZEN window (ends Q3 FY25) for every symbol (2026-07-19 night, caught by the staleness guard on the valuation engine's FIRST live run)

- **Observed (verified):** every capture in data/lake/financial_results/
  holds exactly 5 filed quarters ending 31-Dec-2024 — TCS, MARUTI,
  KPITTECH, ANANDRATHI, ASHOKLEY, RPPINFRA all identical windows. The
  results-comparision endpoint returns a stale fixed comparison set,
  ~18 months behind, uniformly. Discovery chain: first valuation run
  printed BAJFINANCE P/E 4.05 (fake-cheap: pre-split Dec-2024 EPS vs
  today's post-split price) -> staleness guard added -> guard zeroed
  the ENTIRE universe -> stored windows inspected -> frozen API window
  established as fact.
- **Consequences, owned in full:**
  (a) the 73-darling QUANT screen ran on Dec-2024-vintage growth — it
  is a consistent cross-section (same as-of for everyone, so relative
  filtering retains meaning) but it is NOT "current growth" as
  reported earlier tonight;
  (b) tonight's first valuation scores AND the 8-name RIPE card are
  WITHDRAWN (erratum card fired); the corrected basket now honestly
  shows no_valuation for all until a fresh source lands;
  (c) UNAFFECTED and still current: the forensic deep-reads (FY25/FY26
  documents), the pricer levels (Friday's bhavcopy bars), the zones/
  stops/extension states, the VM deploy.
- **Fix path (next session):** (1) probe the corporates-financial-
  results LISTING sorted by broadcast date for 2026 filings and crack
  the -data detail endpoint params (the site itself uses it — current
  data exists behind it); (2) pragmatic fallback: ANNUAL results
  (FY26 annuals filed ~Apr-May 2026, well inside any staleness bound)
  for TTM valuation inputs; (3) re-label the darlings queue criteria
  with its data vintage either way.
- **The system-design vindication worth recording:** the guard built
  from the FIRST anomaly (one fake-cheap P/E) caught a dataset-wide
  integrity failure on the same night it shipped, and the basket
  self-corrected to zero rather than keep advertising stale ripeness.
  NULL-honesty extended to TIME is now a standing rule: no valuation
  without a freshness check on the inputs.

- **Issue 21 RESOLUTION (2026-07-20 pre-dawn):** the missing river found —
  post-Jan-2025 filings live in SEBI's INTEGRATED-FILING regime
  (`/api/integrated-filing-results` + per-row filed XBRL XML). New clerk
  `integrated_results.py` parses the primary documents directly
  (validated live on TCS: 30-Jun-2026 quarter, broadcast 09-Jul-2026 —
  ten days old — rev/PAT/EPS/share-count all matching reality). Fresh
  sweep of the 91 queued darlings launched; valuation + basket re-run
  on landing. The old results-comparision path stays only as history.

## Issue 22 — news sentiment's `stale` flag never ages: 11 days on a July-5 read at full weight, and the lake archived the duplicates as fresh history (2026-07-20, found while triaging the 07-19 ops-sweep "silent jobs" card)

- **Observed (verified on the VM):**
  (a) `data/lake/news_daily/` holds 9 dated partitions (07-11→07-19)
  but only TWO distinct `generated` stamps inside them:
  2026-07-05T12:02:44Z (five partitions, 07-11→07-15) and
  2026-07-16T10:05:26Z (four partitions, 07-16→07-19). The archiver
  (19:45 IST) faithfully re-copied a file that news_processor was not
  refreshing — news_processor had no cron line until the 07-16 partial
  deploy, and the 07-19 20:36 crontab reinstall explains the sweep's
  "silent jobs" card (lines installed AFTER their daily slots had
  passed; `journalctl -u cron | grep CMD` shows no 18:50/19:10/20:20
  firings that evening — that grep is now the standing one-shot
  diagnostic for this alarm class).
  (b) Every entry in those stale copies carries `"stale": false` —
  because `stale` records "the Gemini call did not fail" at WRITE time
  and never ages. `forecast._news_driver` checked only that flag, so a
  July-5 TCS read (−5, "IT sector slump") scored −2.0 pts — exactly
  the BEARISH_THRESHOLD — in every forecast through 07-16.
  `confluence/evidence.news_evidence` had the identical hole.
- **Fix (committed this session, suite green before push):**
  (1) `news_processor.entry_is_fresh()` — freshness is now a READ-time
  judgment owned by the module that owns the file format
  (NEWS_MAX_AGE_HOURS=48: one missed 19:10 refresh tolerated, no
  more; missing/unparseable timestamp = NOT fresh).
  (2) `forecast._news_driver` and `evidence.news_evidence` both gate
  through it (single source — the two consumers can never disagree).
  (3) `daily_archiver.archive_news` skips a file whose `generated` is
  >24h old: the lake gets an honest HOLE, never a duplicate
  masquerading as a fresh day (no-`generated` legacy payloads still
  archive, fail-open).
- **Not fixed here (owner decisions pending):** the 8 fabricated
  partitions already in the VM's lake (delete vs keep); rss_ingester
  classifies nothing on the VM by design (#75 ollama default) so its
  heartbeat means "ran", not "produced" — unchanged.

- **Issue 22 ADDENDUM (2026-07-20 15:35 IST, caught during the VM deploy smoke-run):** the v3 dual-horizon prompt's FIRST live Gemini call answered with a JSON ARRAY instead of the requested object — `scored.get(ticker)` crashed the whole run ('list' object has no attribute 'get'), leaving the on-disk file stale (which, post-freshness-fix, would blank news for every consumer after 48h). Intermittent: runs 2-3 minutes later returned proper objects. Hardened same hour (`d6015de`-ish, see git): `_as_mapping()` coerces the array shapes back to {ticker: entry} (unrecognizable rows → honest stale-neutral, never a crash) + the prompt now says "single JSON OBJECT (never an array)". Deploy verified after: 84/84 real reads, dual-horizon schema live, prev-linking working (same-day baseline).

- **Thursday Protocol triage (2026-07-22 session, owner returned early, owner's "start building"): the autonomous run's bug report read clean-ish — 55 items, ONE real code bug.**
  Report pulled via `python3 -m src.bug_ledger --report` on the VM (deployed commit `c2132c3` at read time).
  - **Real bug, FIXED this session — intraday_15m failure bursts.** `src/ingestion/intraday_tracker.py` fired 84 sequential quote calls with no retry; failures clustered by SLOT (15-26 big names dead at 11:00, all fine at 11:15) = rate-limit collisions with other Dhan consumers, not dead scrips. Fix: one spaced in-sweep retry pass (RETRY_SLEEP_SECONDS=2, injectable sleep_fn), both-pass failures stay named, summary gains `recovered`. Tests: 3 new + 2 updated in tests/test_intraday_exit.py, file green 18/18.
  - **NOT a bug — MACPOWER.NS "equity budget exhausted" (07-22 09:35).** The ₹10k hard cap caps RISK (stop-distance × qty), not notional (equity_desk.size_entry); a ₹14,599 notional needing more than the desk's remaining ₹3,096.80 of ₹60k was correctly refused. The desk is ~95% deployed — health signal, logged as designed.
  - **NOT a live bug — `corporate_events.py: unrecognized arguments --backfill/--throttle` (07-17).** One-shot wrong manual invocation during the quant-sprint backfill; no cron runs corporate_events (verified `crontab -l`), and the backfill itself completed via the correct args same day (62,725 flagged events, 0 failed). Ledger noise.
  - **Known/resolved eras, no action:** 07-08→07-13 token/TOTP items (fixed by the 07-10 weekend deploy), NSE 403/timeouts falling open to snapshots (designed), VM `skipped_no_llm` ingestion (by design, #75).
  - **Second real bug found by the full-suite run, FIXED same session — data-drift test isolation.** `tests/test_equity_shadow.py::test_market_loop_hook_is_off_by_default_and_fail_open` pinned its clock to 2026-07-17 11:00 IST but let `run_market_loop`'s cooldown seed read the REAL `data/journal.jsonl` (which the edge miner refreshes from the VM) — a live NIFTY 50 entry drifted inside the 2h cooldown window and the loop skipped `fetch_fn`, failing the assertion on data, not code. Fix: monkeypatch `journal.JOURNAL_PATH` to an empty tmp path inside the test. File green 14/14 after.

- **ceo_brief digest-queue sandbox leak — FIXED 2026-07-23 (macro sprint gate).** `build_brief_card` drained the Discord digest queue via `drain_digest_queue()` with NO path argument, so it read the REAL `logs/discord_digest_queue.jsonl` even under an injected `logs_dir` — escaping the sandbox every other collector honors. A live `macro_regime.declare()` transition card spooled into that queue mid-session and surfaced as a phantom 5th field, failing `test_build_brief_card_shape` (this ALSO retro-explains the 07-22 day-one flake of the same test). Root cause is the same class as the 07-22 journal-drift bug: a test reading live production state through an un-injected seam. Fix: derive the queue path from the injected `logs_dir` (`logs_dir / "discord_digest_queue.jsonl"`) — byte-identical in production (LOGS_DIR == ROOT/logs), fully sandboxed in tests. Added `test_digest_drain_is_sandboxed_to_the_injected_logs_dir` regression. Suite 1544 green.

- **DH-905 host-wide throttle fix CHERRY-PICKED to main — 2026-07-25 (Phase-1 hygiene session).** The fix (commit `1867335` on the parked `claude/hello-d9m45n` branch, authored 07-22) replaced `dhan_client._throttle()`'s process-global pacing with a HOST-WIDE flock on `data/.dhan_throttle` — the several market-hours processes sharing one Dhan account (live loop, report/greeks cards, intraday tracker, equity desk) previously couldn't see each other and collectively blew the rate limit (the 07-22 intraday_15m bursts + suggest.log DH-905). Landed on main as `ad9d586` (one CRON_SETUP.md conflict, resolved to the branch's newer 23-job table); its 6 throttle tests green. Also brought `intraday_tracker` into `setup_cron.sh` as job #23 (was VM-only drift).

- **`macro_nightly` cron drift CLOSED — 2026-07-25.** `src.analysis.macro_nightly` (the 19:50 IST Dept-8 macro heartbeat) was live on the VM's crontab but MISSING from `scripts/setup_cron.sh` — the idempotent installer would have silently dropped the macro clock on its next re-run. Added as job #24 (+ CRON_SETUP.md row). NOTE for next VM deploy: after `bash scripts/setup_cron.sh`, remove any manual crontab lines for macro_nightly/intraday_tracker so they aren't double-run.

- **`decay_engine.apply_decay_sweep` is UNWIRED — flagged 2026-07-25, NOT yet fixed (owner decision pending).** Phase-1 AST audit: nothing on any cron/systemd/LaunchAgent path calls it, so knowledge-graph EDGE decay (graph_edges.confidence_score) never actually runs in production — `graph_engine.py` and `entity_affinity.py` docstrings both describe it as live. Distinct from sleep_phase's semantic-NODE decay (initially misread as a duplicate; the archive ruling was reversed on verification). Kept in `src/`, flagged in MODULES.md; candidate wiring: a step in the 20:00 sleep_phase pass.

- **Test suite 14m09s → 1m23s (Phase-3 streamlining, 2026-07-25, `48e15a8`).** Three files were reaching REAL external systems from inside the suite; each was a hermeticity/correctness bug as much as a speed one, because what ran depended on the host. (1) `test_api_auth.py` ~660s → 0.31s: the three tests that pass auth execute the `/api/watchlist` handler, which calls `get_quote()` once per distinct ticker in the REAL production watchlist — 84 live quote requests per test, 11 of the suite's 14 minutes in 3 tests, and a hang on a network-less CI box. Fixed with an autouse `hermetic_quotes` fixture (stubs `watchlist_store.load_items` + `src.api.get_quote`, resets the `_quote_cache`/`_cache_at` globals); the `__main__` block now delegates to `pytest.main` because calling the test fns directly bypassed the fixture. (2) `test_dhan_client.py` 15.4s → 0.03s: the SDK is mocked, so the NEW host-wide `_throttle()` (DH-905, landed same day) was sleeping 1.1s per call to pace calls that never leave the process — stubbed per-file, throttle behaviour still covered by `test_dhan_throttle.py` on a fake clock. (3) `test_daily_context.py` 29s → 1.22s: `test_sleep_phase_runs_task_g` built a real `LocalExtractor`, so on a Mac with Ollama up it ran real LLM inference for sleep-phase A/B/D — a DIFFERENT path than CI/VM take (no Ollama by design); now injects a not-reachable extractor. Knock-on: `test_darling_shadow` 41.79s → <2s untouched (it had been starved behind the auth tests' network calls). 1589 passed both before and after — same tests, same assertions. **pytest-xdist judged unnecessary at 1m23s**; the remaining slowest entries (noise-injection placebo runs 11.4s, strategy_registry DTW 10.2s/8.7s) are genuine computation.

- **14-commit VM deployment gap CLOSED — 2026-07-27.** The 07-27 CEO brief still showed DH-905 lines in `suggest.log`; cross-checking the brief's deployed SHAs against git showed the VM on `bb99555` (24 Jul) while the throttle fix `ad9d586` was NOT an ancestor (`git merge-base --is-ancestor` = no) — the whole 07-25 hygiene session (throttle, Great Purge, macro heartbeat, 10x suite) had never shipped. Owner deployed same day via runbook: VM pulled to `170aa21`, `setup_cron.sh` reinstalled the 24-job block, the manual crontab duplicates for `intraday_tracker`/`macro_nightly` were deleted (verified: 2 non-comment matching lines remain, both installer-owned; backup at `~/crontab.bak-*` on the VM), `alpha-trading` + `alpha-discord-bot` restarted active, `/api/health` returned ok.
- **ops_monitor zero-stat false alarm, THIRD shape — FIXED 2026-07-27 (`170aa21`).** `macro_nightly` writes clean runs as `"failed": []` (empty LIST); the scrubber only knew zero COUNTS (`'failed': 0`, `0 failed`), so two clean macro_nightly runs (07-24, 07-25) reached the CEO brief as problem lines. Empty brackets now scrubbed; `"failed": ["TCS.NS"]` still fires. Regression test added; same false-alarm family as 07-14 and 07-20.
- **firm_mtm "realized" label printed account equity, not profit — FIXED 2026-07-27 (`170aa21`).** The card said `realized Rs.244,215` against a Rs.200,000 base: the value was `account.equity` (base + realized P&L), mislabeled — a 6-day paper run dressed up as +2.4L profit. `compute()` now also returns `realized_pnl` (equity − base) and `render_line` prints that, signed (`realized +44,215`). `equity_realized` kept unchanged for MTM composition. Regression test added; suite 1,591 green.
- **Intraday capture misses (79-80/84: DIVISLAB, LUPIN, TATASTEEL) — OBSERVED 2026-07-27, cause UNCONFIRMED.** Plausibly the un-throttled client (fix was undeployed until today). Re-read after the next full session; if the misses persist on the throttled client, it is a real data issue, not rate-limiting.

- **Opportunity-cost seam wrote FIXTURE ROWS INTO THE LIVE brain_map.db — found and fixed within the hour it shipped, 2026-07-27 (Directive 1).** The new `exposure_gate._record_opportunity_cost` seam opened `brain_map.connect()` (the real DB) when no `record_fn` was injected. `tests/test_exposure_gate.py` sandboxes `LEDGER_PATH` via `_TempLedger` but had no way to sandbox a connection the seam opened itself, so a full suite run inserted **4 rows** into the production `shadow_trades` table (`host_ref='ab12cd34'`, the test fixture's short_id, all stamped `2026-07-27T14:22:40+00:00`). `python3 -m src.opportunity_cost` then reported *"the exposure gate has refused 4 duplicate trade(s)"* — a fabricated number inside a risk report, from test data. Caught by inspecting the real DB after the suite rather than trusting 1,626 green. FIX: the seam is now muzzled under `PYTEST_CURRENT_TEST` (same doctrine as `notifier.webhooks_muzzled()` — automatic, so a future test that forgets a fixture cannot re-poison the record); tests exercise it through the `record_fn=` seam. The 4 rows were purged (backup taken first; `shadow_trades` is not one of the immutable append-only ledgers, and the rows were verified fabricated before deletion). Regression test `test_the_suite_can_never_write_into_the_real_brain_map` fails the build if `brain_map.connect()` is ever reached from inside the suite via this path. Verified after: full suite 1,627 green AND the live `shadow_trades` still at 0 rows. **Third instance of the same family** (07-22 journal drift, 07-23 digest-queue sandbox leak): a module reaching live state through a seam its tests could not inject. The standing lesson is now explicit — a new seam that opens its own DB connection needs the pytest muzzle from the first commit, not the second.

- **H4 comparator reported a DATA FAILURE as an experimental result — FIXED 2026-07-27 (`7e0d635`).** The first real-data run of `src/validation/h4_comparator.py` (`--start 2022-01-01 --end 2025-06-30`) printed a clean four-line report ending `verdict: insufficient_data` for all three lookbacks. It had simulated **nothing**: the local Dhan token is DH-901 expired, `dhan_client.get_ohlc_since` fail-open-returns `[]` by design, and the comparator walked zero bars to a tidy n=0 report that reads exactly like "the experiment ran and the sample was thin." Verified no rows were written (`simulated_trades` 366 before and after, zero `sim:h4:` rows) — the output was cosmetic, not corrupting. FIX: `H4DataError` + `_validate_bars` abort before any policy walks a day, on empty history OR fewer than `MOVING_AVERAGE_SLOW+1` bars (below that every day is skipped and zero trades is guaranteed); the CLI names the likely cause (expired token → regenerate `.env`) and exits 1; an empty India VIX series now warns loudly on stderr because it silently changes which structures are proposable. Verified: same command now aborts with exit 1; happy path (injected synthetic bars) still runs; both empty and under-warmup injected series raise. **The general lesson: a fail-open data layer plus a fail-quiet consumer produces a confident wrong answer.** `dhan_client`'s `[]` is correct for the live tracker (wait for the next session) and wrong for a research harness — the harness, not the data layer, owns that distinction.

- **Analyst error: a false "`regime` is never stamped" finding, self-caught and corrected same session — 2026-07-27.** While scoping the spread-aware tuner I reported that live journal entries carry `regime: None`, called it "a critical data leak," and the owner issued a directive to fix the journaling. **The finding was wrong.** `options_proposer.to_journal_entry()` has stamped `entry["regime"] = regime_for(view, vix)` since `ef631db` (2026-07-09); only the 8 entries dated 07-09/07-10 predate it, and every entry from 07-13 onward carries `{'trend','vix_band','vix'}` correctly. Root cause of the error: I inspected `e[0]` — the OLDEST resolved entry — and generalized to the whole book, exactly the sampling mistake that makes a stale record look like a broken one. **No code change was made**, the directive was reported back as a no-op, and `docs/spread_aware_tuner_design.md` carries the correction inline rather than a silent edit. The 8 `None` rows are deliberately NOT backfilled: the entry-moment VIX was never recorded and reconstructing it would be fabrication (Rule 3). Knock-on discovery that mattered more than the original claim: all 7 regime-stamped resolved spreads are `('bearish','mid')` — the field is captured perfectly and has **zero variance**, so it is useless as a learning axis for a different reason than claimed. That drove the ≥2-populated-bucket degeneracy guard in the tuner design.

- **Near-miss: a delete directive built on hallucinated context was refused — 2026-07-27.** The owner issued a four-part directive citing a "Forensic Sweep Report" that does not exist in the session, instructing deletion of `src/decay_engine.py` ("`sleep_phase.py` already handles it") and `src/knowledge_graph/resonance.py` ("dead weight"). Verified before acting, per Rule 4: `decay_engine` is imported by `graph_engine.py` and `entity_affinity.py`, and MODULES.md's own 07-25 audit row states verbatim that it is **"NOT a duplicate of sleep_phase's node decay"**; `resonance.py` is imported by four modules (`knowledge_graph/__init__`, `entity_affinity`, `news_parser`, `macro_tracker`) and carries a green 27-test suite. Both deletions were refused with the import graph and the contradicting MODULES.md line quoted back; the owner confirmed the premise was hallucinated on their end. **Nothing was deleted.** The `tuner.py` half of the same directive WAS accurate (genuinely uncalled) — a report can be right about one file and inventing the rest, so each claim needs its own verification, not one spot-check that licenses the batch.

- **`tuner.py` "dormant" was mis-framed by me before the Rule 5 marker was read — corrected 2026-07-27.** Asked to cron `src/tuner.py`, I grepped for callers, found none, and endorsed the owner's "disconnected/dormant" framing as a "massive finding." Line 1 of the file reads `# MANUAL OFFLINE TOOL — not on any cron/systemd path; keep out of dead-code sweeps (Phase-1 audit 2026-07-25)` — the off-cron status is a **deliberate, documented decision** protected by CLAUDE.md Rule 5, not neglect. Reading the file (rather than only grepping around it) also surfaced the substantive blocker: `_resolved_buy_outcomes` filters `action != "BUY"`, so the tuner is structurally blind to the desk's 17 SPREAD entries and sees only 3 equity BUYs — below even the old floor of 5. Cronning it would have rewritten `brain_weights.json` with the identical neutral values it has held since 2026-07-05, on a weekly Discord card, forever. **Outcome: no cron installed**; scoped `docs/spread_aware_tuner_design.md` instead. `tuner_min_samples` raised 5 → 10 (owner ruling, aligns with `stat_gates`' 8–30 range); global value, but the equity path has 3 trades so it was already neutral at 5 and stays neutral at 10 — no behaviour change, suite 1,627 green.

- **08:00 `src.suggest` DH-905 skips — root-caused and FIXED (code committed, NOT yet deployed to the VM) 2026-07-30.** Symptom: one-plus DH-905 `Input_Exception` per 08:00 run in `suggest.log` (22 lines / 15 runs), each costing one early watchlist name behind "not enough price history yet". The obvious theory — an HDFCBANK-specific bad security id — is WRONG on the evidence: the skipped ticker varies (HDFCBANK 8×, ICICIBANK 5×, TCS 4×, INFY 2×, HINDUNILVR 2×, ITC 1× — always among the FIRST few names, never the later ~78; HDFCBANK is merely first in the watchlist), id 1333 works daily on the quote path (238 intraday-lake rows) and on historical in 7 of 15 runs. Client-side pacing is also ruled out: the first call of the run has nothing to collide with, nothing else Dhan-facing runs at 08:00 on the VM (crontab checked: renew 07:00, morning_brief 08:05 no-Dhan, scheduler 09:10) or the Mac (crontab + LaunchAgents: 19:15/21:00/Sat), and the errors persisted after the host-wide flock deployed (07-28/29/30 in `problems.jsonl`). Confirmed shape: a transient Dhan-SIDE rejection window in the first seconds after 08:00 IST; both in-function attempts (1.1s apart) land inside it; the next ticker succeeds seconds later. Exact Dhan-side trigger UNCONFIRMED — the old error print truncated at 160 chars, cutting the message off right before Dhan names the offending parameter. FIX (two-part): `_fetch_daily` now prints the failing id/seg/inst/date-range and 400 chars of response (the next real failure will name the parameter), and `run_once` retries first-pass skips ONCE at end of run — by then the window has always passed (intraday_tracker retry doctrine; both-pass failures stay skipped and say so). 3 regression tests in new `tests/test_suggest.py` (flaky-fake analyze; digest/e-mail monkeypatched); suite 1,630 green. **Verification pending: the next VM 08:00 run after deploy — expect `recovered` lines instead of lost names, and a full error message if the window fires.**

- **Equity card showed `—` for LAST/P&L on all 3 positions (15:45 EOD, 2026-08-04) — NOT a broken fetcher; a fail-quiet seam plus a coverage gap. Four fixes shipped.** Owner reported the EOD card printing `(3 unmarked)` with dashes for FINEORG/SUPREMEIND/WABAG and diagnosed it as the live price fetcher. **The fetcher was fine:** a step-by-step probe on the VM (`/tmp/probe_fineorg.py`) passed every gate — `market_data_muzzled()` False, `security_id_for(FINEORG)='3744'`, `get_live_price_by_id(3744)=4929.5` — and `render_book_lines()` re-rendered fully populated 12 minutes later, with `unrealized` visibly moving across runs (-1,030 → -575 → +278 → -275). The failure was REAL but TRANSIENT at 15:45, a contention point where `chain_archiver` (15:40), `intraday_tracker` (15:45) and `eod_summary` (15:45) share one Dhan account. **Why it was undiagnosable: `equity_desk.live_quote` swallowed every exception** — a rate-limit rejection, an expired token and a socket timeout all reached the card as the same bare `—`. The premise that a "CAS auction system" change altered symbols or the API schema was NOT supported: all three tickers failed identically and simultaneously, which is systemic, never three unrelated per-security corporate actions; `security_id_for` reads a LOCAL id map, so a provider symbol change cannot blank it; and the options book reported "1 open, 1 marked live" throughout. **THE DEEPER GAP the owner then identified — "why not use the price we already fetched?": there wasn't one.** The desk's darlings are in NO capture job: `intraday_15m.jsonl` carries the 84-name OPTIONS watchlist (0 rows for all three desk names), `data/lake/candles/` holds only indices, and the one file that *looked* like a cache — `equity_desk_snapshot.json` — was 14 days stale with `last_close == entry_price` on every row and positions the desk no longer holds (MACPOWER, WAAREERTL; FINEORG qty 8 vs 3). Falling back to it would have printed confident WRONG numbers, which is worse than a dash. **SHIPPED:** (1) `live_quote` now NAMES its failures on stderr (`no_security_id` / provider-returned-no-price / `<ExcType>: msg`) while still failing open; (2) `capture()` sweeps the desk's open funded book every 15 minutes through the scrip-id door (`src="dhan_live_15m_desk"`), so exit logic has a durable series; (3) NEW `capture_darlings()` — one daily close for ALL ~105 darlings, VM cron #26 at 15:50 IST, so ENTRY zones are visible for names we do not yet hold; (4) `equity_desk_snapshot.json` PARKED (not deleted) on both machines. **Regression caught during the build, worth recording on its own:** the new `desk_tickers()` default read the REAL open book from inside pytest — six existing `capture()` tests instantly grew 5 phantom desk failures. Fixed with the standing pytest muzzle. That is the fourth instance of the same family (07-22 journal drift, 07-23 digest-queue leak, 07-27 opportunity-cost rows): **a new default that reaches live state is the single most repeated defect in this codebase.** 8 new tests; suite 1,700.

- **`equity_desk_snapshot.json` PARKED, provenance established — 2026-08-04.** Owner asked whether it was a test artifact (delete) or something real (park). It was **real**: the Mac→VM transport built under decision **#82** (2026-07-21, ONE FIRM VIEW) and superseded HOURS LATER the same day by **#83**, which made the desk VM-native — `render_book_lines`'s own docstring reads "All VM-local; no snapshot, no SSH (decision #83)". Its `publish_snapshot`/`load_snapshot`/`render_firm_lines` machinery is already gone from `src/`; only the orphaned data file survived on both machines, git-ignored and referenced by nothing outside historical MODULES/DECISIONS prose. Renamed to `.parked` on the Mac AND the VM; the equity card re-rendered fully populated immediately afterwards, confirming no live path reads it. **Delete after a clean observation period — not before.**

- **Two 07-30 predictions verified on 08-01 (both were explicitly left pending in this ledger).**
  - **Task K edge decay — CONFIRMED as backlog, not breakage.** The 07-30 entry predicted "`expired` should collapse to ~0 from tomorrow now that the clock is current". The 07-31 20:00 sweep: `{'swept': 55, 'decayed': 55, 'expired': 0}` — versus 07-30's `{'swept': 86, 'expired': 45}`. Zero expirations on the second pass, and the 11 resurrected `concentrates_in` edges survived on λ=0.002 as designed. The swept count fell 86→55 because 45 edges are now inactive and 11 came back. **Structural amnesia closed; the prediction held exactly.**
  - **`src.suggest` DH-905 retry — deployed and clean, but the retry path is NOT yet proven.** The 07-30 entry said "Verification pending: the next VM 08:00 run after deploy". First post-deploy run (Fri 07-31 08:03): **0 DH-905, 0 skips, 0 recoveries**, HDFCBANK.NS analysed normally (`downtrend, RSI 42, ₹754.0`) instead of being dropped, run ending in a plain `Done.` **State it precisely: the transient Dhan-side window simply did not fire that morning, so nothing failed and the retry pass had nothing to catch.** No names were lost — but the recovery path and the widened error print are both still untested in production and will only prove out the next time the window hits. Deployed ≠ proven.
  - **NEW open item — the Stage-B tracker does not model NSE holidays.** Slack against the decision-#86 Oct-13 target is pinned at **0** (52 weekdays available vs 52 sessions needed as of 08-01), and the tracker's own output labels the estimate "holidays not modelled". Ganesh Chaturthi, Gandhi Jayanti and the Diwali cluster all fall inside the window, so the 60th session realistically lands PAST Oct 13 on holidays alone, with zero operational failures. Aug 15 is a Saturday this year and costs nothing. Not acted on — either model the NSE holiday calendar in the tracker so the date reflects reality, or accept Oct 13 as approximate. Owner's call.

- **THE THIRD LAYER, and the real one: the STATISTIC itself was broken — `co_stress` redefinition, owner-ruled and shipped 2026-08-01 (same day, second session).** The three structural fixes below (ragged missingness, circular shift, O(n) null) were built, tested (bit-identical `_z_series` proof included) and WORKED — the full 64-year lake ran end-to-end for the first time — and the gate STILL admitted 0/25, with the null WORSE than before (circular median 8.98 vs the old block's 4.66, real max only 6.25). That ruled out the surrogates and exposed the layer beneath: **`system_stress` = RMS of |z| over the channels PRESENT is a variable-divisor statistic, incomparable across coverage eras.** One channel at |z|=15.6 on a 2-channel day scores RMS 11.0 and outranks COVID (4 channels, 5.27). Verified directly: every surrogate maximum landed on 2-channel days at ~11.0 while every real crisis sits on 3-4-channel days at 5-6 — the null was measuring "how thin can coverage be when a big single move lands", and real crises were penalised precisely because they occur when MORE channels report (denser RMS = diluted). Three knock-ons, all confirmed on real data: (1) six of AD-1's top-25 "shocks" were single-channel US10Y ghosts from 1962-72 — **AD-1's own ranking was contaminated by the same defect**; (2) crisis anchors were MIS-DATED toward thin-coverage days; (3) no surrogate null of any design could be specified for it.

  **THE FIX (owner ruling, validated by a 50-surrogate empirical preview BEFORE production code was written): `co_stress` = the SECOND-LARGEST |z| among channels present, with a ≥3-channel eligibility floor (`MIN_CHANNELS`).** Second-max is the direct measurement of simultaneity — large only when at least TWO assets are in shock at once; a lone spike scores ~0 because the second mover was quiet; no divisor, nothing to dilute. The floor makes the scannable window 1988-06+ (you cannot measure a system with one bond yield — the pre-1973 lake IS one bond yield). Preview results that justified shipping it: the null became beatable AND graded for the first time (circular median 3.74 vs real max 5.37; p spans 0.0588→1.0 monotone in the statistic, versus flat 1.0000 under RMS); the 1960s ghosts vanished; **crisis anchors moved to the historically correct days — COVID 2020-05-19→2020-03-18 (the actual panic peak), GFC 10-22→10-24, taper 05-29→05-28** — the strongest validation available, since nothing in the pipeline knows those dates; and **1991-07-03 (old #1) demoted honestly to co-stress 0.36** — in this lake July 1991 is a USDINR devaluation, ONE channel, and a truthful simultaneity statistic says so. New all-time top-3 under the valid instrument: COVID 2020-03-18 (5.37), 2011-09-22 US-downgrade/euro (3.78), **2026-03-27 (3.59) — the unlabelled anomaly, now #3 in 38 years**. `rank_shock_candidates`, `_max_stress_of`, `significance_gate` and `gate_many` all moved to co-stress with the SAME floor on both observed and null sides (a null computed under different conditions than the observation is not a null — this session's lesson, twice). `system_stress` kept as a reference implementation, marked superseded, called by nothing. 5 new tests incl. the ghost-killer (a violent single-channel spike must score <3, not 11) and a mixed-era lake asserting no single-channel-era anchor leaks into the ranking. Suite 1,691. **Definitive 500-surrogate run, same session — FINAL VERDICT: 0 ADMITTED, and the number is honest.** COVID 2020-03-18 (co-stress 5.37) SPLIT the two nulls: it clears circular-shift at **p = 0.0419** (20 of 500 surrogates beat it) and fails phase-randomized at **p = 0.0579** (28 of 500) — eight thousandths over the line. The AND-gate refuses, which is "one null is not enough" doing precisely its job: the phase surrogate preserves each channel's full autocorrelation spectrum, and heavy-tailed series under preserved autocorrelation produce slightly larger chance alignments than rotation (its null max 15.20 shows the tail). The defensible statement on the record: over 38 years of 4-channel history, even COVID's cross-asset co-movement sits at ~the 95th percentile of chance alignment — strong, not conclusive at the bar we set BEFORE seeing the result. **2026-03-27 resolved as a watch item, not a regime: p 0.36-0.58 under both nulls** — #3 co-movement in 38 years yet comfortably inside chance; if it is the start of something, forward data will say so. Nothing written to `discovered_episodes.json` (nothing admitted; `route_to_court` correctly has nothing to route). Verdict shipped as-is per the kill-criterion doctrine — the system is designed to disappoint us honestly, and today it did.

- **AD-2's significance gate is STRUCTURALLY UNABLE TO ADMIT ANYTHING — first real-lake run, 2026-08-01. Two independent defects, neither reachable by the unit tests.** Owner ruled "run it in the wild before building more" (Option 1 over building the motif gate / registry enrolment). AD-1 passed with distinction; AD-2 failed twice. **[SAME-DAY UPDATE: both defects FIXED in the second session — and fixing them exposed a third, deeper one; see the co_stress entry above. The block-bootstrap "splice" diagnosis below was CORRECT but INSUFFICIENT: the circular shift eliminated every splice and the null was still unbeatable, because the statistic itself was.]**

  **(a) Ragged-missingness crash — AD-2 had NEVER been runnable on the real lake.** `significance_gate` dies with `IndexError` on every candidate. The real macro lake is ragged (over 16,846 aligned sessions: US10Y 100% populated → 1962, USDINR 82% → 1973, BRENT 60% → 1987, DXY 31% → 2006), and `block_bootstrap`/`phase_randomize` both DROP the None holes (`[v for v in series if v is not None]`), so each channel's surrogate comes back a DIFFERENT length (10223/5364/13974/16846). `_max_stress_of` then builds its index from whichever channel is first in the dict and indexes all four at `i` — the short one overruns. The 11 unit tests never caught it because synthetic test lakes are equal-length and fully populated. **A bounds check is NOT the fix:** `system_stress` measures cross-asset SIMULTANEITY (RMS across channels moving at once), so unequal-length surrogates are no longer time-aligned and the RMS denominator differs between the observed statistic and its null — the p-value would be computed under different conditions than the observation. The correct fix preserves the missingness pattern so the null matrix is exactly as ragged as the observed one. NOT applied this session (owner: get a real run first).

  **(b) The block-bootstrap null is MISSPECIFIED — the "Frankenstein splice" artifact.** Worked around (a) by restricting to the post-2006 full-observation window (2006-01-02→2026-07-28, 5,363 sessions, only 4 partial days dropped — 2008 GFC stays in scope), then ran 200 surrogates of each type. **Result: 0 admitted of 25.** The null explains why: **block-bootstrap max-stress median 4.66** (p95 6.24) versus COVID-2020, the most violent cross-asset event in the window, at **5.27** — the TYPICAL random surrogate nearly beats the worst real crisis. From candidate #6 down, `p_block` is a flat **1.0000**: all 200 surrogates beat the observed event. Mechanism: `block_bootstrap` concatenates random contiguous 20-day blocks, so every junction is an artificial discontinuity splicing one price regime into an unrelated one — and `system_stress` is built to detect precisely that (a large 20-day z-move across all channels at once). A 5,363-point surrogate carries ~268 such splices and the statistic takes the MAX over all of them, so the null measures "worst splice artifact in 268 tries" against "worst real event in 20 years". **The diagnostic that distinguishes misspecification from mere strictness: a too-strict-but-valid gate produces p-values clustered near the 1/201 resolution floor; these SATURATE at the ceiling.** The phase-randomized null is better behaved (median 3.12, and it does separate COVID at 0.2537 from the tail at 1.0000) because it preserves the power spectrum and creates no splices — but nothing beat it either.

  **What AD-1 proved, and it is the good news:** unsupervised over four cross-asset channels with ZERO human labels, it independently surfaced 2013-05-29 **taper tantrum** — the medoid of the human catalog's own A2 archetype — plus the GFC as a coherent multi-phase cluster (2008-01-23 / 2008-05-15 / 2008-10-22 / 2009-01-26), COVID 2020-05-19, Ukraine 2022-03-08, demonetisation 2016-11-23, the 2007-08-16 quant quake, and (full-lake run, pre-restriction) the **1991-07-03 India BoP crisis** at the highest stress in 64 years. The core physics are sound; the measuring instrument is not. **Held-out recurrence passed 24/25** (only COVID failed, correctly — train-head event with no comparable tail) so that component works.

  **UNRESOLVED and the most interesting thread: 2026-03-27, stress 3.65 — the second-highest in twenty years with no obvious human label.** `p_block 0.9204 / p_phase 0.3881` says nothing about whether it is real; the instrument cannot measure it. Re-test against a corrected null before drawing ANY conclusion.

  **Methodological caveat owned:** the null was built ONCE and shared across all 25 candidates (the null does not depend on the candidate — only `observed` does), because the per-candidate version needs ~23 min at even 10 surrogates (`_z_series` is O(n²)). Standard common-random-numbers; it changes no admission decision here, but the 25 p-values are correlated through one draw, so fine-grained rank differences between adjacent candidates are not meaningful.

  **OWNER RULING for the next session (not built): fix the statistical foundation properly** — (1) replace the block bootstrap with a **circular/stationary bootstrap** (one wrap-point instead of ~268 splices), (2) implement the **ragged-missingness fix** so the full 25-year history returns to scope. The two interact: with missingness fixed, the 1991 BoP crisis re-enters and is a far stronger test of any corrected null than anything post-2006. Nothing was written this session — no `discovered_episodes.json`, no repo data files; the only committed change is the corrected module docstring (it had claimed AD-2/3/4 were "SCAFFOLDED" long after `d495de3` built them — stale since 2026-07-23).

- **Edge-to-Cloud asynchronous architecture formalised — the Mac Handover Queue, 2026-07-30 (owner directive).** Two standing rules: the 1 GB e2-micro NEVER runs data-heavy/compute-heavy work, and the VM's nightly pipeline NEVER depends on the Mac being online. The VM already honoured the first (`macro_nightly` runs `declare(require_cache=True)` — the 07-23 dumb-executor directive: abstain fast and scream rather than grind 30 minutes) but a declined task was only a log line that scrolls away, so the run stayed up while the REASON evaporated. `src/mac_queue.py` is the missing sink: on the EXISTING cache-miss branch the VM now appends one request to `data/mac_pending_tasks.jsonl` and carries on. **Deliberately not a new detector** — it is wired to abstention the VM already performs, which is why this adds no new failure mode. Append-only (`resolve()` writes a closing row, never rewrites), idempotent per (task, day) so a nightly re-detection leaves one row per day rather than a flood, fail-open in every function, and pytest-muzzled so a forgotten fixture cannot post phantom work to the live queue. **The non-dependency is regression-tested, not just asserted in prose:** one test explodes the queue with a RuntimeError and proves the nightly run still reaches its final stage. `scripts/daily_health_and_queue.sh` renders the clock + the queue as a literal copy-paste line for the owner; it uses `set -uo pipefail` WITHOUT `-e` on purpose, so a failure in one half still prints the other. 10 new tests.

- **Stage A verified ALREADY UNLOCKED, and the Stage-B clock is 8 sessions SHORT of Oct 1 — 2026-07-30.** Asked to ingest owner-downloaded 2013-2018 sector CSVs, three premises turned out wrong and are recorded rather than quietly worked around: (1) the Desktop file (`Nifty 50 Historical Data.csv`) is the BROAD index in Investing.com format, not sector data, and is redundant with the NIFTY history already in the lake to 1995 — the real 150 NSE-format sector files were in `~/Downloads`; (2) there is no repo "drop-folder" — `index_history.py` takes `--folder` and its docstring names Downloads as the drop folder by design; (3) the CSVs must NOT be synced to the VM — the VM reads BUILT ARTIFACTS (it already holds `macro_strategies.json`/`macro_templates.json` from 07-25 plus its own 19-channel lake), and rebuilding on the 1 GB e2-micro is the documented OOM-wedge risk, so no VM disk was consumed. **The ingest was run anyway and added exactly 1 new date (NIFTY_PHARMA); all 132 mapped files were already ingested on 07-24.** Lake depth confirmed: BANK→2000, IT→2002, AUTO→2004, PHARMA→2005, METAL/ENERGY/PSU_BANK/MEDIA→2011, FMCG→2013, HEALTHCARE→2021. **Registry verification at `MIN_EPISODE_LEGS=5`: 8 of 9 cells RENDER with 5-10 legs each — sector rotations are NOT abstaining** (1 PREFER: `A1/P1_shock long_energy_oil` n=9, hit 88.9%, Wilson LB 0.623, significant; 7 SHOW; placebo meter 1 survivor of 24 ≈ 4%, at the ~5% chance rate, so the gate is not too loose). The single remaining ABSTAIN (`S1/S1_buildup`) is NOT a data-floor problem — the slow-burn archetype has too few episodes in that phase; more sector CSVs cannot fix it. Owner ruled: do NOT add NIFTY NEXT 50 / OIL & GAS to the roster (15 files stay unused), do NOT rebuild the artifacts. **Remaining named gaps: India VIX pre-2019 (floors 2019-10-01; NO VIX files were in the download set) and 3 header-only NIFTY METAL files (2004/2007/2008, zero data rows — named skips, re-download if wanted).**

  **RULED SAME NIGHT — 2026-07-30, decision #86: the standard does not slip, the calendar does.** The 60-session bar for a MATURE verdict is held; the official Stage-B completion target moves to **~2026-10-13**. **Oct 1 survives as a PRELIMINARY, NON-BINDING read** — if early forward windows show significance by then, good; otherwise wait for the 13th. Zero graded calls is explicitly accepted as expected (forward windows need calendar time). `stage_b_tracker.py` now encodes both dates and projects sessions-at-prelim, so the tool measures against the ruling instead of a superseded date. The reasoning is in DECISIONS.md #86: a verdict computed on 52 sessions would be a weaker test wearing the 60-session label, and the bar must stay fixed BEFORE the result is known — the same doctrine as the registry's floors/BH/placebo layer.

  **⚠️ THE FINDING THAT DROVE THAT RULING, surfaced by the new tracker on its first run:** the Stage-B clock is at **7 distinct sessions, not the 12 I reported earlier today** — 12 is the RAW row count, but the 07-22/23/24 build era wrote 2-4 rows per session during manual verification runs (the ledger is append-only and those rows correctly stay; the honest denominator is DISTINCT `as_of_session`, which is what the tracker counts). Since 07-27 it is exactly 1 row per weekday, i.e. the cron is clean. **Consequence: 53 sessions are still needed and only 45 weekdays remain before 2026-10-01 — the 60-session target is arithmetically unreachable by that date even at 100% uptime** (perfect uptime lands at ~52). This is an owner decision, not something to tune away: accept the read at ~52 sessions, or slip the Dept-5 verdict ~2 calendar weeks to ≈Oct 13. Deeper constraint, already in the spec and unchanged: **graded calls are still 0** — sessions on the ledger are not evidence; a verdict needs matured forward windows (`MIN_FWD_CALLS`=7), and "60 sessions" was always calendar time rather than 60 graded calls.

- **`decay_engine` UNWIRED — CLOSED 2026-07-30 (owner-approved wiring; open since the 07-25 Phase-1 audit).** `apply_decay_sweep` was on no cron/systemd/LaunchAgent path, so knowledge-graph EDGE decay (`graph_edges.confidence_score`) never ran in production while `graph_engine.py` and `entity_affinity.py` both documented it as live — edges written in July 2026 still carried their birth confidence. Fixed by the audit's OWN candidate wiring: a new **Task K in the 20:00 sleep_phase pass** (`sleep_phase.run_edge_decay`), `decay_engine.py` itself unchanged (owner constraint: no new engines). Placed LAST, after the edge writers (Task D causal links, Task F entity affinity) — `apply_decay_sweep` stamps `valid_from` on first touch WITHOUT changing weight, so decaying after the writers ages yesterday's edges instead of immediately aging the ones just written. Fail-open like every sibling task (a crash logs `K. edge decay failed` and the pass still returns every other task's result — regression-tested). **DB muzzle, deliberately NOT a copy of Task J's:** Task J opened its own connection so an env check sufficed; Task K RECEIVES one, so an env-only guard would have been dead code. `_targets_the_real_brain_map(conn)` reads `PRAGMA database_list` off the connection itself and refuses when the resolved path IS the production `brain_map.db` — no caller has to be trusted to declare what it passed. It **fails SAFE** (unreadable/uncomparable path ⇒ assume real ⇒ refuse), inverting the module's usual fail-open rule, because a muzzle that fails open is not a muzzle; the 07-27 opportunity-cost incident (4 fixture rows in the live `shadow_trades`) is the cost of getting that backwards. 9 hermetic tests incl. the forgot-to-sandbox reproduction (confidence stays 0.9, undecayed), the fail-safe sensor, a not-too-broad check so the others can't pass vacuously, and a `brain_map.connect` bomb across the whole pass. Suite 1,651. **Still open and NOT changed by this: nothing else about the knowledge graph was touched — this closes the wiring gap only, and the first production sweep's `swept`/`expired` counts should be read in the 20:00 log before drawing any conclusion about graph health.**

- **Task K's first production sweep — 45 of 89 edges expired in one night; VERIFIED CORRECT, but it surfaces an OPEN DESIGN QUESTION (owner's call, nothing changed) — 2026-07-30 20:00.** First-ever run of the newly-wired edge decay: `{'swept': 86, 'decayed': 86, 'expired': 45}`. The headline number looks alarming and is not: the split by relation type is perfectly clean — **all 45 expired are `concentrates_in`** (broker/entity affinities from the deals backfill), **all 44 survivors are the causal-reasoning edges** (`RESULTS_IN` 26, `INDICATES` 12, `PRECEDES` 4, `CONTRADICTS` 2). The expired rows carry confidences like `1.19e-98` — not one day of decay but YEARS of it, which is exactly what `graph_engine.add_edge`'s historical-backfill seam intends: its docstring states verbatim that a replayed 2023 deal "must age from 2023, not read as born-today (else decay_engine treats a long-dead affinity as maximally fresh)." Those edges were stamped with historical `valid_from` dates specifically so they WOULD be aged, by a sweep that had never once run. Tonight it ran and the arrears cleared in a single step. Two machinery confirmations: **all 4 decay-exempt edges (λ=0) survived** — loss-permanence held, lessons paid for with a loss did not fade — and nothing was deleted (`invalid_at` stamped only; re-observation clears it, decision #37). Expect `expired` to collapse to ~0 from tomorrow now that the clock is current; a large count on night one is backlog, NOT graph ill-health, and must not be read as an incident.

  **RULED AND FIXED SAME NIGHT — 2026-07-30 (owner: slow the structural rate and resurrect the premature expiries).** `entity_affinity` now writes `concentrates_in` edges with an explicit `CONCENTRATION_DECAY_LAMBDA = 0.002` (~347-day half-life, ~3.2-year expiry horizon); causal edges keep the 0.05 default, pinned by a test so the whole graph can't be slowed by accident. **The naive repair was rejected as a self-reverting no-op:** `UPDATE graph_edges SET decay_lambda=0.002, invalid_at=NULL` would leave the sweep's already-crushed `confidence_score` (as low as 1.19e-98) and its overwritten `valid_from` in place — producing an ACTIVE edge with ~zero confidence that the very next sweep re-expires, i.e. tonight's repair silently undone tomorrow. `scripts/resurrect_affinity.py` instead REBUILDS each edge from source of truth (concentration recomputed by `_client_concentration` off the untouched 19,819-row `entity_affinity` table; anchor restored from that table's own `last_seen`) and writes through the existing `graph_engine.add_edge` seam — no raw SQL surgery, no new machinery. **Live dry run before applying: of 45 expired edges only 11 were expired PREMATURELY** and were restored; **32 stay dead** (no disclosed deal in >3 years — still below threshold at the new rate, correctly stale) and **2 stay dead** because their entity no longer clears `MIN_CONCENTRATION` (the edge asserts a fact; reviving it would be revival by fiat). **Knock-on find — a pre-existing latent flake, not caused by this change:** `test_backfilled_affinity_edges_age_from_their_deal_dates` anchors a FIXED past deal date but sweeps on the real clock, so its scenario's age drifts with the calendar; at 1,110 days the new rate put it at `1.0·e^(-2.22)` = 0.1086 against a 0.100 threshold — alive by 0.0086, and it would have flipped back to expiring around 2026-09-09 unaided. Deal dates moved to 2015 so the case is unambiguous at either λ for a decade; the invariant under test is unchanged. Same family as the 07-22 journal-drift bug (a test whose verdict depends on wall-clock time). 8 new tests; suite 1,659.

  **ORIGINAL OPEN QUESTION as logged (2026-07-30, before the ruling):** is `DEFAULT_LAMBDA = 0.05`/day — a **~14-day half-life** — the right rate for *every* edge class? For causal-reasoning edges it is sensible. For `concentrates_in` it means a structural fact ("Dodona Holdings takes 95% of its 20 deals in Tata") can essentially never stay active, because that class is only re-observed when a new deal lands, which is rarer than the half-life. The consequence is that the entire deal-affinity layer sits permanently invalid between deals. **This needs no new code to change:** `decay_lambda` is already per-edge and already carries a differentiated value in production (λ=0 for loss-permanence), so a slower rate for `concentrates_in` is a one-line change at the `entity_affinity` write site. Both positions are defensible — a stale affinity genuinely should not read as fresh — so this is a judgment call, deliberately left to the owner rather than tuned on my own initiative. Until ruled on, current behaviour stands.

- **H4 shadow would have NEVER FIRED — caught by the pre-run check, fixed within the hour, 2026-07-30.** The shadow shipped at ~19:20 with a freshness guard requiring `bars[-1].date == today`. Checking it before its first 20:00 cron run (dry-run seam, no DB touched) returned `{'scanned': 2, 'fired': 0, 'skips': {'no_fresh_bar_today': 2}}` — and the cause is structural, not transient: **Dhan's `historical_daily_data` only carries COMPLETED sessions**, verified directly at 19:36 IST (NIFTY 50 / NIFTY BANK / TCS.NS all ended on the 07-29 bar, four-plus hours after the 07-30 close). The guard could therefore never be satisfied at 20:00, on any night, for any instrument: the pass would have logged a plausible-looking skip forever while the forward-evidence ledger stayed empty — and "the signal is being selective" and "the signal is structurally dead" would have been indistinguishable in the log. **Same failure class as the H4 comparator's own `insufficient_data` incident 3 days earlier** (a fail-quiet consumer turning a data-availability fact into what reads like a result), reproduced by me in the consumer while writing the fix for it. FIX: the signal is now dated by ITS BAR, not by wall-clock today — `fire_date` = the bar's date, idempotency keyed per (signal, host, bar), mark-improvement computed as-of the bar's date (close and time-decay from the same day), plus two REAL guards that were missing: `stale_feed` (bar older than `MAX_BAR_AGE_DAYS`=5) and `bar_not_after_entry`. Each trading day's bar is now evaluated exactly once, the night after; weekend re-runs dedup instead of double-counting. Post-fix dry run on the same data: `{'scanned': 2, 'fired': 0, 'skips': {'no_fresh_extreme': 2}}` — an honest evaluation of the actual condition (both open spreads are bearish; NIFTY 50 closed UP at 24,250.2 on 07-29, so no fresh 10-day low). Tests updated to pin the CORRECT semantics: the T-1 bar case is now asserted to FIRE and to carry the bar's date, and the old test that asserted the broken behaviour was deleted, not kept green. 12 tests, suite 1,640. **The lesson, third time in a week: verify what the data layer actually returns before writing a guard against it — a guard built on an assumed feed shape fails silently and looks like normal operation.**

- **First REAL-DATA H4 run + shadow deployment — 2026-07-30 (evening, after the owner supplied a fresh Dhan token).** `h4_comparator` ran clean on NIFTY 50 daily history 2022-01-01..2025-06-30 (Mac, exit 0, artifact `logs/h4_run_2026-07-30.log`): baseline n=62 Sortino 2.42 maxDD 6.69R; pyramid lb-3 **does_not_graduate** (11.55R drawdown — the #68 pileup reproduced in sim, the guard's whole point), lb-5 does_not_graduate, **lb-10 graduates** (Sortino 2.62, maxDD 6.54R, 13 adds in 3.5y). Standing caveat applies: synthetic-chain absolutes are inflated (~62-79% generosity band) — the defensible part is the RELATIVE A/B through identical machinery. Isolation verified: 561 new rows all under `sim:h4:` (total 927, prior 366 untouched), journal clean. Token note: the new PARTNER-type token did NOT invalidate the VM's token (checked both sides — the 07-09 one-token race did not recur). **Owner ruling: option 2, shadow it.** Built same evening: `src/validation/h4_shadow.py` (sleep_phase Task J) + `trial.record_signal_fire` (third `mode`, `SIGNAL_SHADOW`) — hypothetical lb-10 adds recorded host-linked against open spreads, resolved by the existing Task I sweep, zero execution authority, pytest-muzzled from the first commit (the 07-27 lesson applied proactively this time). 10 new tests incl. a brain-map bomb; suite 1,640 green. **Forward-evidence clock starts at the first VM 20:00 sleep_phase after deploy; expect `no_open_spreads`/`no_fresh_bar_today` skips on most nights — that is the honest baseline, not a failure.**

- **Intraday capture misses RESOLVED as rate-limiting — VERIFIED 2026-07-30 (closes the 07-27 UNCONFIRMED entry above).** First full market session observed on the throttled client (`ad9d586` host-wide flock, on the VM since the 07-27 deploy to `170aa21`): `logs/intraday_15m.log` shows **84/84 captured at every 15-minute slot, `"failed": []` throughout** — including DIVISLAB/LUPIN/TATASTEEL, the three names that were dying at 79-80/84 on 07-27. The in-sweep retry pass is visibly doing its job: `"recovered": 1` at the 14:00 slot and `"recovered": 2` at 15:00 (first-pass collisions that succeeded on the spaced retry), zero both-pass failures. Per the 07-27 entry's own decision rule — "if the misses persist on the throttled client, it is a real data issue, not rate-limiting" — they did not persist, so the cause is confirmed as rate-limit collisions and the DH-905 host-wide flock functioned as intended. No action needed; entry closed. Separate and still open: one DH-905 per `src.suggest` run (22 in `suggest.log`) is an `Input_Exception` (malformed request) on the historical call for HDFCBANK.NS — a different failure class the throttle cannot and should not fix, tracked as its own open item in HANDOVER.

- **`office_close.command` never slept the Mac — the "walk away" button was broken since 2026-07-21, found and fixed 2026-07-30.** Reported as a Terminal pop-up ("Do you want to terminate running processes in this window? … bash (2), sleep, osascript"). The three named processes map exactly onto three lines: the script's own bash plus the backgrounded subshell `( sleep 3; pmset sleepnow ) &`, that subshell's `sleep`, and the `osascript -e 'tell application "Terminal" to quit'` issued on the very next line. Terminal was being asked to quit **while its window still hosted a live background job**, so it raised its standard confirmation. **The consequence is the actual bug, and it inverts the script's purpose: the highlighted DEFAULT button is "Terminate", and pressing it kills the backgrounded subshell BEFORE its `pmset sleepnow` fires — so the Mac stays awake all night.** A 3-second race decided the outcome: dismiss inside 3s and sleep was cancelled; take longer and the Mac slept with a stale dialog left on screen for wake. FIX: no background job and no Terminal quit at all — `pmset sleepnow` runs in the foreground as the last statement, and the window closes by itself because this Mac's Terminal has `shellExitAction = 2`. **A hypothesis I tested and REJECTED rather than shipped:** that the `osascript` in the list was hung on `if application "X" is running`, the idiom measured earlier the same evening blocking a full 2 minutes on a non-running app. Timed directly, both `"Code"` and `"Visual Studio Code"` returned in ~2s and launched nothing, so that idiom is NOT what produced this dialog — it was replaced anyway (see below) but it is not the cause, and the ledger should not record it as one.

  **Merged the same night, with two more defects fixed and each reproduced before the fix.** The close-down sequence had drifted into two tools that both quit Chrome and neither of which did the other's job — `scripts/office_close.command` (EOD chain + VM push + sleep) and a Mac-local `Office Close.app` (note capture + RAM sweep) — so running one silently skipped either the artifact push or the memory sweep. They are now one ordered pass in the repo script; the `.app` is a **thin launcher holding no logic**, since two copies of a close-down routine is the drift that caused this. (a) `tell application X to quit` LAUNCHES a non-running app; an `app_running` guard now reads `ps -axo comm=` first, and the bogus app name `"Code"` was dropped (no such bundle exists — it errored silently behind `2>/dev/null` every night). `comm=` not `command=`: the argument list self-matches, because the grep in the pipeline carries the search string in its own argv, which was observed reporting Docker and VS Code as "running" when neither was. (b) the orphaned-`main.py` sweep regex is now ANCHORED to `<pid> <python-binary> [flags] main.py`; unanchored it selected a wrapper `zsh -c` whose argv merely MENTIONED `main.py`, which escaped being killed only because that same argv happened to contain the word `uvicorn` and hit the protected-list filter. Guardrail verified by experiment, not assertion: two dummy `main.py` workers were started and swept while `uvicorn` (PID 58268, 20 days up) survived. `--dry-run` added. **NOT verified: the full run end-to-end.** The dialog, the tracker append, phases 1-4 and the sweep were each exercised (dry-run plus a stubbed dialog), but no real `pmset sleepnow` was issued and the EOD-chain slow path did not execute, because the tier table was already fresh (`as_of 2026-07-30T19:15:48`). First real slow-path run is still unobserved.

  **Standing limitation, stated because the owner's expectation was explicitly "shut the lid and let it run": it cannot.** Closing the lid sleeps the Mac; work in flight is frozen, not continued, and resumes only on wake. `caffeinate -i -s` now wraps the EOD chain and holds off IDLE sleep (`-s` is AC-only per its man page, and this Mac is on AC), but neither flag survives a clamshell close — only `sudo pmset -a disablesleep 1` does, which is a system-wide setting that would keep a closed laptop awake in a bag and was deliberately NOT set. In the common case this does not matter: when the tier table is already fresh the whole pass takes ~10s and the script sleeps the Mac itself, so the lid is redundant. It matters only on the slow path, where the script now prints a loud KEEP THE LID OPEN warning before starting the chain.

- **The merged `office_close` silently skipped Chrome and Ollama on its first real run — `set -o pipefail` + `grep -q` was returning "not running" for running apps, 2026-07-31.** Owner reported "office close didn't work". It had in fact half-worked, and the evidence separates the halves cleanly: the tracker was written at 21:57 with correct Jarvis formatting, and `pmset -g log` shows `Entering Sleep state due to 'Software Sleep pid=24128'` at **21:57:13** — that is the script's own `pmset sleepnow`, i.e. **the 07-21 never-slept defect really was fixed** (`Clamshell Sleep` follows at 21:57:36, the owner shutting the lid 23s later). But Chrome (PID 22970, started 21:48) and Ollama.app (PID 4797, started Jul 7) were still the SAME processes the next afternoon, so the quits never landed. **ROOT CAUSE, reproduced deterministically:** `app_running()` was `ps -axo comm= | grep -qF "..."`. `grep -q` exits on first match while `ps` is still writing, `ps` takes SIGPIPE, and under the script's `set -o pipefail` the pipeline returns **141** — so a RUNNING app reports as NOT running. Run side by side, the same function without `pipefail` reports Chrome/Claude/Ollama all running, and with `pipefail` reports **"Chrome: NOT running, Claude: running, Ollama: NOT running"** — which is exactly the observed outcome, Claude having been quit (its PID dates from the next day) while Chrome and Ollama survived. It is a RACE on where the match lands in `ps` output, which is why it never showed up in testing. FIX: no pipe at all — `case "$(ps -axo comm=)" in *marker*)`, which cannot raise SIGPIPE. Verified under `pipefail` against ground truth for five apps including two not running. **Two hypotheses tested and REJECTED before this one, rather than being shipped as the answer:** TCC/Automation permission (a read-only `tell application ... to get name` succeeded for both Chrome and Ollama) and Chrome's `exit_type: "Crashed"` in its Preferences (Chrome sets that WHILE RUNNING by design, so it carries no information about how the last session ended). **The deeper defect was that none of this was knowable:** every quit was `>/dev/null 2>&1` and the script wrote no log, so a tool that ends the session by sleeping the Mac left nothing to read the next morning. It now tees every line to `logs/office_close.log`, surfaces `osascript` stderr instead of discarding it, and — the actual behavioural fix — **VERIFIES each quit by polling for up to 10s and reporting `!! <app> STILL RUNNING`** plus a notification, instead of sending the event and assuming. A refusal no longer sleeps the Mac quietly on top of an app that ignored it.

- **`office_open.command` cried wolf every morning — fixed 2026-07-31.** Its Mac-side line flagged `⚠️ NOT today — Office Close missed?` whenever `darling_tiers.json` was not dated today, but the EOD chain that writes it runs at **19:15**, so from midnight until then yesterday's table is the CORRECT state. The warning was therefore guaranteed to fire every morning regardless of whether anything was wrong, which is how a real signal gets trained out of the eye — and it contributed to the owner reading Office Open as broken. Now: `fresh` when today's, a plain "yesterday's; today's EOD chain runs 19:15" before 19:30, and the warning only after 19:30. Verified in both windows. No other behaviour changed; the VM half of the tool was already correct and its `gcloud` constants remain the canonical ones.

## Issue 23 — Ollama served 24/7 with a 5-minute keep-alive on an 8GB Mac; the previous `OLLAMA_KEEP_ALIVE=0` fix had lapsed silently (2026-08-04, owner-reported "Ollama keeps eating my swap")

- **Symptom:** owner reported Ollama starting in the background
  unexpectedly and driving the Mac into swap, "and we've fixed this
  before". Reported as a recurrence.

- **Measured state at triage (facts, before any change):** `ollama serve`
  (pid 4811) had been up since **7 Jul 2026** — 28 days. Supervisor app
  `/Applications/Ollama.app/Contents/MacOS/Ollama` (pid 4797) also up
  since 7 Jul, ppid 1. `server.log` recorded **2,159** POSTs to
  `/v1/chat/completions` and **187** model loads, all from `127.0.0.1`.
  Installed models: `qwen2.5:3b-instruct` 1.9GB, `phi3:mini` 2.2GB,
  `llama3.2:3b` 2.0GB.

- **ROOT CAUSE 1 — the previous fix never applied and could not persist.**
  `launchctl getenv OLLAMA_KEEP_ALIVE` returned `0`, so the setting
  looked present. It was not in effect. `ps -E -p 4811` showed the
  running server's actual inherited environment to be only
  `OLLAMA_MODELS`, `OLLAMA_NO_CLOUD`, `XPC_SERVICE_NAME` and
  `__CFBundleIdentifier` — **no `OLLAMA_KEEP_ALIVE`**. Two independent
  defects in one fix: (a) `launchctl setenv` applies only to processes
  started *after* it runs, and pid 4811 predated it; (b) it is not
  persisted anywhere (`grep` over `~/Library/LaunchAgents`, `.zshrc`,
  `.zprofile`, `.bash_profile` found nothing), so it is wiped on every
  reboot. The server therefore ran on Ollama's **default 5-minute
  keep-alive** the whole time, holding ~2GB of weights resident after
  every scheduled call.

- **ROOT CAUSE 2 — the app is a supervisor; killing the server is
  futile.** Reproduced deterministically during the fix: `kill -TERM`
  on `ollama serve` (4811) was followed within seconds by a **new**
  `ollama serve` (64951) whose ppid was **4797, the Electron app**.
  `osascript -e 'quit app "Ollama"'` did **not** quit the app (4797
  survived it) but did leave its serve child orphaned — so the
  documented "graceful quit" both fails to stop the app and fails to
  stop the server. Only `kill -TERM 4797` on the supervisor produced a
  genuinely clean machine (zero ollama processes, port 11434 closed).
  This is the mechanism behind "the issue is back": every
  server-level fix is undone by the supervisor.

- **ROOT CAUSE 3 — autostart is an app-level background item, not a
  plist.** Nothing for Ollama exists in `~/Library/LaunchAgents` or
  `/Library/Launch*`; `osascript` login-items listed only "Rave".
  Autostart is `application.com.electron.ollama.30582007.30582013`
  registered via **SMAppService**, visible only in `launchctl list` and
  System Settings → General → Login Items & Extensions → Allow in the
  Background. `launchctl print gui/501` also shows a separate
  `"com.ollama.ollama" => disabled` — an earlier fix attempt that
  disabled the wrong (already-inactive) service while the live app-level
  item kept running.

- **What actually triggered the model loads.** Not a third-party app and
  not Addis: the callers are this repo's own LaunchAgents —
  `com.adityagupta.alpha-edge-miner` (daily 21:00, **plus every login**,
  `RunAtLoad = true`) via `src/edge_miner.py:205`, and
  `com.alphatrading.evolution` (Saturdays 02:00) via
  `src/evolution.py:774`, both reaching Ollama through
  `src/local_parser.py`. Donna was checked and cleared — `grep` for
  `11434|ollama` across `~/Documents/Claude/donna` returned **no hits**.

- **Correction to the reported symptom, stated because it changes what
  the fix is worth:** Ollama was **not** the live swap consumer at
  triage. Idle server RSS was 4.7MB, app 17.6MB, `/api/ps` returned
  `{"models":[]}`. The 4,520MB of swap in use was Chrome (~12 helpers)
  and Claude.app (677MB + 239MB). Ollama's cost here is a real
  ~2GB *periodic* spike around 21:00 and Saturday 02:00, not a
  continuous one. No claim is made that this fix reclaims the 4.5GB.

- **Resolution — strict on-demand architecture (owner directive
  2026-08-04), all three layers verified on real runs:**
  1. **`scripts/ollama_session.sh` (new)** — one door for server
     lifetime, sourced by both LaunchAgent wrappers.
     `ollama_session_start` polls `/api/tags` until the server genuinely
     **answers** (Issue 9's lesson: a live pid is not a working service),
     30s cap, and aborts early if the process dies during startup.
     `ollama_session_stop` records `pgrep -P` children *before* killing
     the parent — `ollama serve` forks an `ollama runner` per loaded
     model, which would otherwise be reparented to launchd still holding
     the model's RAM — then TERM, 10s grace, KILL, then reaps the
     recorded runners. Deliberately **not** a blanket `pkill ollama`.
     **Adoption rule:** if a server is already reachable at start it is
     the owner's own GUI session; it is used and **not** killed on exit.
     Sets `OLLAMA_HOST=127.0.0.1` (loopback only),
     `OLLAMA_CONTEXT_LENGTH=4096` (the KV cache, not the weights, is
     what pushes an 8GB Mac into swap), `MAX_LOADED_MODELS=1`,
     `NUM_PARALLEL=1`.
  2. **`scripts/mine_edges.sh` and `scripts/run_evolution.sh`** — source
     the switch, `trap ollama_session_stop EXIT INT TERM`, then stop
     explicitly and propagate the python exit code. **`exec` was removed
     from both**, and this is the load-bearing detail: `exec` replaces
     the shell, which silently discards the trap and would orphan the
     exact server this change exists to kill. Both scripts `|| true` the
     start — every consumer already fail-opens without Ollama (VM runs
     none by design, decision #47), so a failed start must degrade to
     "skip the LLM work", never to a failed job.
  3. **`src/local_parser.py:_chat()`** — `"keep_alive": 0` added to the
     request body. Sent per-request precisely because the server-env
     version of this policy is what lapsed; a request-body flag cannot
     drift out of sync with the process that honors it.

- **Verification (actually run, not asserted):** adopt path — with a
  server already up, `start` returned `owned=0` and `stop` left it
  running. Owned path on a genuinely free port — `start` returned
  `owned=1 pid=65018`, port answered, a real
  `/v1/chat/completions` call returned **HTTP 200 in 4.4s**, `/api/ps`
  returned **`{"models":[]}`** two seconds later (weights unloaded
  immediately, confirming `keep_alive: 0` is honored on the
  OpenAI-compat endpoint by this Ollama build), and after `stop`:
  **zero ollama processes, port closed.** Scoped suite green: 72 passed
  (`test_local_parser`, `test_edge_miner`, `test_evolution`,
  `test_sleep_phase`, `test_text_intelligence`).

- **Commit note (recorded because the commit message does not say
  "Ollama"):** all six files of this fix landed in **`ca6558f`**,
  whose subject is `chore(cron): migrate bhavcopy to the VM; stagger
  the one real collision`. A parallel VM session staged the whole
  working tree at 16:46 IST and swept this work into its own cron
  commit, alongside its `scripts/setup_cron.sh`. The content is
  intact and verified after the fact (`keep_alive: 0` present,
  `exec` absent from both wrappers, `ollama_session.sh` complete at
  152 lines). History was NOT rewritten to separate them: `ca6558f`
  was already pushed to `origin/main` and a second session was live
  in the same repo. So `git log --grep=ollama` finds nothing for
  this change — search `ca6558f` or this entry instead.

- **Follow-up / not done:** (a) Disabling the SMAppService background
  item is a **System Settings GUI action the owner must perform** — it
  cannot be scripted reliably and has NOT been done as of this entry;
  until it is, the app will resume supervising a 24/7 server at next
  login and root cause 2 returns. The processes were killed at triage,
  so the machine is clean *now*, but that state does not survive a
  reboot on its own. (b) The stale `launchctl setenv OLLAMA_KEEP_ALIVE`
  was left in place — harmless, and the architecture no longer depends
  on it. (c) `com.adityagupta.alpha-edge-miner` still has
  `RunAtLoad = true`, so the miner fires at every login; now bounded by
  the on-demand server, but worth a separate decision on whether a
  login-time run is wanted at all.

---

## Observation — the e2-micro is NOT memory-starved; the "VM is choking" premise measured false (2026-08-08, infra triage before a hardware/data spend)

**Not a bug.** Recorded because a purchase decision (₹15–20k Mini PC, a
larger VPS, or a paid tick-data subscription) was being weighed on the
belief that the GCP `e2-micro` is running out of memory on "SQLite and
Pandas calculations". Every number below was read off the live VM,
read-only, on 2026-08-08.

### Memory — not the constraint

| Reading | Value |
|---|---|
| Total / available RAM | 964 MB / **353 MB available** |
| Swap | **none configured** (an OOM would be a hard kill, not slowdown) |
| OOM kills, `dmesg` + `journalctl -k` | **0**, across 16d 21h uptime |
| Service restarts (`NRestarts`) | **0** on alpha-trading, alpha-discord-bot, cloudflared-tunnel |
| Peak service RSS (`systemctl show -p MemoryPeak`) | alpha-trading **70.2 MB**, discord bot 48.1 MB, tunnel 45.6 MB |
| Peak RSS, our read-only paths | **31 MB** (router, ghost_tracker, proposal_ledger, brain_map query) |
| `MemoryError` / "Cannot allocate" in any app log | **none** |

**~190 MB of the 964 MB — about 20% — is Google's own agents**, not ours:
ops-agent 73 MB, osconfig 36 MB, fluent-bit 29 MB, ops wrapper 18 MB,
guest agents ~34 MB. Our entire trading stack peaks at 70 MB.

**The Pandas premise is wrong for this codebase.** `grep` across `src/`
finds **no import of pandas, numpy or polars**. `pandas` is in
`requirements.txt` for `yfinance` and `scripts/build_synthetic_proxies.py`;
the engine itself is stdlib + sqlite3.

### CPU — one real cost, bounded by design

2 shared vCPU (Xeon 2.20 GHz), load average **0.09**, `vmstat` steal time
**0** (no hypervisor throttling observed). The one measurable expense is
`underlying_router`'s cold start, which parses the last 100 bhavcopy
day-files (36 MB of CSV) through `bhavcopy_clerk.bars_for_many`:

    three cold runs, live VM: 22.6 s / 43.2 s / 43.3 s
    same work on the Mac:     ~2 s

Paid **once per process per day** (`_BARS_CACHE` is keyed symbol+day) and
bounded by `DAILY_BARS_DAYS = 130`, so it cannot grow past ~47 MB of CSV
however long the lake runs. Practical effect: the 09:15 session's first
cycle is delayed up to ~45 s. Not a correctness risk; it is the honest
measure of this box's single-core speed.

### Disk — the actually tight resource, and it is not ours

`/` is **81% used, 1.8 GB free**. The repo is 779 MB of that (venv 506 MB,
data 116 MB). The largest single reclaimable item is **888 MB of archived
systemd journals** (`journalctl --disk-usage`). Capping
`SystemMaxUse` in `/etc/systemd/journald.conf` and vacuuming once would
roughly halve disk pressure without touching anything we own. **NOT DONE**
— it is a host config change and was left for the owner to approve.

> **DONE 2026-08-11** (architect approved). Journals had grown to 933 MB by
> then. `journalctl --vacuum-size=200M` **freed 768 MB** — three ~95 MB
> archived files plus the rest — and `/etc/systemd/journald.conf` now caps
> `SystemMaxUse=200M`, `SystemMaxFileSize=50M`, `MaxRetentionSec=1month`
> (backup alongside it as `journald.conf.bak-<ts>`). Disk went **2.3 GB →
> 3.0 GB free (76% → 68%)**. Nothing inside `alpha_trading/` was touched:
> repo tree clean, `data/` still 118 MB, brain_map.db/journal.jsonl
> untouched, all three services active, and journald keeps logging (verified
> against live `alpha-trading` unit lines after the restart). This is
> **recurring-safe** — the cap means the growth cannot repeat, so it is a
> one-time fix and not a chore.

### Migration findings (recorded, then PARKED by owner decision 2026-08-08)

- **No IP allowlisting exists anywhere in our code.** We never send,
  register or pin an IP. Whether *Dhan* enforces IP allowlisting on API
  access **cannot be answered from this repo** and must be confirmed with
  the broker before any home-broadband move. It is not asserted here
  either way.
- **The real GCP coupling is the token path, not the IP.**
  `renew_token.fetch_gcp_secrets` pulls PIN/TOTP/API keys from GCP Secret
  Manager via the instance metadata server. Off GCP it **silently no-ops
  and falls back to `.env`** — so migration works technically, but it
  reverses decision #46, which deliberately keeps account-control
  credentials off the trading box.
- Secondary couplings: `edge_miner`'s `gcloud compute scp` pull lane,
  `firm_treasury.vm_push_file`, `scripts/push_token_to_vm.sh`. The
  Cloudflare tunnel is already dynamic-IP-safe and needs nothing.
- NSE (bhavcopy, corporate_events, deals_tracker) is verified to serve the
  GCP IP; a residential IP is untested against NSE's bot-blocking.

### The TickBytes tick-data subscription (Reddit, r/IndiaAlgoTrading)

Assessed against the repo's own README (`QuantDev-stack/TickBytes`), not
just the post. **It cannot replace our archiver:**

- Covers **6 indices** (NIFTY 50, BANKNIFTY, FINNIFTY, MIDCPNIFTY, SENSEX,
  BANKEX). **Individual stock options are not included** — confirmed
  absent from the repo's own documentation — so all five of our equity
  option underlyings would still need `chain_archiver` running.
- **EOD delivery (16:00–17:00 IST, private Telegram)**, so it cannot feed
  the live proposal path at all.
- It would **increase** this box's load, not reduce it: daily tick + 1-second
  parquet ingestion needs pandas/polars, which `src/` does not currently
  import at all. Our own archiver costs ~2 minutes and ~150 KB/day.
- Provenance is stated only as "recorded directly from raw exchange feeds";
  no licence or redistribution terms are documented, and pricing is not
  stated in the repo.

**Verdict: not a V1 infra fix. Possible V2 research input** — tick/1-second
history with L2 depth and 16 Greeks is exactly the class of data decision
#36 says we cannot reconstruct after the fact. Any adoption is a separate,
evidence-gated decision and a new ingestion pipeline, i.e. freeze-breaking.

---

## Issue 24 — reported P&L is ₹26,982.14 short of settled P&L, and the drawdown was zeroed by a deposit (2026-08-17, audit of the "portfolio vs tradebook" mismatch)

- **Symptom:** the account reports `realized_pnl` **₹18,628.04**, but the sum
  of `pnl_net` across all 27 released `margin_locks` is **₹45,610.18** — a
  gap of **₹26,982.14**. Separately, `peak_equity` (₹10,39,423.99) is not a
  high-water mark of trading: `drawdown_pct` reads 2.00% against a peak that
  a deposit set.
- **Root cause — TWO capital-layer events, both confirmed in `equity_curve`,
  neither an engine bug:**

  1. **2026-07-23 05:45:10 — the clean sheet.** `equity_curve` jumps
     `1,026,982.14 → 205,538.96` with peak reset to the same value:
     `starting_capital` was rewritten ₹10,00,000 → ₹2,00,000 and
     `realized_pnl` zeroed (the ₹2L clean sheet of the VM-native migration).
     `margin_locks` kept its full history; `account_state` did not. Split the
     27 released locks at that date and the arithmetic is exact to the paisa:

     | released | sum |
     |---|---|
     | before 2026-07-23 | **+26,982.14** ← the gap |
     | 2026-07-23 onward | **+18,628.04** ← reported realized |

     Neither writer of `account_state` — `release_margin` or
     `inject_capital` — can lower `realized_pnl`. This was a DB reseed, not
     code.

  2. **2026-08-07 16:41:19 — an ₹8L injection.** `equity_curve` jumps
     `239,423.99 → 1,039,423.99` and **drawdown 1.96% → 0.00%**, because
     `inject_capital` ratcheted `peak_equity` to the new equity. The ₹2L-era
     high-water mark (₹2,44,215.34, set 2026-07-25) was overwritten.

- **Trade-level reconciliation: CLEAN.** All 19 closed option trades have a
  matching lock with an identical `pnl_net`; zero mismatches. Journal real
  closed P&L 45,503.30 + the 1,550.00 of unlocked TCS rows = **47,053.30**;
  locks 45,610.18 − equity desk −1,443.12 = **47,053.30**. The equity desk's
  −1,443.12 IS inside reported realized (eqd locks settle into the same
  account). No trade is missing, mis-signed, or double-settled.

- **The orphan rows.** The 2026-07-06 TCS buy is logged **twice**, both rows
  `short_id: null`, `position_closed: false`, **no margin lock**, −₹775.00
  each. It predates the capital layer, so it sits in neither figure — and
  being duplicated, the journal double-counts −₹1,550 against one real trade.

- **What the numbers actually mean:** ₹10,18,628.04 equity is correct for the
  current era but is NOT lifetime performance. True paper P&L since inception
  ≈ **+₹45,610** (all settled locks), or ≈ +₹44,835 counting the orphan once.
  Since the clean sheet, realized peaked at +44,215.34 (07-25) and is now
  18,628.04 — a **57.9% giveback of accumulated profit**, driven entirely by
  six NIFTY 50 bear puts that died at the pre-expiry exit.

- **Resolution (2026-08-17, architect ruling — "funds will be infused or
  removed in real life too, so that shouldn't mess up the
  performance/drawdown metrics"):** cause 2 is FIXED in
  `src/portfolio_manager.inject_capital` — `peak_equity` is now TRANSLATED by
  the exact amount moved (`peak_new = peak_old + amount`) instead of ratcheted
  to the new equity, holding the absolute rupee distance `peak − equity`
  constant across any deposit or withdrawal. `max(..., new_equity)` survives
  only as an invariant guard. Six regression tests in
  `tests/test_margin_stress.py`.

  **Cause 1 is NOT fixed and must not be.** Backfilling the ₹26,982.14 and
  de-duping the TCS rows means rewriting settled capital-ledger history,
  which RULE 3 forbids; the clean sheet was also a deliberate decision, so
  "restoring" it may be wrong on purpose. The historical rows stand as
  written — this entry is the record of what they mean.

- **Follow-up for triage:** (a) does an armed risk-of-ruin halt survive its
  own recapitalisation? Rupee distance is preserved but PERCENT is diluted,
  so a large enough deposit drops the drawdown under the 10% threshold and
  disarms the halt (tested and documented, not hidden). That is a Dept 3
  ruling, not a code default. (b) any lifetime-performance figure quoted from
  `account_state` needs the pre-clean-sheet ₹26,982.14 added back by hand.

**Follow-up (a) CLOSED, same day.** Dept 3 ruling from the architect: *"Throwing
capital at a broken strategy does not fix the strategy."* A risk-of-ruin halt
means the market logic is failing, and a deposit is not evidence that it
stopped failing — so the halt now LATCHES (decision #92). Breaching the
threshold writes a `ruin_halt_latched` row to `account_events`;
`trading_halted` reads the latch rather than the live percentage, so dilution,
recovery, a new day and a restart all leave the brake on. Only
`python3 -m src.portfolio_manager --reset-halt --why "..." --yes` clears it,
and it re-arms instantly if the breach is still real. Verified before deploy:
the VM's `account_events` has never contained a single `risk_of_ruin_halt`
row, so nothing latches retroactively on this deploy. Follow-up (b) — adding
the pre-clean-sheet ₹26,982.14 back by hand to any lifetime figure — stays
open.

---

## Issue 25 — a suite run on the VM consumed a live supervision episode; the test was reading production state (2026-08-19, root-caused from the 08-17 deploy note)

- **Symptom:** during the Sequence-6 deploy smoke run (~11:0x IST 2026-08-17,
  market open), `tests/test_portfolio.py::test_pm_run_headless_silently_rejects_
  when_the_gate_says_no` failed at `assert len(logged) == 1 and len(notified) == 1`,
  then passed 5/5 in a row at the same commit, isolated and paired. Logged as a
  suspected hermeticity leak, unreproduced.
- **Root cause — CONFIRMED, deterministic.** The test read TWO pieces of live
  production state that only exist on the trading box:
  1. **`PAPER_AUTO_APPROVE=1`** from the VM's real environment, which flipped
     `run_headless` onto its auto-approve branch — a branch the test never
     intended to exercise and does not stub; and
  2. the real **`data/human_pulse.json`**, whose engagement tripwire was in a
     tripped-but-not-yet-alerted episode, so that branch fired an extra 🛑
     BRAIN UNSUPERVISED card through the stubbed notifier. `notified` was 2,
     not 1.

  Reproduced exactly on the Mac by exporting `PAPER_AUTO_APPROVE=1` and
  planting a tripped pulse file: `AssertionError: assert (1 == 1 and 2 == 1)`,
  with the second message being the unsupervised card.
- **The worse half.** `should_alert_once()` stamps `alerted_at` and — unlike
  `touch()` — carried **no pytest muzzle**. So the failing run WROTE to the
  live pulse file and consumed the owner's one-per-episode card, which is
  both why the next run was green (self-erasing failure) and a case of a test
  suppressing a real operational alert. Verified by A/B: pre-patch, the test
  left `"alerted_at": "2026-08-19T17:35:35"` on the planted file; post-patch
  the file is byte-identical after the run.
- **Resolution (2026-08-19):** (a) new `tests/conftest.py` — autouse fixtures
  clearing `PAPER_AUTO_APPROVE` and repointing `human_pulse.PULSE_PATH` at a
  per-test tmp file; (b) `should_alert_once()` gains the same decision-#43
  muzzle `touch()` already had (muzzled ⇒ returns False, no card, no write);
  (c) the test now stubs `paper_auto_approve_enabled` to state its own
  precondition, and the auto-approve branch it was hitting by accident gets
  two purpose-built hermetic tests — one for the normal auto path, one
  pinning the tripwire pause as the ONLY legitimate source of a second card.
- **Verification:** 10/10 green under the hostile env
  (`PAPER_AUTO_APPROVE=1` + tripped pulse) that reproduced the failure 1/1
  before the patch; live pulse file unmutated. Suite 2,120 green.
- **Follow-up:** `PAPER_AUTO_APPROVE` was the only ambient engine switch found.
  Any future one belongs in `conftest._AMBIENT_ENGINE_SWITCHES` on the same day
  it is introduced.

---

## Miner layer — first-pass corrections and DB purge (2026-08-19, architect directive, decision #93)

Not an incident: the miner's rails held (stratified nulls, BH q=0.15, support
floor 12, CANDIDATE status, promotion gated on 7 out-of-sample resolutions,
nothing wired to sizing or entry). What failed was legibility.

- **Verified before touching anything:** the 36 rows from the 2026-08-18 run
  carried **0 attached `shadow_trades`** and **0 non-CANDIDATE statuses**, so
  the purge destroyed no out-of-sample evidence. The script asserts both and
  refuses otherwise (RULE 4). Full rows dumped to
  `data/purged_candidates_20260818.json` on the VM (git-ignored) before the
  DELETE. `shadow_trades` (53 rows) untouched.
- **Collapse, measured on the live corpus** (read-only dry run, registered
  nothing): real **35 → 4** survivors, sim **1 → 1**. The four are exactly the
  four evidence cells the review identified (n=20/16/14/13), each now carrying
  the 3–5 nested sets it absorbed. No `ctx:season:month_*` tag appears in any
  survivor.
- **State for tonight's 20:20 IST pass:** `candidate_patterns` = 0,
  `daily_context` = 40 frames (depth gate OPEN), floors unchanged, cron line
  18 intact. VM at `11cc35a`.
- **Standing caveat, unchanged by any of this:** with 22 real transactions the
  four survivors are still in-sample descriptions of a corpus that is mostly
  one directional bet in one market regime. The n=20 cell still covers 91% of
  the corpus. Collapsing fixed the COUNT, not the sample size — none of these
  becomes evidence until the proving harness collects out-of-sample
  resolutions.

---

## Issue 26 — DhanHQ Data API subscription lapsed; the desk ran blind for three sessions with no dedicated page and a wrong label (2026-09-07 → 2026-09-10 11:43 IST, found in a critic's audit on 09-09)

- **Symptom:** every Dhan historical/quote call answered `DH-902 Invalid_Access`
  — "HTTP Status 451. User has not subscribed to Data APIs". Counted per day
  across `logs/*.log`: 09-07 **183**, 09-08 **180**, 09-09 **170**, 09-10 **180**
  (before 11:43). Consequences, all read off the VM on 09-09 ~09:50 IST:
  15-min sweep captured **0 / 2225** (09-07), **0 / 1691** (09-08), **0 / 178**
  (09-09 to 09:40); `darlings_daily` 0 / 120 on 09-07 and 09-08; `chain_archiver`
  **CA-BLACKOUT** (all 9 underlyings empty) on 09-07 and 09-08; every market-loop
  cycle "no market state this cycle"; 13 positions unmarked, CEO brief still
  printing a confident firm MTM with both unrealized legs at 0.
- **Root cause — CONFIRMED** from the VM with the live token:
  `GET /v2/profile` → `tokenValidity 10/09/2026 07:00` (auth fine) but
  `dataPlan: "Deactive"`, `dataValidity: "NA"`. The paid Data API plan had
  expired. Not a token problem: the 07:00 renewal succeeded every day.
- **A wrong turn on 09-09 worth recording:** the owner added funds to the
  trading account; `fundlimit` then showed `availabelBalance: 2000.0` while
  `dataPlan` stayed `Deactive`. A fresh token mint changed nothing. **Account
  funds and the Data API subscription are separate things** — the plan is
  bought on the Dhan web "Trading APIs / Data APIs" page.
- **Resolution (2026-09-10 ~11:43 IST, owner action, no code):** plan
  subscribed; profile now `dataPlan: "Active"`, `dataValidity: 2026-10-10
  11:43:39`. Verified through the system's own door, not a probe: the 11:45
  IST sweep captured **88 / 88, 0 failed**, and zero 451s after 11:43.
- **Code that was live:** `b743cd5` throughout (no deploy in the window).
- **Follow-ups (open):**
  (a) `ceo_brief` / ops sweep label DH-902 as "the authentication is not
  valid" — **wrong diagnosis**; it points the owner at the token, not the plan.
  (b) No dedicated red card for "N consecutive sessions with zero captures";
  the ops sweep buried it in 1,390 problem lines and
  `scripts/daily_health_and_queue.sh` printed `all_ok=True` every night because
  its canary only watches `macro_nightly`.
  (c) **Renewal date to diarise: 2026-10-10.** Nothing in the system knows it.
  (d) Isolated 451 hits on 06-26, 07-29, 07-30, 08-05 (4–24 per day) predate
  this lapse and are **unexplained** — not investigated here.
  (e) Side observation, not root-caused: the 09-08 20:30 ops card reported
  `data/sector_index_bars.json` **12.1 days stale** and self-disabled the
  sector bullish veto; the Mac shipped 7/7 artifacts at 09-09 07:19 and the
  local file was current to 09-08. The Mac had simply not been awake to ship.

---

## Issue 27 — the e2-micro hung under memory pressure in market hours; hard reset + 1 GB swap (2026-09-09, reset 15:10 IST; swap 2026-09-10 ~11:55 IST)

- **Symptom:** at 09:47 IST `free -m` read 132 MB free, swap 0. A read-only
  Dhan probe launched ~09:52 never returned; from ~09:55 every SSH attempt
  failed with "Connection timed out during banner exchange" (TCP port 22 still
  accepted connections). Serial console 09:55–10:04: `systemd-journald`
  "Under memory pressure, flushing caches" ×7, then killed by its watchdog,
  **restart counter 181**, restart timed out, "Failed to start
  systemd-journald.service". Cloud Monitoring: CPU ~**94%** flat from 10:05
  IST; the agent memory metric returned no series. Google's ops agent was
  logging "Exporting failed. Dropping data" in a loop.
- **What we do NOT know:** the exact trigger. Market-hour jobs
  (master_scheduler + 15-min tracker + 10:00 portfolio_report) and the probe
  overlapped; whether the probe was the last straw is unverified. No OOM-killer
  line appeared in the serial buffer (which only held 09:55 onward).
- **This supersedes the 2026-08-08 observation** ("the e2-micro is NOT
  memory-starved"). That snapshot was true off-market with 353 MB available;
  a journald restart counter of 181 says pressure had been recurring since,
  and on 09-09 it became a full hang.
- **Resolution:** (1) owner-approved `gcloud compute instances reset` at
  **15:10:32 IST** — back at 15:11, 4/4 services active, 31/31 cron lines, IP
  unchanged. The 09-09 market loop (09:10 job) died with the reset; it had been
  blind all day anyway (Issue 26). (2) **1 GB `/swapfile`** created 09-10
  ~11:55 IST, `mkswap`/`swapon`, persisted in `/etc/fstab`. Verified:
  `swapon --show` 1024M, `free` Swap 1023 MB. Disk went 70% → **81%** (1.9 GB
  free) — watch it.
- **Follow-ups:** the ops sweep already reports `mem_available_mb`; a card
  below ~100 MB would have named this a day earlier. Nothing built.

---

## Issue 28 — three NIFTY FIN SERVICE spreads sat 15 days past expiry, still "open", ₹73,845 of margin locked; the tracker has no wall-clock expiry backstop (found 2026-09-09, NOT fixed)

- **Facts (journal + `margin_locks`, read 09-09):** `3af8c6ce`
  (bull_call_spread, opened 08-06, ₹20,967 locked), `c03a52d4` (iron_condor,
  08-11, ₹19,728), `e38312e1` (bear_put_spread, 08-12, ₹33,150) — all expiry
  **2026-08-25**, all `outcome: null` on 09-09. The exposure gate (decision
  #68) cites each of them to refuse every new FIN SERVICE proposal, every
  cycle. Total unreleased locks on 09-09: 13 rows, ₹6,45,070.
- **Mechanism:** `plan_tracker._resolve_spread` walks daily bars and exits at
  `days_left <= 2`; with no bars it prints "no price data … will retry next
  run" and moves on. There is **no rule that says "expiry has passed, settle"**.
  The api-server journal since 09-07 shows that retry line **162×** for FIN
  SERVICE.
- **Unverified:** why they did not settle between 08-23 and 09-04, when Dhan
  was answering. The api journal for that window has rotated; the 07-29/07-30/
  08-05 451 hits on index ids (Issue 26 d) are a candidate, not a finding.
- **Follow-up:** Department 3 decision — an expiry-date backstop (settle at the
  last available close on or before expiry, named as such). Also watch whether
  the tracker now closes them itself with bars back (09-10 onward); if it does,
  the exit will be dated 08-23 and 17 days late.

---

## Observation — Stage-B maturity arithmetic: the 60-session clock counts declarations, not graded calls (2026-09-09)

Read from `logs/macro_regime_declarations.jsonl` (52 nights, 07-22 → 09-08)
and `macro_strategy_scores.jsonl` (9 rows, all resolved 08-18):

| Horizon / phase | Declarations | Strategies attached | Sessions to mature |
|---|---|---|---|
| shock P1 | 3 | 3 each | 10 — the only graded set (9 rows) |
| shock P2 | 8 | 3 each | 45 — first (08-11) matures ~mid-Oct |
| shock P3 | 41 | 34×3, 7×0 | 120 — ~Jan 2027 |
| slow_burn S1 / S2 | 52 | **0** | 120 / 300 — nothing to grade |

`stage_b_tracker` reports "35/60 sessions, ok"; at the 2026-10-13 target the
graded record will be **~9 calls from 3 declarations**, plus the P2 batch only
if it matures in time. The slow-burn horizon has never carried a strategy in
52 nights. Not a bug in the scorer (embargo logic is correct); a gap between
what the clock promises and what Dept 5 will have to rule on. Needs a decision.

---

## Issues 26 / 27 / 28 — Phase 1 operational hotfixes (2026-09-11, architect directive)

- **Issue 28, stuck FIN SERVICE spreads — CLEARED BY THE TRACKER ITSELF on
  2026-09-10 12:03–12:04 IST**, once bars returned after the plan renewal:
  `3af8c6ce` pre_expiry_exit dated 08-24 (₹-8,629.58), `c03a52d4` profit_take
  dated 08-21 (₹+2,803.53), `e38312e1` profit_take dated 08-18 (₹+14,604.63);
  all three `margin_locks` rows show `released_at` 2026-09-10 (read from the
  VM's `brain_map.db` + `journal.jsonl` on 09-11 17:56 IST). Exits are dated
  16–23 days late, exactly as the 09-10 block predicted. No open lock is past
  expiry as of 09-11.
- **Issue 28, the mechanism — FIXED** (`src/plan_tracker.py`, decision #95):
  wall-clock expiry backstop. Past expiry with no on-or-before-expiry exit,
  settle at intrinsic on the last close ≤ expiry; with no data at all, at the
  defined max loss after a 3-day grace; margin released either way, basis
  stamped on the outcome. A raising feed is now caught per entry.
  `tests/test_expiry_backstop.py` (11 tests) covers both paths and the
  unchanged 2-day rule.
- **Issue 26, wrong label + no page — FIXED** (`src/ceo_brief.py`,
  `src/ops_monitor.py`): DH-902 now reads "Data API subscription lapsed — a
  fresh token will NOT fix this"; any DH-9xx is a problem line and the
  auth/data-access subset is a 🔴 alarm above the card cap. Zero-capture
  blindness: ≥2 consecutive sessions in which every `intraday_15m.log` slot
  reports `captured: 0` is 🔴 (one session is ⚠️). Verified against the real
  log: 09-07/08/09 would have read 3 blind sessions; 09-03 (23 empty of 53
  slots) correctly does not.
- **Issue 27, no memory warning — FIXED** (`src/ops_monitor.py`):
  MemAvailable < 100 MB is 🔴 on the nightly card. VM read 09-11 17:5x IST:
  MemTotal 964 MB, MemAvailable 480 MB, swap 1 GB.
- `scripts/daily_health_and_queue.sh` now runs `src.ops_monitor --verdict`
  (stateless, log tails) so the daily command cannot say all_ok through an
  outage again.
- **First live `--verdict` on the VM (09-11 ~18:20 IST) read a FALSE RED:** 735
  DH-902 lines from the outage were still inside the 512 KB log tails a day
  after the renewal. Fixed the same hour (`dbb23a1` → follow-up): the verdict
  now counts auth codes only in what each log wrote after the nightly sweep's
  stored offset; re-run on the VM after the fix is recorded in HANDOVER.
- **Unverified / not done:** the alarms have not yet fired on a real outage;
  the first live check is tonight's 20:30 card. `tests/test_darling_shadow.py::
  test_run_darling_cycle_resolves_forces_then_proposes_offline` fails on HEAD
  before this change (calendar-dependent: `time_stop` now precedes
  `strong_sell_tier`), and `tests/test_options_spreads.py` leaks tracker seams
  into `tests/test_intraday_exit.py` when run in that order (RULE 6); both
  pre-existing, both left for a separate hygiene fix.

---

## Observation — the ₹6,213 realized drop between 09-11 and 09-15 was one equity-desk stop-out, SUPREMEIND, settled 09-15 11:20 IST (post-mortem 2026-09-15, architect request)

- **The trade (VM `equity_shadow_journal.jsonl` + `margin_locks`):** `eqd:b8de8cfa`
  SUPREMEIND.NS, darling_buy on a `weak_buy` tier (valuation 43), entered
  2026-09-03 09:42 IST at ₹3,546.40 (`fill_basis: live`, sizing ×0.995),
  28 shares, ₹99,299.20 locked, stop ₹3,366.76, target ₹3,905.68, 45-day time
  stop. Exit 2026-09-15 11:20:52 IST at **₹3,350.00**, `reason: stop_loss`,
  autopsy "Buy-zone defense failed: price broke the ATR stop below the zone
  (cheap got cheaper)", R −1.09, held 12 days. `pnl_net` **−₹6,212.94**
  (gross 28 × (3,350.00 − 3,546.40) = −₹5,499.20; the remaining −₹713.74 is
  delivery frictions + tier slippage both sides). `realized_pnl` moved
  42,496.70 → 36,283.76 on that release; equity_curve 09-15 11:21 shows
  drawdown 0.80% from the ₹10,44,673.98 peak.
- **Not 09-12 → 09-14.** No journal or lock row settled on those dates; the
  drop is dated 09-15 11:21 IST. The other release in the window is
  `eqd:66b55d93` DIXON.NS on 09-11 09:20 (−₹2,177.28, `strong_sell_tier`,
  R −0.3), already inside the 09-11 figure.
- **What is worth noticing:** the exit printed ₹16.76 *through* the stop
  (3,350 vs 3,366.76) — the stop was seen on a 15-minute sweep, not at the
  cross. `master_scheduler.log` carries 50 "provider returned no price — rate
  limit or empty envelope" lines for SUPREMEIND out of 52 mentions in the
  window, so the position was **unmarked on most sweeps** in its last
  sessions; whether the stop was crossed earlier than 09-15 11:20 is
  **unverified** (no bar-level check done). A handful of the tail lines read
  `no_security_id — not in the darling id map` — timing relative to the
  exit not established.
- **Follow-up (not done):** Dept-3 question whether a desk position that
  cannot be marked for N consecutive sweeps should be flagged on the EOD
  card (it is a named skip on stderr today, RULE 7 abstention, but not a
  card); and the quote-failure rate for darling ids under the 1 req/s
  throttle.

---

## Issue 29 — the suite ran 24 minutes instead of 4: five tests were dialling Dhan and Gemini for real, invisible until the Mac's network stalled (2026-09-16, found during the home-node port; FIXED)

- **Symptom:** the full suite took 1,419 s then 1,474 s (baseline ~220 s).
  `--durations` named `test_daily_context::test_sleep_phase_runs_task_g`
  506 s, `test_pnl_card::test_gateway_pnl_endpoint` 490 s, two
  `test_intraday_exit` tests 146 s each, the sleep-phase / edge-decay
  tests ~22 s each. CPU time 1.4 s per 500 s test — pure waiting.
- **Root cause (verified with `faulthandler_timeout` stack dumps):**
  `sleep_phase` Task J → `h4_shadow.run_shadow_pass(conn=…)` →
  `_default_bars_fn` → `dhan_client.get_daily_ohlc` → a LIVE
  `requests.post` to api.dhan.co blocked in `create_connection`; and the
  tracker's resolution path → `analyst.generate_post_mortem` → a LIVE
  Gemini call that answered in 146 s (measured directly; 0.34 s for the
  same test with the key blanked). Both doors had been reached from tests
  for weeks; Dhan's fast DH-901 refusal and Gemini's ~2 s reply had hidden
  it. The h4 muzzle only covered the "no conn injected" case, and
  sleep_phase always injects a conn.
- **Fix (`dbb… → 5550555` follow-up commit):** the muzzle now sits at the
  ONE market-data door — `dhan_client._get_client` returns None under
  `PYTEST_CURRENT_TEST` (escape hatch `ALPHA_ALLOW_SDK_CLIENT_IN_TESTS`,
  used by the one rebuild test that also fakes the SDK module);
  `analyst.generate_post_mortem` returns None under pytest;
  `h4_shadow` skips `muzzled_under_pytest` when `bars_fn` is the live
  default. Tests: `tests/test_rule6_muzzles.py`, `tests/test_analyst_muzzle.py`.
  Full suite now **57 s, 2,216 passed** (1 pre-existing calendar failure).
- **Unverified:** why the Mac's TCP connects to Dhan and Google were slow
  tonight (IPv6 path? ISP?) — the same night the sync's gcloud scp timed
  out. Nothing on the VM was affected.

## Issue 30 — `eqd:3fedfeeb` (TCS.NS, ₹98,376.60) has been locked since 2026-08-13 for a desk position whose EXIT event is in the equity journal; the lock was never released (found 2026-09-19 by the first LIVE_TRADE_BOOK render on the VM; NOT fixed)

- **Verified:** on the VM at `61ce6a7`, `margin_locks` holds 13 open rows
  (10 options short_ids + 3 `eqd:`); the equity event stream pairs
  `3fedfeeb` as entry (PAPER_CAPITAL, funded, lock_ref `eqd:3fedfeeb`) AND
  exit, while `255781d3` (PANAMAPET) and `618b7691` (DABUR) are open. So the
  account's "margin locked" ₹622,970 overstates the live book by ₹98,377
  and available cash is understated by the same amount. The other 10
  options locks match the 10 open journal spreads exactly.
- **Not verified:** which path exited TCS without settling — the
  proposer's own resolver vs the desk's live cycle (`settle_exit`) — and
  whether `desk_state.realized` (−₹12,237) is missing that trade's P&L.
  `python3 -m src.equity_desk --sweep` is the documented reconciler for
  `eqd:` orphans; NOT run — it moves money in the ledger and is the
  owner's call (Rule 4 / #79 no-retro-funding discipline).
- **Detection now permanent:** the trade book renders a "⚠️ Locks without
  an open position" section whenever an open lock has no open row
  (`tests/test_markdown_ledger.py::test_orphan_locks_are_surfaced_not_hidden`).

### Issue 30 — RESOLVED 2026-09-19 14:15 IST (owner-directed sweep on the VM)

- **Verified:** `data/brain_map.db` backed up on the VM as
  `brain_map.db.pre_issue30_20260919_*`; `equity_desk.sweep_orphan_locks()`
  re-drove the real settlement for `eqd:3fedfeeb` from the recorded exit
  (TCS.NS, 42 sh, stop_loss at ₹2,198.20 on 2026-09-10 12:21 IST):
  **pnl_net −₹6,471.27** (incl. ₹190.70 tier slippage + delivery frictions),
  lock released 14:15:58, ₹98,376.60 freed. Firm: realized ₹95,901.49 →
  ₹89,430.22, equity ₹10,89,430.22, locked ₹6,22,970.30 → ₹5,24,593.70,
  available ₹4,72,931.19 → ₹5,64,836.52, drawdown 0.00% → 0.59% (peak
  unchanged ₹10,95,901.49), open locks 13 → 12. Desk: realized −₹12,237.09
  → −₹18,708.36, open locks 3 → 2. The trade book re-rendered on the VM
  with the ⚠️ orphan section gone and was pulled to the Mac.
- **Root cause still not verified:** why the 09-10 exit did not settle at
  the time (which resolver path logged it). One occurrence; the book now
  surfaces any recurrence the same day.

### Issue 30 — ROOT CAUSE FOUND and FIXED (2026-09-19, later)

- **Verified on the VM's ledgers:** of the 11 funded darling exits ever
  logged, 10 (WAAREERTL, WABAG, SUPREMEIND ×2, FIEMIND, CIEINDIA,
  BALAMINES, FINEORG, DIXON, LTF — none in `SECURITY_ID_MAP`) settled
  within one minute of their exit event. The ONE name that is in
  `SECURITY_ID_MAP` (TCS.NS) never settled. DABUR.NS — open, funded, also
  in the map — would have hit the same bug on exit.
- **Mechanism:** `master_scheduler._shadow_cycle_fn` runs the block-shadow
  leg (`equity_shadow_proposer.run_cycle`) BEFORE the darling desk leg.
  `run_cycle` → `track_open_shadows` walks EVERY open position in the
  shared event stream (`kg.open_positions` has no setup filter) with
  `dhan_client.get_live_price`, which answers only for `SECURITY_ID_MAP`
  names. For a map-name darling it logs the exit itself — correctly stamped
  `PAPER_CAPITAL`, but with no `settle_fn` — and `run_darling_live_cycle`,
  one call later, finds nothing open and settles nothing. For every
  non-map darling `get_live_price` returns None, the block leg skips it,
  and the desk leg (quoting via `darling_ids.json`) exits AND settles.
  Nothing was logged either way: settlement success never prints.
- **Fix (`src/equity_desk.py`, this commit):** `run_darling_live_cycle`
  ends its settlement stage with `sweep_orphan_locks(ledger_path, conn)` —
  idempotent, ledger-driven — so an exit logged by any leg releases its
  lock within the same 60-second cycle. Regression test:
  `tests/test_equity_desk.py::test_live_cycle_settles_an_exit_the_block_leg_logged_first`.
  Suite 2,264 passed (1 pre-existing calendar failure).
- **Not changed (deliberately):** the block leg still resolves map-name
  darlings itself — its exit rows are honest (mode rides the entry) and
  narrowing its universe would change exit timing for those names; the
  sweep closes the money gap without touching exit semantics.

## Issue 31 — the 50% options stop (#103) settled four open spreads RETROACTIVELY on its first tracker run, booking −₹31,486.69 with exit dates up to five weeks in the past; neither evening card showed them (found 2026-09-21 evening while fixing card telemetry; NOT fixed — owner decision needed)

- **Verified on the VM (`data/journal.jsonl` + `brain_map.db`, read-only, 2026-09-21 ~21:45 IST):**
  four EXIT tickets, all `PAPER_10L`, all `FILLED`, issued 13:06:31–13:06:40 IST
  on 09-21 — the first `plan_tracker` run after the 12:06 deploy of #102/#103:

  | short_id | underlying | structure | resolution | outcome `exit_date` | net P&L | venue slippage |
  |---|---|---|---|---|---|---|
  | `f8356c9c` | TCS.NS | iron_condor | stop_loss | **2026-08-17** | −8,180.93 | 180.00 |
  | `bd73554d` | NIFTY BANK | iron_condor | stop_loss | **2026-09-09** | −10,341.80 | 167.40 |
  | `efe1681e` | HDFCBANK.NS | bear_put_spread | stop_loss | **2026-09-15** | −5,001.79 | 6.50 |
  | `54365ef1` | NIFTY MID SELECT | iron_condor | stop_loss | **2026-09-15** | −7,962.17 | 168.00 |

  Account effect matches: realized ₹89,430.22 at 12:06 → ₹57,944 on the 16:30
  brief; open locks 14 → 10.
- **Mechanism (read from `src/plan_tracker._resolve_spread`):** the resolver
  walks EVERY daily bar since the entry date and returns on the first bar
  where a trigger is true. A rule added today is therefore evaluated against
  bars from before it existed; each of these four had a historical close at
  or past half its max loss, so each settled at THAT bar's modeled mark and
  carries THAT bar's date. Whether any had since recovered was not checked
  here — unknown.
- **Why the cards were blind:** `eod_summary.build_eod_card` and
  `ceo_brief.collect_risk` both define "closed today" as
  `outcome.exit_date == today`. All four exit dates are in the past, so the
  15:45 EOD card said `Resolved Today: None` and the 16:30 brief said
  "Nothing closed today" on a day that booked −₹31.5k. The outcome row has no
  wall-clock settlement timestamp; the only record of WHEN it settled is the
  EXIT ticket's `issued_at`.
- **What worked:** the OMS exit door itself (#103) — four EXIT tickets, venue
  fills, slippage booked on the outcome. First live observation of it.
- **Not touched:** the outcomes are in the append-only journal and stay as
  written (RULE 3). No code change made for this issue.
- **Open questions for the owner/architect:** (1) is a backdated stop-out the
  intended reading of #103, or should a newly introduced exit rule only judge
  bars from its own effective date? (2) should the cards key "closed today"
  on settlement time rather than `exit_date`? Until (2) is answered, any
  future backdated resolution is invisible on Discord the same way.

### Issue 31 — RULING + REVERSAL (2026-09-23, architect mandate, decision #105)

- **Ruling:** "we already have a hard ₹10k risk cap per trade — that is the
  maximum loss; reverse the 50% stop completely like it was never introduced,
  and reverse any trades that were cut due to this flawed rule."
- **Code (VM at `d6fd519`, deployed 09-23):** `OPTION_STOP_LOSS_FRACTION`,
  `spread_stop_hit` gone; the #104 thesis stop built earlier the same day is
  withdrawn too (also a mid-trade stop). Resolvers are back to
  profit_take → pre_expiry_exit. Cards now count "closed today" by
  `outcome.settled_at` (cash settlement), and print Net Equity.
- **A fifth trade was cut before the reversal landed:** `2ff3443a` NIFTY BANK
  bear_put_spread, stop_loss at the 09-22 close, −₹5,058.40, EXIT ticket
  `tkt:78cbd9bd1e3c5e`. Total cut by the rule: **−₹36,545.09** across five
  trades (the four in the table above + this one).
- **Restore tool:** `scripts/restore_issue31_trades.py`. Dry run on the VM
  09-23 ~12:0x IST verified all five refs (resolution `stop_loss`, lock
  released, lock pnl == journal pnl): realized ₹52,206.54 → ₹88,751.63 after
  restore. (₹89,430.22 was the pre-#103 figure; the ₹678.59 gap is the two
  legitimate ICICIBANK pre-expiry exits of 09-22, +3,468.34 / −4,146.93, which
  are NOT part of this reversal.)
- **Execution status: see HANDOVER 09-23 — the agent's session could not run
  the mutating step; the owner runs it by hand.** Until it runs, the five
  trades are still closed in the journal and the DB.

### Issue 31 — RESTORE EXECUTED (2026-09-23 20:31 IST, owner-run; CLOSED)

- `scripts/restore_issue31_trades.py` run by the owner from the Mac. Verified
  on the VM afterwards (read-only): five locks re-locked (`released_at`
  NULL), realized 52,206.54 → 88,751.63, equity ₹10,88,751.63, open locks
  15 → 20, five `issue31_restore` account_events, five voided outcomes
  archived, journal line count unchanged (64), backups
  `data/*.bak-issue31-20260923-203107`.
- Preview of the next tracker run over the five: HDFCBANK `efe1681e` settles
  `pre_expiry_exit` (09-22 bar, expiry-week rule); NIFTY MID SELECT
  `54365ef1` settles `profit_take` (09-21 bar) — a WIN on the day the stop
  had booked it as −₹7,962. The other three stay open.
- Still not touched: five FILLED EXIT tickets in `trade_tickets`; five
  `outcomes` rows (overwritten by the real resolution on upsert).

## Issue 32 — the React desk showed SAMPLE data, not the ledger, from its 09-24 launch until 2026-09-25 11:22 IST (found by the owner on mobile: "why are we starting at 10,49,000, are the dates real"; FIXED)

- **Observed (verified 2026-09-25):** `frontend/src/lib/api.ts` had
  `USE_MOCK = VITE_USE_MOCK !== "false"` (mock ON unless the build said
  otherwise) and `scripts/dashboard_box/ship_ui.sh` never set the flag. The
  shipped bundle therefore rendered the built-in sample treasury: its curve
  starts at ₹10,49,780 on 2025-10-02 (seeded random walk, 60 points 8,700
  minutes apart, anchored to end at ₹10,85,400) — a date before the system
  existed. The box's nginx log held 9 `GET /api/treasury` requests in total,
  all from command-line curls; the browser desk had never called the bridge.
- **Why it was missed:** the 09-24 parity audit verified the BRIDGE payloads
  field by field (they were and are correct) — not the rendered UI. The
  sample numbers were close enough to the real ones (₹10.85L equity, 8.5%)
  to pass a glance.
- **Fix:** mock is now opt-in (`VITE_USE_MOCK === "true"`); a build that
  forgets a flag falls back to real data. Re-shipped 11:22 IST; verified in
  a browser that the desk now issues `/api/freshness`, `/api/treasury`,
  `/api/open-trades`, `/api/recon/latest` (401 on a deliberately wrong key,
  which cleared the key and returned to the gate). The real curve with the
  real key was NOT viewed by the agent (credential entry is the owner's).
- **Still true of the REAL curve (not fixed, owner to decide):** it is the
  raw `equity_curve` table from 2026-07-10 — it includes the 07-21 clean
  sheet to ₹2L (drop to ₹2.05L on 07-23) and the 08-07 ₹8L injection (jump
  to ₹10.39L), which are pool changes, not trading; the X axis spaces points
  by ROW, not by time (seven 07-15 settlements get as much width as a
  two-week gap); the two pre-Issue-16 points (07-10, 07-15) were stamped in
  UTC and are labelled IST, so they read 5h30 early.

## Issue 33 — auto-approve has been PAUSED since 2026-09-23 by the human-pulse tripwire; 15 proposals sit in `pending_approval` holding ₹6.1L of PAPER_10L margin and all of PAPER_2L's (found 2026-09-25 while adding unrealized P&L to the desk; NOT fixed — owner action)

- **Observed (verified 2026-09-25 ~11:50 IST, VM + mirror):** on the VM
  `PAPER_AUTO_APPROVE=1` is set, and `human_pulse.auto_approve_tripped()`
  returns **True** (`DEFAULT_UNSUPERVISED_TRADING_DAYS = 3`). Every proposal
  since 09-23 09:17 journaled as `pending_approval`: 15 entries (ICICIBANK ×4,
  NIFTY BANK ×4, NIFTY MID SELECT ×3, TCS ×3, HDFCBANK, INFY). Each still
  holds its PAPER_10L `margin_locks` row (locked at proposal time by
  `gate_headless_entry`) — ₹6.1L of the ₹10.71L locked; PAPER_10L liquid cash
  ₹13,460. PAPER_2L's 7 locks are ALL on these pending refs (₹1,98,769), so
  its 10 refusals are margin exhaustion caused by trades that never entered.
- **Consequence:** no new trade has entered since 09-22; the 09-23→ entries'
  outcomes are tracked hypothetically only; margin that should be free is
  frozen; the PAPER_2L / PAPER_2L_ROT A/B (#115) cannot produce data while
  2L's whole pool is held by pending entries.
- **By design, partly:** the tripwire (Phase 3 §6.6) is meant to stop
  unattended autonomy; any human approve/reject re-arms it. **Not by
  design, as far as found:** a pending entry holding margin indefinitely —
  nothing expires or releases a stale pending lock. Owner ruling needed.
- **Not verified:** whether the 🛑 "BRAIN UNSUPERVISED" card reached Discord
  (it fires once per pause episode).

- **Issue 32 correction (2026-09-25, later the same day):** the "two
  pre-Issue-16 points (07-10, 07-15) were stamped in UTC and read 5h30 early"
  line above was an INFERENCE, not a verified fact, and it is WRONG. Verified
  on the VM: `timedatectl` = Asia/Kolkata, and the July rows line up with IST
  market hours (margin locks at 09:30 / 11:30 / 13:30 IST on 07-10; settlements
  at 05:4x IST, the same slot as every later month). No shift is applied
  (decision #117).

## Issue 34 — the 09-25 owner approval of 14 stale pendings stamped PAPER_2L "rejected" on 7 trades PAPER_2L actually holds (the #102 re-judge bug, fixed in #115 but not yet on the VM; NOT repaired)

- **Context (verified 2026-09-25 12:04–12:07 IST, VM):** auto-approve had been
  paused since 09-23 (Issue 33). The owner approved `5268120c` via `/pending`
  at 12:04 (pulse re-armed), then, asked about the 14 remaining stale
  pendings, chose "approve all 14" in chat; the agent ran
  `decide_pending(..., approve=True, human=True)` for each with a `why` naming
  the stale entry premiums. All 14 → `approved`; 0 pending left; 16 PAPER_10L
  entry tickets issued today. PAPER_10L liquid cash is unchanged (₹13,460):
  approval converts pending locks to open trades, it frees nothing.
- **The defect:** `evaluate_shadow_accounts` re-sized PAPER_2L on liquid cash
  that already excluded each entry's own lock (₹1,231 liquid) → every 2L
  verdict became `rejected: sizing refused`, although 7 of these refs
  (5954b6c0, 749f6b80, b31cb65e, ba41496d, bf9068f3, dad0e035, fed6ad2e) have
  ACTIVE `paper_margin_locks` rows (₹1,98,769). No 2L entry ticket was issued;
  at exit `_execute_paper_exit` will issue no 2L exit ticket (verdict not
  approved), but `release_shadow_locks` WILL settle the 2L locks with scaled
  P&L — so 2L equity moves for trades its journal verdict says it refused.
- **Fix status:** the code fix (active lock honoured before re-sizing) is in
  commit c79c4c9 (#115), pushed, NOT yet pulled on the VM. The 7 journal
  verdicts are NOT repaired — a one-off repair needs an owner go-ahead.

## Issue 35 — the Oracle dashboard box swap-thrashed twice on 2026-09-25: the `dnf-makecache` timer (FIXED)

- **Observed (verified from the box's journal after the persistent journal
  was turned on):** 15:20 sshd "MaxStartups throttling" (the box accepting
  TCP but not completing logins); the VM's mirror push failed every 15 min
  from 15:00 to 16:45 (last OK 14:45); 16:49:29 the kernel OOM killer killed
  `dnf` (task_memcg `dnf-makecache.service`, anon-rss 336 MB, total-vm 3.1 GB)
  on a 498 MB box. The same symptom froze the box at ~11:56 (owner console
  reboot, back 12:18) — no journal survived that boot, so its cause is
  inferred, not verified.
- **Fix (12:3x and 18:3x IST):** `dnf-makecache.timer` disabled; PCP
  collectors disabled (~58 MB); persistent journal on; all three written into
  `scripts/dashboard_box/setup.sh`. Mirror pushed by hand 18:29 (OK). Package
  metadata now refreshes only when someone runs dnf by hand (swap first).

- **Issue 34 — FIXED 2026-09-28 22:26 IST (VM at 0b6934f).** By the time the
  repair ran, 2 of the 7 (749f6b80, bf9068f3 — both ICICIBANK) had already
  SETTLED on 09-25 15:28 via `ratchet_hit`, P&L ₹3,338.60 + ₹3,357.58 booked
  to PAPER_2L through `release_shadow_locks` (2L realized_pnl = ₹6,696.18,
  matches) — exactly the "2L equity moves for trades its verdict says it
  refused" case. `scripts/repair_issue34_2l_verdicts.py --yes` (dry-run
  first, output identical to the plan) set all 7 verdicts to `approved` at the
  lock's own lots/margin, archived the wrong verdict under `repaired_from`,
  wrote 7 `issue34_repair` rows to `paper_account_events`, backup
  `data/journal.jsonl.bak-issue34-20260928-222611`. Second plan = 0 remaining;
  9/9 PAPER_2L-held rows now read `approved`. NOT repaired, by design: no
  PAPER_2L entry ticket exists for the 7 and no 2L exit ticket for the 2
  settled (append-only OMS; recon shows them as "underlying n/a" for that
  reason). Recon run 22:26:17 → PARITY (broker reachable, 0 positions,
  0 holdings, 26 paper rows, 0 mismatches); mirror pushed 22:26:22.

## Issue 36 — `test_darling_shadow::test_run_darling_cycle_resolves_forces_then_proposes_offline` was a wall-clock time bomb, not a #107 regression (found 2026-09-29, FIXED 2026-09-30)

- **Symptom:** HCLTECH.NS resolved `time_stop` instead of `strong_sell_tier`;
  listed as "1 failed (known)" in every HANDOVER suite line since at least
  09-24 and it blocked `wrap_session.sh`'s gate.
- **Cause (verified in code):** the test passed `as_of="2026-07-20"` but no
  `now`. `track_open_shadows` dates the time stop from `now` (wall clock by
  default) and runs BEFORE `force_exit_strong_sell` inside
  `run_darling_cycle`. The fixture's shadows open 2026-07-15 with the darling
  45-day time stop, so from **2026-08-29** (07-15 + 45 days, computed; no run
  on that date was inspected) the time stop pre-empted the Strong-Sell exit.
- **Not a #107 regression:** the 45-day stop and the exit ordering date from
  `facd767` (2026-07-20). #107 (`82d1460`) only added the ATR-trail branch for
  desk-FUNDED positions; the fixture's shadows carry no `funding`, so that
  branch never runs. The code's behaviour is intended and was not changed.
- **Record correction:** the 09-11 entry above called it calendar-dependent
  (correct); HANDOVER 09-29 said "deterministic, not calendar" (wrong).
- **Fix:** the test pins `now=2026-07-20 18:00 IST`; the assertion is
  unchanged; the docstring explains the leak. Main-checkout suite before the
  fix: 2,423 passed / 1 failed (this test only).
- **Latent RULE 6 issue, NOT fixed:** in a fresh worktree (no gitignored
  `data/`) six more tests fail because they read real production files:
  `test_chain_archiver::test_a_clean_day_stays_silent_on_the_ops_card`
  (`data/fo_liquidity.json`), `test_intraday_exit::
  test_live_quote_names_its_failure_instead_of_swallowing_it`
  (`data/darling_ids.json`), and four in `test_strategy_registry.py`
  (`data/macro_templates.json`; two of them still failed with that file
  present, consistent with also reading the `data/lake/macro` lake — not
  confirmed). They pass on the owner's Mac only because those files exist
  there. A worktree or CI box sees a red suite; the Mac's result depends on
  whatever those files hold today.

### Issue 36 — the six data-dependent tests FIXED (2026-09-30)

- **`test_strategy_registry.py` (4 tests):** the builder tests now run over
  a synthetic macro lake (NIFTY + every sector as seeded random walks, six
  shock episodes in one archetype). The two `declare()` tests stub the two
  featurizer seams, as `test_macro_regime.py` does, so the shock horizon
  DECLARES. Before, whether any horizon declared depended on the real lake
  that night, so the strategy-slice assertions could pass without running.
  Tightened: every shock phase must have a cell, a missing archetype is
  exactly `no_cell`, and the slice status is exactly `ok` / `unavailable`.
  `test_build_on_real_templates_is_well_formed` is renamed
  `test_build_is_well_formed_on_a_synthetic_lake`.
- **`test_chain_archiver.py`:** an autouse fixture points `FO_PATH` and
  `IDS_PATH` at absent temp files for the whole file. The other `run()` tests
  had also been reading the real files and resolving real tier-1 and MCX
  names into the muzzled Dhan door. The clean-day test now builds a clean
  night from fixtures (core nine + one tier-1 name + one MCX commodity, all
  answering) and asserts all three are clean.
- **`test_intraday_exit.py::test_live_quote_names_its_failure…`:** writes its
  own fresh id map. On the Mac the real one would also have broken the test
  14 days (`IDS_MAX_AGE_DAYS`) after the last Mac rebuild of
  `darling_ids.json`.
- **Verified:** in the worktree with no `data/`, the full suite is 2,424
  passed, 0 failed. An `open()` audit hook over the full suite recorded no
  path under `data/` or `logs/` from these three files.

## Issue 37 — the test suite WRITES into the repo's real `data/` and `logs/`; on the Mac that is the owner's working data (found 2026-09-30 by the Issue 36 audit; NOT fixed)

- **How found:** a pytest plugin with a `sys.addaudithook` on `open()`, run
  over the full suite in a worktree, logging write-mode opens under
  `<repo>/data` and `<repo>/logs` per test.
- **Writers (8 files, 18 tests):** `test_rss_ingester` (3, append
  `data/rss_signals.jsonl`), `test_notifier` (5, `logs/.discord_budget.json`),
  `test_macro_nightly` (3, `data/strategy_scoreboard.json` via `.tmp`),
  `test_scrip_master` (2, append `logs/scrip_master.jsonl`),
  `test_deals_tracker::test_run_writes_snapshot_that_load_deals_reads_back`
  (a partition under `data/lake/deals_census/`), `test_ceo_brief::
  test_dry_run_sends_nothing` (`logs/.ceo_brief_state.json`),
  `test_recon_engine` (1, `data/.dhan_throttle`), `test_profit_ratchet`
  (2, `data/journal.lock`).
- **Seen in the Mac main checkout after the two suite runs on the morning
  of 09-30 (all six files modified 08:46–08:47):**
  `data/lake/deals_census/date=2026-09-30/part.jsonl.gz` is a one-row census
  (1 ticker, 1 buy leg), consistent with that test's single LT fixture row,
  although the test's own comment says "temp paths only".
  `data/rss_signals.jsonl` ends with fixture rows (links `https://mc/1`,
  `https://mc/2`, ts 2026-07-15). `logs/.discord_budget.json` reads
  `{"date": "2026-09-30", "sent": 10}`; how much of that count is real sends
  was not checked, nor whether the Mac sends cards through that budget.
- **Reads are wider:** 159 tests in 45 files open some path under `data/` or
  `logs/` (same audit, any mode). All pass with the files absent, so they
  degrade to honest absence, but on the Mac they read the owner's copies
  and their result can depend on them. Not triaged one by one.
- **Not affected:** the append-only `logs/macro_regime_declarations.jsonl`
  and `logs/macro_strategy_scores.jsonl` were only READ by tests.
- **Nothing was cleaned up.** Removing fixture rows from the real files is an
  owner decision. Until this is fixed, every Mac suite run (including
  `wrap_session.sh`'s gate) repeats these writes.

### Issue 37 — test side FIXED: a production write guard (2026-09-30); Mac data cleanup NOT done

- **Guard (`tests/conftest.py`, commits `6c6c4aa`, `a8b6971`):** a
  process-wide `sys.addaudithook` refuses, before it reaches the disk, any
  write-mode `open`/`os.open`, `os.remove`/`rename`/`replace`/`rmdir`,
  `shutil.rmtree`, `os.truncate` or `sqlite3.connect` (except `mode=ro` URIs)
  aimed at `<repo>/data` or `<repo>/logs`. An autouse fixture fails the test
  that caused a refusal, even when fail-open code swallowed the exception.
  Self-test: `tests/test_prod_write_guard.py` (5 tests). Reads are not blocked.
- **What it found, beyond the `open()` audit above:** switched on in a clean
  worktree it failed 129 tests. 77 tests in 26 files opened the real
  `data/brain_map.db` through `brain_map.connect()`'s default path. The rest
  were the 18 writers listed above. Its first run on the Mac found 23 more
  in 7 files, appending to `logs/sizing_adjustments.jsonl`. That writer
  (`adaptive_sizing.record`) reads the ledger as de-dup memory, so it only
  fired where the file already existed.
- **Fixes:** per-test tmp files via conftest for the brain map DB (both
  `brain_map` and `eod_summary` defaults), the Discord budget, the Dhan
  throttle slot and the sizing ledger. Autouse tmp paths in
  `test_rss_ingester` and `test_scrip_master`. `lake_root` in
  `test_deals_tracker`. A stubbed scorer stage in 3 `test_macro_nightly`
  tests: they had been running the REAL forward scorer against the real
  scores ledger. `journal.DATA_DIR` in 2 `test_profit_ratchet` tests. A tmp
  sweep offset in the CEO-brief dry-run test. No assertion was loosened.
- **Guard false positive, fixed before commit:** tempfile cleanup removes a
  temp dir's `logs/` child by a relative name plus `dir_fd`. The guard
  skips relative paths anchored to a `dir_fd`.
- **Verified:** clean worktree (no `data/`, no `logs/`): 2,429 passed and
  no file created. Mac main checkout at `a8b6971`: 2,429 passed. A mtime and
  size snapshot of every file under `data/` and `logs/` showed no file
  changed by the test process. Six files did change during that run
  (`darlings_valuation.json`, `fo_liquidity.json`,
  `sector_index_bars.json`, `fo_bhavcopy.log`, `mac_auto_sync*.log`). The
  owner's `com.aditrader.sync` LaunchAgent was running at the time and its
  log shows it wrote them.
- **INCIDENT, caused by the agent (2026-09-30 19:41:54–19:42:22 IST):** a
  parallel session had committed `8384894` to `main`, so the fast-forward of
  the main checkout failed. The agent's chained command still ran the full
  suite there on the PRE-GUARD code. That run wrote:
  `logs/macro_strategy_scores.jsonl` 907 → 1,815 bytes, i.e. three new lines
  (declaration 2026-08-04, resolved_on 2026-09-30, A1 P1_shock:
  long_energy_oil, long_pharma, half_tilt_pharma) in an append-only ledger.
  It drained `logs/discord_digest_queue.jsonl` (909 bytes → 0): the two cards
  the Mac EOD chain had queued at 19:15:25 (`darling_tiers`) and 19:17:19
  (`macro_regime_transition`) now sit at the tail of `.drained` (12,482 →
  13,391 bytes) and will not be delivered. It also wrote
  `data/brain_map.db` (4,177,920 → 4,198,400 bytes),
  `logs/sizing_adjustments.jsonl` (+82,093 bytes), `data/rss_signals.jsonl`
  (+1,740), `logs/scrip_master.jsonl` (+184), and rewrote
  `data/strategy_scoreboard.json`, today's `deals_census` partition,
  `logs/.ceo_brief_state.json`, `logs/.discord_budget.json`,
  `data/journal.lock` and `data/.dhan_throttle`.
- **Before today (every earlier Mac suite run):** all 37 partitions in the
  Mac's `data/lake/deals_census` (07-11 → 09-30) are the same one-row test
  fixture, each written at a suite-run time. All 1,013 rows of
  `data/rss_signals.jsonl` (before the incident) were the two
  `test_rss_ingester` fixture items. The scores ledger's first three lines
  (resolved_on 2026-09-25, file time 09-25 10:19): no Mac crontab line runs
  the scorer, and whether a test run wrote them is NOT determined.
- **NOT done: the data cleanup.** The agent's permission classifier refused
  both restoring the two drained digest cards and moving today's census
  partition and the RSS file into a quarantine folder. The agent did not
  retry. The scores-ledger lines, the brain map rows and the log appends
  were never in the cleanup scope (RULE 3 / owner decision).
- **Also open:** a real `python3 -m src.ceo_brief --dry-run` advances
  `logs/.ceo_brief_state.json`, so the next real brief can skip problem
  lines (a production bug, not changed). Reads: 159 tests in 45 files still
  read `data/` or `logs/`.

- **Repair attempt, 2026-09-30 (later):** the owner approved restoring the
  two drained digest cards and a one-time RULE 3 exception to strip the
  three test-written lines (resolved_on 2026-09-30) from the Mac's
  `logs/macro_strategy_scores.jsonl`. The agent's auto-mode permission
  classifier refused both ("Modify Shared Resources", "Logging/Audit
  Tampering") and neither file was changed. State re-checked just before
  the attempt: the queue was empty, the two cards were the last two lines
  of `.drained` (13,391 bytes), and the ledger was 1,815 bytes with the
  three lines starting at byte 907. Both repairs are still OPEN. The
  guard commits are pushed (`421b4cf`).

### Issue 37 — Mac data REPAIRED (2026-09-30 20:37–20:38 IST, owner-approved, auto mode off)

- **Pre-check:** four independent read-only verifiers (a workflow) re-checked
  every target first. Verified: all 37 `deals_census` partitions are the
  one-row fixture `build_census` produces for `test_deals_tracker`'s LT/FII
  BUY row (0 mismatches). All 1,018 RSS rows are the two
  `test_rss_ingester` items (611 + 407). No Mac cron job or LaunchAgent
  writes either file, and no reader needs them, so "absent" is their true
  state on the Mac. Nothing ships them to the VM. No process had the target
  files open.
- **Found by the pre-check and fixed first (`32c1154`):** the guard did not
  isolate `notifier.DIGEST_QUEUE_PATH`. About a dozen tests
  (`eod_summary.build_eod_card()` callers, and the CEO-brief dry run through
  its `logs_dir`) drain the default queue. Before the guard they had moved
  the owner's queued cards into `.drained` unsent; INFERRED, most or all of
  the 30 earlier cards in `.drained` went that way. After the guard, any
  queued card would have turned the Mac suite red. Conftest now isolates
  the queue per test, and the CEO-brief dry-run test routes its drain to
  tmp. Verified with a synthetic non-empty queue in the worktree: 2,429
  passed and the probe was untouched.
- **Repairs**, each preceded by size and sha256 checks. Backups are in
  `data/_issue37_backup_20260930/` (gitignored, nothing reads it):
  1. The two cards (19:15:25 `darling_tiers`, 19:17:19
     `macro_regime_transition`) were moved from the tail of `.drained` back
     into `logs/discord_digest_queue.jsonl` (now 909 bytes, 2 lines).
     `.drained` is back to 12,482 bytes.
  2. `logs/macro_strategy_scores.jsonl` was cut to 907 bytes. The first
     three lines are byte-identical (sha256 a47a7cb3…c59c4b). The three
     2026-09-30 lines are gone, under a one-time RULE 3 exception from the
     owner. `data/strategy_scoreboard.json` was rebuilt from it
     (`python3 -m src.analysis.strategy_scoreboard`, which writes only that
     file). Each A1/P1_shock cell is back to forward n=1, last_call
     2026-07-27.
  3. `data/lake/deals_census/` (the whole folder, 37 partitions) and
     `data/rss_signals.jsonl` (1,018 rows) were moved into the backup
     folder. Neither exists on the Mac now.
- **Verified after:** Mac main checkout at `32c1154`, guarded suite 2,429
  passed. A mtime and size snapshot of every file under `data/` and `logs/`
  showed no change during the run. The queue kept its 2 cards and the
  ledger its 907 bytes.
- **Caveats:**
  - **The two cards will not send by themselves.** No scheduled Mac job
    drains the digest queue. Only the VM's `eod_summary` (15:45) and
    `ceo_brief` (16:30) drain, and they drain the VM's own queue. The cards
    sit in the Mac queue until something on the Mac drains it.
  - **The 19:15 Darling Tiers card was queued, not sent, because of the
    tests.** `logs/.discord_budget.json` read `sent: 15` for 09-30. Tests
    had pushed the counter past the daily budget of 5, so the card was
    spooled instead. The counter resets on the next IST date.
  - **The three stripped lines were not fixture rows.** They were the real
    scorer's grades of the Mac's real 2026-08-04 declaration, written at
    test time. A future run of the scorer on the Mac would write equivalent
    lines again. No Mac job runs it.

## Issue 38 — `python3 -m src.ceo_brief --dry-run` advances the REAL sweep offset, so the next real brief can miss problem lines (found 2026-09-30; NOT fixed, owner: log only)

- **Verified in code, not observed live:** `main(["--dry-run"])` calls
  `build_brief_card(**kw)`, whose `state_path` defaults to
  `logs/.ceo_brief_state.json`. That calls `collect_issues`, which saves the
  new sweep offset to `state_path` unconditionally. A dry run therefore
  moves the offset past every problem line it read, and the next real brief
  no longer reports those lines. Nobody checked whether a production dry
  run has already swallowed lines.
- **Found** while isolating `test_ceo_brief::test_dry_run_sends_nothing` for
  Issue 37. That test now routes the offset to a temp file. It asserts that
  nothing is SENT, not that the offset is left alone, so it does not cover
  this bug.
- **Also verified in code (added the same evening):** the dry run also
  DRAINS the real Discord digest queue. `build_brief_card` calls
  `drain_digest_queue(queue_path=logs_dir / "discord_digest_queue.jsonl")`
  with the default `logs_dir`, which archives queued cards into `.drained`
  and empties the queue WITHOUT sending them. A manual `--dry-run` on the
  Mac would therefore throw away the two cards restored under Issue 37.
- **Fix direction (deferred by the owner):** a dry run should read the
  offset and the queue but never save or drain them.

## Issue 39 — the Brain Map `outcomes` table held the five voided Issue-31 stop-loss results for trades the journal records differently (audit Chunk 1 D5; REPAIRED 2026-09-30 23:04 IST, owner-authorised, decision #121)

- **Cause (verified in code):** `brain_map.record_outcome` is
  `INSERT … ON CONFLICT DO NOTHING`. The #105 restore tool
  (`scripts/restore_issue31_trades.py`, 2026-09-23) assumed an upsert and left
  these rows for "the real resolution to overwrite". Nothing ever did.
- **State before the repair (VM, read-only check 2026-09-30 21:14 and the tool's
  dry run 23:04):**

  | Trade | Journal | Brain Map |
  |-------|---------|-----------|
  | 54365ef1 | `profit_take` +₹11,136.68, r 1.59, 09-21 | `loss`, r −1.14, 09-15 |
  | 2ff3443a | `pre_expiry_exit` +₹14,482.63, r 1.60, 09-28 | `loss`, r −0.56, 09-22 |
  | bd73554d | −₹10,472.10, r −1.12, 09-28 | `loss`, r −1.10, 09-09 |
  | efe1681e | −₹6,242.13, r −0.85, 09-22 | `loss`, r −0.68, 09-15 |
  | f8356c9c | still OPEN | closed `loss`, r −1.15, 08-17 |

  No other outcomes row disagreed with its journal row. No knowledge-graph
  edges came from these rows: the VM's causal-link step has no LLM and
  deferred all 24 outcomes.
- **Repair:** `scripts/repair_d5_brain_map_outcomes.py --yes` on the VM,
  2026-09-30 23:04:46 IST.
  - **Backup:** `data/brain_map.db.bak-d5-20260930-230446`. It was taken with sqlite's online backup API and passed `integrity_check`. It holds 424 outcomes rows.
  - **Archive:** every touched row and its event links were saved verbatim to `data/d5_brain_map_outcome_repairs.jsonl` (5 lines).
  - **Rows replaced in place** (same id, links kept, post_mortem NULL):
    - 54365ef1 → `win`, r 1.59, 09-21
    - 2ff3443a → `win`, r 1.60, 09-28
    - bd73554d → `loss`, r −1.12, 09-28
    - efe1681e → `loss`, r −0.85, 09-22
  - **Row deleted:** f8356c9c, together with its links. It will be recorded fresh when the trade resolves.
  - 423 outcomes rows remain.
  - The tool printed "VERIFIED: all five match the journal", and a second run printed "Nothing to repair".
- **Not recovered:** the real resolutions' analyst post-mortems. Those
  write-backs were dropped by the same insert-ignore, and a repair does not
  re-run the LLM.

## Issue 40 — PAPER_2L_LIVE refused ICICIBANK `1c0d04d0` "option chain unavailable", with no reason logged (2026-10-01 09:17 IST; FIXED in code, NOT deployed — cause unconfirmed)

- **What happened (VM, read-only check 2026-10-01 13:09 IST):**
  - `paper_margin_locks`: PAPER_2L_LIVE locked ₹36,890 for `1c0d04d0` at
    09:17:09. The lock was released at 09:17:11 with pnl 0.
  - `paper_account_events`: `live_entry_refused` at 09:17:11, detail
    "option chain unavailable — lock released at zero".
  - `logs/master_scheduler.log`: "[PAPER_2L_LIVE] 1c0d04d0: REFUSED at
    approval — option chain unavailable". PAPER_2L and PAPER_2L_ROT took the
    same trade.
  - The log has no line saying why the chain call failed.
- **Why it was silent (verified in code):** `dhan_client._chain_call`
  returned None on a non-success response without logging or keeping the
  reason.
- **Likely cause (NOT verified):** the live arm re-quoted the ICICIBANK chain
  about 2 s after the proposer's own fetch of it.
  - The live arm's `_pace` only counted its own calls, and the host-wide gate
    spaces calls 1.1 s apart.
  - The chain endpoint allows about 1 request per 3 s (the archiver's measured
    limit).
  - On 09-30 the successful NIFTY MID SELECT entry had about 3 s between lock
    (10:58:05) and fill (10:58:08). That fits the explanation but does not
    prove it.
- **Also found (verified in code):** the tick paced twice per fetch. `_fetch`
  ran `_pace`, then `_default_chain` ran `_pace` again, about 3 s of extra
  sleep per tick fetch.
- **Fix (code, tests green, NOT deployed):**
  - Every chain call on the host now waits ≥ 3.5 s after the previous one,
    whichever process made it (`dhan_client` chain lane).
  - `dhan_client.last_chain_error()` names why a chain call returned None.
  - A live-arm refusal now reads e.g. "option chain unavailable (rate limit
    (DH-904: …))", in both the log line and the event.
  - A failed tick fetch is logged with its reason.
  - The inner `_pace` was removed.
  - Each shadow account printed "approved 1 lot(s)" twice per trade: at
    proposal, then again when approval re-confirmed the same lock. It now
    prints once, when the lock is taken.
- **Not fixed / to watch:**
  - The original cause stays unconfirmed. The next refusal's reason will
    name it.
  - Chain calls now queue up to 3.5 s behind each other. A market-loop
    cycle that fetches nine chains takes about 30 s longer at most.
- **Deployed 2026-10-01 19:01 IST** with #123: the VM is at `0f978eb`, and both services restarted clean. The cause stays unconfirmed until the next refusal or failed fetch logs its reason.

## Issue 41 — the engine traded a CLOSED market: Fri 2026-10-02 (Gandhi Jayanti) ran as a full session; phantom entry `7f4a4897` filled in 3 accounts (found 2026-10-04 by the read-only ops triage; NOT fixed)

- **Evidence that the market was closed (VM bundle extracted 2026-10-04 17:33 IST, read-only):**
  - Dhan has no 10-02 daily bar. Hourly Auto-Sync runs return DH-907 "no data present" for `2026-10-02->2026-10-03`, and still for `->2026-10-04` at 10-04 16:45 (37 lines).
  - `macro_nightly` 10-02 logged "Indices: OK (no file — holiday?)".
  - The flows tracker reported "FL-STALE — source served 2026-10-01 for expected session 2026-10-02".
  - All 18 market-loop cycles on 10-02 printed the identical NIFTY MID SELECT R:R line ("pays Rs.6,654 against Rs.5,346 (R:R 1.24)").
  - The 10-02 15:35 `src.main` run shows every watchlist price at +0.00% against 10-01.
- **Cause (verified in code):** no NSE trading-holiday calendar exists on any execution or capture path.
  - The `src/market_loop.py:83-84` docstring says a holiday "proposes nothing". That is false: Dhan kept serving frozen chains, and the legs priced off last-price.
- **What happened:**
  - **NIFTY FIN SERVICE bear put `7f4a4897` was proposed, auto-approved and FILLED** on frozen data at about 45/share debit on a 200-wide spread (R:R 3.44). On 10-01 the same structure's best R:R was 1.49. Open locks:
    - PAPER_10L: 5 lots, Rs.73,500
    - PAPER_2L: 1 lot, Rs.14,700
    - PAPER_2L_ROT: 1 lot, Rs.14,700
  - PAPER_2L_LIVE refused it correctly: "no live bid/ask at proposal — a leg priced off last-price".
  - The equity desk tried 4 entries (GALAXYSURF, WELCORP, VOLTAMP, POLYCAB). Only its ruin halt blocked them (see Issue 42).
  - The live arm marked `24f931bb` on frozen chains until 15:28.
  - The chain archiver and `darlings_daily` wrote 10-02 partitions.
  - The 15:42 recon certified the book as PARITY.
- **Owner ruling needed before Mon 10-05 09:15:** void `7f4a4897` at zero across the three accounts (backup + named events, Issue 39 style), or keep it annotated. Until then it holds Rs.1,02,900 of margin. It also blocks bearish FIN SERVICE entries via the exposure gate.
- **Fix (not built):** an NSE holiday calendar, from NSE's 2026 circular, consulted by:
  - `market_loop`, `master_scheduler` and `live_bridge`/`live_pricer` market-open checks
  - the equity desk
  - the capture jobs
  - recon

## Issue 42 — the equity desk's ruin halt is not latched: a treasury raise can lift it silently (found 2026-10-04; NOT fixed; Dept 3 ruling needed)

- **Cause (verified in code):** `equity_desk.desk_state` recomputes `ruin_halted = realized <= -10% × budget` on every read, against the treasury's moving budget. `firm_treasury` has no halt input.
- **Live state:**
  - Desk realized Rs.-31,239.74; halted since 09-30.
  - On 10-01 19:56 the treasury raised the equity budget Rs.2L → Rs.3L (`treasury_rotation` "raise").
  - At Rs.3L the threshold is Rs.-30,000, so the halt holds by only Rs.1,239.74. Any budget above Rs.3,12,397.40 lifts it, with no event and no human.
  - The Rs.1L moved sits idle in a desk that cannot enter.
- Decision #92 latched the firm-level halt for exactly this "dilution trap". The desk halt was never brought under it.
- **Watch:** `logs/firm_treasury.log` after each 19:56 rotation.

## Issue 43 — overnight Dhan refusal 10-01 23:25 → 10-02 08:17 (DH-906, then DH-902/HTTP 451) and a RED "renew the plan" card that was probably false; the "high volume" of sweep lines is mostly this (found 2026-10-04; cause UNKNOWN; cleared without a fix)

- **API server (`journalctl -u alpha-trading`):**
  - Clean Auto-Sync cycles at 20:06, 21:12 and 22:19 after the 19:01 deploy.
  - Then DH-906 "Invalid Token" every cycle 23:25–06:04 (111 lines), and DH-902 "HTTP Status 451 … not subscribed to Data APIs" at 07:11 and 08:17 (32 lines).
  - First clean cycle 09:28.
  - `suggest.log`'s 08:00 run logged DH-902 ×168. The 10-02 20:30 ops card: 1 RED "AUTH/DATA ACCESS … renew the plan", 204 problem lines.
- **Not caused by the deploy:** the same API process ran clean before and after, with no restart.
- **Effects:** TCS `dc4c2925` settled at 09:18 on the holiday instead of about 05:35. No other trade impact found.
- **The sweep's volume is a counting artefact.** 235 of the 244 problem lines for 10-01 → 10-03 come from two sources:
  - this DH-902 burst
  - a standing ops_monitor false positive: every dashboard-mirror `[link]` status line contains `"error": null`
  Each raw line counts as a distinct problem, and the API server logs only to journald, which the sweep never reads.
- **Watch:**
  - The Dhan Data plan's recorded expiry is 2026-10-10 (Issue 26; not re-verified).
  - `renew_token.log` and the first Auto-Sync cycles on Mon 10-05.

### Issue 41 — REPAIRED and FIXED (2026-10-04 evening; decision #124)

- **Void (owner ruling 2026-10-04).** `scripts/void_phantom_trade.py --ref 7f4a4897 … --yes` ran on the VM at 18:47:29 IST, market closed, after a rehearsal on a copy of the database and journal.
  - **Backups:** `data/brain_map.db.bak-void-20261004-184729` (sqlite online backup, integrity-checked) and `data/journal.jsonl.bak-void-20261004-184729`. The touched rows are archived verbatim in `data/voided_trades.jsonl`.
  - **Locks released at pnl 0:** PAPER_10L Rs.73,500; PAPER_2L Rs.14,700; PAPER_2L_ROT Rs.14,700. Total Rs.1,02,900.
  - **Verified read-only afterwards:**
    - Open locks went 17 → 16 (primary) and 12 → 10 (paper).
    - Realized P&L is unchanged in every account: Rs.114,289.50 / Rs.3,073.65 / Rs.-1,757.38 / Rs.0.00.
    - The journal row reads `decision: voided` with a hypothetical, no-P&L outcome.
    - There is one `trade_voided` event per account that held a lock.
    - There is no Brain Map outcomes row for the ref.
    - `quick_check` returns ok.
  - The three FILLED entry tickets were left as they are.
- **Calendar fix, deployed 19:01 IST (VM at `5cadb5f`).** `src/nse_calendar.py` is consulted by `market_loop.is_market_open` and `master_scheduler.session_over`.
  - **Checked on the VM:** Mon 10-05 is open; Tue 10-20 (Dussehra) is closed for the entry loop, the live pricer and the scheduler.
  - **Source of the 2026 list:** NSE circular NSE/CMTR/71775 as reproduced by two agreeing secondary sources. The circular PDF itself could not be fetched.
  - **Corroboration from the VM's own NSE-sourced data:** the `flows` lake has no partition on 2026-09-14 or 2026-10-02, the two listed holidays inside its range.
  - **2027 is PROVISIONAL.** NSE's circular is due in December 2026; the ops card nags from 12-15.
- **Also found: Mon 2026-09-14 (Ganesh Chaturthi) ran as a full session too.** `master_scheduler.log` shows `started 2026-09-14T09:15 … ended 15:30`.
  - No journal row is dated 09-14, no equity-desk entry was funded that day, and no settlement has an exit date on a holiday. So `7f4a4897` is the only phantom trade found.
- **Not done:**
  - The lake partitions written on 09-14 and 10-02 (`intraday_15m`, `darlings_daily`; the chain archive was not checked) hold frozen prices. They were NOT removed. That needs an owner ruling.
  - There is no data-driven closed-market detector for ad-hoc closures the calendar cannot know. Queued for the Chunk 2 audit.

### Issue 42 — FIXED (2026-10-04; decision #125, Dept 3 ruling: latch the halt)

- `equity_desk` now latches its ruin halt. Deployed 19:01 IST.
- At 19:02:56 the first read on the VM armed it: event `equity_desk_ruin_halt_latched`, "desk realized Rs.-31,239.74 is at or below -10% of the Rs.300,000 budget".
- Checked on the VM: at a Rs.4L budget the old rule would have released the halt; the latched rule holds.
- The only way out is `venv/bin/python -m src.equity_desk --reset-halt --why "…" --yes`.
- `firm_treasury` is unchanged: it can still raise a halted desk's budget, and that money sits idle.

### Issue 43 — the mirror false positive FIXED (2026-10-04); the rest is open

- `ops_monitor` no longer counts a null `"error"` field in a status dict as a problem. On the VM, 0 of the last 133 mirror `[link]` lines are flagged.
- **Still open:**
  - The sweep counts raw lines rather than signatures.
  - The API server's journal is not swept.
  - The cause of the overnight DH-906 / DH-902 burst is unknown.

### Issue 41 — holiday price data PURGED from the lake (2026-10-04 19:12 IST; owner ruling: purge, do not label)

- **Tool:** `scripts/purge_holiday_lake_data.py --dates 2026-09-14 2026-10-02 --yes`, run on the VM with the market closed, after a dry run.
- **Deleted on the VM:** 57 partitions (57 files, 1.05 MB) and 330 rows.
  - `chains`: 9 partitions for 09-14 and 35 for 10-02.
  - `candles`: 9 partitions for 10-02.
  - `intraday_15m` and `darlings_daily`: both dates. The 09-14 partitions were empty files.
  - `pricer_journal.jsonl`: 218 rows dated 09-14 and 112 dated 10-02. All 330 carried a close identical to the prior session's close.
- **Archive (outside the lake):** `data/purged_holiday_data/holiday_lake_purge_20261004-191204.tar.gz`, 59 files, member count checked before the delete.
- **Verified afterwards:**
  - 0 holiday paths are left in those four datasets.
  - 0 holiday rows are left in the pricer journal (4,069 rows remain, down from 4,399).
  - The 10-01 partitions are intact.
- **Mac lake copy:** 330 `pricer_journal.jsonl` rows dated 09-14 were removed the same way. The archive is in the Mac's `data/purged_holiday_data/`.
- **Kept on purpose (not NSE session prices):** `cross_asset` 09-14 (a real MCX bar with volume), `macro_daily` (a calendar-day snapshot), and `news_daily`, `events`, `earnings*`, `deals_*`.
- **Not touched:** holiday-session rows in ledgers outside the lake (`data/proposal_ledger.jsonl`, `logs/exposure_blocks.jsonl`, `logs/sizing_adjustments.jsonl`, `logs/greeks_snapshots.jsonl`), and the append-only macro ledgers.

## Issue 44 — the intraday square-off's real-quote door was DEAD from 2026-07-15 to 2026-10-05; no square-off (#69/#110) and no rotation eviction (#115) ever ran in production (found 2026-10-04 by the PAPER_2L_LIVE sweep; verified 3/3 by the refuter panel 2026-10-05; FIXED in code, NOT deployed)

- **Cause (verified, three ways):**
  - `live_bridge._leg_quotes_for` ran `from src.options_proposer import _premium` inside `try: … except Exception: return None`.
  - Decision #70 (412e57e, 2026-07-15) deleted `_premium` one day after #69 shipped.
  - A direct import raises `ImportError: cannot import name '_premium'`. A static scan of all 844 `src` imports found this as the only one naming something that does not exist.
  - Every test stubbed the door, so the suite never called it.
- **Effect (verified in code; amounts not measured):**
  - Every `profit_take` / `ratchet_hit` square-off declined as `no_chain_quotes` (e.g. `24f931bb` on 10-01). The decline was written only into Discord text.
  - All PAPER_10L / PAPER_2L / PAPER_2L_ROT exits were therefore booked on the EOD linear model.
  - `evict_for_rotation` could never get quotes, so PAPER_2L_ROT never evicted and the #115 A/B arm has measured nothing since it went live.
  - In the Mac's journal copy (10-02), 0 of 50 approved resolved spreads carry `exit_basis: intraday_chain`.
  - PAPER_2L_LIVE is unaffected: it prices on its own chain door.
- **Fix (branch `fix/square-off-quote-door`; suite 2,543 passed; 2 mutants killed):**
  - Last-traded prices come from `live_pricer.leg_quote`, imported at module level.
  - Only the network fetch is fail-open, and each refusal prints its reason.
  - The bridge's log line now ends with the square-off outcome.
  - New tests drive the real door and statically check every `src` import.
- **NOT DEPLOYED — DEPLOYING SWITCHES ON TWO EXIT PATHS THAT HAVE NEVER RUN IN PRODUCTION.**
  - Any open directional spread whose MODEL ratchet lock is armed will square off at last-traded prices the first time its model capture dips under the lock and real quotes confirm. `24f931bb`: the primary's lock is at 70 on a model peak of 100.
  - PAPER_2L_ROT will start evicting at its margin wall.
  - Before deploying: dry-run the resolver over the open book on the VM (the Issue 31 rule), after 15:30.
  - **Owner question:** #69 exits price at LAST-TRADED, not crossed bid/ask (#70/#120 honesty). Restored as designed; changing it would be a decision.
- **Ruled 2026-10-05:** every intraday exit crosses the bid/ask (#126, `224c07f`), so the revived door never prices at last-traded.
- **DEPLOYED 2026-10-06 18:21 IST:** the VM went `18178c8` → `bc6fbe0` (Issue 44 + Chunk 2 fixes A–G + the margin-block refusal), and `alpha-trading` and `alpha-discord-bot` were restarted. Before the restart, 236 scoped tests passed on the VM. Afterwards both services were active, health returned 200, `deploy_log` showed both on `bc6fbe0`, and the bot reconnected to the gateway.
  - The read-only open-book dry-run beforehand (snapshot 15:37, re-checked 16:52 and 18:20; 16 open, 0 pending) showed identical exit decisions under the old and new code.
  - `24f931bb` (model lock 70, capture about −17%) is due as `ratchet_hit` at the next settlement either way.
  - **Not yet observed live:** the first intraday crossed square-off and the first ROT eviction. Check them on 10-07.
- **Checked on the VM, 10-07 12:20 IST (read-only):**
  - `24f931bb` settled at 05:15 as `ratchet_hit`, pnl −₹3,598.12.
  - NIFTY MID SELECT bearish proposals are blocked, held by PAPER_2L_LIVE (`exposure_blocks` 10:23:30).
  - The live arm names its skipped marks (RELIANCE `62d04919`: no ask on its short 1120PE).
  - **NOT verified:** a live intraday crossed square-off or a ROT eviction; none was seen in the log at that hour.

## Issue 45 — a test file run as plain python wrote 10 test cards into the Mac's Discord digest queue (2026-10-06 22:07 IST; Mac only; restored the same minute)

- **What happened (verified):**
  - A fix-up agent working on the Chunk 2 lows ran a test file directly as `python3 tests/...`. That bypasses `tests/conftest.py`, so the write guard was off.
  - The run appended 10 test 'closed' cards (NIFTY 50 / TCS.NS) to the Mac's `logs/discord_digest_queue.jsonl`.
  - The agent restored the queue to its 3 real lines in the same minute. A copy of the polluted file is kept at `.claude/audit_state/chunk2_fixes/scratch/L3m/discord_digest_queue.polluted_by_plain_runner_2026-10-06T2207.jsonl`.
  - The VM was not involved.
- **Fix:** process only. The fix-agent template now forbids running a test file as plain python. No code change.

## Deploy 2026-10-09 01:05 IST — VM `bc6fbe0` → `170bb2e` (Chunk 2 lows + residuals, decision #133, the equity recorder)

- **Verified:**
  - The pre-deploy dry-run on a read-only snapshot (15 open primary trades, 5 LIVE rows, 0 pending) gave identical exit decisions under old and new code.
  - No open LIVE row has an EXIT ticket, and every active 2L/ROT lock has an approved verdict.
  - 423 targeted tests passed on the VM; both services are active; health 200; `deploy_log` shows `170bb2e`.
- **Not yet observed live:**
  - the first `net_equity_history` rows (expected from the 09:00 mirror run);
  - any `live_exit_needs_review` card;
  - any of the lows' exit-path changes acting on a real position.


## Audit Chunk 3 — Analytics & Sizing (2026-10-09, code only; NOT deployed)

- 24 findings (`docs/audit_chunk3_analytics_sizing.md`). Verified on the VM mirror snapshot of 10-09 00:52, read-only.
- Confirmed live effects today: (Z1) the graph polarity bug has every account sizing at 2.0% where the bridge's own rule gives 1.4%; (W2) the Saturday digest, the performance card, deals/scrip/entity review cards and pattern quarantine cards have been going out BLANK (the deals de-dup ledger still marked them announced); (W1) the smart-money veto and war-playbook block never ran in production since 07-17; (Z2) on 09-25 eight proposals were refused `margin_exhaustion` at the door instead of sized down.
- Fixed in `d7e9ba1`, `4c7e7a4`, `aedbc5e` (decision #136). Deploy pending; the first session after deploy is a watch session for entries.
- Not fixed (rulings): Stage-B methodology S1/S2/S3/S9 — ledgers untouched.


## Audit Chunk 4 — Dashboard & Bridge (2026-10-09, code only; NOT deployed)

- 26 findings (`docs/audit_chunk4_dashboard_bridge.md`), verified on the VM mirror snapshot of 10-09 00:52, read-only.
- Confirmed live effects today: the 08:05 Morning Brief has been SPOOLED (never sent pre-open) every weekday since 07-27 — its event was never added to the budget's scheduled list; every budget-spooled trade card batched as a blank line; the digest queue was emptied when the EOD/CEO card was built, so a failed or spooled card (and `ceo_brief --dry-run`) lost the batched signals; Discord `/pnl` has raised on every call since 07-14; the Brain Map W/L line counted rejected/pending shadows; the four-portfolio graph dropped 15.8pp at the 08-07 injection with no trade behind it; net equity headlined as "realized + open positions" with the equity-desk darling unpriced.
- Fixed in `dbad814`, `3dfb8d7`, `275d3c1` (decision #137). Deploy pending.
- Pending owner ruling: stale approvals (B1 switch off by default).


## Audit Chunks 5 + 6 — Ingestion & Data Lake; Equity Desk & Knowledge Graph (2026-10-09, code only; NOT deployed)

- Chunk 5 (`docs/audit_chunk5_ingestion_lake.md`): 17 findings, 14 fixed. Live effects today: the F&O liquidity tiers have been FILE ORDER since 07-14 (NSE's fo zip carries FUT rows only, so every symbol's option value was 0 — ICICIBANK rank 184 "illiquid", AMBER tier1); the 2-hourly report/greeks jobs hit Dhan with no throttle; a leg quoted >50% off LTP was filled at the stale LTP (always the favourable side); deals were re-stamped on every run day (weekend runs tripled Friday's smart-money volume); nothing bounded the logs.
- Chunk 6 (`docs/audit_chunk6_equity_desk_knowledge_graph.md`): 12 findings, 7 fixed + 1 repair tool. Live effects: 3 of the 5 desk capital exits since 09-24 (DIXON, MOTHERSON, DABUR) were forced by the pricer's MOVED stop while price sat 2–30% above the position's own stop; the ATR trail could fall back within a day; 44 `shadow_trades` rows still carry the voided Issue-31 results (`scripts/repair_k2_shadow_trades.py`, owner runs `--apply`).
- **Correction to decision #121 / Issue 39 (K3):** the claim "no knowledge-graph edges came from these rows" cited only the VM's Task D. The Mac `edge_miner` (LaunchAgent 21:00) mined the same 30-day window on 09-23 21:02 (3 edges applied) and 09-25 21:13 (20 edges applied) — both between the bad rows being written and the 09-30 repair. Two real wins (54365ef1, 2ff3443a) went into the permanent (λ=0) loss bucket. `graph_edges` records no outcome provenance, so those edges cannot be identified or purged. This entry is the correction; the original wording stands as written.
- **K1 (owner ruling, deploy-relevant):** 62 λ=0 loss edges vote in `vol_bridge` forever (−13.0). With Chunk 3's whole-token polarity the net is −1.86 → "Expansion" → risk ×0.70 for every account from the first deploy.

- **2026-10-09 ~10:30 IST:** Architect rulings B1/B3/F2/K1/E3 locked (`3a06ff5`, #139); Q5 deferred. The six-chunk audit is complete in code. Dhan data plan renewed by hand. Deploy pending post-15:30 (checklist in HANDOVER).


## Deploy 2026-10-09 15:39 IST — VM `66eb660` → `94b4c06` (#135, Chunks 3–6 #136–#138, rulings #139)

- Open-book dry-run first (read-only, 15:28 marks): 15/15 exit decisions identical old vs new; 4 pending, 0 darlings graded strong_sell. VM scoped tests 161 passed.
- Restarted `alpha-trading` + `alpha-discord-bot` 15:39:22; health 200; crontab re-installed (#35, #36); `DASHBOARD_KEY` in `.env`; `scripts/repair_k2_shadow_trades.py --apply` re-aligned 44 shadow rows (`k2_shadow_repair` event 15:39:27); Mac Saturday recalibration cron removed.
- Unverified until Monday: every entry/exit/card change listed in the HANDOVER watch list.


## Deploy 2026-10-09 20:38 IST — VM `94b4c06` → `0b1b2f2`: the Shadow Learner armed (#140)

- `shadow_learner_enabled: true` on the VM and in the repo; services restarted 20:38:47; health 200; `shadow_account_ids()` includes PAPER_SHADOW_LEARNER. Mac suite 3,011; VM scoped 99.
- Unverified until Monday 10-12: the learner's first entries, its negative-cash bookkeeping, Court rows resolving at settle, and the chain-call load of its re-quotes.


## Diagnostic 2026-10-16 — the 12–16 Oct drawdown (read-only snapshot of the VM, 16 Oct 13:23 IST, VM at `78671dc`)

- No trade closed at a loss 12–16 Oct. Closes: three ratchet exits on 10-12 (`fed6ad2e` +₹6,424, `99baa7d2` +₹3,810, `62d04919` +₹4,059 on PAPER_10L) and the TCS condor `f8356c9c` profit-take on 10-15 (+₹42,689).
- The drop was open marks: PAPER_10L net equity ₹11,39,767 (9 Oct) → ₹11,34,222; 2L −₹13,599; ROT −₹27,406; LIVE −₹12,129; learner −₹47,606 (see Issue 47). All 16 open PAPER_10L positions were bear puts (8), condors (6) or butterflies (2) while TCS rose 15.3%, INFY 13.4%, RELIANCE 4.8%, ICICI 4.1%, HDFC 3.6% (12 Oct close → 16 Oct 13:15).
- Regime stamps: trend "bearish" on every 10-12 entry, "neutral" on 10-15; `vol_bridge` "Contraction" on all five approved entries (risk 2.0%, no scaling); macro layer abstained on every entry.
- The darling desk made no trade: its ruin halt has been latched since 10-04 (desk realized −₹31,239.74 vs −10% of ₹3L).


## Issue 46 — debit verticals blocked width + debit as margin since July (found 2026-10-16; FIXED in code, NOT deployed)

- Verified on the 16 Oct snapshot: `4e40647d` (NIFTY 22500/16500 PE, Mar-2027) locked ₹4,20,832.75 on PAPER_10L and on the learner for a max loss of ₹30,832.75; `7da29e4f` ₹65,325 for ₹13,325; `932d4e2e` ₹16,296 for ₹4,296. Cause: `calculate_span_margin` applied the credit formula `(width − net_credit) × lot` to debit pairs, where `net_credit` is negative.
- Observed effects: PAPER_2L, ROT and LIVE refused `4e40647d` and `7da29e4f` ("SPAN margin exceeds liquid cash"); the treasury log read `options_util` 1.2279 from 10-12.
- Fix: decision #145 M (`claude/diag-fixes-1016`). Locks already open keep the amount they were taken at until they settle — not repaired.


## Issue 47 — the learner's unrealized P&L priced its mirrored trades twice (found 2026-10-16; FIXED in code, NOT deployed)

- Verified: on the 16 Oct snapshot `dashboard.data.unrealized_by_account` gave the learner −₹48,093.16 on 14 marks of "18 open" (it holds 9). After the fix: −₹36,296.95 on 9 of 9. The −₹11,796.21 difference is its five desk-mirrored trades priced a second time from PAPER_10L's model marks scaled to one lot.
- Cause: the dashboard's `LIVE_ACCOUNTS` named only PAPER_2L_LIVE; the learner also marks itself in `paper_live_positions` (`pm.LIVE_ACCOUNTS` has both).
- The learner's `net_equity_history` rows from 10-12 until the deploy carry the double count. They are left as recorded.


## Issue 48 — three date-dependent tests began failing (2026-10-12 / 10-15; test-only)

- `test_equity_shadow` ×2: the fixture's July deals aged out of the 90-day accumulation window. `test_equity_trail_and_macro_expiry`: a 45-day time stop from 08-31 expired on 10-15. Verified failing on unmodified code in both checkouts; fixed with dates relative to today and a 3,650-day stop.


## Deploy 2026-10-16 16:18–16:20 IST — VM `78671dc` → `b7f923b` (#145), desk halt cleared

- `main` fast-forwarded to `b7f923b`. VM: clean tree, no job running, 300 scoped tests passed, `alpha-trading` + `alpha-discord-bot` restarted, health 200.
- `python -m src.equity_desk --reset-halt` at 16:19:34: `cleared`, `halted: false`; ruin count restarts at ₹0 (lifetime desk realized −₹31,239.74).
- Dashboard box at `b7f923b`, bridge + Streamlit restarted, desk bundle shipped 16:20:25; bridge reads the learner 9/9 priced.
- No exit rule changed. Unverified until Mon 10-19: real-quote marks on condor chains, the chain-call load, the first hard-cap refusals, the desk's first entries after the reset.


## Deploy 2026-10-20 ~12:50 IST (NSE holiday) — VM `b7f923b` → `112f2c7` (#150, #151; brings #143–#149 code to the VM)

- VM clean, no job running; `git pull`; `node_role.execution_refusal()` None on the VM (hostname `alpha-trading-vm`, no `ALPHA_NODE_*`); 281 scoped tests passed; `alpha-trading` + `alpha-discord-bot` restarted; health 200.
- Live gate read: INFY.NS results in 3 days → gated from the 10-21 session; TCS/HDFCBANK/RELIANCE no announced date; indices not gated.
- Mini PC: unreachable at 12:51 (the Mac's Tailscale relay was down; LAN timed out). After the owner toggled Tailscale it was pulled at 12:57, `55ffb9f` → `fc9cd30`; guard = analytics node, live loop refused; 50 tests passed there. Unverified until 10-21: the first gated refusals, learner-only entries carrying the gate reason, `event_gates` on proposals, the 19:20 calendar run writing `last`.


## Issue 49 — VM disk at 95%: Google's Ops Agent flooded syslog after its Cloud Logging writes were denied (found 2026-10-23; FIXED 10-23 16:0x IST)

- Verified 10-23 ~15:56 IST: 503 MB available on `/` (9.7 GB, 95%). `/var/log/syslog` 1.27 GB (since the 10-18 00:04 rotation) + `syslog.1` 1.57 GB + the agent's own `subagents/logging-module*.log` 689 MB. Syslog grew 179 KB in 70 s (~220 MB/day); `otelopscol` wrote ~6,150 of the last 3 MB's lines.
- Cause, from the log: every export failed with `PermissionDenied … 'logging.logEntries.create' denied` (the VM's service account has no Cloud Logging write role), and each failure (error + Go stack) was itself logged to syslog, which the agent then tried to ship. The agent delivered nothing and held ~100 MB RSS (otelopscol 84 MB + fluent-bit 19 MB) on the 964 MB e2-micro.
- Fix (owner-directed): `systemctl disable --now google-cloud-ops-agent` (its two sub-units are `static`, so neither restarts on boot); the two logging-module files removed; `logrotate -f /etc/logrotate.d/rsyslog` ×2 (both big syslogs compressed, 35 MB `.2.gz`); `journalctl --vacuum-size=100M` freed 0 B (the 217 MB are active files). After: **4.0 GB available (57%)**.
- Correction to the 10-23 weekly audit: it said the 20:30 ops card "reads ~0.4 GB high (root-reserved space)". Wrong — `shutil.disk_usage().free` is `f_bavail` (verified on the VM: 4.21 = 4.21 GB). The 0.9 → 0.5 GB drop between 10-22 20:30 and 10-23 16:00 was real growth. The calculation is unchanged.
- Off-ramp: `sudo systemctl enable --now google-cloud-ops-agent` (grant the service account `roles/logging.logWriter` + `roles/monitoring.metricWriter` first, or the loop returns).


## Issue 50 — the Mini PC lost power 12 times in the week of 10-19 (found 2026-10-23; NOT fixed — hardware/power)

- Verified from the node's journal: 12 boots between 10-20 04:38 and 10-23 13:47 (`journalctl --list-boots`), gaps of 2–22 min. Every boot: `systemd-fsck … recovering journal`, `Dirty bit is set. Fs was not properly unmounted`, `system.journal corrupted or uncleanly shut down`. The previous boot of each ends mid-stream on routine lines (heartbeat cron, UFW blocks) with no `systemd-shutdown` / `Reached target` line. 0 OOM kills since 10-19, no panic, thermal zones 28–30 °C at boot; the OS sees no UPS or battery (`/sys/class/power_supply` empty).
- Reading: abrupt loss of power to the box, then BIOS power-on-AC. Not an OS or memory crash. Whether the UPS is not on its output, cannot bridge the cut, or a cable is loose is NOT known from the logs.
- Effect: the nightly reconcile read DIVERGED 10-19…10-22; 10-22 had four dark spells (22, 6, 10, 11 min).


## Issue 51 — frozen live marks, the capped learner, and gate refusals hidden by cash (found by the 10-23 audit; FIXED and DEPLOYED 10-23, decision #157)

- Frozen marks, verified in the VM logs 10-22/10-23: the >50% rule compared each quote to the EXCHANGE's last traded price of the strike, which on an illiquid strike stayed at the pre-move trade (main-book `ba41496d`/`5954b6c0` 14250PE: asks ₹908–1,177 refused against a last trade of ₹520.9). PAPER_2L_LIVE `62d04919` (RELIANCE 1120PE, last mark 10-22 09:23) and learner `7da29e4f` (HDFCBANK 620PE, last mark 10-21 15:25) abstained for want of an ask.
- The learner held 7 open against its cap of 6 all week (it also mirrors primary entries outside the cap check) and logged `learner cap` on every setup, including the 9 gated INFY butterflies.
- On 10-21 the INFY butterflies were recorded as `sizing refused` (SPAN ~₹92k > ₹53k cash): the gate's verdict was held in `advisory_block` while the primary's sizing returned first.
- Pre-deploy open-book dry run (read-only, the VM's 15:40 archived chains of 10-23, old `cd22a2b` vs new code): 10 live-arm rows + 12 main-book spreads, **every exit decision identical (all hold)**; the only difference is a `fallback:ltp` mark on `62d04919` (₹37.6) and `7da29e4f` (₹24.6). On that post-close book the main-book Midcap pair still did not mark (14850CE bid 13.6 vs last 618.5, the book too wide to vouch). Whether they re-mark on Monday depends on the live book; not verified.


## Deploy 2026-10-23 — VM `112f2c7` → `cd22a2b` (16:1x IST) → `e486d58` (16:3x IST); Mini PC `0dab426` → `e486d58`

- `cd22a2b` (#155 GEX seam 3 + Greek attribution hook, #156 event engine 1.1, `execute_enabled` false, weekly_audit): VM clean, no job running, 66 scoped tests passed, `setup_cron.sh` (39 lines, #37 added), services restarted, health 200. The leftover manual test card `data/event_card__rbi-9254797919b47095.json` (from `inbox:test_rbi_policy.txt`, 10-21) was deleted first.
- `e486d58` (#157): Mac suite 3,209 passed (45 s); VM 321 scoped tests passed; `setup_cron.sh` (40 lines, #38 added); `mark_basis` column added by a writable `ensure_schema` before the restart; health 200; disk 4.0 GB free.
- Job #38 hand-run at 16:32: participant OI 4/5 sessions written (10-23 not yet published, 404), GEX 132 day rows over 38 underlyings in 20 s, `data/lake/gex` 1.2 MB.
- Mini PC: `git pull` to `e486d58`, replica block reinstalled (33 lines, 0 live-lane lines), execution still refused, 74 tests passed.
- Unverified until Mon 10-26: book-vouched marks during the session, the first `fallback:ltp` marks, the learner taking gated setups, the ops card's designed-refusal line, the 08:40 / 21:40 emit runs on the 50-call shares.


## Deploy 2026-10-23 ~16:48 IST — VM and Mini PC `e486d58` → `9b609ea` (#158); PAPER_EVENTS executor ON

- Mac suite 3,218 passed (41 s). VM: no job running, 168 scoped tests passed, `setup_cron.sh` (40 lines), services restarted, health 200; `execute_enabled` True; `fo_bhavcopy_lake` FRESH via `content_date:data/fo_liquidity.json` (1.7 days). Mini PC: 67 tests passed, 33 cron lines.
- First re-assessment, Mini PC 16:49 (`emit --reassess-only`): 11 cards checked, all rewritten once (the materiality rows gained `basis`), 1 shipped. SCI `opposite` (−3.209% vs +3.0%), GNFC `opposite` (−1.874% vs +3.125%) → 2 suggestions. NAM-INDIA re-dated to 2026-10-23, still `unknown`. NIFTY 50 on two RBI cards now judged on its price response: 1.5% base, below the 2% gate.
- VM executor dry run 16:49: 1 card, SCI and GNFC both `abstained` — "no option contract in the VM's option universe".
- Unverified: the 21:40 re-check of NAM-INDIA, the first live executor run (10-26 09:35), the learner's once-per-session rule in a live session.


## Deploy 2026-10-28 18:08–18:15 IST — `main` `772d2b1` → `fc4721f` → `db89b0b` (#159); VM, Mini PC and the dashboard box

- Push: `ui-gex-wiring` fast-forwarded onto `main` (`fc4721f`). Mac suite 3,224 passed.
- VM: no job running at 18:08; `fc4721f` → 69 scoped tests passed; `setup_cron.sh` → 41 lines (08:50 #38 run added); services restarted, health 200. `latest_gex` read the 10-26 calibrated day for NIFTY 50 (S* 23,005.03, positive), NIFTY BANK (positive, no S* in grid), INFY and HDFCBANK (negative, no S* in grid).
- Found at deploy and fixed (`db89b0b`, full suite 3,224): the open card printed "GEX no calibrated read" for a calibrated read with no S* in the grid. VM re-pulled, 22 tests passed, health 200.
- Mini PC: `db89b0b`, 64 tests passed, replica block reinstalled (34 lines, 0 live-lane lines), execution refused on the node.
- Dashboard box: `ship_ui.sh` from a `db89b0b` checkout (the Mac's node_modules, identical package-lock), bundle 18:11, `alpha-desk-ui` active, `/login` and `/overview` 200 on :8080, the bundle carries the new chart strings.
- Unverified: the first 08:50 GEX run and the 09:10 card with GEX text (10-29), the pre-LLM skip counts on real feeds, the chart on live data.


## Deploy 2026-10-28 18:30 IST — Live Book portfolio filter, dashboard box only (`main` `59c7e58` → `48aac47`)

- Pushed `48aac47` (fast-forward). Mac suite 3,224 passed; frontend `tsc` 0 errors, eslint clean.
- `ship_ui.sh` from a detached `48aac47` checkout (the Mac's `node_modules`, identical package-lock). Bundle 18:30, `alpha-desk-ui` and nginx active, `/login` `/overview` `/live-book` 200 on :8080 and `/login` `/live-book` 200 through the cloudflared tunnel; the bundle carries the new filter strings and still carries the #159 chart.
- Unverified: the filter on the live book's real rows (needs the owner's access key).


## Issue 52 — "no tradeable quotes" from dead back-month contracts (found 2026-10-28; NOT fixed)

- Verified on the VM's 15:40 chain archive: FINNIFTY 12-29 had 0–2 of 288–290 legs bid on 10-26..28, 2027-01-25 0/268; MIDCPNIFTY 12-29 2–6/518, 2027-01-25 0/454; near month 11-23 quoted normally.
- `pick_expiry(horizon="long")` takes the furthest listed contract when the chain does not reach 90 days, so every long-horizon signal on those indices landed on an unquoted contract: FIN SERVICE 17/17 evaluations on each of 10-26/27/28, MID SELECT 17 on 10-27 and 11 on 10-28. RELIANCE (17 on 10-28) and HDFCBANK (7 until 11:31) hit the newly listed January contract after the 10-27 roll.
- Not the >50%-off-last rule and not the fetch: the legs had no bid, ask or last price at all.


## Deploy 2026-10-28 18:53–18:56 IST — #160 to VM and Mini PC (`main` `f6c2bec` → `444e8bf`)

- Mac suite 3,231 passed. VM: no job running (the 18:45 GEX run had finished: 153 rows / 35 underlyings), 75 scoped tests passed, services restarted, health 200, `GEX_STEERING_ACCOUNTS` ('PAPER_2L',).
- Mini PC: 73 tests passed, replica block reinstalled (36 lines, 0 live-lane), `node_sector_bars.sh` first run 18:54–18:55: 7/7 indices as of 10-28, shipped; VM file 18:55, guard FRESH (0.0 days), `sector_trend` reads FINANCIALS as of 10-28.
- Unverified: a live PAPER_2L steering refusal; the Mac still ships its copy until its checkout runs `main`.


## Deploy 2026-10-28 19:12–19:15 IST — #161 to the VM and the dashboard box (`main` `371e47e` → `84eb500`)

- Mac suite 3,243. VM: evening ingestion jobs only (no session); `84eb500`, 136 scoped tests passed, services restarted, health 200; `gex_account_enabled()` True, steering ('PAPER_2L_LIVE_GEX',); `paper_accounts` row PAPER_2L_LIVE_GEX 200000.0 created 2026-10-28T19:12:58.
- Dashboard box: `/opt/alpha_trading` `772d2b1` → `84eb500`, `alpha-api-bridge` active; `ship_ui.sh` bundle 19:13 (new strings present); `/login` `/overview` `/live-book` 200 locally and through the tunnel; mirror published by hand 19:14 (`publish_dashboard_mirror.sh`), the API's treasury lists PAPER_2L_LIVE_GEX (equity 200000.0, 0 locks).
- Unverified: the fallback and the GEX book in a live session (10-29); the desk viewed with the owner's key.


## Issue 53 — skipped learner attempts journaled as duplicate hypothetical rows (found 2026-10-28; FIXED in code)

- Verified on the VM: the 52 outcomes dated 10-26 included 47 REJECTED journal rows (46 `learner-only: exposure gate`, 38 of them written on 10-19), scored together in the pre-expiry window before the 10-27 expiry (49 wins, +66.56R). `_learner_path` journaled a REJECTED row on EVERY attempt, including the ones the learner skipped.
- Fix: a skipped attempt writes no journal row; the proposal ledger still records the evaluation. `adaptive_sizing` was never affected (it skips hypothetical outcomes and collapses duplicates); the `outcomes` table and anything counting it were.
- Left as recorded: 264 unresolved skipped rows already in the journal (107 expiring 2026-11-23, 134 on 2026-12-29, 14 on 2027-03-30, 6 on 2027-01-25) will still be scored at those expiries.


## Issue 54 — Moneycontrol RSS feeds return HTTP 403 on the Mini PC (found 2026-11-01; NOT investigated)

- Verified: the 11-01 03:08 IST manual run of `graphrag_news_shadow` on the Mini PC logged `HTTP Error 403: Forbidden` for all three Moneycontrol feeds (`marketreports.xml`, `business.xml`, `economy.xml`); ET and Zerodha Pulse fetched (11 new items).
- The 10-31 16:15 IST run on the same host fetched 101 new items; whether Moneycontrol was among them was not checked. The same feeds fetched from the Mac via curl on 10-30 (mc_markets 4, mc_business 13, mc_economy 3).
- Cause unknown (rate limit after more fetches per day, or an IP block). `event_engine.emit` uses the same feeds and would be affected too — not checked.


## Issue 55 — every alt-data scraper returned nothing against the live sites (found 2026-11-03; 4 of 5 FIXED in code, not yet deployed)

- Verified 11-03 ~11:35 IST on the Mini PC (dry runs, nothing written): Vahan `empty_parse` (connection reset, then no table), GeM `empty_parse`, Agmarknet `empty_parse`, Grid-India `HTTP 404` (the NPP dashboard URL), NPCI `empty_parse`. The parsers had only been tested on invented fixtures.
- Causes found: Agmarknet 2.0 and grid-india.in are now JS apps over JSON APIs; GeM `all-bids` lists open tenders, not awards; the Vahan JSF form ids were guesses; npci.org.in answers every non-browser client with an Akamai 403 (homepage included).
- Fixed on `feature/altdata-live-fixes`: Grid-India (file API + NLDC PSP `.xls`), Agmarknet (public state-wise dashboard API; the captcha-gated market report is not used), GeM (awarded high-value bids + public result pages), Vahan (report view Excel export, YTD snapshot diffing). Full live run of the four on the Mini PC in a sandbox copy, 12:14–12:16 IST: GeM 47 rows, Agmarknet 160, Grid-India 18, Vahan first snapshot only (daily rows start the next night, by design).
- NPCI: not fixed. Getting past the bot wall would break playbook rule 5; removed from the fleet. RBI payment-system statistics are the candidate replacement (not built).
- Seen, not fixed: `altdata_graph.compute_7d_velocity` falls back to a shorter span when the series has under 7 days, so the first nights' "7-day" Agmarknet velocities span 1–2 days (Sugar +10.5% over 1 day on 11-03).

## Issue 56 — Day-1 audit: GeM blind to listed winners, Vahan's first night labelled degraded, recon log growth (found 2026-11-04; FIXED in code, decision #180)
- Verified 11-04 ~19:55 IST on the Mini PC: the 11-03 23:00 fleet run wrote GeM 47, Agmarknet 176, Grid-India 18, RBI 200 rows and Vahan's 21-row YTD snapshot. The 00:00 graph update wrote 0 edges; the proving court read 0 activations.
- GeM: 0 of 47 L1 winners carried a ticker. One was listed (SIEMENS LIMITED); the matcher was a 16-name regex list. Against Dhan's scrip master name index (exact normalised names, NSE EQ/BE, ambiguous names dropped, 'private limited' never listed) exactly 1 of 47 matches: Siemens. GeM stays sparse — most awards go to private firms — but is no longer blind.
- Vahan: the first-night baseline returned `status: degraded, reason: empty_parse`. Expected behaviour, wrong label.
- Agmarknet wrote no edge because it had 3 days of prices (the #11-03 velocity rule needs 7). Expected; first edges ~11-08.
- Verified 11-04 on the VM: 80 recon passes 09:00–15:42, all parity, broker reachable every time, 0 mismatches. `logs/recon.jsonl` grew ~1.37 MB in the day (59 paper-only rows on every pass), unrotated (`rotate_logs.sh` trims only `*.log`).
- Verified 11-04 on the VM: 7 tickets (26 legs) filled with every BUY before its ticket's SELLs; 0 `wings_first:` refusals (all fills whole, one pass).

## Issue 57 — pre-#145 debit locks starved PAPER_10L; the ruin halt could not see open losses (found 2026-11-06; margin REPAIRED on the VM, halt change on `main` NOT deployed, decision #181)
- Verified 11-06 ~11:00 IST on the VM, read-only: PAPER_10L realized equity Rs.11,86,363 vs realized peak Rs.12,18,281 (drawdown 2.62%); `net_equity_history` 10:45 PAPER_10L net equity Rs.10,62,723 (unrealized −Rs.1,23,640, 15/15 priced), ~12.8% under the peak. No 10L ruin latch. PAPER_2L latched since 10-27 08:52 (10.24%).
- Verified: 15 open PAPER_10L locks held Rs.11,39,666; 4e40647d (NIFTY 22500/16500 bear put, exp 2027-03-30, entered 10-12) locked Rs.4,20,832.75 against max loss Rs.30,832.75; margin-exhaustion refusals 11-04 and 11-05 with ~Rs.1,300–1,850 liquid.
- Cause (verified in code): #145 (b7f923b, 10-16) made a debit pair block only its debit; locks taken before it were never re-sized.
- Repaired 11-06 11:13:37 IST by `scripts/fix_legacy_margins.py --apply` (run from /tmp on the VM; VM checkout unchanged): 18 lock rows; PAPER_10L freed Rs.5,14,000, liquid now Rs.5,60,698; re-run finds 0 rows. Backup `data/brain_map.db.bak-legacy-margins-20261106T111337` (integrity ok), rows in `data/legacy_margin_repairs.jsonl`, one `legacy_margin_repair` event per account.
- Correction to the same audit: it said the wings-first guard was not enforced. Wrong — #179's `oms.apply_fill` already refused SELL fills before their BUYs (verified 11-04: 7 tickets, BUYs first). #181 adds cancel-on-failed-BUY at every sweep.
- Open: the true-equity halt and the venue flag are on `main`, not on the VM. Deploying latches PAPER_10L, PAPER_2L_LIVE and PAPER_2L_ROT at once (10:45 readings 12.8 / 11.0 / 12.9%).

## Issue 58 — learner-only journal rows say 'approved' for entries the live arm refused (found 2026-11-06; FIXED in code on `main`, NOT deployed; past rows not repaired)
- Cause (verified in code and by `tests/test_long_options.py`): `options_proposer._live_refuse` replaces `entry['accounts'][acct]` with a new dict, but `shadow_learner.take` returned its own original verdict (status 'approved'); `_learner_path` then wrote that back onto the entry and journaled it.
- Verified 11-06 on the VM, read-only: of 344 learner-only journal rows, 9 say PAPER_SHADOW_LEARNER 'approved' while the account logged `live_entry_refused` for the ref and holds no live position for it (first 1cd733a3 2026-10-12, last 00e6534f 2026-11-02). Money was not affected: the locks were released by the refusal.
- Fix (#182): `take` returns the entry's final verdict. The 9 past rows are left as they are (the journal is the record; a repair would be an owner decision).

## Deploy 2026-11-06 17:18–17:24 IST — #181 + #182 to the VM, the Mini PC and the dashboard box (`main` `0297446` → `f97ec8b`)

- Mac suite 3,504 passed (before the push). VM: no job running, fast-forward clean, 102 scoped tests passed, imports OK, `alpha-trading` + `alpha-discord-bot` restarted 17:19, both active, API 401 without the key (up). Gateway tunnel rotated with the restart.
- Mini PC: fast-forward clean, 84 scoped tests passed, imports OK.
- Dashboard box: `ship_ui.sh` bundle 17:21 (new strings in the overview chunk), checkout `f97ec8b`, bridge + Streamlit restarted, desk 200 on :8080 and through the tunnel. Treasury data read with the bridge's data dir: `lock_breakdown` on all six accounts; locks over 20% of equity: 3, all in the learner.
- Issue 57: the true-equity halt is now live. Read-only preview on the 15:46 readings: PAPER_10L 12.07%, ROT 12.14%, LIVE 12.53%, LIVE_GEX 5.25%. After the close the rule abstains (readings older than 45 min). No new latch was armed at deploy.
- Issue 58: the fix is live; the 9 past rows are unchanged.
- Unverified: the Monday 11-09 latches, the first live long option and its exits, the desk viewed with the owner's key.


## Issue 59 — the daily 🔴 SYSTEM PAUSED card reports the realized drawdown (2.92%), not the true-equity drawdown that latched the halt (~12%) (found 2026-11-11; NOT fixed)
- Verified 11-11 on the VM mirror (`account_events`): `ruin_halt_latched` 11-09 09:18:27 "true-equity drawdown 12.27% >= 10% of peak equity"; every `risk_of_ruin_halt` refusal 11-09 to 11-11 names 10.86–12.36%; the `ruin_halt_card` rows of 11-10 08:05:02 and 11-11 08:05:01 say "SYSTEM PAUSED card fired (drawdown 2.92%)". 2.92% is the realized figure: realized peak Rs.12,18,281 vs realized equity Rs.11,82,750.
- Cause (verified in code on `main`): `portfolio_manager._ruin_halt_card` and `halt_banner_lines` format `drawdown_pct(conn)` (realized only, pre-#181), while the gate judges `ruin_drawdown_pct` (max of realized and true-equity, #181). The Discord card and the digest banner therefore show an owner "2.92% vs the 10% limit" for a halt the gate holds at ~12%.
- Impact: information only; the halt itself is correct and still blocks entries. Fix is to format `ruin_drawdown_pct` in both places and say which rule tripped (`ruin_halt_basis`).
- Same day, for the record: 10 Nov was an NSE holiday (Diwali-Balipratipada, `nse_calendar.py`) — no readings, no trades; nothing was missed.

## Issue 60 — Dhan Data API plan lapsed: VM blind 11-12 to 11-20 (7 sessions); one learner row settled at max loss on no data (found 2026-11-22; plan RENEWED 11-22, nothing in the system warns before the lapse)
- Verified 11-22 ~11:45 IST on the VM (read-only): `/v2/profile` `dataPlan: Deactive`, `dataValidity: NA`; the token renewed normally every morning (valid to 11-23 07:00). The owner had added funds (balance Rs.2,000), which does not activate the plan (same failure as 09-07, see the 09-10 HANDOVER block).
- Blackout window: the last real marks are 11-11 15:18–15:24 (`paper_live_positions.last_mark_ts`); DH-902 `Invalid_Access` (HTTP 451) on every historical call from 11-11 (168 in `logs/problems.jsonl` that day), then ~300–474 a day through 11-21. The exact lapse time on 11-11 was not checked. Sessions with no data: 11-12, 11-13, 11-16 to 11-20.
- Effect: open marks and `net_equity_history` frozen at the 11-11 prices (rows still written every 15 min, `marks_as_of` 2026-11-11); no new entries after 11-11 09:19 (PAPER_10L, ROT and LIVE were also halted since 11-09 by #181).
- Casualty: learner `6ff8f4b1` NIFTY 50 iron butterfly (exp 11-17) settled 11-20 00:55 by the expiry backstop as `no_price_data_max_loss`, −Rs.3,897 — the conservative fallback, not a real price. Not repaired (an owner decision; the real 11-17 close is now available from Dhan history).
- At risk if the plan had stayed off: 31 open `paper_live_positions` rows expiring 11-23 (PAPER_2L_LIVE, PAPER_2L_LIVE_GEX, learner) would have taken the same max-loss path 3 days after expiry.
- Resolved 11-22 ~12:00 IST: the owner subscribed; `/v2/profile` `dataPlan: Active`, `dataValidity: 2026-12-23`; balance Rs.1,411.18 (Rs.588.82 charged). Verified from the VM: `marketfeed/ltp` NIFTY 25,800.6 / BANK 64,635.2 and `charts/historical` NIFTY daily bars 11-16 to 11-20 returned. No service restart (each cron process calls Dhan fresh); first live session on the restored plan is Mon 11-23.
- Open: no check warns before `dataValidity` runs out, and the ops cards did not name the plan as the cause during the 7 days (they logged DH-902 lines). The next lapse is due 2026-12-23.
- Also seen: the VM's `.env` line 9 has a stray `wuet` (prints "command not found" when sourced; same as noted on the Mini PC 11-01). Harmless, not fixed.
- Follow-up 11-22 (verified on the VM): within minutes of the renewal, 11:51:43–11:54:58 IST, the held PAPER_10L-book rows settled on the restored daily bars (mostly `pre_expiry_exit` on the 11-23 expiries, priced from the 11-20 close). Realized equity: PAPER_10L Rs.11,82,750 (11-12) → Rs.11,48,429; PAPER_2L Rs.2,00,759 → Rs.1,96,350; ROT Rs.1,99,121 → Rs.1,84,692. Which process ran it on a Sunday was not traced.
- Owner reports Dhan auto-pay ENABLED for the data plan (11-22; not visible from the API — confirm the plan is still `Active` after 2026-12-23).
- Correction 11-22 afternoon (verified): the alarm DID exist — every 20:30 ops sweep 11-11 → 11-21 carried "🔴 AUTH/DATA ACCESS: DH-902 … subscription lapsed — renew the plan" (and from 11-21 "🔴 DATA BLIND: 7 consecutive sessions"), but `ops_card` was queued into the digest by the 5/day Discord budget (`discord_digest_queue.jsonl.drained`). The "Open" line above ("ops cards did not name the plan") is wrong: they named it; delivery buried it. Owner ruling 11-22: direct card outside the budget with an @mention (Sonnet lane, not built yet).
- 11-22: halts cleared by owner ruling (10L stays clear, 2L re-latched at 12.02%; ROT and LIVE had never latched). Intrinsic re-marks on the 11-20 closes put 10L/ROT/LIVE past 10% true-equity drawdown, so latches are expected Mon 11-23 once two fresh readings exist.

## Issue 60 / 59 / 61 — Sonnet lane findings (2026-11-22, branch `fix/data-plan-alert-issue59`, NOT merged, NOT deployed)
- **Issue 60, how the alarm was buried (verified in code + VM ops log):** `ops_monitor.auth_alarms` returned no `red` key. `build_card` counts an alarm RED when the key is missing (`a.get("red", True)`); the paging decision in `run_sweep` was `any(a.get("red"))`, so a night whose only alarm was DH-902 posted `ops_card`, which the Discord budget queued into the digest (log lines 11-11 and 11-12: "discord budget: ops_card queued for the next digest"). From 11-13 the DATA BLIND alarm (RED from 2 consecutive zero-capture sessions) carried `red: True` and the cards went out as `ops_alarm` (no "queued" line; Discord delivery itself is not recorded in the log, so not verified). Corrects the earlier note that every night 11-11 to 11-21 was queued.
- **Fixed on the branch:** `auth_alarms` carry `red: True`; a nightly `/v2/profile` read raises RED when `dataPlan` is not Active or validity has passed, and a paging warning within 5 days of the end; no @mention (owner ruling 11-22: skipped; the page itself goes past the Discord budget).
- **Issue 59, corrected cause (verified in code and tests):** the card and banner on `main` already call `ruin_drawdown_pct`, not `drawdown_pct`. That reading abstains from open losses when the last 2 `net_equity_history` readings are older than 45 min or not fully priced, so at the 08:05 pre-market card (and through the 11-12 to 11-20 blackout) it fell back to realized 2.92% while the latch (`ruin_halt_latched` 11-09 09:18:27) had been set on a 12.27% true-equity reading. Fixed on the branch: `ruin_halt_reading` quotes the reading, its basis and the latch's recorded reason. Only the primary account has a daily card; PAPER_2L, ROT and LIVE latches have none (not changed).
- **Issue 61 (new, NOT fixed): Dhan's chain rate limit has no error code.** On the VM 11-22 (Sunday, read-only): 4 back-to-back unthrottled `option_chain` calls for TCS 11-23 gave 1 success then 3 x `{"status": "failure", "remarks": {"error_code": null, "error_type": null, "error_message": null}, "data": ""}`; the same call paced at 6 s succeeded 6 of 6, and a replay of the earlier chain burst paced by the lane (3.5 s) succeeded for TCS 3 of 3. `dhan_guard.classify_failure` turns the all-null envelope into code `UNKNOWN` with an empty message, so logs read "UNKNOWN:" and `_chain_failure` does not call it a rate limit. The "TCS 11-23 chain UNKNOWN" seen earlier is therefore a rate-limit reply, not a TCS or expiry problem. Cause of the earlier burst is not established (something else hit the chain endpoint inside the lane; the Mini PC shares the client id, not checked). Effect: `live_pricer` skips that mark for the tick and retries on the next tick. Candidate fix: name the all-null envelope "rate limit (empty failure envelope)" in `_chain_failure`; an NSE-only expiry that does not exist (NIFTY 50 2026-11-24) returns the same envelope, so the text should say "or no such expiry".
- **Sunday 11:49 settlement, who ran it (verified in `journalctl -u alpha-trading`):** the API service's own `_auto_sync_loop` (`src/api.py:228`, every `AUTO_SYNC_INTERVAL_SECONDS` = 3600 s, weekends and holidays included) calls `plan_tracker.run_tracker`. Its pass logged "no price data ... will retry next run" at 11:46 to 11:48 (DH-902) and first resolved a spread at 11:49:53 once the plan was live; the 11:51 to 11:55 equity-curve points are the same pass booking the rest.
- **`fo_bhavcopy_lake` card (verified):** the Mac fetch works (`fo_bhavcopy.log` as_of 2026-11-20, 218 F&O stocks, 0 FAILED in `mac_auto_sync.log`; Mac lake dirs through 11-20). The ship manifest sends `fo_liquidity.json` (VM copy 11-22 12:13, fresh) but never the `data/lake/fo_bhavcopy/` directory, and the VM has no such directory (`ls`: no such file). The sweep card said "does not exist" on 10-20 to 10-22 and "7.9 days old" on 11-20; why the 11-20 card saw a directory could not be established. The desk's consumer reads `fo_liquidity.json`, so the monitor-only warning is noise about an artifact the VM never receives. Separate: a few Mac ship runs show `shipped 0/6` or `1/6` (cause not checked).

## Issue 62 — the hourly orphan-lock reconcile releases PAPER_EVENTS locks at zero (found 2026-11-23 while building #189; FIXED in code, merged to `main` 11-23, NOT deployed; VM checked 11-23: no effect yet — PAPER_EVENTS has never traded)
- **Verified in code and on a scratch database (not on the VM):** `plan_tracker._reconcile_locked` (run by `reconcile_orphan_locks`, hourly from the API's auto-sync loop) releases every active `paper_margin_locks` row whose ref has no journal row at zero P&L once it is 30 min old (`ORPHAN_LOCK_GRACE_MINUTES`). Only `eqd:` refs were skipped. PAPER_EVENTS locks (`evt:…`) never have a journal row by design, so a 2-hour-old `evt:` lock on a scratch DB was released at Rs.0 with `orphan_lock_released`.
- **Likely effect on the VM (unverified):** each PAPER_EVENTS trade's lock is freed about an hour after it opens; the settler's later `paper_release_margin` then finds no active lock (`released: False`), so the trade's P&L is written to `event_positions.pnl_net` but never reaches the PAPER_EVENTS account's `realized_pnl`, and the book's free cash is not reduced by its open premium.
- **Check on the VM (read-only):** `sqlite3 data/brain_map.db "SELECT COUNT(*) FROM paper_account_events WHERE account_id='PAPER_EVENTS' AND event_type='orphan_lock_released'"` and compare `SELECT realized_pnl FROM paper_accounts WHERE account_id='PAPER_EVENTS'` with `SELECT SUM(pnl_net) FROM event_positions WHERE state='closed'`.
- **VM check (read-only, run by the deploy session on VM `8973ff7`, reported 11-23; not re-run here):** PAPER_EVENTS has 0 `orphan_lock_released` events, no `paper_accounts` row, 0 `event_positions` (open or closed) and 0 active locks — the executor has never opened a trade on the VM, so there is nothing to repair. Why it has never traded (no qualifying cards vs not running) is NOT verified.
- **Fix (branch):** the reconcile skips locks of `portfolio_manager.ISOLATED_ACCOUNTS` (PAPER_EVENTS, PAPER_TIP_SANDBOX); their own engines settle them. Test: `tests/test_tip_desk.py::test_hourly_orphan_reconcile_leaves_isolated_locks_alone`. Past PAPER_EVENTS rows are NOT repaired (an owner decision after the VM check).
- **Deployed 11-23 04:22 IST (VM `c3601cd`, verified):** the reconcile skip is live. Separately found during the deploy (verified): 2 tests in `tests/test_node_replica.py` fail ON THE VM ONLY (`test_the_replica_installer_block`, `test_the_seed_script_is_read_only_on_the_vm_and_verifies_before_it_overwrites`) because the node scripts refuse to run on the VM host; same result on `8973ff7`, so pre-existing. And the VM `.env` has no `AUTHORIZED_DISCORD_USER_ID`, so Discord `/halt` refuses every caller (pre-existing; owner to add).

## Issue 63 — PAPER_EVENTS has never traded: every trade idea named a stock outside the VM's 9-name option list (found 2026-11-23; cause VERIFIED read-only on the VM and Mini PC; owner ruled "widen the lists"; fix on branch `feature/events-universe-widen`, NOT merged, NOT deployed, decision #191)
- **Not a broken job (verified on the VM, `8973ff7`, 11-23 ~03:30):** the cron line `35 9 * * 1-5 … src.event_engine.executor` is installed; `config.json` has `execute_enabled: true`; `logs/event_executor.log` has a run every weekday 10-26 → 11-20 (20 lines; 11-10 says "market closed", reason not checked).
- **Cards ship (verified on the Mini PC, `e28967a`):** emit runs 08:40 Mon–Fri and 21:40 daily; `logs/event_emit.log` has 54 runs since 10-21, 109 cards, 7 with a suggestion. All 7 are on the VM as `data/event_card__*.json` and all 7 are in `event_cards_seen` as `executed`; the oldest was 4 days old (limit 5). None was lost.
- **Cause:** the 7 cards carried 11 suggestions (SCI, GNFC, CONCOR, TATAPOWER, ADANIGREEN ×2, NTPC, SOLEX, BSE, PAYTM, INDIGO). All 11 rows in `event_actions` are `abstained` with "<X> has no option contract in the VM's option universe" — the universe was `LOT_SIZES` (4 indices) + `EQUITY_OPTION_UNDERLYINGS` (5 stocks). `event_positions` = 0. No later gate (expiry, chain, ask, ₹5,000 cap, paper door) has ever run live. The missing `paper_accounts` row is expected: it is created on the first `paper_request_entry`.
- **Why the ideas name stocks the VM could not trade:** the node's pre-LLM filter (`detect.in_universe`, #159) is text-only — an item passes on an index/policy term, then the LLM names whichever NSE company it thinks is exposed. This was the known limit written into #156.
- **Fix (branch, owner ruling 11-23 "widen the lists"):** PAPER_EVENTS only — `src/event_engine/universe.py` adds every non-banned F&O stock in `fo_liquidity.json` whose tier is in `event_engine.universe_tiers` (default tier1 + tier2 = 59 names on the 11-20 file) with a Dhan id. Lot sizes come from the exchange: `fo_bhavcopy.parse_lot_sizes` = traded quantity ÷ contracts per expiry, kept only when exact and agreed; on the 11-20 lake it reproduces all 9 hand-verified lots and gives lots for all 218 F&O stocks. An extension stock gets the stock entry floor and the 7-day forced exit (the house `is_equity_option` knows only the 5 core stocks and would have held it to the 2-day index window). The tip desk's door (`executor.instrument`) is unchanged. Tests: `tests/test_event_universe.py` (13).
- **Replay of the 11 past ideas on the branch (Mac files, read-only):** 6 would pass the universe gate (ADANIGREEN ×2, NTPC, BSE, PAYTM, INDIGO); CONCOR and TATAPOWER are `illiquid` (outside the default tiers; neither has a Dhan id today); SCI, GNFC, SOLEX have no options. Passing the universe gate is not a trade: the ₹5,000 cap still refuses a lot whose premium × lot size is larger (NTPC lot 1,500, INDIGO 150), and the chain/ask gates still apply.
- **By-id chain path (verified in `logs/chain_archiver.log` on the VM):** the tier-1 extension captured 13–20 names a night by Dhan id until the data-plan blackout; the last 7 runs show `0/15`, `0/17`, `0/22` ×5, inside the data-plan blackout (Issue 60); the 11-20 run logged CA-BLACKOUT for all 9 core underlyings too (other nights not checked). `data/lake/chains/indigo` and `bse` hold days through 11-06.
- **Found on the way (NOT fixed, owner's call):** (1) NSE revised lot sizes for the Jan-2027 contracts (HDFCBANK 650→750, INFY 400→500, TCS 225→250, NTPC 1,500→1,600, PAYTM 725→325); `options_proposer.EQUITY_OPTION_UNDERLYINGS` hard-codes the old lots, so the primary books would mis-size a Jan-2027 stock contract. (2) The Mini PC's `data/fo_liquidity.json` and `data/darling_ids.json` are dated 10-16 (read 11-23); the widened news filter there would use 10-16 tiers.

## Issue 64 — the main books' stock-option lot sizes were a typed table; NSE revised the Jan-2027 contracts (found 2026-11-23 under Issue 63; FIXED in code on branch `fix/exchange-lot-sizes-issue64`, NOT merged, NOT deployed)
- **What the exchange says (verified on the Mac, read-only):** `fo_bhavcopy.parse_lot_sizes` on `data/lake/fo_bhavcopy/2026-11-25/fo.csv` gives HDFCBANK 650 / 750 / 750, INFY 400 / 500 / 500, TCS 225 / 250 / 250 for the 2026-12-29 / 2027-01-25 / 2027-02-23 contracts; RELIANCE 500 and ICICIBANK 700 unchanged on all three. The 11-20 file gives the same Dec and Jan numbers.
- **Where the lot was read:** one place for the main books — `options_proposer.build_proposal` picked `EQUITY_OPTION_UNDERLYINGS[sym]` and put it in `spread["lot_size"]`; plan_tracker P&L and frictions, live_pricer, the OMS ticket, live_bridge, the Shadow Learner and the learner's long options all read that field afterwards. Two side doors typed it again: `run_proving_court.chain_from_lake` (shadow court) and the tip desk's `resolver.resolve` (through `event_engine.executor.instrument`). The equity desk trades shares, no lot. `trade_planner` puts a lot (indices only; a stock gets 35) on its informational playbook line only — not changed.
- **Fix:** `options_proposer.lot_size_for(underlying, expiry)` → (lot, source): an index keeps `LOT_SIZES`; a stock takes the `lots` map on its `data/fo_liquidity.json` row for that expiry (#191), else today's typed lot. The proposer, the court and the tip desk use it; the proposal's `sizing` records `lot_size` and `lot_source` (`exchange` / `table`). No age check on the file: a contract's lot does not move with the ban list.
- **Not yet true on the VM:** the lots map exists only once `feature/events-universe-widen` (#191) is deployed and the next bhavcopy run rewrites `fo_liquidity.json`. Until then this fix falls back to the typed table (today's behaviour). Open positions are untouched (their lot is stored on the row). Nothing opened on a Jan-2027 stock contract yet: the main books' stock entry floor is 12 days and Dec contracts are tradeable to ~12-17.
- **Tests:** `tests/test_exchange_lot_sizes.py` (11). Full suite 3,629 passed on the branch (11-26).

## 2026-12-04 — Issues 62, 63, 64 DEPLOYED (VM + Mini PC on `9283918`, after the close; owner go 12-04)
- VM: scoped tests 152 passed; services active; health ok; cron 47 lines unchanged. Issue 62 (merged 11-23) is on the VM from this deploy too.
- Mini PC first `node_fo_liquidity.sh` run (#192) 15:47 IST shipped `as_of 2026-12-03` with lots on 218/218 symbols. VM afterwards: `lot_size_for('HDFCBANK.NS','2027-01-25')` = `(750,'exchange')`, `'2026-12-29'` = `(650,'exchange')`. Issue 64 is live from here.
- Not yet observed: a PAPER_EVENTS trade on a widened-universe stock (Issue 63), and the Mini PC's 19:30 ship of the 12-04 file.

- **12-05 check (Sat 10:00 IST):** the 12-04 file reached the VM at 17:53 IST (`as_of 2026-12-04`, lots on 218/218). It came from the `@reboot` catch-up, not the 19:30 slot: the Mini PC booted at 17:46. Every later run logged `already_shipped`. The Mini PC booted 6 times between 12-04 17:46 and 12-05 09:21. Two sessions ended with a clean shutdown (07:16, 08:41); three ended abruptly (19:18, 08:35, 09:19). Whether those were power cuts is not established.

## 2026-12-07 (Mon) — mid-session check, ~10:15 IST (read-only, automated; first live session on `9283918`)
- **Machines:** VM on `9283918`; `alpha-trading`, `alpha-discord-bot`, `cloudflared-tunnel` all active; `/api/health` ok (paper-only); `staleness_guard`: all artifacts fresh. Mini PC: not reachable from the Mac within the timeout (ssh hung, no output) — not judged from its side; its F&O file is judged from the VM instead.
- **PAPER_EVENTS (#191):** the 09:35 executor run saw 2 cards / 5 ideas, all abstained, 0 entries, `event_positions` = 0. ASIANPAINT (a name outside the old 9) → "illiquid, outside event_engine.universe_tiers" (the first widened-universe gate firing live — a refusal, not a trade). RELIANCE fixed/llm → one lot Rs.13,525 / Rs.15,350 > Rs.5,000 cap. HDFCBANK fixed → Rs.10,425 > cap; HDFCBANK llm → `same_strike` (covered by the fixed path, which was refused). No widened-universe stock has yet reached the cap/chain gates, so no first-ever PAPER_EVENTS trade. Settler: no positions held.
- **Lot sizes (Issue 64):** `data/journal.jsonl` last modified 12-05 12:37; it has no rows dated 12-07 yet, so nothing to check. Not observed live today.
- **F&O file (#192):** VM `data/fo_liquidity.json` `as_of` 2026-12-04 (expected for a pre-evening Monday), 218 symbols, 218 with lots. Mini PC `fo_liquidity.log` not read (unreachable).
- **Books at 10:15 (net = equity incl. open marks; start Rs.2,00,000 unless noted):**

| Account | Realized | Unrealized | Net equity |
|---|---|---|---|
| PAPER_2L | -3,650 | 0 | 1,96,350 |
| PAPER_2L_ROT | -15,308 | -13,241 | 1,71,452 |
| PAPER_2L_LIVE | -10,509 | -12,775 | 1,76,716 |
| PAPER_SHADOW_LEARNER | +56,671 | -2,31,277 (21 open) | 25,395 |
| PAPER_2L_LIVE_GEX | -11,812 | 0 | 1,88,188 |
| PAPER_TIP_SANDBOX (start 20,000) | 0 | 0 | 20,000 |

  Learner net was already 30,529 at the 12-04 15:45 mark (26,672 on 12-03), so its large open loss is not new today. No `paper_account_events` rows dated 12-07 (no new fills, exits or refusals yet today). Last events were 12-04 15:30 (pending locks expired; learner entry refused "market closed at approval"). Market loop log today: NIFTY MID SELECT no proposal (R:R 0.97 < 1.5); learner long_call rejected by the Rs.15,000 premium cap (#182); a live-account SELL 1080PE abstained on a quote >50% off last.
- **Errors:** no log file modified today contains `Traceback`.
- **Not read / unverified:** Mini PC state; journal lot sizes (no rows); the learner's 21 open positions were not itemised.

## 2026-12-23 (Wed, ~20:00 IST) — why the main books stopped entering: auto-approve has been paused since 11-09 (VERIFIED read-only on the VM; not a code fault)
- **Cause:** `data/human_pulse.json` on the VM has `last_human_action` 2026-09-25. `config.json` `auto_approve_unsupervised_days` = 30, so `human_pulse.auto_approve_tripped()` turned True on the 31st weekday, 2026-11-09. It returns True today (63 weekdays). The last approved main-book entry is dated 2026-11-06. Since then every proposal stays `pending_approval` and its lock expires at 15:30. The "unsupervised" card's `alerted_at` is 2026-11-23.
- **This corrects the 12-04 HANDOVER**, which dated the stop to ~11-24 from `venue_fill` rows and listed the 2.5% cap, no-quote and GEX refusals first. Those refusals are real, but on PAPER_10L the pause alone stops every entry.
- **To re-arm:** any human Approve/Reject (Discord `/pending`, or `--review-pending`). Owner's call; not done by the agent. `/pending` does not need `AUTHORIZED_DISCORD_USER_ID` (read in code, not tapped).
- **Books 12-04 15:30 -> 12-23 16:45 (net):** 10L 10,76,328 -> 10,50,424; 2L 1,96,350 unchanged; ROT 1,71,484 -> 1,72,452; LIVE 1,76,691 -> 1,77,435; LIVE_GEX 1,88,188 unchanged; learner 30,529 -> -1,436. PAPER_EVENTS: 0 positions ever.
- **12-23:** two HDFCBANK spreads (`7da29e4f` -12,240, `8be5df84` -24,708) closed at the pre-expiry exit; the 10L daily breaker tripped at 3.319% and blocks entries for the day.
- **Dhan plan renewed:** `/v2/profile` reads Active, valid to 2027-01-23.
- **Open: `cross_asset` captures 0/6 commodities.** All contract ids are expired (CRUDE 11-19; ZINC, COPPER, ALUMINIUM 11-30; GOLD, SILVER 12-04). Not fixed.
- **Mini PC:** not reachable from the Mac because Tailscale is stopped on the Mac. The VM received the `as_of 2026-12-23` F&O file at 19:30, so the node is running.

## 2026-12-26 (Sat) — follow-up to 12-23: the auto-approve pause removed (#193) and DEPLOYED to the VM on `e08e72b`
- Before the deploy the VM's `human_pulse.json` still read `last_human_action` 2026-09-25, so the pause was still on.
- `human_pulse` and its config key deleted by owner directive. Mac full suite 3,628 passed; VM 120 scoped tests passed; services restarted 15:34:19, health ok, no error lines after the restart.
- No halt latched on any paper account (read-only query). Not yet verified: a live auto-approval, which needs a market session.
