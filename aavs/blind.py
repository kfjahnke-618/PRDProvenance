"""Pre-flight checks for the blind-seeded test (PRD section 7).

Run by the seeder (or the testing lead) before scoring, so a typo in a manifest,
a wrong line number in the answer key, or a duplicate record id is caught
before it silently distorts the score. Nothing here reads or reveals anything
to the build team; it only reports on the files it is given.
"""
import copy
import json
import re
from datetime import datetime
from pathlib import Path

from . import config
from .db import merge_holdings
from .ingest import DOC_TYPES, paragraph_of, parse_header

DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _iso(s):
    try:
        datetime.fromisoformat(str(s))
        return True
    except ValueError:
        return False


def _world(extra_path, errors, notes):
    h = json.loads((config.SYNTHETIC_DIR / "holdings.json").read_text())
    p = json.loads((config.SYNTHETIC_DIR / "press_corpus.json").read_text())
    if not extra_path:
        return h, p
    try:
        extra = json.loads(extra_path.read_text())
    except (OSError, ValueError) as e:
        errors.append(f"holdings overlay {extra_path}: cannot read JSON ({e})")
        return h, p
    for prob in merge_holdings(h, p, copy.deepcopy(extra)):
        (errors if "duplicate" in prob else notes).append(f"overlay: {prob}")
    devices = {d["device_id"]: d for d in h["devices"]}
    assets = {a["asset_id"] for a in h["assets"]}
    for d in extra.get("devices", []):
        if d.get("owner_type") == "asset" and d.get("asset_id") not in assets:
            errors.append(f"overlay device {d.get('device_id')}: unknown asset {d.get('asset_id')}")
    for r in extra.get("location_pings", []):
        if r.get("device_id") not in devices:
            errors.append(f"overlay ping {r.get('ping_id')}: unknown device {r.get('device_id')}")
        if not _iso(r.get("ts")):
            errors.append(f"overlay ping {r.get('ping_id')}: ts must be ISO like 2026-11-03T18:20:00")
        if not isinstance(r.get("lat"), (int, float)) or not isinstance(r.get("lon"), (int, float)):
            errors.append(f"overlay ping {r.get('ping_id')}: lat/lon must be numbers")
    for r in extra.get("ci_surveillance", []):
        if not (_iso(r.get("start")) and _iso(r.get("end"))):
            errors.append(f"overlay CI record {r.get('record_id')}: start/end must be ISO datetimes")
        if r.get("asset_id") not in assets:
            errors.append(f"overlay CI record {r.get('record_id')}: unknown asset {r.get('asset_id')}")
    for name in ("prior_reporting", "cross_source_reporting"):
        for r in extra.get(name, []):
            if not DATE.match(str(r.get("date", ""))):
                errors.append(f"overlay {name} {r.get('record_id')}: date must be YYYY-MM-DD")
    for a in extra.get("press_articles", []):
        if not DATE.match(str(a.get("published", ""))):
            errors.append(f"overlay press article {a.get('article_id')}: published must be YYYY-MM-DD")
    return h, p


def check(packages_dir: Path, key_path: Path | None = None, extra_path: Path | None = None,
          write_lines: bool = False) -> tuple[bool, str]:
    errors, warnings, notes = [], [], []
    h, _p = _world(extra_path, errors, notes)
    assets = {a["asset_id"] for a in h["assets"]}
    devices_by_asset = {}
    for d in h["devices"]:
        devices_by_asset.setdefault(d.get("asset_id"), set()).add(d["device_id"])

    pkgs = {}
    if not packages_dir.is_dir():
        return False, f"ERROR: {packages_dir} is not a folder"
    for d in sorted(x for x in packages_dir.iterdir() if x.is_dir()):
        man_path = d / "manifest.json"
        if not man_path.exists():
            warnings.append(f"{d.name}: no manifest.json, folder ignored")
            continue
        try:
            man = json.loads(man_path.read_text())
        except ValueError as e:
            errors.append(f"{d.name}/manifest.json: invalid JSON ({e})")
            continue
        pid = man.get("package_id")
        where = f"{d.name} ({pid})"
        for f in ("package_id", "asset_id", "meeting_date", "documents"):
            if f not in man:
                errors.append(f"{where}: manifest missing '{f}'")
        if pid in pkgs:
            errors.append(f"{where}: package_id used twice")
        if man.get("asset_id") not in assets:
            errors.append(f"{where}: asset {man.get('asset_id')} is not a recruited Station asset (see holdings 'assets')")
        if man.get("meeting_date") and not DATE.match(man["meeting_date"]):
            errors.append(f"{where}: meeting_date must be YYYY-MM-DD")
        docs = {}
        for doc in man.get("documents", []):
            fn, dt = doc.get("file"), doc.get("doc_type")
            if dt not in DOC_TYPES:
                errors.append(f"{where}: {fn} doc_type must be one of {DOC_TYPES}")
            fp = d / str(fn)
            if not fp.exists():
                errors.append(f"{where}: file {fn} listed in manifest but missing")
                continue
            try:
                text = fp.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                errors.append(f"{where}: {fn} is not UTF-8 text")
                continue
            hdr = parse_header(text)
            if hdr.get("ASSET") and hdr["ASSET"] != man.get("asset_id"):
                errors.append(f"{where}: {fn} header ASSET {hdr['ASSET']} does not match manifest {man.get('asset_id')}")
            if dt == "OPS_CABLE" and hdr.get("MEETING DATE") and hdr["MEETING DATE"] != man.get("meeting_date"):
                errors.append(f"{where}: {fn} MEETING DATE {hdr['MEETING DATE']} does not match manifest {man.get('meeting_date')}")
            if dt == "FIR" and not (hdr.get("DATE OF INFORMATION") or hdr.get("DATE")):
                warnings.append(f"{where}: {fn} has no DATE OF INFORMATION; the who-published-first check needs it")
            lines = text.splitlines()
            if not any(paragraph_of(l) for l in lines):
                warnings.append(f"{where}: {fn} has no numbered paragraphs ('1. ...')")
            docs[fn] = lines
        if not any(doc.get("doc_type") == "OPS_CABLE" for doc in man.get("documents", [])):
            warnings.append(f"{where}: no OPS_CABLE in package")
        # Evidence coverage for the meeting date (informational: thin coverage means 'unchecked', which may be intended).
        md, aid = man.get("meeting_date"), man.get("asset_id")
        if md and aid:
            devs = devices_by_asset.get(aid, set())
            pings = sum(1 for r in h["location_pings"] if r["device_id"] in devs and str(r["ts"]).startswith(md))
            ci = sum(1 for r in h["ci_surveillance"] if r["asset_id"] == aid and str(r["start"]).startswith(md))
            notes.append(f"{where}: evidence on {md} for {aid}: {pings} location ping(s), {ci} CI record(s)")
        if write_lines:
            out = []
            for fn, lines in docs.items():
                out.append(f"===== {fn} =====")
                out += [f"{i:>4}  {t}" for i, t in enumerate(lines, start=1)]
                out.append("")
            (d / "line_numbers.txt").write_text("\n".join(out))
        pkgs[pid] = {"dir": d.name, "docs": docs}

    if key_path:
        try:
            key = json.loads(key_path.read_text())
        except (OSError, ValueError) as e:
            errors.append(f"answer key: cannot read JSON ({e})")
            key = {"packages": {}}
        kp = key.get("packages", {})
        for pid, spec in kp.items():
            if pid not in pkgs:
                errors.append(f"key: package {pid} not found in {packages_dir}")
                continue
            docs = pkgs[pid]["docs"]
            if spec.get("clean") and spec.get("discrepancies"):
                errors.append(f"key {pid}: marked clean but lists discrepancies")
            ids = [x.get("id") for x in spec.get("discrepancies", [])]
            if len(ids) != len(set(ids)):
                errors.append(f"key {pid}: discrepancy ids repeat")
            for kind in ("discrepancies", "unverifiable"):
                for item in spec.get(kind, []):
                    fn, ln = item.get("doc"), item.get("line")
                    label = f"key {pid} {kind} {item.get('id', '')} {fn} line {ln}".replace("  ", " ")
                    if fn not in docs:
                        errors.append(f"{label}: no such document in the package")
                    elif not isinstance(ln, int) or not 1 <= ln <= len(docs[fn]):
                        errors.append(f"{label}: line out of range (1-{len(docs[fn])})")
                    elif not docs[fn][ln - 1].strip():
                        errors.append(f"{label}: that line is blank")
                    elif not paragraph_of(docs[fn][ln - 1]):
                        warnings.append(f"{label}: not a numbered paragraph line — check it is the sentence you mean: "
                                        f"\"{docs[fn][ln - 1].strip()[:70]}\"")
        for pid in pkgs:
            if pid not in kp:
                warnings.append(f"package {pid} is not in the answer key and will not be scored")
        notes.append(f"key: {sum(len(s.get('discrepancies', [])) for s in kp.values())} planted discrepancies, "
                     f"{sum(1 for s in kp.values() if s.get('clean'))} clean package(s), "
                     f"{sum(len(s.get('unverifiable', [])) for s in kp.values())} unverifiable claim(s)")

    out = [f"Checked {len(pkgs)} package(s) in {packages_dir}"]
    out += [f"ERROR    {e}" for e in errors] + [f"WARNING  {w}" for w in warnings] + [f"note     {n}" for n in notes]
    out.append("RESULT: " + ("ready to score" if not errors else f"{len(errors)} error(s) to fix before scoring"))
    if write_lines:
        out.append("Wrote line_numbers.txt into each package folder (use these numbers in the answer key).")
    return not errors, "\n".join(out)
