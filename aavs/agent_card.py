"""PROTOTYPE - "Agent authority and controls": one page that answers three questions about the AI in AAVS.

  1. What does the agent actually decide?
  2. What catches it when it is confidently wrong?
  3. Whose credentials does it run under, and what can it reach?

Read-only. The fixed part (what AAVS may and may not do, the layers that check it, what it can reach) describes
the code as built and is the same for every role. The measured part is counted from rows this deployment already
wrote (runs, check_results, findings, dispositions, countersigns, audit_log), limited to the user's compartments.
Counts of queries and flags go only to roles that hold the audit log (validation officer, Chief of Station):
case officers and the CMO get the fixed part, never query or flag counts (Guardrail 5).
"""
import json

from . import access, config
from .db import app_tx
from .injection import agent_identity

AI_MODES = ("claude", "claude_code")

# The seven read-only sources (aavs/tools.py). "scope" is the limit code enforces on every query to that source.
SOURCES = [
    {"key": "location_records", "label": "Phone location records", "kind": "collection",
     "scope": "The asset's own registered devices only, inside the claim's time window. Case-officer devices are never queried."},
    {"key": "transit_records", "label": "Transit card taps", "kind": "collection",
     "scope": "The asset's own transit card only, inside the claim's time window."},
    {"key": "ci_surveillance", "label": "Countersurveillance logs", "kind": "holding",
     "scope": "Station countersurveillance logs for this asset only, overlapping the claim's time window."},
    {"key": "imagery", "label": "Station imagery", "kind": "holding",
     "scope": "Imagery reports that match the claim's site, dates or subject."},
    {"key": "prior_reporting", "label": "The asset's earlier reports", "kind": "holding",
     "scope": "This asset's own earlier statements, dated before the meeting."},
    {"key": "cross_source", "label": "Other sources' reports", "kind": "holding",
     "scope": "Other sources' reports dated no later than a week after the claim. Reports filed for the Station's other assets are compared only where the officer who started the read is cleared for them."},
    {"key": "open_source", "label": "Press archive", "kind": "open",
     "scope": "Published press by date. In this prototype: a synthetic press archive."},
]

DECIDES = [
    "How to split the cable and the report into separate, testable claims.",
    "Which of the seven sources can test each claim, and which to skip, with a written reason for each choice.",
    "The inputs of each query: the time window, the places, the search words.",
    "A proposed verdict for each claim, with the records it cites, innocent explanations and what would settle it.",
]
NEVER_DECIDES = [
    {"what": "Whether a flag stands", "who": "Validation / CI Officer, with a written reason"},
    {"what": "Whether a dismissed flag stays dismissed", "who": "Chief of Station (second officer)"},
    {"what": "Whether the next meeting goes ahead", "who": "Chief of Station"},
    {"what": "Whether a report is disseminated", "who": "Collection Management Officer"},
    {"what": "Anything about the asset as a person", "who": "Nobody in AAVS: no score, no label"},
]
CANNOT_REACH = [
    "Any asset outside the compartments of the officer who started the read.",
    "Case-officer devices, or any device not registered to the asset.",
    "Location or transit records outside the claim's time window.",
    "Write access to Station records: the holdings database is opened read-only.",
    "Collection tasking, the asset, or anyone outside the Station.",
    "A shell, the file system, the web, or any tool other than the seven checks.",
    "The ruling, release, meeting and dissemination functions: those are for signed-in people only.",
]


def _in(n):
    return ",".join("?" * n)


def agent_card(user):
    comps = user["compartments"] or ["__none__"]
    mode = config.resolve_agent_mode()
    out = {
        "decides": DECIDES, "never_decides": NEVER_DECIDES, "cannot_reach": CANNOT_REACH,
        "sources": [dict(s) for s in SOURCES],
        "identity": {"mode": mode, "now": agent_identity(mode), "personal_login": mode == "claude_code",
                     "model": config.MODEL, "max_location_window_h": config.MAX_LOCATION_WINDOW_HOURS,
                     "max_turns": config.MAX_AGENT_TURNS},
        "runs_as": {"user_id": user["user_id"], "name": user["name"], "compartments": user["compartments"],
                    "can_start": user["role"] in access.PERMISSIONS["run_validation"]},
        "measured": None,
    }
    if user["role"] not in access.PERMISSIONS["view_audit"]:
        return out

    q = _in(len(comps))
    with app_tx() as c:
        runs = c.execute(f"SELECT r.run_id, r.mode, r.started_by FROM runs r JOIN packages p ON p.package_id=r.package_id "
                         f"WHERE r.status='complete' AND p.asset_id IN ({q})", comps).fetchall()
        # Count the AI's reads; a deployment with none (rules-only) counts its rules-only reads and says so ("basis").
        ai_ids = [r["run_id"] for r in runs if r["mode"] in AI_MODES]
        basis = "ai" if ai_ids else "rules_only"
        ai_ids = ai_ids or [r["run_id"] for r in runs] or ["__none__"]
        a = _in(len(ai_ids))
        n_claims = c.execute(f"SELECT COUNT(*) n FROM claims WHERE run_id IN ({a})", ai_ids).fetchone()["n"]
        checks = c.execute(f"SELECT check_type, status, COUNT(*) n FROM check_results WHERE run_id IN ({a}) GROUP BY 1, 2", ai_ids).fetchall()
        finds = c.execute(f"SELECT finding_id, run_id, status, is_flag, checks_selected, guardrail_notes FROM findings WHERE run_id IN ({a})", ai_ids).fetchall()
        # Flags and rulings are counted on the standing read of each package (its latest complete one), as everywhere else in the app.
        standing = {r["run_id"] for r in c.execute(
            f"SELECT (SELECT r2.run_id FROM runs r2 WHERE r2.package_id=p.package_id AND r2.status='complete' "
            f"ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1) run_id FROM packages p WHERE p.asset_id IN ({q})", comps).fetchall()}
        # The standing ruling on each flag is the most recent one (rulings are append-only).
        rulings = c.execute(f"SELECT d.finding_id, d.decision, d.decided_by FROM dispositions d JOIN findings f ON f.finding_id=d.finding_id "
                            f"WHERE f.run_id IN ({a}) AND d.disposition_id = (SELECT MAX(d2.disposition_id) FROM dispositions d2 "
                            f"WHERE d2.finding_id=d.finding_id)", ai_ids).fetchall()
        signs = c.execute(f"SELECT cs.verdict, COUNT(*) n FROM countersigns cs JOIN findings f ON f.finding_id=cs.finding_id "
                          f"WHERE f.run_id IN ({a}) GROUP BY 1", ai_ids).fetchall()
        logged = c.execute(f"SELECT actor, action, COUNT(*) n FROM audit_log WHERE asset_id IN ({q}) "
                           f"AND (action LIKE 'query:%' OR action LIKE 'collection:%' OR action LIKE 'reuse:%') GROUP BY 1, 2", comps).fetchall()
        denied = c.execute(f"SELECT COUNT(*) n FROM audit_log WHERE outcome='denied' AND (asset_id IN ({q}) OR asset_id IS NULL)", comps).fetchone()["n"]
        notes = c.execute(f"SELECT COUNT(*) n FROM audit_log WHERE action='extraction_note' AND asset_id IN ({q})", comps).fetchone()["n"]
        starts = c.execute(f"SELECT detail FROM audit_log WHERE action='read_started' AND asset_id IN ({q}) ORDER BY seq DESC LIMIT 1", comps).fetchone()
        names = {u["user_id"]: u["name"] for u in c.execute("SELECT user_id, name FROM users").fetchall()}

    by_source = {s["key"]: {"queries": 0, "empty": 0, "refused": 0} for s in SOURCES}
    for r in checks:
        b = by_source.setdefault(r["check_type"], {"queries": 0, "empty": 0, "refused": 0})
        b["queries"] += r["n"]
        if r["status"] == "no_records":
            b["empty"] += r["n"]
        elif r["status"] in ("denied", "error"):
            b["refused"] += r["n"]
    chosen = sum(b["queries"] for b in by_source.values())
    skipped = dropped = downgraded = 0
    for f in finds:
        skipped += len((json.loads(f["checks_selected"] or "{}")).get("not_selected") or [])
        for n in json.loads(f["guardrail_notes"] or "[]"):
            if "dropped citation" in n:
                dropped += 1
            elif "without tool evidence" in n:
                downgraded += 1
    flags = [f for f in finds if f["is_flag"] and f["run_id"] in standing]
    flag_ids = {f["finding_id"] for f in flags}
    ruled = {r["finding_id"]: r for r in rulings if r["finding_id"] in flag_ids}
    by_dec = {}
    for r in ruled.values():
        by_dec[r["decision"]] = by_dec.get(r["decision"], 0) + 1
    by_status = {}
    for f in finds:
        if f["run_id"] in standing:
            by_status[f["status"]] = by_status.get(f["status"], 0) + 1
    actors = {}
    for r in logged:
        actors[r["actor"]] = actors.get(r["actor"], 0) + r["n"]
    last_ai = None
    if starts:
        try:
            last_ai = json.loads(starts["detail"]).get("ai")
        except ValueError:
            last_ai = None

    out["measured"] = {
        "basis": basis,
        "reads": {"ai": sum(1 for r in runs if r["mode"] in AI_MODES), "rules_only": sum(1 for r in runs if r["mode"] not in AI_MODES),
                  "by_mode": {m: sum(1 for r in runs if r["mode"] == m) for m in sorted({r["mode"] for r in runs})},
                  "identity_by_mode": {m: agent_identity(m) for m in sorted({r["mode"] for r in runs})},
                  "last_recorded_identity": last_ai},
        "claims": n_claims, "possible_checks": n_claims * len(SOURCES), "checks_chosen": chosen, "checks_skipped": skipped,
        "by_source": by_source, "by_status": by_status,
        "caught": {"dropped_citations": dropped, "downgraded_flags": downgraded, "extraction_notes": notes},
        "flags": {"raised": len(flags), "ruled": len(ruled), "open": len(flags) - len(ruled), "by_decision": by_dec,
                  "not_upheld": by_dec.get("dismissed", 0) + by_dec.get("further_validation", 0)},
        "second_review": {r["verdict"]: r["n"] for r in signs},
        "logged": {"queries": sum(actors.values()),
                   "collection": sum(r["n"] for r in logged if r["action"].startswith("collection:")),
                   "actors": [{"user_id": k, "name": names.get(k, k), "n": v} for k, v in sorted(actors.items(), key=lambda kv: -kv[1])],
                   "denied": denied},
    }
    return out
