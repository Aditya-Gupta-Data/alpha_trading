# PROJECT_TIMELINE.md — how this system was built

**284 commits, 22 active days, 2026-06-24 → 2026-07-25.**

Every entry below is derived from git history — commit subjects, bodies and
dates. Where the record is ambiguous, this file says so rather than guessing.
This is the *narrative* record; the *reasoning* record is
[DECISIONS.md](DECISIONS.md) (numbered, append-only), and the *incident* record
is [docs/observation_week_ledger.md](docs/observation_week_ledger.md).

A note on dates: commit author-date and merge order do not always agree.
Several 07-10 commits landed on main on 07-11 via PRs #1/#2, and the DH-905
throttle fix (authored 07-22) only reached main on 07-25. Counts below use
author date.

---

## Act I — a personal alerting tool (June)

### 2026-06-24 · 10 commits · *Project birth*
Initial scaffold, a design doc, and a read-only web dashboard shipped as the
"Phase 1 milestone". A duplicate web app was retired the same day and a master
roadmap seeded.
> `d08e5a5` Initial scaffold · `c0ec652` read-only web dashboard (Phase 1 milestone)

**Then nothing for ten days.** Git offers no explanation for the 06-25 → 07-04
gap, so none is claimed here.

---

## Act II — from tool to engine (early July)

### 2026-07-05 · 5 commits · *The engine appears*
"Phase 4 complete" lands the functional Python trading engine: alerting,
suggestions, paper trading, trade plans, plan tracking, news sentiment and a
rule-based forecast loop. The remote dashboard is merged in and the decoupled
branch strategy written down (main = engine, lovable-ui = frontend).
> `e88f92b` Phase 4 complete — functional Python trading engine backend

### 2026-07-06 · 20 commits · 🏁 *Real market data + the Brain Map*
Two milestones in one day. A unified local FastAPI REST layer (`src/api.py`),
and the market-data source swapped from yfinance to the **DhanHQ real-time Data
API**. Then Phase 6 "Brain Map" is built end to end: SQLite engine → memory
ingestion + journal short_ids → wired into `forecast.py` → an automated
post-mortem analyst closing the feedback loop.
> `f1243aa` migrate yfinance → DhanHQ · `61f1c3b` Brain Map feedback loop closed

### 2026-07-07 · 5 commits · *Reasoning and replay*
Graph reasoning (Phase 6C), Discord approval buttons, a Random-Forest "Skeptic
Agent", and the Time-Travel Simulator for historical replay through the real
pipeline.
> `ba1fa2d` Phase 7 Time-Travel Simulator

### 2026-07-08 · 19 commits · 🏁 **THE VM BECOMES THE ENGINE**
The heaviest subsystem-per-commit day to date: Phases 6E–6J in sequence
(temporal signal decay, execution bridge, capital/margin manager, market-hour
adapter, options planner, portfolio realism) plus the Phase 7A master
scheduler. DhanHQ V2 headless PIN+TOTP auth replaces the deprecated renewal,
with credentials moved into GCP Secret Manager. The day ends with migration
complete — **the Mac is no longer required during market hours.**
> `2e8d97f` The VM is the engine · `815db44` Phase 7A Master Scheduler

---

## Act III — observation week: it meets reality (07-09 → 07-14)

### 2026-07-09 · 21 commits · *First live-operation day*
Three production hotfixes, including two response-shape double-nesting bugs
that had been **silently blocking every single proposal**. The observation-week
ledger is started — the discipline of recording verified facts about failures
begins here. Evening brings a large planning burst (~11 doc commits).
> `5fe5647` get_expiry_list double-nesting silently blocked EVERY proposal

### 2026-07-10 · 33 commits · 🏁 *Busiest day; the weekend deploy*
Eight numbered "local scratchpad" phases built explicitly **not deployed**
during observation week (self-healing token, cooldown persistence, MFE/MAE
expectancy, auto-approve gate, threat mitigation, event-driven dashboard,
semantic resonance, single-Dhan-consumer snapshot), then a refinement pass
fixing all 10 review findings, then the deploy itself. Separately,
`HOLY_GRAIL_PLAN.md` opens a new track: data lake, deals backfill, evidence
substrate, and the loss-permanence invariant.
> `374bead` executed weekend deploy (VM on bf9dc77) · `283cde3` HOLY_GRAIL_PLAN

### 2026-07-11 · 31 commits · 🏁 **THE PROVING HARNESS**
Phases 2→5 completed and merged in a single day. Phase 2 closes a timelock
harness and **two real lookahead holes**. Phase 3 lands the composition law.
Phase 4 — the proving harness — completes: statistical gates, pattern registry,
walk-forward trials, drift monitor, **placebo false-discovery meter**, weekly
digest. Phase 5 ships the pattern miners. A 3-year NSE deals backfill completes
(75,600 deals).
> `9429f4b` placebo FDR meter + weekly digest — Phase 4 COMPLETE

### 2026-07-12 · 2 commits · *Ops*
NSE 403s fixed (each fetcher needs its own endpoint-owning Referer), and a
by-design VM false alarm silenced.

### 2026-07-13 · 3 commits · *Risk containment after an incident*
A 9-spread correlated pileup was observed live. An exposure gate (one open
spread per underlying+direction, enforced *before* the margin gate) and a
trend-flip exit advisory land the same day.
> `2823367` exposure gate + trend-flip exit advisory (decision #68)

### 2026-07-14 · 4 commits · *Exit mechanics*
Intraday profit-take square-off priced on real option-chain quotes, with a
model-vs-market divergence guard, plus a Discord `/pnl` command.

---

## Act IV — realism, research, and a second desk (07-15 → 07-20)

### 2026-07-15 · 20 commits · *Realism and the department map*
Paper fills now cross the bid-ask (no more free entries). Stale NSE lot sizes
corrected to the Jan-2026 SEBI revision. Portfolio-level Greeks advisory,
risk-adjusted track-record metrics, and an official-RSS ingestion pipeline.
**ARCHITECTURE.md is rewritten as the 7-Department Manager map** — the
organizing idea the codebase still uses.
> `412e57e` honest paper fills · `cfdeeaf` ARCHITECTURE as the Department map

### 2026-07-16 · 15 commits · *Anti-false-discovery hardening*
A noise-injection regression suite and block-permuted "Noise v2" run through
the real simulator — the end-to-end false-discovery check. Phase-5 miners go
on a gated nightly cron. Universe expands to 18 verified NIFTY-50 cash
equities.
> `8e4857a` noise-injection suite — the end-to-end false-discovery regression

### 2026-07-17 · 7 commits · 🏁 *Department 8 is created*
A master deployment of the accumulated smart-money and regime-filter work
(suite 1,088 green). A Shadow Equity Engine telemetry frame and the Daily CEO
Brief land. Review #2 rulings create **Department 8 (Analysis)**.
> `6d89eb4` Master deployment: Smart Money radar + regime filters

### 2026-07-18 · 14 commits · *The research department*
An annual-report forensic pipeline is built, hardened against benchmarks, and
given a Gemini synthesis layer. A citation-grading bug (Issue 17) is fixed and
its blast radius honestly logged as Issues 18–20. On the risk side, entry-time
VIX-stress margin and a composed halt list.

### 2026-07-19 · 8 commits · 🏁 *The Darling Pipeline*
Equity research is built in two phases the same day: NSE results clerk + quant
screen + queue, then a dynamic pricer and equity halt stack — joined by a
bhavcopy clerk for daily EOD bars and a 1–100 Valuation Normalization Engine.
> `7f9c7f5` Darling Pipeline Phase 1 · `68709f6` Valuation Normalization Engine

### 2026-07-20 · 17 commits · 🏁 **CAPITAL ARCHITECTURE**
The largest single-day escalation in the repo. RIPE grading is scrapped for a
7-tier lifecycle. Then, in sequence on the same night: **the equity desk goes
live on paper capital** (#79), **a firm treasury routes capital dynamically
between the two desks** (#80), and **adaptive sizing** driven by trade
autopsies (#81).
> `e3196e4` equity desk live · `1bd8f58` firm treasury · `2a69f75` adaptive sizing

---

## Act V — autonomy and the macro brain (07-21 → 07-24)

### 2026-07-21 · 5 commits · 🏁 **THE AUTONOMOUS RUN IS ARMED**
The equity desk goes VM-native in one firm database: equity notional locks pass
through the same door as options margin, one atomically-updated treasury row,
and the Mac is reduced to analysis-only artifact shipping. A clean-sheet
₹2,00,000 pool, a ₹10,000 per-trade hard cap, a crash pager, and a 5-per-day
Discord budget. Suite 1,460 green. An internal bug ledger and the "Thursday
Protocol" land the same day.
> `0c1cb56` the autonomous run (#83/#84) · `6a6da53` bug ledger + Thursday Protocol

### 2026-07-22 · 5 commits · *Triage, then a pivot*
Thursday-Protocol triage of the autonomous run: 55 logged items, **one real
code bug**. A host-wide Dhan throttle is written to kill DH-905 rate-limit
bursts (it would not reach main until 07-25). Then the strategic turn: a
Brain-Map MCP server prototype, the cycle-hunter plan, the Speed & Scale
workflow protocol, and a planning-only Macro Regime Engine blueprint.

### 2026-07-23 · 22 commits · 🏁 **THE MACRO REGIME ENGINE**
Built essentially end to end in one multi-agent sprint. M1 macro lake (FRED
globals + NSE indices), the one featurizer and episode catalog, **M2 banded
multivariate DTW fingerprinting**, then core-channel clustering with slow-burn
horizons, M3 playbooks and the M4 declaration tracker. On top: `macro_nightly`
as the VM heartbeat **starting the 60-session scoring clock**, the AD-1→AD-4
unsupervised auto-discovery and significance layers, and a fingerprint cache
that took `declare()` from 1,840s to light enough for an e2-micro.

The result the team did not script: with the catalog at 20 shocks and 7
slow-burns, **archetypes grouped by data rather than by human labels** —
Ukraine clustered with the taper tantrum. Docs record the "Stealth Mode" pivot
the same day.
> `b6932ed` M2 fingerprint engine · `0cc9c9f` macro_nightly starts the clock

### 2026-07-24 · 14 commits · 🏁 **STAGE B — THE FORWARD CLOCK**
Two workstreams. *Stage A* hardens pre-2019 sector history with an
out-of-sample tracking-error validation protocol, and falls back to local CSVs
after Tata Motors proved unfetchable. *Stage B* builds forward scoring: the
SB-1 scorer core, SB-2 wired into `macro_nightly` as a fail-open fourth stage,
and SB-3/SB-4 the forward scoreboard and graduation rules — the machinery that
decides whether an in-sample "PREFER" actually confirmed live.
> `b641f92` SB-1 scorer core · `1c7ae0c` SB-2 wired into macro_nightly

---

## Act VI — hygiene (07-25)

### 2026-07-25 · 5 commits · *The CTO session*
A four-phase hygiene sweep with no new trading logic.

**Phase 1 — the Great Purge.** An AST dependency trace from every real
entrypoint (24 VM crons, 3 Mac crons, 2 LaunchAgents, systemd services,
`.mcp.json`) classified all 152 `src/` files. 12 dead modules moved to
`research_archive/` with their tests. Two findings the trace surfaced: the
`macro_nightly` cron existed on the VM but was **missing from the installer**
(it would have vanished on the next re-run), and `decay_engine.apply_decay_sweep`
is scheduled by nothing — graph-edge decay has never run in production.

**Phase 2 — the heartbeat.** `macro_nightly` now fires one Discord health card
per run: `[🟢 FRED: OK | 🟢 Indices: OK | 🟢 Declare: OK | 🟢 Scorer: OK]`.

**Phase 3 — the speedup.** The suite went from **14m09s to 1m23s** with all
1,589 tests still passing. Three files were reaching real external systems: one
fired 84 live quote calls per test against the production watchlist, one slept
on the real rate-limit throttle, and one ran real Ollama inference. All three
were correctness bugs as much as speed bugs — what CI ran depended on the host
it ran on.

**Phase 4 — this documentation.**
> `1003611` the Great Purge · `331b42c` heartbeat card · `48e15a8` 10x speedup

---

---

## Daily log (auto-generated)

Entries below are written by `scripts/wrap_session.sh` at the end of each
working session — the raw record. The hand-written Acts above are the
narrative, and the script never touches them: it splits this file at the
marker and only ever edits what is below it. Re-running on the same day
regenerates that day's entry rather than duplicating it.

<!-- WRAP_SESSION:INSERT_BELOW -->

### 2026-12-31 · 3 commits · 51 files touched

- `f1e1783` feat(isle-duel): small-phone and screen-reader fixes, setup guide; docs: handover
- `b50ee8e` feat(isle-duel): browser client, computer opponent, Mini PC installer
- `6d90273` feat(isle-duel): rules engine, bots and authoritative multiplayer server


### 2026-12-26 · 2 commits · 19 files touched

- `c5ae170` docs: 12-26 — #193 deployed to the VM
- `e08e72b` feat(proposer): auto-approve no longer pauses when the owner is away (#193)


### 2026-12-04 · 3 commits · 21 files touched

- `4acc27e` docs: 12-04 deploy of #191 + Issue 64 + #192 — HANDOVER state, ledger note
- `9283918` feat(ingestion): the Mini PC builds and ships the F&O liquidity file; the Mac no longer does (#192)
- `f4331b9` fix(sizing): stock options sized on the exchange lot for the contract's expiry (Issue 64)


### 2026-11-23 · 11 commits · 43 files touched

- `946c141` docs(handover): 11-23 04:22 — #189/#190 + Issue 62 deployed to the VM (c3601cd); inert until the owner adds the Discord ids
- `c3601cd` docs: #189/#190 + Issue 62 fix merged to main (owner go 11-23); not deployed
- `beb369b` fix(tip-desk): review fixes — 60 s gateway timeout behind the chain lane, typing indicator, Dhan app symbols in Order details (#189)
- `578dcb5` feat(tip-desk): Arm 2 — record and grade the tipster's direction calls, 1D/5D (#190)
- `a60ca54` docs(ledger): Issue 62 VM check — PAPER_EVENTS never traded, nothing to repair (#189)
- `ec24b5a` test(tip-desk): replay the 11-17 NIFTY 25400 CE tip — T1 booked, rest trailed out at the T1 stop (#189)
- `df6231a` feat(tip-desk): owner-pasted Discord tips -> 1-tap paper cards on isolated PAPER_TIP_SANDBOX (#189)
- `319271c` docs(handover): 11-23 correction — owner will not trade by hand; real-order path requested, not built (Rule 7 stands)
- `8089cde` docs(handover): 11-23 ~02:00 — #187 no paper freezes, #188 owner trades filed apart, VM 8973ff7
- `8973ff7` feat(risk): 10% drawdown line recorded not enforced on paper books (#187); owner's real Dhan trades filed apart by recon (#188)
- `b991c9a` docs(handover): 11-23 pre-open — Issue 59+60 fixes deployed (VM 49ce242), data-gap thread closed


### 2026-11-06 · 16 commits · 59 files touched

- `d17d6cc` feat(notebooklm): dated file headers, stale warnings, current-state preface; drop archive_v0
- `7b26e46` fix(notebooklm): Drive Docs are docs-only; code/config packs need --with-code
- `cdf7c63` feat(notebooklm): packs as auto-syncing Google Docs, hourly Mac LaunchAgent from origin/main
- `e28967a` docs: #186 propagated shadow calls — MODULES row + decision
- `6ea9897` feat(graphrag): shadow forward test grades PROPAGATED calls — sector/commodity/policy edges traced to companies without look-ahead (#186)
- `3b08a23` docs: handover 11-06 night — shadow feeds #184 + forward test #185 live on the Mini PC
- `ee4213a` feat(graphrag): forward test for the news shadow — next-open entry, 1/3/5 sessions, shuffled-ticker placebo, node cron 22:10 (#185)
- `94e74d2` docs: counts after rebasing onto #184 (184 decisions, 3,516 tests); BRANCHES snapshot
- `f8f4cd7` docs: BRANCHES snapshot after the refresh commit
- `cffbd79` docs: refresh overview docs to 2026-11-06; branch report, accounts page, docs index, NotebookLM packs
- `04a8212` feat(graphrag): 15 shadow-only news feeds (BS, BusinessLine, Mint, ET, RBI, SEBI); shadow cap 600 (#184)
- `aa599f1` docs(handover): #183 desk rework live on the dashboard box
- `5466ead` feat(desk): #183 overview = market read + simple returns chart; Portfolios tab; Needs attention removed
- `72ed057` docs(handover): #181 + #182 deployed to VM, Mini PC and dashboard box (f97ec8b)
- `3c35ce2` feat(learner,desk): #182 learner long options, capital pies, per-trade drill-down
- `6d71499` fix(risk): #181 true-equity ruin halt, wings-first at every sweep, legacy margin repair


### 2026-11-03 · 4 commits · 10 files touched

- `2d45447` docs: HANDOVER — 11-03 alt-data fleet merge + cron #39
- `6ebc068` feat(alt-data): nightly fleet wrapper + cron #39 (23:00 IST) + MODULES rows
- `e4eeb08` feat(alt-data): add BaseAltDataScraper scaffolding, MoRTH Vahan auto scraper, and GeM tenders scraper
- `cdd40e9` docs(decisions): #176 deterministic NSE label triage replaces the naive keyword veto


### 2026-11-02 · 9 commits · 19 files touched

- `3b5a82e` docs: handover 11-02 session wrap — merged state, owner deploy steps, Tuesday checks
- `792a4d7` docs: handover 11-02 — market-vs-skill results from VM data
- `9c354b2` feat(tools): market-vs-skill study — did we time the market or just ride it?
- `b4aabe3` fix(journal): carry regime_read onto journal entries; handover — study results from VM data
- `b34628c` docs: handover 11-02 — correct the deploy steps (scheduler cron, dashboard box)
- `a9c0c09` docs: handover 11-02 — performance review, darling pricing + two read-only studies on branch
- `a85f561` feat(tools): direction bias study — has the bearish lean paid, and where does it come from
- `a91bc53` feat(tools): ratchet near-miss study — what an earlier breakeven rung would have saved/cost
- `496b8f1` feat(dashboard): price the darling book from the desk's own quotes


### 2026-11-01 · 3 commits · 11 files touched

- `5e6483c` fix(preflight): ${leaked} before an em dash — macOS bash read it as part of the name (test_mininode red)
- `a86cfe4` docs: handover 11-01 (GraphRAG news shadow #174/#175 live on Mini PC) + ledger Issue 54
- `400cf7e` feat(graphrag): shadow graph learns all 2,590 NSE companies, not only the option universe (#175)


### 2026-10-28 · 11 commits · 37 files touched

- `b8c0410` docs: HANDOVER — Issue 53 fix deployed (0ee0492)
- `0ee0492` fix(learner): a skipped learner attempt writes no journal row — no more duplicate hypothetical outcomes at expiry (Issue 53)
- `57fd377` docs: HANDOVER + ledger — #161 deployed: expiry fallback + PAPER_2L_LIVE_GEX (84eb500), box bridge + UI
- `84eb500` feat: expiry liquidity fallback (Issue 52) + PAPER_2L_LIVE_GEX, a live-quote GEX-steered book (#161)
- `f9b15da` docs: HANDOVER + ledger (Issue 52) — #160 deployed: sector bars from the Mini PC, GEX steering for PAPER_2L (444e8bf)
- `444e8bf` feat: sector bars move to the Mini PC; GEX steering for PAPER_2L only (#160)
- `17e0c7c` docs: HANDOVER + ledger — Live Book portfolio filter shipped to the dashboard box (48aac47)
- `48aac47` feat(desk): Live Book portfolio filter beside the strategy filter — exact account-name match
- `197df34` docs: HANDOVER + ledger — #159 deployed to VM, Mini PC and the dashboard box (db89b0b)
- `db89b0b` fix(scheduler): a calibrated GEX read with no S* in the grid names its zone on the open card, not 'no calibrated read' (#159)
- `fc4721f` feat: one dual-axis portfolio chart with an as-of tooltip; pre-LLM option-universe filter; calibrated GEX into the session playbook (#159)


### 2026-10-23 · 5 commits · 35 files touched

- `972c6e1` docs: HANDOVER + ledger — #158 deployed to VM and Mini PC (9b609ea), executor on, first card re-assessment (SCI/GNFC resolved, both abstain on the VM)
- `9b609ea` feat: final structural gaps — event card re-assessment, index materiality, announcement-date guard, one learner entry per session, executor on, fo_bhavcopy dated by fo_liquidity (#158)
- `ccfb094` docs: HANDOVER + ledger (Issues 49-51) — #157 deployed to VM and Mini PC (e486d58), VM disk rescued, Mini PC power losses
- `e486d58` fix: post-audit remediation — uncapped learner, gate-first refusals, designed blocks off the ops count, stale-trade marks, event LLM budget, daily GEX cron (#157)
- `95acfdf` feat(ops): weekly_audit.py — read-only weekly architecture audit from the live files, prints only the WEEKLY_AUDIT_REPORT block


### 2026-10-21 · 3 commits · 30 files touched

- `87a681a` docs: restore EVENT_ENGINE_PLAN.md as the historical plan (superseded by decision #156)
- `d6098e7` feat(events): event engine 1.1 — policy events auto-execute long OTM options on the isolated PAPER_EVENTS book (decision #156)
- `9b18774` test(mininode): the home-lane block after #149 — section 2 is the scrip master, one @reboot line


### 2026-10-17 · 6 commits · 30 files touched

- `2d34dd9` docs: HANDOVER — #148 FreeLLMAPI + #149 LLM jobs on the Mini PC; node at f74a5a4, Mac agents and FreeLLMAPI install pending (order matters)
- `f74a5a4` feat(ops): edge miner + weekly evolution move to the Mini PC only (decision #149)
- `5b17753` feat(llm): FreeLLMAPI router replaces Ollama as the LLM endpoint (decision #148)
- `2d4f674` docs: HANDOVER — Mini PC live as the analytics hub (#146/#147): main bd53bf3, seeded from the VM, 19-line schedule, guard proved
- `bd53bf3` feat(ops): the Mini PC leaves out the book jobs too (decision #147)
- `eb82ad2` feat(ops): role separation — the VM is the only execution node, the Mini PC the analytics hub (decision #146)


### 2026-10-16 · 2 commits · 30 files touched

- `5c628a1` docs: HANDOVER + ledger — #145 deployed to the VM (b7f923b), desk halt cleared 16:19:34, dashboard box shipped
- `b7f923b` fix(risk): Architect rulings #145 — debit-spread margin, 2.5% one-lot hard cap, real-quote P&L, learner double count, desk reset count, graph date axis


### 2026-10-11 · 1 commits · 5 files touched

- `609ff2c` feat(ops): node_health_check.sh — read-only 'is the Mini PC working' check, run from the Mac over ssh


### 2026-10-10 · 9 commits · 38 files touched

- `27f0c63` docs: how to reach the Mini PC — user mini_pc1, LAN + Tailscale addresses, Mac ssh alias, why a cloud session cannot
- `cf9beea` feat(ops): node REPLICA trial — the VM's whole schedule in parallel on the Mini PC, nightly reconcile against the VM, Discord label minipc1 (decision #144)
- `d174347` fix(ops): bootstrap_node_from_mac — one ssh probe, LAN address + mini_pc1 user as found on the box; HOME_NODE_SETUP records the real box
- `887dd2e` feat(ops): one-command home-node build from the Mac — bootstrap_node_from_mac.sh + bootstrap_node.sh
- `08c1e73` feat(ops): node_preflight.sh — read-only readiness gate for the Mini PC before the shadow install
- `f82bc12` docs: HOME_NODE_SETUP — the Mini PC as an always-on Ubuntu Server, blank install to shadow trial
- `12b67f0` feat(ops): home node SHADOW TRIAL — parallel week beside the Mac, ships nothing (decision #143)
- `731a85a` docs: HANDOVER — M1 seams deployed to the VM (78671dc), migration dry-run PARITY ok, learner seed gap noted
- `78671dc` feat(ledger): implement M1 bucket routing seams (#141)


### 2026-10-09 · 44 commits · 111 files touched

- `7c2563c` feat(m1): additive multi-bucket ledger schema + views, migrate_m1_buckets.py (dry-run default, PARITY-gated apply), switch off; tests pin the learner/bucket switches (decision #141)
- `8624c05` docs(m1): multi-bucket ledger blueprint — portfolios, capital_allocations, per-bucket locks/halts, additive migration, routing
- `f626e4e` docs: Shadow Learner DEPLOYED + ARMED on the VM (0b1b2f2); config shadow_learner_enabled true in the repo; HANDOVER/MODULES/ledger
- `0b1b2f2` feat(learner): grant infinite budget to PAPER_SHADOW_LEARNER and fix tests (#140)
- `a4576ac` feat(learner): fund PAPER_SHADOW_LEARNER (Rs.2L, paper-only data bucket; #140, owner-authorised)
- `8bb3289` feat(learner): the Shadow Learner — PAPER_SHADOW_LEARNER takes raw setups on crossed quotes, exempt from the advisory vetoes, the #68 slot and the loop cooldown; its own margin wall, cadence and Court rows (decision #140; switch off)
- `256ad24` docs: DEPLOYED 94b4c06 to the VM (#135, Chunks 3-6, rulings #139) after a clean open-book dry-run; K2 repaired; HANDOVER + ledger
- `970f127` docs: HANDOVER — audit pipeline complete, rulings #139 locked, VM deploy checklist
- `3a06ff5` feat(rulings): Architect rulings closing the audit — stale approvals ON 1d (B1), text door through the budget gate (B3), renewal pages at once (F2), λ=0 edges exempt from vol_bridge (K1), weekly recalibration on the VM Fri 22:00 (E3); decision #139
- `710908a` docs: HANDOVER — Chunks 5 and 6 closed in code; deploy bundle, K1 ruling before deploy, K2 repair tool, Dhan plan 10-10
- `8590aed` fix(audit-c6): own-stop strong-sell (E1), intraday trail extreme (E2), entry-day close (E4), darling gate ignores block telemetry (E5), Mac-era rows never revoked (E6), unfilled exit tickets cancelled (E7), MCP sim labels (K4); K2 repair tool; renewal retries transport-only; decision #138; K3 ledger correction
- `49cc348` fix(audit-c5): Batch C — undated flows never 'today' (Q7), throttle slot clamp allows a queue (F3), disk RED + log rotation cron #35 (F6), mirror-push ssh cannot hang (F9)
- `4678114` fix(audit-c5): Batch B — stale-LTP legs refused (Q4), deals stamped with their report date (Q3), unusable news score = stale (Q6), absent strike abstains (Q8), token renewal retries + page (F2), DH-906 wording (F4), refused quotes log their code (F5), macro_nightly heartbeat (F7), Gemini line (F8)
- `13476ac` docs: HANDOVER — Chunk 5 status, the pending deploy bundle, Dhan data-plan expiry 10-10
- `8ad0373` fix(audit-c5): SafeDhanClient reserves the host-wide throttle (F1) — the 2-hourly report/greeks jobs had bypassed it; lens F recorded
- `860f910` fix(audit-c5): liquidity tiers rank on futures value when NSE's fo zip has no option rows — tier1 had been file order (Q1, blocker); ban list reads M&M/BAJAJ-AUTO (Q2); lens Q recorded
- `569a855` docs(audit): Chunk 5 Ingestion & Data Lake — scope skeleton
- `9af1498` docs: Chunk 4 closed in code — HANDOVER, ledger, audit status (not deployed)
- `275d3c1` fix(audit-c4): Batch D — decided_at on every decision; stale-proposal refusal behind stale_approval_max_days (B1, default off); decision #137
- `3dfb8d7` fix(audit-c4): Batch C — chained % across capital moves (T1), partial marks named + flat = realized (T2/T10), crossed capture on the rows (T5); review-card test follows R3
- `dbad814` fix(audit-c4): Batches A+B — spooled cards keep their content, morning brief scheduled, pages don't burn the budget, digest acks on delivery (R1-R3/B4/R7), W/L approved-only (R4), honest clean-day + MTM lines (R5/R8), /pnl (B2)
- `f9a45f8` docs(audit): Chunk 4 — 26 findings across three lenses, lead verdicts, fix plan
- `93106ab` docs(audit): Chunk 4 Dashboard & Bridge — scope skeleton
- `2511079` docs: Chunk 3 closed in code — HANDOVER, ledger, audit status (not deployed)
- `aedbc5e` fix(audit-c3): Batch C — the regime advisory reaches the live market fetch (W1), behind regime_advisory_enabled; decision #136
- `4c7e7a4` fix(audit-c3): Batch B — margin wall on real cash + VIX-stressed margin (Z2/Z4), sizing journaled (Z3), duplicate positions = one Wilson trial (S5)
- `d7e9ba1` fix(audit-c3): Batch A — named event cards for 8 blank text/embeds callers (W2), whole-token graph polarity (Z1), per-host opportunity-cost verdict (S4)
- `aea81f0` docs(audit): Chunk 3 Analytics & Sizing — 24 findings across three lenses, lead verdicts, fix plan
- `948ba4a` docs: HANDOVER — 09:10 link card + #135 phantom-ratchet fix pushed (not deployed); Chunk 3 audit running
- `1893d5e` docs: HANDOVER — desk graph + Brain Map live on the box; 09:10 link card leads with the desk (66eb660)
- `66eb660` feat(desk): the four-portfolio graph and the Brain Map in the desk's own design; the 09:10 link card leads with the desk (Architect 2026-10-09)
- `05a7e3f` feat(scheduler): the 09:10 dashboard-link Discord card — phone-ready link before the open (owner directive 2026-10-09)
- `e1f8323` feat(dashboard): a Brain Map tab — the knowledge graph's causal edges beside the money (Architect 2026-10-09)
- `ab49ca9` docs: HANDOVER — the portfolio graph is live on the always-on dashboard box (2fdafcf)
- `2fdafcf` feat(dashboard): human names on the portfolio graph (owner's choice: by strategy role, graph only)
- `1fe2c89` docs: DEPLOYED 170bb2e to the VM (Chunk 2 lows, #133 stuck-exit pages, the equity recorder) after an identical-decisions dry-run; HANDOVER + ledger
- `767e1e7` feat(dashboard): the four paper portfolios on one % graph with a timeframe selector; the VM records true net equity every 15 min
- `d8d9048` feat(live): a stuck or half-filled live exit pages a human on Discord (decision #133, Architect ruling); #134 recorded
- `2026461` docs: PROJECT_TIMELINE — keep the daily log newest-first after the 10-06/10-07 backfill
- `3fd2d7d` docs: Chunk 2 closed in code — all 15 lows + close-out residuals fixed (#130–#132), not deployed; ledger Issue 45; HANDOVER
- `c2f80a5` fix(chunk2): lows residuals B2 — D7 per-ref isolation; closed live rows never 'already_open'; cards after the journal lock; the dashboard trusts a readable live book
- `a8a723c` fix(chunk2): lows residuals B1 — one entry basket per account per ref; manage-only per cycle; venue-raise refusal; F16 read errors roll back
- `3a8fde6` fix(chunk2): lows residuals A2 — the backstop cancels a working exit past expiry (F08); per-ref repair isolation (F15); pins
- `fe7463f` fix(chunk2): lows residuals A1 — the live arm's exit ownership holds without the tick lock (F06)


### 2026-10-07 · 3 commits · 20 files touched

- `aefd30d` fix(chunk2): L4 review fixes
- `c2a9afb` fix(chunk2): L4 lows — F10, F19, F20, F24 and the L3 residuals
- `a451c04` fix(chunk2): L3 review fixes


### 2026-10-06 · 11 commits · 38 files touched

- `b27ad3c` fix(chunk2): L3 lows — F11, F12, F13, F14 and the L2 residuals
- `762e868` fix(chunk2): L2 review fixes
- `7813529` fix(chunk2): L2 lows — F04, F07, F08, F15, F16 and the L1 claim and floor residuals
- `689b700` fix(chunk2): L1 review fixes
- `6896f1f` fix(chunk2): live arm exits are serialised and never reopen a row they do not own or a basket that partly filled (L1: F05 + F06)
- `a66423a` docs: DEPLOYED Issue 44 + Chunk 2 fixes A-G + margin-block refusal (VM bc6fbe0, 18:21 IST); Chunk 2 close-out status (15 lows open); HANDOVER
- `bc6fbe0` fix(chunk2): a margin-blocked approval is a refusal, not a decision — API 409, the Discord bot keeps the buttons
- `8de274c` docs: Chunk 2 fixes E-G done (#128 approval re-checks, #129 expiry timing); open-book dry-run on the VM snapshot; HANDOVER
- `47f807a` fix(chunk2): the #68 one-position slot is re-checked firm-wide at approval (Fix G)
- `1e3966c` fix(chunk2): no stock-option round trip at entry; no approval inside the forced-exit window (F17 + F18)
- `d5295e7` fix(chunk2): expiry backstop settles only on the expiry session's own close; the forced pre-expiry exit also fires on the last session before expiry (F22 + F23)


### 2026-10-04 · 4 commits · 20 files touched

- `ae8baf5` docs: 10-04 evening — 7f4a4897 voided, #124 calendar + #125 desk latch deployed (VM 5cadb5f); ledger Issues 41-43 status, HANDOVER
- `5cadb5f` feat(calendar,risk,ops): NSE holiday calendar (#124), equity-desk ruin halt latch (#125), MCX roll, ops-sweep null-error scrub
- `c82831e` feat(repair): void_phantom_trade.py — void one approved, still-open spread at zero in every account (ledger Issue 41)
- `845b18e` docs: ops triage 10-01..10-04 — ledger Issues 41 (closed-market session 10-02, phantom 7f4a4897), 42 (desk ruin halt not latched), 43 (overnight DH-906/902 burst); HANDOVER next steps


### 2026-10-01 · 9 commits · 32 files touched

- `3ca2e62` docs: #123 + Issue 40 deployed (VM 0f978eb, 19:01 IST) — HANDOVER deploy block, ledger Issue 40 status
- `7ac1226` docs: HANDOVER — PAPER_2L_LIVE sweep paused at the 85% usage guardrail; resume state in .claude/audit_state (git-ignored)
- `0f978eb` fix(execution): Issue 40 — host-wide chain lane, named live-arm refusals, one "approved" line per lock
- `7511c61` docs: audit Chunk 1 Batch D + leftovers (#123) — DECISIONS #123, the four Batch D panel rounds in the audit doc, HANDOVER (built + pushed; VM deploy left to the owner this evening; Chunk 2 OMS & Execution scope)
- `7ebda95` fix(ledger): Batch D panel round 4 — the primary recon expiry fold is pinned through a revival and settlement; MODULES names the reverse sweep's era cutoff and exited-entry scope
- `95c053f` fix(ledger): Batch D panel round 3 — the reverse sweep also corrects an EXITED lockless funded entry (from the ledger-before-lock era only; Mac-era rows untouched), recon folds the D7-expiry check into one query per table; tests pin the write lock across a curve point's read (fails on a mutant), the unknown-lock fail-safe, the unclean-ledger reverse sweep and daily re-fire, the shadow expiry branch, the ruin-halt projection and the atomic portfolio save
- `0e66454` fix(ledger): Batch D panel round 2 — curve points rounded exactly like the account reads under one write lock (no read-back race), a funded-but-never-locked entry gets no OMS exit and is revoked (written-once, shown as FUNDING REVOKED not EXIT), an unclean equity ledger is reported once a day instead of silently pausing the sweep, recon keeps a D7-expired lock's position, DISMISS reads the book before journaling, the export gates margin on funding; MODULES rows match the code
- `fad4b72` fix(ledger): Batch D panel round 1 — /api/decision DISMISS no longer 500s (D9 rework), the no-entry orphan sweep acts only on a clean ledger read and one lock per pass, funding_revoked is applied on read by every equity-ledger reader + the reverse orphan (funded entry, no lock) is revoked, curve points are computed inside their INSERT, recon drops an account's slice once its own lock is released, edge_miner and pull_dashboard_data copy VM snapshots; MODULES rows for #123
- `a91f532` fix(ledger): audit Chunk 1 Batch D + leftovers (#123) — portfolio.json locked + atomic (D9), the dashboard mirror pushes sqlite-backup / journal-lock snapshots (D10), equity desk logs the entry before taking its lock + sweeps lock-without-entry orphans (D11), same-second curve points resolve by rowid (D12), recon drops ticket-only rows the journal has settled (D14); eviction quotes prefetched outside the journal lock, an eviction that would trip the daily breaker or ruin halt is refused


### 2026-09-30 · 19 commits · 39 files touched

- `8d82983` docs: audit Chunk 1 Batches A-C deployed (VM at a82d12f, services restarted 23:04 IST); D5 Brain Map repair run and verified on the VM (ledger Issue 39); DECISIONS #121 (outcome sync) and #122 (ledger integrity + four rulings); six fix-diff panel rounds recorded; Batch D still open
- `a82d12f` fix(ledger): panel round 6 on c7ea551 — PAPER_2L_LIVE stores its ratchet peak floored too (a 89.997 capture no longer arms 90 -> 70 on the next tick); the stored-peak tests now drive note_ratchet and the live arm and fail on the parent
- `c7ea551` fix(ledger): panel round 5 on 4c19e6c — stored ratchet peaks round DOWN (59.996 no longer arms the 60 -> 30 rung on the next walk or in the live bridge); test for the entry-side eviction estimate
- `4c19e6c` fix(ledger): panel round 4 on 47fd03f — a ratchet lock earned on a close is kept as a dated rung (a partial Dhan bar series can no longer lower it), the eviction funding estimate counts the entry-side slippage beside the venue's exit slip
- `47fd03f` fix(ledger): panel round 3 on f5761e5 — every intraday ratchet rung is kept with its own date and folded at it (a later raise never moves an earlier one), a rung newer than every bar is merged with what the closes built instead of replacing it, the eviction funding estimate prices the venue's tier slippage
- `f5761e5` fix(ledger): panel round 2 on the follow-ups — a saved ratchet judges only closes from its own date forward (no backdated ratchet_hit; the same shape existed for intraday rungs since #110), an eviction that would not fund its entry is refused before any exit, reconcile's deferred wealth sweeps run even if a later ref raises
- `f3d4458` fix(ledger): panel round 3 — a journal lock timeout skips one tracker row instead of aborting the sweep
- `37a7708` fix(ledger): panel round 2 — the GOLDBEES wealth sweep and the live arm's Dhan re-quote run outside the journal lock, the EOD walk persists a still-open spread's ratchet again, a live position keeps its lock through the pending expiry; restore-tool note corrected
- `53e79c1` fix(ledger): panel round 1 on 4c5a838 — CLI review decides through decide_pending, an eviction trims lots to the stressed ask so it funds its entry, a proposal journaled seconds after 15:30 expires at that close, --inject refuses --account, the D5 tool archives the links it deletes
- `4c5a838` fix(ledger): audit Chunk 1 Batches A-C — journal lock + atomic writes, fresh-row settlement, failed-release retry, one-transaction live settle, 30s busy timeout; pending margin expires at 15:30, eviction only at approval, clear-halt for every account, shadow accounts pay their own brokerage; D5 repair tool
- `09f3f24` docs: Issue 37 Mac data repaired (2 digest cards back in the queue, 3 test-written lines stripped from the Mac scores ledger + scoreboard rebuilt, 37 fixture census partitions and the fixture RSS file moved to a backup); Issue 38 also drains the real digest queue
- `32c1154` fix(tests): isolate the Discord digest queue per test — ~13 tests drained the real logs/discord_digest_queue.jsonl (before the guard: owner cards moved to .drained unsent; after it: a red Mac suite from the next 19:15 spool); CEO-brief dry-run test routes its drain to tmp (ledger Issues 37, 38)
- `6d23b88` docs: Issue 38 (ceo_brief --dry-run advances the real sweep offset; logged, fix deferred); Issue 37 repair attempt refused by the agent's permission classifier — digest cards and scores-ledger lines still open
- `421b4cf` docs: Issue 37 — write guard verified on both checkouts; agent-caused 19:41 incident recorded (3 test lines in the Mac scores ledger, 2 drained digest cards); Mac data cleanup NOT done (permission refused) — owner actions in HANDOVER
- `a8b6971` fix(tests): isolate the adaptive-sizing ledger per test — 23 tests in 7 files appended to the real logs/sizing_adjustments.jsonl on the Mac (found by the write guard's first Mac run; ledger Issue 37)
- `6c6c4aa` fix(tests): production write guard — the suite can no longer write into the real data/ or logs/ (ledger Issue 37)
- `8384894` docs(audit): Chunk 1 Accounting & Ledger adversarial audit — 14 verified defects (D1 journal stale-rewrite race, D5 Brain Map outcomes confirmed wrong live), fix plan; PAPER_2L_LIVE day one
- `e868c7c` fix(tests): the six data-dependent tests run on fixtures — the suite is green in a checkout with no data/ (ledger Issue 36); log Issue 37 (tests write into real data/ + logs/)
- `8374a8d` fix(tests): pin `now` in the darling EOD-cycle test — the 45-day time stop was reading the wall clock (ledger Issue 36)


### 2026-09-29 · 2 commits · 19 files touched

- `78b243c` fix(live_pricer): a closed live row whose lock survived is released at the next tick (live_lock_released_late), not only at the primary's exit; docs: second review round reconciled
- `b3bec34` feat(treasury): PAPER_2L_LIVE — a fourth Rs.2L paper account marked and exited on live intra-day chain quotes with the bid/ask crossed, settling itself (decision #120): execution/live_pricer.py (requote at approval, paced/capped/cut-off chain fetches, own ratchet, one-transaction settle, resumable exits, expiry backstop), zero-slip venue fills, conditional lock release, dashboard cards


### 2026-09-24 · 17 commits · 118 files touched

- `43dea96` docs: HANDOVER 09-24 18:55 — CAGR on the desk (decision #114), first Proving Court readout of ToD + Mansfield RS (docs/hypotheses.md table)
- `1aaea54` feat(desk): CAGR re-introduced — data.treasury computes days_elapsed / abs_return_pct / cagr_pct from the run epoch ((E/E0)^(365/d) − 1, null under a day); Compounding strip above the equity curve in the desk UI (decision #114)
- `e2b74e5` docs: HANDOVER 09-24 17:20 — desk data-parity audit (md5 + field-level), timezone bug fixed at the bridge, no-store, source-side curve/equity observation
- `9c88070` fix(desk parity audit): bridge stamps +05:30 on the VM's naive IST timestamps (browser-local parsing shifted times for non-IST viewers), Cache-Control: no-store on every payload, tz-aware freshness; live-book shows 'entered' as a date; tests
- `ad9ae27` docs: HANDOVER 09-24 evening — React desk live on the Oracle box behind one tunnel (decision #113), box lessons, update procedure
- `725d0f2` fix(dashboard_box): call pip via venv/bin/python -m pip (venv relocated /home→/opt, stale shebang)
- `ef9b6d6` fix(dashboard_box): build the desk on the Mac and ship the Node bundle (ship_ui.sh); the box never runs npm (a vite build thrashes the 1 GB Oracle VM)
- `28ba452` docs: decision #113 (React desk adopted, cloud auth stripped, read-only bridge, one-origin deploy) + MODULES rows
- `aff3f20` feat(desk): React desk UI (Lovable drop, Supabase removed → shared access-key gate in localStorage, CAGR/return/Nifty metrics removed) + FastAPI read-only bridge (7 GET routes, X-Access-Key, CORS) + Oracle box deploy (nginx front door, node-server build, systemd units) — decision #113
- `c23b6ab` chore: git-ignore the Lovable frontend drop (frontend/, alphatarding101.zip)
- `874a368` feat(dashboard_box): Cloudflare quick tunnel service (OCI kept dropping inbound 8501); HANDOVER — public URL + how to re-read it
- `4b53248` docs: HANDOVER 09-24 afternoon — always-on dashboard on the Oracle box (decision #112): service up, mirror push verified, OCI ingress pending
- `26967de` fix(dashboard_box): app under /opt and env file in /etc — SELinux (Enforcing) blocks systemd exec/env reads from /home on Oracle Linux
- `c1fd535` fix(dashboard_box): create swap BEFORE dnf (dnf thrashed the 498 MB Oracle box), no-cache pip; docs for decision #112
- `19444ba` feat(showcase): always-on dashboard box — access-key gate + 5-min auto-refresh fragment; trading VM rsync-pushes the ledger mirror (cron #33, key-only ssh); Oracle-Linux setup script with systemd service (decision #112)
- `fc05a81` chore(dashboard): use width='stretch' (Streamlit ≥1.50) — silences the use_container_width deprecation notices
- `561ce76` feat(showcase): read-only Streamlit dashboard — treasury (both accounts), live book with profit-ratchet peak/lock, broker recon banner, event audit log; pure tested data layer (mode=ro, locked-DB safe), VM mirror pull script, optional dependency (decision #111)


### 2026-09-23 · 19 commits · 63 files touched

- `7efca03` docs: HANDOVER 09-23 22:50 — decision #110 deployed (ratchet live, #109 filters withdrawn), open-book dry run
- `775c382` feat(exits): asymmetric profit ratchet for directional spreads replaces the static 65% take (arm 40→lock 0, 60→30, 80→50, 90→70; ratchet_hit through the OMS, intraday re-verified on real quotes, forward-looking from 2026-09-24); #109 entry filters withdrawn (vol gate, correlation guard); neutral structures keep the static take (decision #110)
- `da54895` docs: HANDOVER 09-23 22:30 — decision #109 deployed; live guard state, HV ranks, first hypothesis scoring
- `38dad4d` feat(risk): volatility-edge gate (HV rank ≥ 50 for short-vega structures) + correlation guard (max 2 open directional spreads per thesis, CORRELATION_GUARD_HIT); Proving Court hypothesis queue: ToD entry window + Mansfield RS, scored nightly, never live (decision #109)
- `eed66ee` audit(G3, decision #108): three archetypes already present — regime_read journaled on every proposal; end-to-end archetype tests per regime (read → structure → R:R floor → V1.1 sizing → OMS ticket → no stop)
- `b7244e6` docs: HANDOVER 09-23 night — decision #107 deployed, metals ids rolled, trail preview
- `f7d3aff` fix(cross_asset): roll COPPER/ALUMINIUM/ZINC front-month ids (all expired 2026-08-31 — caught by the #107 expiry guard's first live run); verified against the 09-23 scrip master
- `82d1460` feat(v1.2): equity-desk ATR trailing stops (one-way ratchet, floor = hard stop) replace the static target; equity EXIT tickets through the OMS, settled at the venue fill; macro instrument expiry guard on the CEO brief (decision #107)
- `5e2e74b` docs: HANDOVER 09-23 late — decision #106 deployed (fractional sizing, MCX pipelines); test: archiver pacing test points the MCX seam at nothing
- `ac69d48` docs: decision #106 (fractional sizing per account, MCX pipelines), ARCHITECTURE Dept 3 sizing rule, MODULES rows
- `d62b762` feat(v1.1+v1.3): fixed-fractional position sizing per account replaces the Rs.10k cap (decision #106); MCX commodity data pipelines (GOLD/SILVER/CRUDEOIL) — scrip master, darling_ids commodities block, chain archiver MCX extension, cross_asset SILVER + rolled CRUDE id
- `628ee02` docs: Issue 31 restore executed by the owner 20:31 IST — verified state + tracker preview (HANDOVER, ledger)
- `e896e94` docs: HANDOVER 09-23 (later) — #105 deployed, restore tool dry-run verified, owner runs the mutating step
- `bef66bc` docs: decision #105 (no mid-trade spread stop, #103 reversed, #104 withdrawn, restore tool), ARCHITECTURE Dept 3 standing rule, MODULES rows, ledger Issue 31 ruling
- `d6fd519` revert(#103→#105): no mid-trade stop on a defined-risk spread — premium stop reversed, the #104 thesis stop withdrawn; spreads held to target or expiry; scripts/restore_issue31_trades.py (MANUAL OFFLINE TOOL) re-opens the trades the stop cut
- `9ef6011` docs: DECISIONS — #104 row in newest-first order
- `98b7878` docs: decision #104 (thesis-invalidation exits, forward-looking; settled_at cards; Net Equity) + #94 recon engine built — MODULES rows, HANDOVER 09-23
- `2360a67` fix(recon): load .env via dhan_client before reading DHAN_CLIENT_ID
- `65a68bc` feat(v1.2): thesis-invalidation exits replace the vetoed 50% premium stop (decision #104, forward-looking from 2026-09-23); cards key on settled_at + Net Equity line; read-only recon engine (decision #94)


### 2026-09-21 · 5 commits · 13 files touched

- `ddcb1a5` docs: HANDOVER 09-21 night + ledger Issue 31 (retroactive #103 stop-outs invisible on the cards) + MODULES rows for the embed fitter and named unmarked positions
- `5515fc3` fix(firm_mtm): two unmarked positions on one underlying read 'NIFTY 50 ×2' so names add up to the count
- `826b1be` fix(telemetry): Discord embed limits enforced at the one door + partial MTM names its unmarked positions
- `5782ef4` docs: HANDOVER 09-21 — #102 + #103 merged and deployed to the VM (c3e73cc)
- `c3e73cc` fix(tests): pin the #103 options stop OFF in the post-expiry backstop test (the crash bars stop the spread out first; the backstop is the point)


### 2026-09-19 · 19 commits · 46 files touched

- `b7dccbd` feat(ops): scripts/audit_logs.py — the 15-day forensic log sweep (API frictions, stale data, memory runs, missed exits → logs/audit_report_15day.md, MANUAL OFFLINE TOOL) + decision #103 docs (MODULES, DECISIONS, HANDOVER)
- `b0b2335` chore: micro-commit — exits through the OMS: EXIT tickets (trade_tickets.kind, flipped legs, one atomic basket) issued and venue-filled inside the tracker's own settlement (EOD + intraday), venue exit slippage booked as a cost, primary + shadow accounts (decision #103)
- `737b701` chore: micro-commit — per-trade options stop: OPTION_STOP_LOSS_FRACTION (0.5, 0=off), one predicate spread_stop_hit in both EOD resolvers + the live bridge's stop_loss signal, verdict text, tests (decision #103)
- `b7ffb42` docs: decision #102 — dual paper treasury (MODULES, DECISIONS, ARCHITECTURE Dept 3, HANDOVER 09-19 night)
- `0ff709e` chore: micro-commit — proposer judges the 2L shadow account at both gate points and issues its venue ticket; LIVE_TRADE_BOOK renders both accounts side by side; 16 dual-treasury tests (decision #102)
- `c055eea` chore: micro-commit — OMS tickets carry account_id (additive column), router builds shadow-account tickets, venue journals shadow fills to the shadow ledger (decision #102)
- `de9fc1b` chore: micro-commit — dual paper treasury: PAPER_2L shadow account tables, gate, scaled release, config flags (decision #102)
- `24be2d8` docs: HANDOVER — Issue 30 fix deployed to the VM (0f39c04)
- `0f39c04` fix(equity_desk): settle exits the block-shadow leg logged first (Issue 30 root cause)
- `6e285ec` docs: Issue 30 resolved — eqd:3fedfeeb settled on the VM (−₹6,471 net, ₹98,377 released)
- `59f64b3` docs: HANDOVER 09-19 evening — live trade book live, Issue 30 (orphan eqd lock) logged
- `61ce6a7` feat(reporting): trade book surfaces orphan margin locks (found eqd:3fedfeeb on the first VM render)
- `b1dd11c` feat(reporting): LIVE_TRADE_BOOK.md markdown ledger — cron #32 (16:35 IST) + VM→Mac pull lane
- `b95394d` docs: HANDOVER 09-19 session close
- `33eea76` docs: HANDOVER 09-19 — paper venue deploy state
- `14595a6` feat(m2): paper venue fills Order Tickets with tier slippage; approved options entries go through the OMS (entry only, flag-gated, fail-open to legacy); tier-1 names join the scrip-master id universe — all 25 resolved (decision #101)
- `5f856bf` docs: HANDOVER 09-19 deploy state
- `07cca58` docs: decision #100 record — MODULES rows for oms/strategy_router/archiver extension, HANDOVER 09-19, blueprint GAP 3 status
- `321d574` feat(m2): tier-1 chain archiver extension by scrip-master id (unblocks the court); OMS schema trade_tickets/trade_legs/leg_events with five order states; one strategy_router issuing multi-leg Order Tickets — plumbing only, no order path (decision #100)


### 2026-09-17 · 2 commits · 2 files touched

- `66bd199` docs: HANDOVER 09-17 session close — Mini PC status, owner steps outstanding
- `f7409b7` docs: home node must never sleep — mask suspend targets, logind IdleAction, BIOS power-loss setting (CRON_SETUP)


### 2026-09-16 · 4 commits · 30 files touched

- `535bce7` fix(tests): RULE 6 — muzzle the Dhan market-data door, the Gemini post-mortem door and h4_shadow's live bars default under pytest (ledger Issue 29); suite 24 min → 57 s
- `5550555` feat(ops): home node — port the Mac lane to the Linux Mini PC: node_env.sh interpreter resolver, setup_mininode_cron.sh, portable gcloud/ollama resolution (decision #99)
- `ede0aec` docs+test: decision #98 record (MODULES, DECISIONS, HANDOVER); pin the live VIX read in the unknown-VIX proposer test (RULE 6 leak seen on the VM)
- `5496220` feat(risk): reward-to-risk guardrail — refuse any spread under 1.5 (directional) or 0.35 (iron condor/butterfly) before sizing; REJECTED_POOR_RR ledger fate; same floor in both shadow strategies (decision #98)


### 2026-09-15 · 2 commits · 13 files touched

- `587d777` docs: HANDOVER 09-15 — court deployed, first sitting numbers
- `f03d4b3` feat(validation): the Proving Court sits nightly — run_proving_court (age→TRIAL, weekly placebos, bhavcopy feed priced off the archived chain, shadow fires/grades, Wilson scorecards, FDR), ⚖️ field on the CEO brief, cron 21:00 (decision #97, closes GAP 1); SUPREMEIND post-mortem


### 2026-09-12 · 1 commits · 4 files touched

- `8beb71a` docs: SYSTEM_BLUEPRINT.md — CTO structural review, bird's-eye map + 3-gap analysis (court never tried a case; single-token/box/model-mark blindness; no order lifecycle or leg schema)


### 2026-09-11 · 6 commits · 17 files touched

- `8b7add9` docs: HANDOVER 09-11 night block — M4A shadow deploy state
- `f4aff47` feat(m4a): Glassbreaking Profits shadow — falling-knife + early-breakout primitives routed only to debit spreads, tranche/trail prep in plan_tracker, Proving Court enrolment (decision #96)
- `44e3ed9` docs: HANDOVER 09-11 evening block — deploy state for the Phase 1 hotfixes
- `69b1a87` fix(ops): health verdict counts auth codes since the last sweep offset, not the raw tail (false RED on the VM after the plan renewal)
- `dbb23a1` fix(ops): wall-clock expiry backstop for spreads + RED health alarms (auth / zero-capture / low memory) — Issues 26-28, decision #95
- `be000b9` docs: Dhan Orders API scoped as read-only broker-book sync — spec v1.0, decision #94, HANDOVER 09-11 (plan only, no code)


### 2026-09-10 · 1 commits · 2 files touched

- `a57c5cf` docs: ledger Issues 26-28 + Stage-B observation; HANDOVER 09-10 ops block (data-plan lapse, VM reset, swap)


### 2026-08-17 · 4 commits · 18 files touched

- `20883b9` feat(dept3): the risk-of-ruin halt LATCHES — capital cannot buy a resume (decision #92)
- `d3f3303` fix(dept3): capital moves translate peak_equity, never ratchet it — drawdown tracks trading, not deposits
- `17abc3b` feat(seq3): 🤖 Pattern Miner field on the CEO brief + liquidity-tier slippage on paper fills (#91)
- `6df1d82` feat(dept1): corporate-action adjuster — split/bonus-adjusted history in bars_for, latest bar always raw (#90); 49-row config from F&O scan


### 2026-08-16 · 12 commits · 24 files touched

- `ffbc914` feat(discovery): miner depth gate 60 -> 50 frames (owner decision #87); stage Next-Version + weekly release cadence in docs
- `0054289` test: stub the #68 exposure gate in the headless margin-gate test — it read the real journal
- `10ff440` feat(research): earnings reaction study — YoY quartiles vs forward returns (sandbox, not a finding)
- `e9ab7c3` docs: V2 sandbox state dump for session handoff
- `1628bb7` feat(research): deep history, steel proxies, sourced elections, plant-location extraction
- `93d21a9` feat(research): metals into cross_asset, ONI + election clocks, geo extraction from filings
- `9643faf` feat(research): run the event study on six years, and fix what running it exposed
- `d792820` feat(research): V2 sandbox — geo exposure, credit monitor, event-study backtester
- `4aceaaf` wip: readable credit render
- `1449abb` wip: lake-root fix
- `3f03a18` wip: vocabulary rewritten from live lake
- `b0fc89c` wip: v2 research sandbox


### 2026-08-08 · 1 commits · 1 files touched

- `e79dbe1` docs(handover): Friday session-close health check — clean session, router not yet exercised


### 2026-08-05 · 16 commits · 51 files touched

- `b2e6ef1` docs(handover): 2026-08-05 final — V1 desk complete, Sunday code freeze in effect
- `89d3dad` feat(dept2): the 3-D options desk — multi-index, macro routing, time horizons
- `a22bef8` feat(dept2): equity options behind a physical-settlement gate; fix a test-isolation leak
- `edd1290` fix(dept2): unblock G3 — range before direction, graded trend, butterfly wired
- `84f55ff` feat(level-1): ATR trailing stops, dual-horizon sentiment storage, cross-asset tap
- `44e64cc` feat(dept6): Sequence 1 — put the context back next to the numbers
- `f6f7f38` fix(dept6): age the bug ledger — a fixed bug must stop looking like a live one
- `8934884` feat(sequence-2): sanitize and re-wire the hanging orphans
- `17af0f6` docs(handover): 08-05 — edge_miner transport hardened, Mac brain_map fresh again
- `6a5ba3f` fix(infra): harden edge_miner's SSH transport — retries, keep-alives, no escaping timeout
- `c2dcca2` docs(handover): 08-05 night — Dept 5 is waiting, not broken; the wait is now measured
- `d1cab11` fix(dept5): the depth gate MEASURES the wait — countdown vs corpse
- `a53d41f` docs(handover): 08-05 late — ship resurrected, sector producer built, veto re-armed
- `03a42f9` fix(infra): resurrect the Mac->VM ship, and give sector_index_bars a producer
- `6d5f29d` docs: SYSTEM_XRAY + PROP_ROADMAP, and the 08-05 handover block
- `31ee6d2` fix(dept1): staleness guard — disarm the stale sector veto, scream on the ops card


### 2026-08-04 · 4 commits · 12 files touched

- `b778e10` docs(handover): 08-04 VM lane — desk price capture, darling day-tap, bhavcopy migration
- `dcf604d` docs(handover+ledger): Ollama is on-demand only — background agent must stay disabled
- `ca6558f` chore(cron): migrate bhavcopy to the VM; stagger the one real collision
- `d7d888f` feat(ingestion): capture desk + darling prices; name live_quote failures


### 2026-08-01 · 4 commits · 6 files touched

- `0ec1a8b` docs(handover): 08-01 final — AD instrument validated, 0 admissions, 2026-03-27 logged as watch item
- `afe7ad1` docs(ledger): AD-2 definitive 500-surrogate verdict — 0 admitted, COVID splits the nulls by 0.008
- `ec57a56` feat(discovery): co_stress redefinition + the three AD-2 structural fixes
- `327dc89` docs(discovery): AD-2 fails in the wild — splice-artifact null + ragged missingness


### 2026-07-31 · 1 commits · 3 files touched

- `c342c71` fix(ops): office_close skipped Chrome/Ollama — pipefail + grep -q lied


### 2026-07-30 · 11 commits · 24 files touched

- `2673367` fix(ops): office_close never slept the Mac; merge the two close-down tools
- `d8592e0` docs(decisions): #86 Stage-B timeline — the standard does not slip, the calendar does
- `ccf1b92` feat(ops): Edge-to-Cloud handover queue + Stage-B clock tracker
- `c72ee21` fix(graph): structural affinity decays on a 1-year clock, not 14 days
- `cc67590` docs: 07-30 close — Task J/K verified live, edge-decay lambda question logged
- `426fc34` feat(sleep_phase): Task K — wire knowledge-graph edge decay (owner-approved)
- `b356b8d` fix(validation): H4 shadow must date fires by the BAR, not wall-clock today
- `2962b7f` feat(validation): H4 pyramid-continuation shadow — lb-10 graduated, owner ruled shadow-only
- `72f9673` docs: HANDOVER — 07-30 deploy of the suggest DH-905 fix to the VM
- `8547473` fix(suggest): recover early-run DH-905 skips with an end-of-run retry pass
- `b4930c6` docs: 07-30 status check — push-state correction, intraday-capture resolution, zombie VM removal


### 2026-07-27 · 10 commits · 36 files touched

- `a4575a5` docs: session close 2026-07-27 — HANDOVER, ledger, trade-book export
- `7e0d635` fix(validation): H4 loud-abort on data failure + spread-tuner design + floor 5->10
- `9d8c13d` feat(validation): H4 simulator experiment harness (pyramid vs one-and-done)
- `614bcf8` docs: HANDOVER — Intelligence & Autonomy trio complete (Directives 1-3)
- `b4e0437` feat(risk): Opportunity Cost Tracking — blocked trades into the shadow ledger (Directive 1)
- `66c60a3` feat(reporting): CEO-View Discord — plain English + Morning Brief (Directive 2)
- `f15182e` feat(risk): Walkaway Protocol — 🔴 SYSTEM PAUSED layer for the risk-of-ruin halt (Directive 3)
- `d890129` docs: Intelligence & Autonomy strategic backlog — 3 owner directives (no new engines)
- `abcfda2` docs: 07-27 session wrap — deploy-gap close, two reporting fixes logged
- `170aa21` fix(reporting): two honesty fixes from the 07-27 CEO brief


### 2026-07-25 · 10 commits · 55 files touched

- `34d08bb` feat(docs): Continuous Context protocol — wrap_session.sh + CLAUDE.md agent rules
- `90339d0` chore: drop the back-dated wrap_session test entry
- `d687dce` docs: restore the wrap_session insertion marker
- `82b83a4` Revert "chore: EOD doc sync — 2026-07-25 (6 commits)"
- `e9897dd` docs: Phase-4 documentation sync — the source of truth, LLM-optimized
- `c271068` docs: log Phase-3 test streamlining in the observation ledger
- `48e15a8` perf(tests): Phase-3 streamlining — 14m09s suite to 1m23s (10x)
- `331b42c` feat(observability): Phase-2 nightly macro heartbeat card
- `1003611` chore(hygiene): Phase-1 Great Purge — research_archive/, cron drift closed, DH-905 landed
- `ad9d586` fix(dhan): host-wide throttle to kill DH-905 rate-limit bursts


---

## What the shape of this history says

Three patterns are visible in the record and worth preserving:

1. **Incidents become invariants.** The 07-13 spread pileup became the exposure
   gate. The 07-09 double-nesting bugs became response-shape tests. The 07-22
   rate-limit bursts became a host-wide throttle. Nothing is fixed twice.
2. **The safety machinery was built before the capital.** The proving harness
   and placebo meter (07-11) predate the equity desk going live (07-20) by nine
   days. That ordering was deliberate.
3. **The system is designed to disappoint us honestly.** The first real Strategy
   Registry build returned "no edge at 6–8 analogs yet", with placebos ranking
   alongside the seeds — and that verdict was shipped rather than tuned away.
