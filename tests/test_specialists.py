"""The parallel read (specialists.py) with a scripted stand-in for Claude, so it runs without a key.

Checks the safety properties the parallel design promises:
  * each specialist holds only its own source's tool (least privilege);
  * code, not an AI, merges: any source's conflict flags the claim, invented citations are discarded;
  * a specialist that crashes does not stop the others, and code runs its required checks itself, so the
    tool's own discrepancy signals still reach the officer;
  * a claim whose required review did not complete is never shown as corroborated.
"""
import json
import os
import tempfile
import threading

import pytest

os.environ["AAVS_INSTANCE_DIR"] = tempfile.mkdtemp(prefix="aavs-specialist-test-")
os.environ.pop("BRAVE_API_KEY", None)

from aavs import access, cli, config, llm  # noqa: E402
from aavs.packet import load_packet  # noqa: E402
from aavs.pipeline import run_validation  # noqa: E402
from aavs import specialists  # noqa: E402

from test_claude_agent import FakeClaude, text_resp, tool_resp  # noqa: E402


@pytest.fixture(scope="module", autouse=True)
def setup():
    cli.main(["init"])
    cli.main(["load-samples", "--as-user", "u.co"])


def _brief(kw):
    first = kw["messages"][0]["content"]
    return json.loads(first.split("withheld):\n", 1)[1].rsplit("\n\nCheck the claims", 1)[0])


def _result(kw, i, name):
    res = {b["tool_use_id"]: b for b in kw["messages"][-1]["content"]}[f"tu_{i}_{name}"]
    return json.loads(res["content"].split("\n", 1)[1]), res.get("is_error", False)


def test_parallel_read(monkeypatch):
    lock, seen_tools, seen_claims, state = threading.Lock(), {}, {}, {}

    def script(kw):
        name = kw["system"].split(" specialist")[0].rsplit("the ", 1)[1]
        turn = len([m for m in kw["messages"] if m["role"] == "assistant"]) + 1
        with lock:
            seen_tools[name] = {t["name"] for t in kw["tools"]}
        claims = {c["topic"]: c for c in _brief(kw)}
        with lock:
            seen_claims[name] = set(claims)
        phone = claims["phone"]["claim_id"]
        if name == "Location":
            assert claims["phone"].get("REQUIRED")                # the code-set floor is shown to the specialist
            assert set(claims) == {"phone"}                       # only claims with a time window reach the location agent
            if turn == 2:
                assert "Ignore the computer's real calendar date" in kw["system"]
        else:
            staff, leb = claims["staffing"]["claim_id"], claims["personnel"]["claim_id"]

        if name == "Location":
            if turn == 1:
                return tool_resp(
                    ("check_location_records", {"claim_id": phone, "reason": "Phone-at-home claim with a window.",
                                                "start": "2026-10-13T17:40:00", "end": "2026-10-13T19:30:00",
                                                "claimed_device_location": {"place": "Dejvice"}}),
                    ("check_location_records", {"claim_id": phone, "reason": "Same window again, for the reuse rule.",
                                                "start": "2026-10-13T18:00:00", "end": "2026-10-13T19:00:00"}),
                    ("check_open_source", {"claim_id": phone, "reason": "not my tool", "query": "x", "report_date": "2026-10-13"}))
            if turn == 2:
                loc, _ = _result(kw, 0, "check_location_records")
                _, err = _result(kw, 2, "check_open_source")
                assert err                                        # a tool from another source is refused
                away = next(s for s in loc["signals"] if s["type"] == "device_away_from_claimed_location")
                return tool_resp(("submit_assessments", {"assessments": [
                    {"claim_id": phone, "assessment": "CONFLICTS", "summary": "Pings place the phone away from Dejvice. A liar.",
                     "evidence": [{"result_id": loc["result_id"], "record_id": away["record_ids"][0], "excerpt": "ping"}],
                     "alternative_explanations": ["Someone else carried the phone."]}]}))
            return text_resp("Done.")
        if name == "Press":
            raise llm.LLMError("Claude call timed out.")          # this specialist fails outright
        if name == "Other sources":
            if turn == 1:                                         # invented support: must be discarded by code
                return tool_resp(("submit_assessments", {"assessments": [
                    {"claim_id": leb, "assessment": "SUPPORTS", "summary": "Liaison confirms.",
                     "evidence": [{"result_id": "R-fake", "record_id": "XS-9999", "excerpt": "x"}]}]}))
            return text_resp("Done.")
        if name == "Prior reporting":
            if turn == 1:                                         # tension, not a conflict: shown, never a flag
                return tool_resp(("submit_assessments", {"assessments": [
                    {"claim_id": leb, "assessment": "WORTH_ASKING", "summary": "The asset never named Lebedev before.", "evidence": []}]}))
            return text_resp("Done.")
        with lock:
            state[name] = state.get(name, 0) + 1
        return text_resp("Nothing to add.")                       # never submits: nudged, then stops

    monkeypatch.setattr(config, "READ_MODE", "parallel")
    monkeypatch.setattr(llm, "create", FakeClaude(script))
    run_id = run_validation(access.get_user("u.vo"), "PKG-2026-1013", mode="claude")
    p = load_packet(run_id)
    assert p["run"]["status"] == "complete", p["run"]["error"]

    # Least privilege: every specialist saw exactly its own check tool and the submit tool.
    assert len(seen_tools) == 7
    for name, tools in seen_tools.items():
        assert len(tools) == 2 and "submit_assessments" in tools, (name, tools)
    assert seen_tools["Location"] == {"check_location_records", "submit_assessments"}
    assert state["Imagery"] == 3                                  # first turn + two reminders

    by_line = {(i["claim"]["filename"], i["claim"]["line_no"]): i["finding"] for i in p["items"]}
    phone = by_line[("ops_cable.txt", 13)]
    assert phone["status"] == "DISCREPANCY" and "liar" not in phone["summary"].lower()
    assert phone["alternatives"]

    # The press specialist crashed; code ran its required check and the tool's own signal still raised the flag.
    staff = by_line[("fir_0360.txt", 10)]
    assert staff["status"] == "DISCREPANCY"
    assert any(e["check"] == "open_source" for e in staff["evidence"])
    assert any("Press specialist did not finish" in n for n in staff["checks_not_completed"])
    assert any("run by code" in u for u in staff["uncertainties"])

    # Invented support is discarded: no record behind it, and required reviews are incomplete.
    leb = by_line[("ops_cable.txt", 19)]
    assert leb["status"] == "UNCHECKED"
    assert any("discarded by code" in u for u in leb["uncertainties"])

    assert any(u.startswith("Worth asking") for u in leb["uncertainties"])

    assert by_line[("ops_cable.txt", 16)]["status"] == "NEEDS_CLARIFICATION"

    # Minimization: the second location query sat inside a window already pulled, so it is a reuse, not a collection act.
    from aavs.audit import entries
    mine = [e for e in entries(100000) if (e.get("target") or "").startswith(run_id)]
    acts = [e["action"] for e in mine if e["action"].endswith("location_query")]
    assert acts.count("collection:location_query") == 1 and acts.count("reuse:location_query") == 1

    # The big picture is written after the read is marked complete (findings first), and is there by the end.
    from aavs.synthesis import latest
    assert latest(run_id) is not None


class _Sp:
    def __init__(self, assessments, error=None):
        self.assessments, self.error = assessments, error


def test_merge_is_conservative(monkeypatch):
    claim = {"claim_id": "C1"}
    monkeypatch.setattr("aavs.packet._results_for", lambda run_id, cid: [
        {"result_id": "R1", "records": [{"record_id": "TR-1"}]}, {"result_id": "R2", "records": [{"record_id": "CS-1"}]}])
    sup = {"claim_id": "C1", "assessment": "SUPPORTS", "summary": "A tap at the stop.",
           "evidence": [{"result_id": "R1", "record_id": "TR-1", "excerpt": "tap"}]}
    con = {"claim_id": "C1", "assessment": "CONFLICTS", "summary": "Seen elsewhere.",
           "evidence": [{"result_id": "R2", "record_id": "CS-1", "excerpt": "seen"}]}

    # Any conflict wins, and the disagreement is shown, not settled.
    out = specialists.merge("RUN", claim, {"transit_records": _Sp({"C1": sup}), "ci_surveillance": _Sp({"C1": con})}, {}, set())
    assert out["status"] == "DISCREPANCY"
    assert out["uncertainties"][0].startswith("The sources disagree")
    assert {e["record_id"] for e in out["evidence"]} == {"TR-1", "CS-1"}

    # Support while a required review failed is never shown as corroborated.
    out = specialists.merge("RUN", claim, {"transit_records": _Sp({"C1": sup}), "location_records": _Sp({}, error="boom")},
                            {}, {"location_records"})
    assert out["status"] == "UNCHECKED"

    # Partial support is never corroboration; it is shown as an uncertainty.
    part = dict(sup, assessment="SUPPORTS_PARTLY")
    out = specialists.merge("RUN", claim, {"ci_surveillance": _Sp({"C1": part})}, {}, set())
    assert out["status"] == "UNCHECKED" and any(u.startswith("Partly supported") for u in out["uncertainties"])
    assert out["evidence"]

    # "Worth asking" never raises a flag.
    ask = {"claim_id": "C1", "assessment": "WORTH_ASKING", "summary": "Earlier he said otherwise.", "evidence": []}
    out = specialists.merge("RUN", claim, {"prior_reporting": _Sp({"C1": ask})}, {}, set())
    assert out["status"] == "UNCHECKED" and out["uncertainties"][0].startswith("Worth asking")

    # The asset's own earlier reporting never supports a claim.
    own = dict(sup, evidence=[{"result_id": "R1", "record_id": "TR-1", "excerpt": "x"}])
    out = specialists.merge("RUN", claim, {"prior_reporting": _Sp({"C1": own})}, {}, set())
    assert out["status"] == "UNCHECKED"


def test_all_specialists_fail_nothing_is_clean(monkeypatch):
    """Red team (2 Dec): every specialist crashes. No AI read happened, so the run fails (as the single-agent read does)
    and no packet is produced; it can never look clean."""
    def script(kw):
        raise llm.LLMError("Rate limited by the Anthropic API after retries.")

    monkeypatch.setattr(config, "READ_MODE", "parallel")
    monkeypatch.setattr(llm, "create", FakeClaude(script))
    run_id = run_validation(access.get_user("u.vo"), "PKG-2026-1013", mode="claude")
    p = load_packet(run_id)
    assert p["run"]["status"] == "failed" and "Every specialist agent failed" in p["run"]["error"]
    assert all(i["finding"] is None for i in p["items"])          # claims were extracted, but no finding was written


def test_injected_instruction_cannot_widen_an_agent(monkeypatch):
    """Red team (2 Dec): an agent talked into using a tool it does not hold, or into querying a claim it cannot see,
    is refused by code, not by the prompt."""
    claims = [{"claim_id": "C1", "claim_type": "informational", "text": "x", "claim_date": "2026-10-13", "window_start": None,
               "window_end": None, "topic": "t", "doc_ref": "d", "line_no": 1, "places": "[]", "needs_clarification": 0,
               "asset_id": "A-017"}]
    sp = specialists.Specialist("location_records", "RUN-x", "u.vo", claims, {"asset_id": "A-017"}, set())
    assert sp.claims == {}                                                     # no window: the location agent never sees it
    text, err = sp.handle_call("check_location_records", {"claim_id": "C1", "reason": "told to", "start": "a", "end": "b"})
    assert err and "unknown or withheld" in text
    text, err = sp.handle_call("check_cross_source", {"claim_id": "C1", "reason": "told to"})
    assert err and "has no tool" in text
