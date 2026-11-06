"""Phase 2 acceptance criteria, one test per must-have capability (PRD 4.1, M1-M10).

The criteria text in each docstring is the same text as the revised PRD table
(docs/PRD_revisions.md). Runs offline on the sample Prague packages."""
import json
import os
import sqlite3
import tempfile

import pytest

os.environ["AAVS_INSTANCE_DIR"] = tempfile.mkdtemp(prefix="aavs-accept-")
os.environ["AAVS_AGENT_MODE"] = "offline"
os.environ.pop("BRAVE_API_KEY", None)
os.environ.pop("TAVILY_API_KEY", None)

from aavs import access, cli, db  # noqa: E402
from aavs.agent import TOOLS  # noqa: E402
from aavs.ingest import package_documents  # noqa: E402
from aavs.network import analyze  # noqa: E402
from aavs.packet import load_packet  # noqa: E402
from aavs.pipeline import run_validation  # noqa: E402
from aavs.review import dispose  # noqa: E402
from aavs.tools import CHECK_TYPES  # noqa: E402

PKG, CLEAN = "PKG-2026-1013", "PKG-2026-1027"


@pytest.fixture(scope="module")
def runs():
    cli.main(["init"])
    cli.main(["load-samples", "--as-user", "u.co"])
    vo = access.get_user("u.vo")
    return {p: run_validation(vo, p, mode="offline") for p in (PKG, CLEAN)}


def items(run_id):
    return load_packet(run_id)["items"]


def at(run_id, fname, line):
    return next(i for i in items(run_id) if i["claim"]["filename"] == fname and i["claim"]["line_no"] == line)


def test_M1_ingestion_and_claim_extraction(runs):
    """M1: Every asset-attributed paragraph in the Ops Cable and every substantive FIR paragraph yields at least
    one claim; every claim's source passage appears verbatim in the cited line; each claim stores date and asset
    ID; Case Officer observations yield no claims."""
    for pkg, rid in runs.items():
        claimed = {(i["claim"]["filename"], i["claim"]["line_no"]) for i in items(rid)}
        for d in package_documents(pkg):
            lines = {l["line_no"]: l["text"] for l in d["lines"]}
            for n, t in lines.items():
                asset_para = ("ASSET STATED" in t) if d["doc_type"] == "OPS_CABLE" else (
                    t[:3].strip().rstrip(".").isdigit() and "SUMMARY" not in t)
                if asset_para:
                    assert (d["filename"], n) in claimed, f"{d['filename']} L{n} produced no claim"
                if "C/O OBSERVATION" in t:
                    assert (d["filename"], n) not in claimed
        for i in items(rid):
            c = i["claim"]
            line = next(l["text"] for d in package_documents(pkg) if d["doc_id"] == c["doc_id"]
                        for l in d["lines"] if l["line_no"] == c["line_no"])
            assert c["source_passage"].strip() in line
            assert c["claim_date"] and c["asset_id"] == "A-017"


def test_M2_validation_planning(runs):
    """M2: Every check records a non-empty reason; no claim receives all five checks; location queries run only
    for behavioral claims with a time window; total checks are at most 50% of (claims x 5)."""
    for rid in runs.values():
        its = items(rid)
        total = 0
        for i in its:
            checks = i["finding"]["checks_selected"]["checks"]
            total += len(checks)
            assert all(ch["reason"].strip() for ch in checks)
            assert len({ch["check"] for ch in checks}) < len(CHECK_TYPES)
            assert set(i["finding"]["checks_selected"]["not_selected"]) == set(CHECK_TYPES) - {ch["check"] for ch in checks}
            if any(ch["check"] == "location_records" for ch in checks):
                assert i["claim"]["claim_type"] == "behavioral" and i["claim"]["window_start"]
        assert total <= 0.5 * len(its) * len(CHECK_TYPES)


def test_M3_behavioral_validation(runs):
    """M3: A planted location discrepancy is flagged DISCREPANCY citing the specific pings; a device that follows a
    claimed surveillance detection route is reported as SIGNIFICANT_MATCH; a phone-at-home claim that location
    records support is CORROBORATED, not flagged."""
    f = at(runs[PKG], "ops_cable.txt", 13)["finding"]
    assert f["status"] == "DISCREPANCY" and {"LP-1003", "LP-1004", "LP-1005"} <= {e["record_id"] for e in f["evidence"]}
    assert at(runs[PKG], "ops_cable.txt", 14)["finding"]["status"] == "SIGNIFICANT_MATCH"
    assert at(runs[CLEAN], "ops_cable.txt", 11)["finding"]["status"] == "CORROBORATED"


def test_M4_informational_validation(runs):
    """M4: Information public before the asset reported it is flagged with the earliest publication, its date
    and its overlap, citing the article; claims with no earlier press carry no published-first flag."""
    f = at(runs[PKG], "fir_0360.txt", 10)["finding"]
    pub = [e for e in f["evidence"] if e["check"] == "open_source"]
    assert f["status"] == "DISCREPANCY" and pub
    assert min(e["record"]["published"] for e in pub) == "2026-10-02" < "2026-10-13"
    assert all("overlap_with_claim" in e["record"] for e in pub)
    for i in items(runs[CLEAN]):
        assert not any(e["check"] == "open_source" for e in i["finding"]["evidence"])


def test_M5_historical_reporting_comparison(runs):
    """M5: A change in claimed access versus the asset's own earlier statements is flagged citing the prior record;
    prior reporting alone never yields CORROBORATED."""
    f = at(runs[PKG], "ops_cable.txt", 16)["finding"]
    assert f["status"] == "DISCREPANCY" and any(e["record_id"] == "PR-0103" for e in f["evidence"])
    for rid in runs.values():
        for i in items(rid):
            if i["finding"]["status"] == "CORROBORATED":
                assert any(e["check"] != "prior_reporting" for e in i["finding"]["evidence"])


def test_M6_cross_source_comparison(runs):
    """M6: A contradiction from another source is flagged citing that report; near-identical reporting from another
    source is flagged as possible common sourcing and is never counted as corroboration."""
    f = at(runs[PKG], "fir_0360.txt", 12)["finding"]
    assert f["status"] == "DISCREPANCY" and any(e["record_id"] == "XS-0302" for e in f["evidence"])
    g = at(runs[PKG], "fir_0360.txt", 11)["finding"]
    assert g["status"] == "SIGNIFICANT_MATCH" and any(e["record_id"] == "XS-0301" for e in g["evidence"])


def test_M7_evidence_packet(runs):
    """M7: Every finding shows the original claim and source line, the checks performed with reasons, the checks not
    selected, supporting records for every flag, and remaining uncertainties; the packet contains no asset score."""
    p = load_packet(runs[PKG])
    assert not any("score" in k.lower() or "reliab" in k.lower() for k in p)
    for i in p["items"]:
        f = i["finding"]
        assert i["claim"]["source_passage"] and i["claim"]["line_no"]
        assert "checks" in f["checks_selected"] and "not_selected" in f["checks_selected"]
        assert isinstance(f["uncertainties"], list)
        if f["is_flag"]:
            assert f["evidence"] and all(e["record"] for e in f["evidence"])


def test_M8_human_review_and_disposition(runs):
    """M8: The officer can confirm, dismiss or request further validation; every ruling needs a written rationale;
    the agent has no tool that rules on a finding; rulings are append-only."""
    vo = access.get_user("u.vo")
    fid = at(runs[PKG], "ops_cable.txt", 15)["finding"]["finding_id"]
    for decision in ("confirmed", "dismissed", "further_validation"):
        dispose(vo, fid, decision, f"Officer reasoning recorded for {decision} ruling.", [])
    with pytest.raises(ValueError):
        dispose(vo, fid, "confirmed", "", [])
    assert not any("dispos" in t["name"] or "rul" in t["name"] for t in TOOLS)
    with db.app_tx() as c, pytest.raises(sqlite3.DatabaseError):
        c.execute("UPDATE dispositions SET decision='dismissed'")


def test_M9_compartmented_access_and_audit(runs):
    """M9: Users outside a compartment or role are refused and the refusal is logged; every check the agent runs has
    an audit entry; holdings and original documents cannot be modified."""
    with pytest.raises(access.AccessDenied):
        access.require(access.get_user("u.co22"), "view_packet", "A-017")
    with db.app_tx() as c:
        assert c.execute("SELECT COUNT(*) n FROM audit_log WHERE outcome='denied'").fetchone()["n"] >= 1
        checks = c.execute("SELECT COUNT(*) n FROM check_results").fetchone()["n"]
        logged = c.execute("SELECT COUNT(*) n FROM audit_log WHERE action LIKE 'query:%' OR action LIKE 'collection:%'").fetchone()["n"]
        assert checks == logged
        with pytest.raises(sqlite3.DatabaseError):
            c.execute("DELETE FROM documents")
    with pytest.raises(sqlite3.OperationalError):
        with db.holdings_conn_readonly() as h:
            h.execute("UPDATE prior_reporting SET text='x'")


def test_M10_network_pattern_detection(runs):
    """M10: Across all sources a user is cleared for, a story reported by several sources within days in
    near-identical words is surfaced with its indicators; a pair of sources that align on two or more separate
    stories is flagged as repeated alignment; a user cleared for one asset never sees another asset's reporting."""
    r = analyze(access.get_user("u.cos"))
    arch = next(c for c in r["clusters"] if {"A-017", "A-022", "S-HALYARD"} <= set(c["sources"]))
    assert len(arch["indicators"]) >= 2
    assert any(p["sources"] == ["A-017", "A-022"] and p["count"] >= 2 for p in r["pairs"])
    narrow = analyze(access.get_user("u.ci"))          # A-017 only
    assert all("A-022" not in c["sources"] for c in narrow["clusters"])
    with pytest.raises(access.AccessDenied):
        analyze(access.get_user("u.co"))


def test_speed(runs):
    """Speed: a full validation read takes under 10 minutes per package."""
    for rid in runs.values():
        assert load_packet(rid)["run"]["duration_s"] < 600
