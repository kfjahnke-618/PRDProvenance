"""PROTOTYPE - demo asset files (data/demo/asset_files.json): background a validation officer would hold on each asset.
Display and Ask AAVS context only. They are not a check source, so how a validation read works is unchanged."""
import json
from functools import lru_cache

from . import config


@lru_cache(maxsize=1)
def _all():
    p = config.ROOT / "data" / "demo" / "asset_files.json"
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}


def asset_file(asset_id):
    f = _all().get(asset_id)
    return dict(f) if isinstance(f, dict) else None


def as_text(asset_id):
    f = asset_file(asset_id)
    if not f:
        return ""
    parts = [f"{k}: {v}" for k, v in f.items() if isinstance(v, str)]
    for k in ("career", "testing"):
        if f.get(k):
            parts.append(f"{k}: " + "; ".join(f"{a} {b}" for a, b in f[k]))
    for k in ("contacts", "watch_points"):
        if f.get(k):
            parts.append(f"{k}: " + "; ".join(f[k]))
    return "\n".join(parts)
