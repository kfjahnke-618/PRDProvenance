"""Human review, disposition and controlled dissemination (PRD M8, 5.5; Guardrails 1, 5, 8)."""
import json

from . import access, audit
from .db import app_tx

DECISIONS = {
    "confirmed": "Finding confirmed",
    "dismissed": "Finding dismissed",
    "further_validation": "Further validation required",
}
RELEASABLE_ROLES = ("case_officer", "cmo", "chief_of_station")
MIN_RATIONALE = 20


def _finding_with_asset(finding_id):
    with app_tx() as c:
        return c.execute("SELECT f.*, cl.asset_id, cl.text AS claim_text FROM findings f JOIN claims cl ON cl.claim_id=f.claim_id "
                         "WHERE f.finding_id=?", (finding_id,)).fetchone()


def dispose(user: dict, finding_id: str, decision: str, rationale: str, release_to: list[str]) -> None:
    f = _finding_with_asset(finding_id)
    if not f:
        raise ValueError("Unknown finding")
    access.require(user, "dispose", f["asset_id"])
    if decision not in DECISIONS:
        raise ValueError("Decision must be confirmed, dismissed or further_validation.")
    rationale = (rationale or "").strip()
    if len(rationale) < MIN_RATIONALE:
        raise ValueError(f"A written rationale of at least {MIN_RATIONALE} characters is required for every ruling.")
    release_to = [r for r in release_to if r in RELEASABLE_ROLES]
    if decision == "further_validation" and "case_officer" in release_to:
        # Open questions are not passed to the handler until resolved.
        release_to.remove("case_officer")
    with app_tx() as c:
        c.execute("INSERT INTO dispositions (finding_id, decision, rationale, release_to, decided_by) VALUES (?,?,?,?,?)",
                  (finding_id, decision, rationale, json.dumps(release_to), user["user_id"]))
    audit.log(user["user_id"], "disposition", {"finding_id": finding_id, "decision": decision,
              "release_to": release_to, "rationale": rationale}, asset_id=f["asset_id"], target=finding_id)


def release(user: dict, finding_id: str, release_to: list[str]) -> None:
    """Controlled dissemination as its own step (PRD 5.5): change who an existing ruling is released to.
    The decision and rationale are copied server-side from the latest ruling, so releasing can never
    alter what the officer ruled. Recorded as a new append-only entry and audited."""
    f = _finding_with_asset(finding_id)
    if not f:
        raise ValueError("Unknown finding")
    access.require(user, "dispose", f["asset_id"])
    with app_tx() as c:
        last = c.execute("SELECT * FROM dispositions WHERE finding_id=? ORDER BY disposition_id DESC LIMIT 1",
                         (finding_id,)).fetchone()
    if not last:
        raise ValueError("A finding must be ruled on before it can be released.")
    release_to = [r for r in RELEASABLE_ROLES if r in release_to]
    if last["decision"] == "further_validation" and "case_officer" in release_to:
        release_to.remove("case_officer")
    with app_tx() as c:
        c.execute("INSERT INTO dispositions (finding_id, decision, rationale, release_to, decided_by) VALUES (?,?,?,?,?)",
                  (finding_id, last["decision"], last["rationale"], json.dumps(release_to), user["user_id"]))
    audit.log(user["user_id"], "release", {"finding_id": finding_id, "release_to": release_to,
              "previous": json.loads(last["release_to"])}, asset_id=f["asset_id"], target=finding_id)


def released_for(user: dict) -> list[dict]:
    """Findings released to this user's role. Only the officer's ruling and the
    claim are shown - never raw location or CI records (Guardrail 5)."""
    access.require(user, "view_released")
    if not user["compartments"]:
        return []
    q = ("SELECT d.*, f.status, f.claim_id, cl.text AS claim_text, cl.asset_id, cl.line_no, cl.package_id, doc.filename, doc.doc_ref "
         "FROM dispositions d JOIN findings f ON f.finding_id=d.finding_id JOIN claims cl ON cl.claim_id=f.claim_id "
         "JOIN documents doc ON doc.doc_id=cl.doc_id "
         f"WHERE cl.asset_id IN ({','.join('?' * len(user['compartments']))}) "
         "AND d.disposition_id = (SELECT MAX(d2.disposition_id) FROM dispositions d2 WHERE d2.finding_id=d.finding_id) "
         "ORDER BY d.decided_at DESC")
    with app_tx() as c:
        rows = c.execute(q, user["compartments"]).fetchall()
    out = []
    for r in rows:
        r["release_to"] = json.loads(r["release_to"])
        if user["role"] == "validation_officer" or user["role"] in r["release_to"]:
            out.append(r)
    audit.log(user["user_id"], "view_released", {"count": len(out)})
    return out
