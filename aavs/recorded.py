"""PROTOTYPE (class demo) - attach the RECORDED AAVS read of the 17 Nov sample packet to a packet just uploaded.

For a short demo the presenter can choose "use the recorded read" instead of waiting 3-4 minutes for a live
read. Honesty rules:
  * It attaches only when the uploaded cable and FIR are word-for-word the sample packet the read was made on.
  * The copied read keeps its original mode, officer and timestamps; every screen then says RECORDED.
  * Attaching it is written to the audit log.
It copies the read's own rows (run, claims, check results, findings, big picture) with fresh IDs; nothing is invented.
"""
import json
import sqlite3
import uuid

from . import audit, config
from .db import app_tx

SNAPSHOT = config.ROOT / "data" / "demo" / "demo_snapshot_with_sample.db"
SAMPLE_PKG = "PKG-2026-1118"


class NotEligible(Exception):
    pass


def _norm(t):
    return "\n".join(l.rstrip() for l in (t or "").replace("\r\n", "\n").strip().split("\n"))


def attach(user, package_id):
    if not SNAPSHOT.exists():
        raise NotEligible("No recorded read is available on this copy.")
    src = sqlite3.connect(f"file:{SNAPSHOT}?mode=ro", uri=True)
    src.row_factory = sqlite3.Row
    q = lambda sql, *a: [dict(r) for r in src.execute(sql, a).fetchall()]
    run = (q("SELECT * FROM runs WHERE package_id=? AND status='complete' ORDER BY started_at LIMIT 1", SAMPLE_PKG) or [None])[0]
    if not run:
        raise NotEligible("No recorded read is available on this copy.")
    sdocs = {d["doc_type"]: d for d in q("SELECT * FROM documents WHERE package_id=?", SAMPLE_PKG)}
    with app_tx() as c:
        p = c.execute("SELECT * FROM packages WHERE package_id=?", (package_id,)).fetchone()
        if not p:
            raise KeyError(f"No package {package_id}")
        docs = {d["doc_type"]: d for d in c.execute("SELECT * FROM documents WHERE package_id=?", (package_id,)).fetchall()}
        if c.execute("SELECT 1 FROM runs WHERE package_id=? AND status IN ('running','complete')", (package_id,)).fetchone():
            raise NotEligible("This packet already has a read.")
    if set(docs) != set(sdocs) or any(_norm(docs[k]["raw_text"]) != _norm(sdocs[k]["raw_text"]) for k in sdocs):
        raise NotEligible("The recorded read was made on the 17 Nov sample packet. This packet's files are different, so run AAVS live.")

    new_run = "RUN-" + uuid.uuid4().hex[:8]
    ids = {run["run_id"]: new_run, SAMPLE_PKG: package_id}
    ids.update({sdocs[k]["doc_id"]: docs[k]["doc_id"] for k in sdocs})
    claims = q("SELECT * FROM claims WHERE run_id=?", run["run_id"])
    findings = q("SELECT * FROM findings WHERE run_id=?", run["run_id"])
    checks = q("SELECT * FROM check_results WHERE run_id=?", run["run_id"])
    pics = q("SELECT * FROM pictures WHERE run_id=?", run["run_id"])
    for f in findings:
        ids[f["finding_id"]] = "F-" + uuid.uuid4().hex[:8]
    for r in checks:
        ids[r["result_id"]] = "R-" + uuid.uuid4().hex[:8]
    # claim IDs embed the run ID, so the run mapping covers them.
    keys = sorted(ids, key=len, reverse=True)

    def remap(v):
        if not isinstance(v, str):
            return v
        for k in keys:
            if k in v:
                v = v.replace(k, ids[k])
        return v

    def put(c, table, row, skip=()):
        row = {k: remap(v) for k, v in row.items() if k not in skip}
        c.execute(f"INSERT INTO {table} ({','.join(row)}) VALUES ({','.join('?' * len(row))})", list(row.values()))

    with app_tx() as c:
        put(c, "runs", run)
        for r in claims:
            put(c, "claims", dict(r, asset_id=p["asset_id"]))
        for r in checks:
            put(c, "check_results", r)
        for r in findings:
            put(c, "findings", r)
        for r in pics:
            put(c, "pictures", r, skip=("id",))
    audit.log(user["user_id"], "demo_recorded_read_attached",
              {"run_id": new_run, "recorded_run": run["run_id"], "recorded_at": run["started_at"], "mode": run["mode"],
               "note": "Class demo: the recorded AAVS read of the identical 17 Nov sample packet, attached instead of a live read."},
              asset_id=p["asset_id"], target=package_id)
    state = {"state": "recorded-attached", "package_id": package_id,
             "short": "the 17 Nov read was recorded Mon 16 Nov, 2:54 am ET on this same packet, not run live",
             "note": f"Recorded read {run['run_id']} (AAVS with Claude, Mon 16 Nov) attached to {package_id} for the class demo. Run AAVS live to replace it."}
    (config.INSTANCE_DIR / "demo_state.json").write_text(json.dumps(state, indent=1))
    return {"run_id": new_run}
