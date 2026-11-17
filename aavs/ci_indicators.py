"""PROTOTYPE (v2) - counterintelligence indicators across two sources.

Gathers, per asset, indicators that CI practice weighs when two sources' reporting moves together: shared stories and
who reported first, reporting that followed the press, near-identical wording with another source, a sudden change in
claimed access, phone tradecraft lapses, and the case officer's own notes (money, resettlement, unprompted interest).
Every count comes from records and findings already in the system. It never labels a source a double agent or a
fabricator and gives no score (Guardrail 1): the readings are listed side by side for a human CI judgment.
"""
import json
import re

from . import access
from .db import app_tx
from .flow import observations
from .network import analyze

READINGS = [
    ("Shared sub-source", "Both sources hear the same people inside the Russian presence. Agreement then is not independent confirmation, but nothing hostile is implied."),
    ("Copying the press", "One or both repeat what was already public, perhaps to look productive. Watch for reporting that follows press stories by days."),
    ("Fed by a hostile service", "A service controls or feeds one or both sources (a dangle or double agent) to plant a story or test the Station. The pattern to watch: synchronized stories, sudden new access, probing questions about the Station."),
]


def _latest_runs(c, comps):
    q = ",".join("?" * len(comps))
    return c.execute(f"SELECT p.package_id, p.asset_id, p.meeting_date, (SELECT r.run_id FROM runs r WHERE r.package_id=p.package_id AND r.status='complete' "
                     f"ORDER BY r.started_at DESC, r.rowid DESC LIMIT 1) AS run_id FROM packages p WHERE p.asset_id IN ({q}) ORDER BY p.meeting_date", comps).fetchall()


def indicators(user):
    access.require(user, "view_network")
    comps = [a for a in (user["compartments"] or []) if a.startswith("A-")]
    net = analyze(user)
    pair = next((p for p in net["pairs"] if all(s in comps for s in p["sources"])), None)
    assets = pair["sources"] if pair else comps[:2]
    per = {a: {"after_press": [], "common_wording": [], "access_change": [], "phone_lapse": [], "money": [], "resettlement": [], "unprompted": [], "stress": []} for a in assets}
    with app_tx() as c:
        for p in _latest_runs(c, assets):
            if not p["run_id"]:
                continue
            for r in c.execute("SELECT cr.check_type, cr.signals, cl.text, cl.line_no FROM check_results cr JOIN claims cl ON cl.claim_id=cr.claim_id "
                               "WHERE cr.run_id=?", (p["run_id"],)).fetchall():
                for sg in json.loads(r["signals"] or "[]"):
                    item = {"date": p["meeting_date"], "package_id": p["package_id"], "claim": r["text"][:140]}
                    if sg.get("type") == "published_before_report":
                        per[p["asset_id"]]["after_press"].append(item)
                    elif sg.get("type") == "possible_common_sourcing":
                        per[p["asset_id"]]["common_wording"].append(item)
                    elif sg.get("type") in ("device_away_from_claimed_location", "device_followed_claimed_route", "device_present_at_meeting_site"):
                        per[p["asset_id"]]["phone_lapse"].append(item)
            for f in c.execute("SELECT f.status, f.evidence, cl.text FROM findings f JOIN claims cl ON cl.claim_id=f.claim_id WHERE f.run_id=? AND f.status='DISCREPANCY'",
                               (p["run_id"],)).fetchall():
                t = f["text"].lower()
                about_asset = re.search(r"\b(asset|source|they|their)\b", t)
                role = re.search(r"promot|deputy head|signs? for|cable log|secure communications|security meeting|access to", t)
                if any(e.get("check") == "prior_reporting" for e in json.loads(f["evidence"] or "[]")) and about_asset and role:
                    per[p["asset_id"]]["access_change"].append({"date": p["meeting_date"], "package_id": p["package_id"], "claim": f["text"][:140]})
    for a in assets:
        try:
            obs = observations(dict(user, role="validation_officer"), a)["notes"]
        except access.AccessDenied:
            obs = []
        for o in obs:
            for k, key in (("money", "money"), ("resettlement", "resettlement"), ("unprompted interest", "unprompted"), ("stress", "stress")):
                if k in o["themes"]:
                    per[a][key].append({"date": o["meeting_date"], "package_id": o["package_id"], "claim": o["text"][:140]})
    # one entry per meeting for each indicator
    for a in per:
        for k, v in per[a].items():
            seen, out = set(), []
            for x in v:
                key = (x["package_id"], x["claim"])
                if key not in seen:
                    seen.add(key)
                    out.append(x)
            per[a][k] = out
    first = {}
    shared = [cl for cl in net["clusters"] if all(s in cl["sources"] for s in assets)]
    for cl in shared:
        first[cl["first_source"]] = first.get(cl["first_source"], 0) + 1
    return {"assets": assets, "shared_stories": len(shared), "first_reported": first,
            "stories": [{"cluster_id": cl["cluster_id"], "headline": cl["headline"], "first": cl["first_source"], "date": cl["first_reported"],
                         "indicators": cl["indicators"]} for cl in shared],
            "per_asset": per, "readings": [{"title": t, "text": x} for t, x in READINGS],
            "caveat": "Indicators to weigh, not a finding. AAVS never labels a source a double agent or a fabricator; that is a human counterintelligence judgment."}
