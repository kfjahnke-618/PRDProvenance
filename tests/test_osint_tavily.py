"""Tavily backend: request shape (date window, Czech outlet list, language) and result parsing,
with the HTTP call intercepted so no key or network is needed."""
import io
import json

from aavs import config, tools


class FakeResp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_tavily_request_and_who_published_first(monkeypatch):
    sent = []

    def fake_urlopen(req, timeout=0):
        body = json.loads(req.data)
        sent.append((req.full_url, dict(req.header_items()), body))
        before = body["end_date"] < "2026-10-13"
        results = [{"url": "https://www.seznamzpravy.cz/clanek/ambasada-123", "title": "Ruská ambasáda propustí dvanáct diplomatů",
                    "content": "Moskva nařídila velvyslanectví v Praze snížit diplomatický personál o dvanáct",
                    "published_date": "2026-10-02T08:00:00Z"}] if before and body["language"] == "cs" else []
        return FakeResp(json.dumps({"results": results}).encode())

    monkeypatch.setattr(config, "TAVILY_API_KEY", "tvly-test")
    monkeypatch.setenv("AAVS_OSINT_BACKEND", "tavily")
    monkeypatch.setattr(tools.urllib.request, "urlopen", fake_urlopen)
    claim = {"claim_id": "C1", "asset_id": "A-017", "claim_date": "2026-10-13",
             "text": "Moscow ordered the Russian embassy in Prague to reduce diplomatic staff by twelve."}
    records, signals = tools._open_source(claim, {"query": "Russian embassy Prague reduce diplomatic staff twelve",
                                                  "query_cs": "ruské velvyslanectví Praha snížit diplomatický personál dvanáct",
                                                  "report_date": "2026-10-13"})
    assert len(sent) == 4                                   # cs/en x before/after
    url, headers, body = sent[0]
    assert url == "https://api.tavily.com/search" and headers["Authorization"] == "Bearer tvly-test"
    assert body["language"] == "cs" and body["include_domains"] == config.CZECH_OUTLETS
    assert body["include_domains_mode"] == "restrict" and body["filter_by_published_date"] is True
    assert body["end_date"] == "2026-10-12" and body["query"].startswith("ruské")
    assert any(b["start_date"] == "2026-10-13" for _, _, b in sent)       # after-report window searched too
    assert records and records[0]["published"] == "2026-10-02" and records[0]["published_before_report"]
    assert any(s["type"] == "published_before_report" for s in signals)
    assert any(s["type"] == "date_caveat" for s in signals)


def test_gdelt_keyless_search_and_rate_limit_retry(monkeypatch):
    calls = []

    def fake_urlopen(req, timeout=0):
        calls.append(req.full_url)
        if len(calls) == 1:                                   # first call is rate-limited
            return FakeResp(b"Please limit requests to one every 5 seconds")
        arts = [{"url": "https://www.irozhlas.cz/zpravy/ambasada", "title": "Ruská ambasáda v Praze propustí dvanáct diplomatů",
                 "seendate": "20261002T081500Z", "domain": "irozhlas.cz", "language": "Czech"}] if "sourcelang%3Aczech" in req.full_url \
            and "enddatetime=20261012" in req.full_url else []
        return FakeResp(json.dumps({"articles": arts}).encode())

    monkeypatch.setenv("AAVS_OSINT_BACKEND", "gdelt")
    monkeypatch.setattr(tools, "GDELT_SPACING_S", 0)
    monkeypatch.setattr(tools.urllib.request, "urlopen", fake_urlopen)
    claim = {"claim_id": "C1", "asset_id": "A-017", "claim_date": "2026-10-13",
             "text": "Moscow ordered the Russian embassy in Prague to reduce diplomatic staff by twelve."}
    records, signals = tools._open_source(claim, {"query": "Russian embassy Prague diplomats twelve",
                                                  "query_cs": "ruská ambasáda Praha propustí dvanáct diplomatů",
                                                  "report_date": "2026-10-13"})
    assert len(calls) == 5 and "api.gdeltproject.org" in calls[0]       # 1 retry + cs/en x before/after
    assert records and records[0]["published"] == "2026-10-02" and records[0]["backend"] == "gdelt"
    assert any(s["type"] == "published_before_report" for s in signals)
