"""Command line interface.

  python -m aavs.cli init                       # build synthetic holdings + app DB, load users/assets
  python -m aavs.cli load-samples               # ingest the sample Prague meeting packages
  python -m aavs.cli run PKG-2026-1013          # run a validation read (as the validation officer)
  python -m aavs.cli packet RUN-xxxx            # print an evidence packet
  python -m aavs.cli evaluate --key KEY.json --packages DIR   # blind-test scoring (PRD 7)
"""
import argparse
import json
import sys
from pathlib import Path

from . import access, config, db
from .evaluate import format_report, score
from .ingest import load_package_dir
from .packet import load_packet
from .pipeline import run_validation


def cmd_init(args):
    extra = getattr(args, "holdings_extra", None)
    h = db.build_holdings(config.SYNTHETIC_DIR / "holdings.json", config.SYNTHETIC_DIR / "press_corpus.json", extra)
    if config.APP_DB.exists():
        config.APP_DB.unlink()
    db.init_app_db()
    with db.app_tx() as c:
        c.executemany("INSERT INTO users VALUES (?,?,?,?)",
                      [(u["user_id"], u["name"], u["role"], json.dumps(u["compartments"])) for u in h["users"]])
        c.executemany("INSERT INTO assets VALUES (?,?,?)",
                      [(a["asset_id"], a["cryptonym"], a["cover_position"]) for a in h["assets"]])
    print(f"Initialized {config.HOLDINGS_DB} (read-only holdings) and {config.APP_DB}.")


def cmd_blind_check(args):
    from .blind import check
    ok, report = check(Path(args.packages), Path(args.key) if args.key else None,
                       Path(args.holdings_extra) if args.holdings_extra else None, write_lines=args.write_lines)
    print(report)
    return 0 if ok else 1


def cmd_load_samples(args):
    uploader = access.get_user(args.as_user)
    for d in sorted(Path(args.dir).iterdir()):
        if (d / "manifest.json").exists():
            try:
                print("Loaded", load_package_dir(uploader, d))
            except ValueError as e:
                print("Skipped", d.name, "-", e)


def _print_packet(run_id):
    p = load_packet(run_id)
    r = p["run"]
    print(f"\nEVIDENCE PACKET {run_id}  package={r['package_id']}  mode={r['mode']}  status={r['status']}  {r['duration_s']}s")
    if r["error"]:
        print("ERROR:", r["error"])
    print("Counts:", p["counts"], "\n(No asset reliability score is produced; rulings are reserved for the validation officer.)")
    for it in p["items"]:
        c, f = it["claim"], it["finding"]
        print("\n" + "-" * 78)
        print(f"[{f['status'] if f else '?'}] {c['filename']} L{c['line_no']} ({c['claim_type']}): {c['source_passage']}")
        if not f:
            continue
        for e in f["evidence"]:
            print(f"   evidence {e['check']}:{e['record_id']} - {e['excerpt'][:160]}")
        for ch in f["checks_selected"]["checks"]:
            print(f"   check {ch['check']} [{ch['status']}, {ch['records_returned']} rec] why: {ch['reason'][:110]}")
        if f["summary"]:
            print("   summary:", f["summary"][:400])
        for u in f["uncertainties"]:
            print("   uncertainty:", u)
        for n in f["checks_not_completed"]:
            print("   NOT COMPLETED:", n)
        for n in f["guardrail_notes"]:
            print("   guardrail:", n)


def cmd_run(args):
    user = access.get_user(args.as_user)
    run_id = run_validation(user, args.package_id, mode=args.mode)
    _print_packet(run_id)


def cmd_packet(args):
    _print_packet(args.run_id)


def cmd_evaluate(args):
    key = json.loads(Path(args.key).read_text())
    vo = access.get_user(args.as_user)
    uploader = access.get_user(args.uploader)
    if args.packages:
        for d in sorted(Path(args.packages).iterdir()):
            if (d / "manifest.json").exists():
                try:
                    load_package_dir(uploader, d)
                except ValueError as e:
                    print("note:", e)
    runs = {pid: run_validation(vo, pid, mode=args.mode) for pid in key["packages"]}
    result = score(key, runs)
    print(format_report(result))
    if args.out:
        Path(args.out).write_text(json.dumps(result, indent=2, default=str))
    return 0 if all(result["passed"].values()) else 1


def cmd_network(args):
    from .network import analyze
    r = analyze(access.get_user(args.as_user))
    print(f"Items considered: {r['items_considered']}\n{r['caveat']}\n")
    for c in r["clusters"]:
        print(f"{c['cluster_id']}  sources={', '.join(c['sources'])}  first={c['first_reported']} ({c['first_source']})  span={c['span_days']}d")
        for i in c["indicators"]:
            print("   indicator:", i)
        for m in c["members"]:
            print(f"   {m['date']}  {m['source']:<12} {m['item_id']:<18} {m['text'][:90]}")
    for pr in r["pairs"]:
        if pr["count"] >= 2:
            print(f"\nREPEATED ALIGNMENT {pr['sources'][0]} <-> {pr['sources'][1]} in {pr['count']} stories ({', '.join(pr['clusters'])})")


def cmd_osint_probe(args):
    """Empirically confirm the web search API date-filters Czech-language outlets (PRD 6.3)."""
    from urllib.parse import urlparse
    from .tools import _web_search
    backend = config.osint_backend()
    if backend == "offline":
        print("No TAVILY_API_KEY or BRAVE_API_KEY set; nothing to probe.")
        return 1
    rows = _web_search(backend, args.query, args.start, args.end, "cs")
    dated = [r for r in rows if r.get("published")]
    inside = [r for r in dated if args.start <= r["published"] <= args.end]
    czech = [r for r in rows if any(urlparse(r["url"] or "").netloc.endswith(d) for d in config.CZECH_OUTLETS)]
    print(f"backend={backend} query={args.query!r} window={args.start}..{args.end}")
    for r in rows:
        print(f"  {r['published'] or 'undated':10}  {r['outlet']:28}  {(r['title'] or '')[:70]}")
    print(f"\nresults={len(rows)}  dated={len(dated)}  inside_window={len(inside)}  on_czech_outlet_list={len(czech)}")
    ok = rows and len(inside) == len(rows) and len(czech) == len(rows)
    print("PASS: every result is a dated Czech outlet inside the window." if ok else
          "CHECK: some results are undated, outside the window or off the outlet list; review before relying on dates.")
    return 0 if ok else 1


def main(argv=None):
    ap = argparse.ArgumentParser(prog="aavs")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("init")
    s.add_argument("--holdings-extra", help="seeder's extra evidence records (JSON) merged into the synthetic holdings")
    s.set_defaults(fn=cmd_init)
    s = sub.add_parser("blind-check", help="validate seeded packages, answer key and holdings overlay before scoring")
    s.add_argument("--packages", required=True)
    s.add_argument("--key")
    s.add_argument("--holdings-extra")
    s.add_argument("--write-lines", action="store_true", help="write line_numbers.txt into each package folder")
    s.set_defaults(fn=cmd_blind_check)
    s = sub.add_parser("load-samples")
    s.add_argument("--dir", default=str(config.PACKAGES_DIR))
    s.add_argument("--as-user", default="u.co")
    s.set_defaults(fn=cmd_load_samples)
    s = sub.add_parser("run")
    s.add_argument("package_id")
    s.add_argument("--as-user", default="u.vo")
    s.add_argument("--mode", choices=["claude", "claude_code", "offline"])
    s.set_defaults(fn=cmd_run)
    s = sub.add_parser("packet")
    s.add_argument("run_id")
    s.set_defaults(fn=cmd_packet)
    s = sub.add_parser("evaluate")
    s.add_argument("--key", required=True)
    s.add_argument("--packages", help="directory of package folders to ingest first")
    s.add_argument("--as-user", default="u.vo")
    s.add_argument("--uploader", default="u.cmo")
    s.add_argument("--mode", choices=["claude", "claude_code", "offline"])
    s.add_argument("--out")
    s.set_defaults(fn=cmd_evaluate)
    s = sub.add_parser("osint-probe", help="check that web search date-filters Czech outlets")
    s.add_argument("--query", default="ruské velvyslanectví Praha diplomaté")
    s.add_argument("--start", default="2024-01-01")
    s.add_argument("--end", default="2024-06-30")
    s.set_defaults(fn=cmd_osint_probe)
    s = sub.add_parser("network", help="station-wide cross-asset alignment view (M10)")
    s.add_argument("--as-user", default="u.cos")
    s.set_defaults(fn=cmd_network)
    args = ap.parse_args(argv)
    try:
        return args.fn(args) or 0
    except access.AccessDenied as e:
        print("ACCESS DENIED:", e, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
