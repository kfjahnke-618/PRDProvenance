# AAVS — Automated Asset Validation System (Phase 2 build)

INTA 689, Fall 2026 · Team Provenance. **All data is synthetic.** The asset, devices, pings, reporting and CI
observations are invented; only the Prague street locations are real. The map's basemap tiles (Esri street and
satellite) are public reference geography; every ping and place plotted on them comes from the synthetic data.

AAVS takes an asset meeting package (Ops Cable + FIRs), extracts discrete claims, lets a Claude planning agent
choose read-only checks claim by claim across five sources, and compiles a line-traceable **evidence packet**
for an independent validation officer, who rules on every finding with a written rationale. It never scores or
labels the asset.

```
upload (CO/CMO) ─► ingest + number lines ─► claim extraction (Claude) ─► planner selects checks per claim (Claude)
      │                (read-only originals)                                   │  location · OSINT · prior reporting
      │                                                                        │  cross-source · CI surveillance
      ▼                                                                        ▼  (read-only, audited)
 audit log ◄──────────────────────────────── packet guardrails (code) ◄── proposed findings citing record IDs
                                                    │
                                                    ▼
                         validation officer rules (confirm / dismiss / further validation + rationale)
                                                    │
                                                    ▼
                         controlled release to CO / CMO / COS (rulings only, no raw location or CI data)
```

## Quick start

Requires Python 3.10+.

```bash
cd ~/aavs
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
python -m aavs.cli init            # build synthetic holdings + app database
python -m aavs.cli load-samples    # ingest the two sample Prague meeting packages
python -m aavs.cli run PKG-2026-1013 --mode offline   # validation read, printed to the terminal
python -m aavs.web.app             # web UI on http://127.0.0.1:5050
pytest -q                          # acceptance (M1–M10), guardrail and agent tests; no API key needed
```

### The web app: a four-step workflow

The home screen lists meeting packages, each showing which step it is on and its next action. Opening a package
walks the validation officer through:

1. **Intake** – the Ops Cable and FIRs as filed, read-only, every line numbered.
2. **Agent read** – live progress while the agent works, then a summary of what came back by status.
3. **Review** – one claim at a time: what the asset said, then what the records show (with a map for phone
   pings). The agent's own reading and its choice of checks are collapsed until asked for. Record a ruling with a
   written reason and the app moves to the next open flag.
4. **Release** – decide who sees each ruling (Case Officer, CMO, Chief of Station). Releasing never changes the
   ruling; unverified claims are listed and stay marked unchecked.

Case Officers and the CMO see only rulings released to them; the Chief of Station also gets the network view and
audit log. Light and dark mode follow the system; it works at phone width; a reload returns to the same step.

Keyboard in Review: `j`/`k` next/previous claim · `1` `2` `3` confirm/dismiss/more validation · `r` write the
reason · `⌘↵` record and move on · `o` open the source document.

### Claude without an API key (your Claude Code login)

Sign the Claude Code CLI into your Claude account once, then run in `claude_code` mode. AAVS drives Claude
through the Claude Agent SDK with every built-in tool switched off: the agent's only tools are the five read-only
checks and `submit_finding`, and your personal Claude settings are not loaded. Usage counts against your Claude
plan. This is for personal development and the class demo; a deployment for other users needs an API key.

```bash
~/.local/bin/claude auth login
python -m aavs.cli run PKG-2026-1013 --mode claude_code
```

With no `--mode`, AAVS picks: API key → `claude`; else Claude Code signed in → `claude_code`; else `offline`.

### Claude mode (API key)

Put the key in `~/aavs/.env` (git-ignored; AAVS loads it at startup) or export it in your shell:

```bash
read -s -p "Anthropic API key: " K && printf 'ANTHROPIC_API_KEY=%s\n' "$K" > .env && chmod 600 .env && unset K
python -m aavs.cli run PKG-2026-1013 --mode claude
```

Acceptance criteria for M1–M10 are in `tests/test_acceptance.py`; the PRD text responding to Phase 1 feedback is
in `docs/PRD_revisions.md`.

`tests/test_claude_agent.py` drives the Claude code path with a scripted stand-in for the API, so the agent loop,
tool dispatch and guardrails are tested without a key.

Defaults: model `claude-opus-5-5`, effort `high`, server-side refusal fallbacks on (`AAVS_FALLBACKS=0` turns
them off). Without a key the system runs the **offline rule-based planner**, which exercises the same tools and
guardrails deterministically so the demo works without network access. Packets say which mode produced them.

### Real open-source search (Tavily)

Set `TAVILY_API_KEY` (in `.env` or your shell) to search real Czech and English press for the who-published-first
check. Each claim is searched in a window before and after the report date, Czech searches are restricted to a
list of Czech outlets with a Czech query (`aavs/config.py`), and undated results are dropped. Confirm the date
filtering on live Czech outlets before the blind test:

```bash
python -m aavs.cli osint-probe
```

`BRAVE_API_KEY` is a secondary option. **No key at all:** `AAVS_OSINT_BACKEND=gdelt` uses the free GDELT news
API (Czech and English sources, date-windowed, about the last three months, headline matching, one request every
5 seconds). Without a key or that setting the check uses `data/synthetic/press_corpus.json`, because the stories
planted in the synthetic packages do not exist in real press.

### Station network view (M10)

Cross-asset alignment, the Cuban-case pattern: stories several sources report in near-identical words or within
days, and source pairs that align repeatedly. Open **Network view** in the web UI (validation officer, Chief of
Station) or run `python -m aavs.cli network`.

## Blind test (PRD §7)

**Full step-by-step for James, the seeder and Ryan: [docs/BLIND_TEST_GUIDE.md](docs/BLIND_TEST_GUIDE.md).** Check the seeder's files first with `python -m aavs.cli blind-check`; new meeting dates need their evidence records supplied with `init --holdings-extra`.


The outside seeder edits copies of the packages, plants discrepancies, and writes an answer key using **physical
line numbers** (see `data/packages/DEV_ANSWER_KEY.json` for the format). Then:

```bash
python -m aavs.cli init
python -m aavs.cli evaluate --key /path/to/seeder_key.json --packages /path/to/seeded_packages --out score.json
```

The scorer reports the five PRD metrics: detection rate (≥ 80%), false flags per clean package (< 1),
evidence traceability (100%), unchecked claims reported as unchecked (100%), and time per package (< 10 min).
`DEV_ANSWER_KEY.json` is the build team's own smoke test. It does not replace the blind key.

## Demo identities

| User | Role | Can |
|---|---|---|
| `u.vo` | Validation officer (A-017, A-022) | run reads, see full packets, rule, release |
| `u.ci` | CI officer (A-017) | same, one compartment |
| `u.co` | Case Officer (A-017) | upload; see released rulings only |
| `u.cmo` | CMO | upload FIRs; see released rulings |
| `u.cos` | Chief of Station | released rulings + audit log |
| `u.co22` | Case Officer (A-022) | cannot see A-017 at all |

## Where each guardrail lives (PRD §9.5)

| # | Guardrail | Implementation |
|---|---|---|
| 1 | No characterization of the asset; every ruling has a written reason | No score anywhere; `packet._scrub` redacts labels; `review.dispose` requires ≥ 20-char rationale |
| 2 | Every flag traceable to a source line and a record | Claims store doc + line + verbatim passage (`extract.validate_against_document`); `packet.finalize` drops citations to records no tool returned and downgrades evidence-free flags |
| 3 | Unchecked claims reported as unchecked, never clean | `packet.finalize`: failed / denied / empty checks ⇒ `UNCHECKED`; prior reporting alone can't corroborate |
| 4 | Compartmented access; every query and ruling logged | `access.require` per role + asset; `audit.log`; append-only triggers in `db.py` |
| 5 | Case Officers get dispositioned findings only | `review.released_for` returns claim + ruling + rationale, never records |
| 6 | Read-only holdings; no tasking, edits or contact | holdings opened with SQLite `mode=ro`; originals immutable via triggers; agent tools are reads only |
| 7 | Location queries limited to asset devices and claim window; never CO devices | `tools._location` window / device checks; pulls logged as `collection:location_query` |
| 8 | Chief of Station accountable | COS role sees audit log and released summaries |

Other PRD requirements: model never raises a flag on its own (flags rest on tool records or deterministic tool
signals); retrieved content is passed to Claude as data; failed sources leave claims unchecked; dual-use limit:
only assets already on the Station roster can be processed, attempts on other names are logged.

## Layout

```
aavs/config.py      settings          aavs/tools.py     five read-only checks + signals
aavs/db.py          SQLite schemas    aavs/agent.py     Claude planner + offline planner
aavs/ingest.py      documents/lines   aavs/packet.py    finding guardrails + packet assembly
aavs/extract.py     claim extraction  aavs/review.py    dispositions + controlled release
aavs/access.py      RBAC              aavs/evaluate.py  blind-test scorer
aavs/audit.py       audit log         aavs/web/         Flask UI
data/synthetic/     holdings + press  data/packages/    sample meeting packages
```
