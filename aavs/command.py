"""PROTOTYPE (v2) - the decisions the whole system feeds (PRD 3.1).

* Chief of Station: authorize the next meeting with each asset - Go / Go with conditions / Postpone / Stand down.
  "Go" and "Go with conditions" are refused while any flag is unruled or a dismissal awaits second review
  (the Khost lesson: no high-risk meeting on unresolved validation flags).
* CMO: decide each intelligence report - Disseminate / Disseminate with a caveat / Hold.
  Disseminating is refused until every flag on the package has a ruling.

Append-only and audit-logged. These are human decisions; AAVS never makes them.
"""
import json

from . import access, audit
from .db import app_tx

MEETING = {"go": "Go", "go_conditions": "Go with conditions", "postpone": "Postpone", "stand_down": "Stand down"}
REPORT = {"disseminate": "Disseminate", "disseminate_caveat": "Disseminate with a caveat", "hold": "Hold"}

SCHEMA = """
CREATE TABLE IF NOT EXISTS command_decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, package_id TEXT NOT NULL, asset_id TEXT NOT NULL,
    decision TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', decided_by TEXT NOT NULL,
    decided_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS command_no_update BEFORE UPDATE ON command_decisions BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS command_no_delete BEFORE DELETE ON command_decisions BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;
"""


class Refused(Exception):
    pass


def _ensure(c):
    c.executescript(SCHEMA)


def latest(c, kind, package_id):
    _ensure(c)
    r = c.execute("SELECT * FROM command_decisions WHERE kind=? AND package_id=? ORDER BY id DESC LIMIT 1", (kind, package_id)).fetchone()
    if r:
        r["label"] = (MEETING if kind == "meeting" else REPORT).get(r["decision"], r["decision"])
    return r


def incomplete_sources(c, run_id):
    """Sources whose specialist agent did not finish in a parallel read (timed out or failed, even after a retry).
    Such a read is INCOMPLETE: it holds the next meeting and the report until it is run again (red team RT-25)."""
    if not run_id:
        return []
    r = c.execute("SELECT detail FROM audit_log WHERE action='specialists_merged' AND target=? ORDER BY seq DESC LIMIT 1",
                  (run_id,)).fetchone()
    if not r:
        return []
    try:
        return sorted((json.loads(r["detail"]).get("failed") or {}).keys())
    except (ValueError, AttributeError):
        return []


def asset_open_state(c, asset_id):
    """Open validation work across ALL of an asset's packages (latest read of each): a meeting stays on HOLD while any
    earlier package still has an unruled flag or a dismissal awaiting second review, not only the newest one."""
    tot = {"read": True, "open_flags": 0, "awaiting": 0, "returned": 0, "packages_open": [], "incomplete": []}
    from .review import second_review_state
    for p in c.execute("SELECT package_id, meeting_date FROM packages WHERE asset_id=? ORDER BY meeting_date", (asset_id,)).fetchall():
        run = c.execute("SELECT run_id FROM runs WHERE package_id=? AND status='complete' ORDER BY started_at DESC, rowid DESC LIMIT 1",
                        (p["package_id"],)).fetchone()
        if not run:
            tot["read"] = False
            tot["packages_open"].append(p["meeting_date"])
            continue
        ids = [x["finding_id"] for x in c.execute("SELECT finding_id FROM findings WHERE run_id=? AND is_flag=1", (run["run_id"],))]
        o = sum(1 for i in ids if not c.execute("SELECT 1 FROM dispositions WHERE finding_id=?", (i,)).fetchone())
        states = [second_review_state(c, i) for i in ids]
        for d in c.execute("SELECT d.decision FROM dispositions d WHERE d.finding_id IN (%s) AND d.disposition_id = (SELECT MAX(d2.disposition_id) "
                           "FROM dispositions d2 WHERE d2.finding_id = d.finding_id)" % ",".join("?" * len(ids)), ids).fetchall() if ids else []:
            tot.setdefault("ruled", {}).setdefault(p["meeting_date"], {}).setdefault(d["decision"], 0)
            tot["ruled"][p["meeting_date"]][d["decision"]] += 1
        tot["open_flags"] += o
        if incomplete_sources(c, run["run_id"]):
            tot["incomplete"].append(p["meeting_date"])
        tot["awaiting"] += states.count("pending")
        tot["returned"] += states.count("returned")
        if o or states.count("pending") or states.count("returned"):
            tot["packages_open"].append(p["meeting_date"])
    return tot


def _open_state(c, package_id):
    """Meetings: open validation work across ALL of the asset's packages."""
    p = c.execute("SELECT asset_id FROM packages WHERE package_id=?", (package_id,)).fetchone()
    if p:
        t = asset_open_state(c, p["asset_id"])
        return {"read": t["read"], "open_flags": t["open_flags"], "awaiting": t["awaiting"] + t["returned"],
                "incomplete": t["incomplete"]}
    return _package_state(c, package_id)


def _package_state(c, package_id):
    """Reports: a report is judged on its own package's validation (an older package's open flags do not hold it)."""
    run = c.execute("SELECT run_id FROM runs WHERE package_id=? AND status='complete' ORDER BY started_at DESC, rowid DESC LIMIT 1",
                    (package_id,)).fetchone()
    if not run:
        return {"read": False, "open_flags": 0, "awaiting": 0, "incomplete": []}
    from .review import second_review_state
    ids = [x["finding_id"] for x in c.execute("SELECT finding_id FROM findings WHERE run_id=? AND is_flag=1", (run["run_id"],))]
    open_flags = sum(1 for i in ids if not c.execute("SELECT 1 FROM dispositions WHERE finding_id=?", (i,)).fetchone())
    states = [second_review_state(c, i) for i in ids]
    return {"read": True, "open_flags": open_flags, "awaiting": states.count("pending") + states.count("returned"),
            "incomplete": incomplete_sources(c, run["run_id"])}


def decide(user, kind, package_id, decision, note):
    note = (note or "").strip()
    with app_tx() as c:
        _ensure(c)
        p = c.execute("SELECT package_id, asset_id FROM packages WHERE package_id=?", (package_id,)).fetchone()
        if not p:
            raise KeyError(f"No package {package_id}")
        if kind == "meeting":
            if user["role"] != "chief_of_station":
                raise access.AccessDenied("Only the Chief of Station authorizes meetings.")
            access.require(user, "view_released", p["asset_id"])
            if decision not in MEETING:
                raise Refused(f"Decision must be one of {', '.join(MEETING)}")
            st = _open_state(c, package_id)
            if decision in ("go", "go_conditions") and (not st["read"] or st["open_flags"] or st["awaiting"] or st["incomplete"]):
                raise Refused("The meeting stays on HOLD: " + ("AAVS has not read the last package." if not st["read"] else
                              "the AAVS read of the " + ", ".join(st["incomplete"]) + " meeting did not finish; run it again."
                              if st["incomplete"] else
                              f"{st['open_flags']} flag(s) unruled and {st['awaiting']} dismissal(s) awaiting second review.")
                              + " Postpone or stand down instead, or wait for validation (PRD 3.1).")
            if decision != "go" and len(note.split()) < 4:
                raise Refused("Say what the conditions or reasons are (a few words at least).")
        elif kind == "report":
            if user["role"] != "cmo":
                raise access.AccessDenied("Only the CMO decides dissemination.")
            access.require(user, "view_released", p["asset_id"])
            if decision not in REPORT:
                raise Refused(f"Decision must be one of {', '.join(REPORT)}")
            st = _package_state(c, package_id)
            if decision != "hold" and (not st["read"] or st["open_flags"] or st["incomplete"]):
                raise Refused("This report cannot go out yet: validation is not finished (PRD 3.1)"
                              + (" and the AAVS read did not finish; run it again" if st["incomplete"] else "") + ". Hold it for now.")
            if decision == "disseminate_caveat" and len(note.split()) < 4:
                raise Refused("Write the caveat customers will see.")
        else:
            raise Refused("unknown decision kind")
        c.execute("INSERT INTO command_decisions (kind, package_id, asset_id, decision, note, decided_by) VALUES (?,?,?,?,?,?)",
                  (kind, package_id, p["asset_id"], decision, note[:1000], user["user_id"]))
        out = latest(c, kind, package_id)
    audit.log(user["user_id"], f"{kind}_decision", {"package_id": package_id, "decision": decision, "note": note[:300]},
              asset_id=p["asset_id"], target=package_id)
    return out
