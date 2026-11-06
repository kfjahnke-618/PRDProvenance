"""AAVS web interface (Flask).

Identity here is a demo picker; a deployment would bind to Station PKI/SSO.
Every view enforces access through ``aavs.access`` - templates never decide.
"""
import json
import threading
import uuid
from functools import wraps

from flask import Flask, abort, flash, g, jsonify, redirect, render_template, request, session, url_for

from .. import access, audit, config
from ..db import app_tx
from ..ingest import ingest_package, package_documents
from ..packet import load_packet
from ..pipeline import run_validation
from ..review import DECISIONS, RELEASABLE_ROLES, dispose, released_for

app = Flask(__name__)
app.secret_key = config.SECRET_KEY

STATUS_LABEL = {
    "DISCREPANCY": "Discrepancy",
    "SIGNIFICANT_MATCH": "Significant match",
    "CORROBORATED": "Externally corroborated",
    "UNCHECKED": "Unchecked",
    "NEEDS_CLARIFICATION": "Needs clarification",
}


@app.context_processor
def inject():
    return {"me": g.get("user"), "ROLES": access.ROLES, "STATUS_LABEL": STATUS_LABEL, "DECISIONS": DECISIONS,
            "RELEASABLE_ROLES": RELEASABLE_ROLES, "agent_mode": config.resolve_agent_mode(),
            "osint_backend": "Brave web search" if config.BRAVE_API_KEY else "offline synthetic corpus"}


@app.before_request
def load_user():
    uid = session.get("user_id")
    g.user = access.get_user(uid) if uid else None


def login_required(fn):
    @wraps(fn)
    def wrapper(*a, **kw):
        if not g.user:
            return redirect(url_for("login"))
        try:
            return fn(*a, **kw)
        except access.AccessDenied as e:
            return render_template("denied.html", message=str(e)), 403
    return wrapper


@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        u = access.get_user(request.form.get("user_id", ""))
        if u:
            session["user_id"] = u["user_id"]
            audit.log(u["user_id"], "login", {"role": u["role"]})
            return redirect(url_for("index"))
    return render_template("login.html", users=access.all_users())


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


@app.route("/")
@login_required
def index():
    comps = g.user["compartments"] or ["__none__"]
    with app_tx() as c:
        pkgs = c.execute(f"SELECT p.*, a.cryptonym FROM packages p LEFT JOIN assets a ON a.asset_id=p.asset_id "
                         f"WHERE p.asset_id IN ({','.join('?'*len(comps))}) ORDER BY p.uploaded_at DESC", comps).fetchall()
        for p in pkgs:
            p["runs"] = c.execute("SELECT * FROM runs WHERE package_id=? ORDER BY started_at DESC", (p["package_id"],)).fetchall()
    return render_template("index.html", packages=pkgs)


@app.route("/upload", methods=["GET", "POST"])
@login_required
def upload():
    access.require(g.user, "upload")
    if request.method == "POST":
        asset_id = request.form["asset_id"]
        package_id = request.form.get("package_id") or f"PKG-{uuid.uuid4().hex[:6].upper()}"
        docs = []
        ops = request.files.get("ops_file")
        ops_text = (ops.read().decode("utf-8") if ops and ops.filename else request.form.get("ops_text", "")).strip()
        if ops_text:
            docs.append((ops.filename if ops and ops.filename else "ops_cable.txt", "OPS_CABLE", ops_text))
        for i, f in enumerate(request.files.getlist("fir_files")):
            if f and f.filename:
                docs.append((f.filename, "FIR", f.read().decode("utf-8")))
        fir_text = request.form.get("fir_text", "").strip()
        if fir_text:
            docs.append(("fir.txt", "FIR", fir_text))
        try:
            ingest_package(g.user, package_id, asset_id, request.form.get("meeting_date") or None, docs)
        except ValueError as e:
            flash(str(e), "error")
            return redirect(url_for("upload"))
        flash(f"Package {package_id} ingested. Original records are now read-only.", "ok")
        return redirect(url_for("package", package_id=package_id))
    return render_template("upload.html")


@app.route("/package/<package_id>")
@login_required
def package(package_id):
    with app_tx() as c:
        p = c.execute("SELECT * FROM packages WHERE package_id=?", (package_id,)).fetchone()
        if not p:
            abort(404)
        access.require(g.user, "view_released", p["asset_id"])
        runs = c.execute("SELECT * FROM runs WHERE package_id=? ORDER BY started_at DESC", (package_id,)).fetchall()
    docs = package_documents(package_id)
    audit.log(g.user["user_id"], "view_package", {"package_id": package_id}, asset_id=p["asset_id"], target=package_id)
    running = any(r["status"] == "running" for r in runs)
    return render_template("package.html", pkg=p, docs=docs, runs=runs, running=running,
                           can_run="run_validation" in _perms(), can_view_packet="view_packet" in _perms())


def _perms():
    return {k for k, roles in access.PERMISSIONS.items() if g.user["role"] in roles}


@app.route("/package/<package_id>/run", methods=["POST"])
@login_required
def start_run(package_id):
    with app_tx() as c:
        p = c.execute("SELECT * FROM packages WHERE package_id=?", (package_id,)).fetchone()
    if not p:
        abort(404)
    access.require(g.user, "run_validation", p["asset_id"])
    user = dict(g.user)
    mode = request.form.get("mode") or None
    threading.Thread(target=run_validation, args=(user, package_id, mode), daemon=True).start()
    flash("Validation read started. This page refreshes until it finishes.", "ok")
    return redirect(url_for("package", package_id=package_id))


@app.route("/run/<run_id>")
@login_required
def run_view(run_id):
    p = load_packet(run_id)
    if not p["run"]:
        abort(404)
    with app_tx() as c:
        pkg = c.execute("SELECT * FROM packages WHERE package_id=?", (p["run"]["package_id"],)).fetchone()
    access.require(g.user, "view_packet", pkg["asset_id"])
    audit.log(g.user["user_id"], "view_packet", {"run_id": run_id}, asset_id=pkg["asset_id"], target=run_id)
    return render_template("packet.html", p=p, pkg=pkg)


@app.route("/run/<run_id>.json")
@login_required
def run_json(run_id):
    p = load_packet(run_id)
    if not p["run"]:
        abort(404)
    with app_tx() as c:
        pkg = c.execute("SELECT * FROM packages WHERE package_id=?", (p["run"]["package_id"],)).fetchone()
    access.require(g.user, "view_packet", pkg["asset_id"])
    audit.log(g.user["user_id"], "export_packet", {"run_id": run_id}, asset_id=pkg["asset_id"], target=run_id)
    return jsonify(p)


@app.route("/finding/<finding_id>/dispose", methods=["POST"])
@login_required
def dispose_view(finding_id):
    try:
        dispose(g.user, finding_id, request.form.get("decision", ""), request.form.get("rationale", ""),
                request.form.getlist("release_to"))
        flash("Ruling recorded.", "ok")
    except ValueError as e:
        flash(str(e), "error")
    return redirect(request.referrer or url_for("index"))


@app.route("/document/<doc_id>")
@login_required
def document(doc_id):
    with app_tx() as c:
        d = c.execute("SELECT * FROM documents WHERE doc_id=?", (doc_id,)).fetchone()
        if not d:
            abort(404)
        access.require(g.user, "view_released", d["asset_id"])
        d["lines"] = c.execute("SELECT * FROM document_lines WHERE doc_id=? ORDER BY line_no", (doc_id,)).fetchall()
    audit.log(g.user["user_id"], "view_document", {"doc_id": doc_id}, asset_id=d["asset_id"], target=doc_id)
    return render_template("document.html", d=d, hl=request.args.get("line", type=int))


@app.route("/released")
@login_required
def released():
    return render_template("released.html", rows=released_for(g.user))


@app.route("/network")
@login_required
def network_view():
    from ..network import analyze
    return render_template("network.html", r=analyze(g.user))


@app.route("/audit")
@login_required
def audit_view():
    access.require(g.user, "view_audit")
    rows = [r for r in audit.entries(1000) if r["asset_id"] is None or r["asset_id"] in g.user["compartments"]]
    for r in rows:
        try:
            r["detail_obj"] = json.loads(r["detail"])
        except ValueError:
            r["detail_obj"] = r["detail"]
    return render_template("audit.html", rows=rows)


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=5050)
    ap.add_argument("--host", default="127.0.0.1")
    a = ap.parse_args()
    app.run(host=a.host, port=a.port, debug=False, threaded=True)


if __name__ == "__main__":
    main()
