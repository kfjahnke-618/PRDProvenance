"""Permanent query logging (Guardrail 4, PRD M9). Every query, denial, run and
disposition goes through ``log``. The table is append-only via SQL triggers."""
import json

from .db import app_tx


def log(actor: str, action: str, detail: dict | str, outcome: str = "ok",
        asset_id: str | None = None, target: str | None = None) -> None:
    if not isinstance(detail, str):
        detail = json.dumps(detail, ensure_ascii=False, default=str)
    with app_tx() as c:
        c.execute(
            "INSERT INTO audit_log (actor, action, asset_id, target, detail, outcome) VALUES (?,?,?,?,?,?)",
            (actor, action, asset_id, target, detail, outcome),
        )


def entries(limit: int = 500, asset_id: str | None = None):
    with app_tx() as c:
        if asset_id:
            return c.execute("SELECT * FROM audit_log WHERE asset_id=? ORDER BY seq DESC LIMIT ?",
                             (asset_id, limit)).fetchall()
        return c.execute("SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?", (limit,)).fetchall()
