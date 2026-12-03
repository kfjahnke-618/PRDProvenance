# AAVS — Automated Asset Validation System (Phase 2 build)

INTA 689, Fall 2026 · Team Provenance. **All data is synthetic.** The asset, devices, pings, reporting and CI
observations are invented; only the Prague street locations are real. The map's basemap tiles (Esri street and
satellite) are public reference geography; every ping and place plotted on them comes from the synthetic data.

AAVS takes an asset meeting package (Ops Cable + FIRs), extracts discrete claims, lets a Claude planning agent
choose read-only checks claim by claim across seven sources, and compiles a line-traceable **evidence packet**
for an independent validation officer, who rules on every finding with a written rationale. It never scores or
labels the asset.

## For the professor: test AAVS 2.0 live (about 10 minutes)

You need Python 3.10 or newer (a Mac's built-in `python3` is 3.9; install 3.12 from python.org) and **your own**
Claude account or Anthropic API key. No team member's key or login is in this repository.

1. **Download and set up** (in Terminal):
   ```bash
   git clone https://github.com/kfjahnke-618/PRDProvenance.git && cd PRDProvenance
   python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt
   ```
2. **Switch to AAVS 2.0 and load the demo:**
   ```bash
   git checkout parallel-agents
   ./scripts/reset_demo.sh
   ```
   (To try AAVS 1.0, the version presented on 19 Nov, skip `git checkout parallel-agents`.)
3. **Connect your own AI**, one of:
   - *Claude account:* install Claude Code (`curl -fsSL https://claude.ai/install.sh | bash`), then run
     `claude auth login` once and sign in.
   - *API key:* create a file named `.env` in this folder containing `ANTHROPIC_API_KEY=<your key>`.
4. **Start the app:** `.venv/bin/python -m aavs.web.app --port 5051`, then open **http://127.0.0.1:5051**.
   Sign in by picking a role on the welcome screen (any passphrase works in the demo).
5. **Upload a package:** as **Case Officer (A-017)**, click **Upload package**. Asset **A-017**, meeting date
   **17 Nov 2026**; Ops Cable: `data/demo/sample_upload/ops_cable_17nov.txt`; FIR:
   `data/demo/sample_upload/fir_0463_17nov.txt`. Submit.
6. **Run the live read:** sign out, sign in as **Validation / CI Officer**, open the 17 Nov package and press
   **Run AAVS**. The work log shows the seven agents checking at the same time; findings arrive in about 1.5 minutes
   (AAVS 1.0: about 4). Every claim links to the exact line and record behind it.
7. **See the record:** sign in as **Chief of Station** and open **Audit log** (every query, ruling and refusal, who
   and when; it cannot be edited). **Agent controls** shows what the AI may do and which model ran each read.

Any other package can be read again live with **Run again** at the bottom of its page. Everything is synthetic.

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

## Two versions in this repository: AAVS 1.0 and AAVS 2.0

| | Branch | What it is |
|---|---|---|
| **AAVS 1.0** | `main` | The version presented on 19 Nov 2026 and blind-tested on 18 Nov. One AI planning agent works through every claim and source; a read takes about 4 minutes. |
| **AAVS 2.0** (latest) | `parallel-agents` | Built after the presentation, following the instructor's feedback: seven AI agents (location, transit, countersurveillance, imagery, press, prior reporting, other sources) check the claims **at the same time**, and code, not another AI, combines their results. Findings in about 1.5 minutes. Same screens, roles and guardrails. |

The two live side by side; trying one does not change the other.

**Try AAVS 2.0** (after the setup steps below, in the same folder):

```bash
git fetch origin && git checkout parallel-agents
./scripts/reset_demo.sh                    # fresh demo state
.venv/bin/python -m aavs.web.app --port 5051
```

Then upload the 17 Nov sample package (`data/demo/sample_upload/`) as the Case Officer and press **Run AAVS** as the
Validation / CI Officer (needs your own Claude login or API key, below). The work log shows the seven agents. To go
back: `git checkout main && ./scripts/reset_demo.sh`. `AAVS_READ=sequential` runs the AAVS 1.0 single-agent read on the
AAVS 2.0 branch, for a side-by-side comparison.

## Run the AAVS demo (start here)

**First time** (needs Python 3.10 or newer; on a Mac the built-in `python3` is 3.9 and will fail, so install 3.12 from
python.org first):

```bash
git clone https://github.com/kfjahnke-618/PRDProvenance.git && cd PRDProvenance    # or: cd PRDProvenance && git pull
python3.12 -m venv .venv
.venv/bin/pip install -r requirements.txt
./scripts/reset_demo.sh                    # demo data: 7 meeting packages, each already read by Claude
.venv/bin/python -m aavs.web.app --port 5051
```

Then open **http://127.0.0.1:5051**. **Every time after that:** `cd PRDProvenance && .venv/bin/python -m aavs.web.app --port 5051`.
Run `./scripts/reset_demo.sh` again whenever you want the demo back to its clean starting state
(`./scripts/reset_demo.sh --rules` rebuilds it with fast rules-only reads instead).

**For the class demo, use `./scripts/reset_demo.sh --with-sample`.** The 17 Nov meeting is then already filed and read by
Claude (recorded with this version), so the demo never waits 3 minutes: press **Replay the scan** on the 17 Nov package to
play back the real recorded read in about 15 seconds. Every screen shows a "BACKUP DEMO STATE" banner saying when it was
recorded, so nobody mistakes it for a live read. Click **Demo tips** (bottom right) for the step-by-step walkthrough.

**To try the full flow live:** sign in as the Case Officer and upload the two files in `data/demo/sample_upload/`
(asset A-017, meeting date 17 Nov 2026), then as the Validation / CI Officer click **Run AAVS** (needs a Claude
login, below).

Sign in by picking a role on the welcome screen. **Any passphrase works in the class demo.** To require one, start
the app with `AAVS_DEMO_PASSPHRASE=<phrase>`: it is then checked on the server, five wrong attempts lock that
identity until the server restarts, and every failure is in the audit log. A deployment would bind identities to Station PKI / SSO instead. Red-team findings and
fixes are tracked in `docs/RED_TEAM_LOG.md`.

**Real Claude reads (the agent making live LLM calls and tool calls).** Upload the 17 Nov sample (above) or open
any package and use **Run again**; choose the engine next to the Run button:

| Mode | Credential needed | Notes |
|---|---|---|
| `claude_code` | A Claude account signed in on this computer: `claude auth login` | Uses that person's Claude plan. About 1.5 minutes per package on AAVS 2.0, 3–5 on AAVS 1.0. The session is locked to the seven read-only checks (no shell, files, web or personal settings). |
| `claude` | `ANTHROPIC_API_KEY` in `.env` or the environment | The deployment path: a service key, not a personal login. |
| `offline` | none | Deterministic rules standing in for the agent. Instant; not the system under test. |

Optional: `TAVILY_API_KEY` makes the press check search real Czech and English news instead of the synthetic corpus.
That sends claim wording to an outside service, so the demo leaves it off.

What the prototype adds: a home screen per role (Validation / CI Officer, Chief of Station, Collection Management,
Case Officer), two-way follow-ups between the station and the field (append-only and audit-logged), source
profiles with outcome breakdowns, a claim web and a places map, a coverage grid of what each claim was checked
against, the PRD's workflow moments (read deadline, next-meeting hold, dissemination hold), a plain-language audit
log, and a Standards & roles page that maps the build to the PRD's guardrails, success metrics and legal frameworks.
Demo data lives in `data/demo/` (written by `scripts/build_demo_data.py`) and is kept apart from `data/packages/`,
which the acceptance tests use.

## Quick start

Requires Python 3.10+. On a Mac, the built-in `python3` is 3.9 and will fail on install; get a newer one from python.org or `brew install python@3.12`, then use `python3.12 -m venv .venv` below.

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

### The web app: three steps per meeting package

The home screen lists meeting packages, each showing which step it is on and its next action. Opening a package
walks the validation officer through:

1. **Intake** – the Ops Cable and FIRs as filed, read-only, every line numbered, with a tag under each line for
   the claim AAVS made of it.
2. **AAVS findings** – one page for the whole read. A verdict bar (conflict / concern / supported / can't be
   verified) that filters the list; the big picture across claims; **the meeting on the clock** (every timed
   record AAVS pulled, against the window the asset's account covers, with a map one click away); then every
   claim as a row: verdict, evidence strength, key evidence, AAVS's rule-based recommendation and **Accept**
   (a drafted reason the officer edits and records). Chips on each row say what is behind it (map, timeline,
   records, innocent explanations, how AAVS checked, Ask AAVS) and open the row at that section. "Open this claim
   on its own page" gives the source document, every record and every citation. **Replay the scan** plays the
   saved work log; "How AAVS worked" lists its decisions, every query and the coverage grid.
3. **Release** – decide who sees each ruling (Case Officer, CMO, Chief of Station). Releasing never changes the
   ruling; unverified claims are listed and stay marked unchecked.

The **Chief of Station** decides each next meeting (Go stays locked while any of the asset's flags are open or a
dismissal awaits second review); each decision shows the asset's meetings in order with their rulings, and tiles
lead to the network view, the audit log and agent controls. The **CMO** decides each report. **Case Officers** see
their asset's background, their filed documents and the rulings released to them, never location or CI records.
A reload returns to the same step.

### Agent controls: three questions about the AI

**Agent controls** (a tab for every role, and the "AAVS agent · read-only" chip in the status bar) answers, on
screen: (1) what the agent decides, and the five decisions that stay with named officers; (2) what catches it when
it is confidently wrong: two layers of code and three of people, with this deployment's counts, and what those
layers do not catch (RT-8, RT-11); (3) whose access a read runs under (the officer who starts it; the audit log
shows AAVS's queries under that officer's name), which model identity did the reading (a personal Claude Code
login is called out as development-only), the seven read-only sources with their limits, and what the agent
cannot reach. The fixed text describes the code (`aavs/agent_card.py`); every number is counted from the app's own
tables. Case officers and the CMO see the description without query or flag counts.

### Claude without an API key (your Claude Code login)

Sign the Claude Code CLI into your Claude account once, then run in `claude_code` mode. AAVS drives Claude
through the Claude Agent SDK with every built-in tool switched off: the agent's only tools are the seven read-only
checks and `submit_finding`, and your personal Claude settings are not loaded. Usage counts against your Claude
plan. This is for personal development and the class demo; a deployment for other users needs an API key.

```bash
~/.local/bin/claude auth login
python -m aavs.cli run PKG-2026-1013 --mode claude_code
```

With no `--mode`, AAVS picks: API key → `claude`; else Claude Code signed in → `claude_code`; else `offline`.

### Claude mode (API key)

Put the key in a `.env` file in the repository folder (git-ignored; AAVS loads it at startup) or export it in your shell:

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
| `u.vo` | Validation / CI officer (A-017, A-022) | run reads, see full packets, rule, release |
| `u.ci` | Validation / CI officer (A-017) | same role, one compartment |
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

All eight, and the agent's own limits, are summarised with live counts on the **Agent controls** page
(`/api/agent-controls`, `aavs/agent_card.py`).

Other PRD requirements: model never raises a flag on its own (flags rest on tool records or deterministic tool
signals); retrieved content is passed to Claude as data; failed sources leave claims unchecked; dual-use limit:
only assets already on the Station roster can be processed, attempts on other names are logged.

## Layout

```
aavs/config.py      settings          aavs/tools.py     seven read-only checks + signals
aavs/db.py          SQLite schemas    aavs/agent.py     Claude planner + offline planner
aavs/ingest.py      documents/lines   aavs/packet.py    finding guardrails + packet assembly
aavs/extract.py     claim extraction  aavs/review.py    dispositions + controlled release
aavs/access.py      RBAC              aavs/evaluate.py  blind-test scorer
aavs/audit.py       audit log         aavs/web/         Flask UI
data/synthetic/     holdings + press  data/packages/    sample meeting packages
```
