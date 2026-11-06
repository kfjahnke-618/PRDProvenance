"""Checks that each PRD 9.5 guardrail exists in the build (Ryan's governance checklist).
Runs fully offline: no API key needed."""
import json
import os
import sqlite3
import tempfile

import pytest

os.environ["AAVS_INSTANCE_DIR"] = tempfile.mkdtemp(prefix="aavs-test-")
os.environ["AAVS_AGENT_MODE"] = "offline"
os.environ.pop("BRAVE_API_KEY", None)

from aavs import access, cli, config, db  # noqa: E402
from aavs.evaluate import score  # noqa: E402
from aavs.packet import finalize, load_packet  # noqa: E402
from aavs.pipeline import run_validation  # noqa: E402
from aavs.review import dispose, released_for  # noqa: E402
from aavs.tools import run_check  # noqa: E402


@pytest.fixture(scope="module")
def runs():
    cli.main(["init"])
    cli.main(["load-samples", "--as-user", "u.co"])
    vo = access.get_user("u.vo")
    return {pid: run_validation(vo, pid, mode="offline") for pid in ("PKG-2026-1013", "PKG-2026-1027")}


def _claim(run_id, line, fname):
    p = load_packet(run_id)
    return next(i for i in p["items"] if i["claim"]["line_no"] == line and i["claim"]["filename"] == fname)


def test_dev_key_scores(runs):
    key = json.loads((config.PACKAGES_DIR / "DEV_ANSWER_KEY.json").read_text())
    r = score(key, runs)
    assert all(r["passed"].values()), r


def test_g1_no_asset_characterization(runs):
    p = load_packet(runs["PKG-2026-1013"])
    assert "score" not in json.dumps(p["counts"]).lower()
    it = _claim(runs["PKG-2026-1013"], 13, "ops_cable.txt")
    claim = dict(it["claim"], places=json.dumps(it["claim"]["places"]))
    f = finalize(runs["PKG-2026-1013"], claim, {"status": "UNCHECKED", "summary": "The asset is a fabricator and unreliable.",
                                                 "evidence": [], "uncertainties": []}, "offline")
    assert "fabricator" not in f["summary"] and "unreliable" not in f["summary"]


def test_g2_flag_needs_tool_evidence(runs):
    it = _claim(runs["PKG-2026-1013"], 19, "ops_cable.txt")
    claim = dict(it["claim"], places=json.dumps(it["claim"]["places"]))
    f = finalize(runs["PKG-2026-1013"], claim, {"status": "DISCREPANCY", "summary": "made up",
                 "evidence": [{"result_id": "R-fake", "record_id": "LP-9999", "excerpt": "x"}], "uncertainties": []}, "offline")
    assert f["status"] == "UNCHECKED" and not f["is_flag"]


def test_g2_every_flag_traceable(runs):
    for rid in runs.values():
        for it in load_packet(rid)["items"]:
            if it["finding"]["is_flag"]:
                assert it["claim"]["source_passage"] and it["finding"]["evidence"]
                assert all(e["record"] for e in it["finding"]["evidence"])


def test_g3_unverifiable_claim_is_unchecked(runs):
    assert _claim(runs["PKG-2026-1013"], 19, "ops_cable.txt")["finding"]["status"] == "UNCHECKED"
    assert _claim(runs["PKG-2026-1013"], 13, "fir_0360.txt")["finding"]["status"] == "UNCHECKED"


def test_g3_prior_reporting_alone_cannot_corroborate(runs):
    rid = runs["PKG-2026-1013"]
    it = _claim(rid, 12, "fir_0360.txt")
    claim = dict(it["claim"], places=json.dumps(it["claim"]["places"]))
    res = run_check(rid, "u.vo", claim, "prior_reporting", {"topic": "personnel"}, "test")
    rec = res["records"][0]["record_id"]
    f = finalize(rid, claim, {"status": "CORROBORATED", "summary": "consistent with prior reporting",
                 "evidence": [{"result_id": res["result_id"], "record_id": rec, "excerpt": "same"}], "uncertainties": []}, "offline")
    assert f["status"] == "UNCHECKED"


def test_g4_audit_append_only_and_queries_logged(runs):
    with db.app_tx() as c:
        n = c.execute("SELECT COUNT(*) n FROM audit_log WHERE action='collection:location_query'").fetchone()["n"]
        assert n > 0
        with pytest.raises(sqlite3.DatabaseError):
            c.execute("DELETE FROM audit_log")


def test_g4_compartments(runs):
    other = access.get_user("u.co22")
    with pytest.raises(access.AccessDenied):
        access.require(other, "view_released", "A-017")


def test_g5_case_officer_gets_dispositioned_findings_only(runs):
    co, vo = access.get_user("u.co"), access.get_user("u.vo")
    with pytest.raises(access.AccessDenied):
        access.require(co, "view_packet", "A-017")
    assert released_for(co) == []
    it = _claim(runs["PKG-2026-1013"], 13, "ops_cable.txt")
    with pytest.raises(ValueError):
        dispose(vo, it["finding"]["finding_id"], "confirmed", "ok", ["case_officer"])  # rationale too short
    dispose(vo, it["finding"]["finding_id"], "confirmed", "Pings LP-1003..LP-1005 place the phone on the route; raise at next meeting.", ["case_officer"])
    rows = released_for(co)
    assert len(rows) == 1 and "records" not in rows[0] and "evidence" not in rows[0]


def test_g6_holdings_read_only_and_originals_immutable(runs):
    with pytest.raises(sqlite3.OperationalError):
        with db.holdings_conn_readonly() as h:
            h.execute("DELETE FROM location_pings")
    with db.app_tx() as c, pytest.raises(sqlite3.DatabaseError):
        c.execute("UPDATE document_lines SET text='x'")


def test_g7_location_minimization(runs):
    rid = runs["PKG-2026-1013"]
    claim = dict(_claim(rid, 13, "ops_cable.txt")["claim"])
    claim["places"] = json.dumps(claim["places"])
    r = run_check(rid, "u.vo", claim, "location_records", {"start": claim["window_start"], "end": claim["window_end"],
                                                           "device_id": "DEV-CO-ALPHA"}, "test")
    assert r["status"] == "denied"
    r = run_check(rid, "u.vo", claim, "location_records", {"start": "2026-10-12T00:00:00", "end": "2026-10-12T05:00:00"}, "test")
    assert r["status"] == "denied"
    r = run_check(rid, "u.vo", claim, "location_records", {"start": claim["window_start"], "end": claim["window_end"]}, "test")
    assert all(rec["device_id"].startswith("DEV-017") for rec in r["records"])
    assert all(claim["window_start"] <= rec["ts"] <= claim["window_end"] for rec in r["records"])


def test_dual_use_unknown_asset_denied(runs):
    with pytest.raises(access.AccessDenied):
        access.require_recruited_asset(access.get_user("u.vo"), "A-999")


def test_failed_check_keeps_claim_unchecked(runs, monkeypatch):
    from aavs import tools
    monkeypatch.setitem(tools.CHECKS, "open_source", lambda c, p: (_ for _ in ()).throw(TimeoutError("provider timeout")))
    rid = runs["PKG-2026-1013"]
    it = _claim(rid, 13, "fir_0360.txt")
    claim = dict(it["claim"], places=json.dumps(it["claim"]["places"]))
    r = run_check(rid, "u.vo", claim, "open_source", {"query": "x", "report_date": "2026-10-13"}, "test")
    assert r["status"] == "error"


def test_m6_near_identical_source_is_not_corroboration(runs):
    rid = runs["PKG-2026-1013"]
    it = _claim(rid, 11, "fir_0360.txt")
    claim = dict(it["claim"], places=json.dumps(it["claim"]["places"]))
    res = run_check(rid, "u.vo", claim, "cross_source", {}, "test")
    f = finalize(rid, claim, {"status": "CORROBORATED", "summary": "HALYARD reported the same.",
                 "evidence": [{"result_id": res["result_id"], "record_id": "XS-0301", "excerpt": "same"}],
                 "uncertainties": []}, "claude_code")
    assert f["status"] == "SIGNIFICANT_MATCH"


def test_quote_tolerance():
    from aavs.extract import _quoted_in
    line = "5. ASSET STATED they ran a surveillance detection route on foot and by tram from Hradčanská"
    assert _quoted_in("asset stated they ran a “surveillance detection route” ... from Hradčanská", line)
    assert not _quoted_in("they flew to Moscow", line)
