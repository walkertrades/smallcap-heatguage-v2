"""
evening_recap.py
----------------
End-of-day rundown of small cap HOD runners with "why it ran" classification.

Data sources:
  - Polygon:   OHLC, HOD time, volume, float, headlines
  - AskEdgar:  dilution rating, ATM/shelf status, warrants, offerings, research report

Outputs:
  - recap_YYYY-MM-DD.html  (tile layout matching the Phase 1 triage UI)
  - recap_YYYY-MM-DD.md    (markdown for pasting into Claude)

Usage:
    cd Downloads
    python evening_recap.py
"""

import sys, os, re, time, json, html, webbrowser, requests
from datetime import date, timedelta, datetime, timezone

# Windows gives a REDIRECTED process a cp1252 stdout, so the emoji in the banner
# raises UnicodeEncodeError as soon as output is piped or logged to a file —
# fine interactively, fatal under Task Scheduler. Force UTF-8 so a decorative
# character can never kill a run.
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:                                           # noqa: BLE001
    pass

# News comes from StockTitan (press releases) + SEC EDGAR (filings). Both free,
# both keyless. Replaced the AskEdgar/Polygon news path, which returned
# aggregator roundups ("Here Are 75 Stocks Moving...") rather than the actual
# company release. AskEdgar is still used for float/dilution — only its NEWS
# usage was removed. See news_sources.py for the coverage measurements.
import news_sources
# Theme extraction: word-boundary regex proposes candidates, the per-runner
# Claude call judges them. Deliberately folded into the EXISTING Claude call
# rather than a second one — it already has the news, sector, country and float
# in context, so a separate call would double cost for no extra signal.
import themes as themes_mod
# FirstPrint (through Claude Code) is the first source for float and country
# and supplies the per-runner dilution facts. Optional: if the module or the
# claude command is missing the run falls back to AskEdgar for every name.
try:
    import firstprint_lookup
except Exception as _fp_exc:                                # noqa: BLE001
    firstprint_lookup = None
    print(f"  (firstprint_lookup not loaded: {_fp_exc})")
# Polygon MIC code -> TradingView EXCHANGE:SYMBOL, needed before chart-img can
# address a ticker at all. Costs no extra API calls: fetch_ticker_details()
# already returns primary_exchange.
import symbols as symbols_mod
# Auto chart capture. Optional: if CHARTIMG_API_KEY or the Firebase service
# account isn't configured, the run continues without charts rather than dying.
import chart_capture as charts_mod


def load_playbook_context():
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "playbook_context.txt")
    try:
        with open(path, "r", encoding="utf-8") as f:
            return f.read().strip()
    except Exception:
        return ""


PLAYBOOK_CONTEXT = load_playbook_context()

# The playbook context is a personal trader profile (it opens "TRADER PROFILE -
# JACK WALKER"), so without this the model echoes the name straight back into
# reader-facing copy. These summaries are tape analysis, not journal entries.
OBJECTIVE_TONE_RULE = (
    "Never use the trader's name or personal pronouns like 'Jack', 'he', 'his', "
    "'you', 'your' in the output. Write in objective third-person tape analysis "
    "language. Say 'momentum traders' or 'this framework' instead of 'Jack'. "
    "Say 'the playbook avoids' not 'Jack avoids'. Say 'immediate exit signal' "
    "not 'Jack exits immediately'."
)

# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

POLYGON_API_KEY  = ""
ASKEDGAR_API_KEY = ""
ANTHROPIC_API_KEY = ""

POLYGON_BASE     = "https://api.polygon.io"
ASKEDGAR_BASE    = "https://eapi.askedgar.io/v1"
ANTHROPIC_BASE   = "https://api.anthropic.com/v1/messages"

# Heat Gauge v2: Claude generates per-runner newsSummary / bull & bear factors /
# catalyst tag, plus a once-per-day trend summary. Haiku 4.5 keeps it cheap/fast.
ANTHROPIC_MODEL  = "claude-haiku-4-5-20251001"
ANTHROPIC_VERSION = "2023-06-01"

# v2 catalyst vocabulary Claude must choose from (front-end colors these).
CATALYST_TAGS = [
    "EARNINGS", "FDA", "PHASE-1", "PHASE-2", "PHASE-3", "COMPLIANCE",
    "BANKRUPTCY", "ACQUISITION", "MERGER", "SHARE-BUYBACK", "SYMPATHY",
    "NO-NEWS", "HALT-RESUME", "CONTRACT", "OFFERING",
]

# Claude's own setup grade (separate from the manual grade the front-end stores).
SETUP_GRADES = ["A++", "A", "B+", "B", "C+", "C", "F"]

# ---------------------------------------------------------------------------
# Output directory — the folder THIS SCRIPT lives in.
#
# DO NOT hardcode a repo path here. This was previously pinned to
# ...\smallcap-heatguage-v2, which meant running the SANDBOX copy dropped its
# output into the production repo, right next to the real data2.json, and then
# told you to run merge.py there. A sandbox run must never be one command away
# from merging un-reviewed data into production.
#
# Deriving it from __file__ makes the rule self-enforcing: the sandbox copy
# writes to the sandbox, the v2 copy writes to v2, and moving the script moves
# its output with it. Override with HEATGAUGE_OUTPUT_DIR only if you mean to.
# ---------------------------------------------------------------------------
OUTPUT_DIR = (os.environ.get("HEATGAUGE_OUTPUT_DIR")
              or os.path.dirname(os.path.abspath(__file__)))

# Instrument types that are NOT runners: leveraged/inverse ETFs, ETNs, and
# funds. Excluded at the mover-scan stage.
#
# THIS IS A DENYLIST AND MUST STAY ONE. 92 of 1,865 historical tickers return
# HTTP 404 from Polygon's reference endpoint — delisted, renamed or
# reverse-merged out of the current data — so they have NO type at all. LIXT,
# APLS, EKSO, HOTH and 88 others are in that group and are perfectly real
# names. An allowlist ("keep only CS/ADRC") would delete all 92. Exclude only
# on an EXPLICIT non-runner type; unknown always means keep.
#
# Same lesson as the warrant/rights rule that would have blocked WNW and ATER.
NON_RUNNER_TYPES = {"ETF", "ETN", "ETV", "ETS", "FUND",
                    # Not common stock: rights, warrants, units, preferreds and
                    # structured products. Added 2026-12-12 after 13 rights and
                    # warrants (NMZr, MUAr, BKHAR, OPENL ...) got in as runners.
                    "RIGHT", "WARRANT", "UNIT", "PFD", "SP",
                    "ADRR", "ADRW", "ADRP"}

# Second net for the same instruments, for when Polygon's type is missing or
# wrong: the security NAME says what it is ("... Fund Rights (expiring ...)",
# "... Series A Warrants", "... Preferred Stock"). Whole words only. Checked
# against all 10,438 stored runner rows on 2026-12-12: it matches 22 names,
# every one a right, warrant or preferred, and no common stock.
#
# This is a NAME rule, not a ticker-suffix rule. The suffix rule ("ends in R or
# W") is the one that would have blocked WNW and ATER; a company is not called
# "Rights" or "Warrants".
_NON_COMMON_NAME = re.compile(r"\b(rights?|warrants?|units?|preferred)\b", re.I)

# Third net: a floor on dollars traded (volume x VWAP). Rights trade for
# pennies, so they clear the 500k SHARE floor on a few thousand dollars
# (NMZr: $1,979). The smallest real runner in history traded $674k (LSH).
MIN_DOLLAR_VOLUME = 250_000

_skipped_instruments = []      # (ticker, type, name) — reported in the run summary

TOP_N            = 10
# --no-firstprint forces the old AskEdgar-only path for a run.
USE_FIRSTPRINT   = "--no-firstprint" not in sys.argv
# FirstPrint is a picture of the company TODAY. Using it for an old date would
# put today's float and filings on a past session, so older dates keep AskEdgar.
FIRSTPRINT_MAX_AGE_DAYS = 5
# The once-per-day Haiku paragraph (aiSummary). Nothing reads it since the
# overview moved to the AI trend card, so it is off. Flip to True to bring it back.
DAILY_SUMMARY    = False
# Set to True (or pass --no-charts) to skip auto chart capture for a run —
# useful when re-running a date purely to fix data.
SKIP_CHARTS      = "--no-charts" in sys.argv
NEAR_MISS_PCT    = 100        # any gapper >= this % that missed top 10
MIN_VOLUME       = 500_000
MAX_FLOAT_M      = 150

# Dumps the first ticker's raw AskEdgar JSON. Was an interactive prompt answered
# "n" every single run; now a flag, so it stays available without sitting in the
# path of an automated run.
DEBUG_MODE       = "--debug" in sys.argv

HOLIDAYS = set([
    "2024-01-01","2024-01-15","2024-02-19","2024-03-29","2024-05-27",
    "2024-06-19","2024-07-04","2024-09-02","2024-11-28","2024-12-25",
    "2025-01-01","2025-01-20","2025-02-17","2025-04-18","2025-05-26",
    "2025-06-19","2025-07-04","2025-09-01","2025-11-27","2025-12-25",
    "2026-01-01","2026-01-19","2026-02-16","2026-04-03","2026-05-25",
    "2026-06-19","2026-07-03","2026-09-07","2026-11-26","2026-12-25",
])

# ---------------------------------------------------------------------------
# Utilities
# ---------------------------------------------------------------------------

def is_valid_ticker(t):
    if not t: return False
    # Polygon writes share classes that are not common stock with a lowercase
    # letter: NMZr (rights), WALpA (preferred), and w / u for warrants / units.
    # Must be checked BEFORE upper-casing, which is what let NMZr through.
    if any(ch.islower() for ch in str(t).strip()): return False
    t = t.upper().strip()

    # Must be letters only, 1-5 chars
    if not t.isalpha(): return False
    if len(t) < 1 or len(t) > 5: return False
    if len(t) >= 5 and (t.endswith("W") or t.endswith("WS") or t.endswith("WT")): return False  # warrants

    # Warrants

    # Rights

    # Units

    # Known ETFs/ETPs
    KNOWN_ETFS = {
        "SPY","QQQ","IWM","DIA","GLD","SLV","TLT","HYG","LQD","XLF","XLE",
        "XLK","XLV","XLI","XLY","XLP","XLU","XLB","XLRE","VXX","UVXY","SVXY",
        "SQQQ","TQQQ","SPXU","SPXL","LABD","LABU","SOXS","SOXL","FNGU","FNGD",
        "ARKK","ARKG","ARKW","ARKF","ARKQ","BOIL","KOLD","UNG","USO","UCO",
        "SCO","VIXY","TVIX","SDOW","UDOW","TNA","TZA","FAS","FAZ","ERX","ERY",
    }
    if t in KNOWN_ETFS: return False

    return True

def is_trading_day(d):
    return d.weekday() < 5 and str(d) not in HOLIDAYS

def get_prev_trading_date(d):
    d = d - timedelta(days=1)
    while not is_trading_day(d):
        d -= timedelta(days=1)
    return d

def fmt_vol(v):
    if not v: return "N/A"
    if v >= 1e6: return f"{v/1e6:.1f}M"
    if v >= 1e3: return f"{v/1e3:.0f}K"
    return str(v)

def fmt_mc(v):
    if not v: return "N/A"
    if v >= 1e9: return f"${v/1e9:.1f}B"
    return f"${v/1e6:.0f}M"

def safe_get(d, *keys, default=None):
    cur = d
    for k in keys:
        if cur is None: return default
        if isinstance(cur, dict): cur = cur.get(k)
        elif isinstance(cur, list) and isinstance(k, int):
            cur = cur[k] if 0 <= k < len(cur) else None
        else: return default
    return cur if cur is not None else default

# ---------------------------------------------------------------------------
# Polygon fetchers
# ---------------------------------------------------------------------------

def poly_get(path, params=None):
    try:
        url = f"{POLYGON_BASE}{path}"
        r = requests.get(url, params=params or {},
                         headers={"Authorization": f"Bearer {POLYGON_API_KEY}"},
                         timeout=20)
        if r.status_code == 200:
            return r.json()
    except Exception as e:
        print(f"    polygon error {path}: {e}")
    return {}

def fetch_grouped(date_str):
    return poly_get(f"/v2/aggs/grouped/locale/us/market/stocks/{date_str}",
                    {"adjusted": "false"}).get("results") or []

def fetch_ticker_details(ticker):
    return poly_get(f"/v3/reference/tickers/{ticker}").get("results")

def fetch_intraday_minute(ticker, date_str):
    return poly_get(
        f"/v2/aggs/ticker/{ticker}/range/1/minute/{date_str}/{date_str}",
        {"adjusted": "true", "sort": "asc", "limit": 500}
    ).get("results") or []

def analyze_intraday(bars):
    if not bars:
        return None, None, None
    hod_bar = max(bars, key=lambda b: b.get("h", 0))
    ts = hod_bar.get("t", 0) / 1000
    hod_time = datetime.fromtimestamp(ts, tz=timezone.utc).replace(tzinfo=None) - timedelta(hours=4)
    market_open = hod_time.replace(hour=9, minute=30, second=0, microsecond=0)
    session = "premarket" if hod_time < market_open else "regular session"
    pm_bars = [b for b in bars
               if datetime.fromtimestamp(b.get("t",0)/1000, tz=timezone.utc).replace(tzinfo=None) - timedelta(hours=4) < market_open]
    pm_high = max((b.get("h", 0) for b in pm_bars), default=None)
    return hod_time.strftime("%I:%M %p ET"), session, pm_high

def fetch_avg_volume(ticker, date_str, days=20):
    start = str(date.fromisoformat(date_str) - timedelta(days=days+10))
    bars = poly_get(
        f"/v2/aggs/ticker/{ticker}/range/1/day/{start}/{date_str}",
        {"adjusted": "true", "sort": "desc", "limit": days+5}
    ).get("results") or []
    past = [b["v"] for b in bars
            if b.get("t") and str(date.fromtimestamp(b["t"]/1000)) != date_str]
    if past:
        return sum(past[:days]) / min(len(past), days)
    return None

def fetch_reverse_split(ticker, date_str):
    """Returns True if Polygon shows a reverse split for this ticker on date_str."""
    res = poly_get("/v3/reference/splits", {
        "ticker":           ticker,
        "execution_date":   date_str,
        "limit":            5,
    }).get("results", [])
    for s in res:
        if s.get("split_from", 1) > s.get("split_to", 1):
            return True   # split_from > split_to = reverse split
    return False


def fetch_reverse_split_ratio(ticker, date_str, lookback_days=30):
    """
    Heat Gauge v2 reverse-split badge: look back `lookback_days` for the most
    recent reverse split (split_from > split_to) and return its ratio as a
    string like "10:1". Returns None if there was no reverse split in the window.
    Used as a warning badge — it does NOT skip the runner.
    """
    start = str(date.fromisoformat(date_str) - timedelta(days=lookback_days))
    res = poly_get("/v3/reference/splits", {
        "ticker":                    ticker,
        "execution_date.gte":        start,
        "execution_date.lte":        date_str,
        "limit":                     20,
    }).get("results", [])
    reverse = [s for s in res if s.get("split_from", 1) > s.get("split_to", 1)]
    if not reverse:
        return None
    # Most recent by execution_date
    reverse.sort(key=lambda s: s.get("execution_date") or "", reverse=True)
    s = reverse[0]
    frm = s.get("split_from")
    to  = s.get("split_to")
    if not frm or not to:
        return None
    # Normalize e.g. 10:1. Trim trailing .0 so 10.0 -> 10.
    def _n(x):
        return str(int(x)) if float(x).is_integer() else str(x)
    return f"{_n(frm)}:{_n(to)}"


def fetch_ssr(ticker, date_str):
    """
    Short Sale Restriction (SSR / Reg-SHO uptick rule) status for date_str.

    Polygon has no direct SSR feed, so we derive it from daily bars the same way
    the rule fires: SSR triggers when a stock trades 10%+ below the prior close
    and then stays in effect for the rest of that day AND the next trading day.

    Returns True if SSR is active on date_str, i.e. either:
      (a) date_str itself dropped >=10% from its prior close (triggered intraday), or
      (b) the previous trading day dropped >=10% (restriction carries into today).
    """
    start = str(date.fromisoformat(date_str) - timedelta(days=8))
    bars = poly_get(
        f"/v2/aggs/ticker/{ticker}/range/1/day/{start}/{date_str}",
        {"adjusted": "true", "sort": "asc", "limit": 12}
    ).get("results") or []
    if len(bars) < 2:
        return False

    def _triggered(prev_bar, bar):
        pc = prev_bar.get("c")
        low = bar.get("l")
        if not pc or pc <= 0 or low is None:
            return False
        return (low - pc) / pc <= -0.10

    # index of the bar whose date == date_str
    idx = None
    for i, b in enumerate(bars):
        if b.get("t") and str(date.fromtimestamp(b["t"] / 1000)) == date_str:
            idx = i
            break
    if idx is None or idx == 0:
        return False

    # (a) same-day trigger
    if _triggered(bars[idx - 1], bars[idx]):
        return True
    # (b) prior trading day trigger carries into today
    if idx >= 2 and _triggered(bars[idx - 2], bars[idx - 1]):
        return True
    return False


def session_bucket(hod_time_str):
    """
    Map an exact HOD time string ("16:24 PM ET", "09:59 AM ET") to a v2 session
    bucket. Mirrors the front-end deriveSession() so Python and JS agree:
      premarket  < 9:30 · morning 9:30-12:00 · afternoon 12:00-16:00 · after-hours >= 16:00
    """
    if not hod_time_str:
        return None
    import re
    mm = re.search(r"(\d{1,2}):(\d{2})\s*(AM|PM)?", str(hod_time_str), re.I)
    if not mm:
        return None
    hh = int(mm.group(1)); mn = int(mm.group(2))
    ap = (mm.group(3) or "").upper()
    if hh > 12:
        pass  # already 24h; ignore any AM/PM suffix
    elif ap == "PM" and hh != 12:
        hh += 12
    elif ap == "AM" and hh == 12:
        hh = 0
    total = hh * 60 + mn
    if total < 570:  return "premarket"
    if total < 720:  return "morning"
    if total < 960:  return "afternoon"
    return "after-hours"


def float_tier(float_m):
    """v2 float tier from float in millions. Mirrors front-end floatTier()."""
    if float_m is None:
        return None
    try:
        f = float(float_m)
    except (TypeError, ValueError):
        return None
    if f < 1:   return "Nano"
    if f < 5:   return "Micro"
    if f < 10:  return "Low"
    if f < 20:  return "Mid"
    if f < 50:  return "Thick"
    return "Mega Thick"


def fetch_news(ticker, date_str):
    res = poly_get("/v2/reference/news", {
        "ticker": ticker,
        "published_utc.gte": f"{date_str}T00:00:00Z",
        "published_utc.lte": f"{date_str}T23:59:59Z",
        "limit": 5
    }).get("results", [])
    return [{"title": x.get("title",""), "publisher": safe_get(x,"publisher","name","")}
            for x in res if x.get("title")]

# ---------------------------------------------------------------------------
# AskEdgar fetchers
# ---------------------------------------------------------------------------

# Module-level flag so we stop bashing AskEdgar once we're clearly blocked
_AE_BLOCKED = False


def ae_get(endpoint, params):
    """
    AskEdgar API GET with proactive rate-limit handling.

    Reads X-RateLimit-Remaining from every response and sleeps if close to the wall.
    On 429, respects the Retry-After header exactly. On 503, retries with short delay.
    On 402 (insufficient credits) or trial_ticker_limit, returns empty immediately.

    If we detect a sustained block (3+ consecutive 429s across multiple endpoints)
    we flip the module-level _AE_BLOCKED flag and short-circuit all future calls
    in this run — no point hammering.
    """
    global _AE_BLOCKED
    if _AE_BLOCKED:
        return {}

    url = f"{ASKEDGAR_BASE}/{endpoint}"
    headers = {"API-KEY": ASKEDGAR_API_KEY}

    for attempt in range(3):  # was 5 — no point retrying 5x if we're blocked
        try:
            r = requests.get(url, params=params, headers=headers, timeout=20)
        except Exception as e:
            print(f"    askedgar {endpoint} network error: {e}")
            time.sleep(2)
            continue

        # Proactive throttle: if we're close to the ceiling, wait for reset
        remaining = r.headers.get("X-RateLimit-Remaining")
        reset_ts  = r.headers.get("X-RateLimit-Reset")
        if remaining is not None:
            try:
                rem = int(remaining)
                if rem <= 5 and reset_ts:
                    wait = max(int(reset_ts) - int(time.time()), 1) + 1
                    print(f"    ⏸  rate limit near ceiling ({rem} left), sleeping {wait}s...")
                    time.sleep(min(wait, 65))
            except (ValueError, TypeError):
                pass

        if r.status_code == 200:
            return r.json()

        # Rate-limited
        if r.status_code == 429:
            retry_after = r.headers.get("Retry-After")
            # If there's no server-provided Retry-After, this is NOT a normal rate limit.
            # Likely a trial-ticker-limit dressed as 429, or a sustained block.
            if not retry_after:
                # Try to read the error code from the body
                try:
                    body = r.json()
                    err_code = body.get("error", {}).get("code", "")
                    err_msg  = body.get("error", {}).get("message", "")
                except Exception:
                    err_code, err_msg = "", ""
                print(f"    ⛔ 429 on {endpoint} with no Retry-After header.")
                print(f"       Error code: {err_code!r}")
                print(f"       Error message: {err_msg!r}")
                print(f"       This is likely a trial-ticker-limit or sustained block.")
                print(f"       Giving up on AskEdgar for the rest of this run.")
                _AE_BLOCKED = True
                return {}

            # Real rate limit — respect it
            try:
                wait = int(retry_after)
            except ValueError:
                wait = 2 ** attempt
            wait = min(max(wait, 1), 120)
            print(f"    ⏸  429 on {endpoint}, Retry-After {wait}s (attempt {attempt+1}/3)...")
            time.sleep(wait)
            continue

        # Service temporarily unavailable — short wait, try again
        if r.status_code == 503:
            print(f"    ⏸  503 on {endpoint}, retrying in 5s...")
            time.sleep(5)
            continue

        # Hard stops — don't retry
        if r.status_code == 402:
            print(f"    ⛔ 402 insufficient credits. Aborting all AskEdgar calls for this run.")
            _AE_BLOCKED = True
            return {}

        # Check for trial ticker limit before giving up
        try:
            body = r.json()
            if body.get("error", {}).get("code") == "trial_ticker_limit":
                print(f"    ⛔ Trial ticker limit hit on {endpoint}. Resets at midnight CT.")
                print(f"       Giving up on AskEdgar for the rest of this run.")
                _AE_BLOCKED = True
                return {}
        except Exception:
            pass

        # 404 / 422 = no data for this ticker, normal outcome
        if r.status_code in (404, 422):
            return {}

        # Anything else — log and stop retrying this request
        print(f"    askedgar {endpoint} {r.status_code}: {r.text[:160]}")
        return {}

    # 3 attempts failed with real Retry-After — skip this request but don't block the run
    print(f"    ⏭  {endpoint}: 3 retries failed, skipping")
    return {}


def fetch_ae_news(ticker, date_str):
    """
    Pull recent news from AskEdgar for this ticker.
    Returns list of {title, publisher, date} dicts.
    Falls back to empty list if AE is blocked or returns nothing.
    """
    if _AE_BLOCKED:
        return []
    raw = ae_get("news", {
        "ticker": ticker,
        "limit": 10,
    })
    results = safe_get(raw, "results", default=[])
    news = []
    for item in results:
        title = item.get("title") or item.get("headline") or item.get("summary", "")[:120]
        publisher = item.get("source") or item.get("publisher") or "AskEdgar"
        filed = item.get("filed_at") or item.get("date") or ""
        if title and len(title) > 10:
            news.append({
                "title": title.strip(),
                "publisher": publisher,
                "date": filed[:10] if filed else date_str,
            })
    return news[:5]


def fetch_ae_bundle(ticker, debug=False, as_of_date=None):
    """
    Pull everything we need from AskEdgar in one batch.
    If as_of_date is provided (YYYY-MM-DD string), requests the historical-float-pro
    endpoint for a point-in-time float snapshot. Falls back to current float-outstanding
    if historical endpoint returns nothing.
    """
    # --- point-in-time float if historical date requested ---
    if as_of_date:
        hist_float = _fetch_historical_float(ticker, as_of_date, debug=debug)
    else:
        hist_float = None

    # Use historical float if found; else fall back to current snapshot
    float_out_results = hist_float if hist_float else safe_get(
        ae_get("float-outstanding", {"ticker": ticker}), "results", default=[]
    )

    # Heat Gauge v2: float is the ONLY thing worth keeping from AskEdgar. All the
    # dilution / registration / offering / research / news endpoints are stripped —
    # catalyst tag, news summary and bull/bear factors now come from Claude, and
    # SSR / reverse-split come from Polygon. The other bundle keys stay present as
    # empty lists so downstream consumers keep working without None-guards.
    bundle = {
        "dilution_rating": [],
        "dilution_data":   [],
        "registrations":   [],
        "offerings":       [],
        "float_out":       float_out_results,
        "research":        [],
        "news":            [],
        "_float_source":   "historical-float-pro" if hist_float else "float-outstanding",
    }
    if debug:
        dump_file = f"askedgar_debug_{ticker}.json"
        with open(dump_file, "w", encoding="utf-8") as f:
            json.dump(bundle, f, indent=2, default=str)
        print(f"      🔍 DEBUG: dumped raw AskEdgar response → {dump_file}")
        print(f"      🔍 Float source: {bundle['_float_source']}")
        print(f"      🔍 Field preview:")
        for key, arr in bundle.items():
            if key.startswith("_"): continue
            if arr and isinstance(arr, list) and len(arr) > 0 and isinstance(arr[0], dict):
                print(f"         {key}: {list(arr[0].keys())}")
            else:
                print(f"         {key}: {'empty' if not arr else type(arr).__name__}")
    time.sleep(0.05)  # minimal courtesy delay; real throttling is header-driven
    return bundle


def _fetch_historical_float(ticker, as_of_date, debug=False):
    """
    Query the historical-float-pro endpoint for float as of a specific date.
    Tries a few param-name variants since the exact schema isn't publicly documented.
    Returns a list of results (same shape as float_out) or None if nothing found.

    Strictly filters out any record dated AFTER as_of_date to prevent lookahead.
    """
    def record_date(r):
        """Best-guess effective date for a record. Returns YYYY-MM-DD string or ''."""
        for fld in ("date", "as_of_date", "effective_date", "period",
                    "filed_at", "last_updated"):
            v = r.get(fld)
            if v:
                return str(v)[:10]
        return ""

    # Attempt the endpoint with a few param-name variants
    for param_name, param_set in [
        ("end_date",   {"ticker": ticker, "end_date": as_of_date, "limit": 50}),
        ("to_date",    {"ticker": ticker, "to_date":  as_of_date, "limit": 50}),
        ("as_of",      {"ticker": ticker, "as_of":    as_of_date, "limit": 50}),
        ("date",       {"ticker": ticker, "date":     as_of_date, "limit": 50}),
        ("no_param",   {"ticker": ticker, "limit": 100}),
    ]:
        raw = ae_get("historical-float-pro", param_set)
        results = safe_get(raw, "results", default=None)

        if debug:
            count = len(results) if results else 0
            sample_dates = [record_date(r) for r in (results or [])[:3]]
            print(f"        hist-float [{param_name}] → {count} records, "
                  f"sample dates: {sample_dates}")

        if not results: continue

        # Hard filter: only keep records dated STRICTLY on or before as_of_date
        filtered = []
        for r in results:
            d = record_date(r)
            if d and d <= as_of_date:
                filtered.append((d, r))

        if debug:
            print(f"        hist-float [{param_name}] → {len(filtered)} after no-lookahead filter")

        if filtered:
            filtered.sort(key=lambda x: x[0], reverse=True)
            best_date, best_record = filtered[0]
            normalized = _normalize_historical_float(best_record)
            normalized["_as_of_date"] = best_date
            if debug:
                print(f"        hist-float → using record dated {best_date}, float={normalized.get('float')}")
            return [normalized]

    if debug:
        print(f"        hist-float → NO historical record ≤ {as_of_date}, will use current snapshot")
    return None


def _normalize_historical_float(r):
    """
    Map historical-float-pro field names to the shape classify_runner expects
    (matching the float-outstanding endpoint's schema).
    """
    # Try multiple field-name variants for each attribute
    return {
        "ticker":              r.get("ticker"),
        "float":               r.get("float") or r.get("float_shares") or r.get("public_float"),
        "outstanding":         r.get("outstanding") or r.get("shares_outstanding") or r.get("total_shares"),
        "market_cap_final":    r.get("market_cap_final") or r.get("market_cap") or r.get("mkt_cap"),
        "industry":            r.get("industry"),
        "sector":              r.get("sector"),
        "country":             r.get("country"),
        "isadr":               r.get("isadr"),
        "insider_percent":     r.get("insider_percent") or r.get("insider_pct"),
        "affiliate_percent":   r.get("affiliate_percent"),
        "institutions_percent":r.get("institutions_percent") or r.get("institutional_pct"),
        "last_updated":        r.get("last_updated") or r.get("date") or r.get("as_of_date"),
        "_as_of_date":         r.get("date") or r.get("as_of_date") or r.get("effective_date"),
    }

# ---------------------------------------------------------------------------
# Classification logic
# ---------------------------------------------------------------------------

def classify_runner(m, ae, date_str):
    """
    Returns dict with:
      primary_tag  - one of: RIG, RETAIL PUMP, FUNDAMENTAL, UNDERWRITER MANIP,
                             NEWS-DRIVEN, SYMPATHY, DILUTION BAIT, COMPLIANCE, MIXED
      reasons      - short bullets explaining the classification
      risk_badges  - risk label chips
      tldr         - parsed TLDR from AskEdgar research report
    """
    reasons     = []
    risk_badges = []

    # --- parse AskEdgar dilution rating ---
    rating       = (ae["dilution_rating"][0] if ae["dilution_rating"] else {}) or {}
    overall_risk = (rating.get("overall_offering_risk") or "").lower()
    offering_abl = (rating.get("offering_ability") or "").lower()
    dilution_lvl = (rating.get("dilution") or "").lower()
    dilution_desc = rating.get("dilution_desc") or ""
    cash_months  = rating.get("cash_remaining_months")
    cash_burn    = rating.get("cash_burn")
    nasdaq_comp  = (rating.get("nasdaq_compliance") or "").lower()
    nasdaq_desc  = rating.get("nasdaq_compliance_desc") or ""
    regsho       = bool(rating.get("regsho"))
    warrant_exer = (rating.get("warrant_exercise") or "").lower()

    # --- parse registrations: ATM / shelf / best-efforts ---
    active_atm     = False
    atm_remaining  = None
    active_shelf   = False
    shelf_raisable = None
    active_best_efforts = False
    bank = None
    for r in ae["registrations"]:
        if not r.get("effective_status"): continue
        headline = (r.get("headline") or "").upper()
        if r.get("is_atm"):
            active_atm = True
            atm_remaining = r.get("amount_remaining_atm")
            bank = r.get("bank")
        if "SHELF" in headline or "S-3" in headline:
            active_shelf = True
            shelf_raisable = r.get("offering_amount") or r.get("baby_shelf_raisable_amount")
        if "BEST EFFORTS" in headline or "OFFERING" in headline:
            active_best_efforts = True
            bank = bank or r.get("bank")

    # --- parse warrants / dilution_data ---
    warrants_itm_count   = 0
    warrants_itm_shares  = 0
    warrants_zero_strike = 0
    warrants_zero_shares = 0
    toxic_price_protection = False
    curr_price = m.get("close") or 0
    for w in ae["dilution_data"]:
        strike = w.get("warrants_exercise_price")
        remaining = w.get("warrants_remaining") or 0
        pp = (w.get("price_protection") or "").lower()
        if strike == 0:
            warrants_zero_strike += 1
            warrants_zero_shares += remaining
        elif strike is not None and curr_price > 0 and strike <= curr_price:
            warrants_itm_count += 1
            warrants_itm_shares += remaining
        if any(k in pp for k in ("reset", "cashless", "alternate", "adjustment")):
            toxic_price_protection = True

    # --- parse offerings: recent pricing ---
    recent_offering       = False
    recent_offering_desc  = None
    recent_offering_bank  = None
    cutoff = str(date.fromisoformat(date_str) - timedelta(days=7))
    for off in ae["offerings"]:
        d = off.get("filed_at")
        if d and d >= cutoff:
            recent_offering = True
            amt = off.get("offering_amount")
            price = off.get("share_price")
            otype = off.get("offering_type") or off.get("form_type") or "offering"
            recent_offering_desc = f"{otype} {d}: ${amt/1e6:.1f}M @ ${price}" if amt and price else f"{otype} {d}"
            break

    # --- parse research report ---
    research = ae["research"][0] if ae["research"] else {}
    report_text = research.get("report_text") or ""
    tldr = extract_tldr(report_text)
    key_sections = extract_key_sections(report_text)

    # --- parse Grok/AI insights + jmt415 notes from news endpoint ---
    insights  = extract_insights(ae.get("news", []), target_date_str=date_str)
    jmt_notes = extract_jmt_notes(ae.get("news", []), target_date_str=date_str, days_back=7)

    # --- build risk badges ---
    if m.get("float") and m["float"] < 10:
        risk_badges.append(f"Float {m['float']}M")
    if active_atm:
        label = "Active ATM"
        if atm_remaining: label += f" ${atm_remaining/1e6:.1f}M"
        risk_badges.append(label)
    if active_best_efforts and bank:
        risk_badges.append(f"Best-efforts ({bank})")
    if warrants_zero_strike:
        risk_badges.append(f"X{warrants_zero_strike} zero-strike warrants ({warrants_zero_shares/1e6:.1f}M sh)")
    if warrants_itm_count:
        risk_badges.append(f"X{warrants_itm_count} warrants ITM")
    if active_shelf and shelf_raisable:
        risk_badges.append(f"${shelf_raisable/1e6:.1f}M shelf")
    if regsho:
        risk_badges.append("RegSHO")
    if toxic_price_protection:
        risk_badges.append("Toxic price protection")
    if nasdaq_comp == "high":
        risk_badges.append("Nasdaq risk")
    if overall_risk == "high":
        risk_badges.append("High offering risk")

    # --- classification rules (priority order) ---
    tag = None
    headlines = m.get("headlines") or []
    material_kw = ["fda", "approval", "contract", "acquisition", "merger", "partnership",
                   "earnings", "beats", "raises guidance", "clinical", "phase",
                   "award", "authorization", "clearance", "breakthrough"]
    news_material = any(any(k in (h.get("title","").lower()) for k in material_kw)
                        for h in headlines)
    # Also check Grok insights for material keywords (Polygon headlines often lag)
    insights_text = " ".join(m.get("insights", []) or []).lower()
    if not news_material and insights_text:
        news_material = any(k in insights_text for k in material_kw)

    # 1. UNDERWRITER MANIP: recent offering + active ATM or best-efforts
    if recent_offering and (active_atm or active_best_efforts):
        tag = "UNDERWRITER MANIP"
        reasons.append(f"Recent offering: {recent_offering_desc}")
        if bank: reasons.append(f"Placement agent: {bank} — supply unload mechanics active")

    # 2. DILUTION BAIT: zero-strike warrants or ITM warrants + high dilution
    elif warrants_zero_strike > 0:
        tag = "DILUTION BAIT"
        reasons.append(f"{warrants_zero_shares/1e6:.1f}M zero-exercise-price warrants registered — "
                       f"every tick up unlocks free dilution")
        if toxic_price_protection:
            reasons.append("Toxic price protection (reset/cashless) — warrant count grows as price falls")

    elif warrants_itm_count >= 2 and dilution_lvl == "high":
        tag = "DILUTION BAIT"
        reasons.append(f"X{warrants_itm_count} warrant tranches ITM ({warrants_itm_shares/1e6:.1f}M shares)")
        reasons.append(f"Dilution rating: High ({dilution_desc})")

    # 3. FUNDAMENTAL vs NEWS-DRIVEN
    elif news_material:
        if active_atm or active_shelf or warrants_itm_count > 0:
            tag = "NEWS-DRIVEN"
            reasons.append("Material news catalyst present")
            reasons.append("BUT dilution mechanics active — fade risk elevated")
        else:
            tag = "FUNDAMENTAL"
            reasons.append("Material news catalyst from credible publisher")
            reasons.append("Clean capital structure — no active ATM/shelf/ITM warrants")

    # 4. RIG: sub-15M float + active offering mechanics + no news
    elif (m.get("float") or 999) < 15 and (active_atm or active_shelf or active_best_efforts):
        tag = "RIG"
        reasons.append(f"Sub-15M float ({m.get('float')}M) + active offering mechanics")
        if m.get("relVol") and m["relVol"] > 20:
            reasons.append(f"RelVol {m['relVol']}x — coordinated entry signature")
        if regsho: reasons.append("On Reg-SHO threshold list")

    # 5. COMPLIANCE: Nasdaq deficiency reclaim
    elif nasdaq_comp == "high":
        tag = "COMPLIANCE"
        reasons.append("Nasdaq compliance risk — reclaim-driven move")
        if nasdaq_desc: reasons.append(nasdaq_desc[:200])

    # 6. RETAIL PUMP
    elif (m.get("float") or 999) < 20 and (m.get("relVol") or 0) > 15 and not active_atm and not active_shelf:
        tag = "RETAIL PUMP"
        reasons.append("No filings or news catalyst — social-driven")
        reasons.append(f"Float {m.get('float')}M + RelVol {m.get('relVol')}x")

    # 7. SYMPATHY
    elif not news_material:
        tag = "SYMPATHY"
        reasons.append("No direct catalyst — sector/sympathy driven")

    else:
        tag = "MIXED"
        reasons.append("Mixed signals — see full research report")

    # Cash runway context
    if cash_months is not None and cash_months < 12:
        reasons.append(f"Cash runway: {cash_months:.1f} months → must raise")

    return {
        "primary_tag":   tag,
        "reasons":       reasons,
        "risk_badges":   risk_badges,
        "cash_months":   cash_months,
        "cash_burn":     cash_burn,
        "overall_risk":  overall_risk,
        "dilution_lvl":  dilution_lvl,
        "nasdaq_comp":   nasdaq_comp,
        "tldr":          tldr,
        "key_sections":  key_sections,
        "insights":      insights,
        "jmt_notes":     jmt_notes,
        "gain_pct":      research.get("gain_percentage"),
    }


EMOJI_MAP = {
    ":red_circle:":    "🔴",
    ":yellow_circle:": "🟡",
    ":green_circle:":  "🟢",
    ":orange_circle:": "🟠",
    ":blue_circle:":   "🔵",
    ":white_circle:":  "⚪",
    ":black_circle:":  "⚫",
}

def clean_discord_emoji(s):
    """Replace Discord emoji shortcodes with actual emoji characters."""
    if not s: return s
    for code, emoji in EMOJI_MAP.items():
        s = s.replace(code, emoji)
    return s


def parse_report_sections(report_text):
    """
    Parse the AskEdgar research report into named sections.
    Report uses markdown headers like:  ****Section Name****  or  ****Section Name**  :red_circle:**
    Returns a dict keyed by normalized section name → list of bullet strings.
    """
    if not report_text: return {}

    import re
    # Match either ****Title****  or  ****Title**  :emoji:** (with optional trailing emoji marker)
    # Capture just the clean title (no asterisks, no emoji shortcode)
    pattern = re.compile(r"\*{4}([^*:\n]+?)(?:\*{2}\s*:?(\w+)?:?\*{2}|\*{4})", re.MULTILINE)

    matches = list(pattern.finditer(report_text))
    if not matches:
        return {}

    sections = {}
    for i, m in enumerate(matches):
        title = m.group(1).strip()
        emoji_code = m.group(2)  # e.g. "red_circle" (no colons from regex)
        # Content runs from end of this header to start of next header (or EOF)
        start = m.end()
        end = matches[i+1].start() if i+1 < len(matches) else len(report_text)
        body = report_text[start:end].strip()
        body = clean_discord_emoji(body)

        # Attach emoji indicator to title if present
        emoji_icon = ""
        if emoji_code:
            emoji_icon = EMOJI_MAP.get(f":{emoji_code}:", "")

        sections[title] = {
            "emoji":   emoji_icon,
            "body":    body,
            "bullets": _extract_bullets(body),
            "prose":   _extract_prose(body),
        }
    return sections


def _extract_bullets(body):
    """Pull bullet-style lines (•, -, *) from a section body."""
    bullets = []
    for ln in body.split("\n"):
        s = ln.strip()
        if not s: continue
        if s.startswith("•") or s.startswith("-") or s.startswith("*"):
            clean = s.lstrip("•-* ").strip()
            clean = clean_discord_emoji(clean)
            if clean:
                bullets.append(clean)
    return bullets


def _extract_prose(body):
    """Pull non-bullet prose lines for sections without bullets."""
    prose = []
    for ln in body.split("\n"):
        s = ln.strip()
        if not s: continue
        if s.startswith("•") or s.startswith("-") or s.startswith("*"): continue
        prose.append(clean_discord_emoji(s))
    return "\n".join(prose)


def extract_tldr(report_text):
    """Pull the TLDR section bullets from the research report markdown."""
    sections = parse_report_sections(report_text)
    tldr = sections.get("TLDR") or sections.get("Overall Takeaway")
    if tldr and tldr["bullets"]:
        # Filter out any accidental header lines that slipped in as bullets
        clean = [b for b in tldr["bullets"]
                 if not b.strip().startswith("TLDR")
                 and not b.strip().endswith("**")
                 and len(b.strip()) > 10]
        return clean[:6]

    # Fallback: the **TLDR** line in FCHL's report is a plain bold header,
    # not the 4x-asterisk pattern my parser expects. Try a direct text search.
    if report_text:
        import re
        # Match "**TLDR**" or "****TLDR****" and grab everything until end or next header
        match = re.search(r"\*{2,}TLDR\*{2,}\s*\n(.+?)(?=\n\*{2,}|\Z)",
                          report_text, re.DOTALL)
        if match:
            import unicodedata
            bullets = []
            for ln in match.group(1).split("\n"):
                s = ln.strip()
                if not s: continue
                first = s[0] if s else ""
                is_bullet = (s.startswith("•") or s.startswith("-") or s.startswith("*")
                             or (first and unicodedata.category(first) in ("So", "Sm", "Sc")))
                if is_bullet:
                    clean = s.lstrip("•-* ").strip()
                    if clean and unicodedata.category(clean[0]) in ("So", "Sm", "Sc"):
                        clean = clean[1:].strip()
                    clean = clean_discord_emoji(clean)
                    if clean and len(clean) > 10:
                        bullets.append(clean)
            return bullets[:8]
    return []


def extract_insights(ae_news, target_date_str=None):
    """
    Pull Grok AI-generated 'why the stock is moving' insights from the news endpoint.
    These come back with form_type='grok' and content in the 'summary' field.
    If target_date_str is provided, prefer insights filed on that date (the trade day).
    Filters out low-signal bullets (individual trader callouts, obvious volume stats,
    sector non-events) and returns only the top substantive drivers.
    """
    if not ae_news: return []

    grok_items = [x for x in ae_news if (x.get("form_type") or "").lower() == "grok"]
    if not grok_items: return []

    # Prefer an item filed on the target date; fall back to most recent
    chosen = None
    if target_date_str:
        for item in grok_items:
            if item.get("filed_at") == target_date_str:
                chosen = item
                break
    if not chosen:
        grok_items.sort(key=lambda x: x.get("filed_at") or "", reverse=True)
        chosen = grok_items[0]

    summary = chosen.get("summary") or ""
    if not summary: return []

    # Patterns that indicate a low-signal bullet we should skip
    skip_patterns = [
        # Individual trader/account callouts
        "@", "follower", "followers", "small account", "small accounts",
        "low-follower", "large-follower", "no influencers", "no major influencers",
        "no high-follower", "commentary from",
        # Social sentiment filler
        "social media sentiment", "x/twitter", "x / twitter", "twitter sentiment",
        "sentiment on x", "bullish momentum hype", "bearish tone",
        "stocktwits", "reddit", "discord", "telegram",
        # Volume / relative volume / momentum restatements (we see these in the tile)
        "relative volume", "elevated vs", "elevated volume", "low-float mania",
        "momentum trading", "momentum traders", "low float squeeze",
        "scalper", "scalpers", "scalp play", "low float momentum",
        "short borrow", "short interest as", "squeeze setup",
        # Catalog misses
        "no upcoming", "no confirmed upcoming", "no earnings", "no catalysts",
        "no major announcement", "no specific news",
    ]

    def is_low_signal(text):
        low = text.lower()
        # Strip leading markdown bold header for matching
        # e.g. "**Social media sentiment on X**: ..." → match "social media sentiment on x"
        header_match = low.lstrip("*").split(":", 1)[0] if ":" in low else low[:120]
        for pat in skip_patterns:
            if pat in header_match:
                return True
        return False

    bullets = []
    for raw in summary.split("\n"):
        s = raw.strip()
        if not s: continue
        if s.startswith("•") or s.startswith("-") or s.startswith("*"):
            clean = s.lstrip("•-* ").strip()
            if clean and len(clean) > 15 and not is_low_signal(clean):
                bullets.append(clean)

    # If no bullets found but there's prose, return it as one block
    if not bullets and summary.strip() and not is_low_signal(summary):
        bullets = [summary.strip()]

    # Cap at top 4 — keeps it tight but allows room for the sector/theme bullet
    return bullets[:4]


def extract_jmt_notes(ae_news, target_date_str=None, days_back=7):
    """
    Pull jmt415 analyst Discord notes from the news endpoint.
    These are dated trader commentary filed with form_type='jmt415'.
    Returns a list of (date, text) tuples.
    """
    if not ae_news: return []
    jmt_items = [x for x in ae_news if (x.get("form_type") or "").lower() == "jmt415"]
    if not jmt_items: return []

    # Limit to the past `days_back` days from the target date
    if target_date_str:
        try:
            cutoff = str(date.fromisoformat(target_date_str) - timedelta(days=days_back))
            jmt_items = [x for x in jmt_items if (x.get("filed_at") or "") >= cutoff]
        except:
            pass

    jmt_items.sort(key=lambda x: x.get("filed_at") or "", reverse=True)
    notes = []
    for item in jmt_items[:4]:
        txt = item.get("summary") or ""
        d   = item.get("filed_at") or ""
        if txt:
            notes.append({"date": d, "text": txt.strip()})
    return notes


def extract_key_sections(report_text):
    """
    Return a curated list of (title, emoji, bullets, prose) tuples
    for sections most relevant to the recap tile.
    Handles numbered prefixes and emoji in section headers e.g.
    "1) Recent News & Filings 🟡" -> matches "Recent News & Filings"
    """
    import re, unicodedata
    sections = parse_report_sections(report_text)
    if not sections: return []

    def normalize_title(t):
        # Strip leading number+paren like "1) " or "2. "
        t = re.sub(r"^\d+[\)\.]\s*", "", t.strip())
        # Strip trailing/leading emoji characters
        t = t.strip()
        while t and unicodedata.category(t[-1]) in ("So", "Sm", "Sc"):
            t = t[:-1].strip()
        while t and unicodedata.category(t[0]) in ("So", "Sm", "Sc"):
            t = t[1:].strip()
        return t.lower()

    # Build normalized lookup
    normalized_sections = {normalize_title(k): v for k, v in sections.items()}

    # Sections we want to surface, in display order
    wanted = [
        ("News / Why it's running", ["Recent News & Filings", "Recent News", "News", "News / Why it's running", "Recent News Filings"]),
        ("Theme",                    ["Theme"]),
        ("Dilution Risk",            ["Dilution Risk", "Dilution", "Offering Risk, Ability & Frequency", "Offering Risk"]),
        ("Chart History",            ["Chart History"]),
        ("Compliance",               ["Compliance", "Compliance Risk"]),
        ("Debt & Liabilities",       ["Debt & Liabilities", "Debt Liabilities", "Debt and Liabilities"]),
        ("Analyst Notes",            ["Jmt415 Analyst Notes", "Jmt415 Historical Commentary", "Analyst Notes"]),
        ("Other Catalysts",          ["Other Catalysts", "Upcoming Catalysts", "Upcoming Events"]),
    ]

    out = []
    for display_title, aliases in wanted:
        for alias in aliases:
            sec = normalized_sections.get(normalize_title(alias))
            if sec and (sec["bullets"] or sec["prose"]):
                out.append({
                    "title":   display_title,
                    "emoji":   sec["emoji"],
                    "bullets": sec["bullets"][:5],
                    "prose":   sec["prose"][:500] if sec["prose"] else "",
                })
                break
    return out

# ---------------------------------------------------------------------------
# Main pull
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Share structure: FirstPrint first, AskEdgar as the fallback
# ---------------------------------------------------------------------------

def _empty_ae_bundle():
    return {"dilution_rating": [], "dilution_data": [], "registrations": [],
            "offerings": [], "float_out": [], "research": [], "news": [],
            "_float_source": "none"}


def _firstprint_usable(date_str):
    """FirstPrint only for a session within the last few days (see FIRSTPRINT_MAX_AGE_DAYS)."""
    if not (USE_FIRSTPRINT and firstprint_lookup):
        return False
    try:
        age = (date.today() - date.fromisoformat(date_str)).days
    except ValueError:
        return False
    return 0 <= age <= FIRSTPRINT_MAX_AGE_DAYS


# Broad sector from a SIC code. FirstPrint has no sector and Polygon only has
# the raw SIC description ("BIOLOGICAL PRODUCTS, (NO DIAGNOSTIC SUBSTANCES)"),
# which would splinter every sector grouping on the dashboard. First match wins.
_SIC_SECTORS = [
    (2833, 2836, "Healthcare"), (3841, 3851, "Healthcare"), (5122, 5122, "Healthcare"),
    (5912, 5912, "Healthcare"), (8000, 8099, "Healthcare"), (8731, 8734, "Healthcare"),
    (1311, 1389, "Energy"), (2900, 2999, "Energy"),
    (3570, 3579, "Technology"), (3600, 3699, "Technology"), (3800, 3839, "Technology"),
    (3860, 3873, "Technology"), (7370, 7379, "Technology"),
    (3711, 3716, "Consumer Cyclical"), (3751, 3751, "Consumer Cyclical"),
    (2700, 2799, "Communication Services"), (4800, 4899, "Communication Services"),
    (7800, 7999, "Communication Services"),
    (4900, 4999, "Utilities"),
    (6500, 6599, "Real Estate"), (6798, 6798, "Real Estate"),
    (6000, 6799, "Financial Services"),
    (100, 999, "Consumer Defensive"), (2000, 2199, "Consumer Defensive"),
    (2844, 2844, "Consumer Defensive"), (5400, 5499, "Consumer Defensive"),
    (8200, 8299, "Consumer Defensive"),
    (2200, 2399, "Consumer Cyclical"), (2500, 2599, "Consumer Cyclical"),
    (3900, 3999, "Consumer Cyclical"), (5200, 5999, "Consumer Cyclical"),
    (7000, 7299, "Consumer Cyclical"),
    (1000, 1499, "Basic Materials"), (2400, 2499, "Basic Materials"),
    (2600, 2699, "Basic Materials"), (2800, 2899, "Basic Materials"),
    (3000, 3399, "Basic Materials"),
    (1500, 1799, "Industrials"), (3400, 3799, "Industrials"), (4000, 4799, "Industrials"),
    (5000, 5199, "Industrials"), (7300, 7699, "Industrials"), (8700, 8799, "Industrials"),
]


def sector_from_sic(sic_code):
    try:
        code = int(str(sic_code).strip())
    except (TypeError, ValueError):
        return None
    for lo, hi, name in _SIC_SECTORS:
        if lo <= code <= hi:
            return name
    return None


def _known_sectors():
    """{ticker: sector} from data2.json, newest day first. A name that has run
    before keeps the sector it already has, so its history stays in one group."""
    out = {}
    try:
        with open(os.path.join(OUTPUT_DIR, "data2.json"), "r", encoding="utf-8") as fh:
            entries = json.load(fh).get("entries") or []
    except Exception:                                       # noqa: BLE001
        return out
    for e in sorted(entries, key=lambda x: x.get("date") or "", reverse=True):
        for r in e.get("runners") or []:
            sec, sym = r.get("sector"), r.get("sym")
            # Only AskEdgar-sourced rows: Polygon rows carry the raw SIC text.
            if sym and sec and sym not in out and r.get("floatSrc") in ("AE", "FP") \
                    and sec != "Unknown" and sec != sec.upper():
                out[sym] = sec
    return out


def _apply_askedgar(m):
    """The old per-ticker AskEdgar path. Fills only what FirstPrint did not."""
    print(f"      {m['ticker']}: AskEdgar lookup (fallback)...")
    ae = fetch_ae_bundle(m["ticker"], debug=DEBUG_MODE)
    m["ae"] = ae
    row = ae["float_out"][0] if ae["float_out"] else {}
    if row.get("float") and m.get("float_src") != "FP":
        m["float"] = round(row["float"]/1e6, 2)
        m["float_src"] = "AE"
    if row.get("country") and not m.get("_country_fp"):
        m["country"] = row["country"].upper()
    if row.get("sector") or row.get("industry"):
        m["sector"] = row.get("sector") or row.get("industry")
        m["_sector_set"] = True
    if row.get("market_cap_final") and not m.get("_mc_fp"):
        m["marketCap"] = row["market_cap_final"]
    m["insider_pct"] = row.get("insider_percent")
    m["institutions_pct"] = row.get("institutions_percent")


def apply_share_structure(top, date_str):
    """Float, country, sector and market cap for the final runner list.

    FirstPrint (one Claude Code call for all of them) supplies float, the
    headquarters country, the share count and the dilution facts stored as
    runner["fp"]. AskEdgar is called only for a name FirstPrint could not give
    a float or a country for, or for every name when FirstPrint is off, failed,
    or the date is too old for a today-snapshot to be honest.
    """
    if not top:
        return
    profiles, problem = {}, None
    if _firstprint_usable(date_str):
        print(f"  FirstPrint lookup for {len(top)} runners "
              f"(one Claude Code call, can take a few minutes)...")
        profiles, problem = firstprint_lookup.lookup([m["ticker"] for m in top])
        print(f"    FirstPrint returned {len(profiles)}/{len(top)} profiles"
              + (f"  ({problem})" if problem else ""))
    elif USE_FIRSTPRINT and firstprint_lookup:
        print(f"  FirstPrint skipped: {date_str} is more than {FIRSTPRINT_MAX_AGE_DAYS} "
              f"days back, and FirstPrint only knows today. Using AskEdgar.")
    else:
        print("  FirstPrint off for this run. Using AskEdgar.")

    known = _known_sectors()
    fp_names, ae_names = [], []
    for m in top:
        fp = profiles.get(m["ticker"].upper())
        if fp:
            m["fp"] = fp
            # An unreliable float is kept in the fp block but not used for the tier.
            if fp.get("float") and fp.get("floatReliable") is not False:
                m["float"] = round(fp["float"]/1e6, 2)
                m["float_src"] = "FP"
            if fp.get("hqCode"):
                m["country"] = fp["hqCode"]
                m["_country_fp"] = True
            if fp.get("shares") and m.get("close"):
                m["marketCap"] = round(fp["shares"] * m["close"])
                m["_mc_fp"] = True
        if m.get("float_src") != "FP" or not m.get("_country_fp"):
            _apply_askedgar(m)
            ae_names.append(m["ticker"])
        else:
            fp_names.append(m["ticker"])
        if not m.get("_sector_set"):
            m["sector"] = (known.get(m["ticker"]) or sector_from_sic(m.get("_sic_code"))
                           or m.get("sector") or "Unknown")
    print(f"    share structure: FirstPrint {len(fp_names)}"
          + (f" ({', '.join(fp_names)})" if fp_names else "")
          + f" | AskEdgar {len(ae_names)}"
          + (f" ({', '.join(ae_names)})" if ae_names else ""))


def get_day_movers(target_date):
    prev_date = get_prev_trading_date(target_date)
    date_str  = str(target_date)
    prev_str  = str(prev_date)

    print(f"\n  Fetching Polygon grouped bars ({date_str} / prev {prev_str})...")
    today_bars = fetch_grouped(date_str)
    prev_bars  = fetch_grouped(prev_str)
    if not today_bars:
        return [], []

    prev_map = {r["T"]: r["c"] for r in prev_bars if r.get("c")}



    all_movers = []
    for r in today_bars:
        ticker = r.get("T","")
        if not is_valid_ticker(ticker): continue
        pc = prev_map.get(ticker)
        if not pc or pc <= 0: continue
        if r.get("v", 0) < MIN_VOLUME: continue
        # Dollar floor. Only applied when Polygon gave a VWAP: a missing VWAP
        # is unknown, and unknown means keep.
        if r.get("vw") and r.get("v", 0) * r["vw"] < MIN_DOLLAR_VOLUME: continue
        hod = r.get("h", 0)
        if hod <= 0: continue
        hod_pct = round((hod - pc) / pc * 100, 2)
        gap_pct = round((r.get("o", 0) - pc) / pc * 100, 2) if pc else 0
        if hod_pct <= 0: continue

        all_movers.append({
            "ticker": ticker, "hodPct": hod_pct, "gapPct": gap_pct,
            "fadePct":   round((hod - r.get("c",0)) / hod * 100, 2) if hod else 0,
            "prevClose": round(pc, 4),
            "open":      round(r.get("o",0), 4),
            "high":      round(hod, 4),
            "low":       round(r.get("l",0), 4),
            "close":     round(r.get("c",0), 4),
            "vwap":      round(r.get("vw",0), 4),
            "vsVwap":    "above" if r.get("c",0) > r.get("vw",0) else "below",
            "vol":       int(r.get("v",0)),
        })

    all_movers.sort(key=lambda x: x["hodPct"], reverse=True)

    # Split top N (post float filter) from near-misses
    top, near_miss = [], []
    detail_cache = {}

    print(f"  {len(all_movers)} raw candidates. Enriching...")

    for c in all_movers:
        if len(top) >= TOP_N and c["hodPct"] < NEAR_MISS_PCT:
            break
        ticker = c["ticker"]
        details = detail_cache.setdefault(ticker, fetch_ticker_details(ticker))
        time.sleep(0.05)
        if not details: continue

        # ── Non-runner instruments ─────────────────────────────────
        # Leveraged/inverse wrappers and funds pass every mover filter — they
        # gap hard and carry a tiny "float" — but they are not runners.
        # AXTU / AXTL / AXTX were three separate 2x wrappers on ONE AXTI move,
        # each counted as its own runner, distorting float-tier and country
        # statistics and anything else grouped by. Measured over all history:
        # 76 distinct tickers, 133 runner rows, 1.38% of the corpus.
        #
        # Costs no extra API call — `type` rides along in the ticker details
        # already being fetched for float and exchange.
        #
        # GOING FORWARD ONLY. History is deliberately left alone: computeHeat
        # averages HOD and fade ACROSS a day's runners, so removing entries
        # would silently recompute heat scores and day composition on days
        # already reviewed and graded (2024-08-05 would lose 5 of 10 runners).
        sec_type = str(details.get("type") or "").upper()
        if sec_type in NON_RUNNER_TYPES:
            _skipped_instruments.append((ticker, sec_type, details.get("name") or ""))
            print(f"    [SKIP] {ticker} - {sec_type}: {str(details.get('name'))[:46]}")
            continue
        name_hit = _NON_COMMON_NAME.search(str(details.get("name") or ""))
        if name_hit:
            _skipped_instruments.append((ticker, f"name: {name_hit.group(0)}",
                                         details.get("name") or ""))
            print(f"    [SKIP] {ticker} - name says '{name_hit.group(0)}': "
                  f"{str(details.get('name'))[:46]}")
            continue

        float_shares = details.get("share_class_shares_outstanding")
        float_m = float_shares/1e6 if float_shares else None

        # Skip reverse splits that occurred on this exact trading day
        if fetch_reverse_split(ticker, date_str):
            print(f"    [SKIP] {ticker} — reverse split on {date_str}")
            time.sleep(0.03)
            continue
        time.sleep(0.03)

        # Near-miss logic: gapped >= NEAR_MISS_PCT but float too high or not top N
        if float_m and float_m > MAX_FLOAT_M:
            if c["hodPct"] >= NEAR_MISS_PCT:
                near_miss.append({**c, "name": details.get("name", ticker),
                                  "float": round(float_m,1) if float_m else None,
                                  "reason_missed": f"Float {float_m:.0f}M > {MAX_FLOAT_M}M cap"})
            continue

        if len(top) >= TOP_N:
            # already full; this is a near-miss (below top N but still gapped big)
            if c["hodPct"] >= NEAR_MISS_PCT:
                near_miss.append({**c, "name": details.get("name", ticker),
                                  "float": round(float_m,1) if float_m else None,
                                  "reason_missed": f"Ranked #{len(top)+len(near_miss)+1} by HOD %"})
            continue

        print(f"    [{len(top)+1}/{TOP_N}] {ticker}...")
        bars = fetch_intraday_minute(ticker, date_str)
        hod_time, session, pm_high = analyze_intraday(bars)
        time.sleep(0.05)
        avg_vol = fetch_avg_volume(ticker, date_str)
        rel_vol = round(c["vol"]/avg_vol, 1) if avg_vol else None
        time.sleep(0.05)
        # StockTitan (press releases) + SEC EDGAR (filings). Per-ticker isolated:
        # a failure here logs and moves on rather than killing the run.
        # news_status is one of ok / none / error / outrange and is stored on the
        # runner — "no news" may ONLY be inferred from "none". A 429 or a date
        # outside the feed's reach is NOT a clean tape.
        try:
            news_items, news_status = news_sources.build_news(
                ticker, date_str, hod_time_et=hod_time)
        except Exception as _e:                      # noqa: BLE001
            print(f"      news failed for {ticker}: {type(_e).__name__}: {_e}")
            news_items, news_status = [], "error"
        headlines = [{"title": i["title"], "publisher": i["publisher"]} for i in news_items]

        # Share structure (float / country / sector / market cap), the
        # classification and the Claude pass all happen AFTER the loop, once the
        # top list is final: FirstPrint is asked for every runner in one call.
        # Until then the runner carries Polygon's values.
        # v2 Polygon-derived flags: SSR status + reverse-split badge (30-day lookback)
        ssr_active = fetch_ssr(ticker, date_str)
        time.sleep(0.03)
        rs_ratio = fetch_reverse_split_ratio(ticker, date_str)
        time.sleep(0.03)

        enriched = {
            **c,
            "name":      details.get("name", ticker),
            "sector":    details.get("sic_description", "Unknown"),
            "country":   (details.get("locale") or "us").upper(),
            "float":     round(float_m, 1) if float_m else None,
            "float_src": "Polygon",
            "marketCap": details.get("market_cap") or 0,
            "hodTime":   hod_time,
            "session":   session,
            "pmHigh":    round(pm_high, 4) if pm_high else None,
            "relVol":    rel_vol,
            "avgVol":    round(avg_vol/1e6, 1) if avg_vol else None,
            "headlines": headlines,
            "news_items":  news_items,     # rich: title/url/publisher/published_utc/source_type/rel
            "news_status": news_status,    # ok | none | error | outrange
            "exchange":    details.get("primary_exchange"),
            "tv_symbol":   symbols_mod.tv_symbol(ticker, details.get("primary_exchange"))[0],
            "ae":        _empty_ae_bundle(),
            "insights":  [],
            "insider_pct":       None,
            "institutions_pct":  None,
            "ssr":               ssr_active,
            "reverse_split":     rs_ratio,
            "_sic_code":         details.get("sic_code"),
        }
        top.append(enriched)

    apply_share_structure(top, date_str)

    for i, enriched in enumerate(top):
        print(f"    [{i+1}/{len(top)}] {enriched['ticker']} classification + Claude (Haiku 4.5) tag/themes...")
        enriched["insights"] = extract_insights(enriched["ae"].get("news", []), target_date_str=date_str)
        enriched["classification"] = classify_runner(enriched, enriched["ae"], date_str)
        enriched["claude"] = call_claude_runner(enriched, date_str)

    return top, near_miss

# ---------------------------------------------------------------------------
# Output: Markdown
# ---------------------------------------------------------------------------

def render_markdown(target, movers, near_miss):
    lines = []
    lines.append(f"# Small Cap Evening Rundown — {target.strftime('%A %B %d, %Y')}")
    lines.append(f"Top {len(movers)} HOD runners + {len(near_miss)} near-misses\n")

    for i, m in enumerate(movers):
        c = m["classification"]
        fade_note = "strong fade" if m["fadePct"] > 50 else "moderate fade" if m["fadePct"] > 25 else "held well"
        lines.append(f"## #{i+1}  {m['ticker']}  +{m['hodPct']}% HOD  — [{c['primary_tag']}]")
        lines.append(f"{m['name']} | {m['sector']} | {m['country']} | Float: {m['float']}M ({m.get('float_src','?')}) | MktCap: {fmt_mc(m['marketCap'])}")
        lines.append("")
        lines.append(f"Risk badges: {', '.join(c['risk_badges']) if c['risk_badges'] else '—'}")
        lines.append("")
        insights = c.get("insights") or []
        if insights:
            lines.append("**Why it's moving (grok):**")
            for ins in insights:
                lines.append(f"  - {ins}")
        else:
            lines.append("**Why it ran:**")
            for r in c["reasons"]:
                lines.append(f"  - {r}")
        lines.append("")
        for sec in c.get("key_sections", []):
            header = f"{sec['title']} {sec['emoji']}".strip()
            lines.append(f"**{header}:**")
            if sec["bullets"]:
                for b in sec["bullets"]:
                    lines.append(f"  - {b}")
            elif sec["prose"]:
                lines.append(f"  {sec['prose']}")
            lines.append("")
        jmt_notes = c.get("jmt_notes") or []
        if jmt_notes:
            lines.append("**jmt415 Live Notes (discord):**")
            for n in jmt_notes:
                lines.append(f"  - [{n['date']}] {n['text']}")
            lines.append("")
        if c.get("tldr"):
            lines.append("**AskEdgar TLDR:**")
            for t in c["tldr"]:
                lines.append(f"  - {t}")
            lines.append("")
        lines.append("**Price action:**")
        lines.append(f"  Prev Close : ${m['prevClose']}")
        lines.append(f"  Open       : ${m['open']}  (Gap: {m['gapPct']:+.2f}%)")
        lines.append(f"  HOD        : ${m['high']} @ {m['hodTime'] or '?'} ({m['session'] or ''})")
        lines.append(f"  Close      : ${m['close']}  (Fade: {m['fadePct']}% — {fade_note})")
        lines.append(f"  VWAP       : ${m['vwap']} (closed {m['vsVwap']} VWAP)")
        if m.get("pmHigh"): lines.append(f"  PM High    : ${m['pmHigh']}")
        lines.append("")
        lines.append(f"**Volume:** {fmt_vol(m['vol'])}"
                     + (f" | RelVol {m['relVol']}x vs {m['avgVol']}M avg" if m.get("relVol") else ""))
        lines.append("")
        if m["headlines"]:
            lines.append("**Headlines:**")
            for h in m["headlines"][:3]:
                lines.append(f"  - {h['title']} ({h['publisher']})")
        else:
            lines.append("**Headlines:** none found")
        lines.append("")
        lines.append("-"*60)
        lines.append("")

    if near_miss:
        lines.append(f"## Near-misses: gapped ≥{NEAR_MISS_PCT}% but didn't make top {TOP_N}")
        lines.append("")
        for m in near_miss:
            lines.append(f"- **{m['ticker']}**  +{m['hodPct']}% HOD, Float {m.get('float','?')}M — {m['reason_missed']}")
        lines.append("")

    lines.append("_Paste into Claude for deeper TA review and sector theme analysis._")
    return "\n".join(lines)

# ---------------------------------------------------------------------------
# Output: HTML tiles
# ---------------------------------------------------------------------------

TAG_COLORS = {
    # (tile background, border/accent color, text color for tag pill)
    "RIG":               ("#f0fdf4", "#16a34a", "#ffffff"),
    "FUNDAMENTAL":       ("#ecfdf5", "#059669", "#ffffff"),
    "NEWS-DRIVEN":       ("#fefce8", "#ca8a04", "#ffffff"),
    "UNDERWRITER MANIP": ("#fef2f2", "#dc2626", "#ffffff"),
    "DILUTION BAIT":     ("#fff7ed", "#ea580c", "#ffffff"),
    "RETAIL PUMP":       ("#fdf4ff", "#c026d3", "#ffffff"),
    "COMPLIANCE":        ("#fefce8", "#ca8a04", "#ffffff"),
    "SYMPATHY":          ("#eff6ff", "#2563eb", "#ffffff"),
    "MIXED":             ("#f9fafb", "#6b7280", "#ffffff"),
}

def render_html(target, movers, near_miss):
    def esc(s): return html.escape(str(s) if s is not None else "")

    tiles = []
    for i, m in enumerate(movers):
        c = m["classification"]
        bg, border, tag_text = TAG_COLORS.get(c["primary_tag"], TAG_COLORS["MIXED"])

        # risk badges
        badges = "".join(
            f'<span class="badge">{esc(b)}</span>' for b in c["risk_badges"]
        )

        # headlines
        hl_html = ""
        if m["headlines"]:
            hl_items = "".join(
                f'<li>{esc(h["title"])} <span class="pub">({esc(h["publisher"])})</span></li>'
                for h in m["headlines"][:3]
            )
            hl_html = f'<div class="section-lbl">Headlines</div><ul class="hl">{hl_items}</ul>'

        # "Why it's moving": prefer Grok insights, fall back to rule-based reasons
        insights = c.get("insights") or []
        if insights:
            why_label = "Why it's moving"
            # Convert **bold** markers to <strong> so Grok's headers pop
            def grok_format(s):
                import re
                # Escape first, then swap **text** for bold
                s_escaped = esc(s)
                return re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s_escaped)
            why_body = "<ul class='reasons'>" + "".join(
                f"<li><span class='grok-tag'>grok</span> {grok_format(ins)}</li>"
                for ins in insights
            ) + "</ul>"
        else:
            why_label = "Why it ran"
            why_body = "<ul class='reasons'>" + "".join(
                f"<li>{esc(r)}</li>" for r in c["reasons"]
            ) + "</ul>"

        # Parsed research report sections (News / Dilution / Compliance / Analyst / Catalysts)
        sections_html = ""
        for sec in c.get("key_sections", []):
            body_html = ""
            if sec["bullets"]:
                body_html = "<ul class='sec-body'>" + "".join(
                    f"<li>{esc(b)}</li>" for b in sec["bullets"]
                ) + "</ul>"
            elif sec["prose"]:
                body_html = f"<div class='sec-prose'>{esc(sec['prose'])}</div>"
            sections_html += (
                f'<div class="sec"><div class="sec-head">{esc(sec["title"])} '
                f'<span class="sec-emoji">{sec["emoji"]}</span></div>{body_html}</div>'
            )

        # jmt415 Discord commentary (if any, separate from report's Analyst Notes)
        jmt_html = ""
        jmt_notes = c.get("jmt_notes") or []
        if jmt_notes:
            rows = "".join(
                f'<li><span class="jmt-date">{esc(n["date"])}</span> {esc(n["text"])}</li>'
                for n in jmt_notes
            )
            jmt_html = (
                f'<div class="sec"><div class="sec-head">jmt415 Live Notes '
                f'<span class="jmt-badge">discord</span></div>'
                f'<ul class="sec-body jmt-list">{rows}</ul></div>'
            )

        tldr_html = ""
        if c.get("tldr"):
            tldr_items = "".join(f"<li>{esc(t)}</li>" for t in c["tldr"])
            tldr_html = f'<div class="section-lbl">AskEdgar TLDR</div><ul class="tldr">{tldr_items}</ul>'

        tiles.append(f"""
        <div class="tile" style="border-left: 4px solid {border}; background: {bg};">
          <div class="tile-head">
            <div class="tile-rank">#{i+1}</div>
            <div class="tile-ticker">{esc(m['ticker'])}</div>
            <div class="tile-tag" style="background:{border};color:{tag_text};">{esc(c['primary_tag'])}</div>
            <div class="tile-hod">+{m['hodPct']}% HOD</div>
          </div>
          <div class="tile-sub">
            <span>Float {esc(m.get('float','?'))}M <span class="src">({esc(m.get('float_src','?'))})</span></span>
            <span>•</span>
            <span>{esc(m.get('sector',''))}</span>
            <span>•</span>
            <span>{esc(m.get('country',''))}</span>
            <span>•</span>
            <span>MktCap {esc(fmt_mc(m.get('marketCap',0)))}</span>
          </div>
          <div class="badges">{badges}</div>
          <div class="section-lbl">{esc(why_label)}</div>
          {why_body}
          {sections_html}
          {jmt_html}
          {tldr_html}
          <div class="pa">
            <div><span>Prev</span><b>${m['prevClose']}</b></div>
            <div><span>Open</span><b>${m['open']}</b> <i>({m['gapPct']:+.1f}%)</i></div>
            <div><span>HOD</span><b>${m['high']}</b> <i>{esc(m.get('hodTime') or '')}</i></div>
            <div><span>Close</span><b>${m['close']}</b> <i>(fade {m['fadePct']}%)</i></div>
            <div><span>VWAP</span><b>${m['vwap']}</b> <i>({m['vsVwap']})</i></div>
            <div><span>Vol</span><b>{esc(fmt_vol(m['vol']))}</b>{f" <i>RelVol {m['relVol']}x</i>" if m.get('relVol') else ''}</div>
          </div>
          {hl_html}
        </div>
        """)

    nm_html = ""
    if near_miss:
        rows = "".join(
            f"<tr><td><b>{esc(m['ticker'])}</b></td>"
            f"<td>+{m['hodPct']}%</td>"
            f"<td>{esc(m.get('float','?'))}M</td>"
            f"<td>{esc(m['reason_missed'])}</td></tr>"
            for m in near_miss
        )
        nm_html = f"""
        <h2 class="section">Near-misses: gapped ≥{NEAR_MISS_PCT}% but didn't make top {TOP_N}</h2>
        <table class="nm"><thead><tr><th>Ticker</th><th>HOD %</th><th>Float</th><th>Reason</th></tr></thead>
        <tbody>{rows}</tbody></table>
        """

    return f"""<!DOCTYPE html>
<html><head><meta charset="utf-8">
<title>Evening Rundown — {target}</title>
<style>
  body {{ background: #ffffff; color: #1f2937;
          font-family: -apple-system, 'Segoe UI', Roboto, sans-serif;
          max-width: 1100px; margin: 0 auto; padding: 24px;
          line-height: 1.5; }}
  h1 {{ font-size: 22px; margin: 0 0 4px; color: #111827; font-weight: 600; }}
  .phase {{ background: #eff6ff; color: #1e40af; padding: 8px 14px; border-radius: 6px;
            font-size: 13px; margin-bottom: 24px; display: inline-block;
            border: 1px solid #dbeafe; }}
  .tile {{ border-radius: 10px; padding: 16px 20px; margin-bottom: 14px;
           border: 1px solid #e5e7eb; box-shadow: 0 1px 2px rgba(0,0,0,0.04); }}
  .tile-head {{ display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }}
  .tile-rank {{ color: #9ca3af; font-size: 13px; font-weight: 600; }}
  .tile-ticker {{ font-size: 19px; font-weight: 700; letter-spacing: 0.5px; color: #111827; }}
  .tile-tag {{ padding: 3px 10px; border-radius: 4px; font-size: 11px; font-weight: 700;
               text-transform: uppercase; letter-spacing: 0.3px; }}
  .tile-hod {{ margin-left: auto; font-size: 15px; font-weight: 600; color: #059669; }}
  .tile-sub {{ color: #6b7280; font-size: 12px; display: flex; gap: 6px; flex-wrap: wrap;
               margin-bottom: 10px; }}
  .badges {{ display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }}
  .badge {{ background: #ffffff; padding: 3px 9px; border-radius: 12px;
            font-size: 11px; color: #4b5563; border: 1px solid #e5e7eb; }}
  .section-lbl {{ color: #6b7280; font-size: 11px; text-transform: uppercase;
                  letter-spacing: 0.5px; margin: 10px 0 4px; font-weight: 600; }}
  .reasons, .hl, .tldr {{ margin: 0 0 8px; padding-left: 20px; font-size: 13px; line-height: 1.6; }}
  .reasons li {{ margin-bottom: 3px; color: #1f2937; }}
  .grok-tag {{ display: inline-block; background: #eef2ff; color: #4338ca; padding: 1px 6px;
               border-radius: 3px; font-size: 10px; font-weight: 600; text-transform: lowercase;
               margin-right: 4px; letter-spacing: 0.3px; }}
  .jmt-badge {{ display: inline-block; background: #f3e8ff; color: #7c3aed; padding: 1px 6px;
                border-radius: 3px; font-size: 10px; font-weight: 600; text-transform: lowercase;
                margin-left: 4px; letter-spacing: 0.3px; }}
  .jmt-list li {{ margin-bottom: 6px; }}
  .jmt-date {{ color: #9ca3af; font-size: 11px; font-family: monospace; margin-right: 6px; }}
  .sec {{ margin: 10px 0 6px; }}
  .sec-head {{ font-weight: 600; font-size: 12px; color: #374151; margin-bottom: 3px;
               display: flex; align-items: center; gap: 6px; }}
  .sec-emoji {{ font-size: 13px; }}
  .sec-body {{ margin: 2px 0 4px; padding-left: 20px; font-size: 12.5px; line-height: 1.55; color: #1f2937; }}
  .sec-body li {{ margin-bottom: 2px; }}
  .sec-prose {{ font-size: 12.5px; line-height: 1.55; color: #1f2937; }}
  .tldr {{ font-size: 12px; color: #4b5563; background: #ffffff;
           padding: 10px 10px 10px 28px; border-radius: 6px; margin-top: 4px;
           border: 1px solid #e5e7eb; }}
  .tldr li {{ margin-bottom: 4px; }}
  .src {{ color: #9ca3af; font-size: 10px; }}
  .pa {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px 18px;
         font-size: 12px; margin-top: 8px; padding-top: 10px;
         border-top: 1px solid #e5e7eb; }}
  .pa div span {{ color: #6b7280; margin-right: 6px; }}
  .pa div b {{ color: #111827; }}
  .pa div i {{ color: #6b7280; font-style: normal; }}
  .hl li {{ color: #1f2937; }}
  .hl .pub {{ color: #9ca3af; font-size: 11px; }}
  .section {{ margin-top: 40px; color: #111827; font-size: 16px;
              border-bottom: 1px solid #e5e7eb; padding-bottom: 6px; font-weight: 600; }}
  .nm {{ width: 100%; border-collapse: collapse; font-size: 13px; }}
  .nm th {{ text-align: left; color: #6b7280; font-weight: 500; padding: 8px;
           border-bottom: 1px solid #e5e7eb; }}
  .nm td {{ padding: 8px; border-bottom: 1px solid #f3f4f6; color: #1f2937; }}
</style></head>
<body>
  <div class="phase">Evening Rundown — {target.strftime('%A %B %d, %Y')} — Top {len(movers)} HOD runners</div>
  <h1>Small Cap Evening Recap</h1>
  {''.join(tiles)}
  {nm_html}
</body></html>"""

# ---------------------------------------------------------------------------
# Heat-gauge JSON output (heat-gauge.v1 schema for data2.json merge)
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Claude API (Haiku 4.5) — per-runner catalyst tag / news summary / bull & bear
# factors, and a once-per-day cross-runner trend summary.
# ---------------------------------------------------------------------------

_CLAUDE_BLOCKED = False


def _extract_json(text):
    """Pull the first JSON object out of a Claude reply, tolerant of code fences."""
    if not text:
        return None
    t = text.strip()
    if t.startswith("```"):
        t = t.split("```", 2)[1] if t.count("```") >= 2 else t.strip("`")
        if t.lstrip().lower().startswith("json"):
            t = t.lstrip()[4:]
    start = t.find("{")
    end = t.rfind("}")
    if start == -1 or end == -1 or end < start:
        return None
    try:
        return json.loads(t[start:end + 1])
    except Exception:
        return None


def call_claude(prompt, max_tokens=700):
    """
    Single Messages API call to Haiku 4.5. Returns the text reply, or None if
    no key is set / the call fails. On a hard auth/credit error we flip
    _CLAUDE_BLOCKED so we stop hammering for the rest of the run.
    """
    global _CLAUDE_BLOCKED
    if _CLAUDE_BLOCKED or not ANTHROPIC_API_KEY:
        return None
    headers = {
        "x-api-key":         ANTHROPIC_API_KEY,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type":      "application/json",
    }
    payload = {
        "model":      ANTHROPIC_MODEL,
        "max_tokens": max_tokens,
        "messages":   [{"role": "user", "content": prompt}],
    }
    for attempt in range(3):
        try:
            r = requests.post(ANTHROPIC_BASE, headers=headers, json=payload, timeout=40)
        except Exception as e:
            print(f"    claude network error: {e}")
            time.sleep(2)
            continue
        if r.status_code == 200:
            try:
                blocks = r.json().get("content", [])
                return "".join(b.get("text", "") for b in blocks if b.get("type") == "text")
            except Exception:
                return None
        if r.status_code in (401, 403):
            print(f"    ⛔ Claude auth error {r.status_code} — disabling Claude for this run.")
            _CLAUDE_BLOCKED = True
            return None
        if r.status_code == 429:
            wait = int(r.headers.get("retry-after", 5))
            print(f"    ⏸  Claude 429, waiting {min(wait, 30)}s (attempt {attempt+1}/3)...")
            time.sleep(min(wait, 30))
            continue
        if r.status_code >= 500:
            time.sleep(3)
            continue
        print(f"    claude {r.status_code}: {r.text[:160]}")
        return None
    return None


def fallback_catalyst_tag(headlines, news_status="none"):
    """
    Keyword-map headlines to a v2 catalyst tag when Claude is unavailable.

    NO-NEWS is a CLAIM, not a default. It may only be returned when the news
    fetch actually succeeded and found nothing (`news_status == "none"`). A 429,
    a timeout, or a date outside the feed's reach all mean we don't know — and
    labelling those NO-NEWS makes a rate-limit look like a clean tape.
    """
    text = " ".join((h.get("title", "") if isinstance(h, dict) else str(h)) for h in (headlines or [])).lower()
    if not text.strip():
        return "NO-NEWS" if news_status == "none" else None
    rules = [
        (("phase 3", "phase iii", "phase-3"), "PHASE-3"),
        (("phase 2", "phase ii", "phase-2"), "PHASE-2"),
        (("phase 1", "phase i", "phase-1"), "PHASE-1"),
        (("fda", "approval", "clearance", "authorization", "breakthrough"), "FDA"),
        (("earnings", "beats", "guidance", "quarterly results", "revenue"), "EARNINGS"),
        (("bankrupt", "chapter 11", "chapter 7", "delist"), "BANKRUPTCY"),
        (("acquire", "acquisition", "acquired", "to buy"), "ACQUISITION"),
        (("merger", "merge", "business combination"), "MERGER"),
        (("buyback", "repurchase"), "SHARE-BUYBACK"),
        (("compliance", "regain", "nasdaq notice", "listing requirement"), "COMPLIANCE"),
        (("halt", "resume", "resumption"), "HALT-RESUME"),
        (("contract", "award", "purchase order", "deal", "partnership"), "CONTRACT"),
        (("offering", "priced", "registered direct", "atm", "shelf", "warrant"), "OFFERING"),
    ]
    for kws, tag in rules:
        if any(k in text for k in kws):
            return tag
    # Headlines existed but matched no rule — that's "we found news we couldn't
    # classify", never "no news".
    return None


def call_claude_runner(m, date_str):
    """
    Per-runner Claude pass → {newsSummary, bullFactors, bearFactors, tag}.
    Degrades to a keyword fallback (no summary/factors) if Claude is unavailable.
    """
    # Kept as dicts, not flattened to title strings: the context below passes each
    # headline's date through so Claude can weigh how recent the catalyst is.
    headlines = [h for h in (m.get("headlines") or []) if h.get("title")]
    fallback = {
        "newsSummary": None,
        "bullFactors": [],
        "bearFactors": [],
        "setupGrade":  None,
        "tag":         fallback_catalyst_tag(m.get("headlines"), m.get("news_status", "none")),
        # No Claude means no theme judgement. Emitting regex candidates unjudged
        # would produce exactly the naive-substring themes the spec forbids.
        "themes":      [],
        "themeStatus": "unknown" if m.get("news_status") in ("error", "outrange") else "none",
    }
    if _CLAUDE_BLOCKED or not ANTHROPIC_API_KEY:
        return fallback

    _theme_ctx = themes_mod.build_theme_context(m, m.get("news_items"))
    context = {
        "ticker":     m.get("ticker"),
        "date":       date_str,
        "hodPct":     m.get("hodPct"),
        "fadePct":    m.get("fadePct"),
        "gapPct":     m.get("gapPct"),
        "float_m":    m.get("float"),
        "sector":     m.get("sector"),
        "country":    m.get("country"),
        "marketCap":  m.get("marketCap"),
        "relVol":     m.get("relVol"),
        # Rich news items, each carrying whether it landed BEFORE the high (so it
        # could be the catalyst) or AFTER it (reactive). Claude gets the
        # distinction so it stops treating a response-to-the-move release as a
        # cause. news_status tells it whether "no news" is even a claim we can make.
        "news_status": m.get("news_status", "none"),
        "news": [{"title": i["title"], "source": i["source_type"],
                  "when": i.get("published_utc"), "relative_to_high": i.get("rel")}
                 for i in (m.get("news_items") or [])[:8]],
        # Theme signals. regex_candidates are SUGGESTIONS from word-boundary
        # matching; sector/country/float_tier are in here because "China + low
        # float + no cash catalyst" is a pattern no headline regex can see.
        "theme_vocabulary": themes_mod.THEME_VOCAB,
        "theme_signals": _theme_ctx,
    }
    prompt = (
        "You are analyzing a small-cap momentum runner for an experienced day trader.\n\n"
        f"TRADER FRAMEWORK:\n{PLAYBOOK_CONTEXT}\n\n"
        f"TODAY'S RUNNER DATA:\n{json.dumps(context, default=str)}\n\n"
        "NEWS RULES:\n"
        "  · Items with relative_to_high='after' FOLLOWED the move. They are reactive and\n"
        "    must never be described as the cause of it.\n"
        "  · Only use the NO-NEWS tag when news_status is exactly 'none', which means the\n"
        "    sources were checked and were genuinely empty. If news_status is 'error' or\n"
        "    'outrange' the news is UNKNOWN, not absent — pick the best tag from price\n"
        "    action instead and do not claim there was no news.\n"
        "  · Do not restate the same story more than once.\n\n"
        + themes_mod.PROMPT_RULES + "\n"
        # Trimmed 2026-11-24: the summary, bull/bear factors and AI grade were
        # dropped from the day tile (FirstPrint facts replaced them), so the
        # model is no longer asked for them. Tag and themes are still used
        # across the dashboard and by the review system.
        "Return ONLY a JSON object with these exact keys:\n"
        '  "tag": one of ' + json.dumps(CATALYST_TAGS) + " — pick the single best catalyst,\n"
        '  "themes": array of AT MOST 3 objects [{"theme": <from theme_vocabulary>, "confidence": 0.0-1.0}],\n'
        "            ordered by confidence, or [] if no theme is clearly present.\n"
        "No prose outside the JSON."
    )
    text = call_claude(prompt, max_tokens=300)
    data = _extract_json(text)
    if not data:
        return fallback

    tag = str(data.get("tag", "")).upper().strip()
    if tag not in CATALYST_TAGS:
        tag = fallback["tag"]
    def _arr(v):
        return [str(x) for x in v][:4] if isinstance(v, list) else []
    grade = str(data.get("setupGrade", "")).upper().strip()
    if grade not in SETUP_GRADES:
        grade = None
    # Anything outside the vocabulary or under the confidence floor is dropped,
    # not coerced. An empty theme list is better than a wrong one.
    theme_list, theme_status = themes_mod.normalize(
        data.get("themes"), m.get("news_status", "none"))
    return {
        "newsSummary": (str(data["newsSummary"]).strip() if data.get("newsSummary") else None),
        "bullFactors": _arr(data.get("bullFactors")),
        "bearFactors": _arr(data.get("bearFactors")),
        "setupGrade":  grade,
        "tag":         tag,
        "themes":      theme_list,
        "themeStatus": theme_status,
    }


def call_claude_daily(movers, date_str):
    """
    Once-per-day cross-runner trend summary → string (or None if Claude off).
    Summarizes what themes/tags/countries/float tiers / $ volume are bubbling up.
    """
    if _CLAUDE_BLOCKED or not ANTHROPIC_API_KEY or not movers:
        return None
    rows = []
    for m in movers:
        cl = m.get("claude") or {}
        rows.append({
            "sym":       m.get("ticker"),
            "hodPct":    m.get("hodPct"),
            "fadePct":   m.get("fadePct"),
            "tag":       cl.get("tag"),
            "sector":    m.get("sector"),
            "country":   m.get("country"),
            "float_m":   m.get("float"),
            "volDollar": (round(m.get("vwap", 0) * m.get("vol", 0)) if m.get("vwap") and m.get("vol") else None),
            "session":   session_bucket(m.get("hodTime")),
        })
    prompt = (
        "You are writing a tape read for an experienced small-cap momentum trader.\n\n"
        f"TRADER FRAMEWORK:\n{PLAYBOOK_CONTEXT}\n\n"
        f"Date: {date_str}. Today's top runners:\n{json.dumps(rows, default=str)}\n\n"
        "Write 2-4 sentences covering: dominant catalyst type, country/sector concentration, "
        "float tier skew, where HODs printed (session vs premarket), and whether today's tape "
        "signals a hot/neutral/cold cycle for this trader's style. Be specific and direct.\n\n"
        f"{OBJECTIVE_TONE_RULE}\n\n"
        "Return ONLY the paragraph, no JSON, no preamble."
    )
    text = call_claude(prompt, max_tokens=400)
    return text.strip() if text else None


THRESHOLDS = {
    "hodHot":       150,
    "hodNeutralLo": 100,
    "fadeHot":      25,
    "fadeCold":     40,
}

def build_heat_gauge_entry(target_date, movers, near_miss):
    """
    Convert one day's movers into a heat-gauge.v1 entry dict.
    Mirrors the schema used by historical_heatgauge.py so merge.py
    can fold it straight into data2.json.
    """
    date_str = str(target_date)
    runners  = []

    for m in movers:
        c    = m["classification"]
        cl   = m.get("claude") or {}
        news = [h["title"] for h in (m.get("headlines") or []) if h.get("title")]
        vol_dollar = round(m["vwap"] * m["vol"]) if m.get("vwap") and m.get("vol") else None

        # Build sections from classification key_sections + reasons
        sections = []
        for sec in c.get("key_sections", []):
            sections.append({
                "title":   sec["title"],
                "emoji":   sec.get("emoji"),
                "bullets": sec.get("bullets", []),
                "prose":   sec.get("prose"),
            })
        if not sections and c.get("reasons"):
            sections.append({
                "title":   "Why it ran",
                "emoji":   None,
                "bullets": c["reasons"],
                "prose":   None,
            })

        runner = {
            "sym":          m["ticker"],
            "hod":          int(m["hodPct"]),
            "hodExact":     m["hodPct"],
            "news":         news,
            # v2 catalyst tag comes from Claude; fall back to legacy classifier tag.
            "tag":          cl.get("tag") or c["primary_tag"],
            "name":         m.get("name", m["ticker"]),
            "sector":       m.get("sector", "Unknown"),
            "country":      m.get("country", "US"),
            "floatM":       m.get("float"),
            "floatTier":    float_tier(m.get("float")),
            # AE (AskEdgar) | FP (FirstPrint) | Polygon
            "floatSrc":     m.get("float_src", "Polygon"),
            # FirstPrint's own facts for this company as of the run: can it sell
            # stock today and how, dilution risk, cash, splits, deficiency notice.
            # Stored as returned, no AI rewriting. null when FirstPrint was not
            # used for this runner. `country` above is the HEADQUARTERS country
            # when this is present; fp.incCode is where it is incorporated.
            "fp":           m.get("fp"),
            "marketCap":    fmt_mc(m.get("marketCap", 0)),
            "riskBadges":   c.get("risk_badges", []),
            "sections":     sections,
            "reasons":      c.get("reasons", []),
            "insights":     c.get("insights", []),
            "jmtNotes":     c.get("jmt_notes", []),
            "tldr":         c.get("tldr", []),
            "prevClose":    m["prevClose"],
            "open":         m["open"],
            "gapPct":       m["gapPct"],
            "time":         m.get("session", "session"),
            "session":      session_bucket(m.get("hodTime")),
            "high":         m["high"],
            "hodTimeExact": m.get("hodTime"),
            "close":        m["close"],
            "fade":         int(m["fadePct"]),
            "fadeExact":    m["fadePct"],
            "vwap":         m["vwap"],
            "vsVwap":       m["vsVwap"],
            "pmHigh":       m.get("pmHigh"),
            "volRaw":       fmt_vol(m["vol"]),
            "volDollar":    vol_dollar,
            "relVol":       m.get("relVol"),
            "avgVolM":      m.get("avgVol"),
            # v2 badges + Claude-generated research
            "ssr":          bool(m.get("ssr")),
            "reverseSplit": m.get("reverse_split"),
            "newsHeadlines": news,
            # v2 news: discrete items, newest first, stored RAW. The UI renders
            # these directly — no AI paraphrasing, no "possible reasons" bullets.
            # `rel` says whether an item preceded the high (possible catalyst) or
            # followed it (reactive), which is what stops a response-to-the-move
            # press release from reading like a cause.
            "newsItems":    m.get("news_items", []),
            # ok | none | error | outrange. NO-NEWS may only be inferred from
            # "none"; the others mean we don't actually know.
            "newsStatus":   m.get("news_status", "none"),
            # THEME is a separate field from `tag` (catalyst) and never overwrites
            # it — they answer different questions and both are filterable.
            # themeStatus: ok | none | nonews | unknown. A runner with NO
            # themeStatus at all predates theming entirely, which the UI must not
            # render as "no theme".
            "themes":       cl.get("themes", []),
            "themeStatus":  cl.get("themeStatus", "none"),
            # Polygon MIC + the TradingView symbol chart-img needs. tvSymbol is
            # null for tickers that can't be addressed safely (rights/preferred
            # suffixes, unmapped exchanges) — see symbols.py for why guessing is
            # worse than skipping.
            "exchange":     m.get("exchange"),
            "tvSymbol":     m.get("tv_symbol"),
            "newsSummary":  cl.get("newsSummary"),
            "bullFactors":  cl.get("bullFactors", []),
            "bearFactors":  cl.get("bearFactors", []),
            "setupGrade":   cl.get("setupGrade"),
        }
        runners.append(runner)

    # Day-level summary fields
    lead    = runners[0] if runners else {}
    avg_hod = round(sum(r["hod"] for r in runners) / len(runners)) if runners else 0
    avg_fad = round(sum(r["fade"] for r in runners) / len(runners)) if runners else 0
    pm_led  = sum(1 for r in runners if r["time"] == "premarket")

    if pm_led >= len(runners) * 0.6:
        theme = "PM-Led Tape"
    elif avg_hod >= 150:
        theme = "Hot Tape"
    elif avg_hod >= 100:
        theme = "Active Tape"
    else:
        theme = "Choppy Mixed"

    news_note = ""
    for r in runners:
        if r["news"]:
            news_note = f" news: {r['sym']} — \"{r['news'][0]}\"."
            break

    note = (
        f"{lead.get('sym','')} led +{lead.get('hodExact',0)}% "
        f"({lead.get('fade',0)}% fade). "
        f"{sum(1 for r in runners if r['fade'] < 20)}/{len(runners)} "
        f"held <20% fade.{news_note}"
    ) if runners else "No qualifying runners."

    # v2: once-per-day Claude trend summary across all runners. Lives on the entry
    # (not top-level) so merge.py carries it into data2.json intact.
    ai_summary = call_claude_daily(movers, date_str) if DAILY_SUMMARY else None

    return {
        "date":    date_str,
        "runners": runners,
        "hod":     lead.get("hod", 0),
        "fade":    avg_fad,
        "hodTime": lead.get("time", "session"),
        "theme":   theme,
        "note":    note,
        "aiSummary": ai_summary,
    }


def render_heat_gauge_json(target_date, movers, near_miss):
    """Build the full heat-gauge.v1 wrapper for a single day."""
    entry = build_heat_gauge_entry(target_date, movers, near_miss)
    return {
        "schema":     "heat-gauge.v1",
        "exportedAt": datetime.utcnow().isoformat() + "Z",
        "count":      len(movers),
        "thresholds": THRESHOLDS,
        # Ship the vocabulary WITH the data. v2schema.jsx keeps a hand-written
        # mirror (the browser can't import Python) and checks itself against
        # this at startup, so a drift is reported rather than discovered by
        # someone hand-picking a theme the pipeline can't read back.
        "themeVocab": themes_mod.THEME_VOCAB,
        "entries":    [entry],
    }


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    global POLYGON_API_KEY, ASKEDGAR_API_KEY, ANTHROPIC_API_KEY, DEBUG_MODE

    print("📊 Small Cap Evening Rundown Generator")
    print("=" * 50)
    # Say WHICH repo this run will write to before a single API call is spent.
    # The output path used to be hardcoded, so it was possible to run the
    # sandbox script and have it write into production without noticing.
    _repo = os.path.basename(OUTPUT_DIR.rstrip("\\/")) or OUTPUT_DIR
    print(f"\n  Running from : {os.path.dirname(os.path.abspath(__file__))}")
    print(f"  Writing to   : {OUTPUT_DIR}")
    if "sandbox" in _repo.lower():
        print("  Repo         : SANDBOX  (safe to experiment)")
    else:
        print("  Repo         : *** PRODUCTION *** - merge.py here updates the live data2.json")
    print("=" * 50)

    # ── Keys: environment only, never prompted ─────────────────────
    # All four come from Windows user env vars, same as every other tool in this
    # project. Prompting for them meant pasting secrets into a terminal AND made
    # the script impossible to automate — a script that blocks on input() can't
    # run under Task Scheduler, which is the whole point of the 1m archive only
    # existing going forward.
    #
    # Missing keys fail LOUDLY here rather than degrading silently mid-run.
    POLYGON_API_KEY = os.environ.get("POLYGON_API_KEY", "").strip()
    ASKEDGAR_API_KEY = os.environ.get("ASKEDGAR_API_KEY", "").strip()
    ANTHROPIC_API_KEY = os.environ.get("ANTHROPIC_API_KEY", "").strip()

    missing = [n for n, v in (("POLYGON_API_KEY", POLYGON_API_KEY),
                              ("ASKEDGAR_API_KEY", ASKEDGAR_API_KEY)) if not v]
    if missing:
        print("\n  MISSING REQUIRED ENVIRONMENT VARIABLES: " + ", ".join(missing))
        print("  Set them and open a NEW terminal (setx only affects future processes):")
        for n in missing:
            print(f'      setx {n} "your-key-here"')
        print("\n  Nothing was pulled and nothing was written.")
        return

    print("\n  Keys loaded from environment:")
    print(f"    POLYGON_API_KEY   ok ({len(POLYGON_API_KEY)} chars)")
    print(f"    ASKEDGAR_API_KEY  ok ({len(ASKEDGAR_API_KEY)} chars)")
    # Anthropic stays optional — without it the run still produces price action,
    # news and charts, just no Claude summaries, tags, grades or themes.
    if ANTHROPIC_API_KEY:
        print(f"    ANTHROPIC_API_KEY ok ({len(ANTHROPIC_API_KEY)} chars)")
    else:
        print("    ANTHROPIC_API_KEY NOT SET - no Claude summaries, tags, grades or themes")
    print(f"    CHARTIMG_API_KEY  {'ok' if charts_mod.CHARTIMG_KEY else 'NOT SET - auto charts skipped'}")

    if DEBUG_MODE:
        print("  Debug mode ON (--debug) - first ticker's raw AskEdgar response will be saved.")

    # --date YYYY-MM-DD (or --date today) makes the run fully non-interactive,
    # which is what Task Scheduler needs. Without it, the date is the ONLY
    # question asked.
    cli_date = None
    if "--date" in sys.argv:
        i = sys.argv.index("--date")
        if i + 1 < len(sys.argv):
            cli_date = sys.argv[i + 1].strip()
    if cli_date:
        if cli_date.lower() in ("today", "latest"):
            target = date.today()
            while not is_trading_day(target):
                target -= timedelta(days=1)
        else:
            try:
                parts = cli_date.split("-")
                target = date(int(parts[0]), int(parts[1]), int(parts[2]))
            except Exception:                               # noqa: BLE001
                print(f"  --date {cli_date} is not YYYY-MM-DD. Nothing run.")
                return
            if not is_trading_day(target):
                print(f"  --date {cli_date} is not a trading day. Nothing run.")
                return
            if target > date.today():
                print("  --date cannot be in the future. Nothing run.")
                return
        print(f"  Date from --date: {target}")

    while not cli_date:
        print("\nEnter date to pull (YYYY-MM-DD), or press Enter for most recent trading day:")
        date_input = input("> ").strip()
        if not date_input:
            target = date.today()
            while not is_trading_day(target):
                target -= timedelta(days=1)
            break
        try:
            parts = date_input.split("-")
            target = date(int(parts[0]), int(parts[1]), int(parts[2]))
            if not is_trading_day(target):
                print(f"  {date_input} not a trading day.")
                continue
            if target > date.today():
                print("  Date cannot be in the future.")
                continue
            break
        except:
            print("  Invalid format. Use YYYY-MM-DD.")

    date_str = str(target)

    # Tell the user NOW, before a single Polygon/Claude/chart-img call, that this
    # date is already in data2.json and a plain merge will refuse it. Finding
    # that out at the end means 40 chart-img calls spent on output that can't be
    # delivered without --force.
    _existing = os.path.join(OUTPUT_DIR, "data2.json")
    if os.path.isfile(_existing):
        try:
            with open(_existing, "r", encoding="utf-8") as fh:
                _dates = {e.get("date") for e in json.load(fh).get("entries", [])}
            if date_str in _dates:
                print(f"\n  !! {date_str} ALREADY EXISTS in {_existing}")
                print("  !! merge.py SKIPS existing dates by default, so this run's output")
                print("  !! will not reach the app unless you replace it:")
                print(f"  !!     py -3 merge.py --force        (replace without asking)")
                print(f"  !!     py -3 merge.py                (shows old vs new, asks y/N)")
                # An unattended run must not block on a prompt; --date implies
                # "you already decided", so it continues and the closing line
                # still tells you to merge with --force.
                if cli_date:
                    print("  (--date given, continuing without asking)")
                else:
                    print("\n  Continue anyway? (Y/n):")
                    if input("  > ").strip().lower() in ("n", "no"):
                        print("  Aborted before spending any API calls.")
                        return
        except Exception as e:                              # noqa: BLE001
            print(f"  (could not pre-check data2.json: {e})")

    print(f"\nRunning rundown for {date_str}...")

    news_sources.reset_run_stats()
    charts_mod.reset_run_stats()
    movers, near_miss = get_day_movers(target)
    if not movers:
        print("No movers found.")
        if not cli_date:
            input("\nPress Enter to close...")
        return

    hg_json  = render_heat_gauge_json(target, movers, near_miss)

    # Resolve output directory — fall back to current folder if OUTPUT_DIR missing
    out_dir = OUTPUT_DIR if OUTPUT_DIR and os.path.isdir(OUTPUT_DIR) else os.getcwd()
    if out_dir != os.getcwd():
        print(f"\n  Output directory: {out_dir}")
    else:
        print(f"\n  ⚠  OUTPUT_DIR not found — saving to current folder instead.")

    hg_file = os.path.join(out_dir, f"heat-gauge-{date_str}.json")

    with open(hg_file, "w", encoding="utf-8") as f:
        json.dump(hg_json, f, indent=2, ensure_ascii=False)

    # ── Auto chart capture ─────────────────────────────────────────
    # Runs AFTER the JSON is written, so a chart-img or Firebase problem can
    # never cost you the day's data. Entirely optional: no key, no charts, no
    # failure. Manual four-slot upload remains the fallback either way.
    if charts_mod.CHARTIMG_KEY and not SKIP_CHARTS:
        print("\n  Capturing charts (4 timeframes per runner)...")
        for m in movers:
            sym = m.get("ticker")
            try:
                slots, errs = charts_mod.capture_runner(
                    sym, date_str, m.get("tv_symbol"))
                mark = f"{len(slots)}/4" if slots else "skipped"
                print(f"    {sym:6} {mark}" + (f"  ({errs[0][:60]})" if errs else ""))
            except charts_mod.QuotaCeiling as e:
                print(f"\n  !! {e}")
                print("  !! Stopping chart capture. The rest of the run is unaffected.")
                break
            except Exception as e:                          # noqa: BLE001
                print(f"    {sym:6} FAILED {type(e).__name__}: {e}")
    elif not charts_mod.CHARTIMG_KEY:
        print("\n  CHARTIMG_API_KEY not set - skipping auto chart capture.")

    # Surfaced rather than silent: if this list is long, the scan thresholds are
    # letting a lot of leveraged wrappers through and the raw candidate pool is
    # not what it looks like.
    if _skipped_instruments:
        print("\n" + "=" * 62)
        print(f"NON-RUNNER INSTRUMENTS EXCLUDED: {len(_skipped_instruments)}")
        for tkr, typ, nm in _skipped_instruments:
            print(f"    {tkr:7} {typ:5} {nm[:46]}")
        print("=" * 62)

    # Loud, at the end, where it can't be missed. Silent empties are how the
    # news path rots without anyone noticing.
    print(news_sources.run_summary())
    if charts_mod.CHARTIMG_KEY and not SKIP_CHARTS:
        print(charts_mod.run_summary())

    print(f"\n✅ Done!")
    print(f"   Heat-gauge: {hg_file}")
    # Name the folder explicitly — "run merge.py there" is how the wrong
    # data2.json gets updated.
    _d2 = os.path.join(out_dir, "data2.json")
    _dupe = False
    if os.path.isfile(_d2):
        try:
            with open(_d2, "r", encoding="utf-8") as fh:
                _dupe = date_str in {e.get("date") for e in json.load(fh).get("entries", [])}
        except Exception:                                   # noqa: BLE001
            pass
    if _dupe:
        print(f"\n→ {date_str} ALREADY EXISTS in data2.json - a plain merge will SKIP it.")
        print(f"  To replace it:  cd /d {out_dir}  &&  py -3 merge.py --force")
        print(f"  To review first: cd /d {out_dir}  &&  py -3 merge.py   (shows old vs new)")
    else:
        print(f"\n→ To fold into data2.json:  cd /d {out_dir}  &&  py -3 merge.py")
    if "sandbox" not in os.path.basename(out_dir.rstrip("\\/")).lower():
        print("  NOTE: that is the PRODUCTION repo. Only merge there when you mean to publish.")

if __name__ == "__main__":
    _failed = False
    try:
        main()
    except Exception as e:
        _failed = True
        print(f"\nERROR: {e}")
        import traceback; traceback.print_exc()
    # Only pause when a human is driving. Under --date (Task Scheduler) the
    # process must exit, and it must exit NON-ZERO on failure so a scheduled
    # run reports as failed rather than silently succeeding.
    if "--date" not in sys.argv:
        input("\nPress Enter to close...")
    if _failed:
        sys.exit(1)
