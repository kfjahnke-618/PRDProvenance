"""Compartmented role-based access control (Guardrails 4, 5, 8; PRD 3, M9).

Access is enforced here, independently of the AI planner (PRD 5.6): the agent
never decides who may see what.
"""
import json

from . import audit
from .db import app_tx

ROLES = {
    "validation_officer": "Validation / CI Officer - reviews packets, rules on findings",
    "case_officer": "Case Officer - uploads reporting; sees dispositioned findings only",
    "cmo": "Collection Management Officer - uploads FIRs; sees released findings",
    "chief_of_station": "Chief of Station - accountable Responsible Officer; sees summaries and audit log",
}

# What each role may do. Case Officers never see raw location / CI records (Guardrail 5).
PERMISSIONS = {
    "upload": {"case_officer", "cmo", "validation_officer"},
    "run_validation": {"validation_officer"},
    "view_packet": {"validation_officer"},                  # full evidence, raw records
    "dispose": {"validation_officer"},
    "view_released": {"case_officer", "cmo", "chief_of_station", "validation_officer"},
    "view_audit": {"chief_of_station", "validation_officer"},
    "view_network": {"chief_of_station", "validation_officer"},   # M10 cross-asset view
    "countersign": {"chief_of_station"},                           # PROTOTYPE: second-person review of dismissals
}


class AccessDenied(Exception):
    pass


def get_user(user_id: str):
    with app_tx() as c:
        u = c.execute("SELECT * FROM users WHERE user_id=?", (user_id,)).fetchone()
    if u:
        u["compartments"] = json.loads(u["compartments"])
    return u


def all_users():
    with app_tx() as c:
        rows = c.execute("SELECT * FROM users ORDER BY role, user_id").fetchall()
    for u in rows:
        u["compartments"] = json.loads(u["compartments"])
    return rows


def known_asset(asset_id: str) -> bool:
    with app_tx() as c:
        return c.execute("SELECT 1 FROM assets WHERE asset_id=?", (asset_id,)).fetchone() is not None


def require(user: dict, permission: str, asset_id: str | None = None) -> None:
    """Raise AccessDenied (and log the attempt) unless the user may act."""
    ok_role = user["role"] in PERMISSIONS.get(permission, set())
    ok_comp = asset_id is None or asset_id in user["compartments"]
    if ok_role and ok_comp:
        return
    why = "role" if not ok_role else "compartment"
    audit.log(user["user_id"], f"denied:{permission}", {"reason": why}, outcome="denied", asset_id=asset_id)
    raise AccessDenied(f"{user['name']} is not authorized to {permission}"
                       + (f" for asset {asset_id}" if asset_id else "") + f" ({why}).")


def require_recruited_asset(user: dict, asset_id: str) -> None:
    """Dual-use guardrail (PRD 9.3): the system only works on formally recruited
    assets already on the Station roster. No user can add a new name; attempts
    are logged so oversight can see them."""
    if not known_asset(asset_id):
        audit.log(user["user_id"], "denied:unknown_asset", {"asset_id": asset_id,
                  "reason": "not a formally recruited Station asset"}, outcome="denied", asset_id=asset_id)
        raise AccessDenied(f"{asset_id} is not a formally recruited Station asset. This attempt has been logged.")
