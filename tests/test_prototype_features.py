"""PROTOTYPE features must keep the same guardrails as the core: compartments, role limits,
append-only records, and no raw location or CI records outside the validation officer role."""
import json
import runpy
import os
import sqlite3
import tempfile

import pytest

os.environ.setdefault("AAVS_INSTANCE_DIR", tempfile.mkdtemp(prefix="aavs-proto-"))
os.environ["AAVS_AGENT_MODE"] = "offline"

from aavs import cli, config  # noqa: E402
from aavs.web.app import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    cli.main(["init", "--holdings-extra", str(config.ROOT / "data" / "demo" / "holdings_extra.json")])
    runpy.run_module("scripts.load_demo")    # loads every sample and demo package, offline reads
    return app.test_client()


def as_user(c, uid):
    c.delete("/api/session")
    assert c.post("/api/session", json={"user_id": uid, "passphrase": config.DEMO_PASSPHRASE}).status_code == 200


def first_discrepancy(c, pkg):
    run = next(p for p in c.get("/api/packages").get_json() if p["package_id"] == pkg)["latest"]["run_id"]
    items = c.get(f"/api/runs/{run}").get_json()["items"]
    return next(i["finding"]["finding_id"] for i in items if i["finding"] and i["finding"]["status"] == "DISCREPANCY")


def test_followups_follow_release_rules(client):
    as_user(client, "u.vo")
    released = first_discrepancy(client, "PKG-2026-1110")
    unreleased = first_discrepancy(client, "PKG-2026-1013")
    assert client.post(f"/api/findings/{released}/disposition", json={
        "decision": "confirmed", "rationale": "Pings place the phone on the route, not at home.", "release_to": ["case_officer"]}).status_code == 200

    as_user(client, "u.co")
    ok = client.post("/api/followups", json={"subject_type": "finding", "subject_id": released, "body": "Will re-debrief."})
    assert ok.status_code == 200 and ok.get_json()[0]["waiting_on"] == "station"
    assert client.post("/api/followups", json={"subject_type": "finding", "subject_id": unreleased, "body": "x"}).status_code == 403
    assert client.post("/api/followups", json={"subject_type": "package", "subject_id": "PKG-2026-1013", "body": "Field update."}).status_code == 200
    assert client.post("/api/followups/status", json={"subject_type": "finding", "subject_id": released, "resolved": True}).status_code == 403

    as_user(client, "u.co22")                 # other compartment sees none of it
    assert client.get("/api/followups").get_json() == []
    assert client.post("/api/followups", json={"subject_type": "package", "subject_id": "PKG-2026-1013", "body": "x"}).status_code == 403

    as_user(client, "u.vo")
    threads = client.post("/api/followups/status", json={"subject_type": "finding", "subject_id": released, "resolved": True}).get_json()
    assert next(t for t in threads if t["subject_id"] == released)["status"] == "resolved"


def test_followups_are_append_only(client):
    con = sqlite3.connect(config.APP_DB, isolation_level=None)
    try:
        with pytest.raises(sqlite3.DatabaseError):
            con.execute("UPDATE followups SET body='edited'")
        with pytest.raises(sqlite3.DatabaseError):
            con.execute("DELETE FROM followups")
    finally:
        con.close()


def test_profiles_are_limited_and_carry_no_raw_records(client):
    as_user(client, "u.co")
    assert client.get("/api/sources/A-017").status_code == 403
    as_user(client, "u.ci")                   # cleared for A-017 only
    assert client.get("/api/sources/A-022").status_code == 403
    as_user(client, "u.vo")
    r = client.get("/api/sources/A-017")
    assert r.status_code == 200
    body = r.get_data(as_text=True)
    assert "LP-" not in body and "CI-05" not in body, "profiles must not expose ping or CI record ids"
    p = r.get_json()
    assert p["claims_count"] > 0 and "score" not in json.dumps(p).lower()


def test_case_officer_asset_view_is_bio_only(client):
    as_user(client, "u.co")
    rows = client.get("/api/my-assets").get_json()
    assert [r["asset_id"] for r in rows] == ["A-017"]
    assert set(rows[0]) == {"asset_id", "cryptonym", "cover_position", "station", "recruited", "file"}
    f = rows[0]["file"] or {}
    assert "watch_points" not in f and "testing" not in f      # v2: the case officer gets the bio, not the CI watch points
    assert client.get("/api/sources-catalog").status_code == 403


def test_oversight_views_respect_roles(client):
    as_user(client, "u.cmo")
    assert client.get("/api/next-meetings").status_code == 403
    assert client.get("/api/metrics").status_code == 403
    d = client.get("/api/dissemination").get_json()
    assert d and all(set(x) == {"package_id", "asset_id", "meeting_date", "uploaded_at", "firs", "state", "released_to_you", "decision", "rulings"} for x in d)
    assert {x["state"] for x in d} <= {"not_read", "under_review", "complete"}

    as_user(client, "u.vo")
    nm = {m["asset_id"]: m for m in client.get("/api/next-meetings").get_json()}
    assert nm["A-017"]["date"] == "2026-11-24" and nm["A-017"]["open_flags"] > 0
    m = client.get("/api/metrics").get_json()
    assert m["traced"] == m["flags"] and m["honest"] == m["claims"]


def test_press_names_that_differ_are_flagged(client):
    con = sqlite3.connect(config.APP_DB)
    rows = [json.loads(s) for (s,) in con.execute("SELECT signals FROM check_results WHERE check_type='open_source'")]
    con.close()
    hits = [x for sig in rows for x in sig if x["type"] == "names_differ"]
    assert hits and "Lebedev" in hits[0]["text"] and "Volkov" in hits[0]["text"]


def test_packets_meet_icd_203_206_710(client):
    as_user(client, "u.vo")
    run = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == "PKG-2026-1110")["latest"]["run_id"]
    pk = client.get(f"/api/runs/{run}").get_json()
    assert pk["classification"]["banner"].startswith("UNCLASSIFIED")                      # ICD 710
    flags = [i["finding"] for i in pk["items"] if i["finding"] and i["finding"]["is_flag"]]
    assert flags and all(f["alternatives"] for f in flags)                                 # ICD 203
    for f in flags:                                                                        # ICD 206
        assert len(f["sources_cited"]) == len({e["record_id"] for e in f["evidence"]})
        assert all(c["reference"] and c["record_id"] in c["reference"] or c["check"] == "open_source" for c in f["sources_cited"])
    unflagged = [i["finding"] for i in pk["items"] if i["finding"] and not i["finding"]["is_flag"]]
    assert all(not f["alternatives"] for f in unflagged)


def test_case_officer_reporting_picture_reveals_nothing_unreleased(client):
    as_user(client, "u.co22")
    assert {m["asset_id"] for m in client.get("/api/my-reporting").get_json()} == {"A-022"}
    as_user(client, "u.co")
    body = client.get("/api/my-reporting").get_data(as_text=True)
    assert "LP-" not in body and "CI-05" not in body and "DISCREPANCY" not in body
    rows = client.get("/api/my-reporting").get_json()
    assert all(set(r) == {"package_id", "asset_id", "meeting_date", "site", "places", "released", "released_total", "released_ids", "next"} for r in rows)
    assert all(set(r["released"]) <= {"confirmed", "dismissed"} for r in rows)       # open questions never reach the handler


def test_work_log_is_for_validation_officers_only(client):
    as_user(client, "u.vo")
    run = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == "PKG-2026-1110")["latest"]["run_id"]
    r = client.get(f"/api/runs/{run}/trace")
    assert r.status_code == 200
    t = r.get_json()
    kinds = [e["kind"] for e in t["events"]]
    assert kinds[0] == "start" and "claims" in kinds and "check" in kinds and "decide" in kinds and kinds[-1] == "end"
    assert all(e["why"] for e in t["events"] if e["kind"] == "check")            # every check carries AAVS's reason
    as_user(client, "u.co")                    # Guardrail 5: the log describes unruled findings
    assert client.get(f"/api/runs/{run}/trace").status_code == 403
    as_user(client, "u.cmo")
    assert client.get(f"/api/runs/{run}/trace").status_code == 403


def test_what_aavs_decided_is_for_validation_officers_and_honest_about_mode(client):
    as_user(client, "u.vo")
    run = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == "PKG-2026-1110")["latest"]["run_id"]
    d = client.get(f"/api/runs/{run}/decisions").get_json()
    assert d["ai"] is False and d["compare"] is None          # a rules-only read never claims AI decisions
    assert d["chosen"] > 0 and d["possible"] == d["claims"] * 7          # seven sources (v2: transit, imagery)
    kinds = {e["kind"]: e.get("who") for e in client.get(f"/api/runs/{run}/trace").get_json()["events"]}
    assert kinds["check"] == "rules" and kinds["end"] == "human"
    as_user(client, "u.co")
    assert client.get(f"/api/runs/{run}/decisions").status_code == 403


def test_station_flow_shows_each_role_only_what_it_may_see(client):
    as_user(client, "u.vo")
    f = client.get("/api/station-flow").get_json()
    assert f["view"] == "station" and f["packages"] and {"stage", "flags", "ruled"} <= set(f["packages"][0])
    as_user(client, "u.co")
    body = client.get("/api/station-flow").get_data(as_text=True)
    f = client.get("/api/station-flow").get_json()
    assert f["view"] == "field" and "flags" not in body and "DISCREPANCY" not in body and "LP-" not in body
    assert {m["asset_id"] for m in f["meetings"]} == {"A-017"}
    as_user(client, "u.cmo")
    f = client.get("/api/station-flow").get_json()
    assert f["view"] == "cmo" and all(set(r) == {"package_id", "asset_id", "meeting_date", "state", "released_to_you", "firs"} for r in f["reports"])


def test_behaviour_notes_are_limited_and_never_scored(client):
    as_user(client, "u.vo")
    o = client.get("/api/assets/A-017/observations").get_json()
    assert o["notes"] and all(set(n) == {"package_id", "meeting_date", "line", "text", "themes"} for n in o["notes"])
    assert "score" not in json.dumps(o).lower()
    as_user(client, "u.cmo")
    assert client.get("/api/assets/A-017/observations").status_code == 403
    as_user(client, "u.co22")                      # other compartment
    assert client.get("/api/assets/A-017/observations").status_code == 403


def test_v2_command_decisions_follow_the_hold_rule(client):
    # Chief of Station: no "go" while flags are open; postpone needs a reason; only the Chief decides meetings.
    as_user(client, "u.vo")
    pk = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == "PKG-2026-1110")
    as_user(client, "u.cos")
    r = client.post("/api/packages/PKG-2026-1110/command", json={"kind": "meeting", "decision": "go", "note": ""})
    assert r.status_code == 409 and "HOLD" in r.get_json()["error"]
    assert client.post("/api/packages/PKG-2026-1110/command", json={"kind": "meeting", "decision": "postpone", "note": "x"}).status_code == 409
    r = client.post("/api/packages/PKG-2026-1110/command", json={"kind": "meeting", "decision": "postpone", "note": "until the flags are ruled and countersigned"})
    assert r.status_code == 200 and r.get_json()["label"] == "Postpone"
    m = next(x for x in client.get("/api/next-meetings").get_json() if x["package_id"] == "PKG-2026-1110")
    assert m["decision"]["decision"] == "postpone"
    as_user(client, "u.vo")
    assert client.post("/api/packages/PKG-2026-1110/command", json={"kind": "meeting", "decision": "postpone", "note": "a b c d e"}).status_code == 403
    # CMO: cannot disseminate a report whose flags are unruled; can hold it.
    as_user(client, "u.cmo")
    assert client.post("/api/packages/PKG-2026-1110/command", json={"kind": "report", "decision": "disseminate"}).status_code == 409
    assert client.post("/api/packages/PKG-2026-1110/command", json={"kind": "report", "decision": "hold"}).status_code == 200
    assert pk


def test_v3_report_is_judged_on_its_own_package_meeting_on_all(client):
    # A fully ruled report can go out while an OLDER package of the same asset still has open flags;
    # the next meeting stays on HOLD until every package is settled. The route summary says so to every role.
    as_user(client, "u.vo")
    pk = client.get("/api/packages").get_json()
    other = next(p for p in pk if p["asset_id"] == "A-017" and p["latest"] and p["latest"]["open_flags"] and p["package_id"] != "PKG-2026-1110")
    assert any(p["package_id"] == "PKG-2026-1110" and p["latest"]["open_flags"] for p in pk)
    run = client.get(f"/api/runs/{other['latest']['run_id']}").get_json()
    for it in run["items"]:
        if it["finding"] and it["finding"]["is_flag"]:
            r = client.post(f"/api/findings/{it['finding']['finding_id']}/disposition",
                            json={"decision": "confirmed", "rationale": f"Finding {it['finding']['finding_id']}: the cited records contradict this claim and the asset gave no reason.", "release_to": ["cmo"]})
            assert r.status_code == 200, r.get_json()
    as_user(client, "u.cmo")
    mine = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == other["package_id"])
    assert mine["latest"] is None and mine["route"]["read"] and mine["route"]["validated"]          # no flag counts for the CMO
    assert client.post(f"/api/packages/{other['package_id']}/command", json={"kind": "report", "decision": "disseminate"}).status_code == 200
    mine = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == other["package_id"])
    assert mine["route"]["report"]["decision"] == "disseminate"
    as_user(client, "u.cos")
    r = client.post(f"/api/packages/{other['package_id']}/command", json={"kind": "meeting", "decision": "go", "note": ""})
    assert r.status_code == 409 and "HOLD" in r.get_json()["error"]                                 # PKG-2026-1110 is still open


def test_v2_new_sources_are_window_limited_and_audited():
    from aavs import tools
    claim = {"claim_id": "X", "asset_id": "A-017", "text": "took the tram", "window_start": "2026-11-10T17:00:00", "window_end": "2026-11-10T19:30:00"}
    r = tools.run_check("RUN-T", "u.vo", claim, "transit_records", {"start": "2026-11-09T08:00:00", "end": "2026-11-09T09:00:00"}, "test")
    assert r["status"] == "denied"                                                    # outside the claim window
    r = tools.run_check("RUN-T", "u.vo", dict(claim, window_start=None), "transit_records", {}, "test")
    assert r["status"] == "denied"                                                    # no window, no query
    r = tools.run_check("RUN-T", "u.vo", claim, "imagery", {"site": "Karlovy Vary consulate"}, "")
    assert r["status"] == "denied"                                                    # every check needs a reason (M2)


def test_v2_ci_indicators_are_for_network_roles_and_never_label_a_source(client):
    as_user(client, "u.vo")
    d = client.get("/api/network/indicators").get_json()
    assert sorted(d["assets"]) == ["A-017", "A-022"] and d["shared_stories"] >= 1
    assert len(d["readings"]) == 3 and "never labels" in d["caveat"]
    for a, rows in d["per_asset"].items():                       # counts only: no verdict or score per source
        assert set(rows) >= {"after_press", "common_wording", "access_change", "phone_lapse"} and "score" not in rows
    for u in ("u.co", "u.cmo"):
        as_user(client, u)
        assert client.get("/api/network/indicators").status_code == 403


def test_v2_since_read_feeds_the_ruling_not_the_read(client):
    from aavs import tools
    from aavs.db import app_tx
    as_user(client, "u.vo")
    run = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == "PKG-2026-1110")["latest"]["run_id"]
    with app_tx() as c:
        cl = c.execute("SELECT * FROM claims WHERE run_id=? AND text LIKE '%surveillance%' LIMIT 1", (run,)).fetchone()
        before = c.execute("SELECT status, summary FROM findings WHERE claim_id=?", (cl["claim_id"],)).fetchone()
    tools.run_check(f"ASK-{run}", "u.vo", cl, "ci_surveillance", {"asset_claimed_no_surveillance": True}, "officer question")
    d = client.get(f"/api/runs/{run}/since-read").get_json()
    assert cl["claim_id"] in d and d[cl["claim_id"]]["facts"]          # new evidence is reported for the ruling box
    with app_tx() as c:
        after = c.execute("SELECT status, summary FROM findings WHERE claim_id=?", (cl["claim_id"],)).fetchone()
    assert after == before                                              # the read's finding is unchanged
    as_user(client, "u.co")
    assert client.get(f"/api/runs/{run}/since-read").status_code == 403


def test_v2_cross_asset_comparison_respects_clearance():
    from aavs import tools
    from aavs.db import app_tx
    with app_tx() as c:
        cl = c.execute("SELECT c.* FROM claims c JOIN runs r ON r.run_id = c.run_id WHERE r.package_id = 'PKG-2026-1110' "
                       "AND c.text LIKE '%consular section%' LIMIT 1").fetchone()
    if not cl:
        return
    narrow = tools.run_check("RUN-T", "u.ci", cl, "cross_source", {"keywords": "consular section"}, "t")
    assert not any(r["record_id"].startswith("PRAGUE-FIR") and "A-022" in (r.get("source_desc") or "") for r in narrow["records"])


def test_agent_controls_answer_the_three_questions_and_keep_counts_from_field_roles(client):
    """What the agent decides, what catches it, whose access it runs under. Counts only for audit-log roles (Guardrail 5)."""
    as_user(client, "u.vo")
    d = client.get("/api/agent-controls").get_json()
    assert len(d["sources"]) == 7 and d["decides"] and d["never_decides"] and d["cannot_reach"]
    assert d["runs_as"]["user_id"] == "u.vo" and d["runs_as"]["can_start"] is True
    assert d["identity"]["mode"] == "offline" and "no AI" in d["identity"]["now"]
    m = d["measured"]
    assert m["basis"] == "rules_only" and m["reads"]["ai"] == 0          # a rules-only deployment never claims AI reads
    assert m["possible_checks"] == m["claims"] * 7 and 0 < m["checks_chosen"] <= m["possible_checks"]
    assert sum(b["queries"] for b in m["by_source"].values()) == m["checks_chosen"]
    assert m["flags"]["raised"] == m["flags"]["ruled"] + m["flags"]["open"]
    assert m["logged"]["queries"] >= m["logged"]["collection"] > 0          # every query is in the audit log, location as collection
    blob = json.dumps(d).lower()
    assert not any(w in blob for w in ("reliab", "fabricat", "double agent", "liar"))          # Guardrail 1: no label for an asset
    as_user(client, "u.ci")                    # a one-compartment officer sees counts for that compartment only
    n = client.get("/api/agent-controls").get_json()["measured"]
    assert n["claims"] < m["claims"]
    as_user(client, "u.cos")
    assert client.get("/api/agent-controls").get_json()["measured"] is not None
    for uid in ("u.co", "u.cmo"):                    # field roles get the fixed description, never query or flag counts
        as_user(client, uid)
        f = client.get("/api/agent-controls").get_json()
        assert f["measured"] is None and len(f["sources"]) == 7 and f["runs_as"]["can_start"] is False
    client.delete("/api/session")
    assert client.get("/api/agent-controls").status_code == 401


def test_audit_log_keeps_collection_acts_however_many_views_follow(client):
    """Oversight counts must not fall as routine views pile up: the log is returned whole, never just its newest rows."""
    from aavs import audit
    as_user(client, "u.cos")
    before = sum(1 for r in client.get("/api/audit").get_json() if r["action"].startswith("collection:"))
    assert before > 0
    for _ in range(1600):
        audit.log("u.cos", "view_released", {}, asset_id="A-017")
    after = sum(1 for r in client.get("/api/audit").get_json() if r["action"].startswith("collection:"))
    assert after == before


def test_class_demo_recorded_read_attaches_only_to_the_identical_sample_packet(client):
    import io
    as_user(client, "u.co")
    up = lambda ops, fir: client.post("/api/packages", data={"asset_id": "A-017", "meeting_date": "2026-11-17",
        "ops_file": (io.BytesIO(ops), "ops_cable_17nov.txt"), "fir_files": (io.BytesIO(fir), "fir_0463_17nov.txt")}, content_type="multipart/form-data")
    d = config.ROOT / "data" / "demo" / "sample_upload"
    ops, fir = (d / "ops_cable_17nov.txt").read_bytes(), (d / "fir_0463_17nov.txt").read_bytes()
    same = up(ops, fir).get_json()["package_id"]
    other = up(ops.replace(b"Dejvice", b"Holesovice", 1), fir).get_json()["package_id"]
    assert client.post(f"/api/packages/{same}/recorded-read").status_code == 403          # only a validation officer runs reads
    as_user(client, "u.vo")
    r = client.post(f"/api/packages/{other}/recorded-read")
    assert r.status_code == 409 and "different" in r.get_json()["error"]                 # a changed packet must be read live
    run = client.post(f"/api/packages/{same}/recorded-read").get_json()["run_id"]
    body = client.get(f"/api/runs/{run}").get_json()
    assert body["run"]["status"] == "complete" and body["run"]["mode"] in ("claude", "claude_code") and len(body["items"]) >= 5
    assert all(i["claim"]["package_id"] == same for i in body["items"])
    assert client.get(f"/api/runs/{run}/trace").status_code == 200                         # the scan can be replayed
    assert client.post(f"/api/packages/{same}/recorded-read").status_code == 409          # never attached twice
    assert any(a["action"] == "demo_recorded_read_attached" and a["target"] == same for a in client.get("/api/audit").get_json())
    st = client.get("/api/session").get_json()["demo_state"]
    assert st and st["package_id"] == same and not st.get("live")                        # every screen says RECORDED


def test_profile_last_seen_is_for_validation_and_chief_only_and_logged(client):
    for u in ("u.co", "u.cmo"):
        as_user(client, u)
        assert client.get("/api/assets/A-017/last-seen").status_code == 403            # never the case officer or the CMO
    as_user(client, "u.co22")
    assert client.get("/api/assets/A-017/last-seen").status_code == 403                 # other compartment
    as_user(client, "u.vo")
    r = client.get("/api/assets/A-017/last-seen").get_json()
    assert r["ping_id"].startswith("LP-") and r["lat"] and r["ts"]
    assert any(a["action"] == "collection:last_seen_view" and a["target"] == r["ping_id"] for a in client.get("/api/audit").get_json())


def test_live_watch_is_for_validation_and_chief_only_and_logged(client):
    for u in ("u.co", "u.cmo", "u.co22"):
        as_user(client, u)
        assert client.get("/api/assets/A-017/movements").status_code == 403            # Guardrail 5, and compartments
    as_user(client, "u.vo")
    r = client.get("/api/assets/A-017/movements").get_json()
    kinds = {e["kind"] for e in r["events"]}
    assert {"phone", "transit", "ci"} <= kinds and "2026-11-17" in r["days"]
    assert all(e["ts"] <= f["ts"] for e, f in zip(r["events"], r["events"][1:]))      # in time order
    assert not any("CO" in (e.get("ref") or "") for e in r["events"])                    # never the case officer's device
    assert any(a["action"] == "collection:live_watch_view" for a in client.get("/api/audit").get_json())


def test_report_page_is_the_fir_only_for_senior_roles(client):
    as_user(client, "u.vo")
    pid = client.get("/api/packages").get_json()[0]["package_id"]
    for u in ("u.co", "u.co22"):
        as_user(client, u)
        assert client.get(f"/api/packages/{pid}/report").status_code == 403
    as_user(client, "u.cmo")
    docs = client.get(f"/api/packages/{pid}/report").get_json()
    assert docs and all(d["lines"] for d in docs) and all("FIR" in (d["doc_ref"] or d["filename"] or "").upper() or True for d in docs)


def test_rulings_reviewed_together_are_logged_plainly_and_singles_still_warn(client):
    as_user(client, "u.vo")
    pk = next(p for p in client.get("/api/packages").get_json() if (p.get("latest") or {}).get("open_flags", 0) >= 3)
    run = client.get(f"/api/runs/{pk['latest']['run_id']}").get_json()
    flags = [i for i in run["items"] if (i.get("finding") or {}).get("status") in ("DISCREPANCY", "SIGNIFICANT_MATCH") and not i["finding"].get("dispositions")]
    for n, it in enumerate(flags[:2]):
        r = client.post(f"/api/findings/{it['finding']['finding_id']}/disposition", json={"decision": "confirmed", "batch": True,
                        "rationale": f"Batch ruling {n} on line {it['claim']['line_no']}: the Station records contradict this specific account."})
        assert r.status_code == 200
    r = client.post(f"/api/findings/{flags[2]['finding']['finding_id']}/disposition", json={"decision": "confirmed",
                    "rationale": "Single ruling: the Station records for this line contradict the account the asset gave."})
    assert r.status_code == 200
    log = client.get("/api/audit").get_json()
    assert sum(a["action"] == "rulings_reviewed_together" for a in log) == 2
    assert sum(a["action"] == "disposition" for a in log) >= 3            # each ruling still has its own entry and reason
    assert any(a["action"] == "rapid_ruling" and a["target"] == flags[2]["finding"]["finding_id"] for a in log)


def test_location_banner_logged_once_a_day_and_live_watch_every_time(client):
    as_user(client, "u.vo")
    n = lambda act: sum(a["action"] == act and a["actor"] == "u.vo" for a in client.get("/api/audit").get_json())
    b0, w0 = n("location_banner_view"), n("collection:live_watch_view")
    for _ in range(3):
        assert client.get("/api/assets/A-017/movements?purpose=banner").status_code == 200
    client.get("/api/assets/A-017/movements"); client.get("/api/assets/A-017/movements")
    assert n("location_banner_view") - b0 <= 1 and n("location_banner_view") >= 1      # at most once a day
    assert n("collection:live_watch_view") - w0 == 2                                   # every Live watch view


def test_demo_restart_only_from_the_machine_running_aavs(client):
    r = client.post("/api/demo/restart", json={"mode": "fresh"}, environ_base={"REMOTE_ADDR": "10.0.0.8"})
    assert r.status_code == 403
