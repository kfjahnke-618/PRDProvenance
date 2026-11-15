"""The workspace API must enforce the same role and compartment rules as the rest of AAVS."""
import os
import tempfile
import time

import pytest

os.environ["AAVS_INSTANCE_DIR"] = tempfile.mkdtemp(prefix="aavs-web-")
os.environ["AAVS_AGENT_MODE"] = "offline"

from aavs import cli, config  # noqa: E402
from aavs.web.app import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    cli.main(["init"])
    cli.main(["load-samples", "--as-user", "u.co"])
    return app.test_client()


def as_user(c, uid):
    c.delete("/api/session")
    assert c.post("/api/session", json={"user_id": uid, "passphrase": config.DEMO_PASSPHRASE}).status_code == 200


def run_offline(c, pkg):
    r = c.post(f"/api/packages/{pkg}/runs", json={"mode": "offline"})
    assert r.status_code == 202
    run_id = r.get_json()["run_id"]
    for _ in range(100):
        st = c.get(f"/api/runs/{run_id}/status").get_json()
        if st["status"] in ("complete", "failed"):
            return run_id, st
        time.sleep(0.05)
    raise AssertionError("run did not finish")


def test_requires_identity(client):
    client.delete("/api/session")
    assert client.get("/api/packages").status_code == 401


def test_validation_officer_flow(client):
    as_user(client, "u.vo")
    pkgs = client.get("/api/packages").get_json()
    assert {p["package_id"] for p in pkgs} == {"PKG-2026-1013", "PKG-2026-1027"}
    run_id, st = run_offline(client, "PKG-2026-1013")
    assert st["status"] == "complete"
    packet = client.get(f"/api/runs/{run_id}").get_json()
    assert packet["items"] and packet["documents"] and packet["places"]
    flag = next(i for i in packet["items"] if i["finding"]["is_flag"])
    bad = client.post(f"/api/findings/{flag['finding']['finding_id']}/disposition", json={"decision": "confirmed", "rationale": "short"})
    assert bad.status_code == 400
    ok = client.post(f"/api/findings/{flag['finding']['finding_id']}/disposition",
                     json={"decision": "confirmed", "rationale": "Pings place the phone on the route and at the site.",
                           "release_to": ["case_officer"]})
    assert ok.status_code == 200 and ok.get_json()["dispositions"][-1]["release_to"] == ["case_officer"]
    latest = next(p for p in client.get("/api/packages").get_json() if p["package_id"] == "PKG-2026-1013")["latest"]
    assert latest["ruled"] == 1 and latest["open_flags"] == latest["counts"].get("DISCREPANCY", 0) + latest["counts"].get("SIGNIFICANT_MATCH", 0) - 1
    client.application.config["RUN_ID"] = run_id


def test_release_is_a_separate_step(client):
    """Release changes who sees a ruling, never the ruling itself, and only after one exists."""
    run_id = client.application.config["RUN_ID"]
    as_user(client, "u.vo")
    items = client.get(f"/api/runs/{run_id}").get_json()["items"]
    ruled = next(i for i in items if i["finding"]["dispositions"])
    unruled = next(i for i in items if not i["finding"]["dispositions"])
    fid = ruled["finding"]["finding_id"]
    before = ruled["finding"]["dispositions"][-1]
    assert client.post(f"/api/findings/{unruled['finding']['finding_id']}/release", json={"release_to": ["cmo"]}).status_code == 400
    r = client.post(f"/api/findings/{fid}/release", json={"release_to": ["case_officer", "chief_of_station", "nobody"]})
    last = r.get_json()["dispositions"][-1]
    assert r.status_code == 200 and last["release_to"] == ["case_officer", "chief_of_station"]
    assert (last["decision"], last["rationale"]) == (before["decision"], before["rationale"])
    docs = client.get("/api/packages/PKG-2026-1013/documents").get_json()
    assert {d["doc_type"] for d in docs} == {"OPS_CABLE", "FIR"} and docs[0]["lines"]
    as_user(client, "u.co")
    assert client.post(f"/api/findings/{fid}/release", json={"release_to": ["cmo"]}).status_code == 403
    as_user(client, "u.co22")
    assert client.get("/api/packages/PKG-2026-1013/documents").status_code == 403
    as_user(client, "u.vo")
    client.post(f"/api/findings/{fid}/release", json={"release_to": ["case_officer"]})


def test_case_officer_restrictions(client):
    run_id = client.application.config["RUN_ID"]
    as_user(client, "u.co")
    assert client.get(f"/api/runs/{run_id}").status_code == 403                 # no raw evidence
    assert client.post("/api/packages/PKG-2026-1013/runs", json={}).status_code == 403
    assert client.get("/api/network").status_code == 403
    assert client.get("/api/audit").status_code == 403
    pkgs = client.get("/api/packages").get_json()
    assert pkgs and all(p["latest"] is None and p["runs"] == [] for p in pkgs)   # no hint of unreleased flags
    rel = client.get("/api/released").get_json()
    assert len(rel) == 1 and "evidence" not in rel[0] and "records" not in rel[0]


def test_other_compartment_sees_nothing(client):
    as_user(client, "u.co22")
    assert client.get("/api/packages").get_json() == []
    assert client.get("/api/released").get_json() == []


def test_chief_of_station_views(client):
    as_user(client, "u.cos")
    assert client.get("/api/network").status_code == 200
    audit = client.get("/api/audit").get_json()
    assert any(r["action"] == "disposition" for r in audit)
    assert client.get(f"/api/runs/{client.application.config['RUN_ID']}").status_code == 403


def test_upload_and_unknown_asset(client):
    as_user(client, "u.vo")
    doc = "CABLE: TEST-1\nASSET: A-017\nMEETING DATE: 2026-11-01\n\n1. ASSET STATED they walked to Letná Park at 1800.\n"
    r = client.post("/api/packages", data={"asset_id": "A-017", "package_id": "PKG-TEST-1", "ops_text": doc})
    assert r.status_code == 201
    r = client.post("/api/packages", data={"asset_id": "A-999", "ops_text": doc})
    assert r.status_code == 403


def test_workspace_page_served(client):
    r = client.get("/")
    assert r.status_code == 200 and b"app.js" in r.data
