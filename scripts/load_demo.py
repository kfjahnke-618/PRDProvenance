"""PROTOTYPE: load every sample and demo package as its own case officer, then run offline agent reads.
PKG-2026-1027 is left unread so the read step can be tried live."""
import json
from pathlib import Path

from aavs import access, config
from aavs.ingest import load_package_dir
from aavs.pipeline import run_validation

ROOT = Path(__file__).resolve().parent.parent
HANDLER = {"A-017": "u.co", "A-022": "u.co22"}
LEAVE_UNREAD = {"PKG-2026-1027"}

dirs = [d for base in (config.PACKAGES_DIR, ROOT / "data" / "demo" / "packages") if base.exists()
        for d in base.iterdir() if (d / "manifest.json").exists()]
dirs.sort(key=lambda d: json.loads((d / "manifest.json").read_text())["meeting_date"])
vo = access.get_user("u.vo")
for d in dirs:
    man = json.loads((d / "manifest.json").read_text())
    pid = load_package_dir(access.get_user(HANDLER[man["asset_id"]]), d)
    if pid not in LEAVE_UNREAD:
        run_validation(vo, pid, mode="offline")
    print(f"{man['meeting_date']}  {pid}  {man['asset_id']}  {'loaded' if pid in LEAVE_UNREAD else 'loaded + read'}")
