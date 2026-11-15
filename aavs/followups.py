"""PROTOTYPE - Two-way follow-ups between the station and the field.

A thread hangs off either a released ruling (subject_type 'finding') or a meeting
package (subject_type 'package'). Visibility follows the existing rules:

  * Validation officers see every thread for assets in their compartments.
  * Other roles see a finding thread only if that ruling has been released to
    their role (Guardrail 5), and package threads for assets in their compartments.
  * Open questions ("further validation") are never released to Case Officers, so
    the station asks the field about them through a package thread, in its own words.

Only validation officers mark a thread resolved or reopen it. Every message and
status change is append-only and audit-logged (Guardrail 4).
"""
import json

from . import access, audit
from .db import app_tx

MAX_BODY = 2000


def _subject(subject_type, subject_id):
    with app_tx() as c:
        if subject_type == "finding":
            f = c.execute("SELECT f.finding_id, cl.asset_id, cl.package_id, cl.text AS claim_text, f.status FROM findings f "
                          "JOIN claims cl ON cl.claim_id=f.claim_id WHERE f.finding_id=?", (subject_id,)).fetchone()
            if not f:
                raise KeyError(f"No finding {subject_id}")
            last = c.execute("SELECT decision, rationale, release_to FROM dispositions WHERE finding_id=? "
                             "ORDER BY disposition_id DESC LIMIT 1", (subject_id,)).fetchone()
            f["release_to"] = json.loads(last["release_to"]) if last else []
            f["decision"] = last["decision"] if last else None
            return f
        if subject_type == "package":
            p = c.execute("SELECT package_id, asset_id, meeting_date FROM packages WHERE package_id=?", (subject_id,)).fetchone()
            if not p:
                raise KeyError(f"No package {subject_id}")
            return p
    raise ValueError("subject_type must be finding or package")


def _visible(user, subject_type, subj):
    if subj["asset_id"] not in user["compartments"]:
        return False
    if user["role"] == "validation_officer":
        return True
    if subject_type == "finding":
        return user["role"] in subj["release_to"]
    return user["role"] in access.PERMISSIONS["view_released"]


def _require_visible(user, subject_type, subject_id):
    subj = _subject(subject_type, subject_id)
    if not _visible(user, subject_type, subj):
        audit.log(user["user_id"], "denied:followup", {"subject": f"{subject_type}:{subject_id}"}, outcome="denied",
                  asset_id=subj["asset_id"])
        raise access.AccessDenied(f"{user['name']} cannot see that thread.")
    return subj


def post(user, subject_type, subject_id, body):
    subj = _require_visible(user, subject_type, subject_id)
    body = (body or "").strip()
    if not body:
        raise ValueError("Write a message first.")
    if len(body) > MAX_BODY:
        raise ValueError(f"Keep messages under {MAX_BODY} characters.")
    with app_tx() as c:
        c.execute("INSERT INTO followups (subject_type, subject_id, asset_id, kind, body, author) VALUES (?,?,?,?,?,?)",
                  (subject_type, subject_id, subj["asset_id"], "message", body, user["user_id"]))
    audit.log(user["user_id"], "followup_message", {"subject": f"{subject_type}:{subject_id}", "chars": len(body)},
              asset_id=subj["asset_id"], target=subject_id)


def set_status(user, subject_type, subject_id, resolved: bool, note: str = ""):
    subj = _require_visible(user, subject_type, subject_id)
    access.require(user, "dispose", subj["asset_id"])  # station side closes threads
    kind = "resolved" if resolved else "reopened"
    with app_tx() as c:
        c.execute("INSERT INTO followups (subject_type, subject_id, asset_id, kind, body, author) VALUES (?,?,?,?,?,?)",
                  (subject_type, subject_id, subj["asset_id"], kind, (note or "").strip()[:MAX_BODY], user["user_id"]))
    audit.log(user["user_id"], f"followup_{kind}", {"subject": f"{subject_type}:{subject_id}"},
              asset_id=subj["asset_id"], target=subject_id)


def threads_for(user):
    """Every thread this user may see, newest activity first, with a computed status."""
    comps = user["compartments"] or ["__none__"]
    with app_tx() as c:
        rows = c.execute(f"SELECT * FROM followups WHERE asset_id IN ({','.join('?' * len(comps))}) ORDER BY followup_id",
                         comps).fetchall()
        users = {u["user_id"]: u for u in c.execute("SELECT user_id, name, role FROM users").fetchall()}
    by = {}
    for r in rows:
        by.setdefault((r["subject_type"], r["subject_id"]), []).append(r)
    out = []
    for (stype, sid), msgs in by.items():
        try:
            subj = _subject(stype, sid)
        except KeyError:
            continue
        if not _visible(user, stype, subj):
            continue
        status = "open"
        for m in msgs:
            m["author_name"] = users.get(m["author"], {}).get("name", m["author"])
            m["author_role"] = users.get(m["author"], {}).get("role")
            if m["kind"] in ("resolved", "reopened"):
                status = "resolved" if m["kind"] == "resolved" else "open"
        last_msg = next((m for m in reversed(msgs) if m["kind"] == "message"), None)
        waiting_on = None
        if status == "open" and last_msg:
            waiting_on = "station" if last_msg["author_role"] == "case_officer" else "field"
        out.append({"subject_type": stype, "subject_id": sid, "asset_id": subj["asset_id"],
                    "package_id": subj.get("package_id") or (sid if stype == "package" else None),
                    "claim_text": subj.get("claim_text"), "decision": subj.get("decision"),
                    "status": status, "waiting_on": waiting_on, "messages": msgs,
                    "updated_at": msgs[-1]["created_at"]})
    out.sort(key=lambda t: t["updated_at"], reverse=True)
    return out
