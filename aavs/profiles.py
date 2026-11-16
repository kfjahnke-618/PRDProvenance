"""PROTOTYPE - Source profile: bio, track record and history for one source.

Pulls together what the system already holds about a source: roster bio, prior
reporting, meeting packages, the latest read's findings and rulings, and the
stories it shares with other sources (from the network view). Raw location and
CI records are never included (Guardrail 5); only roles cleared for the network
view may open a profile, and only for assets in their compartments. Every view
is audit-logged.
"""
import json

from . import access, audit, network
from .db import app_tx, holdings_conn_readonly


def profile(user: dict, source_id: str) -> dict:
    access.require(user, "view_network")
    with holdings_conn_readonly() as h:
        asset = h.execute("SELECT * FROM assets WHERE asset_id=?", (source_id,)).fetchone()
        if asset:
            access.require(user, "view_network", asset_id=source_id)  # compartment check for roster assets
            reporting = h.execute("SELECT record_id, date, doc_ref AS ref, topic, text FROM prior_reporting "
                                  "WHERE asset_id=? ORDER BY date", (source_id,)).fetchall()
            bio = {"name": asset["cryptonym"], "code": source_id, "kind": "Station asset",
                   "desc": asset["cover_position"], "station": asset["station"], "recruited": asset["recruited"]}
            from .asset_files import asset_file          # PROTOTYPE: demo asset file (background, history, watch points)
            bio["file"] = asset_file(source_id)
        else:
            reporting = h.execute("SELECT record_id, date, report_ref AS ref, topic, text, source_desc FROM "
                                  "cross_source_reporting WHERE source_id=? ORDER BY date", (source_id,)).fetchall()
            if not reporting:
                raise KeyError(f"No source {source_id}")
            name, _, desc = reporting[0]["source_desc"].partition(", ")
            bio = {"name": name if desc else source_id, "code": source_id, "kind": "Other reporting source",
                   "desc": desc or reporting[0]["source_desc"], "station": None, "recruited": None}

    packages, claims = [], []
    if asset:
        with app_tx() as c:
            for p in c.execute("SELECT * FROM packages WHERE asset_id=? ORDER BY meeting_date", (source_id,)).fetchall():
                run = c.execute("SELECT * FROM runs WHERE package_id=? AND status='complete' "
                                "ORDER BY started_at DESC, rowid DESC LIMIT 1", (p["package_id"],)).fetchone()
                rows = []
                if run:
                    rows = c.execute(
                        "SELECT cl.claim_id, cl.text, cl.claim_date, cl.topic, cl.claim_type, cl.places, f.status, f.is_flag, f.evidence, f.checks_selected, "
                        "(SELECT decision FROM dispositions d WHERE d.finding_id=f.finding_id ORDER BY disposition_id DESC LIMIT 1) AS decision, "
                        "(SELECT decided_at FROM dispositions d WHERE d.finding_id=f.finding_id ORDER BY disposition_id DESC LIMIT 1) AS decided_at "
                        "FROM claims cl LEFT JOIN findings f ON f.claim_id=cl.claim_id AND f.run_id=cl.run_id "
                        "WHERE cl.run_id=? ORDER BY cl.line_no", (run["run_id"],)).fetchall()
                for r in rows:
                    r["package_id"] = p["package_id"]
                    r["meeting_date"] = p["meeting_date"]
                    ev = json.loads(r.pop("evidence") or "[]")
                    cs = json.loads(r.pop("checks_selected") or "{}")
                    r["cited_checks"] = sorted({e.get("check") for e in ev if e.get("check")})
                    r["checks_run"] = [c["check"] for c in cs.get("checks", []) if c.get("status") not in ("denied", "error")]
                    r["places"] = json.loads(r["places"] or "[]")
                claims += rows
                counts = {}
                for r in rows:
                    if r["status"]:
                        counts[r["status"]] = counts.get(r["status"], 0) + 1
                packages.append({"package_id": p["package_id"], "meeting_date": p["meeting_date"],
                                 "claims": len(rows), "flags": sum(1 for r in rows if r["is_flag"]),
                                 "ruled": sum(1 for r in rows if r["decision"]), "counts": counts,
                                 "read": bool(run)})

    # Stories this source shares with others (reuses the station network analysis).
    net = network.analyze(user)
    stories = [{"cluster_id": cl["cluster_id"], "headline": cl.get("headline"), "date": cl["first_reported"],
                "partners": [s for s in cl["sources"] if s != source_id], "indicators": cl["indicators"]}
               for cl in net["clusters"] if source_id in cl["sources"]]
    in_story = {}
    for cl in net["clusters"]:
        if source_id in cl["sources"]:
            for m in cl["members"]:
                if m.get("source") == source_id:
                    in_story[m["item_id"]] = {"cluster_id": cl["cluster_id"], "partners": [x for x in cl["sources"] if x != source_id]}
    for cl in claims:
        st = in_story.get(cl["claim_id"])
        cl["story"], cl["story_partners"] = (st["cluster_id"], st["partners"]) if st else (None, [])
    partners = {}
    for s in stories:
        for p in s["partners"]:
            partners[p] = partners.get(p, 0) + 1

    # One timeline across everything.
    events = []
    if bio.get("recruited"):
        events.append({"date": bio["recruited"], "kind": "recruited", "title": "Recruited", "text": bio["desc"]})
    for r in reporting:
        events.append({"date": r["date"], "kind": "report", "title": f"Reported · {r['topic'] or 'general'}",
                       "text": r["text"], "ref": r["record_id"]})
    for p in packages:
        events.append({"date": p["meeting_date"], "kind": "package", "title": f"Meeting package {p['package_id']}",
                       "text": f"{p['claims']} claims · {p['flags']} flagged · {p['ruled']} ruled",
                       "package_id": p["package_id"], "counts": p["counts"]})
    for cl in claims:
        if cl["is_flag"]:
            events.append({"date": cl["claim_date"] or "", "kind": "flag", "title": "Flagged claim",
                           "text": cl["text"], "status": cl["status"], "decision": cl["decision"],
                           "package_id": cl["package_id"], "claim_id": cl["claim_id"]})
    for s in stories:
        events.append({"date": s["date"], "kind": "alignment", "title": f"Story shared with other sources · {s['cluster_id']}",
                       "text": s["headline"], "partners": s["partners"], "cluster_id": s["cluster_id"]})
    order = {"recruited": 0, "report": 1, "alignment": 2, "package": 3, "flag": 4}
    events.sort(key=lambda e: (str(e["date"])[:10], order[e["kind"]]))

    external = {"location_records", "open_source", "cross_source", "ci_surveillance", "transit_records", "imagery"}
    independently_checked = sum(1 for c in claims if external & set(c["checks_run"]))
    status_counts, decision_counts = {}, {}
    for cl in claims:
        if cl["status"]:
            status_counts[cl["status"]] = status_counts.get(cl["status"], 0) + 1
        if cl["decision"]:
            decision_counts[cl["decision"]] = decision_counts.get(cl["decision"], 0) + 1

    # Reference geography for places the asset named (public places, not location records).
    named = sorted({pl for c in claims for pl in c["places"]})
    place_pts = []
    if named:
        with holdings_conn_readonly() as h:
            place_pts = h.execute(f"SELECT name, lat, lon FROM places WHERE name IN ({','.join('?' * len(named))})", named).fetchall()

    audit.log(user["user_id"], "view_source_profile", {"source": source_id}, asset_id=source_id if asset else None)
    return {"bio": bio, "packages": packages, "reporting_count": len(reporting),
            "claims_count": len(claims), "flags_count": sum(1 for c in claims if c["is_flag"]),
            "status_counts": status_counts, "decision_counts": decision_counts,
            "partners": [{"source": k, "stories": v, "name": net["source_info"].get(k, {}).get("name", k)}
                         for k, v in sorted(partners.items(), key=lambda kv: -kv[1])],
            "stories": stories, "timeline": events, "source_info": net["source_info"],
            "claims": claims, "independently_checked": independently_checked, "places": place_pts,
            "note": "Raw location and CI records are not shown on profiles."}


def as_json(result) -> str:
    return json.dumps(result, ensure_ascii=False, default=str)
