# PRD revisions — response to Phase 1 feedback

Replacement text for the Phase 1 PRD, section by section. Each block says what it replaces. The code in this
repository has been updated to match (see "Build changes" at the end).

---

## 1. Internal inconsistencies

### 1a. Speed target: one number, ten minutes

**Executive Summary, criterion (5)** — keep "delivering completed packets in under 10 total minutes."

**Section 7, Success Metrics, paragraph 2** — replace "should take under twenty minutes per package" with:

> A full validation read, from upload to finished evidence packet, should take under ten minutes per package.

The scorer (`aavs/evaluate.py`) and the acceptance test `test_speed` both use ten minutes.

### 1b. Drop FISA Title VII from the Executive Summary

**Executive Summary, paragraph 4** — replace the first sentence with:

> Operating under Executive Order 12333 and its Attorney General–approved procedures for U.S. person
> information, ODNI's 2024 policy framework for commercially available information, and the ODNI Principles of
> Artificial Intelligence Ethics for the Intelligence Community, AAVS incorporates mandatory guardrails, including
> read-only database access, compartmented role-based access control, permanent query logging, and explicit
> tagging of unchecked claims, to counter automation bias and keep Meaningful Human Control of the system.

**Section 9.1, add at the end of paragraph 1:**

> We do not rely on FISA Section 702 (Title VII). It governs acquisition from U.S. electronic communication
> service providers of information on non-U.S. persons reasonably believed to be abroad. Our location data comes
> from SIGINT or liaison collection abroad under EO 12333, or from commercial purchase under ODNI's framework. If
> a Station ever sourced the data from a U.S. provider instead, Section 702 targeting and minimization procedures
> would apply, and that would need its own legal review.

### 1c. Network-wide pattern detection is now a must-have (M10)

The Cuban case depends on aggregating reporting across assets, so we promote N2 rather than soften the case.

**Section 4.1, add after M9:**

> **M10. Network-Wide Pattern Detection** – Compares reporting across every source a cleared officer can see
> (the Station's assets, other Station sources and liaison reporting) and surfaces alignment indicators:
> the same story from several sources in near-identical wording, synchronized timing, shared sub-sources, and
> pairs of sources that align repeatedly across separate stories. Like every other check, it presents evidence,
> not conclusions: agreement can reflect a real event, a shared sub-source, or one service feeding several
> sources.

**Section 4.2** — replace the first sentence with:

> Additional features include verifying claimed organizational access (N1), suggesting follow-up validation
> questions (N2), and integrating additional CI surveillance holdings (N3).

**Section 2.2.3, last paragraph** — the case can stay as written. Add this sentence after "...with a growing
mound of fired flags over time.":

> In AAVS this is capability M10, the Station network view, which the Chief of Station and validation officers
> can open at any time and which is built and tested in Phase 2.

**Section 10, paragraph 1** — "Kurt builds the agent, covering claim extraction, the planner, the tool calls,
and the network-wide pattern view."

### 1d. "Objective evidence compiler" and "unalterable risk flags"

**Executive Summary, paragraph 3** — replace the second and third sentences with:

> The AI agent compiles evidence and makes one bounded judgment: which checks each claim needs. It records the
> reason for every check it runs and lists the checks it chose not to run, so the officer can review that judgment
> and order more. It holds no authority to label an asset; every disposition is reserved for an accountable human
> officer, who must record a written rationale for every decision.

**Section 1, last paragraph** — replace "Providing validators with immediate, unalterable risk flags while
preserving human judgement in final rulings" with:

> Giving validators tamper-evident, source-traceable evidence within minutes, while leaving every ruling to them,

**Section 2.2, paragraph 1** — replace "generated unalterable, neutral evidence packets" with "generated
line-traceable evidence packets whose underlying records the agent cannot alter."

**Section 2.2.2, last paragraph** — replace "these unalterable flags" with "these evidence flags."

> Wording rule for the rest of the document: the *records* are unalterable (read-only holdings, immutable
> originals, append-only audit log). The *flags* are the agent's selections from those records and are open to
> the officer's challenge.

---

## 2. Target users: persona

**Section 3.1** — replace with the following. Volumes are planning assumptions drawn from public descriptions of
meeting cadence. They are not reported figures, and we will check them with a former practitioner before Phase 2
testing.

> **3.1 Primary User: Station Validation / CI Officer**
>
> *Persona (notional).* "Dana" is a mid-career CI officer, about twelve years in, assigned to Station Prague.
> She validates 18 recruited assets and is not in the chain of command of any of their Case Officers.
>
> *Workload.* Assets are met every two to four weeks, so in a typical week Dana receives 6–9 Ops Cables and
> 12–20 FIRs, plus liaison and other-source reporting on the same targets. A surge, such as a crisis at the
> Russian embassy, can double that.
>
> *What she does today.* After a Case Officer files an Ops Cable she reads it alongside the asset's file. To check
> a movement claim she sends a request for location holdings and waits days, sometimes weeks. She searches Czech
> press by hand, often through a translator, to see whether an FIR's "secret" was already public. She compares the
> new reporting against prior cables by reading back through the file, and keeps her own notes on which sources
> seem to echo each other. She writes a validation memo for the Chief of Station. A thorough read of one meeting
> takes one to three working days, by which time the CMO may already have disseminated the FIR.
>
> *When AAVS is used.* (1) Within one working day of an Ops Cable being filed, and before the CMO disseminates
> the associated FIRs: this is the window that matters. (2) Before authorizing a high-risk next meeting, the
> Khost lesson. (3) During periodic revalidation of each asset, when the network view (M10) shows alignment that
> has built up across sources over months.
>
> *What success looks like for Dana.* A packet within ten minutes of upload that she can verify line by line,
> that tells her plainly which claims nothing could check, and that leaves the ruling to her.

---

## 3. Acceptance criteria for M1–M10

**Section 4.1** — add this table after the capability list. Each criterion is an automated test in
`tests/test_acceptance.py` with the same name, run against the synthetic Prague packages.

| ID | Acceptance criterion (Phase 2) | Test |
|---|---|---|
| M1 | Every asset-attributed Ops Cable paragraph and every substantive FIR paragraph yields ≥ 1 claim; 100% of claims quote their cited line verbatim and store date and asset ID; Case Officer observations yield no claims. | `test_M1_ingestion_and_claim_extraction` |
| M2 | 100% of checks record a reason; no claim receives all five checks; location queries run only for behavioral claims with a time window; total checks ≤ 50% of (claims × 5); checks not selected are listed per claim. | `test_M2_validation_planning` |
| M3 | A planted location discrepancy is flagged citing the specific pings; a device following a claimed surveillance detection route is reported as a significant match; a phone-at-home claim that records support is not flagged. | `test_M3_behavioral_validation` |
| M4 | Information public before the asset reported it is flagged with the earliest article, its date and overlap; claims with no earlier press carry no published-first flag. | `test_M4_informational_validation` |
| M5 | A change in claimed access against the asset's own earlier statements is flagged citing the prior record; prior reporting alone never yields "corroborated." | `test_M5_historical_reporting_comparison` |
| M6 | A contradiction from another source is flagged citing that report; near-identical reporting from another source is flagged as possible common sourcing and never counted as corroboration. | `test_M6_cross_source_comparison` |
| M7 | Every finding shows the claim and source line, checks performed with reasons, checks not selected, supporting records for every flag, and remaining uncertainties; no asset score appears anywhere. | `test_M7_evidence_packet` |
| M8 | The officer can confirm, dismiss or request further validation; 100% of rulings carry a written rationale; the agent has no tool that rules; rulings are append-only. | `test_M8_human_review_and_disposition` |
| M9 | Out-of-compartment and out-of-role requests are refused and logged; 100% of agent checks have an audit entry; holdings and original documents cannot be modified. | `test_M9_compartmented_access_and_audit` |
| M10 | A story reported by several sources within days in near-identical words is surfaced with its indicators; a source pair aligning on ≥ 2 separate stories is flagged as repeated alignment; a user cleared for one asset never sees another asset's reporting. | `test_M10_network_pattern_detection` |

These are build acceptance tests on data the team wrote. The blind-seeded test in Section 7 remains the
performance measure.

---

## 4. Data and tools: name the web search API

**Section 6.3, sentence 4** — replace "A web search API with date filters handles the open-source check" with:

> The open-source check uses the **Tavily Search API**. Each claim is searched twice in each language, once for
> the year before the asset's report and once for the sixty days after, using Tavily's `start_date` and
> `end_date` filters. Czech-language searches use a Czech query, `language: "cs"`, and a hard filter
> (`include_domains` with `include_domains_mode: "restrict"`) to thirteen Czech outlets, among them Seznam Zprávy,
> iROZHLAS, iDNES, Novinky, Deník N, Aktuálně, ČT24 and ČTK. English searches cover Radio Prague International,
> Expats.cz and major international wires. `filter_by_published_date` drops any result whose date falls outside
> the window or cannot be detected, since an undated article cannot be placed in a who-published-first timeline.
>
> One limitation: Tavily's `published_date` is its estimate of publication *or last update*, so it can be later
> than the original publication. That can hide an earlier article (a missed flag); it cannot make an article look
> earlier than it was (a false flag). The packet states this caveat on every open-source result. Before the blind
> test we confirm the behavior on live Czech outlets with `python -m aavs.cli osint-probe`, which checks that
> every result is dated, inside the window and on the outlet list. Apify's news scrapers are our fallback if Tavily
> coverage of Czech outlets proves thin.

**Section 5.2, last paragraph** — replace "a web search API will support OSINT verification" with "the Tavily
Search API will support date-filtered OSINT verification."

---

## Build changes made in response

| Feedback | Change in the code |
|---|---|
| 10 vs 20 minutes | Single 10-minute target in the scorer and `test_speed`. |
| N2 needed for the Cuban case | New `aavs/network.py`, Network view page (`/network`), `python -m aavs.cli network`; synthetic data includes a second asset (A-022) that aligns with A-017 on two stories. |
| "Objective" / "unalterable" | Planner prompt now says choosing checks is its one judgment; every packet finding lists the checks *not* selected so the officer can order them. |
| No acceptance criteria | `tests/test_acceptance.py`, one test per M1–M10 plus speed. |
| Name the search API | Tavily backend (`TAVILY_API_KEY`) with date window, Czech outlet list, Czech query and language filter; `osint-probe` command to confirm Czech date filtering on live outlets; request shape tested in `tests/test_osint_tavily.py`. |
