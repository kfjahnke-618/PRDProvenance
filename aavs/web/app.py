"""AAVS web interface: one workspace page plus a JSON API.

The page (templates/workspace.html + static/app.js) is a single pane of glass:
packages on the left, the claim queue in the middle, evidence and ruling on the
right. Every API call enforces access through ``aavs.access``; the front end
never decides what a role may see. Identity is a demo picker; a deployment
would bind to Station PKI / SSO.
"""
import json
import threading
import uuid
from functools import wraps

from flask import Flask, jsonify, render_template, request, session

from .. import access, audit, config
from ..db import app_tx
from ..ingest import ingest_package, package_documents
from ..packet import load_packet
from ..pipeline import new_run_id, run_validation
from ..review import DECISIONS, RELEASABLE_ROLES, dispose, release, released_for

app = Flask(__name__)
app.secret_key = config.SECRET_KEY
app.config["JSON_SORT_KEYS"] = False

STATUS_LABEL = {
    "DISCREPANCY": "Discrepancy", "SIGNIFICANT_MATCH": "Significant match", "CORROBORATED": "Corroborated",
    "UNCHECKED": "Unchecked", "NEEDS_CLARIFICATION": "Needs clarification",
}
MODE_LABEL = {"claude": "Claude · API key", "claude_code": "Claude · your login", "offline": "Offline rules"}


def _user():
    uid = session.get("user_id")
    return access.get_user(uid) if uid else None


def api(fn):
    """JSON endpoint: requires a session, maps access/validation errors to HTTP codes."""
    @wraps(fn)
    def wrapper(*a, **kw):
        user = _user()
        if not user:
            return jsonify(error="Choose an identity first."), 401
        try:
            return fn(user, *a, **kw)
        except access.AccessDenied as e:
            return jsonify(error=str(e), denied=True), 403
        except (ValueError, KeyError) as e:
            return jsonify(error=str(e)), 400
    return wrapper


def _perms(user):
    return sorted(k for k, roles in access.PERMISSIONS.items() if user["role"] in roles)


def _package(package_id):
    with app_tx() as c:
        p = c.execute("SELECT * FROM packages WHERE package_id=?", (package_id,)).fetchone()
    if not p:
        raise KeyError(f"No package {package_id}")
    return p


# ------------------------------------------------------------------ page
@app.route("/")
@app.route("/login")
def workspace():
    return render_template("workspace.html")


# ------------------------------------------------------------------ session
@app.get("/api/users")
def api_users():
    return jsonify([{k: u[k] for k in ("user_id", "name", "role", "compartments")} for u in access.all_users()])


@app.get("/api/session")
def api_session_get():
    user = _user()
    if not user:
        return jsonify(user=None), 200
    return jsonify(user=user, permissions=_perms(user), roles=access.ROLES,
                   agent_mode=config.resolve_agent_mode(), mode_labels=MODE_LABEL,
                   osint_backend=config.osint_backend(), status_labels=STATUS_LABEL, decisions=DECISIONS,
                   releasable_roles=list(RELEASABLE_ROLES))


@app.post("/api/session")
def api_session_set():
    u = access.get_user((request.get_json(silent=True) or {}).get("user_id", ""))
    if not u:
        return jsonify(error="Unknown user"), 400
    session["user_id"] = u["user_id"]
    audit.log(u["user_id"], "login", {"role": u["role"]})
    return api_session_get()


@app.delete("/api/session")
def api_session_end():
    session.clear()
    return jsonify(ok=True)


# ------------------------------------------------------------------ packages & runs
def _run_summary(c, run):
    if not run:
        return None
    rows = c.execute("SELECT f.finding_id, f.status, f.is_flag, (SELECT decision FROM dispositions d WHERE "
                     "d.finding_id=f.finding_id ORDER BY disposition_id DESC LIMIT 1) AS decision, "
                     "(SELECT release_to FROM dispositions d WHERE d.finding_id=f.finding_id "
                     "ORDER BY disposition_id DESC LIMIT 1) AS release_to "
                     "FROM findings f WHERE f.run_id=?", (run["run_id"],)).fetchall()
    counts = {}
    for r in rows:
        counts[r["status"]] = counts.get(r["status"], 0) + 1
    return {**run, "counts": counts, "findings": len(rows),
            "ruled": sum(1 for r in rows if r["decision"]),
            "flags": sum(1 for r in rows if r["is_flag"]),
            "released": sum(1 for r in rows if r["release_to"] and r["release_to"] != "[]"),
            "open_flags": sum(1 for r in rows if r["is_flag"] and not r["decision"])}


@app.get("/api/packages")
@api
def api_packages(user):
    access.require(user, "view_released")
    comps = user["compartments"] or ["__none__"]
    can_packet = user["role"] in access.PERMISSIONS["view_packet"]
    with app_tx() as c:
        pkgs = c.execute(f"SELECT p.*, a.cryptonym, a.cover_position FROM packages p LEFT JOIN assets a ON a.asset_id=p.asset_id "
                         f"WHERE p.asset_id IN ({','.join('?'*len(comps))}) ORDER BY p.meeting_date DESC, p.uploaded_at DESC",
                         comps).fetchall()
        for p in pkgs:
            runs = c.execute("SELECT * FROM runs WHERE package_id=? ORDER BY started_at DESC, rowid DESC", (p["package_id"],)).fetchall()
            p["runs"] = runs
            done = next((r for r in runs if r["status"] == "complete"), None)
            # Guardrail 5: only roles that may see packets learn anything about unreleased findings
            # (not even how many flags are open).
            p["latest"] = _run_summary(c, done) if can_packet else None
            if not can_packet:
                p["runs"] = []
            p["running"] = next((r for r in runs if r["status"] == "running"), None)
            p["documents"] = c.execute("SELECT doc_id, doc_type, filename, doc_ref FROM documents WHERE package_id=? "
                                       "ORDER BY doc_type DESC, filename", (p["package_id"],)).fetchall()
    return jsonify(pkgs)


@app.post("/api/packages")
@api
def api_upload(user):
    access.require(user, "upload")
    f = request.form
    asset_id = f["asset_id"]
    package_id = (f.get("package_id") or "").strip() or f"PKG-{uuid.uuid4().hex[:6].upper()}"
    docs = []
    ops = request.files.get("ops_file")
    ops_text = (ops.read().decode("utf-8") if ops and ops.filename else f.get("ops_text", "")).strip()
    if ops_text:
        docs.append((ops.filename if ops and ops.filename else "ops_cable.txt", "OPS_CABLE", ops_text))
    for fir in request.files.getlist("fir_files"):
        if fir and fir.filename:
            docs.append((fir.filename, "FIR", fir.read().decode("utf-8")))
    if f.get("fir_text", "").strip():
        docs.append(("fir.txt", "FIR", f["fir_text"].strip()))
    ingest_package(user, package_id, asset_id, f.get("meeting_date") or None, docs)
    return jsonify(package_id=package_id), 201


@app.post("/api/packages/<package_id>/runs")
@api
def api_start_run(user, package_id):
    p = _package(package_id)
    access.require(user, "run_validation", p["asset_id"])
    mode = (request.get_json(silent=True) or {}).get("mode") or None
    run_id = new_run_id()
    threading.Thread(target=run_validation, args=(dict(user), package_id, mode, run_id), daemon=True).start()
    return jsonify(run_id=run_id), 202


@app.get("/api/runs/<run_id>/status")
@api
def api_run_status(user, run_id):
    with app_tx() as c:
        run = c.execute("SELECT r.*, p.asset_id, CAST((julianday('now') - julianday(r.started_at)) * 86400 AS INTEGER) AS elapsed_s "
                        "FROM runs r JOIN packages p ON p.package_id=r.package_id WHERE r.run_id=?", (run_id,)).fetchone()
        if not run:
            return jsonify(status="starting", stage="Starting the validation read", elapsed_s=0)
        access.require(user, "view_released", run["asset_id"])
        claims = c.execute("SELECT COUNT(*) n FROM claims WHERE run_id=?", (run_id,)).fetchone()["n"]
        checks = c.execute("SELECT COUNT(*) n FROM check_results WHERE run_id=?", (run_id,)).fetchone()["n"]
        findings = c.execute("SELECT COUNT(*) n FROM findings WHERE run_id=?", (run_id,)).fetchone()["n"]
    if run["status"] != "running":
        stage = "Complete" if run["status"] == "complete" else f"Failed: {run['error']}"
    elif not claims:
        stage = "Reading the cables and extracting claims"
    elif not findings:
        stage = f"Agent is checking {claims} claims · {checks} checks run"
    else:
        stage = "Assembling the evidence packet"
    return jsonify(status=run["status"], stage=stage, claims=claims, checks=checks, findings=findings,
                   elapsed_s=run["elapsed_s"] if run["status"] == "running" else run["duration_s"], error=run["error"])


@app.get("/api/runs/<run_id>")
@api
def api_run(user, run_id):
    p = load_packet(run_id)
    if not p["run"]:
        raise KeyError(f"No run {run_id}")
    pkg = _package(p["run"]["package_id"])
    access.require(user, "view_packet", pkg["asset_id"])
    docs = {d["doc_id"]: {k: d[k] for k in ("doc_id", "doc_type", "filename", "doc_ref", "lines")}
            for d in package_documents(pkg["package_id"])}
    from ..tools import places
    audit.log(user["user_id"], "view_packet", {"run_id": run_id}, asset_id=pkg["asset_id"], target=run_id)
    return app.response_class(json.dumps({**p, "package": pkg, "documents": docs,
                                          "places": [{k: pl[k] for k in ("place_id", "name", "lat", "lon")} for pl in places()]},
                                         default=str, ensure_ascii=False), mimetype="application/json")


@app.post("/api/findings/<finding_id>/disposition")
@api
def api_dispose(user, finding_id):
    b = request.get_json(silent=True) or {}
    dispose(user, finding_id, b.get("decision", ""), b.get("rationale", ""), b.get("release_to") or [])
    with app_tx() as c:
        rows = c.execute("SELECT * FROM dispositions WHERE finding_id=? ORDER BY disposition_id", (finding_id,)).fetchall()
    for r in rows:
        r["release_to"] = json.loads(r["release_to"])
    return jsonify(dispositions=rows)


@app.post("/api/findings/<finding_id>/release")
@api
def api_release(user, finding_id):
    release(user, finding_id, (request.get_json(silent=True) or {}).get("release_to") or [])
    with app_tx() as c:
        rows = c.execute("SELECT * FROM dispositions WHERE finding_id=? ORDER BY disposition_id", (finding_id,)).fetchall()
    for r in rows:
        r["release_to"] = json.loads(r["release_to"])
    return jsonify(dispositions=rows)


@app.get("/api/packages/<package_id>/documents")
@api
def api_documents(user, package_id):
    p = _package(package_id)
    access.require(user, "view_released", p["asset_id"])
    audit.log(user["user_id"], "view_package", {"package_id": package_id}, asset_id=p["asset_id"], target=package_id)
    return jsonify([{k: d[k] for k in ("doc_id", "doc_type", "filename", "doc_ref", "lines")}
                    for d in package_documents(package_id)])


# ------------------------------------------------------------------ role views
@app.get("/api/released")
@api
def api_released(user):
    return jsonify(released_for(user))


@app.get("/api/network")
@api
def api_network(user):
    from ..network import analyze
    return app.response_class(json.dumps(analyze(user), default=str, ensure_ascii=False), mimetype="application/json")


@app.get("/api/audit")
@api
def api_audit(user):
    access.require(user, "view_audit")
    rows = [r for r in audit.entries(1500) if r["asset_id"] is None or r["asset_id"] in user["compartments"]]
    return jsonify(rows)


@app.get("/run/<run_id>.json")
@api
def run_export(user, run_id):
    return api_run.__wrapped__(user, run_id)


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=5050)
    ap.add_argument("--host", default="127.0.0.1")
    a = ap.parse_args()
    app.run(host=a.host, port=a.port, debug=False, threaded=True)


if __name__ == "__main__":
    main()
