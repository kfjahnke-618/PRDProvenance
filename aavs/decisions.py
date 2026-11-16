"""PROTOTYPE - "What AAVS decided": makes the agent's own choices visible, separate from what tools returned and
what code enforced, and compares an AI read with the rules-only read of the same package.

Answers the Week 13 question "agentic vs. scripted": does the model plan, choose tools and decide, or does code
decide and the model write text? Read-only: built from rows the read already wrote. Validation officers only."""
import json
import re

from .db import app_tx

CHECKS = ["location_records", "transit_records", "ci_surveillance", "imagery", "prior_reporting", "cross_source", "open_source"]
FLAGS = {"DISCREPANCY", "SIGNIFICANT_MATCH"}
AI_MODES = {"claude", "claude_code"}


def _short(t, n=150):
    t = " ".join((t or "").split())
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def _hm(ts):
    return (ts or "")[11:16]


def _run(c, run_id):
    return c.execute("SELECT r.*, p.asset_id FROM runs r JOIN packages p ON p.package_id=r.package_id WHERE r.run_id=?", (run_id,)).fetchone()


def _by_line(c, run_id):
    out = {}
    for r in c.execute("SELECT cl.doc_id, d.doc_type, d.doc_ref, cl.line_no, cl.text, f.status, f.summary FROM findings f "
                       "JOIN claims cl ON cl.claim_id=f.claim_id JOIN documents d ON d.doc_id=cl.doc_id "
                       "WHERE f.run_id=? ORDER BY d.doc_type DESC, cl.line_no", (run_id,)):
        out.setdefault((r["doc_id"], r["line_no"]), []).append(r)
    return out


def decisions(run_id):
    with app_tx() as c:
        run = _run(c, run_id)
        if not run:
            raise KeyError(f"No run {run_id}")
        claims = c.execute("SELECT claim_id, line_no, text FROM claims WHERE run_id=?", (run_id,)).fetchall()
        checks = c.execute("SELECT claim_id, check_type, reason, params, status, records FROM check_results WHERE run_id=? ORDER BY created_at, rowid",
                           (run_id,)).fetchall()
        finds = c.execute("SELECT claim_id, status, is_flag, checks_selected, guardrail_notes FROM findings WHERE run_id=?", (run_id,)).fetchall()
        rules_run = c.execute("SELECT run_id, duration_s FROM runs WHERE package_id=? AND mode='offline' AND status='complete' "
                              "ORDER BY started_at DESC, rowid DESC LIMIT 1", (run["package_id"],)).fetchone()
        mine = _by_line(c, run_id)
        theirs = _by_line(c, rules_run["run_id"]) if rules_run else {}
        rules_checks = c.execute("SELECT COUNT(*) n FROM check_results WHERE run_id=?", (rules_run["run_id"],)).fetchone()["n"] if rules_run else None
    ai = run["mode"] in AI_MODES
    line_of = {cl["claim_id"]: cl["line_no"] for cl in claims}

    # 1. Which checks it chose, and why it skipped the rest (the model's own words).
    chosen = {k: 0 for k in CHECKS}
    for r in checks:
        chosen[r["check_type"]] = chosen.get(r["check_type"], 0) + 1
    skipped, skip_reasons, reused = 0, [], 0
    for f in finds:
        sel = json.loads(f["checks_selected"] or "{}")
        ns = sel.get("not_selected") or []
        skipped += len(ns)
        why = sel.get("why") or ""
        if ai and ns and len(why.split()) > 6:
            skip_reasons.append({"line": line_of.get(f["claim_id"]), "skipped": ns, "why": _short(why, 260)})
        if re.search(r"\b(reus|already|instead of|unnecessary|same holdings|C\d\d)\b", why, re.I):
            reused += 1

    # 1b. Retrieval ledger: every query it chose and what came back (record counts by source).
    LABEL = {"location_records": "phone records", "ci_surveillance": "countersurveillance logs", "prior_reporting": "earlier reports by the asset",
             "cross_source": "other sources' reports", "open_source": "press articles", "transit_records": "transit card taps",
             "imagery": "imagery reports"}
    ledger_src = {k: {"queries": 0, "records": 0, "label": LABEL[k]} for k in CHECKS}
    ledger_rows = []
    for r in checks:
        recs = json.loads(r["records"] or "[]")
        src = ledger_src.setdefault(r["check_type"], {"queries": 0, "records": 0, "label": r["check_type"]})
        src["queries"] += 1
        src["records"] += len(recs)
        ledger_rows.append({"line": line_of.get(r["claim_id"]), "check": r["check_type"], "status": r["status"], "n": len(recs),
                            "ids": [x.get("record_id") for x in recs][:6], "why": _short(r["reason"], 140)})

    # 2. Parameters it set itself.
    params = []
    for r in checks:
        p = json.loads(r["params"] or "{}")
        line = line_of.get(r["claim_id"])
        if r["check_type"] == "location_records" and p.get("start"):
            cdl = p.get("claimed_device_location") or {}
            what = f"phone records {_hm(p['start'])}–{_hm(p['end'])}"
            if cdl.get("place"):
                what += f", testing “at {cdl['place']}”"
            if p.get("claimed_route"):
                what += f", testing the route {' → '.join(p['claimed_route'])}"
            params.append({"line": line, "check": r["check_type"], "text": what})
        elif r["check_type"] == "open_source" and p.get("query"):
            params.append({"line": line, "check": r["check_type"], "text": f"press search: “{_short(p['query'], 90)}”",
                           "cs": _short(p.get("query_cs"), 90) if p.get("query_cs") else None})
        elif r["check_type"] == "ci_surveillance" and p.get("start"):
            params.append({"line": line, "check": r["check_type"], "text": f"countersurveillance logs {_hm(p['start'])}–{_hm(p['end'])}"})
        elif r["check_type"] in ("cross_source", "prior_reporting") and (p.get("keywords") or p.get("topic") or p.get("query")):
            params.append({"line": line, "check": r["check_type"], "text": f"searched for “{_short(p.get('keywords') or p.get('topic') or p.get('query'), 90)}”"})

    # 3. Where code overruled the model (guardrail G2 and friends).
    dropped = downgraded = 0
    examples = []
    for f in finds:
        for n in json.loads(f["guardrail_notes"] or "[]"):
            if "dropped citation" in n:
                dropped += 1
            elif "without tool evidence" in n:
                downgraded += 1
                if not any(e["line"] == line_of.get(f["claim_id"]) for e in examples):
                    examples.append({"line": line_of.get(f["claim_id"]), "text": _short(n, 200)})
            else:
                continue

    # 4. The same package read by a fixed script (rules-only mode).
    compare = None
    if ai and rules_run:
        diffs = []
        for line in sorted(set(mine) | set(theirs), key=lambda k: (k[0], k[1])):
            a = {r["status"] for r in mine.get(line, [])}
            b = {r["status"] for r in theirs.get(line, [])}
            if bool(a & FLAGS) != bool(b & FLAGS):
                src = (mine.get(line) or theirs.get(line))[0]
                ai_row = next((r for r in mine.get(line, []) if r["status"] in FLAGS), (mine.get(line) or [None])[0])
                diffs.append({"line": line[1], "doc": "Ops cable" if src["doc_type"] == "OPS_CABLE" else f"FIR {src['doc_ref'] or ''}".strip(),
                              "text": _short(src["text"], 120), "ai": sorted(a), "rules": sorted(b),
                              "ai_reason": _short(ai_row["summary"], 240) if ai_row else None})
        splits = []
        for key, rows in mine.items():
            n_rules = len(theirs.get(key, []))
            if len(rows) > max(1, n_rules):
                splits.append({"line": key[1], "doc": "Ops cable" if rows[0]["doc_type"] == "OPS_CABLE" else f"FIR {rows[0]['doc_ref'] or ''}".strip(),
                               "rules_n": n_rules, "parts": [{"text": _short(r["text"], 100), "status": r["status"]} for r in rows]})
        compare = {"rules_run": rules_run["run_id"], "rules_checks": rules_checks, "splits": splits[:5], "splits_total": len(splits),
                   "rules_flags": sum(1 for rs in theirs.values() for r in rs if r["status"] in FLAGS),
                   "ai_flags": sum(1 for rs in mine.values() for r in rs if r["status"] in FLAGS),
                   "rules_claims": sum(len(v) for v in theirs.values()), "diffs": diffs}

    return {"run_id": run_id, "mode": run["mode"], "ai": ai, "asset_id": run["asset_id"], "claims": len(claims),
            "possible": len(claims) * len(CHECKS), "chosen": sum(chosen.values()), "chosen_by_type": chosen,
            "skipped": skipped, "skip_reasons": skip_reasons[:4], "reused": reused, "params": params[:10],
            "params_total": len(params),
            "ledger": {"by_source": ledger_src, "total_records": sum(v["records"] for v in ledger_src.values()),
                       "total_queries": len(checks), "rows": ledger_rows},
            "overruled": {"dropped_citations": dropped, "downgraded_flags": downgraded, "examples": examples[:3]},
            "compare": compare}
