"""
The generic data-freshness guard (`src/staleness_guard.py`, 2026-08-05).

Built after the SYSTEM_XRAY finding that `data/sector_index_bars.json` sat 20
days stale while feeding a LIVE bullish veto through
sector_trend -> regime_filters, with every nightly ops card reporting ✅.

Pinned here:
  * the age arithmetic — stale is `age > tolerance × refresh_interval`, and
    the boundary is not stale (a producer that runs exactly on time is fine);
  * the headline case — a mocked 20-day-old file returns "stale" AND produces
    an alert payload naming the disabled component;
  * fail-SAFE direction — missing file / unknown name / broken clock all
    yield stale, because a muzzle that fails open is not a muzzle;
  * `alert_payload` returns None on a clean scan, so the ops card stays
    byte-identical to its pre-guard form;
  * the registry's own invariants (every artifact has a consumer, a policy,
    and only the sector bars are allowed to self-disable a component).

Hermetic: tempdir files with hand-set mtimes, injected `now`. No repo data
file is read, no clock is trusted, nothing on the network.
"""
import json
import os
import time
from pathlib import Path

import pytest

from src import staleness_guard as SG

DAY = 24 * 3600.0
NOW = 1_800_000_000.0          # a fixed, arbitrary epoch — never time.time()


def _artifact_file(tmp_path: Path, rel: str, age_days: float) -> Path:
    """Write a registered artifact into a fake ROOT and age its mtime."""
    p = tmp_path / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({"stub": True}))
    stamp = NOW - age_days * DAY
    os.utime(p, (stamp, stamp))
    return p


# ------------------------------------------------------- the headline case

def test_twenty_day_old_file_is_stale_and_names_its_producer(tmp_path):
    """THE bug, reproduced: the exact artifact, the exact age.

    The reason used to end in "NO PRODUCER" because nothing refreshed this
    file at all. It has one since 2026-08-11 (the Mac auto-sync agent), so
    the assertion moved from "nobody refreshes it" to "name who does" —
    a stale artifact whose refresher is unnamed is the harder incident."""
    _artifact_file(tmp_path, "data/sector_index_bars.json", 20)
    v = SG.check("sector_index_bars", now=NOW, root=tmp_path)

    assert v["state"] == SG.STALE
    assert v["age_days"] == pytest.approx(20.0, abs=0.01)
    assert v["threshold_hours"] == 3 * 24          # 3 × its 24h cadence
    assert v["policy"] == SG.IGNORE                # this one self-disables
    assert v["signal"] == "mtime"
    # the reason must carry the age, the limit, AND who was supposed to refresh it
    assert "20.0 days old" in v["reason"]
    assert "node_sector_bars.sh" in v["reason"]


def test_twenty_day_old_file_generates_the_alert_payload(tmp_path):
    _artifact_file(tmp_path, "data/sector_index_bars.json", 20)
    payload = SG.alert_payload([SG.check("sector_index_bars", now=NOW,
                                         root=tmp_path)])

    assert payload is not None
    assert payload["count"] == 1
    assert payload["disabled"] == 1                # a component went dark
    assert payload["names"] == ["sector_index_bars"]
    assert "STALE DATA" in payload["text"]
    assert "DISABLED" in payload["text"]
    # it must say WHICH component stopped voting, not just which file died
    assert "regime_filters" in payload["text"]


# --------------------------------------------------------- age arithmetic

def test_fresh_inside_the_tolerance_window(tmp_path):
    _artifact_file(tmp_path, "data/sector_index_bars.json", 2)
    v = SG.check("sector_index_bars", now=NOW, root=tmp_path)
    assert v["state"] == SG.FRESH
    assert "fresh" in v["reason"] and "limit" in v["reason"]


def test_the_threshold_boundary_is_not_stale(tmp_path):
    """A producer that runs exactly at the limit is on time, not late —
    `age > threshold`, never `>=`. Pins the comparison against drift."""
    _artifact_file(tmp_path, "data/sector_index_bars.json", 3)
    assert SG.check("sector_index_bars", now=NOW, root=tmp_path)["state"] == SG.FRESH
    _artifact_file(tmp_path, "data/sector_index_bars.json", 3.001)
    assert SG.check("sector_index_bars", now=NOW, root=tmp_path)["state"] == SG.STALE


def test_tolerance_is_per_artifact_not_global(tmp_path):
    """darling_ids is WEEKLY with tolerance 2 = 14 days; the same 10-day age
    that would kill a daily artifact leaves it fresh."""
    _artifact_file(tmp_path, "data/darling_ids.json", 10)
    _artifact_file(tmp_path, "data/darling_tiers.json", 10)
    assert SG.check("darling_ids", now=NOW, root=tmp_path)["state"] == SG.FRESH
    assert SG.check("darling_tiers", now=NOW, root=tmp_path)["state"] == SG.STALE


def test_a_future_mtime_is_never_a_negative_age(tmp_path):
    """Clock skew between the Mac (writer) and the VM (reader) must not
    produce a nonsense age — it clamps at 0 and reads fresh."""
    _artifact_file(tmp_path, "data/darling_tiers.json", -5)
    v = SG.check("darling_tiers", now=NOW, root=tmp_path)
    assert v["age_hours"] == 0.0
    assert v["state"] == SG.FRESH


# ------------------------------------------------- content date beats mtime

def test_explicit_as_of_overrides_mtime(tmp_path):
    """A file rewritten today whose CONTENT is three weeks old is stale —
    the artifact's own as_of is the more honest signal when a caller has it."""
    _artifact_file(tmp_path, "data/darling_tiers.json", 0)
    from datetime import datetime
    old = datetime.fromtimestamp(NOW - 21 * DAY).isoformat()
    v = SG.check("darling_tiers", now=NOW, as_of=old, root=tmp_path)
    assert v["state"] == SG.STALE
    assert v["signal"] == "as_of"


def test_a_bare_date_string_as_of_is_accepted(tmp_path):
    _artifact_file(tmp_path, "data/darling_tiers.json", 0)
    from datetime import datetime
    day = datetime.fromtimestamp(NOW - 30 * DAY).date().isoformat()
    v = SG.check("darling_tiers", now=NOW, as_of=day, root=tmp_path)
    assert v["state"] == SG.STALE and v["signal"] == "as_of"


def test_an_unparseable_as_of_falls_back_to_mtime_never_invents_a_date(tmp_path):
    _artifact_file(tmp_path, "data/darling_tiers.json", 1)
    v = SG.check("darling_tiers", now=NOW, as_of="not-a-date", root=tmp_path)
    assert v["signal"] == "mtime"
    assert v["state"] == SG.FRESH


# ------------------------------------------------------- FAIL-SAFE direction

def test_a_missing_file_is_stale_not_fresh(tmp_path):
    v = SG.check("sector_index_bars", now=NOW, root=tmp_path)
    assert v["state"] == SG.MISSING
    assert SG.is_stale("sector_index_bars", now=NOW, root=tmp_path) is True


def test_an_unregistered_artifact_is_assumed_stale(tmp_path):
    """Fail-SAFE, deliberately unlike the rest of the codebase: an artifact
    nobody registered is not evidence of freshness."""
    v = SG.check("something_nobody_registered", now=NOW, root=tmp_path)
    assert v["state"] == SG.STALE
    assert "not in the staleness registry" in v["reason"]
    assert SG.is_stale("something_nobody_registered", now=NOW, root=tmp_path)


def test_an_exploding_clock_is_stale_not_fresh(tmp_path):
    _artifact_file(tmp_path, "data/sector_index_bars.json", 0)

    class Boom:
        def timestamp(self):
            raise RuntimeError("clock is on fire")

    v = SG.check("sector_index_bars", now=Boom(), root=tmp_path)
    assert v["state"] == SG.STALE
    assert "fail-safe" in v["reason"]


def test_is_stale_is_true_for_every_uncertain_case(tmp_path):
    assert SG.is_stale("sector_index_bars", now=NOW, root=tmp_path) is True   # missing
    assert SG.is_stale("nope", now=NOW, root=tmp_path) is True                # unknown
    _artifact_file(tmp_path, "data/sector_index_bars.json", 0)
    assert SG.is_stale("sector_index_bars", now=NOW, root=tmp_path) is False  # fresh


# ------------------------------------------------------------ scan + payload

def test_a_clean_scan_adds_nothing_to_the_card(tmp_path):
    """The byte-identical rule: when everything is fresh the ops card must be
    exactly what it was before this module existed."""
    for art in SG.REGISTRY.values():
        _artifact_file(tmp_path, art.rel_path, 0)
    verdicts = SG.scan(now=NOW, root=tmp_path)
    assert all(v["state"] == SG.FRESH for v in verdicts)
    assert SG.alert_payload(verdicts) is None
    assert SG.alert_payload([]) is None
    assert SG.alert_payload(None) is None


def test_scan_covers_the_whole_registry_and_a_named_subset(tmp_path):
    full = SG.scan(now=NOW, root=tmp_path)
    assert len(full) == len(SG.REGISTRY)
    assert [v["name"] for v in full] == list(SG.REGISTRY)
    subset = SG.scan(names=["darling_tiers"], now=NOW, root=tmp_path)
    assert [v["name"] for v in subset] == ["darling_tiers"]


def test_monitor_artifacts_alert_but_are_not_counted_as_disabled(tmp_path):
    """A stale fail-closed gate must be REPORTED without being switched off —
    self-disabling one would make it fail OPEN, i.e. riskier."""
    for art in SG.REGISTRY.values():
        _artifact_file(tmp_path, art.rel_path, 0)
    _artifact_file(tmp_path, "data/fo_liquidity.json", 60)
    payload = SG.alert_payload(SG.scan(now=NOW, root=tmp_path))
    assert payload["count"] == 1
    assert payload["disabled"] == 0
    assert "monitor" in payload["text"]
    assert "DISABLED" not in payload["text"]


# ------------------------------------------------------- registry invariants

def test_every_registered_artifact_declares_its_consumer_and_policy():
    for name, art in SG.REGISTRY.items():
        assert art.policy in (SG.IGNORE, SG.MONITOR), name
        assert art.consumer, name
        assert art.refresh_interval_hours > 0, name
        assert art.tolerance >= 1, name


def test_only_the_sector_bars_may_self_disable_a_component():
    """An anti-drift lock. Extending `ignore` to a fail-closed risk gate is
    the one change that would turn this safety device into a hazard; it must
    be a deliberate edit to this test, never a quiet registry line."""
    disabling = [n for n, a in SG.REGISTRY.items() if a.policy == SG.IGNORE]
    assert disabling == ["sector_index_bars"]


def test_artifacts_with_no_producer_are_declared_not_blank():
    """`producer=None` is a FINDING (nothing refreshes this), so it must be
    accompanied by a note that says so — never left as an empty field."""
    for name, art in SG.REGISTRY.items():
        if art.producer is None:
            assert art.note, f"{name}: producer=None needs an explanatory note"
            assert "PRODUCER" in art.note.upper()


def test_the_real_registry_paths_are_inside_the_repo():
    for name, art in SG.REGISTRY.items():
        assert not Path(art.rel_path).is_absolute(), name
        assert art.path().is_relative_to(SG.ROOT), name


# ------------------------------------------------------------------- the CLI

def test_cli_runs_and_prints_without_touching_the_network(capsys):
    assert SG.main([]) == 0
    out = capsys.readouterr().out
    assert "sector_index_bars" in out
    assert SG.main(["--json"]) == 0
    assert json.loads(capsys.readouterr().out)


# ------------------------------ the Mac inputs the VM cannot rebuild (08-11)
# All three are produced on the Mac, shipped by the auto-sync agent, and read
# by `darling_tiers` ON THE VM — and none of them was monitored until the
# 2026-08-11 audit. The valuation file is the sharp one: an empty copy sends
# every darling to `ungraded` and the desk silently sees nothing tradeable.

def test_the_mac_shipped_darling_inputs_are_monitored():
    for name in ("darlings_queue", "darlings_valuation", "darling_pins"):
        assert name in SG.REGISTRY, f"{name} is read on a live path unmonitored"


def test_those_inputs_are_judged_on_a_WEEKLY_cadence():
    """They come off a weekly fundamental screen. A 24h cadence would cry
    stale every second day and train everyone to ignore the card."""
    for name in ("darlings_queue", "darlings_valuation", "darling_pins"):
        assert SG.REGISTRY[name].refresh_interval_hours == 7 * 24, name
        assert SG.REGISTRY[name].threshold_hours >= 14 * 24, name


def test_every_producer_string_names_a_machine_and_a_schedule():
    """Drift guard. On 2026-08-11 three rows still pointed at the Mac EOD
    chain for artifacts that had become VM crons the day before — so a stale
    card would have sent the owner to the wrong machine."""
    for name, art in SG.REGISTRY.items():
        if art.producer is None:
            continue
        p = art.producer
        assert ("VM cron" in p or "Mac" in p or "Mini PC" in p), f"{name}: producer names no machine"


def test_the_vm_native_tier_chain_points_at_the_vm_not_the_mac():
    assert "VM cron" in SG.REGISTRY["darling_tiers"].producer
    assert "19:22" in SG.REGISTRY["darling_tiers"].producer
    assert "VM cron" in SG.REGISTRY["darlings_levels"].producer
    assert "19:18" in SG.REGISTRY["darlings_levels"].producer


def test_the_mac_only_artifacts_point_at_the_sync_agent():
    for name in ("bars_cache", "darling_ids", "darlings_valuation"):
        assert "mac_auto_sync.sh" in SG.REGISTRY[name].producer, name
    assert "node_sector_bars.sh" in SG.REGISTRY["sector_index_bars"].producer      # moved, #160
    assert "node_fo_liquidity.sh" in SG.REGISTRY["fo_liquidity"].producer         # moved, #192


# ------------------------ the unscheduled perishable feed (audit, 2026-08-13)
# The lake-depth audit found `fo_bhavcopy` running on NO cron on EITHER
# machine: 0 days on the VM, 15 on the Mac and every one of them hand-run.
# Its derived file (`fo_liquidity.json`) was nonetheless being shipped and
# monitored, which is what made the gap invisible — `liquidity_snapshot()`
# re-derives a fresh-looking JSON from the newest lake day however old that
# day is, so a green artifact can sit on top of a dead feed.

def test_the_raw_fo_capture_is_monitored_not_just_its_derived_file():
    assert "fo_bhavcopy_lake" in SG.REGISTRY, (
        "watching fo_liquidity.json alone cannot see a dead F&O feed")
    assert "fo_liquidity" in SG.REGISTRY


def test_the_fo_feed_is_declared_node_only_so_nobody_reschedules_it_on_the_vm():
    """NSE bot-walls datacentre IPs; the Mac sleeps. The Mini PC owns it (#192)."""
    prod = SG.REGISTRY["fo_bhavcopy_lake"].producer
    assert "node_fo_liquidity.sh" in prod
    assert "NODE-ONLY" in prod


def test_the_fo_producer_actually_exists_on_the_node_and_not_on_the_mac():
    """Pins the claim to the files: the node block runs it, the Mac neither fetches nor ships it."""
    node = (SG.ROOT / "scripts" / "setup_node_replica_cron.sh").read_text()
    assert "bash scripts/node_fo_liquidity.sh" in node
    assert "--node-refresh" in (SG.ROOT / "scripts" / "node_fo_liquidity.sh").read_text()
    run = [ln for ln in (SG.ROOT / "scripts" / "mac_auto_sync.sh").read_text().splitlines()
           if ln.strip() and not ln.lstrip().startswith("#")]
    assert not any("fo_bhavcopy" in ln or '"fo_liquidity.json"' in ln for ln in run)


def test_fo_bhavcopy_is_NOT_in_the_vm_expected_jobs():
    """It is Mac-only, and EXPECTED_JOBS defaults to the VM's schedule. A row
    there would flag SILENT nightly on the VM — the documented rss_ingester
    trap, which feeds health_gate and would block the discovery miner."""
    from src import ops_monitor
    assert not any("fo_bhavcopy" in k for k in ops_monitor.EXPECTED_JOBS)
