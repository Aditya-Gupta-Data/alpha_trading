#!/bin/bash
# node_fo_liquidity.sh — the Mini PC's F&O liquidity producer (owner ruling 2026-12-04, decision #192).
# NSE's F&O bhavcopy -> data/fo_liquidity.json (tiers, bans, exchange lots) -> the VM's data/ through
# firm_treasury.vm_push_file. Re-run freely: a lake day already shipped is skipped, so the boot and
# morning lines are a free catch-up. The Mac no longer fetches or ships this file.
set -uo pipefail
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"
PY="$REPO_ROOT/venv/bin/python"
[ -x "$PY" ] || PY="python3"
exec "$PY" -m src.ingestion.fo_bhavcopy --node-refresh
