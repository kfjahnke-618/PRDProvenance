#!/usr/bin/env bash
# PROTOTYPE: rebuild a clean demo (no rulings or messages).
#   - synthetic holdings plus the demo overlay in data/demo/holdings_extra.json
#   - 7 meeting packages (2 samples + 5 demo), each uploaded by its own case officer
#   - every package read by the agent (offline) except PKG-2026-1027, left for a live read
set -euo pipefail
cd "$(dirname "$0")/.."
PY="${PYTHON:-python}"
"$PY" -m aavs.cli init --holdings-extra data/demo/holdings_extra.json
"$PY" -m scripts.load_demo
echo "Demo reset complete."
