# AAVS: what changed from the Phase 1 PRD

A running log for the Phase 2 *Comparison to PRD* document (due 3 Dec) and the "what changed" slide.

Each entry says:
- **what the PRD specified**
- **what we built**
- **why**
- **where it lives**

Status key:

| Status | Meaning |
|---|---|
| **Built** | As specified |
| **Changed** | Built differently |
| **Added** | Not in the PRD |
| **Deferred** | Planned, not built yet |
| **Dropped** | Not built, with a reason |

"Merged" means it is in `main` (PR #2, 15 Nov). "Branch" means it is on the private `improvements` branch, not yet proposed to the team.

---

## 3. Target users

| Status | Item | Detail |
|---|---|---|
| **Changed** | Validation officer and CI officer are one role | The PRD described them separately in places. They do the same job here, so the app has one role, "Validation / CI Officer". *(Merged)* |
| **Added** | Home screens for the CMO and Chief of Station | The PRD named both as recipients of findings (§5.5). The prototype gives each a home: the CMO sees whether reports are cleared to disseminate; the Chief of Station sees oversight and the second-review queue. *(Merged)* |
| **Added** | Two narrower accounts | A second validation officer (one asset only) and a second case officer (the other asset) demonstrate compartments in a live demo. *(Merged)* |

## 4. Core capabilities (M1–M9, N1–N4)

| Status | PRD item | What we built |
|---|---|---|
| **Built** | M1 Ingestion and claim extraction | Claude extracts claims; code checks each one against the original line. Claude splits compound sentences into separately testable claims, which a fixed script cannot. |
| **Built** | M2 Planning | Checks chosen claim by claim, with a written reason; skipped checks are recorded with reasons. Made visible in "What AAVS decided on its own". *(Merged)* |
| **Built** | M3–M6 | The location, press, prior-reporting, cross-source and countersurveillance checks. |
| **Added** | Two more sources (v2) | **Transit card records** (taps of the asset's own Prague transit card, limited to the claim window and logged as a collection act, like location) and **Station imagery** (fixed cameras, liaison images and commercial satellite pictures of named sites). Added because user testing showed too many route and event claims ended "could not verify". Both synthetic. Added *before* the blind test started, so the blind test scores this version. *(v2)* |
| **Added** | "The big picture" (v2) | After the claim-by-claim read, Claude reads all the findings together: storylines, how one claim's evidence bears on another, and questions for the next meeting. Stored separately and never changes a finding, so the blind-test measures are unaffected. *(v2)* |
| **Built** | M7 Evidence packet | Built. **Added:** per-claim evidence strength (Strong / Moderate / Weak / None, with the reason) and a "how far to rely on each source" guide. This concerns the *records*, never the asset. *(Branch)* |
| **Changed** | M8 Human disposition | The three outcomes are unchanged (confirm / dismiss / further validation), but the buttons now say what the officer is judging: **Concern stands / Explained / Can't tell yet**. User testing showed "Confirm finding" read as judging the claim's truth rather than AAVS's flag. *(Branch)* |
| **Added** | M8 Second-person countersign | Every dismissed discrepancy needs the Chief of Station's countersign before the next meeting can leave HOLD. Added after the red team showed junk rulings could clear a meeting (RT-5). *(Merged)* |
| **Built** | M9 Compartments and audit | Built and red-teamed (RT-3 held). |
| **Deferred** | N1 Verifying claimed organisational access | Would need a sixth source: embassy staffing and the host government's diplomatic list. Planned after the blind test is scored, because it changes how AAVS reads packets. It would directly test claims such as a promotion, a new arrival, or the names on an expulsion list. |
| **Built** | N2 Patterns across assets | The network view and source profiles; repeated alignment between sources is flagged. *(Merged)* |
| **Added** | N3 Follow-up validation questions | **"Ask AAVS"**: the officer asks about one claim and Claude may run up to 4 read-only checks to answer. Answers are stored separately from the read, append-only and audit-logged. It says plainly when the Station holds no relevant record (for example, transit tickets). *(Branch)* |
| **Added** | New information feeds the ruling, not the read (v2) | User testing found that what the officer learned after the read (Ask AAVS answers, case officer replies) was not weighed when ruling. The PRD said nothing about how follow-up information should reach the human decision. Now records found by Ask AAVS's checks are added to the ruling's evidence counts ("+1 from your questions"), and new case officer replies are shown for the officer to weigh (a person's account, not counted as a record). The read's findings never change, so the audit trail and the blind-test measures are unaffected. *(v2)* |
| **Dropped** | N4 Additional CI holdings | Not built; the synthetic countersurveillance logs cover the demo. |
| **Added** | Behaviour over time | PRD §6.1 says the Ops Cable covers "what the officer noticed about them", but the agent skips C/O OBSERVATION lines. The app now shows the case officer's notes across meetings with recurring themes (money, resettlement, stress); for AMBERLINE, resettlement and stress recur on 10 and 17 Nov. No score. *(Branch)* |

| **Added** | Decisions the system feeds (v2) | PRD 3.1 names two moments: authorizing the next high-risk meeting and the CMO's dissemination. Both are now explicit, recorded decisions: the Chief of Station chooses Go / Go with conditions / Postpone / Stand down (Go is locked while flags are open or a dismissal awaits second review), and the CMO chooses Disseminate / with a caveat / Hold (locked until every flag is ruled). *(v2)* |
| **Added** | Case officers hold their asset's file (v2) | The case officer runs the asset, so they see its background, family and routine. The Station's CI watch points and past testing stay with validation. *(v2)* |

## 5. Agent architecture

| Status | Item | Detail |
|---|---|---|
| **Changed** | How Claude is called | The PRD says the build uses Claude through the Anthropic API. The prototype also runs through a personal Claude Code login (Claude Agent SDK, locked down: no shell, files or web; only the five read-only checks). API-key mode still exists. The WIRED report of 29 Oct 2026 (a contractor's personal Claude agent on a Pentagon system) is the same pattern. Mitigation: every read records which AI did it (RT-9), and fielding needs an organisational account. |
| **Built** | Human in the loop | Built, and strengthened: rule checks overrule the model (G2 dropped 38 unsupported citation attempts in 7 reads), plus the second-person countersign. |
| **Added** | Visible agency | A live work log, replay, "What AAVS decided", a comparison with a fixed script on the same package, a retrieval ledger, and a per-claim chain (claim → AAVS chose → records → verdict → rule check → person). Added because user testing found the AI's role hard to see. *(Merged / Branch)* |

| **Added** | Agent controls (v3) | One page, for every role, that answers three questions about the AI on screen: what it decides (and the five decisions that stay with named officers), what catches it when it is confidently wrong (two layers of code, three of people, with this deployment's counts, and the stated limits RT-8 and RT-11), and whose access it runs under (the officer who starts the read, the declared model identity, seven read-only sources and what it cannot reach). The PRD described these controls in §5.6 and §9 but never asked for them to be visible in one place; the WIRED report and the Week 13 questions showed they must be. The description comes from the code (`aavs/agent_card.py`); the numbers are counted from the app's own tables; case officers and the CMO see no query or flag counts. The audit log now also says how many of an officer's entries are AAVS's queries run under that officer's access. *(v3)* |
| **Added** | The meeting on the clock (v3) | The PRD's sample packet (Appendix B) shows evidence claim by claim. On the findings page every timed record AAVS pulled for the meeting (phone pings, transit taps, countersurveillance sightings, imagery) now also sits on one clock against the window the asset's account covers, with a map. It is built only from the read's stored evidence and changes no finding. Added because an audience could not see, claim by claim, that the same evening was being described. *(v3)* |

## 6. Data and tool requirements

| Status | Item | Detail |
|---|---|---|
| **Changed** | Open-source check | The PRD (§6.2) says the prototype "searches real Czech and English press by date". The built prototype uses a **synthetic press archive**, because the stories in our synthetic packages do not exist in real news, so a live search would test nothing. The code supports live search (Tavily, Brave, GDELT) when a key is set. |
| **Built** | Location, countersurveillance, prior reporting, other sources | Synthetic, over real Prague streets, as specified. |
| **Added** | Demo data | Five extra synthetic meetings and a Station Prague scenario (two assets whose reporting starts to echo), so the demo has a story. |
| **Added** | Asset files and debrief history | A detailed synthetic file on each asset: background, family, career, recruitment, motivation, payments, access, routine, devices, past testing and the Station's watch points. Nine dated debrief statements (family, routine, access, colleagues) in the demo's prior-reporting records, so AAVS can catch small inconsistencies during a live read. Demo data only: the blind-test data is untouched. *(Branch)* |
| **Added** | A ready-to-upload sample package | `data/demo/sample_upload/` (an urgent 17 Nov meeting) with matching records, so a live demo can run the whole flow: case officer upload → AAVS read → rulings → release → second review. *(Branch)* |
| **Added** | Demo Guide (v2) | A step-by-step coach panel for the live demo: 8 scenes, each with who to sign in as (one click), what to click, and one sentence to say. Plus "Draft from the evidence" for ruling reasons (the officer still edits and owns them). *(v2)* |
| **Changed** | Interface pass (v3) | Findings: a verdict bar that filters the list, chips on each row that say what is behind it, one Accept button with the other rulings beneath. Chief of Station: each meeting decision shows the asset's meetings in order with their rulings and what unlocks Go. Maps open on a dark basemap. Headings on working screens use the text face. Fixes found on the way: a demo tip's "Go" from the sign-in screen collapsed the layout; "Open this claim on its own page" and "Change" did nothing; the first click on a map pin could miss; an audit table column was clipped. *(v3)* |
| **Changed** | Demo reset | `./scripts/reset_demo.sh` now restores a saved state in which every package was read by Claude, so teammates see the AI panels without a Claude account. `--rules` rebuilds with rules-only reads. *(Branch)* |
| **Dropped** | Satellite imagery | Not in the PRD's sources (it appears only in the Curveball background). A good future source. |

## 7. Success metrics and the blind test

| Status | Item | Detail |
|---|---|---|
| **Changed** | Who seeds | The PRD called for an outside seeder. The team changed plan: James wrote clean packages, **Ryan** seeds and scores, and Kurt stays blind. |
| **Changed** | Dates | The PRD set hand-off by 1 Nov and testing 9–14 Nov. Hand-off was 15 Nov, with scoring planned for about 17 Nov. |
| **Changed** | Pre-hand-off QA | A Claude run on the clean set found a real bug (RT-10, the location check used the wrong phone), fixed before hand-off. Projected false flags on the clean set: 0.25 per package. |
| **Changed** | Speed target | The PRD says under 20 minutes per package. The scoring script reports packages over 10 minutes, which is stricter. Every read so far took under 5 minutes. |

## 8. Risks and limitations (from the red team, `docs/RED_TEAM_LOG.md`)

- **Independent review (16 Nov, v2):** a separate Claude Fable read-through of every screen and of the demo data found accuracy problems, all fixed:
  - "already public" was shown as "contradicted"
  - evidence strength counted unrelated records
  - the key evidence line restated the claim
  - a map contradicted its own finding
  - the meeting-hold rule only looked at the latest package
  - story dates and counts were inconsistent

  It also found that the same findings appeared in eight forms; the validation officer now has one findings page.
- **Reading changes from that review (v2):**
  - other-source reports are read within 7 days of the claim (no later reports leak into a read)
  - the Station's own filed reports from other assets the officer is cleared for are compared (two sources in the same words)
  - countersurveillance sightings support movement claims
- **Known limitation:** verdicts are uneven where evidence is partial (e.g. one transit tap marks a route claim "supported"). Left for after the blind test so the tested version is not tuned on test data.

- **Open by design (RT-8):** "Corroborated" means consistent with records, not true. A staged professional deception was not certified clean, but was not caught either.
- **Known limitation (RT-11):** the press check matches on a few generic words. It was deliberately not tuned on our own test data.
- **Coverage gaps:** about half the claims in the demo are unverifiable. Most are route details: the asset leaves the phone at home by design, and countersurveillance covers only part of the route. The app now sorts unverifiable claims into intelligence to corroborate, movement details, and personal details. *(Branch)*

## 9. Legal and ethical guardrails

- **Built:** no asset score anywhere (Guardrail 1).
- **Built:** case officers never see location or CI records.
- **Built:** location queries are limited to the asset's devices and the claim window.
- **Built:** case-officer devices are never queried.
- **Built:** append-only records.
- **Added (red team):** prompt-injection alert, cross-site protection, upload limits, random session key, AI identity in the audit log.
- **Changed:** the sign-in passphrase check exists but is off by default for the class demo (team decision).
