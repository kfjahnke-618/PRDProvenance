"""The seven read-only check sources (PRD 5.2, 6.2; transit and imagery added in v2).

Each check:
  * runs only through ``run_check`` which enforces guardrails, records the
    planner's stated reason (M2), audits the query (Guardrail 4) and stores the
    result so findings can cite it by result_id / record_id (Guardrail 2);
  * reads holdings through a ``mode=ro`` SQLite connection (Guardrail 6);
  * returns raw evidence records plus deterministic *signals*. A signal is the
    tool's own mechanical comparison (e.g. "ping LP-1003 is 1.9 km from the place
    the asset said the phone was"). Flags must rest on tool output, never on the
    model's say-so (PRD 8).

A failed check returns status "error" and the claim stays UNCHECKED (PRD 5.6).
"""
import json
import math
import re
import threading
import time
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timedelta

from . import audit, config
from .db import app_tx, holdings_conn_readonly
from .text import distinctive_match, fold, jaccard, overlap

CHECK_TYPES = {
    "location_records": "Cell-tower / device location holdings for the asset's OWN devices, limited to the claim's time window.",
    "open_source": "Date-filtered Czech/English press search: was this information public before the asset reported it (who published first)?",
    "prior_reporting": "The asset's own earlier reporting: drift, contradictions, changes in claimed access.",
    "cross_source": "Reporting from OTHER Station sources and liaison: agreement, contradiction, possible common sourcing.",
    "ci_surveillance": "Independent counterintelligence / countersurveillance observation of the asset.",
    "transit_records": "Public-transport smart-card taps (the Prague transit card registered to the asset), limited to the claim's time window: which stop, line and time the card was used.",
    "imagery": "Station imagery holdings: dated overhead or fixed-camera observations of named sites (vehicles, loading, people, activity). Tests claims about what happened at a place.",
}

EXTERNAL_CHECKS = {"location_records", "open_source", "cross_source", "ci_surveillance", "transit_records", "imagery"}


class CheckDenied(Exception):
    pass


# ---------------------------------------------------------------- helpers
def _dt(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", ""))


def _haversine_m(lat1, lon1, lat2, lon2) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def places():
    with holdings_conn_readonly() as h:
        rows = h.execute("SELECT * FROM places").fetchall()
    for r in rows:
        r["aliases"] = json.loads(r["aliases"] or "[]")
    return rows


def resolve_place(name: str):
    n = fold(name).strip()
    if not n:
        return None
    best = None
    for p in places():
        cands = [fold(p["name"])] + [fold(a) for a in p["aliases"]]
        if n in cands:
            return p
        if any(c and (c in n or n in c) for c in cands):
            best = best or p
    return best


def nearest_place(lat, lon):
    best, dist = None, 1e12
    for p in places():
        d = _haversine_m(lat, lon, p["lat"], p["lon"])
        if d < dist:
            best, dist = p, d
    return best, dist


def find_places_in_text(text: str) -> list[str]:
    t = fold(text)
    found = []
    for p in places():
        for a in [p["name"]] + p["aliases"]:
            fa = fold(a)
            if len(fa) >= 4 and fa in t:
                found.append(p["name"])
                break
    return found


# ---------------------------------------------------------------- the five checks
DEVICE_WORDS = {"personal": ("personal phone", "personal mobile", "own phone", "private phone"),
                "embassy": ("embassy phone", "embassy-issued", "embassy mobile", "work phone", "office phone")}


def _devices_named(text, dev_ids, dev_desc):
    t = fold(text)
    kinds = [k for k, words in DEVICE_WORDS.items() if any(w in t for w in words)]
    if len(kinds) != 1:
        return []
    return [d for d in dev_ids if kinds[0] in fold(dev_desc.get(d, ""))]


def _location(claim, params):
    asset_id = claim["asset_id"]
    if not claim.get("window_start") or not claim.get("window_end"):
        raise CheckDenied("Claim has no time window; location queries are only permitted inside a claim's window (Guardrail 7).")
    start, end = _dt(params["start"]), _dt(params["end"])
    cw_s, cw_e = _dt(claim["window_start"]), _dt(claim["window_end"])
    slack = timedelta(hours=1)
    if start < cw_s - slack or end > cw_e + slack or end <= start:
        raise CheckDenied(f"Requested window {start}..{end} falls outside the claim window {cw_s}..{cw_e} (Guardrail 7).")
    if (end - start) > timedelta(hours=config.MAX_LOCATION_WINDOW_HOURS):
        raise CheckDenied(f"Window exceeds {config.MAX_LOCATION_WINDOW_HOURS}h minimization limit (Guardrail 7).")

    with holdings_conn_readonly() as h:
        devs = h.execute("SELECT * FROM devices WHERE asset_id=? AND owner_type='asset'", (asset_id,)).fetchall()
        dev_ids = [d["device_id"] for d in devs]
        req_dev = params.get("device_id")
        if req_dev:
            if req_dev not in dev_ids:
                raise CheckDenied(f"Device {req_dev} is not one of asset {asset_id}'s devices. "
                                  "Case Officer and third-party devices are never queryable (Guardrail 7).")
            dev_ids = [req_dev]
        if not dev_ids:
            return [], [{"type": "no_devices", "severity": "info", "record_ids": [], "text": "No devices on file for asset."}]
        q = f"SELECT * FROM location_pings WHERE device_id IN ({','.join('?'*len(dev_ids))}) AND ts BETWEEN ? AND ? ORDER BY ts"
        # Only pings inside the window are ever fetched; nothing else leaves the holdings DB.
        pings = h.execute(q, (*dev_ids, start.isoformat(), end.isoformat())).fetchall()

    dev_desc = {d["device_id"]: d["description"] for d in devs}
    records = []
    for p in pings:
        np_, dist = nearest_place(p["lat"], p["lon"])
        records.append({"record_id": p["ping_id"], "device_id": p["device_id"], "device": dev_desc.get(p["device_id"]),
                        "ts": p["ts"], "lat": p["lat"], "lon": p["lon"], "source": p["source"],
                        "nearest_place": np_["name"] if np_ else None, "distance_m": round(dist)})
    signals = []
    personal = [d for d in dev_ids if "personal" in fold(dev_desc.get(d, ""))] or dev_ids

    cdl = params.get("claimed_device_location")
    if cdl and cdl.get("place"):
        place = resolve_place(cdl["place"])
        if not place:
            signals.append({"type": "unknown_place", "severity": "info", "record_ids": [],
                            "text": f"Could not resolve place '{cdl['place']}'; device-location claim not tested."})
        else:
            f = _dt(cdl.get("from") or params["start"])
            t = _dt(cdl.get("to") or params["end"])
            # Which device the claim is about (red-team RT-10): a claim about one of the asset's phones was being
            # tested against the other phone's pings. Use the device the planner names; else the device the
            # claim's own words name; else, when no device is named, test the asset's presence against any device.
            if cdl.get("device_id") in dev_ids:
                target_devs, any_device = [cdl["device_id"]], False
            else:
                named = _devices_named(claim.get("text") or "", dev_ids, dev_desc)
                target_devs, any_device = (named, False) if named else (dev_ids, True)
            inper = [r for r in records if r["device_id"] in target_devs and f <= _dt(r["ts"]) <= t]
            away = [r for r in inper if _haversine_m(r["lat"], r["lon"], place["lat"], place["lon"]) > config.PLACE_RADIUS_M]
            if any_device and len(away) < len(inper):
                away = []          # some device of the asset's was at the claimed place; the others prove nothing
            if away:
                signals.append({"type": "device_away_from_claimed_location", "severity": "discrepancy",
                                "record_ids": [r["record_id"] for r in away],
                                "text": f"{len(away)} ping(s) place the device away from {place['name']} between {f:%H:%M} and {t:%H:%M}: "
                                        + "; ".join(f"{r['record_id']} {r['ts'][11:16]} near {r['nearest_place']}" for r in away)})
            elif inper:
                signals.append({"type": "device_at_claimed_location", "severity": "support",
                                "record_ids": [r["record_id"] for r in inper],
                                "text": f"All {len(inper)} ping(s) in the period place the device at {place['name']}."})
            else:
                signals.append({"type": "no_pings_in_period", "severity": "info", "record_ids": [],
                                "text": "No pings for the device in the period. Consistent with the device being off or idle; it does not confirm where the device was."})

    route = params.get("claimed_route") or []
    if route:
        hits, misses = [], []
        for name in route:
            pl = resolve_place(name)
            if not pl:
                misses.append(name)
                continue
            near = [r for r in records if r["device_id"] in personal
                    and _haversine_m(r["lat"], r["lon"], pl["lat"], pl["lon"]) <= config.PLACE_RADIUS_M]
            (hits if near else misses).append(pl["name"] if near else name)
            if near:
                hits[-1] = (pl["name"], near[0]["record_id"], near[0]["ts"])
        if len(hits) >= 2:
            signals.append({"type": "device_followed_claimed_route", "severity": "match",
                            "record_ids": [h_[1] for h_ in hits],
                            "text": "Device pings track the claimed route: " + " -> ".join(f"{h_[0]} ({h_[2][11:16]}, {h_[1]})" for h_ in hits)
                                    + ". The asset carried a device along the route; under ubiquitous technical surveillance that is itself a tradecraft concern."})
        elif records:
            signals.append({"type": "route_not_reflected", "severity": "info", "record_ids": [],
                            "text": f"Pings do not track the claimed route (matched {len(hits)} of {len(route)} places)."})

    claimed = [resolve_place(n) for n in (params.get("places") or [])]
    claimed = [c for c in claimed if c]
    if claimed and not (cdl or route):
        near = [r for r in records if any(_haversine_m(r["lat"], r["lon"], c["lat"], c["lon"]) <= config.PLACE_RADIUS_M for c in claimed)]
        if near:
            signals.append({"type": "pings_at_claimed_places", "severity": "support", "record_ids": [r["record_id"] for r in near],
                            "text": "Device pings at places the asset named: " + "; ".join(
                                f"{r['record_id']} {r['ts'][11:16]} {r['nearest_place']}" for r in near)})

    # Meeting-site exposure is reported for claims about the route / device on the way to the meeting.
    site_pings = [] if not (cdl or route) else [r for r in records if r["device_id"] in personal and r["nearest_place"]
                  and "safe house" in fold(r["nearest_place"]) and r["distance_m"] <= config.PLACE_RADIUS_M]
    if site_pings:
        signals.append({"type": "device_present_at_meeting_site", "severity": "match",
                        "record_ids": [r["record_id"] for r in site_pings],
                        "text": "A device associated with the asset pinged at the meeting site: "
                                + ", ".join(f"{r['record_id']} {r['ts'][11:16]}" for r in site_pings)
                                + ". This may expose the meeting site. It does not establish who carried the device."})
    return records, signals


def _brave_search(query, before, after=None, lang=None):
    fresh = f"{after or '2000-01-01'}to{before}"
    qs = urllib.parse.urlencode({"q": query, "freshness": fresh, "count": 10,
                                 **({"search_lang": lang} if lang else {})})
    req = urllib.request.Request(f"https://api.search.brave.com/res/v1/web/search?{qs}",
                                 headers={"Accept": "application/json", "X-Subscription-Token": config.BRAVE_API_KEY})
    with urllib.request.urlopen(req, timeout=20) as resp:
        data = json.loads(resp.read().decode())
    out = []
    for i, r in enumerate((data.get("web") or {}).get("results", [])):
        published = (r.get("page_age") or "")[:10] or None
        out.append({"record_id": f"WEB-{uuid.uuid5(uuid.NAMESPACE_URL, r.get('url', str(i))).hex[:8]}",
                    "outlet": urllib.parse.urlparse(r.get("url", "")).netloc, "language": lang,
                    "published": published, "url": r.get("url"), "title": r.get("title"),
                    "snippet": r.get("description"), "backend": "brave"})
    return out


def _tavily_search(query, start, end, lang):
    """Tavily /search with a hard outlet list and a publication-date window (PRD 6.3)."""
    body = {
        "query": query, "topic": "general", "search_depth": "advanced", "max_results": 10,
        "start_date": start, "end_date": end,
        "include_domains": config.CZECH_OUTLETS if lang == "cs" else config.ENGLISH_OUTLETS,
        "include_domains_mode": "restrict",
        "language": lang, "include_published_date": True,
        # Drop results whose date falls outside the window or cannot be detected: an undated
        # article cannot be placed in a who-published-first timeline.
        "filter_by_published_date": True,
    }
    req = urllib.request.Request("https://api.tavily.com/search", data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json",
                                          "Authorization": f"Bearer {config.TAVILY_API_KEY}"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode())
    out = []
    for i, r in enumerate(data.get("results", [])):
        out.append({"record_id": f"WEB-{uuid.uuid5(uuid.NAMESPACE_URL, r.get('url', str(i))).hex[:8]}",
                    "outlet": urllib.parse.urlparse(r.get("url", "")).netloc, "language": lang,
                    "published": (r.get("published_date") or "")[:10] or None, "url": r.get("url"),
                    "title": r.get("title"), "snippet": (r.get("content") or "")[:600], "backend": "tavily",
                    "_query": query})
    return out


_gdelt_lock = threading.Lock()
_gdelt_last = [0.0]
GDELT_SPACING_S = 5.5          # GDELT asks for at most one request every 5 seconds


def _gdelt_get(url):
    for attempt in range(2):
        with _gdelt_lock:
            wait = _gdelt_last[0] + GDELT_SPACING_S - time.time()
            if wait > 0:
                time.sleep(wait)
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "AAVS-prototype"}),
                                            timeout=40) as resp:
                    body = resp.read().decode("utf-8", "replace")
            finally:
                _gdelt_last[0] = time.time()
        if body.lstrip().startswith("{"):
            return json.loads(body)
        if "limit requests" in body and attempt == 0:
            continue
        raise RuntimeError(f"GDELT did not return results: {body[:120]}")
    raise RuntimeError("GDELT rate limit: request refused twice")


def _gdelt_search(query, start, end, lang):
    """GDELT DOC 2.0 API: free, no key. Date window via start/enddatetime; language via sourcelang.
    GDELT gives the date it first saw the article (seendate), close to publication for news sites.
    Its full-text search covers roughly the last three months."""
    lang_name = {"cs": "czech", "en": "english"}.get(lang, lang)
    q = f"{query} sourcelang:{lang_name}"
    qs = urllib.parse.urlencode({"query": q, "mode": "artlist", "format": "json", "maxrecords": 25, "sort": "dateasc",
                                 "startdatetime": start.replace("-", "") + "000000",
                                 "enddatetime": end.replace("-", "") + "235959"})
    data = _gdelt_get(f"https://api.gdeltproject.org/api/v2/doc/doc?{qs}")
    out = []
    for i, r in enumerate(data.get("articles", [])):
        sd = r.get("seendate") or ""
        published = f"{sd[0:4]}-{sd[4:6]}-{sd[6:8]}" if len(sd) >= 8 else None
        out.append({"record_id": f"WEB-{uuid.uuid5(uuid.NAMESPACE_URL, r.get('url', str(i))).hex[:8]}",
                    "outlet": r.get("domain"), "language": lang, "published": published, "url": r.get("url"),
                    "title": r.get("title"), "snippet": "", "backend": "gdelt", "_query": query})
    return out


def _web_search(backend, query, start, end, lang):
    if backend == "tavily":
        return _tavily_search(query, start, end, lang)
    if backend == "gdelt":
        return _gdelt_search(query, start, end, lang)
    return [dict(r, _query=query) for r in _brave_search(query, before=end, after=start, lang=lang)]


NAME_RE = re.compile(r"\b[A-Z][a-z]+(?:ov|ev|in|sky|enko)\b")  # Russian-style surnames in English text


def _open_source(claim, params):
    report_date = params.get("report_date") or claim.get("claim_date")
    if not report_date:
        raise CheckDenied("No report date for the claim; a who-published-first check needs one.")
    query = params["query"]
    backend = config.osint_backend()
    if backend in ("tavily", "brave", "gdelt"):
        langs = params.get("languages") or ["cs", "en"]
        # Czech outlets are searched with a Czech query when the planner supplies one.
        queries = {"cs": params.get("query_cs") or query, "en": query}
        rd = _dt(report_date)
        lookback = (rd - timedelta(days=config.OSINT_LOOKBACK_DAYS)).date().isoformat()
        day_before = (rd - timedelta(days=1)).date().isoformat()
        later_to = (rd + timedelta(days=60)).date().isoformat()
        found, seen = [], set()
        for lg in langs:
            for start, end in ((lookback, day_before), (report_date, later_to)):   # before / after the report
                for r in _web_search(backend, queries.get(lg, query), start, end, lg):
                    if r["record_id"] not in seen:
                        seen.add(r["record_id"])
                        found.append(r)
    else:
        with holdings_conn_readonly() as h:
            found = [dict(a, record_id=a["article_id"], backend="offline_corpus") for a in h.execute("SELECT * FROM press_corpus")]
        backend = "offline_corpus"

    records = []
    for a in found:
        hay = f"{a.get('title','')} {a.get('snippet','')}"
        score = max(overlap(claim["text"], hay), overlap(query, hay), overlap(a.get("_query") or "", hay))
        if a.get("backend") == "gdelt":       # GDELT returns titles only; also score title words found in the query
            score = max(score, overlap(hay, a.get("_query") or query) * 0.9)
        if score < 0.3:
            continue
        q_used = a.get("_query") or query
        a = {k: v for k, v in a.items() if k not in ("article_id", "_query")}
        a["overlap_with_claim"] = score
        # Strength of the match on the claim's distinctive words (generic target vocabulary ignored),
        # measured against the claim and against the query actually sent for this result's language.
        best = max((distinctive_match(t, hay) for t in (claim["text"], q_used)), key=lambda m: (m[0], m[1]))
        a["distinctive_words_matched"], a["distinctive_share"] = best
        a["published_before_report"] = bool(a.get("published")) and a["published"] < report_date
        records.append(a)
    records.sort(key=lambda r: (r.get("published") or "9999"))
    signals = []
    # Flag only on a specific match: >= 3 distinctive words and >= 45% of them, or (for a short query)
    # every one of at least 2 distinctive words.
    def specific(r):
        n, share = r["distinctive_words_matched"], r["distinctive_share"]
        return (n >= 3 and share >= 0.45) or (n >= 2 and share == 1.0)
    before = [r for r in records if r["published_before_report"] and specific(r)]
    after = [r for r in records if r.get("published") and not r["published_before_report"]]
    undated = [r for r in records if not r.get("published")]
    if before:
        first = before[0]
        signals.append({"type": "published_before_report", "severity": "discrepancy",
                        "record_ids": [r["record_id"] for r in before],
                        "text": f"Earliest similar public report: {first['outlet']} on {first['published']} "
                                f"({first['distinctive_words_matched']} distinctive words, {first['distinctive_share']:.0%} of the claim's), before the asset reported it on {report_date}. "
                                "This challenges unique access; a publication date informs but does not settle the question "
                                "(an adversary can leak information first)."})
    if after:
        signals.append({"type": "published_after_report", "severity": "info", "record_ids": [r["record_id"] for r in after],
                        "text": "Similar reporting appeared AFTER the asset's report: " + "; ".join(
                            f"{r['outlet']} {r['published']}" for r in after)
                        + ". Later press can corroborate, or can be placed by an adversary to seem to confirm reporting."})
    if undated:
        signals.append({"type": "undated_results", "severity": "info", "record_ids": [r["record_id"] for r in undated],
                        "text": "Some results have no publication date and cannot be placed in the who-published-first timeline."})
    # PROTOTYPE: same story, different people. Compare surnames the asset gave with the ones the press printed.
    claim_names = set(NAME_RE.findall(claim["text"]))
    if len(claim_names) >= 2:
        for r in records:
            if r["distinctive_words_matched"] < 2:
                continue
            press_names = set(NAME_RE.findall(f"{r.get('title','')} {r.get('snippet','')}"))
            if len(press_names) >= 2 and press_names != claim_names:
                only_claim, only_press = sorted(claim_names - press_names), sorted(press_names - claim_names)
                signals.append({"type": "names_differ", "severity": "discrepancy", "record_ids": [r["record_id"]],
                                "text": f"{r['outlet']} ({r.get('published') or 'undated'}) names {', '.join(sorted(press_names))}; "
                                        f"the asset named {', '.join(sorted(claim_names))}. "
                                        f"Only in the asset's account: {', '.join(only_claim) or 'none'}. Only in the press: {', '.join(only_press) or 'none'}."})
                break
    if not records:
        signals.append({"type": "no_prior_publication_found", "severity": "info", "record_ids": [],
                        "text": f"No similar public reporting found ({backend}). Absence of press is not proof of unique access."})
    if backend == "gdelt":
        signals.append({"type": "date_caveat", "severity": "info", "record_ids": [],
                        "text": "GDELT dates are when GDELT first saw the article (usually within hours of publication) and "
                                "matching uses headlines only; its search covers about the last three months."})
    if backend == "tavily":
        signals.append({"type": "date_caveat", "severity": "info", "record_ids": [],
                        "text": "Tavily dates are its estimate of publication or last update and can be later than the "
                                "original publication, so an earlier article may be missed; a date never appears earlier than it was."})
    return records, signals


def _prior_reporting(claim, params):
    with holdings_conn_readonly() as h:
        rows = h.execute("SELECT * FROM prior_reporting WHERE asset_id=? AND date < ? ORDER BY date",
                         (claim["asset_id"], claim.get("claim_date") or "9999-12-31")).fetchall()
    kw = params.get("keywords") or ""
    probe = f"{claim['text']} {kw} {params.get('topic','')}"
    records = []
    for r in rows:
        score = overlap(probe, f"{r['topic']} {r['text']}")
        if params.get("topic") and fold(params["topic"]) == fold(r["topic"]):
            score = max(score, 0.5)
        if score >= 0.2:
            records.append(dict(r, relevance=score))
    signals = [{"type": "prior_records_found" if records else "no_prior_records", "severity": "info",
                "record_ids": [r["record_id"] for r in records],
                "text": (f"{len(records)} earlier statement(s) by the asset on this topic. "
                         if records else "No earlier statements by the asset on this topic. ")
                        + "Prior-reporting consistency can never clear a claim on its own (PRD 8)."}]
    return records, signals


_CTX = threading.local()          # the officer a check runs for (compartments for cross-asset comparison)
CROSS_WINDOW_DAYS = 7               # other-source reporting is read within a week of the claim: later reports did not exist yet


def _other_asset_fir_lines(claim):
    """FIR paragraphs filed for the Station's OTHER assets that the officer is cleared for, up to the claim date.
    Lets AAVS see when two of the Station's own sources report the same thing in the same words."""
    from . import access
    actor = getattr(_CTX, "actor", None)
    user = access.get_user(actor) if actor else None
    comps = [a for a in (user or {}).get("compartments") or [] if a != claim["asset_id"]]
    if not comps:
        return []
    cutoff = (claim.get("claim_date") or "9999-12-31")[:10]
    q = ",".join("?" * len(comps))
    with app_tx() as c:
        rows = c.execute(f"SELECT p.asset_id, p.meeting_date, d.doc_ref, dl.line_no, dl.text FROM document_lines dl "
                         f"JOIN documents d ON d.doc_id = dl.doc_id JOIN packages p ON p.package_id = d.package_id "
                         f"WHERE d.doc_type = 'FIR' AND p.asset_id IN ({q}) AND p.meeting_date <= ? ORDER BY p.meeting_date",
                         (*comps, cutoff)).fetchall()
    with holdings_conn_readonly() as h:
        names = {a["asset_id"]: a["cryptonym"] for a in h.execute("SELECT asset_id, cryptonym FROM assets").fetchall()}
    out = []
    for r in rows:
        m = re.match(r"^\s*\d+\.\s*(.*)$", r["text"] or "")
        if not m or re.match(r"^(SUMMARY|SOURCE COMMENT)", m.group(1), re.I):
            continue
        out.append({"record_id": f"{r['doc_ref']}-L{r['line_no']}", "source_id": names.get(r["asset_id"], r["asset_id"]),
                    "source_desc": f"Station source {names.get(r['asset_id'], r['asset_id'])} ({r['asset_id']}), filed report",
                    "date": r["meeting_date"], "report_ref": r["doc_ref"], "topic": "", "text": m.group(1), "sub_source": None})
    return out


def _cross_source(claim, params):
    with holdings_conn_readonly() as h:
        rows = h.execute("SELECT * FROM cross_source_reporting ORDER BY date").fetchall()
    if claim.get("claim_date"):
        limit = (_dt(claim["claim_date"][:10]) + timedelta(days=CROSS_WINDOW_DAYS)).date().isoformat()
        rows = [r for r in rows if str(r["date"])[:10] < limit]
    rows = [dict(r) for r in rows] + _other_asset_fir_lines(claim)
    probe = f"{claim['text']} {params.get('keywords','')}"
    records = []
    for r in rows:
        score = overlap(probe, f"{r['topic']} {r['text']}")
        if score >= 0.25:
            records.append(dict(r, relevance=score, wording_similarity=jaccard(claim["text"], r["text"])))
    signals = []
    near_dupe = [r for r in records if r["wording_similarity"] >= 0.45]
    if near_dupe:
        signals.append({"type": "possible_common_sourcing", "severity": "match",
                        "record_ids": [r["record_id"] for r in near_dupe],
                        "text": "Another source reported this in near-identical wording: " + "; ".join(
                            f"{r['source_id']} {r['date']} ({r['wording_similarity']:.0%} similar)" for r in near_dupe)
                        + ". Agreement may reflect a common sub-source or a hostile service feeding both; it is not independent corroboration by default."})
    if not records:
        signals.append({"type": "no_cross_source_records", "severity": "info", "record_ids": [],
                        "text": "No other-source reporting on this topic."})
    return records, signals


SURV_POS = ("following", "followed", "surveillance team", "tail", "observed an unidentified")
SURV_NEG = ("no surveillance indicators", "no surveillance observed", "no indicators")


def _ci_surveillance(claim, params):
    start = params.get("start") or claim.get("window_start")
    end = params.get("end") or claim.get("window_end")
    if not start or not end:
        raise CheckDenied("CI surveillance check needs the claim's time window.")
    with holdings_conn_readonly() as h:
        rows = h.execute('SELECT * FROM ci_surveillance WHERE asset_id=? AND start <= ? AND "end" >= ? ORDER BY start',
                         (claim["asset_id"], end, start)).fetchall()
    signals = []
    pos = [r for r in rows if any(k in fold(r["observation"]) for k in SURV_POS) and not any(k in fold(r["observation"]) for k in SURV_NEG)]
    neg = [r for r in rows if any(k in fold(r["observation"]) for k in SURV_NEG)]
    if pos:
        signals.append({"type": "surveillance_observed", "severity": "discrepancy" if params.get("asset_claimed_no_surveillance") else "info",
                        "record_ids": [r["record_id"] for r in pos],
                        "text": "Station countersurveillance observed possible surveillance of the asset: " + "; ".join(
                            f"{r['record_id']} {r['start'][11:16]}-{r['end'][11:16]} {r['location']}" for r in pos)})
    if neg:
        signals.append({"type": "no_surveillance_observed", "severity": "support", "record_ids": [r["record_id"] for r in neg],
                        "text": "Station countersurveillance covered part of the route and saw no surveillance indicators."})
    try:
        named = [fold(x) for x in json.loads(claim.get("places") or "[]")] if isinstance(claim.get("places"), str) else [fold(x) for x in claim.get("places") or []]
    except ValueError:
        named = []
    named = [n.replace(" park", "").replace(" metro station", "").strip() for n in named if n]
    seen_at = [r for r in rows if any(n and n in fold(r["location"] or "") for n in named)]
    if seen_at:
        signals.append({"type": "ci_saw_asset_at_claimed_place", "severity": "support", "record_ids": [r["record_id"] for r in seen_at],
                        "text": "Station countersurveillance saw the asset at a place they named: " + "; ".join(
                            f"{r['record_id']} {r['start'][11:16]}-{r['end'][11:16]} {r['location']}" for r in seen_at)})
    if not rows:
        signals.append({"type": "no_ci_coverage", "severity": "info", "record_ids": [],
                        "text": "No CI surveillance coverage of the asset in this window."})
    return rows, signals


TRANSIT_NEAR_M = 600


def _transit(claim, params):
    """The asset's own transit card only, and only inside the claim window (same minimization as location, Guardrail 7)."""
    if not claim.get("window_start") or not claim.get("window_end"):
        raise CheckDenied("Claim has no time window; transit queries are only permitted inside a claim's window (Guardrail 7).")
    start, end = _dt(params.get("start") or claim["window_start"]), _dt(params.get("end") or claim["window_end"])
    cw_s, cw_e = _dt(claim["window_start"]), _dt(claim["window_end"])
    slack = timedelta(hours=1)
    if start < cw_s - slack or end > cw_e + slack or end <= start:
        raise CheckDenied(f"Requested window {start}..{end} falls outside the claim window {cw_s}..{cw_e} (Guardrail 7).")
    with holdings_conn_readonly() as h:
        taps = h.execute("SELECT * FROM transit_taps WHERE asset_id=? AND ts BETWEEN ? AND ? ORDER BY ts",
                         (claim["asset_id"], start.isoformat(), end.isoformat())).fetchall()
    records = [dict(t) for t in taps]
    signals = []
    stops = [s for s in (params.get("claimed_stops") or []) if s]
    if stops and records:
        resolved = [(s, resolve_place(s)) for s in stops]
        def at(r, name, pl):
            if fold(name) in fold(r["stop"]) or fold(r["stop"]) in fold(name):
                return True
            return bool(pl) and r["lat"] is not None and _haversine_m(r["lat"], r["lon"], pl["lat"], pl["lon"]) <= TRANSIT_NEAR_M
        hits = [r for r in records if any(at(r, n, pl) for n, pl in resolved)]
        others = [r for r in records if r not in hits]
        if hits:
            signals.append({"type": "card_used_at_claimed_stop", "severity": "support", "record_ids": [r["record_id"] for r in hits],
                            "text": "The asset's transit card was used at the stop(s) the asset named: " + "; ".join(
                                f"{r['record_id']} {r['ts'][11:16]} {r['stop']} (line {r['line']})" for r in hits)
                                    + ". It shows the card was used there, not who used it."})
        if others and not hits:
            # A tap at a stop the asset did not name is not a contradiction: people rarely name the stop where they boarded.
            # It is context for the officer (does it fit the claimed route?), never a flag on its own.
            signals.append({"type": "card_used_elsewhere", "severity": "info", "record_ids": [r["record_id"] for r in others],
                            "text": "In the claim window the asset's transit card was used at stops the asset did not name: " + "; ".join(
                                f"{r['record_id']} {r['ts'][11:16]} {r['stop']} (line {r['line']})" for r in others)
                                    + ". Check whether these fit the claimed route; an unnamed boarding stop is not a contradiction."})
    elif stops:
        signals.append({"type": "no_transit_taps", "severity": "info", "record_ids": [],
                        "text": "No taps on the asset's transit card in the window. The asset may have paid cash or used a paper ticket; this neither confirms nor contradicts the claim."})
    elif records:
        signals.append({"type": "transit_taps_found", "severity": "info", "record_ids": [r["record_id"] for r in records],
                        "text": f"{len(records)} tap(s) on the asset's transit card in the window."})
    return records, signals


IMG_NEG = ("no activity", "no vehicles", "no vehicle", "no loading", "no movement", "nothing observed", "site inactive", "empty")


def _imagery(claim, params):
    site = params.get("site") or ""
    probe = f"{claim['text']} {params.get('keywords', '')} {site}"
    d_from, d_to = params.get("date_from") or "0000", params.get("date_to") or "9999"
    with holdings_conn_readonly() as h:
        rows = h.execute("SELECT * FROM imagery WHERE date BETWEEN ? AND ? ORDER BY date, ts", (d_from, d_to)).fetchall()
    records = []
    pl = resolve_place(site) if site else None
    for r in rows:
        score = overlap(probe, f"{r['site']} {r['observation']}")
        site_hit = bool(site) and (fold(site) in fold(r["site"]) or fold(r["site"]) in fold(site)
                                   or (pl and r["lat"] is not None and _haversine_m(r["lat"], r["lon"], pl["lat"], pl["lon"]) <= 500))
        if score >= 0.25 or (site_hit and score >= 0.12):
            records.append(dict(r, relevance=round(score, 2)))
    signals = []
    neg = [r for r in records if any(k in fold(r["observation"]) for k in IMG_NEG)]
    pos = [r for r in records if r not in neg]
    if pos:
        signals.append({"type": "imagery_shows_activity", "severity": "support", "record_ids": [r["record_id"] for r in pos],
                        "text": "Station imagery shows related activity: " + "; ".join(
                            f"{r['record_id']} {r['date']} {r['site']}: {r['observation'][:140]}" for r in pos)})
    if neg and params.get("asset_claimed_activity"):
        signals.append({"type": "imagery_shows_no_activity", "severity": "discrepancy", "record_ids": [r["record_id"] for r in neg],
                        "text": "Station imagery of the site shows no such activity: " + "; ".join(
                            f"{r['record_id']} {r['date']} {r['site']}: {r['observation'][:140]}" for r in neg)})
    if not records:
        signals.append({"type": "no_imagery", "severity": "info", "record_ids": [],
                        "text": "No Station imagery of this site or activity in the period."})
    return records, signals


CHECKS = {
    "transit_records": _transit,
    "imagery": _imagery,
    "location_records": _location,
    "open_source": _open_source,
    "prior_reporting": _prior_reporting,
    "cross_source": _cross_source,
    "ci_surveillance": _ci_surveillance,
}


# ---------------------------------------------------------------- entry point
def _covering_result(run_id, asset_id, check_type, params, this_rid):
    """An earlier result in this read, same source and asset, whose window contains this one (minimization)."""
    try:
        s, e = _dt(params["start"]), _dt(params["end"])
    except (KeyError, TypeError, ValueError):
        return None
    with app_tx() as c:
        rows = c.execute("SELECT cr.result_id, cr.params FROM check_results cr JOIN claims cl ON cl.claim_id=cr.claim_id "
                         "WHERE cr.run_id=? AND cl.asset_id=? AND cr.check_type=? AND cr.result_id<>? AND cr.status IN ('ok','no_records') "
                         "ORDER BY cr.created_at", (run_id, asset_id, check_type, this_rid)).fetchall()
    for r in rows:
        p = json.loads(r["params"] or "{}")
        if p.get("reused_records_from"):
            continue
        try:
            if _dt(p["start"]) <= s and e <= _dt(p["end"]):
                return r["result_id"]
        except (KeyError, TypeError, ValueError):
            continue
    return None


def run_check(run_id: str, actor: str, claim: dict, check_type: str, params: dict, reason: str) -> dict:
    """Run one check for one claim. Never raises; failures come back as status error/denied."""
    rid = f"R-{uuid.uuid4().hex[:8]}"
    status, records, signals, error = "ok", [], [], None
    if check_type not in CHECKS:
        status, error = "error", f"unknown check {check_type}"
    elif not (reason or "").strip():
        status, error = "denied", "Every check must state why it was selected (M2)."
    else:
        try:
            _CTX.actor = actor
            records, signals = CHECKS[check_type](claim, params)
            if not records:
                status = "no_records"
        except CheckDenied as e:
            status, error = "denied", str(e)
        except Exception as e:  # source unavailable / timeout: claim stays unchecked (PRD 5.6, 8)
            status, error = "error", f"{type(e).__name__}: {e}"

    with app_tx() as c:
        c.execute("INSERT INTO check_results (result_id, run_id, claim_id, check_type, reason, params, status, records, signals, error)"
                  " VALUES (?,?,?,?,?,?,?,?,?,?)",
                  (rid, run_id, claim["claim_id"], check_type, reason, json.dumps(params, ensure_ascii=False),
                   status, json.dumps(records, ensure_ascii=False, default=str), json.dumps(signals, ensure_ascii=False), error))
    # Location pulls are logged as collection acts (PRD 9.1). Re-reading records this read already pulled (same source,
    # a window inside one already queried) exposes nothing new: it is logged as a reuse, not a second collection act.
    action = f"query:{check_type}"
    if check_type in ("location_records", "transit_records"):
        prior = _covering_result(run_id, claim["asset_id"], check_type, params, rid) if status in ("ok", "no_records") else None
        action = "reuse:location_query" if prior else "collection:location_query"
        if prior:
            params = dict(params, reused_records_from=prior)
    audit.log(actor, action, {"result_id": rid, "claim_id": claim["claim_id"], "reason": reason, "params": params,
                              "records_returned": len(records), "error": error},
              outcome=status, asset_id=claim["asset_id"], target=claim["claim_id"])
    return {"result_id": rid, "check_type": check_type, "status": status, "error": error,
            "records": records, "signals": signals}
