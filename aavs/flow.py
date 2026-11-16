"""PROTOTYPE - Station operations flow: how the roles hand work to each other and what the Station gets out of it.

Each role receives only what it may already see elsewhere:
  * validation officer, chief of station: every package's stage, the next meetings' hold/ready state, outcome counts
  * CMO: the dissemination state of the reports it holds, rulings released to it
  * case officer: their own meetings and the rulings released to them; nothing about unreleased findings (Guardrail 5)
"""
import json

from . import access
from .db import app_tx
from . import oversight

STAGES = ["filed", "read", "ruled", "released", "second_review", "settled"]


def _packages(c, comps):
    rows = c.execute(f"SELECT p.package_id, p.asset_id, p.meeting_date, p.uploaded_at, "
                     f"(SELECT r.run_id FROM runs r WHERE r.package_id=p.package_id AND r.status='complete' ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1) AS run_id "
                     f"FROM packages p WHERE p.asset_id IN ({','.join('?' * len(comps))}) ORDER BY p.meeting_date", comps).fetchall()
    return rows


def station_flow(user):
    access.require(user, "view_released")
    comps = user["compartments"] or ["__none__"]
    role = user["role"]
    if role in ("validation_officer", "chief_of_station"):
        from .review import second_review_state
        pkgs = []
        with app_tx() as c:
            for p in _packages(c, comps):
                flags = ruled = released = confirmed = dismissed = 0
                awaiting = 0
                if p["run_id"]:
                    for f in c.execute("SELECT finding_id, is_flag FROM findings WHERE run_id=?", (p["run_id"],)):
                        if not f["is_flag"]:
                            continue
                        flags += 1
                        d = c.execute("SELECT decision, release_to FROM dispositions WHERE finding_id=? ORDER BY disposition_id DESC LIMIT 1",
                                      (f["finding_id"],)).fetchone()
                        if d:
                            ruled += 1
                            released += bool(json.loads(d["release_to"] or "[]"))
                            confirmed += d["decision"] == "confirmed"
                            dismissed += d["decision"] == "dismissed"
                        if second_review_state(c, f["finding_id"]) in ("pending", "returned"):
                            awaiting += 1
                # Where the package is now: waiting on AAVS, on the officer's rulings, on release, on the second review, or done.
                stage = ("filed" if not p["run_id"] else "read" if ruled < flags else "ruled" if released < ruled
                         else "second_review" if awaiting else "settled")
                pkgs.append({"package_id": p["package_id"], "asset_id": p["asset_id"], "meeting_date": p["meeting_date"], "stage": stage,
                             "flags": flags, "ruled": ruled, "released": released, "confirmed": confirmed, "dismissed": dismissed,
                             "awaiting_second_review": awaiting})
        u = dict(user, role="validation_officer")          # same meeting view the officer sees; read-only
        meetings = [{k: m[k] for k in ("asset_id", "date", "site", "time", "open_flags", "awaiting_second_review", "returned_by_chief", "package_id")}
                    for m in oversight.next_meetings(u)]
        for m in meetings:
            m["ready"] = not (m["open_flags"] or m["awaiting_second_review"] or m["returned_by_chief"])
        reports = oversight.dissemination(dict(user, role="cmo"))
        return {"view": "station", "packages": pkgs, "meetings": meetings,
                "reports": {"held": sum(1 for r in reports if r["state"] != "complete"), "cleared": sum(1 for r in reports if r["state"] == "complete")}}
    if role == "cmo":
        reports = oversight.dissemination(user)
        return {"view": "cmo", "reports": [{k: r[k] for k in ("package_id", "asset_id", "meeting_date", "state", "released_to_you", "firs")} for r in reports]}
    rep = oversight.my_reporting(user)
    return {"view": "field", "meetings": [{"package_id": r["package_id"], "asset_id": r["asset_id"], "meeting_date": r["meeting_date"],
                                           "released": r["released_total"], "next": r["next"]} for r in rep]}


# ------------------------------------------------------------------ PROTOTYPE: behaviour over time (PRD 6.1, "what the officer noticed")
import re as _re

THEMES = {
    "money": r"\b(pay|payment|money|salary|raise|increase in light|reimburse|cash)\b",
    "resettlement": r"\b(resettle\w*|exfiltrat\w*|defect\w*|leave the country|get out)\b",
    "stress": r"\b(tense|anxious|nervous|agitated|afraid|scared|visibly|spoke quickly|tired)\b",
    "unprompted interest": r"(without being asked|asked whether the station|asked about other|other sources inside|unasked)",
    "settled": r"\b(calm|relaxed|punctual|on time|in good spirits|talkative)\b",
}


def observations(user, asset_id):
    """The case officer's own notes (C/O OBSERVATION lines) across every meeting with one asset, oldest first, each tagged
    with recurring themes. A pattern to weigh, never a score (Guardrail 1)."""
    if user["role"] not in ("validation_officer", "chief_of_station", "case_officer"):
        raise access.AccessDenied("Behaviour notes are for the validation officer, the Chief of Station and the asset's case officer.")
    access.require(user, "view_released", asset_id)
    with app_tx() as c:
        rows = c.execute("SELECT p.package_id, p.meeting_date, dl.line_no, dl.text FROM document_lines dl JOIN documents d ON d.doc_id=dl.doc_id "
                         "JOIN packages p ON p.package_id=d.package_id WHERE p.asset_id=? AND d.doc_type='OPS_CABLE' AND dl.text LIKE '%OBSERVATION%' "
                         "ORDER BY p.meeting_date, dl.line_no", (asset_id,)).fetchall()
    out = []
    for r in rows:
        text = _re.sub(r"^\d+\.\s*C/O OBSERVATION:\s*", "", r["text"]).strip()
        themes = [k for k, rx in THEMES.items() if _re.search(rx, text, _re.I)]
        out.append({"package_id": r["package_id"], "meeting_date": r["meeting_date"], "line": r["line_no"], "text": text, "themes": themes})
    counts = {}
    for o in out:
        for t in o["themes"]:
            if t != "settled":
                counts.setdefault(t, set()).add(o["meeting_date"])
    return {"asset_id": asset_id, "notes": out, "recurring": {k: sorted(v) for k, v in counts.items() if len(v) >= 2}}
