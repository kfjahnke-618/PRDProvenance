"""Exercises the Claude code path (extraction + planner loop) with a scripted
stand-in for the API, so it runs without a key. It checks the plumbing: tool
dispatch, audit/recording of checks, finding submission, nudging, bad inputs,
refusals, and that packet guardrails still apply to Claude's proposals."""
import json
import os
import tempfile
from types import SimpleNamespace as NS

import pytest

os.environ["AAVS_INSTANCE_DIR"] = tempfile.mkdtemp(prefix="aavs-claude-test-")
os.environ.pop("BRAVE_API_KEY", None)

from aavs import access, cli, config, llm  # noqa: E402
from aavs.packet import load_packet  # noqa: E402
from aavs.pipeline import run_validation  # noqa: E402


def text_resp(text):
    return NS(stop_reason="end_turn", content=[NS(type="text", text=text)])


def tool_resp(*calls):
    return NS(stop_reason="tool_use", content=[NS(type="tool_use", id=f"tu_{i}_{name}", name=name, input=inp)
                                               for i, (name, inp) in enumerate(calls)])


class FakeClaude:
    """Returns extraction JSON for the two documents, then a scripted planner run."""

    def __init__(self, planner_script):
        self.script = planner_script
        self.calls = []

    def __call__(self, **kw):
        self.calls.append(kw)
        if "output_config" in kw and "format" in kw.get("output_config", {}):
            doc = kw["messages"][0]["content"]
            if "OPS_CABLE" in doc:
                claims = [
                    {"line_no": 13, "speaker": "asset", "claim_type": "behavioral",
                     "claim_text": "Asset left personal phone at home in Dejvice from 1740.",
                     "source_passage": "ASSET STATED they left their personal phone at home in Dejvice at approximately 1740",
                     "window_start": "2026-10-13T17:40:00", "window_end": "2026-10-13T19:30:00",
                     "places": ["Dejvice"], "topic": "phone", "needs_clarification": False, "clarification_reason": "", "notes": ""},
                    {"line_no": 17, "speaker": "officer_observation", "claim_type": "behavioral",
                     "claim_text": "Asset arrived on time.", "source_passage": "Asset arrived on time",
                     "window_start": "", "window_end": "", "places": [], "topic": "arrival", "needs_clarification": False, "clarification_reason": "", "notes": ""},
                    {"line_no": 19, "speaker": "asset", "claim_type": "behavioral",
                     "claim_text": "Lebedev is probably GRU.", "source_passage": "a newly arrived second secretary named Lebedev",
                     "window_start": "", "window_end": "", "places": [], "topic": "personnel", "needs_clarification": False, "clarification_reason": "", "notes": ""},
                    {"line_no": 16, "speaker": "unclear", "claim_type": "behavioral",
                     "claim_text": "Promotion to deputy head.", "source_passage": "promoted on 1 October",
                     "window_start": "", "window_end": "", "places": [], "topic": "access", "needs_clarification": False, "clarification_reason": "", "notes": ""},
                    {"line_no": 99, "speaker": "asset", "claim_type": "behavioral", "claim_text": "hallucinated",
                     "source_passage": "nothing", "window_start": "", "window_end": "", "places": [], "topic": "x",
                     "needs_clarification": False, "clarification_reason": "", "notes": ""},
                ]
            else:
                claims = [{"line_no": 10, "speaker": "asset", "claim_type": "informational",
                           "claim_text": "Moscow ordered embassy Prague to reduce diplomatic staff by twelve by 30 November 2026.",
                           "source_passage": "Moscow has ordered the Russian embassy in Prague to reduce its diplomatic staff",
                           "window_start": "", "window_end": "", "places": [], "topic": "staffing", "needs_clarification": False, "clarification_reason": "", "notes": ""}]
            return text_resp(json.dumps({"claims": claims}))
        return self.script(kw)


@pytest.fixture(autouse=True)
def sequential_read(monkeypatch):
    monkeypatch.setattr(config, "READ_MODE", "sequential")   # the single-agent read; test_specialists.py tests the parallel one


@pytest.fixture(scope="module", autouse=True)
def setup():
    cli.main(["init"])
    cli.main(["load-samples", "--as-user", "u.co"])


def _claim_ids(kw):
    brief = kw["messages"][0]["content"]
    return json.loads(brief.split("withheld):\n", 1)[1].rsplit("\n\nPlan", 1)[0])


def test_claude_planner_loop(monkeypatch):
    state = {"turn": 0}

    def script(kw):
        state["turn"] += 1
        claims = {c["topic"]: c for c in _claim_ids(kw)}
        phone, staff, lebedev = claims["phone"]["claim_id"], claims["staffing"]["claim_id"], claims["personnel"]["claim_id"]
        if state["turn"] == 1:
            assert kw["tools"] and kw["system"]
            return tool_resp(
                ("check_location_records", {"claim_id": phone, "reason": "Phone-at-home claim with a time window.",
                                            "start": "2026-10-13T17:40:00", "end": "2026-10-13T19:30:00",
                                            "claimed_device_location": {"place": "Dejvice"}}),
                ("check_open_source", {"claim_id": staff, "reason": "Who published first?",
                                       "query": "Russian embassy Prague reduce diplomatic staff twelve", "report_date": "2026-10-13"}),
                ("check_location_records", {"claim_id": phone, "reason": "bad", "start": "2026-10-01T00:00:00",
                                            "end": "2026-10-01T01:00:00"}),           # outside window -> denied
                ("check_cross_source", {"claim_id": "NOPE", "reason": "x"}),          # unknown claim -> error
                ("check_prior_reporting", {"claim_id": lebedev}),                      # missing reason -> error
            )
        if state["turn"] == 2:
            results = {b["tool_use_id"]: b for b in kw["messages"][-1]["content"]}
            assert len(results) == 5
            loc = json.loads(results["tu_0_check_location_records"]["content"].split("\n", 1)[1])
            osint = json.loads(results["tu_1_check_open_source"]["content"].split("\n", 1)[1])
            assert results["tu_2_check_location_records"]["is_error"]
            assert results["tu_3_check_cross_source"]["is_error"] and results["tu_4_check_prior_reporting"]["is_error"]
            state["loc"], state["osint"] = loc, osint
            away = next(s for s in loc["signals"] if s["type"] == "device_away_from_claimed_location")
            return tool_resp(
                ("submit_finding", {"claim_id": phone, "status": "DISCREPANCY",
                                    "summary": "Pings place the phone away from Dejvice. The asset is clearly a double agent.",
                                    "evidence": [{"result_id": loc["result_id"], "record_id": away["record_ids"][0], "excerpt": "ping"}],
                                    "why_checks_selected": "location", "uncertainties": ["Does not show who carried it."]}),
                ("submit_finding", {"claim_id": staff, "status": "DISCREPANCY", "summary": "Invented contradiction.",
                                    "evidence": [{"result_id": "R-made-up", "record_id": "OS-0000", "excerpt": "x"}],
                                    "why_checks_selected": "osint", "uncertainties": []}),
            )
        if state["turn"] == 3:
            return text_resp("Findings submitted.")
        assert "No finding has been submitted yet" in kw["messages"][-1]["content"]
        assert lebedev in kw["messages"][-1]["content"]
        state["nudged"] = state.get("nudged", 0) + 1
        return text_resp("I could not check the remaining claim.")

    fake = FakeClaude(script)
    monkeypatch.setattr(llm, "create", fake)
    run_id = run_validation(access.get_user("u.vo"), "PKG-2026-1013", mode="claude")
    p = load_packet(run_id)
    assert p["run"]["status"] == "complete", p["run"]["error"]
    by_line = {(i["claim"]["filename"], i["claim"]["line_no"]): i for i in p["items"]}

    assert ("ops_cable.txt", 17) not in by_line          # officer observation is not an asset claim
    assert ("ops_cable.txt", 99) not in by_line          # claim citing a non-existent line is dropped
    assert state["nudged"] == 2                          # planner is reminded twice, then stops
    assert by_line[("ops_cable.txt", 16)]["finding"]["status"] == "NEEDS_CLARIFICATION"   # unclear speaker
    leb = by_line[("ops_cable.txt", 19)]["finding"]
    assert leb["status"] == "UNCHECKED" and "did not complete" in leb["summary"]          # no finding -> unchecked

    phone = by_line[("ops_cable.txt", 13)]["finding"]
    assert phone["status"] == "DISCREPANCY" and "double agent" not in phone["summary"]
    assert any("denied" in n for n in phone["checks_not_completed"])

    staff = by_line[("fir_0360.txt", 10)]["finding"]
    # Claude's fabricated citation is dropped, but the real who-published-first tool signal still raises the flag.
    assert staff["status"] == "DISCREPANCY"
    assert all(e["record_id"].startswith("OS-7") for e in staff["evidence"])
    assert any("G2: dropped citation" in n for n in staff["guardrail_notes"])


def test_claude_refusal_marks_run_failed(monkeypatch):
    def refuse(**kw):
        raise llm.LLMError("Claude declined the request (category: None).")
    monkeypatch.setattr(llm, "create", refuse)
    run_id = run_validation(access.get_user("u.vo"), "PKG-2026-1027", mode="claude")
    p = load_packet(run_id)
    assert p["run"]["status"] == "failed" and "declined" in p["run"]["error"]
    assert p["items"] == []          # a failed run never produces a clean-looking packet
