"""PROTOTYPE - Views tied to the PRD's workflow and success metrics.

  * metrics():        PRD 7 measures computed from this deployment's reads (traceability,
                      honest unchecked reporting, speed). Detection and false flags need an
                      answer key, so they come from the evaluate command, not from here.
  * next_meetings():  the "before authorizing a high-risk next meeting" moment (PRD 3.1, Khost).
                      Validation officers only: it reveals open-flag counts (Guardrail 5).
  * dissemination():  the "before the CMO disseminates" moment (PRD 3.1/3.2). Shows only whether
                      validation is finished, never what was flagged.
"""
import json
import re
from datetime import datetime

from . import access
from .command import latest as command_latest
from .db import app_tx

EXTERNAL = {"location_records", "open_source", "cross_source", "ci_surveillance", "transit_records", "imagery"}
MONTHS = {m: i for i, m in enumerate(["january", "february", "march", "april", "may", "june", "july", "august",
                                      "september", "october", "november", "december"], 1)}


def _latest_runs(c, comps):
    return c.execute(
        f"SELECT p.package_id, p.asset_id, p.meeting_date, p.uploaded_at, r.run_id, r.status, r.mode, r.duration_s FROM packages p "
        f"LEFT JOIN runs r ON r.run_id = (SELECT r2.run_id FROM runs r2 WHERE r2.package_id=p.package_id AND r2.status='complete' "
        f"ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) WHERE p.asset_id IN ({','.join('?' * len(comps))}) "
        f"ORDER BY p.meeting_date", comps).fetchall()


def metrics(user):
    access.require(user, "view_audit")
    comps = user["compartments"] or ["__none__"]
    with app_tx() as c:
        runs = _latest_runs(c, comps)
        ids = [r["run_id"] for r in runs if r["run_id"]] or ["__none__"]
        rows = c.execute(f"SELECT f.status, f.is_flag, f.evidence, cl.line_no FROM findings f JOIN claims cl ON cl.claim_id=f.claim_id "
                         f"WHERE f.run_id IN ({','.join('?' * len(ids))})", ids).fetchall()
        all_runs = c.execute(f"SELECT r.mode, r.duration_s FROM runs r JOIN packages p ON p.package_id=r.package_id "
                             f"WHERE r.status='complete' AND p.asset_id IN ({','.join('?' * len(comps))})", comps).fetchall()
    flags = [r for r in rows if r["is_flag"]]
    traced = [r for r in flags if r["line_no"] and json.loads(r["evidence"] or "[]")]
    # Honest unchecked: nothing marked supported without an outside record, nothing evidence-free marked anything but unchecked.
    honest = 0
    for r in rows:
        ev = json.loads(r["evidence"] or "[]")
        ext = any(e.get("check") in EXTERNAL for e in ev)
        ok = bool((r["status"] != "CORROBORATED" or ext) and (ev or r["status"] in ("UNCHECKED", "NEEDS_CLARIFICATION")))
        honest += ok
    by_mode = {}
    for r in all_runs:
        if r["duration_s"] is not None:
            by_mode.setdefault(r["mode"], []).append(r["duration_s"])
    return {"claims": len(rows), "flags": len(flags), "traced": len(traced), "honest": honest,
            "packages_read": sum(1 for r in runs if r["run_id"]),
            "speed": {m: {"reads": len(v), "max_s": max(v), "avg_s": sum(v) / len(v)} for m, v in by_mode.items()}}


def _parse_next(line, year_hint):
    t = re.sub(r"^\d+\.\s*NEXT MEETING:\s*", "", line.strip(), flags=re.I)
    m = re.match(r"(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})(?:,\s*([^,]+))?(?:,\s*(\d{4}))?", t)
    if not m or m.group(2).lower() not in MONTHS:
        return {"date": None, "site": None, "time": None, "text": t.rstrip(".")}
    d = datetime(int(m.group(3)), MONTHS[m.group(2).lower()], int(m.group(1))).date().isoformat()
    return {"date": d, "site": (m.group(4) or "").strip() or None, "time": m.group(5), "text": t.rstrip(".")}


def next_meetings(user):
    if user["role"] != "chief_of_station":
        access.require(user, "view_packet")
    comps = user["compartments"] or ["__none__"]
    out = []
    with app_tx() as c:
        for r in _latest_runs(c, comps):
            line = c.execute("SELECT dl.text FROM document_lines dl JOIN documents d ON d.doc_id=dl.doc_id "
                             "WHERE d.package_id=? AND d.doc_type='OPS_CABLE' AND dl.text LIKE '%NEXT MEETING:%' LIMIT 1",
                             (r["package_id"],)).fetchone()
            if not line:
                continue
            nm = _parse_next(line["text"], r["meeting_date"][:4])
            open_flags = disc = 0
            if r["run_id"]:
                fs = c.execute("SELECT f.status, f.is_flag, (SELECT COUNT(*) FROM dispositions d WHERE d.finding_id=f.finding_id) AS ruled "
                               "FROM findings f WHERE f.run_id=?", (r["run_id"],)).fetchall()
                open_flags = sum(1 for f in fs if f["is_flag"] and not f["ruled"])
                disc = sum(1 for f in fs if f["status"] == "DISCREPANCY")
                # Red team (rubber stamp): a dismissed flag counts as settled only once a second officer agrees.
                from .review import second_review_state
                ids = [x["finding_id"] for x in c.execute("SELECT finding_id FROM findings WHERE run_id=? AND is_flag=1", (r["run_id"],))]
                states = [second_review_state(c, i) for i in ids]
                awaiting, returned = states.count("pending"), states.count("returned")
            else:
                awaiting = returned = 0
            out.append({**nm, "package_id": r["package_id"], "asset_id": r["asset_id"], "from_meeting": r["meeting_date"],
                        "read": bool(r["run_id"]), "open_flags": open_flags, "discrepancies": disc,
                        "awaiting_second_review": awaiting, "returned_by_chief": returned,
                        "decision": command_latest(c, "meeting", r["package_id"])})
    # Only the latest cable's plan for each asset is current; open work counts across ALL of that asset's packages.
    latest = {}
    for m in out:
        if m["asset_id"] not in latest or m["from_meeting"] > latest[m["asset_id"]]["from_meeting"]:
            latest[m["asset_id"]] = m
    from .command import asset_open_state
    with app_tx() as c:
        for m in latest.values():
            t = asset_open_state(c, m["asset_id"])
            m.update(open_flags=t["open_flags"], awaiting_second_review=t["awaiting"], returned_by_chief=t["returned"],
                     read=m["read"] and t["read"], packages_open=t["packages_open"], ruled=t.get("ruled", {}),
                     incomplete=t["incomplete"])
    return sorted(latest.values(), key=lambda m: (m["date"] or "9999"))


def dissemination(user):
    access.require(user, "view_released")
    comps = user["compartments"] or ["__none__"]
    out = []
    with app_tx() as c:
        for r in _latest_runs(c, comps):
            firs = c.execute("SELECT doc_ref, filename FROM documents WHERE package_id=? AND doc_type='FIR'", (r["package_id"],)).fetchall()
            if not firs:
                continue
            if not r["run_id"]:
                state = "not_read"
            else:
                open_n = c.execute("SELECT COUNT(*) AS n FROM findings f WHERE f.run_id=? AND f.is_flag=1 AND NOT EXISTS "
                                   "(SELECT 1 FROM dispositions d WHERE d.finding_id=f.finding_id)", (r["run_id"],)).fetchone()["n"]
                state = "under_review" if open_n else "complete"
            released = c.execute("SELECT COUNT(DISTINCT d.finding_id) AS n FROM dispositions d JOIN findings f ON f.finding_id=d.finding_id "
                                 "WHERE f.run_id=? AND d.release_to LIKE ?", (r["run_id"] or "", f'%"{user["role"]}"%')).fetchone()["n"]
            # What the station ruled, among the rulings released to this officer (latest ruling per finding).
            rulings = {}
            for d in c.execute("SELECT d.decision FROM dispositions d JOIN findings f ON f.finding_id=d.finding_id WHERE f.run_id=? "
                               "AND d.release_to LIKE ? AND d.disposition_id = (SELECT MAX(d2.disposition_id) FROM dispositions d2 "
                               "WHERE d2.finding_id=d.finding_id)", (r["run_id"] or "", f'%"{user["role"]}"%')).fetchall():
                rulings[d["decision"]] = rulings.get(d["decision"], 0) + 1
            out.append({"package_id": r["package_id"], "asset_id": r["asset_id"], "meeting_date": r["meeting_date"],
                        "uploaded_at": r["uploaded_at"], "firs": [f["doc_ref"] or f["filename"] for f in firs],
                        "state": state, "released_to_you": released, "decision": command_latest(c, "report", r["package_id"]),
                        "rulings": rulings})
    return out


def my_reporting(user):
    """PROTOTYPE - the Case Officer's own picture: meetings, places named in their own documents, and
    rulings released to them. Built from the documents they filed and released rulings only: no location
    records, no CI records, nothing about findings that have not been released (Guardrail 5)."""
    access.require(user, "view_released")
    from .tools import find_places_in_text, resolve_place
    comps = user["compartments"] or ["__none__"]
    out = []
    with app_tx() as c:
        pkgs = c.execute(f"SELECT package_id, asset_id, meeting_date FROM packages WHERE asset_id IN ({','.join('?' * len(comps))}) "
                         f"ORDER BY meeting_date", comps).fetchall()
        for p in pkgs:
            lines = [r["text"] for r in c.execute("SELECT dl.text FROM document_lines dl JOIN documents d ON d.doc_id=dl.doc_id "
                                                  "WHERE d.package_id=?", (p["package_id"],)).fetchall()]
            site_line = next((t for t in lines if t.startswith("MEETING SITE:")), "")
            nxt_line = next((t for t in lines if "NEXT MEETING:" in t), "")
            site = resolve_place(site_line.split(":", 1)[1].strip()) if site_line else None
            named = {}
            for t in lines:
                if t.startswith(("CLASSIFICATION", "CABLE", "REPORT", "DATE", "FROM", "SUBJECT", "ASSET:", "SOURCE:")):
                    continue
                for n in find_places_in_text(t):
                    named[n] = named.get(n, 0) + 1
            pts = []
            for n in named:
                pl = resolve_place(n)
                if pl:
                    pts.append({"name": pl["name"], "lat": pl["lat"], "lon": pl["lon"]})
            rel = c.execute(
                "SELECT d.decision, d.finding_id FROM dispositions d JOIN findings f ON f.finding_id=d.finding_id "
                "JOIN claims cl ON cl.claim_id=f.claim_id WHERE cl.package_id=? AND d.disposition_id = "
                "(SELECT MAX(d2.disposition_id) FROM dispositions d2 WHERE d2.finding_id=d.finding_id) AND d.release_to LIKE ?",
                (p["package_id"], f'%"{user["role"]}"%')).fetchall()
            by = {}
            for r in rel:
                by[r["decision"]] = by.get(r["decision"], 0) + 1
            out.append({"package_id": p["package_id"], "asset_id": p["asset_id"], "meeting_date": p["meeting_date"],
                        "site": {"name": site["name"], "lat": site["lat"], "lon": site["lon"]} if site else None,
                        "places": pts, "released": by, "released_total": len(rel),
                        "next": _parse_next(nxt_line, p["meeting_date"][:4]) if nxt_line else None,
                        "released_ids": [r["finding_id"] for r in rel]})
    return out
