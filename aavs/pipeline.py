"""End-to-end validation read: ingest -> extract -> plan/check -> packet (PRD 5, Fig. 1)."""
import json
import time
import uuid

from . import access, audit, config, llm
from .agent import make_planner
from .db import app_tx, holdings_conn_readonly
from .extract import claude_extract, offline_extract, validate_against_document
from .ingest import package_documents
from .packet import finalize


def new_run_id() -> str:
    return f"RUN-{uuid.uuid4().hex[:8]}"


def run_validation(user: dict, package_id: str, mode: str | None = None, run_id: str | None = None) -> str:
    with app_tx() as c:
        pkg = c.execute("SELECT * FROM packages WHERE package_id=?", (package_id,)).fetchone()
    if not pkg:
        raise ValueError(f"No package {package_id}")
    access.require(user, "run_validation", pkg["asset_id"])
    mode = mode or config.resolve_agent_mode()
    run_id = run_id or new_run_id()
    t0 = time.time()
    with app_tx() as c:
        c.execute("INSERT INTO runs (run_id, package_id, started_by, mode, status) VALUES (?,?,?,?,?)",
                  (run_id, package_id, user["user_id"], mode, "running"))
    audit.log(user["user_id"], "run_start", {"run_id": run_id, "mode": mode}, asset_id=pkg["asset_id"], target=package_id)
    read = config.READ_MODE if mode in ("claude", "claude_code") else "offline"
    timing = {"read": read}
    try:
        claims = []
        docs = package_documents(package_id)
        t_ex = time.time()

        def _extract(doc):
            return claude_extract(doc, backend=mode) if mode in ("claude", "claude_code") else offline_extract(doc)
        if read == "parallel" and len(docs) > 1:      # every document at once; claim order is kept
            from concurrent.futures import ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=len(docs), thread_name_prefix="aavs-extract") as pool:
                extracted = list(pool.map(_extract, docs))
        else:
            extracted = [_extract(d) for d in docs]
        timing["extract_s"] = round(time.time() - t_ex, 1)
        for doc, raw in zip(docs, extracted):
            kept, notes = validate_against_document(doc, raw)
            for n in notes:
                audit.log(user["user_id"], "extraction_note", n, asset_id=pkg["asset_id"], target=doc["doc_id"])
            hdr = doc["header"]
            claim_date = hdr.get("MEETING DATE") or hdr.get("DATE OF INFORMATION") or hdr.get("DATE") or pkg["meeting_date"]
            for k in kept:
                claims.append(dict(k, doc_id=doc["doc_id"], doc_ref=doc["doc_ref"], claim_date=claim_date))
        with app_tx() as c:
            for i, k in enumerate(claims, start=1):
                k["claim_id"] = f"{run_id}-C{i:02d}"
                k["asset_id"] = pkg["asset_id"]
                k["places"] = json.dumps(k.get("places") or [], ensure_ascii=False)
                k["needs_clarification"] = int(bool(k.get("needs_clarification")))
                c.execute("INSERT INTO claims (claim_id, run_id, package_id, asset_id, doc_id, line_no, claim_type, text,"
                          " source_passage, claim_date, window_start, window_end, places, topic, needs_clarification,"
                          " clarification_reason, extraction_notes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                          (k["claim_id"], run_id, package_id, pkg["asset_id"], k["doc_id"], k["line_no"], k["claim_type"],
                           k["text"], k["source_passage"], k["claim_date"], k.get("window_start"), k.get("window_end"),
                           k["places"], k.get("topic"), k["needs_clarification"], k.get("clarification_reason"),
                           k.get("notes") or None))
        audit.log(user["user_id"], "claims_extracted", {"run_id": run_id, "count": len(claims)},
                  asset_id=pkg["asset_id"], target=package_id)

        with holdings_conn_readonly() as h:
            asset = h.execute("SELECT asset_id, cryptonym, cover_position FROM assets WHERE asset_id=?",
                              (pkg["asset_id"],)).fetchone()
        t_chk = time.time()
        if read == "parallel":
            from .specialists import run_parallel
            proposals, sp_timing = run_parallel(mode, run_id, user["user_id"], claims, asset)
            timing.update(sp_timing)
        else:
            proposals = make_planner(mode, run_id, user["user_id"], claims, asset).run()
        for k in claims:
            finalize(run_id, k, proposals.get(k["claim_id"]), mode)
        timing["check_s"] = round(time.time() - t_chk, 1)
        status, err = "complete", None
        # Parallel read: the findings are ready now. The officer can start; the big picture follows (it never changes a finding).
        if read != "parallel":
            _picture(run_id, user["user_id"], mode, timing)
    except llm.LLMError as e:
        status, err = "failed", str(e)
    except Exception as e:  # keep a record; a failed run never produces a clean packet
        status, err = "failed", f"{type(e).__name__}: {e}"
    dur = round(time.time() - t0, 2)
    with app_tx() as c:
        c.execute("UPDATE runs SET status=?, finished_at=datetime('now'), duration_s=?, error=? WHERE run_id=?",
                  (status, dur, err, run_id))
    audit.log(user["user_id"], "run_end", {"run_id": run_id, "status": status, "duration_s": dur, "error": err, "timing": timing},
              outcome="ok" if status == "complete" else "error", asset_id=pkg["asset_id"], target=package_id)
    if status == "complete" and read == "parallel":
        _picture(run_id, user["user_id"], mode, timing)
        audit.log(user["user_id"], "picture_ready", {"run_id": run_id, "picture_s": timing["picture_s"],
                                                     "total_s": round(time.time() - t0, 2)}, asset_id=pkg["asset_id"], target=package_id)
    return run_id


def _picture(run_id, actor, mode, timing):
    """v2: the big picture across claims. Stored separately; never changes a finding (see synthesis.py). Never raises."""
    from .synthesis import build as build_picture
    t = time.time()
    build_picture(run_id, actor, mode)
    timing["picture_s"] = round(time.time() - t, 1)
