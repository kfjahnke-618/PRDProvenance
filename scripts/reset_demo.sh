#!/usr/bin/env bash
# PROTOTYPE: rebuild a clean demo (no rulings or messages).
#   ./scripts/reset_demo.sh        every package read by Claude (saved demo state), so all the AI panels show
#   ./scripts/reset_demo.sh --rules  rebuild from scratch with fast rules-only reads (no AI, no Claude account needed)
# Both use the synthetic holdings plus the demo overlay in data/demo/holdings_extra.json.
set -euo pipefail
cd "$(dirname "$0")/.."
PY="${PYTHON:-$( [ -x .venv/bin/python ] && echo .venv/bin/python || echo python3 )}"
"$PY" -m aavs.cli init --holdings-extra data/demo/holdings_extra.json
if [ "${1:-}" != "--rules" ] && [ -f data/demo/demo_snapshot.db ]; then
  INST="${AAVS_INSTANCE_DIR:-instance}"
  cp data/demo/demo_snapshot.db "$INST/aavs.db"
  echo "Demo reset complete: 7 packages, each read by Claude (saved state)."
else
  "$PY" -m scripts.load_demo
  echo "Demo reset complete: rules-only reads."
fi
