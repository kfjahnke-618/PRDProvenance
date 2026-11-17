"""PROTOTYPE - AAVS's work log for one read: what it pulled out, which checks it chose and why, what each
check returned, and what it concluded. Built only from rows the read already wrote (claims, check_results,
findings), so the log can be watched live while a read runs and replayed afterwards.

Validation officers only (view_packet): the log names checks, results and record IDs for unruled findings,
which Guardrail 5 keeps from case officers and the CMO. Raw records and coordinates stay in Review."""
import json
from datetime import datetime

from .db import app_tx

KIND = {"location_records": "location records", "open_source": "open-source press", "prior_reporting": "the asset's prior reporting",
        "cross_source": "other Station sources", "ci_surveillance": "CI surveillance logs",
        "transit_records": "transit card records", "imagery": "Station imagery"}


def _secs(a, b):
    try:
        return max(0, int((datetime.fromisoformat(b.replace(" ", "T")[:19]) - datetime.fromisoformat(a.replace(" ", "T")[:19])).total_seconds()))
    except Exception:
        return None


def _short(t, n=110):
    t = " ".join((t or "").split())
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def run_trace(run_id):
    with app_tx() as c:
        run = c.execute("SELECT r.*, p.asset_id FROM runs r JOIN packages p ON p.package_id=r.package_id WHERE r.run_id=?", (run_id,)).fetchone()
        if not run:
            raise KeyError(f"No run {run_id}")
        claims = c.execute("SELECT claim_id, line_no, text, claim_type, needs_clarification FROM claims WHERE run_id=? ORDER BY line_no", (run_id,)).fetchall()
        checks = c.execute("SELECT result_id, claim_id, check_type, reason, status, records, signals, created_at FROM check_results "
                           "WHERE run_id=? ORDER BY created_at, rowid", (run_id,)).fetchall()
        finds = c.execute("SELECT claim_id, status, is_flag, summary, checks_selected, guardrail_notes, created_at FROM findings WHERE run_id=? ORDER BY created_at, rowid",
                          (run_id,)).fetchall()
        docs = c.execute("SELECT COUNT(*) n FROM documents WHERE package_id=?", (run["package_id"],)).fetchone()["n"]
    by_claim = {cl["claim_id"]: cl for cl in claims}
    ai = run["mode"] in ("claude", "claude_code")
    who_ai = "ai" if ai else "rules"
    start = run["started_at"]
    ev = [{"t": 0, "kind": "start", "who": "system", "title": "Read started",
           "text": f"AAVS opened {docs} document{'s' if docs != 1 else ''} filed for this meeting."}]
    if claims:
        ev.append({"t": None, "kind": "claims", "who": who_ai, "title": f"Pulled out {len(claims)} claims",
                   "text": ("AAVS read the documents and split them into separate testable statements, each tied to its line; code then "
                            "checked every claim against the original text." if ai else
                            "Fixed rules took each numbered line that starts with ASSET STATED or carries intelligence as one claim."),
                   "items": [{"line": cl["line_no"], "text": _short(cl["text"], 90), "type": cl["claim_type"],
                              "unclear": bool(cl["needs_clarification"])} for cl in claims]})
    for r in checks:
        cl = by_claim.get(r["claim_id"]) or {}
        sig = json.loads(r["signals"] or "[]")
        n = len(json.loads(r["records"] or "[]"))
        tone = "disc" if any(s.get("severity") == "discrepancy" for s in sig) else "match" if any(s.get("severity") == "match" for s in sig) \
            else "ok" if any(s.get("severity") == "support" for s in sig) else "unc"
        result = sig[0]["text"] if sig else ("No records in the window." if r["status"] == "no_records" else
                                               f"{n} record{'s' if n != 1 else ''} returned." if r["status"] == "ok" else f"Check {r['status']}.")
        ev.append({"t": _secs(start, r["created_at"]), "kind": "check", "who": who_ai, "check": r["check_type"],
                   "title": f"Checked {KIND.get(r['check_type'], r['check_type'])}",
                   "claim": {"line": cl.get("line_no"), "text": _short(cl.get("text"), 90)},
                   "why": _short(r["reason"], 260), "result": _short(result, 220), "tone": tone, "n": n})
    if finds:
        skipped = 0
        for f in finds:
            sel = json.loads(f["checks_selected"] or "{}")
            skipped += len(sel.get("not_selected") or [])
        flags = [f for f in finds if f["is_flag"]]
        counts = {}
        for f in finds:
            counts[f["status"]] = counts.get(f["status"], 0) + 1
        dropped = sum(1 for f in finds for n in json.loads(f["guardrail_notes"] or "[]") if "dropped citation" in n)
        downgraded = sum(1 for f in finds for n in json.loads(f["guardrail_notes"] or "[]") if "without tool evidence" in n)
        if dropped or downgraded:
            parts = ([f"dropped {dropped} citation{'s' if dropped != 1 else ''} to records the check for that claim never returned"] if dropped else []) + \
                    ([f"turned {downgraded} proposed flag{'s' if downgraded != 1 else ''} with no tool evidence into Unchecked"] if downgraded else [])
            ev.append({"t": _secs(start, finds[-1]["created_at"]), "kind": "rule", "who": "rule",
                       "title": "Rules overruled the model", "text": "Code checked every finding against the tool log and " + " and ".join(parts) +
                       ". The model can never raise a flag, or cite a record, on its own say-so."})
        ev.append({"t": _secs(start, finds[-1]["created_at"]), "kind": "decide", "who": who_ai,
                   "title": f"Weighed the results and raised {len(flags)} flag{'s' if len(flags) != 1 else ''}",
                   "text": f"It skipped {skipped} checks that could not test their claim, and wrote one finding per claim with its reasons and alternatives.",
                   "counts": counts,
                   "items": [{"line": (by_claim.get(f["claim_id"]) or {}).get("line_no"), "status": f["status"],
                              "text": _short(f["summary"], 160)} for f in flags]})
    if run["status"] != "running":
        last_t = max([e["t"] for e in ev if e.get("t") is not None] or [0])
        ev.append({"t": max(int(run["duration_s"]), last_t) if run["duration_s"] is not None else None, "kind": "end", "who": "human",
                   "title": "Handed to the Validation / CI Officer" if run["status"] == "complete" else "Read failed",
                   "text": "AAVS stops here. Every flag waits for a person's ruling." if run["status"] == "complete" else (run["error"] or "")})
    return {"run_id": run_id, "mode": run["mode"], "status": run["status"], "asset_id": run["asset_id"],
            "duration_s": run["duration_s"], "claims": len(claims), "checks": len(checks), "events": ev}
