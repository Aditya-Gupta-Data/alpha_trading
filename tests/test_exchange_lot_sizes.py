"""
Issue 64: the main books size a stock option on the exchange's lot for THAT contract's expiry (the
`lots` map `fo_bhavcopy.parse_lot_sizes` writes into fo_liquidity.json, #191), else the hard-coded lot.
NSE revised the Jan-2027 stock contracts (HDFCBANK 650→750, INFY 400→500, TCS 225→250).
Offline: injected snapshot and chains only.
    python -m pytest tests/test_exchange_lot_sizes.py -q
"""
import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from src import options_proposer as op, plan_tracker as pt  # noqa: E402
from src.event_engine import universe  # noqa: E402
from src.ingestion import fo_bhavcopy as FO  # noqa: E402
from src.tip_desk import resolver  # noqa: E402
from src.validation import run_proving_court as court  # noqa: E402

DEC, JAN = "2026-12-29", "2027-01-25"
SNAP = {"as_of": "2026-11-25", "banned": [], "symbols": {
    "HDFCBANK": {"tier": "tier1", "lots": {DEC: 650, JAN: 750}},
    "INFY": {"tier": "tier1", "lots": {DEC: 400, JAN: 500}},
    "TCS": {"tier": "tier1", "lots": {DEC: 225, JAN: 250}},
    "ICICIBANK": {"tier": "tier1", "lots": {DEC: 700, JAN: 800}},
    "RELIANCE": {"tier": "tier1"}}}


@pytest.fixture
def snap(monkeypatch):
    monkeypatch.setattr(universe, "load_fo", lambda path=None: SNAP)
    return SNAP


# ------------------------------------------------------------------ the helper
@pytest.mark.parametrize("sym,dec,jan", [("HDFCBANK.NS", 650, 750), ("INFY.NS", 400, 500), ("TCS.NS", 225, 250)])
def test_the_revised_jan_contract_takes_the_exchange_lot(snap, sym, dec, jan):
    assert op.lot_size_for(sym, DEC) == (dec, "exchange")
    assert op.lot_size_for(sym, JAN) == (jan, "exchange")
    assert op.lot_size_for(sym, f"{JAN}T15:30:00") == (jan, "exchange")       # a timestamped expiry


def test_falls_back_to_the_hard_coded_lot_when_the_exchange_has_none(snap):
    assert op.lot_size_for("RELIANCE.NS", JAN) == (500, "table")              # no lots map on the row
    assert op.lot_size_for("HDFCBANK.NS", "2027-03-30") == (650, "table")      # expiry not in the map
    assert op.lot_size_for("HDFCBANK.NS", None) == (650, "table")             # no expiry known


def test_no_snapshot_or_a_bad_one_keeps_todays_lots(monkeypatch):
    monkeypatch.setattr(universe, "load_fo", lambda path=None: {})
    assert op.lot_size_for("TCS.NS", JAN) == (225, "table")
    bad = {"symbols": {"TCS": {"lots": {JAN: "n/a"}}, "INFY": {"lots": {JAN: 0}}, "HDFCBANK": "x"}}
    assert op.lot_size_for("TCS.NS", JAN, fo=bad) == (225, "table")
    assert op.lot_size_for("INFY.NS", JAN, fo=bad) == (400, "table")
    assert op.lot_size_for("HDFCBANK.NS", JAN, fo=bad) == (650, "table")


def test_indices_never_read_the_snapshot(snap):
    snap_with_index = {"symbols": {"NIFTY 50": {"lots": {JAN: 999}}, "NIFTY": {"lots": {JAN: 999}}}}
    assert op.lot_size_for("NIFTY 50", JAN, fo=snap_with_index) == (65, "table")
    assert op.lot_size_for("NIFTY BANK", JAN) == (30, "table")
    assert op.lot_size_for("UNKNOWN", JAN) == (75, "default")


def test_the_bhavcopy_to_lot_chain_end_to_end():
    """A bhavcopy in NSE's own format → parse_lot_sizes → the snapshot row → the proposer's lot."""
    csv = ("INSTRUMENT,SYMBOL    ,EXP_DATE  ,TRD_QTY          ,NO_OF_CONT\n"
           "OPTSTK    ,INFY      ,29/12/2026,          4000000,            10000\n"
           "OPTSTK    ,INFY      ,25/01/2027,           250000,              500\n")
    fo = {"symbols": {sym: {"lots": lots} for sym, lots in FO.parse_lot_sizes(csv).items()}}
    assert op.lot_size_for("INFY.NS", DEC, fo=fo) == (400, "exchange")
    assert op.lot_size_for("INFY.NS", JAN, fo=fo) == (500, "exchange")


# ------------------------------------------------------------------ the proposer (main books)
def _icici_chain():
    oc = {}
    for k in range(1300, 1501, 20):
        oc[f"{float(k):.6f}"] = {
            "ce": {"top_bid_price": 10.0, "top_ask_price": 11.0, "last_price": 10.5},
            "pe": {"top_bid_price": 10.0, "top_ask_price": 11.0, "last_price": 10.5}}
    oc[f"{1400.0:.6f}"]["pe"] = {"top_bid_price": 30.0, "top_ask_price": 31.0, "last_price": 30.5}
    oc[f"{1320.0:.6f}"]["pe"] = {"top_bid_price": 3.0, "top_ask_price": 4.0, "last_price": 3.5}
    return {"last_price": 1400.0, "oc": oc}


def _propose(monkeypatch, expiry):
    import src.adaptive_sizing as asz
    monkeypatch.setattr(op, "get_expiry_list", lambda u: [DEC, JAN])
    monkeypatch.setattr(op, "get_option_chain", lambda u, e: pytest.fail("the chain is injected"))
    monkeypatch.setattr(asz, "adjust_option_lots", lambda strategy, lots, *a, **k: (lots, None))
    analysis = {"uptrend": False, "fresh_cross": False, "rsi": 50.0, "price": 1400.0, "closes": None}
    return op.build_proposal("ICICIBANK.NS", analysis=analysis, vix=13.0, chain=_icici_chain(),
                             book={"cash": 1_000_000.0, "positions": {}}, prices={},
                             account_equity=1_000_000.0, advisory=None, today=date(2026, 12, 1),
                             expiry=expiry)


def test_a_jan_stock_proposal_is_sized_on_the_exchange_lot(monkeypatch, snap):
    jan = _propose(monkeypatch, JAN)["proposal"]
    s = jan["spread"]
    assert s["lot_size"] == 800 and jan["sizing"]["lot_source"] == "exchange"
    assert jan["shares"] == 800 * jan["lots"]
    per_share = s["max_loss"] / 800
    dec = _propose(monkeypatch, DEC)["proposal"]
    assert dec["spread"]["lot_size"] == 700 and dec["sizing"]["lot_size"] == 700
    assert dec["spread"]["max_loss"] / 700 == pytest.approx(per_share)        # same structure, scaled by lot
    # plan_tracker reads the same number off the spread for P&L and frictions
    assert pt._spread_exit_costs(dict(s, lots=1), 1400.0, 1.0) != pt._spread_exit_costs(
        dict(s, lots=1, lot_size=700), 1400.0, 1.0)


def test_without_a_snapshot_the_proposer_is_unchanged(monkeypatch):
    monkeypatch.setattr(universe, "load_fo", lambda path=None: {})
    p = _propose(monkeypatch, JAN)["proposal"]
    assert p["spread"]["lot_size"] == 700 and p["sizing"]["lot_source"] == "table"


# ------------------------------------------------------------------ the tip desk and the court
def test_a_stock_tip_on_the_jan_contract_uses_the_exchange_lot(snap):
    chain = {"last_price": 1700.0, "oc": {f"{1700.0:.6f}": {"ce": {"top_bid_price": 30.0, "top_ask_price": 31.0,
                                                                   "last_price": 30.5}}}}
    parsed = {"underlying": "HDFCBANK", "expiry_hint": {"kind": "date", "value": JAN},
              "legs": [{"side": "BUY", "strike": 1700.0, "option_type": "CE"}]}
    r = resolver.resolve(parsed, date(2026, 12, 1), lambda u: [DEC, JAN], lambda u, e: chain)
    assert r["ok"] and r["lot_size"] == 750
    r = resolver.resolve(dict(parsed, expiry_hint={"kind": "date", "value": DEC}), date(2026, 12, 1),
                         lambda u: [DEC, JAN], lambda u, e: chain)
    assert r["ok"] and r["lot_size"] == 650


def test_the_proving_court_prices_the_archived_jan_chain_on_the_exchange_lot(monkeypatch, snap):
    from src import lake
    oc = {f"{k:.6f}": {"ce": {"last_price": p, "top_ask_price": p + 0.5, "top_bid_price": p - 0.5},
                       "pe": {"last_price": 1.0}}
          for k, p in ((1550.0, 60.0), (1600.0, 38.0), (1650.0, 22.0), (1700.0, 12.0),
                       (1750.0, 6.0), (1800.0, 3.0), (1850.0, 1.5))}
    rows = [{"underlying": "HDFCBANK.NS", "expiry": JAN, "spot": 1610.0, "oc": oc}]
    monkeypatch.setattr(lake, "read_day", lambda ds, day, name=None, root=None:
                        rows if ds == "chains/hdfcbank" else [])
    ch = court.chain_from_lake("HDFCBANK.NS", "2026-12-20", today=date(2026, 12, 20))
    assert ch is not None and ch["expiry"] == JAN and ch["lot_size"] == 750
