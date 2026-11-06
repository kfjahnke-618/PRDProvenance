# Live evaluation — Claude agent (claude_code mode), 2026-11-06

Both synthetic Prague packages, scored against `data/packages/DEV_ANSWER_KEY.json` (the build team's own
planted problems; this is a development check, not the blind test in PRD §7).

| Measure | Result | Target |
|---|---|---|
| Planted problems detected | 8 / 8 (100%) | ≥ 80% |
| False flags per clean package | 0 | < 1 |
| Flags traceable to source line and record | 100% | 100% |
| Unverifiable claims reported as unchecked | 100% | 100% |
| Time per package | 4.2 min (13 Oct), 2.6 min (27 Oct) | < 10 min |

## Fixes made between live runs

1. **Common sourcing is never corroboration.** In run 1 Claude marked the archive-move claim "corroborated" by
   HALYARD's near-identical report four days earlier. `packet.finalize` now converts any corroboration resting on
   a record the cross-source tool flagged as possible common sourcing into a significant match (PRD §8, M6).
2. **Inexact quotes don't block checking.** When the extractor's quote differed slightly from the line (quotes,
   spacing, elisions), the claim was held for clarification. Now the exact original line is substituted and the
   claim is still checked.
3. **"Published first" needs a specific match.** In run 2 two false flags on the clean package came from earlier
   articles that shared only generic target words ("Russian", "embassy", "Prague", "November"). Claude had judged
   them unrelated; a deterministic tool signal overrode it. The signal now requires ≥ 3 of the claim's
   distinctive words (≥ 45% of them), or every distinctive word of a short query, with generic target
   vocabulary ignored in English and Czech.

Run with: `python -m aavs.cli evaluate --key data/packages/DEV_ANSWER_KEY.json --mode claude_code`
