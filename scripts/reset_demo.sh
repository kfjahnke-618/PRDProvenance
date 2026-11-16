#!/usr/bin/env bash
# PROTOTYPE: rebuild a clean demo (no rulings or messages).
#   ./scripts/reset_demo.sh               the 7 demo packages, each read by Claude (saved state). Upload the 14 Nov sample live.
#   ./scripts/reset_demo.sh --with-sample BACKUP: same, plus the 14 Nov sample already uploaded and read by Claude.
#                                         Every screen then shows a "BACKUP DEMO STATE" banner, so nobody mistakes it for a live read.
#   ./scripts/reset_demo.sh --rules       rebuild from scratch with fast rules-only reads (no AI, no Claude account needed)
set -euo pipefail
cd "$(dirname "$0")/.."
PY="${PYTHON:-$( [ -x .venv/bin/python ] && echo .venv/bin/python || echo python3 )}"
INST="${AAVS_INSTANCE_DIR:-instance}"
"$PY" -m aavs.cli init --holdings-extra data/demo/holdings_extra.json
rm -f "$INST/demo_state.json"
if [ "${1:-}" = "--rules" ]; then
  "$PY" -m scripts.load_demo
  echo "Demo reset complete: rules-only reads."
elif [ "${1:-}" = "--with-sample" ] && [ -f data/demo/demo_snapshot_with_sample.db ]; then
  cp data/demo/demo_snapshot_with_sample.db "$INST/aavs.db"
  cp data/demo/demo_snapshot_with_sample.json "$INST/demo_state.json"
  echo "BACKUP demo state loaded: the 14 Nov sample is already uploaded and read (recorded earlier, not live)."
elif [ -f data/demo/demo_snapshot.db ]; then
  cp data/demo/demo_snapshot.db "$INST/aavs.db"
  echo "Demo reset complete: 7 packages, each read by Claude (saved state)."
else
  "$PY" -m scripts.load_demo
  echo "Demo reset complete: rules-only reads (no saved state found)."
fi
