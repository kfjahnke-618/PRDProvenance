"""SQLite storage.

Two databases, deliberately separate (Guardrail 6, PRD 5.6):

* holdings.db - the synthetic stand-in for classified holdings (location records,
  prior reporting, cross-source reporting, CI surveillance, press corpus). The
  agent's tools open it with SQLite's ``mode=ro`` URI, so a write is impossible
  at the driver level, not just by convention.
* aavs.db - what the system itself produces: ingested documents (immutable once
  written, enforced by triggers), extracted claims, check results, findings,
  human dispositions and the append-only audit log.
"""
import json
import sqlite3
from pathlib import Path
from contextlib import contextmanager

from . import config

APP_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    user_id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL,
    compartments TEXT NOT NULL            -- JSON list of asset_ids
);
CREATE TABLE IF NOT EXISTS assets (
    asset_id TEXT PRIMARY KEY, cryptonym TEXT, cover_position TEXT
);
CREATE TABLE IF NOT EXISTS packages (
    package_id TEXT PRIMARY KEY, asset_id TEXT NOT NULL, meeting_date TEXT,
    uploaded_by TEXT NOT NULL, uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS documents (
    doc_id TEXT PRIMARY KEY, package_id TEXT NOT NULL, doc_type TEXT NOT NULL,  -- OPS_CABLE | FIR
    filename TEXT, doc_ref TEXT, doc_date TEXT, asset_id TEXT NOT NULL, raw_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS document_lines (
    doc_id TEXT NOT NULL, line_no INTEGER NOT NULL, text TEXT NOT NULL,
    PRIMARY KEY (doc_id, line_no)
);
CREATE TABLE IF NOT EXISTS runs (
    run_id TEXT PRIMARY KEY, package_id TEXT NOT NULL, started_by TEXT NOT NULL,
    mode TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT, duration_s REAL, error TEXT
);
CREATE TABLE IF NOT EXISTS claims (
    claim_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, package_id TEXT NOT NULL, asset_id TEXT NOT NULL,
    doc_id TEXT NOT NULL, line_no INTEGER NOT NULL, claim_type TEXT NOT NULL,  -- behavioral | informational
    text TEXT NOT NULL, source_passage TEXT NOT NULL, claim_date TEXT,
    window_start TEXT, window_end TEXT, places TEXT, topic TEXT,
    needs_clarification INTEGER NOT NULL DEFAULT 0, clarification_reason TEXT, extraction_notes TEXT
);
CREATE TABLE IF NOT EXISTS check_results (
    result_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, claim_id TEXT NOT NULL,
    check_type TEXT NOT NULL, reason TEXT NOT NULL, params TEXT NOT NULL,
    status TEXT NOT NULL,                  -- ok | no_records | error | denied
    records TEXT NOT NULL,                 -- JSON list of evidence records (each has record_id)
    signals TEXT NOT NULL,                 -- JSON list of deterministic tool signals
    error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS findings (
    finding_id TEXT PRIMARY KEY, run_id TEXT NOT NULL, claim_id TEXT NOT NULL,
    status TEXT NOT NULL,                  -- DISCREPANCY | SIGNIFICANT_MATCH | CORROBORATED | UNCHECKED | NEEDS_CLARIFICATION
    is_flag INTEGER NOT NULL, summary TEXT NOT NULL, evidence TEXT NOT NULL,  -- JSON [{result_id, record_id, excerpt}]
    checks_selected TEXT NOT NULL, checks_not_completed TEXT NOT NULL,
    uncertainties TEXT NOT NULL, guardrail_notes TEXT NOT NULL,
    alternatives TEXT NOT NULL DEFAULT '[]',   -- PROTOTYPE (ICD 203): other explanations the officer should weigh
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS dispositions (
    disposition_id INTEGER PRIMARY KEY AUTOINCREMENT, finding_id TEXT NOT NULL,
    decision TEXT NOT NULL,                -- confirmed | dismissed | further_validation
    rationale TEXT NOT NULL, release_to TEXT NOT NULL,  -- JSON list of roles
    decided_by TEXT NOT NULL, decided_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL DEFAULT (datetime('now')),
    actor TEXT NOT NULL, action TEXT NOT NULL, asset_id TEXT, target TEXT,
    detail TEXT NOT NULL, outcome TEXT NOT NULL
);

-- Original records are immutable (Guardrail 6) and the audit log is append-only (Guardrail 4).
CREATE TRIGGER IF NOT EXISTS documents_no_update BEFORE UPDATE ON documents
BEGIN SELECT RAISE(ABORT, 'original documents are read-only'); END;
CREATE TRIGGER IF NOT EXISTS documents_no_delete BEFORE DELETE ON documents
BEGIN SELECT RAISE(ABORT, 'original documents are read-only'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_update BEFORE UPDATE ON document_lines
BEGIN SELECT RAISE(ABORT, 'original documents are read-only'); END;
CREATE TRIGGER IF NOT EXISTS lines_no_delete BEFORE DELETE ON document_lines
BEGIN SELECT RAISE(ABORT, 'original documents are read-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_update BEFORE UPDATE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS audit_no_delete BEFORE DELETE ON audit_log
BEGIN SELECT RAISE(ABORT, 'audit log is append-only'); END;
CREATE TRIGGER IF NOT EXISTS dispositions_no_update BEFORE UPDATE ON dispositions
BEGIN SELECT RAISE(ABORT, 'dispositions are append-only; record a new one'); END;
-- PROTOTYPE: two-way follow-ups between the station and the field, append-only like rulings.
CREATE TABLE IF NOT EXISTS followups (
    followup_id INTEGER PRIMARY KEY AUTOINCREMENT, subject_type TEXT NOT NULL,  -- finding | package
    subject_id TEXT NOT NULL, asset_id TEXT NOT NULL, kind TEXT NOT NULL,         -- message | resolved | reopened
    body TEXT NOT NULL DEFAULT '', author TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS followups_no_update BEFORE UPDATE ON followups
BEGIN SELECT RAISE(ABORT, 'follow-ups are append-only'); END;
CREATE TRIGGER IF NOT EXISTS followups_no_delete BEFORE DELETE ON followups
BEGIN SELECT RAISE(ABORT, 'follow-ups are append-only'); END;
-- PROTOTYPE (red team, rubber stamp): a second officer reviews every dismissed flag. Append-only.
CREATE TABLE IF NOT EXISTS countersigns (
    countersign_id INTEGER PRIMARY KEY AUTOINCREMENT, finding_id TEXT NOT NULL, disposition_id INTEGER NOT NULL,
    verdict TEXT NOT NULL,                 -- agree | return
    note TEXT NOT NULL DEFAULT '', signed_by TEXT NOT NULL, signed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS countersigns_no_update BEFORE UPDATE ON countersigns
BEGIN SELECT RAISE(ABORT, 'countersignatures are append-only'); END;
CREATE TRIGGER IF NOT EXISTS countersigns_no_delete BEFORE DELETE ON countersigns
BEGIN SELECT RAISE(ABORT, 'countersignatures are append-only'); END;
-- PROTOTYPE: "Ask AAVS" questions and answers, append-only.
CREATE TABLE IF NOT EXISTS asks (
    ask_id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, claim_id TEXT NOT NULL, asset_id TEXT NOT NULL,
    question TEXT NOT NULL, answer TEXT NOT NULL, checks TEXT NOT NULL DEFAULT '[]', asked_by TEXT NOT NULL,
    asked_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pictures (
    id INTEGER PRIMARY KEY AUTOINCREMENT, run_id TEXT NOT NULL, mode TEXT NOT NULL, body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TRIGGER IF NOT EXISTS pictures_no_update BEFORE UPDATE ON pictures BEGIN SELECT RAISE(ABORT, 'pictures are append-only'); END;
CREATE TRIGGER IF NOT EXISTS pictures_no_delete BEFORE DELETE ON pictures BEGIN SELECT RAISE(ABORT, 'pictures are append-only'); END;
CREATE TRIGGER IF NOT EXISTS asks_no_update BEFORE UPDATE ON asks BEGIN SELECT RAISE(ABORT, 'asks are append-only'); END;
CREATE TRIGGER IF NOT EXISTS asks_no_delete BEFORE DELETE ON asks BEGIN SELECT RAISE(ABORT, 'asks are append-only'); END;
"""

HOLDINGS_SCHEMA = """
CREATE TABLE assets (asset_id TEXT PRIMARY KEY, cryptonym TEXT, cover_position TEXT, station TEXT, recruited TEXT);
CREATE TABLE devices (device_id TEXT PRIMARY KEY, asset_id TEXT, owner_type TEXT NOT NULL, description TEXT);
CREATE TABLE places (place_id TEXT PRIMARY KEY, name TEXT, aliases TEXT, lat REAL, lon REAL);
CREATE TABLE location_pings (ping_id TEXT PRIMARY KEY, device_id TEXT, ts TEXT, lat REAL, lon REAL, source TEXT);
CREATE INDEX pings_dev_ts ON location_pings(device_id, ts);
CREATE TABLE prior_reporting (record_id TEXT PRIMARY KEY, asset_id TEXT, date TEXT, doc_ref TEXT, topic TEXT, text TEXT);
CREATE TABLE cross_source_reporting (record_id TEXT PRIMARY KEY, source_id TEXT, source_desc TEXT, date TEXT,
    report_ref TEXT, topic TEXT, text TEXT, sub_source TEXT);
CREATE TABLE ci_surveillance (record_id TEXT PRIMARY KEY, asset_id TEXT, date TEXT, start TEXT, "end" TEXT,
    location TEXT, observation TEXT);
CREATE TABLE press_corpus (article_id TEXT PRIMARY KEY, outlet TEXT, language TEXT, published TEXT, url TEXT,
    title TEXT, snippet TEXT);
CREATE TABLE transit_taps (record_id TEXT PRIMARY KEY, asset_id TEXT, card_id TEXT, ts TEXT, stop TEXT, line TEXT,
    lat REAL, lon REAL);
CREATE INDEX transit_asset_ts ON transit_taps(asset_id, ts);
CREATE TABLE imagery (record_id TEXT PRIMARY KEY, date TEXT, ts TEXT, site TEXT, lat REAL, lon REAL, sensor TEXT,
    observation TEXT);
"""


def _dict_factory(cursor, row):
    return {d[0]: row[i] for i, d in enumerate(cursor.description)}


def app_conn() -> sqlite3.Connection:
    config.INSTANCE_DIR.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(config.APP_DB, timeout=30)
    conn.row_factory = _dict_factory
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def holdings_conn_readonly() -> sqlite3.Connection:
    """The ONLY way agent tools reach holdings. ``mode=ro`` makes writes fail."""
    uri = f"file:{config.HOLDINGS_DB}?mode=ro"
    conn = sqlite3.connect(uri, uri=True, timeout=30)
    conn.row_factory = _dict_factory
    return conn


@contextmanager
def app_tx():
    conn = app_conn()
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def init_app_db():
    with app_tx() as c:
        c.executescript(APP_SCHEMA)


HOLDINGS_LISTS = {   # list name -> id field
    "assets": "asset_id", "devices": "device_id", "places": "place_id", "location_pings": "ping_id",
    "prior_reporting": "record_id", "cross_source_reporting": "record_id", "ci_surveillance": "record_id",
    "transit_taps": "record_id", "imagery": "record_id", "users": "user_id",
}


def merge_holdings(h: dict, p: dict, extra: dict) -> list[str]:
    """Add a seeder's extra records (blind test) to the base holdings. Returns problems found."""
    problems = []
    for name, idf in HOLDINGS_LISTS.items():
        have = {r[idf] for r in h.get(name, [])}
        for r in extra.get(name, []):
            if r.get(idf) in have:
                problems.append(f"{name}: duplicate id {r.get(idf)}")
                continue
            have.add(r.get(idf))
            h.setdefault(name, []).append(r)
    have = {a["article_id"] for a in p["articles"]}
    for a in extra.get("press_articles", []):
        if a.get("article_id") in have:
            problems.append(f"press_articles: duplicate id {a.get('article_id')}")
            continue
        have.add(a.get("article_id"))
        p["articles"].append(a)
    unknown = set(extra) - set(HOLDINGS_LISTS) - {"press_articles", "_note"}
    if unknown:
        problems.append(f"unknown sections ignored: {', '.join(sorted(unknown))}")
    return problems


def build_holdings(holdings_json, press_json, extra_json=None):
    """(Re)build the synthetic holdings database from the JSON source files, plus an optional
    overlay of extra records supplied by the blind-test seeder."""
    config.INSTANCE_DIR.mkdir(parents=True, exist_ok=True)
    if config.HOLDINGS_DB.exists():
        config.HOLDINGS_DB.unlink()
    h = json.loads(holdings_json.read_text())
    p = json.loads(press_json.read_text())
    if extra_json:
        problems = merge_holdings(h, p, json.loads(Path(extra_json).read_text()))
        if any("duplicate" in x for x in problems):
            raise ValueError("Holdings overlay has duplicate ids: " + "; ".join(problems))
    conn = sqlite3.connect(config.HOLDINGS_DB)
    conn.executescript(HOLDINGS_SCHEMA)
    ins = lambda t, rows, cols: conn.executemany(  # noqa: E731
        f"INSERT INTO {t} ({','.join(chr(34)+c+chr(34) for c in cols)}) VALUES ({','.join('?'*len(cols))})",
        [[(json.dumps(r[c]) if isinstance(r.get(c), list) else r.get(c)) for c in cols] for r in rows])
    ins("assets", h["assets"], ["asset_id", "cryptonym", "cover_position", "station", "recruited"])
    ins("devices", h["devices"], ["device_id", "asset_id", "owner_type", "description"])
    ins("places", h["places"], ["place_id", "name", "aliases", "lat", "lon"])
    ins("location_pings", h["location_pings"], ["ping_id", "device_id", "ts", "lat", "lon", "source"])
    ins("prior_reporting", h["prior_reporting"], ["record_id", "asset_id", "date", "doc_ref", "topic", "text"])
    ins("cross_source_reporting", h["cross_source_reporting"],
        ["record_id", "source_id", "source_desc", "date", "report_ref", "topic", "text", "sub_source"])
    ins("ci_surveillance", h["ci_surveillance"], ["record_id", "asset_id", "date", "start", "end", "location", "observation"])
    ins("transit_taps", h.get("transit_taps", []), ["record_id", "asset_id", "card_id", "ts", "stop", "line", "lat", "lon"])
    ins("imagery", h.get("imagery", []), ["record_id", "date", "ts", "site", "lat", "lon", "sensor", "observation"])
    ins("press_corpus", p["articles"], ["article_id", "outlet", "language", "published", "url", "title", "snippet"])
    conn.commit()
    conn.close()
    return h
