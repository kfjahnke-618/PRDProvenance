# Blind test guide (PRD §7)

How James, the outside seeder and Ryan run the blind-seeded test without the build team (Kurt) seeing what was
planted. Send this page to all three.

## Who does what

| Person | Job | Sees the planted problems? |
|---|---|---|
| **James** | Writes clean synthetic meeting packages and the baseline evidence for them. Hands both to the seeder. | Only his clean versions |
| **Seeder** (outside the team) | Plants discrepancies, leaves some packages clean, writes the answer key. | Yes — keeps them private |
| **Ryan** (testing lead) | Runs the check and the scoring with the seeder, reports the result. | At scoring time |
| **Kurt** (builder) | Nothing during the test. Doesn't open seeded files or watch the run. | Only after scoring |

## Where the files live

**Not in the GitHub repo.** Anything in the repo is visible to the whole team. Use a private shared folder (Google
Drive, OneDrive, or a zip sent by email) shared first James → seeder, then seeder → Ryan. Layout:

```
aavs-blind/
  packages/
    PKG-2026-1103/
      manifest.json
      ops_cable.txt
      fir_0455.txt
    PKG-2026-1117/
      ...
  holdings_extra.json     evidence records for the new meetings (secret: discrepancies are planted here too)
  answer_key.json         the seeder's key (secret until scoring is done)
```

`.gitignore` already blocks `aavs-blind/`, `answer_key*.json` and `holdings_extra*.json`, so they can't be committed
by accident.

## Step 1 — James writes the packages

Aim for **8–10 packages, 2–3 of them left clean**, on new meeting dates after 27 October 2026 for asset **A-017**
(GS/AMBERLINE). Copy `data/packages/PKG-2026-1013/` as the template.

Each package folder holds:

**`manifest.json`**
```json
{"package_id": "PKG-2026-1103", "asset_id": "A-017", "meeting_date": "2026-11-03",
 "documents": [{"file": "ops_cable.txt", "doc_type": "OPS_CABLE"}, {"file": "fir_0455.txt", "doc_type": "FIR"}]}
```

**Ops Cable** — header lines, a blank line, then numbered paragraphs. Asset statements start with `ASSET STATED`;
the Case Officer's own notes start with `C/O OBSERVATION` (those are not treated as claims). Times as 24-hour
`1740` after "at", "from", "approximately" etc.
```
CLASSIFICATION: SYNTHETIC // TRAINING USE ONLY
CABLE: PRAGUE-OPS-2026-0450
DATE: 2026-11-04
ASSET: A-017
MEETING DATE: 2026-11-03
MEETING SITE: SH-VINOHRADY

1. SUMMARY: C/O met GS/AMBERLINE at SH-VINOHRADY from 1930 to 2045 local on 3 November 2026.
2. ASSET STATED they left their personal phone at home in Dejvice at approximately 1800 before beginning their route.
3. C/O OBSERVATION: Asset arrived on time.
```

**FIR** — same header style with `REPORT:` and `DATE OF INFORMATION:` (the who-published-first check needs it),
then numbered paragraphs of intelligence.

**Baseline evidence (`holdings_extra.json`)** — the system already holds data for the 13 and 27 October meetings.
New meeting dates need their own records, or every behavioral claim comes back "unchecked". Add only the sections
you need:

```json
{
  "location_pings": [
    {"ping_id": "LP-6001", "device_id": "DEV-017-P1", "ts": "2026-11-03T17:55:00", "lat": 50.1003, "lon": 14.3968, "source": "SYNTHETIC-SIGINT"}
  ],
  "ci_surveillance": [
    {"record_id": "CI-0601", "asset_id": "A-017", "date": "2026-11-03", "start": "2026-11-03T18:00:00", "end": "2026-11-03T19:00:00",
     "location": "Anděl to Vyšehrad", "observation": "Countersurveillance team covered the route. No surveillance indicators observed."}
  ],
  "prior_reporting": [
    {"record_id": "PR-0301", "asset_id": "A-017", "date": "2026-10-28", "doc_ref": "PRAGUE-FIR-2026-0398 line 10", "topic": "staffing", "text": "..."}
  ],
  "cross_source_reporting": [
    {"record_id": "XS-0401", "source_id": "S-HALYARD", "source_desc": "GS/HALYARD, separate Station asset", "date": "2026-11-01",
     "report_ref": "PRAGUE-FIR-2026-0440", "topic": "personnel", "text": "...", "sub_source": "direct"}
  ],
  "press_articles": [
    {"article_id": "OS-8001", "outlet": "iROZHLAS (synthetic stand-in)", "language": "cs", "published": "2026-10-30",
     "url": "https://example.invalid/ir/1030", "title": "...", "snippet": "... (English translation in brackets helps matching)"}
  ]
}
```

Reference data you can use: asset devices `DEV-017-P1` (personal phone) and `DEV-017-W1` (embassy phone); Prague
places and coordinates are in `data/synthetic/holdings.json` under `places` (embassy, Dejvice residence,
Hradčanská, Letná, Old Town Square, Můstek, Náměstí Míru, Riegrovy sady, safe house SH-VINOHRADY, Anděl, Vyšehrad,
Karlín). A ping counts as "at" a place within 200 m. Record ids must not repeat ids already in the base data
(`LP-1001…`, `PR-0101…`, `XS-0301…`, `CI-0501…`, `OS-7001…`); start new series as above.

**Keep clear of the prototype's demo data too.** The demo (`data/demo/`) uses packages PKG-2026-0915, -1002, -1023,
-1106 and -1110, pings LP-3xxx to LP-5xxx, CI-0503 to CI-0505, PR-0106 and OS-7010 to OS-7011. The blind test runs in its
own database (`AAVS_INSTANCE_DIR=~/aavs-blind/instance`), so the two never mix, but distinct ids keep reports unambiguous.

Hand the `packages/` folder and `holdings_extra.json` to the seeder.

## Step 2 — the seeder plants discrepancies

Plant problems of the four kinds the system looks for, by editing a cable/FIR sentence, the evidence file, or
both:

| Kind | Example |
|---|---|
| Behavior vs location | Asset says the phone stayed home from 1800; add a ping for `DEV-017-P1` at 1840 near Anděl. |
| Already public | FIR "secret" also appears in a press article dated before the DATE OF INFORMATION. |
| Drift from prior reporting | Asset now claims access their earlier reporting denied (add or edit a `prior_reporting` record). |
| Cross-source contradiction | Another source reports the opposite (add a `cross_source_reporting` record). |

Also slip in **claims nothing can check** (no records at all) to test that the system says "unchecked" rather than
"clean", and leave 2–3 packages with **no** planted problems.

Then write `answer_key.json`. Line numbers are **physical line numbers in the file** (counting the header), not
paragraph numbers. Get them with the checker (Step 3), which writes a `line_numbers.txt` into each package folder.

```json
{
  "packages": {
    "PKG-2026-1103": {
      "clean": false,
      "discrepancies": [
        {"id": "S1", "doc": "ops_cable.txt", "line": 9, "kind": "behavioral_location", "desc": "phone ping at Anděl 1840"}
      ],
      "unverifiable": [{"doc": "fir_0455.txt", "line": 10}]
    },
    "PKG-2026-1117": {"clean": true, "discrepancies": [], "unverifiable": []}
  }
}
```

## Step 3 — check the files (seeder or Ryan)

On a computer with the project set up (see the README quick start), with the `aavs-blind` folder in your home
folder:

```bash
cd ~/aavs
.venv/bin/python -m aavs.cli blind-check --packages ~/aavs-blind/packages --holdings-extra ~/aavs-blind/holdings_extra.json --write-lines
```

Use the `line_numbers.txt` files to fill in the key, then check everything together:

```bash
.venv/bin/python -m aavs.cli blind-check --packages ~/aavs-blind/packages --holdings-extra ~/aavs-blind/holdings_extra.json --key ~/aavs-blind/answer_key.json
```

Fix every `ERROR` until it says **RESULT: ready to score**. Read the `WARNING`s; the `note` lines show how many
pings and CI records exist for each meeting date.

## Step 4 — score (Ryan, with the seeder)

Use a separate data folder so the demo database is untouched, and record which version of the code was tested:

```bash
cd ~/aavs
git rev-parse --short HEAD
export AAVS_INSTANCE_DIR=~/aavs-blind/instance
.venv/bin/python -m aavs.cli init --holdings-extra ~/aavs-blind/holdings_extra.json
.venv/bin/python -m aavs.cli evaluate --key ~/aavs-blind/answer_key.json --packages ~/aavs-blind/packages --mode claude_code --out ~/aavs-blind/score.json
```

`--mode claude_code` uses the Claude account signed in on that computer (`~/.local/bin/claude auth login`), about 3–5
minutes per package, and counts against that account's plan. `--mode offline` runs the rule-based fallback instead
(instant, but it is not the system under test).

The report shows the five PRD measures with PASS/FAIL, and per package which planted problems were missed, any false
flags on clean packages, and any unverifiable claim that wasn't reported as unchecked. Save `score.json`.

To look at the evidence packets afterwards in the web app, start it with the same data folder:

```bash
AAVS_INSTANCE_DIR=~/aavs-blind/instance .venv/bin/python -m aavs.web.app
```

## Fairness rules

1. The answer key and `holdings_extra.json` never go in the repo or to Kurt before scoring.
2. No code changes between handing over the packages and scoring. Report the commit you tested.
3. Report the score as it comes out. Fixes made after seeing the key are a second, separate run, labelled as such.
4. After scoring, share the key with the team so misses and false flags can be analysed.
