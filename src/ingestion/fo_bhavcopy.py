"""
src/ingestion/fo_bhavcopy.py — F&O daily bundle intake (Dept 1 clerk)
=====================================================================

The F&O tranche's grain supply, DROP-FOLDER FIRST (the flows_backfill
precedent): the owner downloads NSE's "Reports-Daily-Multiple.zip" (the
daily F&O reports bundle) and this clerk ingests it — no scraping
needed, the exchange hands the file over the counter. First real bundle
delivered by the owner 2026-07-20 (36 files, 17-Jul session + 20-Jul
pre-open).

What it keeps per trading day (data/lake/fo_bhavcopy/YYYY-MM-DD/):
  fo.csv      the F&O bhavcopy: INSTRUMENT x SYMBOL x EXPIRY rows with
              OPEN_INT, traded value/qty/contracts (FUTIDX/FUTSTK/
              OPTIDX/OPTSTK)
  secban.csv  the day's F&O security BAN list (MWPL breaches — the
              exchange's own "too crowded" flag)
  fovolt.csv  per-underlying daily/annualised volatility

`liquidity_snapshot()` then answers the liquidity_filter's question:
per underlying, total stock-OPTIONS traded value + OI, futures OI, the
ban flag, and a documented TIER:
  tier1  top LIQ_TIER1_N underlyings by stock-options traded value,
         not banned — the ONLY tier the equity-options path may touch
  tier2  next LIQ_TIER2_N — watch, never trade v1
  illiquid / banned — everything else
Output: data/fo_liquidity.json (read by equity_entry_checks).

NULL-honest: NSE pads numbers with zeros ('000000002006910') and mixes
' -' — parsed or None, never guessed. Produced on the Mini PC only (#192):
NSE bot-walls datacentre IPs, and the Mac is not always on.

CLI:  python3 -m src.ingestion.fo_bhavcopy --node-refresh   (the Mini PC job, #192)
      python3 -m src.ingestion.fo_bhavcopy --ingest ~/Downloads/Reports-Daily-Multiple.zip
      python3 -m src.ingestion.fo_bhavcopy --snapshot
"""
import csv
import io
import json
import re
import zipfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
FO_LAKE = ROOT / "data" / "lake" / "fo_bhavcopy"
LIQUIDITY_PATH = ROOT / "data" / "fo_liquidity.json"
SHIPPED_PATH = ROOT / "data" / "fo_liquidity_shipped.json"
SHIP_MAX_AGE_DAYS = 5          # never overwrite the VM's copy with an older lake day

IST = timezone(timedelta(hours=5, minutes=30))
LIQ_TIER1_N = 25
LIQ_TIER2_N = 35


def _num(v):
    s = str(v or "").strip().lstrip("0") or ("0" if str(v).strip("0 ") == ""
                                             else "")
    s = str(v or "").strip()
    if not s or s == "-":
        return None
    try:
        return float(s.replace(",", ""))
    except ValueError:
        return None


def _day_from_name(name: str):
    """'fo17072026.csv' / 'fo_secban_20072026.csv' -> date."""
    m = re.search(r"(\d{2})(\d{2})(\d{4})", name)
    if not m:
        return None
    d, mo, y = m.groups()
    try:
        return datetime(int(y), int(mo), int(d)).date()
    except ValueError:
        return None


def ingest_bundle(zip_path, lake_dir=None) -> dict:
    """NSE Reports-Daily-Multiple.zip -> per-day lake folders. Never
    raises; returns what landed. Nested foDDMMYYYY.zip is opened for the
    real bhavcopy csv inside."""
    lake = Path(lake_dir) if lake_dir else FO_LAKE
    landed = {}
    try:
        outer = zipfile.ZipFile(zip_path)
    except Exception as e:
        return {"status": "error", "detail": f"{type(e).__name__}: {e}"}

    def _save(day, kind, data: bytes):
        d = lake / day.isoformat()
        d.mkdir(parents=True, exist_ok=True)
        (d / f"{kind}.csv").write_bytes(data)
        landed.setdefault(day.isoformat(), []).append(kind)

    for name in outer.namelist():
        base = name.rsplit("/", 1)[-1]
        low = base.lower()
        try:
            if re.fullmatch(r"fo\d{8}\.zip", low):
                inner = zipfile.ZipFile(io.BytesIO(outer.read(name)))
                for iname in inner.namelist():
                    if re.fullmatch(r"fo\d{8}\.csv", iname.lower()):
                        day = _day_from_name(iname)
                        if day:
                            _save(day, "fo", inner.read(iname))
            elif low.startswith("fo_secban"):
                day = _day_from_name(low)
                if day:
                    _save(day, "secban", outer.read(name))
            elif low.startswith("fovolt"):
                day = _day_from_name(low)
                if day:
                    _save(day, "fovolt", outer.read(name))
        except Exception:
            continue                      # one bad member never kills intake
    return {"status": "ok", "landed": landed}


def parse_fo_csv(text: str) -> dict:
    """fo bhavcopy csv -> per-symbol aggregates:
    {SYM: {opt_oi, opt_val, fut_oi, fut_val}} (stock F&O only)."""
    out = {}
    reader = csv.DictReader(io.StringIO(text))
    for row in reader:
        r = {(k or "").strip().rstrip("*"): (v or "").strip()
             for k, v in row.items() if k}
        inst, sym = r.get("INSTRUMENT", ""), r.get("SYMBOL", "").upper()
        if not sym or inst not in ("OPTSTK", "FUTSTK"):
            continue
        oi, val = _num(r.get("OPEN_INT")), _num(r.get("TRD_VAL"))
        slot = out.setdefault(sym, {"opt_oi": 0.0, "opt_val": 0.0,
                                    "fut_oi": 0.0, "fut_val": 0.0})
        key = "opt" if inst == "OPTSTK" else "fut"
        if oi is not None:
            slot[f"{key}_oi"] += oi
        if val is not None:
            slot[f"{key}_val"] += val
    return out


def parse_lot_sizes(text: str) -> dict:
    """{SYM: {expiry ISO: lot}} for stock F&O: traded quantity ÷ contracts, the exchange's own lot.
    Kept only when the division is exact and every row of that expiry agrees (#191)."""
    seen = {}
    for row in csv.DictReader(io.StringIO(text)):
        r = {(k or "").strip().rstrip("*"): (v or "").strip() for k, v in row.items() if k}
        sym = r.get("SYMBOL", "").upper()
        if not sym or r.get("INSTRUMENT") not in ("OPTSTK", "FUTSTK"):
            continue
        qty, cont = _num(r.get("TRD_QTY")), _num(r.get("NO_OF_CONT"))
        try:
            exp = datetime.strptime(r.get("EXP_DATE", ""), "%d/%m/%Y").date().isoformat()
        except ValueError:
            continue
        if not qty or not cont or cont <= 0 or qty % cont:
            continue
        seen.setdefault(sym, {}).setdefault(exp, set()).add(int(qty // cont))
    out = {sym: {e: next(iter(v)) for e, v in sorted(exps.items()) if len(v) == 1}
           for sym, exps in seen.items()}
    return {sym: lots for sym, lots in out.items() if lots}


def parse_secban(text: str) -> list:
    """Ban csv -> [SYMBOL, ...]. Format: 'sr,SYMBOL' rows after a header
    line; NULL-honest on shape surprises."""
    out = []
    for line in text.splitlines():
        parts = [p.strip() for p in line.split(",")]
        cand = parts[-1] if parts else ""
        core = cand.replace("&", "").replace("-", "")       # M&M, BAJAJ-AUTO (Chunk 5 Q2)
        if cand and cand.upper() == cand and core.isalnum() \
                and not cand.isdigit() and "SECURIT" not in cand:
            out.append(cand)
    return out


def liquidity_snapshot(lake_dir=None, out_path=None,
                       write: bool = True) -> dict:
    """Newest lake day -> the liquidity tiers file the halt stack reads."""
    lake = Path(lake_dir) if lake_dir else FO_LAKE
    days = sorted([p for p in lake.iterdir() if p.is_dir()]) \
        if lake.is_dir() else []
    # newest day that actually HAS a bhavcopy — pre-open days carry only
    # the ban list (the 20-Jul-Monday lesson: secban lands before fo.csv)
    fo_days = [d for d in days if (d / "fo.csv").exists()]
    if not fo_days:
        return {"status": "no_data"}
    day = fo_days[-1]
    fo_file = day / "fo.csv"
    fo_text = fo_file.read_text(errors="replace")
    per_symbol = parse_fo_csv(fo_text)
    lots = parse_lot_sizes(fo_text)
    banned = []
    for d in reversed(days):              # newest ban list anywhere in lake
        sb = d / "secban.csv"
        if sb.exists():
            banned = parse_secban(sb.read_text(errors="replace"))
            break
    # Chunk 5 Q1: NSE's fo zip carries FUT rows only, so opt_val is 0 for every
    # symbol and a sort on it is file order; rank on futures value then.
    basis = "opt_val" if any(v["opt_val"] > 0 for v in per_symbol.values()) else "fut_val"
    ranked = sorted(per_symbol, key=lambda s: per_symbol[s][basis], reverse=True)
    symbols = {}
    for i, sym in enumerate(ranked, 1):
        if sym in banned:
            tier = "banned"
        elif i <= LIQ_TIER1_N:
            tier = "tier1"
        elif i <= LIQ_TIER1_N + LIQ_TIER2_N:
            tier = "tier2"
        else:
            tier = "illiquid"
        symbols[sym] = {**{k: round(v, 2)
                           for k, v in per_symbol[sym].items()},
                        "rank": i, "tier": tier}
        if lots.get(sym):
            symbols[sym]["lots"] = lots[sym]
    snap = {"as_of": day.name, "generated_at":
            datetime.now(IST).replace(tzinfo=None)
                             .isoformat(timespec="seconds"),
            "rank_basis": basis,
            "tier_rule": f"tier1 = top {LIQ_TIER1_N} by stock-options "
                         "traded value, not banned; only tier1 is "
                         "option-tradeable",
            "banned": banned, "symbols": symbols}
    if write:
        path = Path(out_path) if out_path else LIQUIDITY_PATH
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(snap, indent=1))
    return snap


# ---------------------------------------------- automated daily fetch
# The bundle's key members live individually on NSE's static archives —
# verified live 2026-07-20 (all three fetched for 16-Jul). Owner order:
# no manual downloads; the EOD chain fetches these itself.
URLS = {
    "fo": ("https://nsearchives.nseindia.com/archives/fo/mkt/"
           "fo{ddmmyyyy}.zip"),
    "secban": ("https://nsearchives.nseindia.com/archives/fo/sec_ban/"
               "fo_secban_{ddmmyyyy}.csv"),
    "fovolt": ("https://nsearchives.nseindia.com/archives/nsccl/volt/"
               "FOVOLT_{ddmmyyyy}.csv"),
}
FETCH_THROTTLE = (2.0, 4.0)


def _fetch_bytes(url: str) -> bytes:
    from src.ingestion.report_downloader import _fetch_bytes as f
    return f(url)


def fetch_day(day, fetch_bytes_fn=_fetch_bytes, lake_dir=None,
              sleep_fn=None) -> dict:
    """One trading day's three files -> the lake. Idempotent; a missing
    file (holiday / not yet published) is an honest miss, never fatal."""
    import random as _r
    import time as _t
    sleep_fn = sleep_fn or _t.sleep
    lake = Path(lake_dir) if lake_dir else FO_LAKE
    tag = day.strftime("%d%m%Y")
    dest = lake / day.isoformat()
    got, missed = [], []
    for kind, tmpl in URLS.items():
        out = dest / f"{kind}.csv"
        if out.exists():
            got.append(kind)
            continue
        try:
            blob = fetch_bytes_fn(tmpl.format(ddmmyyyy=tag))
            if kind == "fo":                      # zip -> the csv inside
                inner = zipfile.ZipFile(io.BytesIO(blob))
                member = next((n for n in inner.namelist()
                               if re.fullmatch(r"fo\d{8}\.csv",
                                               n.lower())), None)
                if member is None:
                    missed.append(kind)
                    continue
                blob = inner.read(member)
            if b"<html" in blob[:200].lower():
                missed.append(kind)
                continue
            dest.mkdir(parents=True, exist_ok=True)
            out.write_bytes(blob)
            got.append(kind)
        except Exception:
            missed.append(kind)
        sleep_fn(_r.uniform(*FETCH_THROTTLE))
    return {"day": day.isoformat(), "got": got, "missed": missed}


def fetch_recent(days: int = 7, end=None, **kw) -> dict:
    """Walk back over weekdays fetching whatever's missing, then refresh
    the liquidity snapshot. The EOD chain's F&O leg."""
    from datetime import date as _date, timedelta as _td
    end = end or datetime.now(IST).date()
    results = []
    for i in range(days):
        d = end - _td(days=i)
        if d.weekday() < 5:
            results.append(fetch_day(d, **kw))
    snap = liquidity_snapshot(lake_dir=kw.get("lake_dir"))
    return {"fetched": results,
            "snapshot_as_of": snap.get("as_of", "no_data")}


def node_refresh(fetch_fn=None, ship_fn=None, allowed_fn=None, liquidity_path=None,
                 shipped_path=None, now=None) -> dict:
    """The Mini PC's F&O job (#192): fetch missing weekdays, rebuild fo_liquidity.json, ship it to the VM once per lake day."""
    import os
    if allowed_fn is None:
        from src import node_role
        allowed_fn = lambda: (node_role.is_analytics_node()
                              or (os.environ.get("ALPHA_ALLOW_FO_REFRESH") or "").strip() == "1")
    if not allowed_fn():
        return {"status": "refused", "reason": "the F&O file is built on the Mini PC only (#192); "
                "set ALPHA_ALLOW_FO_REFRESH=1 for a deliberate hand-run here"}
    liquidity_path = Path(liquidity_path) if liquidity_path else LIQUIDITY_PATH
    shipped_path = Path(shipped_path) if shipped_path else SHIPPED_PATH
    try:
        fetched = (fetch_fn or fetch_recent)(5)
    except Exception as exc:
        fetched = {"error": f"{type(exc).__name__}: {exc}"}
    try:
        as_of = json.loads(liquidity_path.read_text()).get("as_of")
    except (OSError, ValueError):
        as_of = None
    if not as_of:
        return {"status": "no_data", "fetched": fetched}
    try:
        last = json.loads(shipped_path.read_text()).get("as_of")
    except (OSError, ValueError):
        last = None
    if last == as_of:
        return {"status": "already_shipped", "as_of": as_of}
    today = (now or datetime.now(IST)).date()
    if (last and as_of < last) or (today - datetime.strptime(as_of, "%Y-%m-%d").date()).days > SHIP_MAX_AGE_DAYS:
        return {"status": "stale_lake", "as_of": as_of, "last_shipped": last, "fetched": fetched}
    if ship_fn is None:
        from src import firm_treasury
        ship_fn = firm_treasury.vm_push_file
    if not ship_fn(liquidity_path):
        return {"status": "ship_failed", "as_of": as_of, "fetched": fetched}
    stamp = (now or datetime.now(IST)).replace(tzinfo=None).isoformat(timespec="seconds")
    shipped_path.write_text(json.dumps({"as_of": as_of, "shipped_at": stamp}))
    return {"status": "shipped", "as_of": as_of, "previous": last, "fetched": fetched}


if __name__ == "__main__":
    import argparse
    import sys

    ap = argparse.ArgumentParser()
    ap.add_argument("--ingest", type=str, default=None)
    ap.add_argument("--fetch", type=int, default=None, metavar="DAYS",
                    help="auto-fetch the last N weekdays from NSE archives")
    ap.add_argument("--snapshot", action="store_true")
    ap.add_argument("--node-refresh", action="store_true",
                    help="the Mini PC job (#192): fetch, rebuild, ship to the VM once per lake day")
    args = ap.parse_args()
    if args.node_refresh:
        out = node_refresh()
        print(json.dumps({"ts": datetime.now(IST).isoformat(timespec="seconds"), **out}))
        sys.exit(1 if out["status"] in ("ship_failed", "no_data", "stale_lake") else 0)
    if args.fetch:
        print(json.dumps(fetch_recent(args.fetch), indent=1))
    if args.ingest:
        print(json.dumps(ingest_bundle(args.ingest), indent=1))
    if args.snapshot or not args.ingest:
        s = liquidity_snapshot()
        if s.get("status") == "no_data":
            print("no fo lake data yet — --ingest a bundle first")
        else:
            t1 = [x for x, v in s["symbols"].items() if v["tier"] == "tier1"]
            print(f"as_of {s['as_of']} | {len(s['symbols'])} F&O stocks | "
                  f"banned {s['banned']}")
            print("tier1 (option-tradeable):", " ".join(t1))
