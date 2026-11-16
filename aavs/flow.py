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
