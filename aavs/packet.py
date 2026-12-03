"""Evidence-packet guardrails (PRD M7, 5.4, 8, 9.5).

The planner only *proposes* findings. ``finalize`` decides what reaches the
officer, enforcing in code (not in the prompt):

  G1  no characterization of the asset - forbidden labels are redacted;
  G2  every flag / corroboration must cite records that a tool actually returned
      for that claim in this run; otherwise it is downgraded to UNCHECKED;
  G3  a claim with no successful external check is UNCHECKED, never clean;
      prior reporting alone can never corroborate (PRD 8);
  --  deterministic discrepancy signals from tools are never silently dropped;
  --  failed / denied checks are listed as "not completed".
"""
import json
import re
import uuid

from .db import app_tx
from .tools import CHECK_TYPES, EXTERNAL_CHECKS

FLAG_STATUSES = {"DISCREPANCY", "SIGNIFICANT_MATCH"}

FORBIDDEN = re.compile(
    r"\b(un)?reliab\w*|\bfabricat\w*|\bdouble[- ]agent\w*|\btrustworth\w*|\buntrustworth\w*|\bcompromised\b|"
    r"\bliar\b|\blying\b|\bdeceptive\b|\bhostile[- ]controlled\b|\bgenuine asset\b|\bclean asset\b", re.I)


def _results_for(run_id, claim_id):
    with app_tx() as c:
        rows = c.execute("SELECT * FROM check_results WHERE run_id=? AND claim_id=? ORDER BY created_at",
                         (run_id, claim_id)).fetchall()
    for r in rows:
        r["records"] = json.loads(r["records"])
        r["signals"] = json.loads(r["signals"])
        r["params"] = json.loads(r["params"])
    return rows


def _scrub(text: str, notes: list) -> str:
    if FORBIDDEN.search(text or ""):
        notes.append("G1: characterization of the asset removed from agent text; only the officer rules on the asset.")
        return FORBIDDEN.sub("[characterization removed]", text)
    return text


# PROTOTYPE (ICD 203): built-in alternative explanations per tool signal, so every flag carries some even in offline mode.
ALTERNATIVES = {
    "device_away_from_claimed_location": ["The phone may have been lent to, or carried by, someone else.",
                                          "The asset may have misremembered taking the phone; a mistaken account is not necessarily a lie.",
                                          "Location records can be imprecise in dense areas; check the distance against the 200 m radius."],
    "device_followed_claimed_route": ["The asset may carry the phone out of habit: a tradecraft lapse rather than deception."],
    "device_present_at_meeting_site": ["The device may belong to the asset's household and have been carried by someone else."],
    "surveillance_observed": ["The asset may genuinely not have noticed the surveillance.",
                              "The countersurveillance team may have misidentified an ordinary pedestrian."],
    "published_before_report": ["The asset may have learned it independently and the press simply reported it first.",
                                "A hostile service may have leaked it to the press to make the asset look copied (PRD 8)."],
    "names_differ": ["The press may have the names wrong, or the list may have changed after the asset heard it."],
    "possible_common_sourcing": ["Both sources may have heard the same genuine rumor inside the embassy."],
    "card_used_elsewhere": ["Someone else may have used the asset's transit card.", "The asset may have misremembered the stop."],
    "imagery_shows_no_activity": ["The activity may have happened outside the imagery's time or field of view."],
}
CHECK_ALTERNATIVES = {
    "prior_reporting": ["The asset's position may really have changed (a promotion is plausible); confirm through another source.",
                        "Earlier statements may have understated access out of caution."],
    "cross_source": ["The other source may be wrong or out of date; check its date and sub-source."],
}
CLASSIFICATION = {"banner": "UNCLASSIFIED // SYNTHETIC DATA - TRAINING AND DEMONSTRATION USE ONLY",
                  "portion_marking": "(U) applies to every text field in this packet",
                  "note": "All data is synthetic. A deployment would carry real classification and control markings under ICD 710."}


def _alternatives(results, evidence, status, proposed):
    if status not in FLAG_STATUSES:
        return []
    out = [a for a in proposed if a]
    for r in results:
        for s in r["signals"]:
            out += ALTERNATIVES.get(s["type"], []) if s["severity"] in ("discrepancy", "match") else []
    for k in {e["check"] for e in evidence}:
        out += CHECK_ALTERNATIVES.get(k, [])
    seen, uniq = set(), []
    for a in out:
        if a.lower() not in seen:
            seen.add(a.lower())
            uniq.append(a)
    return uniq[:5]


def cite(e):
    """PROTOTYPE (ICD 206): a standard reference for one cited record."""
    r, k = e.get("record") or {}, e.get("check")
    if k == "location_records":
        return f"SIGINT location record {r.get('record_id')} (synthetic): {r.get('device') or r.get('device_id')}, {str(r.get('ts', ''))[:16].replace('T', ' ')}, near {r.get('nearest_place') or 'unknown place'}. Obtained by an EO 12333 location query inside the claim window; logged as a collection act."
    if k == "ci_surveillance":
        return f"Station countersurveillance report {r.get('record_id')}, {r.get('date')}, {str(r.get('start', ''))[11:16]}-{str(r.get('end', ''))[11:16]}, {r.get('location')}. Station holdings."
    if k == "prior_reporting":
        return f"Asset's prior report {r.get('record_id')}, {r.get('doc_ref')}, dated {r.get('date')}. Station holdings."
    if k == "cross_source":
        return f"{r.get('source_desc') or r.get('source_id')}, report {r.get('report_ref')} ({r.get('record_id')}), dated {r.get('date')}. Station or liaison holdings."
    if k == "transit_records":
        return f"Transit card record {r.get('record_id')} (synthetic): card {r.get('card_id')}, {str(r.get('ts', ''))[:16].replace('T', ' ')}, {r.get('stop')}, line {r.get('line')}. Obtained by a query inside the claim window; logged as a collection act."
    if k == "imagery":
        return f"Station imagery {r.get('record_id')} (synthetic), {r.get('sensor')}, {r.get('date')} {str(r.get('ts') or '')[11:16]}, {r.get('site')}. Station holdings."
    if k == "open_source":
        return f"{r.get('outlet')}, \u201c{r.get('title')}\u201d, published {r.get('published') or 'undated'}, {r.get('url') or ''}. Open source."
    return f"Record {e.get('record_id')} ({k})."


def finalize(run_id: str, claim: dict, proposal: dict | None, mode: str) -> dict:
    notes = []
    results = _results_for(run_id, claim["claim_id"])
    by_id = {r["result_id"]: r for r in results}
    not_completed = [f"{r['check_type']} ({r['status']}): {r['error']}" for r in results if r["status"] in ("error", "denied")]
    selected = [{"result_id": r["result_id"], "check": r["check_type"], "reason": r["reason"], "status": r["status"],
                 "records_returned": len(r["records"])} for r in results]

    if claim["needs_clarification"]:
        status, summary, evidence = "NEEDS_CLARIFICATION", claim["clarification_reason"] or "Ambiguous claim.", []
        uncertainties = ["Referred for human clarification before any check is run."]
    elif proposal is None:
        status, summary, evidence = "UNCHECKED", "AAVS did not complete a finding for this claim.", []
        uncertainties = ["Agent produced no finding; treat as unchecked."]
        notes.append("G3: no finding proposed - recorded as UNCHECKED.")
    else:
        status = proposal["status"]
        summary = _scrub(proposal.get("summary", ""), notes)
        uncertainties = [_scrub(u, notes) for u in proposal.get("uncertainties", [])]
        not_completed += [x for x in proposal.get("checks_not_completed", []) if x not in not_completed]

        # G2: keep only evidence that points at a real record returned for this claim.
        evidence = []
        for e in proposal.get("evidence", []):
            r = by_id.get(e.get("result_id"))
            rec = next((x for x in (r["records"] if r else []) if str(x.get("record_id")) == str(e.get("record_id"))), None)
            if not rec:
                notes.append(f"G2: dropped citation {e.get('result_id')}/{e.get('record_id')} - no such record was returned for this claim.")
                continue
            evidence.append({"result_id": r["result_id"], "check": r["check_type"], "record_id": rec["record_id"],
                             "excerpt": _scrub(e.get("excerpt", ""), notes), "record": rec})

        if status in FLAG_STATUSES | {"CORROBORATED"} and not evidence:
            notes.append(f"G2: agent proposed {status} without tool evidence; shown as UNCHECKED (the model never raises a flag on its own).")
            status = "UNCHECKED"
        if status == "CORROBORATED":
            external = [e for e in evidence if e["check"] in EXTERNAL_CHECKS]
            if not external:
                notes.append("G3: prior reporting alone cannot corroborate a claim; shown as UNCHECKED.")
                status = "UNCHECKED"
            # Near-identical reporting from another source is never corroboration (PRD 8, M6).
            common = {rid for r in results for s in r["signals"] if s["type"] == "possible_common_sourcing" for rid in s["record_ids"]}
            if status == "CORROBORATED" and common & {e["record_id"] for e in evidence}:
                notes.append("M6: corroboration rested on a report in near-identical wording from another source; "
                             "shown as SIGNIFICANT_MATCH (possible common sourcing), not corroboration.")
                status = "SIGNIFICANT_MATCH"
                uncertainties.append("The agreeing source may share a sub-source with the asset, or both may be fed by the same service.")

        # Tool-raised discrepancy signals must surface even if the planner missed them.
        sig_disc = [(r, s) for r in results for s in r["signals"] if s["severity"] == "discrepancy" and s["record_ids"]]
        if sig_disc and status not in ("DISCREPANCY",):
            for r, s in sig_disc:
                rec_by = {str(x.get("record_id")): x for x in r["records"]}
                for rid in s["record_ids"]:
                    if rid in rec_by and not any(e["record_id"] == rid for e in evidence):
                        evidence.append({"result_id": r["result_id"], "check": r["check_type"], "record_id": rid,
                                         "excerpt": s["text"][:300], "record": rec_by[rid]})
            notes.append(f"Tool signal(s) {', '.join(s['type'] for _, s in sig_disc)} reported a discrepancy that the planner "
                         f"had marked {status}; raised as DISCREPANCY for officer review.")
            summary = (summary + " " if summary else "") + " ".join(s["text"] for _, s in sig_disc)
            status = "DISCREPANCY"

        ok_external = [r for r in results if r["check_type"] in EXTERNAL_CHECKS and r["status"] == "ok"]
        if status == "UNCHECKED" and not ok_external:
            uncertainties.append("No external check returned records for this claim.")

    if claim.get("extraction_notes"):
        uncertainties.insert(0, "From the claim itself: " + claim["extraction_notes"])
    alternatives = _alternatives(results, evidence, status,
                                 [_scrub(a, notes) for a in (proposal or {}).get("alternative_explanations", [])])
    if mode == "offline":
        notes.append("Produced by the OFFLINE rule-based planner (no Claude API key); demo mode.")

    finding = {
        "finding_id": f"F-{uuid.uuid4().hex[:8]}", "run_id": run_id, "claim_id": claim["claim_id"], "status": status,
        "is_flag": int(status in FLAG_STATUSES), "summary": summary, "evidence": evidence,
        "checks_selected": {"why": (proposal or {}).get("why_checks_selected", ""), "checks": selected,
                            # Choosing checks is the planner's judgment; show what it left out so the
                            # officer can order more (PRD 5.2, feedback on "objective" compilation).
                            "not_selected": [k for k in CHECK_TYPES if k not in {r["check_type"] for r in results}]},
        "checks_not_completed": not_completed, "uncertainties": uncertainties, "guardrail_notes": notes,
        "alternatives": alternatives,
    }
    with app_tx() as c:
        c.execute("INSERT INTO findings (finding_id, run_id, claim_id, status, is_flag, summary, evidence, checks_selected,"
                  " checks_not_completed, uncertainties, guardrail_notes, alternatives) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                  (finding["finding_id"], run_id, claim["claim_id"], status, finding["is_flag"], summary,
                   json.dumps(evidence, ensure_ascii=False, default=str), json.dumps(finding["checks_selected"], ensure_ascii=False),
                   json.dumps(not_completed, ensure_ascii=False), json.dumps(uncertainties, ensure_ascii=False),
                   json.dumps(notes, ensure_ascii=False), json.dumps(alternatives, ensure_ascii=False)))
    return finding


def load_packet(run_id: str) -> dict:
    """Assemble the full evidence packet for the officer (raw records included)."""
    with app_tx() as c:
        run = c.execute("SELECT * FROM runs WHERE run_id=?", (run_id,)).fetchone()
        claims = c.execute("SELECT cl.*, d.filename, d.doc_type, d.doc_ref FROM claims cl JOIN documents d ON d.doc_id = cl.doc_id "
                           "WHERE cl.run_id=? ORDER BY d.doc_type DESC, cl.line_no", (run_id,)).fetchall()
        findings = {f["claim_id"]: f for f in c.execute("SELECT * FROM findings WHERE run_id=?", (run_id,)).fetchall()}
        disp = c.execute("SELECT * FROM dispositions WHERE finding_id IN (SELECT finding_id FROM findings WHERE run_id=?) "
                         "ORDER BY disposition_id", (run_id,)).fetchall()
        # v2 transparency: each query's inputs and the tool's own mechanical comparisons (signals), for "Show the analysis".
        cres = {r["result_id"]: r for r in c.execute("SELECT result_id, params, signals, created_at FROM check_results WHERE run_id=?", (run_id,)).fetchall()}
    latest = {}
    for d in disp:
        d["release_to"] = json.loads(d["release_to"])
        latest.setdefault(d["finding_id"], []).append(d)
    items = []
    for cl in claims:
        f = findings.get(cl["claim_id"])
        if f:
            for k in ("evidence", "checks_selected", "checks_not_completed", "uncertainties", "guardrail_notes"):
                f[k] = json.loads(f[k])
            f["alternatives"] = json.loads(f.get("alternatives") or "[]")
            seen = set()
            f["sources_cited"] = [{"n": i + 1, "record_id": e["record_id"], "check": e["check"], "reference": cite(e)}
                                  for i, e in enumerate(x for x in f["evidence"] if not (x["record_id"] in seen or seen.add(x["record_id"])))]
            f["dispositions"] = latest.get(f["finding_id"], [])
            for ch in (f["checks_selected"] or {}).get("checks", []) if isinstance(f["checks_selected"], dict) else []:
                r = cres.get(ch.get("result_id"))
                if r:
                    ch["params"] = json.loads(r["params"] or "{}")
                    ch["signals"] = [{k: sg.get(k) for k in ("type", "severity", "text", "record_ids")} for sg in json.loads(r["signals"] or "[]")]
                    ch["at"] = r["created_at"]
        cl["places"] = json.loads(cl["places"] or "[]")
        items.append({"claim": cl, "finding": f})
    order = {"DISCREPANCY": 0, "SIGNIFICANT_MATCH": 1, "NEEDS_CLARIFICATION": 2, "UNCHECKED": 3, "CORROBORATED": 4}
    items.sort(key=lambda i: (order.get(i["finding"]["status"] if i["finding"] else "UNCHECKED", 9),
                              i["claim"]["doc_type"] != "OPS_CABLE", i["claim"]["line_no"]))
    counts = {}
    for i in items:
        s = i["finding"]["status"] if i["finding"] else "UNCHECKED"
        counts[s] = counts.get(s, 0) + 1
    from .command import incomplete_sources
    with app_tx() as c:
        run["incomplete_sources"] = incomplete_sources(c, run_id) if run else []
    return {"classification": CLASSIFICATION, "run": run, "items": items, "counts": counts}
