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

from .. import access, audit, command, config
from ..db import app_tx
from ..ingest import ingest_package, package_documents
from ..packet import load_packet
from ..pipeline import new_run_id, run_validation
from ..review import DECISIONS, RELEASABLE_ROLES, dispose, release, released_for

app = Flask(__name__)
app.secret_key = config.SECRET_KEY
try:   # PROTOTYPE: add new append-only tables (follow-ups, countersigns) to an existing database
    from ..db import init_app_db
    init_app_db()
except Exception:
    pass
app.config["SESSION_COOKIE_NAME"] = "aavs_proto_session"  # PROTOTYPE: keep sign-in separate from the main app on another port
# PROTOTYPE (red team RT-12, RT-13): the session cookie is never sent with requests started by another website,
# state-changing requests from another origin are refused, and uploads are capped.
app.config["SESSION_COOKIE_SAMESITE"] = "Strict"
app.config["MAX_CONTENT_LENGTH"] = 2 * 1024 * 1024          # 2 MB per request; a real package is a few KB


@app.before_request
def _refuse_cross_site_writes():
    from urllib.parse import urlparse
    if request.method in ("POST", "PUT", "PATCH", "DELETE"):
        src = request.headers.get("Origin") or request.headers.get("Referer")
        if src and urlparse(src).netloc != request.host:
            audit.log(session.get("user_id") or "anonymous", "denied:cross_site", {"origin": src, "path": request.path}, outcome="denied")
            return jsonify(error="Request refused: it came from another website."), 403


@app.errorhandler(413)
def _too_big(_e):
    return jsonify(error="Upload too large. Meeting packages are plain text; the limit is 2 MB."), 413
app.config["JSON_SORT_KEYS"] = False

STATUS_LABEL = {
    "DISCREPANCY": "Discrepancy", "SIGNIFICANT_MATCH": "Significant match", "CORROBORATED": "Corroborated",
    "UNCHECKED": "Unchecked", "NEEDS_CLARIFICATION": "Needs clarification",
}
MODE_LABEL = {"claude": "Claude · API key", "claude_code": "Claude · your login", "offline": "Offline rules"}


# PROTOTYPE: sign-ins last only as long as this server run, so every demo starts on the welcome screen.
BOOT_ID = uuid.uuid4().hex


def _user():
    uid = session.get("user_id") if session.get("boot") == BOOT_ID else None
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
    # Each page load names the current version of the CSS/JS, so a plain reload always picks up changes (no hard refresh).
    import os
    def asset_v(name):
        try:
            return int(os.path.getmtime(os.path.join(app.static_folder, name)))
        except OSError:
            return 0
    resp = app.make_response(render_template("workspace.html", asset_v=asset_v))
    resp.headers["Cache-Control"] = "no-store"
    return resp


# ------------------------------------------------------------------ session
@app.get("/api/users")
def api_users():
    return jsonify([{k: u[k] for k in ("user_id", "name", "role", "compartments")} for u in access.all_users()])


def _demo_state():
    """PROTOTYPE: when a saved backup state is loaded (reset_demo.sh --with-sample), say so on every screen."""
    try:
        ds = json.loads((config.INSTANCE_DIR / "demo_state.json").read_text())
    except (OSError, ValueError):
        return None
    # If a live read of the sample has been run since, say that instead: the banner must never call a live read "recorded".
    pkg = ds.get("package_id") or "PKG-2026-1118"
    with app_tx() as c:
        runs = c.execute("SELECT run_id, status, started_at FROM runs WHERE package_id=? AND mode IN ('claude', 'claude_code') "
                         "ORDER BY started_at", (pkg,)).fetchall()
    if len(runs) > 1:
        last = runs[-1]
        from datetime import datetime, timezone
        from zoneinfo import ZoneInfo
        try:
            t = datetime.fromisoformat(last["started_at"][:19]).replace(tzinfo=timezone.utc).astimezone(ZoneInfo("America/New_York"))
            when = t.strftime("%-I:%M %p ET").replace("AM", "am").replace("PM", "pm")
        except ValueError:
            when = "just now"
        ds = dict(ds, live=True, short=f"17 Nov read {'running live' if last['status'] == 'running' else 'run live'} with Claude at {when} · other reads saved earlier")
    return ds


@app.get("/api/session")
def api_session_get():
    user = _user()
    if not user:
        return jsonify(user=None), 200
    return jsonify(user=user, permissions=_perms(user), roles=access.ROLES,
                   agent_mode=config.resolve_agent_mode(), mode_labels=MODE_LABEL, ai_reads=config.ALLOW_AI_READS,
                   demo_state=_demo_state(),
                   osint_backend=config.osint_backend(), status_labels=STATUS_LABEL, decisions=DECISIONS,
                   releasable_roles=list(RELEASABLE_ROLES))


FAILED_SIGNINS = {}   # PROTOTYPE (red team): user_id -> failed attempts since this server started


@app.post("/api/session")
def api_session_set():
    import hmac
    b = request.get_json(silent=True) or {}
    u = access.get_user(b.get("user_id", ""))
    if not u:
        return jsonify(error="Unknown user"), 400
    if FAILED_SIGNINS.get(u["user_id"], 0) >= config.MAX_FAILED_SIGNINS:
        audit.log(u["user_id"], "denied:login", {"reason": "locked after repeated failures"}, outcome="denied")
        return jsonify(error="Too many failed attempts. Sign-in for this identity is locked until the server restarts."), 429
    if config.DEMO_PASSPHRASE and not hmac.compare_digest(str(b.get("passphrase", "")).encode(), config.DEMO_PASSPHRASE.encode()):
        FAILED_SIGNINS[u["user_id"]] = FAILED_SIGNINS.get(u["user_id"], 0) + 1
        audit.log(u["user_id"], "denied:login", {"reason": "wrong passphrase", "attempt": FAILED_SIGNINS[u["user_id"]]}, outcome="denied")
        return jsonify(error="Passphrase not recognized."), 401
    FAILED_SIGNINS.pop(u["user_id"], None)
    session["user_id"] = u["user_id"]
    session["boot"] = BOOT_ID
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
            syn = c.execute("SELECT dl.text, d.doc_type FROM document_lines dl JOIN documents d ON d.doc_id=dl.doc_id "
                            "WHERE d.package_id=? AND dl.text LIKE '%SUMMARY:%' ORDER BY d.doc_type='FIR' DESC, dl.line_no LIMIT 1",
                            (p["package_id"],)).fetchone()
            p["synopsis"] = syn["text"].split("SUMMARY:", 1)[1].strip() if syn else None   # PROTOTYPE
            p["documents"] = c.execute("SELECT doc_id, doc_type, filename, doc_ref FROM documents WHERE package_id=? "
                                       "ORDER BY doc_type DESC, filename", (p["package_id"],)).fetchall()
            # PROTOTYPE (v2): where the report is on its route, for the process tracker (Chief and CMO decisions).
            p["route"] = {k: (lambda r: r and {"decision": r["decision"], "label": r["label"], "at": r["decided_at"]})(command.latest(c, k, p["package_id"]))
                          for k in ("meeting", "report")}
            # Every role learns only whether AAVS has read it and whether validation is finished (as the
            # station-flow view already shows), never how many flags there are.
            summ = _run_summary(c, done) if done else None
            p["route"]["read"] = bool(done)
            p["route"]["validated"] = bool(summ and not summ["open_flags"] and (summ["released"] or not summ["flags"]))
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
    def _text(fobj):
        try:
            return fobj.read().decode("utf-8")
        except UnicodeDecodeError:
            raise ValueError(f"{fobj.filename}: files must be plain text (UTF-8). Binary files are refused.")
    ops_text = (_text(ops) if ops and ops.filename else f.get("ops_text", "")).strip()
    if ops_text:
        docs.append((ops.filename if ops and ops.filename else "ops_cable.txt", "OPS_CABLE", ops_text))
    for fir in request.files.getlist("fir_files"):
        if fir and fir.filename:
            docs.append((fir.filename, "FIR", _text(fir)))
    if f.get("fir_text", "").strip():
        docs.append(("fir.txt", "FIR", f["fir_text"].strip()))
    ingest_package(user, package_id, asset_id, f.get("meeting_date") or None, docs)
    return jsonify(package_id=package_id), 201


@app.post("/api/demo/restart")
def api_demo_restart():
    """PROTOTYPE (class demo): restart the demo from a saved state, from the sign-in screen.
    Only on the machine running the app (localhost), and only when the saved demo states exist. Mirrors
    scripts/reset_demo.sh: "fresh" = the 7 saved packages, the 17 Nov meeting not yet filed;
    "sample" = BACKUP state with the 17 Nov packet already filed and read (marked as recorded on every screen)."""
    import sqlite3
    if request.remote_addr not in ("127.0.0.1", "::1"):
        return jsonify({"error": "Restarting the demo is only allowed on the machine running AAVS."}), 403
    mode = (request.get_json(silent=True) or {}).get("mode", "fresh")
    demo = config.ROOT / "data" / "demo"
    src = demo / ("demo_snapshot_with_sample.db" if mode == "sample" else "demo_snapshot.db")
    if not src.exists():
        return jsonify({"error": "No saved demo state on this copy. Use scripts/reset_demo.sh."}), 409
    a, b = sqlite3.connect(f"file:{src}?mode=ro", uri=True), sqlite3.connect(config.INSTANCE_DIR / "aavs.db")
    try:
        a.backup(b)
    finally:
        a.close(); b.close()
    st = config.INSTANCE_DIR / "demo_state.json"
    if mode == "sample":
        st.write_text((demo / "demo_snapshot_with_sample.json").read_text())
    elif st.exists():
        st.unlink()
    session.clear()
    audit.log("system", "demo_restarted", {"mode": mode})
    return jsonify(ok=True, mode=mode)


@app.post("/api/packages/<package_id>/recorded-read")
@api
def api_recorded_read(user, package_id):
    """PROTOTYPE (class demo): attach the recorded read of the identical 17 Nov sample packet instead of a live read."""
    from ..recorded import NotEligible, attach
    p = _package(package_id)
    access.require(user, "run_validation", p["asset_id"])
    try:
        return jsonify(attach(user, package_id))
    except NotEligible as e:
        return jsonify({"error": str(e)}), 409


@app.post("/api/packages/<package_id>/runs")
@api
def api_start_run(user, package_id):
    p = _package(package_id)
    access.require(user, "run_validation", p["asset_id"])
    mode = (request.get_json(silent=True) or {}).get("mode") or None
    if not config.ALLOW_AI_READS and (mode or config.resolve_agent_mode()) in ("claude", "claude_code"):
        raise access.AccessDenied("New AI reads are switched off on this shared review copy. Every finished AI read, its work log and "
                                  "'What AAVS decided' are still here to explore.")
    run_id = new_run_id()
    from ..injection import scan_package, agent_identity
    sus = scan_package(package_id)
    audit.log(user["user_id"], "read_started", {"run_id": run_id, "ai": agent_identity(mode or config.resolve_agent_mode()),
              "suspicious_lines": len(sus)}, asset_id=p["asset_id"], target=run_id)
    if sus:
        audit.log(user["user_id"], "injection_suspected", {"package_id": package_id, "lines": sus}, outcome="warning",
                  asset_id=p["asset_id"], target=package_id)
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
        stage = (f"{config.READ_MODE == 'parallel' and run['mode'] != 'offline' and '7 specialist agents are' or 'AAVS is'} "
                 f"checking {claims} claims · {checks} checks run")
    else:
        stage = "Assembling the evidence packet"
    return jsonify(status=run["status"], stage=stage, claims=claims, checks=checks, findings=findings,
                   elapsed_s=run["elapsed_s"] if run["status"] == "running" else run["duration_s"], error=run["error"])


@app.get("/api/runs/<run_id>/asks")
@api
def api_asks(user, run_id):
    from ..ask import history
    return jsonify(history(user, run_id, request.args.get("claim_id")))


@app.post("/api/runs/<run_id>/ask")
@api
def api_ask(user, run_id):
    """PROTOTYPE - a validation officer's follow-up question about one claim (Claude + read-only checks)."""
    from ..ask import ask
    b = request.get_json(silent=True) or {}
    try:
        return jsonify(ask(user, run_id, b.get("claim_id", ""), b.get("question", "")))
    except llm_errors() as e:
        return jsonify(error=f"AAVS could not answer: {e}"), 502


def llm_errors():
    from ..llm import LLMError
    return LLMError


@app.get("/api/assets/<asset_id>/observations")
@api
def api_observations(user, asset_id):
    from ..flow import observations
    return jsonify(observations(user, asset_id))


@app.get("/api/station-flow")
@api
def api_station_flow(user):
    """PROTOTYPE - how the roles hand work to each other and what it produced, filtered to what this role may see."""
    from ..flow import station_flow
    return jsonify(station_flow(user))


@app.get("/api/runs/<run_id>/decisions")
@api
def api_run_decisions(user, run_id):
    """PROTOTYPE - what the agent decided on its own, where code overruled it, and AI vs rules-only. Packet roles only."""
    from ..decisions import decisions
    d = decisions(run_id)
    access.require(user, "view_packet", d["asset_id"])
    return jsonify(d)


@app.get("/api/runs/<run_id>/picture")
@api
def api_run_picture(user, run_id):
    """PROTOTYPE (v2) - the big picture across claims. Packet roles only."""
    from ..synthesis import latest
    with app_tx() as c:
        r = c.execute("SELECT p.asset_id FROM runs r JOIN packages p ON p.package_id=r.package_id WHERE r.run_id=?", (run_id,)).fetchone()
    if not r:
        return jsonify({"error": "not found"}), 404
    access.require(user, "view_packet", r["asset_id"])
    return jsonify(latest(run_id))


@app.get("/api/runs/<run_id>/since-read")
@api
def api_since_read(user, run_id):
    """PROTOTYPE (v2) - evidence found after the read (Ask AAVS checks), per claim, for the ruling box."""
    from ..ask import since_read
    return jsonify(since_read(user, run_id))


@app.get("/api/runs/<run_id>/trace")
@api
def api_run_trace(user, run_id):
    """PROTOTYPE - AAVS's work log for a read (live while running, replayable after). Packet roles only."""
    from ..trace import run_trace
    t = run_trace(run_id)
    access.require(user, "view_packet", t["asset_id"])
    return jsonify(t)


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
    from ..review import countersign_notes, second_review_state
    from ..injection import scan_package
    with app_tx() as c:
        for it in p["items"]:
            if it.get("finding"):
                it["finding"]["second_review"] = second_review_state(c, it["finding"]["finding_id"])
                it["finding"]["second_review_note"] = countersign_notes(c, it["finding"]["finding_id"])
    p["suspicious"] = scan_package(pkg["package_id"])
    return app.response_class(json.dumps({**p, "package": pkg, "documents": docs,
                                          "places": [{k: pl[k] for k in ("place_id", "name", "lat", "lon")} for pl in places()]},
                                         default=str, ensure_ascii=False), mimetype="application/json")


@app.post("/api/findings/<finding_id>/disposition")
@api
def api_dispose(user, finding_id):
    b = request.get_json(silent=True) or {}
    dispose(user, finding_id, b.get("decision", ""), b.get("rationale", ""), b.get("release_to") or [], batch=bool(b.get("batch")))
    with app_tx() as c:
        rows = c.execute("SELECT * FROM dispositions WHERE finding_id=? ORDER BY disposition_id", (finding_id,)).fetchall()
    for r in rows:
        r["release_to"] = json.loads(r["release_to"])
    return jsonify(dispositions=rows)


# PROTOTYPE (red team, rubber stamp): the Chief of Station reviews every dismissed flag before the next meeting.
@app.get("/api/countersign-queue")
@api
def api_countersign_queue(user):
    from ..review import countersign_queue
    return jsonify(countersign_queue(user))


@app.post("/api/findings/<finding_id>/countersign")
@api
def api_countersign(user, finding_id):
    from ..review import countersign, countersign_queue
    b = request.get_json(silent=True) or {}
    countersign(user, finding_id, b.get("verdict", ""), b.get("note", ""))
    return jsonify(countersign_queue(user))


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


# ------------------------------------------------------------------ PROTOTYPE: follow-ups + standards
@app.get("/api/followups")
@api
def api_followups(user):
    from ..followups import threads_for
    return jsonify(threads_for(user))


@app.post("/api/followups")
@api
def api_followup_post(user):
    from ..followups import post, threads_for
    b = request.get_json(silent=True) or {}
    post(user, b.get("subject_type", ""), b.get("subject_id", ""), b.get("body", ""))
    return jsonify(threads_for(user))


@app.post("/api/followups/status")
@api
def api_followup_status(user):
    from ..followups import set_status, threads_for
    b = request.get_json(silent=True) or {}
    set_status(user, b.get("subject_type", ""), b.get("subject_id", ""), bool(b.get("resolved")), b.get("note", ""))
    return jsonify(threads_for(user))


@app.get("/api/my-assets")
@api
def api_my_assets(user):
    """Roster details for the assets in this user's compartments. Bio only: never location or CI records (Guardrail 5)."""
    access.require(user, "view_released")
    from ..db import holdings_conn_readonly
    comps = user["compartments"] or ["__none__"]
    with holdings_conn_readonly() as h:
        rows = h.execute(f"SELECT asset_id, cryptonym, cover_position, station, recruited FROM assets "
                         f"WHERE asset_id IN ({','.join('?' * len(comps))}) ORDER BY asset_id", comps).fetchall()
    # v2: the case officer handles the asset, so they hold its file (background, family, routine). Still no records.
    if user["role"] in ("case_officer", "validation_officer", "chief_of_station"):
        from ..asset_files import asset_file
        for r in rows:
            f = asset_file(r["asset_id"])
            if f and user["role"] == "case_officer":      # the Station's own CI watch points stay with validation
                f.pop("watch_points", None)
                f.pop("testing", None)
            r["file"] = f
    return jsonify(rows)


@app.get("/api/assets/<asset_id>/last-seen")
@api
def api_last_seen(user, asset_id):
    """PROTOTYPE: the last place the Station's records put the asset's own phone, for the profile view.
    Validation officer and Chief of Station only, inside their compartments; never the case officer (Guardrail 5).
    Every view is logged as a collection act, like any location pull."""
    import math
    if user["role"] not in ("validation_officer", "chief_of_station"):
        raise access.AccessDenied("Location records are not shown to this role.")
    access.require(user, "view_released", asset_id)
    from ..db import holdings_conn_readonly
    with holdings_conn_readonly() as h:
        r = h.execute("SELECT p.ping_id, p.device_id, p.ts, p.lat, p.lon, d.description FROM location_pings p JOIN devices d ON d.device_id=p.device_id "
                      "WHERE d.asset_id=? AND d.owner_type='asset' ORDER BY p.ts DESC LIMIT 1", (asset_id,)).fetchone()
        places = h.execute("SELECT name, lat, lon FROM places").fetchall()
    if not r:
        return jsonify(None)
    near = min(places, key=lambda q: math.hypot(q["lat"] - r["lat"], (q["lon"] - r["lon"]) * 0.64), default=None)
    dist = near and math.hypot(near["lat"] - r["lat"], (near["lon"] - r["lon"]) * 0.64) * 111000
    audit.log(user["user_id"], "collection:last_seen_view", {"asset_id": asset_id, "record": r["ping_id"]}, asset_id=asset_id, target=r["ping_id"])
    return jsonify({**r, "near": near["name"] if near and dist < 500 else None})


@app.get("/api/assets/<asset_id>/movements")
@api
def api_movements(user, asset_id):
    """PROTOTYPE (class demo): the Live watch page. Every Station record that places the asset, by evening:
    the asset's own phones, transit card taps and countersurveillance sightings. Synthetic records only.
    Validation officer and Chief of Station only, inside their compartments; never the case officer (Guardrail 5).
    Read-only, and logged as one collection act per view. The page's "live" ticks after the last record are
    simulated in the browser and never stored."""
    import math
    if user["role"] not in ("validation_officer", "chief_of_station"):
        raise access.AccessDenied("Location records are not shown to this role.")
    access.require(user, "view_released", asset_id)
    from ..db import holdings_conn_readonly
    with holdings_conn_readonly() as h:
        places = h.execute("SELECT name, aliases, lat, lon FROM places").fetchall()
        pings = h.execute("SELECT p.ping_id AS ref, p.ts, p.lat, p.lon, d.device_id, d.description FROM location_pings p "
                          "JOIN devices d ON d.device_id=p.device_id WHERE d.asset_id=? AND d.owner_type='asset'", (asset_id,)).fetchall()
        taps = h.execute("SELECT record_id AS ref, ts, stop, line, lat, lon FROM transit_taps WHERE asset_id=?", (asset_id,)).fetchall()
        cis = h.execute("SELECT record_id AS ref, start AS ts, end, location, observation FROM ci_surveillance WHERE asset_id=?", (asset_id,)).fetchall()

    def near(lat, lon):
        q = min(places, key=lambda q: math.hypot(q["lat"] - lat, (q["lon"] - lon) * 0.64), default=None)
        return q["name"] if q and math.hypot(q["lat"] - lat, (q["lon"] - lon) * 0.64) * 111000 < 500 else None

    def place_for(text):
        t = (text or "").lower()
        for q in places:
            names = [q["name"].lower()] + [a.lower() for a in json.loads(q["aliases"] or "[]")]
            if any(n and n in t for n in names):
                return q
        return None

    ev = []
    for r in pings:
        work = r["device_id"].endswith("-W1")
        ev.append({"ts": r["ts"], "kind": "work" if work else "phone", "ref": r["ref"], "lat": r["lat"], "lon": r["lon"],
                   "near": near(r["lat"], r["lon"]), "detail": r["description"]})
    for r in taps:
        ev.append({"ts": r["ts"], "kind": "transit", "ref": r["ref"], "lat": r["lat"], "lon": r["lon"],
                   "near": r["stop"], "detail": f"Transit card tap · {r['line']}"})
    for r in cis:
        q = place_for(r["location"])
        ev.append({"ts": r["ts"], "kind": "ci", "ref": r["ref"], "lat": q and q["lat"], "lon": q and q["lon"],
                   "near": r["location"], "detail": r["observation"], "end": r["end"]})
    ev.sort(key=lambda e: e["ts"])
    # Opening Live watch is a collection act, logged every time. The home page's "Latest" banner shows the newest
    # location records too; it is logged under its own name, once per officer, asset and day, so it never inflates
    # the count of deliberate location pulls.
    if request.args.get("purpose") == "banner":
        with app_tx() as c:
            seen = c.execute("SELECT 1 FROM audit_log WHERE actor=? AND action='location_banner_view' AND asset_id=? AND date(ts)=date('now')",
                             (user["user_id"], asset_id)).fetchone()
        if not seen:
            audit.log(user["user_id"], "location_banner_view", {"asset_id": asset_id, "records": len(ev)}, asset_id=asset_id, target=asset_id)
    else:
        audit.log(user["user_id"], "collection:live_watch_view", {"asset_id": asset_id, "records": len(ev)}, asset_id=asset_id, target=asset_id)
    return jsonify({"asset_id": asset_id, "events": ev, "days": sorted({e["ts"][:10] for e in ev})})


@app.get("/api/packages/<package_id>/report")
@api
def api_report_text(user, package_id):
    """PROTOTYPE (class demo): the FIR as one page, for the CMO (who disseminates it) and the Chief of Station.
    The report itself only: never a Station record. Logged."""
    if user["role"] not in ("cmo", "chief_of_station", "validation_officer"):
        raise access.AccessDenied("Only the CMO and the Station's senior officers read reports before dissemination.")
    pkg = _package(package_id)
    access.require(user, "view_released", pkg["asset_id"])
    with app_tx() as c:
        docs = c.execute("SELECT doc_id, doc_ref, filename, doc_date FROM documents WHERE package_id=? AND doc_type='FIR' ORDER BY filename", (package_id,)).fetchall()
        for d in docs:
            d["lines"] = c.execute("SELECT line_no, text FROM document_lines WHERE doc_id=? ORDER BY line_no", (d["doc_id"],)).fetchall()
    audit.log(user["user_id"], "view_report", {"package_id": package_id, "reports": [d["doc_ref"] for d in docs]}, asset_id=pkg["asset_id"], target=package_id)
    return jsonify(docs)


@app.get("/api/sources-catalog")
@api
def api_sources_catalog(user):
    """What each validation source holds (counts only), for the Validation sources page."""
    if not ({"view_packet", "view_network"} & set(_perms(user))):
        raise access.AccessDenied(f"{user['name']} is not authorized to view the source catalog (role).")
    from ..db import holdings_conn_readonly
    with holdings_conn_readonly() as h:
        n = lambda t: h.execute(f"SELECT COUNT(*) AS n FROM {t}").fetchone()["n"]
        span = lambda t, col: h.execute(f"SELECT MIN({col}) AS a, MAX({col}) AS b FROM {t}").fetchone()
        out = {
            "location_records": {"records": n("location_pings"), "span": span("location_pings", "ts"), "devices": n("devices")},
            "open_source": {"records": n("press_corpus"), "span": span("press_corpus", "published"), "backend": config.osint_backend()},
            "prior_reporting": {"records": n("prior_reporting"), "span": span("prior_reporting", "date")},
            "cross_source": {"records": n("cross_source_reporting"), "span": span("cross_source_reporting", "date")},
            "ci_surveillance": {"records": n("ci_surveillance"), "span": span("ci_surveillance", "date")},
            "transit_records": {"records": n("transit_taps"), "span": span("transit_taps", "ts")},
            "imagery": {"records": n("imagery"), "span": span("imagery", "date")},
        }
    with app_tx() as c:
        for k in out:
            out[k]["checks_run"] = c.execute("SELECT COUNT(*) AS n FROM check_results WHERE check_type=?", (k,)).fetchone()["n"]
    return jsonify(out)


@app.get("/api/metrics")
@api
def api_metrics(user):
    from ..oversight import metrics
    return jsonify(metrics(user))


@app.get("/api/next-meetings")
@api
def api_next_meetings(user):
    from ..oversight import next_meetings
    return jsonify(next_meetings(user))


@app.post("/api/packages/<package_id>/command")
@api
def api_command_decision(user, package_id):
    """PROTOTYPE (v2) - Chief of Station meeting decision / CMO dissemination decision."""
    from ..command import Refused, decide
    b = request.get_json(force=True, silent=True) or {}
    try:
        return jsonify(decide(user, b.get("kind"), package_id, b.get("decision"), b.get("note")))
    except Refused as e:
        return jsonify({"error": str(e)}), 409


@app.get("/api/my-reporting")
@api
def api_my_reporting(user):
    from ..oversight import my_reporting
    return jsonify(my_reporting(user))


@app.get("/api/dissemination")
@api
def api_dissemination(user):
    from ..oversight import dissemination
    return jsonify(dissemination(user))


@app.get("/api/agent-controls")
@api
def api_agent_controls(user):
    """PROTOTYPE - what the agent decides, what catches it, whose access it runs under. Counts only for audit-log roles."""
    from ..agent_card import agent_card
    return jsonify(agent_card(user))


@app.get("/api/standards")
@api
def api_standards(user):
    with app_tx() as c:
        users = c.execute("SELECT user_id, name, role, compartments FROM users ORDER BY role, user_id").fetchall()
    for u in users:
        u["compartments"] = json.loads(u["compartments"])
    return jsonify(permissions={k: sorted(v) for k, v in access.PERMISSIONS.items()},
                   role_descriptions=access.ROLES,
                   users=users)


# ------------------------------------------------------------------ role views
@app.get("/api/released")
@api
def api_released(user):
    return jsonify(released_for(user))


@app.get("/api/network/indicators")
@api
def api_ci_indicators(user):
    """PROTOTYPE (v2) - counterintelligence indicators across the two sources. Network roles only."""
    from ..ci_indicators import indicators
    return app.response_class(json.dumps(indicators(user), default=str, ensure_ascii=False), mimetype="application/json")


@app.get("/api/network")
@api
def api_network(user):
    from ..network import analyze
    return app.response_class(json.dumps(analyze(user), default=str, ensure_ascii=False), mimetype="application/json")


@app.get("/api/sources/<source_id>")
@api
def api_source(user, source_id):
    from ..profiles import as_json, profile
    return app.response_class(as_json(profile(user, source_id)), mimetype="application/json")


@app.get("/api/audit")
@api
def api_audit(user):
    access.require(user, "view_audit")
    # The whole log, not the newest 1,500 rows: page views alone pushed the reads' location pulls out of the window,
    # and the oversight counts (location pulls, refusals) then dropped to zero.
    rows = [r for r in audit.entries(100000) if r["asset_id"] is None or r["asset_id"] in user["compartments"]]
    # PROTOTYPE: add readable names and package links so the log can be shown in plain language.
    with app_tx() as c:
        users = {u["user_id"]: u for u in c.execute("SELECT user_id, name, role FROM users").fetchall()}
        assets = {a["asset_id"]: a["cryptonym"] for a in c.execute("SELECT asset_id, cryptonym FROM assets").fetchall()}
        run_pkg = {r["run_id"]: r["package_id"] for r in c.execute("SELECT run_id, package_id FROM runs").fetchall()}
        find_run = {f["finding_id"]: (f["run_id"], f["claim_id"]) for f in c.execute("SELECT finding_id, run_id, claim_id FROM findings").fetchall()}
    for r in rows:
        u = users.get(r["actor"], {})
        r["actor_name"], r["actor_role"] = u.get("name", r["actor"]), u.get("role")
        r["asset_name"] = assets.get(r["asset_id"])
        t, pkg, claim = r.get("target") or "", None, None
        if t.startswith("PKG-"):
            pkg = t
        elif t.startswith("RUN-"):
            run = "-".join(t.split("-")[:2])
            pkg, claim = run_pkg.get(run), (t if t.count("-") >= 2 else None)
        elif t.startswith("F-") and t in find_run:
            run, claim = find_run[t]
            pkg = run_pkg.get(run)
        r["package_id"], r["claim_id"] = pkg, claim
        r["is_agent"] = r["action"].startswith(("query:", "collection:", "reuse:")) or r["action"] in (
            "planner_start", "claims_extracted", "run_end", "extraction_note", "specialist_start", "specialist_done",
            "specialists_merged")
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
