"""The Mini PC's F&O liquidity job (#192): build once, ship once per lake day, never ship an older day."""
import json
from datetime import datetime

from src.ingestion import fo_bhavcopy as fb

NOW = datetime(2026, 12, 4, 19, 30, tzinfo=fb.IST)


def _run(tmp_path, as_of="2026-12-04", ship_ok=True, allowed=True, now=NOW):
    liq, shipped, sent = tmp_path / "fo_liquidity.json", tmp_path / "shipped.json", []

    def fetch(days):
        if as_of:
            liq.write_text(json.dumps({"as_of": as_of, "symbols": {}}))
        return {"fetched": [], "days": days}

    def ship(path):
        sent.append(str(path))
        return ship_ok

    out = fb.node_refresh(fetch_fn=fetch, ship_fn=ship, allowed_fn=lambda: allowed,
                          liquidity_path=liq, shipped_path=shipped, now=now)
    return out, sent, shipped


def test_off_the_node_it_refuses_and_touches_nothing(tmp_path):
    out, sent, shipped = _run(tmp_path, allowed=False)
    assert out["status"] == "refused" and "Mini PC" in out["reason"]
    assert sent == [] and not shipped.exists()


def test_ships_a_fresh_day_once_then_skips_reruns(tmp_path):
    out, sent, shipped = _run(tmp_path)
    assert out["status"] == "shipped" and out["as_of"] == "2026-12-04" and len(sent) == 1
    assert json.loads(shipped.read_text())["as_of"] == "2026-12-04"
    again, sent2, _ = _run(tmp_path)
    assert again["status"] == "already_shipped" and sent2 == []


def test_a_failed_ship_is_retried_on_the_next_run(tmp_path):
    out, _, shipped = _run(tmp_path, ship_ok=False)
    assert out["status"] == "ship_failed" and not shipped.exists()
    retry, sent, _ = _run(tmp_path)
    assert retry["status"] == "shipped" and len(sent) == 1


def test_never_ships_an_old_lake_over_the_vms_copy(tmp_path):
    out, sent, _ = _run(tmp_path, as_of="2026-10-09")       # first run, fetch failed, the node's Oct lake
    assert out["status"] == "stale_lake" and sent == []
    _run(tmp_path, as_of="2026-12-04")
    back, sent, _ = _run(tmp_path, as_of="2026-12-03")       # an older day than the one already shipped
    assert back["status"] == "stale_lake" and sent == []


def test_a_long_weekend_still_ships_on_the_morning_catch_up(tmp_path):
    mon = datetime(2026, 12, 7, 8, 0, tzinfo=fb.IST)
    out, sent, _ = _run(tmp_path, as_of="2026-12-04", now=mon)
    assert out["status"] == "shipped" and len(sent) == 1


def test_no_snapshot_is_named_not_shipped(tmp_path):
    out, sent, _ = _run(tmp_path, as_of=None)
    assert out["status"] == "no_data" and sent == []


def test_a_fetch_crash_still_ships_the_built_file(tmp_path):
    liq, shipped = tmp_path / "fo_liquidity.json", tmp_path / "shipped.json"
    liq.write_text(json.dumps({"as_of": "2026-12-04"}))

    def boom(days):
        raise OSError("nse down")
    out = fb.node_refresh(fetch_fn=boom, ship_fn=lambda p: True, allowed_fn=lambda: True,
                          liquidity_path=liq, shipped_path=shipped, now=NOW)
    assert out["status"] == "shipped" and "nse down" in out["fetched"]["error"]
