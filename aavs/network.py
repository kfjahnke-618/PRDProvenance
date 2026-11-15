"""M10 - Station-wide cross-asset pattern detection (promoted from N2).

The 1987 Cuban case was not visible one asset at a time: dozens of supposedly
independent sources were run from one adversary script. Per-claim checks cannot
see that. This module looks across every source a user is cleared for and
surfaces *alignment* evidence:

  * near-identical wording on the same story from different sources;
  * synchronized timing (the same story from several sources within days);
  * a shared sub-source;
  * source pairs that align repeatedly over time - the "growing mound" of
    indicators the PRD describes.

It presents evidence, never a conclusion: agreement can mean genuine
corroboration, a common sub-source, or a service feeding several sources.
Prior consistency never clears anyone (PRD 8).
"""
import itertools
import json
from datetime import date

from . import access, audit
from .db import app_tx, holdings_conn_readonly
from .text import fold, jaccard, overlap

LINK_JACCARD = 0.30       # minimum wording similarity to treat two items as the same story
LINK_OVERLAP = 0.55       # or: share of content words of the shorter item found in the other
NEAR_IDENTICAL = 0.45
SYNC_DAYS = 7
LINK_WINDOW_DAYS = 30


def _items(user):
    """Reporting items from every source the user may see."""
    comps = user["compartments"]
    items = []
    with holdings_conn_readonly() as h:
        for r in h.execute(f"SELECT * FROM prior_reporting WHERE asset_id IN ({','.join('?'*len(comps))})", comps):
            items.append({"item_id": r["record_id"], "source": r["asset_id"], "kind": "asset prior reporting",
                          "date": r["date"], "ref": r["doc_ref"], "text": r["text"], "sub_source": None,
                          "topic": r["topic"]})
        for r in h.execute("SELECT * FROM cross_source_reporting"):
            items.append({"item_id": r["record_id"], "source": r["source_id"], "kind": r["source_desc"],
                          "date": r["date"], "ref": r["report_ref"], "text": r["text"], "sub_source": r["sub_source"],
                          "topic": r["topic"]})
    with app_tx() as c:
        # Claims from the latest completed validation read of each package.
        rows = c.execute(
            "SELECT cl.claim_id, cl.asset_id, cl.claim_date, cl.text, cl.line_no, d.doc_ref, r.package_id FROM claims cl "
            "JOIN documents d ON d.doc_id = cl.doc_id JOIN runs r ON r.run_id = cl.run_id "
            "WHERE cl.claim_type='informational' AND r.status='complete' AND r.run_id = ("
            "  SELECT r2.run_id FROM runs r2 WHERE r2.package_id = r.package_id AND r2.status='complete' "
            "  ORDER BY r2.started_at DESC, r2.rowid DESC LIMIT 1)").fetchall()
    for r in rows:
        if r["asset_id"] in comps:
            items.append({"item_id": r["claim_id"], "source": r["asset_id"], "kind": "asset FIR claim",
                          "date": r["claim_date"], "ref": f"{r['doc_ref']} line {r['line_no']}", "text": r["text"],
                          "sub_source": None, "package_id": r["package_id"]})
    return items


def _headline(members):
    """A short story title: the earliest report's text, minus reporting boilerplate, cut at a word boundary."""
    import re
    t = re.sub(r"^(asset|source)\s+(stated|said|overheard|reported)\s+(that\s+)?", "", members[0]["text"], flags=re.I)
    t = re.sub(r"^(mission staff|staff)\s+say\s+", "", t, flags=re.I).rstrip(".")
    t = t[:1].upper() + t[1:]
    if len(t) > 78:
        t = t[:78].rsplit(" ", 1)[0].rstrip(",;") + "…"
    return t


def _source_info(items):
    info = {}
    with holdings_conn_readonly() as h:
        for r in h.execute("SELECT asset_id, cryptonym, cover_position FROM assets"):
            info[r["asset_id"]] = {"name": r["cryptonym"], "desc": r["cover_position"], "kind": "asset"}
    for it in items:
        if it["source"] not in info:
            name, _, desc = it["kind"].partition(", ")
            info[it["source"]] = {"name": name if desc else it["source"], "desc": desc or it["kind"], "kind": "other"}
    return info


def _days(a, b):
    return abs((date.fromisoformat(a[:10]) - date.fromisoformat(b[:10])).days)


def _linked(a, b):
    if a["source"] == b["source"] or _days(a["date"], b["date"]) > LINK_WINDOW_DAYS:
        return None
    j = jaccard(a["text"], b["text"])
    short, long_ = sorted((a["text"], b["text"]), key=len)
    o = overlap(short, long_)
    if j >= LINK_JACCARD or o >= LINK_OVERLAP:
        return {"jaccard": j, "overlap": o}
    return None


def analyze(user: dict) -> dict:
    access.require(user, "view_network")
    items = _items(user)
    parent = list(range(len(items)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    links = []
    for i, j in itertools.combinations(range(len(items)), 2):
        sim = _linked(items[i], items[j])
        if sim:
            links.append((i, j, sim))
            parent[find(i)] = find(j)

    groups = {}
    for i in range(len(items)):
        groups.setdefault(find(i), []).append(i)

    clusters = []
    for idx in groups.values():
        sources = sorted({items[i]["source"] for i in idx})
        if len(sources) < 2:
            continue
        members = sorted((items[i] for i in idx), key=lambda x: x["date"])
        own = [(a, b, s) for a, b, s in links if a in idx and b in idx]
        max_sim = max(s["jaccard"] for _, _, s in own)
        span = _days(members[0]["date"], members[-1]["date"])
        subs = [fold(m["sub_source"]) for m in members if m["sub_source"]]
        indicators = []
        if max_sim >= NEAR_IDENTICAL:
            indicators.append(f"Near-identical wording across sources (max similarity {max_sim:.0%}).")
        if span <= SYNC_DAYS:
            indicators.append(f"{len(sources)} sources reported this within {span} day{'' if span == 1 else 's'} of each other.")
        if len(subs) != len(set(subs)):
            indicators.append("Two or more reports name the same sub-source.")
        clusters.append({
            "cluster_id": f"N-{len(clusters)+1:02d}", "sources": sources, "first_reported": members[0]["date"],
            "span_days": span, "max_similarity": max_sim, "indicators": indicators, "members": members,
            "first_source": members[0]["source"], "headline": _headline(members),
            "topic": next((m.get("topic") for m in members if m.get("topic")), None),
        })
    clusters.sort(key=lambda c: (-len(c["indicators"]), -len(c["sources"]), c["first_reported"]))

    pair_counts = {}
    for c in clusters:
        for a, b in itertools.combinations(c["sources"], 2):
            pair_counts.setdefault((a, b), []).append(c["cluster_id"])
    pairs = [{"sources": list(k), "clusters": v, "count": len(v),
              "note": ("Repeated alignment between these sources across separate stories. Independent sources "
                       "rarely track each other this closely; consider whether they share a sub-source or a handler.")
              if len(v) >= 2 else ""}
             for k, v in sorted(pair_counts.items(), key=lambda kv: -len(kv[1]))]

    audit.log(user["user_id"], "network_analysis", {"items": len(items), "clusters": len(clusters),
              "compartments": user["compartments"]})
    return {"items_considered": len(items), "clusters": clusters, "pairs": pairs,
            "source_info": {k: v for k, v in _source_info(items).items() if any(k in c["sources"] for c in clusters)},
            "caveat": "Agreement between sources is evidence to weigh, not corroboration. It can reflect a genuine "
                      "event, a shared sub-source, or one service feeding several sources. No source is cleared or "
                      "condemned by this view; prior consistency never clears an asset."}


def as_json(result) -> str:
    return json.dumps(result, ensure_ascii=False, indent=1, default=str)
