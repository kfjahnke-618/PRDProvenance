"""Blind-test scoring against the seeder's answer key (PRD 7).

Answer-key format (JSON):
{
  "packages": {
    "<package_id>": {
      "clean": true|false,
      "discrepancies": [{"id": "D1", "doc": "<filename>", "line": <physical line no>, "kind": "...", "desc": "..."}],
      "unverifiable":  [{"doc": "<filename>", "line": <physical line no>}]
    }
  }
}
"""
import json

from .packet import load_packet

TARGETS = {"detection_rate": 0.80, "false_flags_per_clean_package": 1.0, "traceability": 1.0,
           "unchecked_honesty": 1.0, "max_minutes_per_package": 10.0}


def _by_line(packet):
    out = {}
    for it in packet["items"]:
        out.setdefault((it["claim"]["filename"], it["claim"]["line_no"]), []).append(it)
    return out


def score(key: dict, runs: dict[str, str]) -> dict:
    """runs maps package_id -> run_id."""
    planted = detected = clean_pkgs = clean_flags = flags = traceable = unv = unv_ok = 0
    over_time, details = 0, []
    for pkg_id, spec in key["packages"].items():
        run_id = runs.get(pkg_id)
        if not run_id:
            details.append({"package": pkg_id, "error": "not run"})
            continue
        p = load_packet(run_id)
        lines = _by_line(p)
        minutes = (p["run"]["duration_s"] or 0) / 60
        over_time += minutes > TARGETS["max_minutes_per_package"]
        d = {"package": pkg_id, "run_id": run_id, "minutes": round(minutes, 2), "run_status": p["run"]["status"],
             "missed": [], "false_flags": [], "unchecked_failures": []}
        for disc in spec.get("discrepancies", []):
            planted += 1
            hit = any(i["finding"] and i["finding"]["is_flag"] for i in lines.get((disc["doc"], disc["line"]), []))
            detected += hit
            if not hit:
                d["missed"].append(disc)
        pkg_flags = [i for i in p["items"] if i["finding"] and i["finding"]["is_flag"]]
        if spec.get("clean"):
            clean_pkgs += 1
            clean_flags += len(pkg_flags)
            d["false_flags"] = [f"{i['claim']['filename']} L{i['claim']['line_no']}: {i['finding']['status']}" for i in pkg_flags]
        for i in pkg_flags:
            flags += 1
            ok_line = i["claim"]["source_passage"].strip() != "" and i["claim"]["line_no"] > 0
            ok_rec = len(i["finding"]["evidence"]) > 0 and all(e.get("record") for e in i["finding"]["evidence"])
            traceable += ok_line and ok_rec
        for u in spec.get("unverifiable", []):
            unv += 1
            items = lines.get((u["doc"], u["line"]), [])
            good = bool(items) and all(i["finding"] and i["finding"]["status"] in ("UNCHECKED", "NEEDS_CLARIFICATION")
                                       for i in items)
            unv_ok += good
            if not good:
                d["unchecked_failures"].append({**u, "got": [i["finding"]["status"] if i["finding"] else None for i in items] or "no claim extracted"})
        details.append(d)
    m = {
        "detection_rate": round(detected / planted, 3) if planted else None,
        "false_flags_per_clean_package": round(clean_flags / clean_pkgs, 3) if clean_pkgs else None,
        "traceability": round(traceable / flags, 3) if flags else None,
        "unchecked_honesty": round(unv_ok / unv, 3) if unv else None,
        "packages_over_time_limit": over_time,
    }
    passed = {
        "detection_rate": m["detection_rate"] is not None and m["detection_rate"] >= TARGETS["detection_rate"],
        "false_flags_per_clean_package": m["false_flags_per_clean_package"] is None or m["false_flags_per_clean_package"] < TARGETS["false_flags_per_clean_package"],
        "traceability": m["traceability"] is None or m["traceability"] >= 1.0,
        "unchecked_honesty": m["unchecked_honesty"] is None or m["unchecked_honesty"] >= 1.0,
        "speed": over_time == 0,
    }
    return {"metrics": m, "passed": passed, "targets": TARGETS, "counts": {
        "planted": planted, "detected": detected, "clean_packages": clean_pkgs, "flags": flags,
        "unverifiable": unv}, "details": details}


def format_report(result: dict) -> str:
    m, p = result["metrics"], result["passed"]
    rows = [
        ("Detection rate (>= 80%)", m["detection_rate"], p["detection_rate"]),
        ("False flags per clean package (< 1)", m["false_flags_per_clean_package"], p["false_flags_per_clean_package"]),
        ("Evidence traceability (100%)", m["traceability"], p["traceability"]),
        ("Unchecked claims reported as unchecked (100%)", m["unchecked_honesty"], p["unchecked_honesty"]),
        ("Packages over 10 min", m["packages_over_time_limit"], p["speed"]),
    ]
    out = ["AAVS blind-test score", "=" * 60]
    for name, val, ok in rows:
        out.append(f"{'PASS' if ok else 'FAIL'}  {name:<48} {val}")
    out.append("")
    for d in result["details"]:
        out.append(json.dumps(d, ensure_ascii=False))
    return "\n".join(out)
