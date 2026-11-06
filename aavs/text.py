"""Small text helpers shared by tools and the offline planner."""
import re
import unicodedata

STOP = set("""a an and are as at be been by for from has have in into is it its of on or that the their
they this to was were will with which who had not no than then there these those he she his her them
said says say also about after before over under per by s""".split())


def fold(s: str) -> str:
    """Lowercase and strip diacritics (Hradčanská -> hradcanska)."""
    s = unicodedata.normalize("NFKD", s or "")
    return "".join(ch for ch in s if not unicodedata.combining(ch)).lower()


def tokens(s: str) -> set[str]:
    words = re.findall(r"[a-z0-9]+", fold(s))
    out = set()
    for w in words:
        if w in STOP or len(w) < 3:
            continue
        # crude stemming so "reduce"/"reduction", "diplomats"/"diplomatic" overlap
        out.add(w[:6])
    return out


def overlap(a: str, b: str) -> float:
    """Share of the claim's content words that appear in the other text (0..1)."""
    ta, tb = tokens(a), tokens(b)
    if not ta:
        return 0.0
    return round(len(ta & tb) / len(ta), 3)


def jaccard(a: str, b: str) -> float:
    ta, tb = tokens(a), tokens(b)
    if not ta or not tb:
        return 0.0
    return round(len(ta & tb) / len(ta | tb), 3)
