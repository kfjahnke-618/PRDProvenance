"""Document ingestion (PRD M1, 5.1, 6.1).

Ops Cables and FIRs are stored verbatim with physical line numbers so every
later flag can be traced back to the exact sentence (Guardrail 2)."""
import json
import re
import uuid

from . import access, audit
from .db import app_tx

DOC_TYPES = ("OPS_CABLE", "FIR")


def parse_header(text: str) -> dict:
    hdr = {}
    for line in text.splitlines():
        if not line.strip():
            break
        m = re.match(r"^([A-Z][A-Z /]+):\s*(.*)$", line.strip())
        if m:
            hdr[m.group(1).strip()] = m.group(2).strip()
    return hdr


def paragraph_of(line_text: str):
    m = re.match(r"^\s*(\d+)\.\s", line_text)
    return int(m.group(1)) if m else None


def ingest_package(user: dict, package_id: str, asset_id: str, meeting_date: str | None,
                   docs: list[tuple[str, str, str]]) -> str:
    """docs: list of (filename, doc_type, raw_text)."""
    access.require_recruited_asset(user, asset_id)
    access.require(user, "upload", asset_id)
    if not docs:
        raise ValueError("A package needs at least one document.")
    with app_tx() as c:
        if c.execute("SELECT 1 FROM packages WHERE package_id=?", (package_id,)).fetchone():
            raise ValueError(f"Package {package_id} already exists. Original records cannot be overwritten.")
    stored = []
    for filename, doc_type, raw in docs:
        if doc_type not in DOC_TYPES:
            raise ValueError(f"Unknown document type {doc_type}")
        hdr = parse_header(raw)
        if hdr.get("ASSET") and hdr["ASSET"] != asset_id:
            raise ValueError(f"{filename}: header names asset {hdr['ASSET']}, package is for {asset_id}.")
        stored.append((filename, doc_type, raw, hdr))
    with app_tx() as c:
        c.execute("INSERT INTO packages (package_id, asset_id, meeting_date, uploaded_by) VALUES (?,?,?,?)",
                  (package_id, asset_id, meeting_date, user["user_id"]))
        for filename, doc_type, raw, hdr in stored:
            doc_id = f"DOC-{uuid.uuid4().hex[:8]}"
            c.execute("INSERT INTO documents (doc_id, package_id, doc_type, filename, doc_ref, doc_date, asset_id, raw_text)"
                      " VALUES (?,?,?,?,?,?,?,?)",
                      (doc_id, package_id, doc_type, filename, hdr.get("CABLE") or hdr.get("REPORT"),
                       hdr.get("DATE"), asset_id, raw))
            c.executemany("INSERT INTO document_lines (doc_id, line_no, text) VALUES (?,?,?)",
                          [(doc_id, i, t) for i, t in enumerate(raw.splitlines(), start=1)])
    audit.log(user["user_id"], "upload_package", {"package_id": package_id, "documents": [s[0] for s in stored]},
              asset_id=asset_id, target=package_id)
    return package_id


def load_package_dir(user: dict, path) -> str:
    from pathlib import Path
    path = Path(path)
    man = json.loads((path / "manifest.json").read_text())
    docs = [(d["file"], d["doc_type"], (path / d["file"]).read_text()) for d in man["documents"]]
    return ingest_package(user, man["package_id"], man["asset_id"], man.get("meeting_date"), docs)


def package_documents(package_id: str):
    with app_tx() as c:
        docs = c.execute("SELECT * FROM documents WHERE package_id=? ORDER BY doc_type DESC, filename", (package_id,)).fetchall()
        for d in docs:
            d["lines"] = c.execute("SELECT line_no, text FROM document_lines WHERE doc_id=? ORDER BY line_no",
                                   (d["doc_id"],)).fetchall()
            d["header"] = parse_header(d["raw_text"])
    return docs
