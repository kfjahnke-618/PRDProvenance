"""Runtime configuration. Everything can be overridden with environment variables."""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _load_dotenv(path: Path) -> None:
    """Read KEY=VALUE lines from .env without overriding variables already set."""
    try:
        lines = path.read_text().splitlines()
    except OSError:
        return
    for line in lines:
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k, v = k.strip().removeprefix("export ").strip(), v.strip().strip('"').strip("'")
        if k and v and k not in os.environ:
            os.environ[k] = v


_load_dotenv(ROOT / ".env")
DATA_DIR = ROOT / "data"
SYNTHETIC_DIR = DATA_DIR / "synthetic"
PACKAGES_DIR = DATA_DIR / "packages"
INSTANCE_DIR = Path(os.environ.get("AAVS_INSTANCE_DIR", ROOT / "instance"))

HOLDINGS_DB = INSTANCE_DIR / "holdings.db"   # synthetic "classified holdings" - agent opens it READ-ONLY
APP_DB = INSTANCE_DIR / "aavs.db"            # claims, check results, findings, dispositions, audit log

# Claude settings (PRD 5.2 / 6.3)
MODEL = os.environ.get("AAVS_MODEL", "claude-opus-5-5")
EFFORT = os.environ.get("AAVS_EFFORT", "high")
USE_FALLBACKS = os.environ.get("AAVS_FALLBACKS", "1") == "1"
MAX_AGENT_TURNS = int(os.environ.get("AAVS_MAX_AGENT_TURNS", "40"))

# Model per job. All default to MODEL; an agency chooses its own (see docs). Set by administrators, never in the app.
MODEL_EXTRACT = os.environ.get("AAVS_MODEL_EXTRACT", MODEL)
MODEL_SPECIALIST = os.environ.get("AAVS_MODEL_SPECIALIST", MODEL)
MODEL_PICTURE = os.environ.get("AAVS_MODEL_PICTURE", MODEL)
EFFORT_SPECIALIST = os.environ.get("AAVS_EFFORT_SPECIALIST", EFFORT)

# How a read is organised:
#   "parallel"   - one specialist agent per source, all at once, merged by code (specialists.py)
#   "sequential" - one agent works through every claim and source in turn (agent.ClaudePlanner; the blind-tested read)
READ_MODE = os.environ.get("AAVS_READ", "parallel")

# Claim extraction: one call per document, all documents at once; a call that hangs is abandoned and retried.
EXTRACT_TIMEOUT_S = float(os.environ.get("AAVS_EXTRACT_TIMEOUT_S", "150"))
EXTRACT_RETRIES = int(os.environ.get("AAVS_EXTRACT_RETRIES", "1"))

# Parallel read: each specialist agent gets this long. One that runs over is stopped: the assessments it already
# submitted are kept, code runs its required checks, and its other claims are marked "check incomplete", never clean
# (red team RT-24: a service slowdown held every agent for 4-13 minutes and one read took 14 minutes).
SPECIALIST_TIMEOUT_S = float(os.environ.get("AAVS_SPECIALIST_TIMEOUT_S", "180"))

# Agent mode:
#   "claude"      - Anthropic API (needs ANTHROPIC_API_KEY)
#   "claude_code" - Claude through the user's Claude Code login, no API key (`claude auth login`)
#   "offline"     - deterministic rule-based extractor/planner, no Claude at all
# "auto" picks claude if an API key is set, else claude_code if Claude Code is signed in, else offline.
AGENT_MODE = os.environ.get("AAVS_AGENT_MODE", "auto")

# OSINT backend (PRD 6.3). Tavily is the primary web search API: it date-filters with
# start_date/end_date, can hard-restrict to a list of Czech outlets (include_domains),
# boosts or filters by language (language="cs"), and returns a published_date per result.
# Brave is a secondary option. GDELT (AAVS_OSINT_BACKEND=gdelt) is free and needs no key.
# With no key and no override, the synthetic press corpus is used, because the planted
# stories in the synthetic packages do not exist in real press.
TAVILY_API_KEY = os.environ.get("TAVILY_API_KEY", "")
BRAVE_API_KEY = os.environ.get("BRAVE_API_KEY", "")
OSINT_LOOKBACK_DAYS = int(os.environ.get("AAVS_OSINT_LOOKBACK_DAYS", "365"))

# Outlets searched for the who-published-first check.
CZECH_OUTLETS = [
    "seznamzpravy.cz", "irozhlas.cz", "idnes.cz", "novinky.cz", "denikn.cz", "aktualne.cz",
    "ct24.ceskatelevize.cz", "lidovky.cz", "hn.cz", "echo24.cz", "respekt.cz", "ceskenoviny.cz", "forum24.cz",
]
ENGLISH_OUTLETS = [
    "radio.cz", "expats.cz", "praguemorning.cz", "brnodaily.com", "reuters.com", "apnews.com", "bbc.com",
    "rferl.org", "euractiv.com", "politico.eu", "theguardian.com", "ft.com",
]


def osint_backend() -> str:
    forced = os.environ.get("AAVS_OSINT_BACKEND")
    if forced in ("tavily", "brave", "gdelt", "offline"):
        return forced
    if TAVILY_API_KEY:
        return "tavily"
    if BRAVE_API_KEY:
        return "brave"
    return "offline"

# Guardrail 7: location queries may not exceed this window around the claim.
MAX_LOCATION_WINDOW_HOURS = float(os.environ.get("AAVS_MAX_LOCATION_WINDOW_HOURS", "6"))
# Distance (metres) within which a ping counts as "at" a named place.
PLACE_RADIUS_M = float(os.environ.get("AAVS_PLACE_RADIUS_M", "200"))

# PROTOTYPE (red team): the old fixed default was public in the repo, so anyone could forge a session cookie.
# Without AAVS_SECRET_KEY a random key is made each time the server starts (sign-ins already end at restart).
SECRET_KEY = os.environ.get("AAVS_SECRET_KEY") or __import__("secrets").token_hex(32)
# PROTOTYPE (red team RT-4): optional sign-in passphrase. OFF by default for the class demo (team decision,
# 15 Nov 2026): any text signs in. Set AAVS_DEMO_PASSPHRASE to require one (checked server-side, failures audited,
# lockout after MAX_FAILED_SIGNINS). A deployment would bind identity to Station PKI / SSO instead.
DEMO_PASSPHRASE = os.environ.get("AAVS_DEMO_PASSPHRASE", "")
MAX_FAILED_SIGNINS = 5
# PROTOTYPE: a shared review copy can switch off new AI reads (they would run on the host's Claude plan).
# Finished AI reads, work logs and decisions stay visible; rules-only reads still work.
ALLOW_AI_READS = os.environ.get("AAVS_ALLOW_AI_READS", "1") != "0"


def resolve_agent_mode() -> str:
    if AGENT_MODE in ("claude", "claude_code", "offline"):
        return AGENT_MODE
    if os.environ.get("ANTHROPIC_API_KEY") or os.environ.get("ANTHROPIC_AUTH_TOKEN"):
        return "claude"
    try:
        from .cc_backend import logged_in
        if logged_in():
            return "claude_code"
    except ImportError:
        pass
    return "offline"
