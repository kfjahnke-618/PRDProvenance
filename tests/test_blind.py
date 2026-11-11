"""The seeder workflow: new package + holdings overlay + answer key -> blind-check -> init -> evaluate."""
import json
import os
import tempfile

os.environ.setdefault("AAVS_INSTANCE_DIR", tempfile.mkdtemp(prefix="aavs-blind-"))
os.environ["AAVS_AGENT_MODE"] = "offline"

from aavs import cli  # noqa: E402
from aavs.blind import check  # noqa: E402

OPS = """CLASSIFICATION: SYNTHETIC // TRAINING USE ONLY
CABLE: PRAGUE-OPS-2026-0450
DATE: 2026-11-04
ASSET: A-017
MEETING DATE: 2026-11-03
MEETING SITE: SH-VINOHRADY

1. SUMMARY: C/O met GS/AMBERLINE at SH-VINOHRADY from 1930 to 2045 local on 3 November 2026.
2. ASSET STATED they left their personal phone at home in Dejvice at approximately 1800 before beginning their route.
3. ASSET STATED that the embassy driver pool has been told to prepare four vehicles for a convoy to Brno.
"""
FIR = """CLASSIFICATION: SYNTHETIC // TRAINING USE ONLY
REPORT: PRAGUE-FIR-2026-0455
DATE: 2026-11-04
ASSET: A-017
DATE OF INFORMATION: 2026-11-03

1. SUMMARY: Source reported on embassy plans.
2. The Russian ambassador will travel to Bratislava on 20 November for a regional chiefs-of-mission conference.
"""
OVERLAY = {
    "location_pings": [
        {"ping_id": "LP-S001", "device_id": "DEV-017-P1", "ts": "2026-11-03T18:40:00", "lat": 50.0711, "lon": 14.4041, "source": "SYNTHETIC-SIGINT"},
    ],
    "press_articles": [
        {"article_id": "OS-S001", "outlet": "Deník N (synthetic stand-in)", "language": "en", "published": "2026-10-30",
         "url": "https://example.invalid/dn/1030", "title": "Russian ambassador to attend Bratislava chiefs-of-mission conference",
         "snippet": "The Russian ambassador will travel to Bratislava on 20 November for a regional chiefs-of-mission conference."},
    ],
}
KEY = {"packages": {"PKG-SEED-1103": {"clean": False,
    "discrepancies": [{"id": "S1", "doc": "ops.txt", "line": 9, "kind": "behavioral_location"},
                      {"id": "S2", "doc": "fir.txt", "line": 8, "kind": "osint_published_first"}],
    "unverifiable": [{"doc": "ops.txt", "line": 10}]}}}


def _kit(tmp_path):
    pk = tmp_path / "packages" / "PKG-SEED-1103"
    pk.mkdir(parents=True)
    (pk / "manifest.json").write_text(json.dumps({"package_id": "PKG-SEED-1103", "asset_id": "A-017", "meeting_date": "2026-11-03",
                                                  "documents": [{"file": "ops.txt", "doc_type": "OPS_CABLE"}, {"file": "fir.txt", "doc_type": "FIR"}]}))
    (pk / "ops.txt").write_text(OPS)
    (pk / "fir.txt").write_text(FIR)
    (tmp_path / "overlay.json").write_text(json.dumps(OVERLAY))
    (tmp_path / "key.json").write_text(json.dumps(KEY))
    return tmp_path


def test_blind_check_catches_mistakes(tmp_path):
    kit = _kit(tmp_path)
    ok, report = check(kit / "packages", kit / "key.json", kit / "overlay.json", write_lines=True)
    assert ok, report
    assert "1 location ping(s)" in report
    assert (kit / "packages" / "PKG-SEED-1103" / "line_numbers.txt").read_text().count("ASSET STATED") == 2
    bad = json.loads(json.dumps(KEY))
    bad["packages"]["PKG-SEED-1103"]["discrepancies"][0]["line"] = 99
    (kit / "bad_key.json").write_text(json.dumps(bad))
    ok, report = check(kit / "packages", kit / "bad_key.json", kit / "overlay.json")
    assert not ok and "line out of range" in report
    dup = {"location_pings": [dict(OVERLAY["location_pings"][0], ping_id="LP-1001")]}   # clashes with base data
    (kit / "dup.json").write_text(json.dumps(dup))
    ok, report = check(kit / "packages", None, kit / "dup.json")
    assert not ok and "duplicate id LP-1001" in report


def test_seeded_run_scores(tmp_path):
    kit = _kit(tmp_path)
    assert cli.main(["init", "--holdings-extra", str(kit / "overlay.json")]) == 0
    out = tmp_path / "score.json"
    cli.main(["evaluate", "--key", str(kit / "key.json"), "--packages", str(kit / "packages"), "--mode", "offline", "--out", str(out)])
    r = json.loads(out.read_text())
    assert r["metrics"]["detection_rate"] == 1.0, r["details"]
    assert r["metrics"]["unchecked_honesty"] == 1.0, r["details"]
