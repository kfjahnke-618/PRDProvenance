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


def dispose(user: dict, finding_id: str, decision: str, rationale: str, release_to: list[str], batch: bool = False) -> None:
    f = _finding_with_asset(finding_id)
    if not f:
        raise ValueError("Unknown finding")
    access.require(user, "dispose", f["asset_id"])
    if decision not in DECISIONS:
        raise ValueError("Decision must be confirmed, dismissed or further_validation.")
    rationale = (rationale or "").strip()
    if len(rationale) < MIN_RATIONALE:
        raise ValueError(f"A written rationale of at least {MIN_RATIONALE} characters is required for every ruling.")
    _check_reason_quality(rationale, f)
    release_to = [r for r in release_to if r in RELEASABLE_ROLES]
    if decision == "further_validation" and "case_officer" in release_to:
        # Open questions are not passed to the handler until resolved.
        release_to.remove("case_officer")
    with app_tx() as c:
        c.execute("INSERT INTO dispositions (finding_id, decision, rationale, release_to, decided_by) VALUES (?,?,?,?,?)",
                  (finding_id, decision, rationale, json.dumps(release_to), user["user_id"]))
    audit.log(user["user_id"], "disposition", {"finding_id": finding_id, "decision": decision,
              "release_to": release_to, "rationale": rationale, "reviewed_together": bool(batch)}, asset_id=f["asset_id"], target=finding_id)
    if batch:
        # PROTOTYPE (class demo): the officer read every suggestion and its own drafted reason on one screen, then
        # recorded them together. Logged as that, in plain words, rather than as a rush warning; each ruling above
        # still carries its own reason, decision, officer and time.
        audit.log(user["user_id"], "rulings_reviewed_together", {"finding_id": finding_id,
                  "note": "One of several rulings reviewed on one screen and recorded together, each with its own reason."},
                  asset_id=f["asset_id"], target=finding_id)
    else:
        _flag_rapid_ruling(user, f)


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


# ------------------------------------------------------------------ PROTOTYPE: red-team fixes for rubber-stamping
# Red team (Nov 2026): eight flags were dismissed in seconds with "aaaaaaaaaaaaaaaaaaaaaa" and the next meeting
# flipped to "ready". Three layers now stand in the way: the reason must be real and specific to this flag,
# rulings made in a rush are logged for the Chief of Station, and every dismissed flag needs a second officer.
import re  # noqa: E402

RAPID_SECONDS = 30
MIN_WORDS = 6


def _norm(t):
    return " ".join(re.findall(r"[a-z0-9]+", t.lower()))


def _check_reason_quality(rationale, f):
    words = re.findall(r"[A-Za-zÀ-ž]{3,}", rationale)
    if len(words) < MIN_WORDS or len({w.lower() for w in words}) < 4:
        raise ValueError(f"Write the reason in your own words: at least {MIN_WORDS} real words saying what in the "
                         "records or the source's account led to this ruling.")
    if max((rationale.lower().count(ch) for ch in set(rationale.lower()) if ch.isalpha()), default=0) > 0.5 * len(rationale):
        raise ValueError("That reason looks like filler. Say what in the records led to this ruling.")
    with app_tx() as c:
        others = c.execute("SELECT d.rationale FROM dispositions d JOIN findings f2 ON f2.finding_id=d.finding_id "
                           "WHERE f2.run_id=? AND d.finding_id<>?", (f["run_id"], f["finding_id"])).fetchall()
    if _norm(rationale) in {_norm(o["rationale"]) for o in others}:
        raise ValueError("The same reason was already used for another flag in this package. Each flag needs its own reason.")


def _flag_rapid_ruling(user, f):
    with app_tx() as c:
        prev = c.execute("SELECT CAST((julianday('now') - julianday(decided_at)) * 86400 AS INTEGER) AS gap FROM dispositions "
                         "WHERE decided_by=? AND finding_id<>? ORDER BY disposition_id DESC LIMIT 1 OFFSET 0",
                         (user["user_id"], f["finding_id"])).fetchone()
    if prev and prev["gap"] is not None and prev["gap"] < RAPID_SECONDS:
        audit.log(user["user_id"], "rapid_ruling", {"finding_id": f["finding_id"], "seconds_since_last_ruling": prev["gap"],
                  "note": "Ruled within 30 seconds of the previous ruling; shown to the Chief of Station."},
                  outcome="warning", asset_id=f["asset_id"], target=f["finding_id"])


NEEDS_SECOND = {"DISCREPANCY", "SIGNIFICANT_MATCH"}


def _ruling_start(c, finding_id):
    """The first record of the current ruling. Releases copy the decision and reason into new records, so a
    countersignature stays valid through releases and lapses only when the officer actually changes the ruling."""
    ds = c.execute("SELECT disposition_id, decision, rationale FROM dispositions WHERE finding_id=? ORDER BY disposition_id DESC",
                   (finding_id,)).fetchall()
    if not ds:
        return None, None
    start = ds[0]
    for d in ds[1:]:
        if (d["decision"], d["rationale"]) != (ds[0]["decision"], ds[0]["rationale"]):
            break
        start = d
    return start["disposition_id"], ds[0]


def second_review_state(c, finding_id):
    """None if no second review is needed; else 'pending', 'agreed' or 'returned' for the current dismissal."""
    f = c.execute("SELECT status FROM findings WHERE finding_id=?", (finding_id,)).fetchone()
    start, last = _ruling_start(c, finding_id)
    if not f or f["status"] not in NEEDS_SECOND or not last or last["decision"] != "dismissed":
        return None
    s = c.execute("SELECT verdict FROM countersigns WHERE finding_id=? AND disposition_id>=? ORDER BY countersign_id DESC LIMIT 1",
                  (finding_id, start)).fetchone()
    return "pending" if not s else "agreed" if s["verdict"] == "agree" else "returned"


def countersign_queue(user):
    """Dismissed flags waiting for the Chief of Station: the claim, AAVS's status and the officer's reason,
    never the raw location or CI records (Guardrail 5)."""
    access.require(user, "countersign")
    comps = user["compartments"] or ["__none__"]
    with app_tx() as c:
        rows = c.execute(
            f"SELECT f.finding_id, f.status, cl.text AS claim_text, cl.asset_id, cl.package_id FROM findings f "
            f"JOIN claims cl ON cl.claim_id=f.claim_id WHERE cl.asset_id IN ({','.join('?' * len(comps))}) "
            f"AND f.status IN ('DISCREPANCY','SIGNIFICANT_MATCH') AND EXISTS (SELECT 1 FROM dispositions d WHERE d.finding_id=f.finding_id)",
            comps).fetchall()
        out = []
        for r in rows:
            if second_review_state(c, r["finding_id"]) != "pending":
                continue
            _, last = _ruling_start(c, r["finding_id"])
            d = c.execute("SELECT decided_by, decided_at FROM dispositions WHERE disposition_id=?", (last["disposition_id"],)).fetchone()
            out.append({**dict(r), "rationale": last["rationale"], "decided_by": d["decided_by"], "decided_at": d["decided_at"]})
    return sorted(out, key=lambda x: x["decided_at"])


def countersign(user, finding_id, verdict, note=""):
    if verdict not in ("agree", "return"):
        raise ValueError("Verdict must be agree or return.")
    f = _finding_with_asset(finding_id)
    if not f:
        raise ValueError("Unknown finding")
    access.require(user, "countersign", f["asset_id"])
    note = (note or "").strip()
    if verdict == "return" and len(note) < MIN_RATIONALE:
        raise ValueError("Say why you are returning this ruling (at least 20 characters).")
    with app_tx() as c:
        if second_review_state(c, finding_id) is None:
            raise ValueError("Only a dismissed flag needs a second review.")
        _, last = _ruling_start(c, finding_id)
        c.execute("INSERT INTO countersigns (finding_id, disposition_id, verdict, note, signed_by) VALUES (?,?,?,?,?)",
                  (finding_id, last["disposition_id"], verdict, note, user["user_id"]))
    audit.log(user["user_id"], f"countersign:{verdict}", {"finding_id": finding_id, "note": note},
              asset_id=f["asset_id"], target=finding_id)


def countersign_notes(c, finding_id):
    """Latest return note for the current ruling (shown to the validation officer)."""
    start, _ = _ruling_start(c, finding_id)
    if start is None:
        return None
    r = c.execute("SELECT verdict, note, signed_by, signed_at FROM countersigns WHERE finding_id=? AND disposition_id>=? "
                  "ORDER BY countersign_id DESC LIMIT 1", (finding_id, start)).fetchone()
    return dict(r) if r else None
