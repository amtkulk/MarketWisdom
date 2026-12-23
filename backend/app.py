import os
import json
import time
from datetime import datetime, date, timedelta
from flask import Flask, request, jsonify
from flask_cors import CORS
from database import init_db, add_or_update_stock, delete_stock, get_all_stocks, upsert_user, save_chartink_scanner, get_chartink_scanners, delete_chartink_scanner
from database import set_consent, get_consent, list_user_consents
from database import get_chartink_scanners_by_users, delete_chartink_scanner_for_users
from curl_cffi import requests as cffi_requests
from bs4 import BeautifulSoup

app = Flask(__name__)


# Data feeds (Yahoo especially) sometimes hand back NaN/Infinity. Python's json writes
# those as bare NaN, which browsers refuse to parse ("Unexpected token 'N'") and the
# whole page fails. Send them as null instead, for every API response.
from flask.json.provider import DefaultJSONProvider


def _json_safe(o):
    if isinstance(o, float):
        return None if o != o or o in (float("inf"), float("-inf")) else o
    if isinstance(o, dict):
        return {k: _json_safe(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_json_safe(v) for v in o]
    return o


class _SafeJSONProvider(DefaultJSONProvider):
    def dumps(self, obj, **kwargs):
        kwargs.setdefault("allow_nan", False)
        try:
            return super().dumps(obj, **kwargs)        # fast path: nothing to clean
        except ValueError:
            return super().dumps(_json_safe(obj), **kwargs)


app.json = _SafeJSONProvider(app)
# Enable CORS for all routes so the React frontend can talk to this API
CORS(app)

# ── Speed: compress responses + let browsers keep static files ─────────────
# app.js alone is ~400 KB; gzip/brotli makes it ~5× smaller on the wire, and API JSON
# shrinks the same way. (flask-compress was already in requirements but never switched on.)
try:
    from flask_compress import Compress
    _algos = []
    try:
        import brotli  # noqa: F401
        _algos.append("br")
    except ImportError:
        pass
    _algos.append("gzip")
    app.config.update(
        COMPRESS_ALGORITHM=_algos,
        COMPRESS_LEVEL=6, COMPRESS_BR_LEVEL=5,
        COMPRESS_MIN_SIZE=1024,
        COMPRESS_MIMETYPES=["text/html", "text/css", "text/plain", "text/xml", "application/xml",
                            "text/javascript", "application/javascript", "application/json",
                            "application/manifest+json", "image/svg+xml"],
    )
    Compress(app)
except Exception as _e:
    print(f"[Speed] compression off: {_e}")

_STATIC_EXT_LONG = (".js", ".css")
_STATIC_EXT_MEDIA = (".png", ".jpg", ".jpeg", ".webp", ".svg", ".ico", ".gif", ".woff2", ".woff")


@app.after_request
def _cache_headers(resp):
    """Versioned files (app.js?v=72) never change, so browsers keep them for a year; a new
    release changes the ?v= and fetches the new file. Images keep a week. The page itself
    and the service worker are always re-checked so a release shows up at once."""
    try:
        p = request.path.lower()
        if p.startswith("/api/") or resp.status_code not in (200, 304):
            return resp
        if p.endswith(_STATIC_EXT_LONG) and request.args.get("v"):
            resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        elif p.endswith(_STATIC_EXT_MEDIA):
            resp.headers["Cache-Control"] = "public, max-age=604800"
        elif p.endswith((".js", ".css", ".json", ".html", ".xml", ".txt")) or p == "/" or "." not in p.rsplit("/", 1)[-1]:
            resp.headers["Cache-Control"] = "no-cache"
    except Exception:
        pass
    return resp

GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "") # Fetch from environment (GitHub Secrets/App Runner Env)

# Initialize SQLite database
init_db()

# ══════════════════════════════════════════════════════════════
#  GOOGLE SIGN-IN  (Sign in with Google → our own session token)
#  Frontend sends the Google ID token; we verify it against
#  GOOGLE_CLIENT_ID, upsert the user, and issue a signed session
#  token (30 days). Watchlist is scoped per signed-in user; anyone
#  not signed in keeps using the shared 'public' watchlist.
# ══════════════════════════════════════════════════════════════
GOOGLE_CLIENT_ID = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
APP_SECRET = os.environ.get("SECRET_KEY", "").strip()
if not APP_SECRET:
    # Fall back so dev still works, but sessions won't survive a redeploy
    # and are NOT secure for production — set SECRET_KEY on the host.
    APP_SECRET = (GEMINI_API_KEY or "mw-dev-secret-change-me")
    print("[Auth] WARNING: SECRET_KEY env not set — set it in production.")

from itsdangerous import URLSafeTimedSerializer, BadSignature, SignatureExpired
_auth_serializer = URLSafeTimedSerializer(APP_SECRET, salt="mw-auth-v1")
SESSION_MAX_AGE = 60 * 60 * 24 * 30      # 30 days

# Comma-separated list of admin emails (case-insensitive).
APP_VERSION = "v132"      # keep in step with frontend app.js VERSION (shown in the page footer)

# Set on Azure as an env var: ADMIN_EMAILS=login4amit@gmail.com,other@gmail.com
# Built-in admins (always), plus any extra emails from the ADMIN_EMAILS env var.
DEFAULT_ADMINS = {"login4amit@gmail.com", "amtkulk@gmail.com"}
ADMIN_EMAILS = DEFAULT_ADMINS | {
    e.strip().lower()
    for e in (os.environ.get("ADMIN_EMAILS", "") or "").split(",")
    if e.strip()
}
if ADMIN_EMAILS:
    print(f"[Auth] Admin emails configured: {sorted(ADMIN_EMAILS)}")


def _is_admin_email(email):
    return bool(email) and email.strip().lower() in ADMIN_EMAILS


def _verify_google_token(credential):
    """Verify a Google ID token; returns the payload dict or raises."""
    from google.oauth2 import id_token as g_id_token
    from google.auth.transport import requests as g_requests
    return g_id_token.verify_oauth2_token(credential, g_requests.Request(), GOOGLE_CLIENT_ID)


@app.route("/api/auth/google", methods=["POST"])
def api_auth_google():
    try:
        if not GOOGLE_CLIENT_ID:
            return jsonify({"error": "Google sign-in is not configured on the server (GOOGLE_CLIENT_ID missing)."}), 501
        credential = ((request.get_json() or {}).get("credential") or "").strip()
        if not credential:
            return jsonify({"error": "Missing credential"}), 400
        payload = _verify_google_token(credential)
        if not payload.get("email") or not payload.get("email_verified"):
            return jsonify({"error": "Google account email not verified"}), 401
        user = {
            "email":   payload["email"],
            "name":    payload.get("name", ""),
            "picture": payload.get("picture", ""),
            "is_admin": _is_admin_email(payload["email"]),
        }
        try:
            upsert_user(user["email"], user["name"], user["picture"], payload.get("sub", ""))
        except Exception as e:
            print(f"[Auth] upsert_user failed: {e}")
        if not _has_consent(user["email"]):
            # No session until the disclaimer is accepted.
            return jsonify(_consent_challenge(user))
        token = _auth_serializer.dumps(user)
        return jsonify({"token": token, "user": user})
    except Exception as e:
        print(f"[Auth] verification failed: {e}")
        return jsonify({"error": "Google sign-in verification failed"}), 401


# ── Disclaimer consent ──────────────────────────────────────────
CONSENT_VERSION = "2026-10-11"
DISCLAIMER_TEXT = ("Market Wisdom is an informational website created only for information and learning purposes. "
                   "We do not recommend any stock and have no intention of doing so. Nothing on this site is "
                   "investment advice. Before taking any investment decision, please consult your financial advisor.")
_consent_serializer = URLSafeTimedSerializer(APP_SECRET, salt="mw-consent-v1")
CONSENT_TOKEN_MAX_AGE = 15 * 60            # the accept / decline step must happen within 15 min
_consent_cache = {}                        # email -> (accepted: bool, checked_at)


def _has_consent(email):
    """True only if this user has ACCEPTED the disclaimer (cached for 5 min)."""
    email = (email or "").strip().lower()
    if not email:
        return False
    now = time.time()
    hit = _consent_cache.get(email)
    if hit and now - hit[1] < 300:
        return hit[0]
    try:
        c = get_consent(email)
        ok = bool(c and c.get("status") == "accepted")
    except Exception as e:
        print(f"[Consent] lookup failed for {email}: {e}")
        return hit[0] if hit else False
    _consent_cache[email] = (ok, now)
    return ok


def _consent_challenge(user):
    """Response for a verified Google user who hasn't accepted yet: no session
    token, just a short-lived consent token for the accept/decline step."""
    return {"consent_required": True, "consent_token": _consent_serializer.dumps(user),
            "user": {"email": user["email"], "name": user.get("name", "")},
            "disclaimer": DISCLAIMER_TEXT, "version": CONSENT_VERSION}


def _session_user():
    """The user in a valid session token, consent NOT checked."""
    try:
        h = request.headers.get("Authorization", "")
        if not h.startswith("Bearer "):
            return None
        u = _auth_serializer.loads(h[7:], max_age=SESSION_MAX_AGE)
        # Re-evaluate admin status in case ADMIN_EMAILS changed after sign-in.
        if u and u.get("email"):
            u["is_admin"] = _is_admin_email(u["email"])
        return u
    except (BadSignature, SignatureExpired, Exception):
        return None


def current_user():
    """The signed-in user, or None. A session only counts once the user has
    accepted the disclaimer — otherwise they're treated as logged out."""
    u = _session_user()
    if u and _has_consent(u.get("email")):
        return u
    return None


@app.route("/api/auth/consent", methods=["POST"])
def api_auth_consent():
    """Accept or decline the disclaimer. Accept → session token. Decline →
    recorded, and the user stays logged out."""
    body = request.get_json() or {}
    decision = (body.get("decision") or "").lower()
    if decision not in ("accept", "decline"):
        return jsonify({"error": "decision must be accept or decline"}), 400
    user = None
    if body.get("consent_token"):
        try:
            user = _consent_serializer.loads(body["consent_token"], max_age=CONSENT_TOKEN_MAX_AGE)
        except (BadSignature, SignatureExpired):
            return jsonify({"error": "This sign-in has expired. Please sign in with Google again."}), 401
    else:
        user = _session_user()                         # older session that predates the consent step
    if not user or not user.get("email"):
        return jsonify({"error": "Please sign in with Google first."}), 401
    status = "accepted" if decision == "accept" else "declined"
    try:
        set_consent(user["email"], status, CONSENT_VERSION)
    except Exception as e:
        print(f"[Consent] save failed: {e}")
        return jsonify({"error": "Could not record your choice. Please try again."}), 500
    _consent_cache[user["email"].strip().lower()] = (status == "accepted", time.time())
    if status != "accepted":
        return jsonify({"ok": True, "accepted": False})
    user["is_admin"] = _is_admin_email(user["email"])
    return jsonify({"ok": True, "accepted": True, "token": _auth_serializer.dumps(user), "user": user})


@app.route("/api/auth/me")
def api_auth_me():
    """Validate the stored session on page load. Sessions issued before the
    consent step get a consent challenge instead of access."""
    u = _session_user()
    if not u:
        return jsonify({"error": "Not signed in"}), 401
    if not _has_consent(u.get("email")):
        return jsonify(_consent_challenge(u))
    return jsonify({"user": u})


@app.route("/api/admin/consents")
def api_admin_consents():
    """Admin-only: every user's email and whether they accepted the disclaimer."""
    _, err = _require_admin()
    if err: return err
    try:
        return jsonify({"users": list_user_consents(), "version": CONSENT_VERSION})
    except Exception as e:
        return jsonify({"error": f"Could not load consents: {e}"}), 500


@app.before_request
def _start_background_readers():
    """Keep NSE's filing feeds (Corporate Actions + result dates) read every ~10 min."""
    if os.environ.get("MW_NO_POLLERS") == "1":
        return
    try:
        import nse_feeds
        nse_feeds.ensure_poller()
    except Exception as e:
        print(f"[NSE] poller start failed: {e}")
    try:
        import auto_sales_collect
        auto_sales_collect.ensure_started()       # monthly car / two-wheeler numbers, collected automatically
    except Exception as e:
        print(f"[AutoSales] collector start failed: {e}")
    try:
        import ipo
        ipo.init(nse_get=get_nse_data)
        ipo.ensure_started()                      # IPO list + grey market premium, every 30 min (7 AM–11 PM)
    except Exception as e:
        print(f"[IPO] poller start failed: {e}")
    try:
        import scanner_auto
        scanner_auto.ensure_started(_scanner_run_blocking)   # every scanner at 8 AM after a trading day
    except Exception as e:
        print(f"[ScannerAuto] start failed: {e}")
    try:
        import oi_writers
        oi_writers.ensure_started()                # Nifty option OI every 3 min in market hours
    except Exception as e:
        print(f"[OI writers] start failed: {e}")
    try:
        import stock_of_day
        stock_of_day.ensure_started()              # Stock of the Day list at 9 AM
    except Exception as e:
        print(f"[StockOfDay] start failed: {e}")
    try:
        import eod
        eod.ensure_started()                       # daily prices → swing scanner, track record, market mood
    except Exception as e:
        print(f"[EOD] start failed: {e}")
    try:
        import global_snapshot
        global_snapshot.ensure_started()           # global market snapshot → Telegram channel, 8 times a day
    except Exception as e:
        print(f"[GlobalSnapshot] start failed: {e}")


@app.route("/api/version")
def api_version():
    """Server build version, shown next to the page version in the footer."""
    return jsonify({"version": APP_VERSION})


@app.route("/api/track", methods=["POST"])
def api_track():
    """Count a page view for the admin Site Usage page. Signed-in users are counted
    by email, others by a random browser ID. Bots are ignored. Always 204."""
    try:
        import usage as _usage
        if _usage.is_bot(request.headers.get("User-Agent", "")):
            return ("", 204)
        body = request.get_json(silent=True) or {}
        vid = str(body.get("vid") or "").strip().lower()
        page = str(body.get("page") or "").strip().lower()
        if not _usage.VID_RE.match(vid) or not _usage.PAGE_RE.match(page):
            return ("", 204)
        u = current_user()
        email = (u.get("email") or "").strip().lower() if u else ""
        now = _usage.now_ist()
        from database import record_visit
        record_visit(now.date().isoformat(), email or ("anon:" + vid), vid, bool(email), page,
                     now.strftime("%Y-%m-%d %H:%M"))
    except Exception as e:
        print(f"[Usage] track failed: {e}")
    return ("", 204)


@app.route("/api/admin/usage")
def api_admin_usage():
    """Admin-only: daily / weekly unique visitors, top pages, most active users."""
    _, err = _require_admin()
    if err: return err
    try:
        import usage as _usage
        from database import get_usage_rows
        days = max(7, min(int(request.args.get("days") or 30), 90))
        weeks = 12
        today = _usage.now_ist().date()
        since = min(today - timedelta(days=days - 1), _usage.week_start(today) - timedelta(weeks=weeks - 1))
        rows, pages = get_usage_rows(since.isoformat())
        exclude = ADMIN_EMAILS if request.args.get("exclude_admins", "1") == "1" else ()
        out = _usage.compute(rows, pages, today, days=days, weeks=weeks, exclude=exclude)
        out["excluding_admins"] = bool(exclude)
        return jsonify(out)
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": f"Could not load usage: {e}"}), 500


def _user_scope():
    u = current_user()
    return u["email"] if u and u.get("email") else "public"


def _require_admin():
    u = current_user()
    if not u:
        return None, (jsonify({"error": "Please sign in first."}), 401)
    if not u.get("is_admin"):
        return None, (jsonify({"error": "Admin access required."}), 403)
    return u, None


# ── Scanners: admins only for now ─────────────────────────────────────────
# The scanner pages are switched off for everyone except admins (the site shows them greyed
# out as "coming soon"). Wyckoff stays open. To open a scanner again, remove its prefix here
# and its page from ADMIN_ONLY_ROUTES in frontend/app.js.
SCANNER_ADMIN_ONLY = ("/api/screener/", "/api/daytrader/", "/api/chartink", "/api/multibagger/", "/api/hidden_gems/", "/api/radar/")
SCANNER_OPEN_MARKETS = {"india_wyckoff"}


@app.before_request
def _scanners_admins_only():
    p = request.path
    if request.method == "OPTIONS" or not p.startswith(SCANNER_ADMIN_ONLY):
        return None
    if p.startswith("/api/screener/") and (request.args.get("market") or "").lower() in SCANNER_OPEN_MARKETS:
        return None
    u = current_user()
    if u and u.get("is_admin"):
        return None
    return jsonify({"error": "This scanner is coming soon. It's available to admins only for now.", "locked": True}), 403


@app.route("/api/admin/legacy_watchlist", methods=["GET"])
def api_admin_legacy_watchlist():
    """Admin-only: peek at the pre-auth shared watchlist so you can decide
    what to import. Returns [] if it's empty or the old table doesn't exist."""
    _, err = _require_admin()
    if err: return err
    try:
        from database import USE_MONGO
        if USE_MONGO:
            from database import db
            rows = list(db.get_collection("watchlist").find({}, {"_id": 0}))
        else:
            import sqlite3
            from database import get_db_connection
            conn = get_db_connection()
            try:
                cur = conn.execute("SELECT * FROM watchlist")
                rows = [dict(r) for r in cur.fetchall()]
            except sqlite3.OperationalError:
                rows = []       # old table never existed on this deploy
            conn.close()
        return jsonify({"count": len(rows), "rows": rows})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/admin/import_legacy_watchlist", methods=["POST"])
def api_admin_import_legacy():
    """Admin-only: copy the pre-auth shared watchlist into the caller's account.
    Idempotent — running it twice will not duplicate rows (ON CONFLICT DO UPDATE)."""
    user, err = _require_admin()
    if err: return err
    try:
        from database import USE_MONGO
        if USE_MONGO:
            from database import db
            legacy = list(db.get_collection("watchlist").find({}, {"_id": 0}))
        else:
            import sqlite3
            from database import get_db_connection
            conn = get_db_connection()
            try:
                cur = conn.execute("SELECT * FROM watchlist")
                legacy = [dict(r) for r in cur.fetchall()]
            except sqlite3.OperationalError:
                legacy = []
            conn.close()

        imported = 0
        for r in legacy:
            ticker = (r.get("ticker") or "").strip().upper()
            if not ticker:
                continue
            add_or_update_stock(
                ticker,
                r.get("company_name") or "",
                r.get("sector") or "",
                r.get("price") or "",
                (r.get("rating") or "good").strip().lower(),
                user_id=user["email"],
            )
            imported += 1
        return jsonify({"ok": True, "imported": imported,
                        "message": f"Imported {imported} stock(s) into {user['email']}'s watchlist."})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


# ══════════════════════════════════════════════════════════════
#  SIMPLE IN-PROCESS TTL CACHE
#  Most endpoints re-fetch slow external data (yfinance / NSE / Gemini /
#  Playwright) on every request even though that data barely changes minute
#  to minute. This decorator stores a result for `ttl_seconds` and serves it
#  instantly to everyone until it expires. No Redis needed.
#
#  Notes:
#   - Thread-safe (we run many Waitress threads).
#   - By default, empty/None/error results are NOT cached, so a transient
#     failure is retried on the next request instead of being stuck.
#   - Cache is per-process and clears on restart/redeploy (which is fine).
# ══════════════════════════════════════════════════════════════
import threading as _threading

_cache_store = {}
_cache_lock  = _threading.Lock()

def _is_empty_result(val):
    """Treat None, empty containers, {'error': ...}, and failed tuples as 'don't cache'."""
    if val is None:
        return True
    if isinstance(val, dict) and "error" in val:
        return True
    if isinstance(val, (list, dict, str)) and len(val) == 0:
        return True
    # Several fetchers return a tuple whose FIRST element is the payload
    # (e.g. (price, hi, lo) or (data, error)). A None first element = failure.
    if isinstance(val, tuple):
        if len(val) == 0 or val[0] is None:
            return True
    return False

_key_locks   = {}          # key -> Lock: only one thread fetches a given key at a time
_refreshing  = set()       # keys being refreshed in the background right now


def _key_lock(key):
    with _cache_lock:
        lk = _key_locks.get(key)
        if lk is None:
            lk = _key_locks[key] = _threading.Lock()
        return lk


def cached(ttl_seconds, cache_empty=False, stale_for=None):
    """TTL cache with two speed-ups:
      * stale-while-revalidate: for a while after the TTL runs out (3× the TTL, max 6 h) the
        last value is served instantly and a background thread fetches the new one, so a
        visitor almost never waits on Yahoo / NSE / Gemini;
      * single-flight: when there's nothing usable, only one request fetches; others asking
        for the same thing at the same moment wait for that result instead of repeating it."""
    stale_max = ttl_seconds + (stale_for if stale_for is not None else min(ttl_seconds * 2, 6 * 3600))

    def decorator(fn):
        def store(key, result, ts):
            if cache_empty or not _is_empty_result(result):
                with _cache_lock:
                    _cache_store[key] = (result, ts)

        def refresh_bg(key, args, kwargs):
            try:
                with _key_lock(key):
                    store(key, fn(*args, **kwargs), time.time())
            except Exception as e:
                print(f"[Cache] background refresh of {fn.__name__} failed: {e}")
            finally:
                with _cache_lock:
                    _refreshing.discard(key)

        def wrapper(*args, **kwargs):
            key = (fn.__name__, args, tuple(sorted(kwargs.items())))
            now = time.time()
            with _cache_lock:
                entry = _cache_store.get(key)
            if entry is not None:
                value, ts = entry
                age = now - ts
                if age < ttl_seconds:
                    return value
                if age < stale_max:
                    with _cache_lock:
                        start = key not in _refreshing
                        _refreshing.add(key)
                    if start:
                        _threading.Thread(target=refresh_bg, args=(key, args, kwargs), daemon=True,
                                          name="cache-" + fn.__name__).start()
                    return value
            # Nothing usable: fetch now (one thread per key; the others wait and reuse it).
            with _key_lock(key):
                with _cache_lock:
                    entry = _cache_store.get(key)
                if entry is not None and time.time() - entry[1] < ttl_seconds:
                    return entry[0]
                result = fn(*args, **kwargs)
                store(key, result, time.time())
                return result
        wrapper.__name__ = fn.__name__
        wrapper.__doc__  = fn.__doc__
        wrapper.__wrapped__ = fn
        return wrapper
    return decorator

# ══════════════════════════════════════════════════════════════
#  HELPERS (Extracted directly from old app.py)
# ══════════════════════════════════════════════════════════════
@cached(120)            # live price: 2 min
def fetch_quote_nse(ticker):
    """Fast live price + 52-week high/low from NSE's own quote API (uses cached NSE
    session cookies). Returns (price, hi52, lo52) or (None, None, None)."""
    try:
        data = get_nse_data(f"/api/quote-equity?symbol={ticker}")
        if not data:
            return None, None, None
        pi = data.get("priceInfo", {}) or {}
        wk = pi.get("weekHighLow", {}) or {}
        price = pi.get("lastPrice")
        if price:
            price = round(float(price), 2)
            hi52  = round(float(wk.get("max")), 2) if wk.get("max") else price
            lo52  = round(float(wk.get("min")), 2) if wk.get("min") else price
            return price, hi52, lo52
    except Exception:
        pass
    return None, None, None


@cached(120)            # price via NSE, else Yahoo (two history calls): 2 min
def fetch_live_price(ticker):
    # Fast path: NSE's official quote endpoint.
    p, hi, lo = fetch_quote_nse(ticker)
    if p:
        return p, hi, lo
    # Fallback: yfinance (.NS then .BO only — dropping the bare-symbol attempt that
    # rarely matches Indian tickers and just added a slow extra round trip).
    try:
        import yfinance as yf
        for suffix in [".NS", ".BO"]:
            try:
                t    = yf.Ticker(ticker + suffix)
                hist = t.history(period="5d")
                if hist.empty: continue
                h1y  = t.history(period="1y")
                price = round(float(hist["Close"].iloc[-1]), 2)
                hi52  = round(float(h1y["High"].max()), 2) if not h1y.empty else price
                lo52  = round(float(h1y["Low"].min()),  2) if not h1y.empty else price
                if price > 0:
                    return price, hi52, lo52
            except Exception:
                continue
    except Exception:
        pass
    return None, None, None


@cached(900)            # 6mo daily candles: 15 min
def fetch_ohlcv(ticker):
    """Fetch 6 months of daily OHLCV data from yfinance for candlestick chart."""
    try:
        import yfinance as yf
        for suffix in [".NS", ".BO"]:
            try:
                t    = yf.Ticker(ticker + suffix)
                df   = t.history(period="6mo", interval="1d")
                if len(df) < 10:
                    continue
                # Calculate 21 EMA
                closes   = df["Close"].tolist()
                k        = 2 / (21 + 1)
                ema      = [closes[0]]
                for c in closes[1:]:
                    ema.append(c * k + ema[-1] * (1 - k))
                records = []
                for i, (idx, row) in enumerate(df.iterrows()):
                    records.append({
                        "date":   idx.strftime("%Y-%m-%d"),
                        "open":   round(float(row["Open"]),   2),
                        "high":   round(float(row["High"]),   2),
                        "low":    round(float(row["Low"]),    2),
                        "close":  round(float(row["Close"]),  2),
                        "volume": int(row["Volume"]),
                        "ema21":  round(ema[i], 2),
                    })
                return records
            except Exception as e:
                continue
    except Exception as e:
        print(f"  OHLCV error: {e}")
    return []


# ── Screener.in parsing helpers (shared by the fast HTTP path and the Playwright fallback) ──
def _build_holdings(hdrs, rows):
    """Build the 'holdings' dict from an extracted shareholding table {hdrs, rows}."""
    if not hdrs or not rows:
        return None
    n   = len(hdrs)
    idx = list(range(max(0, n - 4), n))
    q4  = [hdrs[i] for i in idx]

    def get_row(keys):
        for k, v in rows.items():
            if any(key in k for key in keys):
                return [str(v[i]) if i < len(v) else 'N/A' for i in idx]
        return ['N/A'] * 4

    promoter = get_row(['promoter'])
    fii      = get_row(['fii', 'foreign'])
    dii      = get_row(['dii', 'domestic'])
    if q4 and promoter[0] != 'N/A':
        return {'quarters': q4, 'promoter': promoter, 'fii': fii, 'dii': dii}
    return None


def _build_quarterly(hdrs, rows):
    """Build the 'quarterly_results' dict from an extracted quarterly table {hdrs, rows}."""
    if not hdrs or not rows:
        return None
    n     = len(hdrs)
    num_q = min(3, n)
    ci    = list(range(n - num_q, n))
    yi    = [max(0, i - 4) for i in ci]
    qlbls = [hdrs[i] for i in ci]

    def get_qr(keys):
        for k, v in rows.items():
            if any(key in k for key in keys):
                return [str(v[i]).strip() + ' cr' if i < len(v) else 'N/A' for i in ci]
        return ['N/A'] * num_q

    def get_yoy(keys):
        for k, v in rows.items():
            if any(key in k for key in keys):
                out = []
                for c2, p2 in zip(ci, yi):
                    try:
                        cv2 = float(str(v[c2]).replace(',', ''))
                        pv2 = float(str(v[p2]).replace(',', ''))
                        if pv2 != 0 and c2 != p2:
                            pct = round((cv2 - pv2) / abs(pv2) * 100, 1)
                            out.append(f"+{pct}%" if pct >= 0 else f"{pct}%")
                        else:
                            out.append('N/A')
                    except Exception:
                        out.append('N/A')
                return out          # (fix: original dropped successful YoY rows)
        return ['N/A'] * num_q

    revenue = get_qr(['sales', 'revenue', 'net sales'])
    profit  = get_qr(['net profit', 'profit after tax', 'pat'])
    eps_v   = get_qr(['eps', 'earning'])
    if qlbls and revenue[0] != 'N/A':
        return {
            'quarters':    qlbls,
            'revenue':     revenue,
            'revenue_yoy': get_yoy(['sales', 'revenue', 'net sales']),
            'profit':      profit,
            'profit_yoy':  get_yoy(['net profit', 'profit after tax', 'pat']),
            'eps':         [e.replace(' cr', '') for e in eps_v],
            'eps_yoy':     get_yoy(['eps', 'earning']),
        }
    return None


def _extract_screener_table(table):
    """Extract (hdrs, rows) from a BeautifulSoup <table>, mirroring the JS extraction."""
    hdrs = []
    thead = table.find("thead")
    if thead:
        hdrs = [th.get_text(strip=True) for th in thead.find_all("th")]
    rows = {}
    tbody = table.find("tbody")
    if tbody:
        for tr in tbody.find_all("tr"):
            cells = [td.get_text(strip=True) for td in tr.find_all("td")]
            if len(cells) > 1:
                rows[cells[0].lower()] = cells[1:]
    return hdrs, rows


def fetch_screener_http(ticker):
    """FAST path: Screener.in shareholding + quarterly via a plain HTTP GET (no browser).
    Screener renders these tables server-side, so this is ~1-2s vs ~10s for a Chromium
    launch. Returns {} on any failure so the caller falls back to Playwright."""
    result = {}
    url     = f"https://www.screener.in/company/{ticker}/consolidated/"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    try:
        res = cffi_requests.get(url, headers=headers, impersonate="chrome120", timeout=8)
        if res.status_code != 200:
            return {}
        soup = BeautifulSoup(res.content, "html.parser")

        # Shareholding
        try:
            sec = soup.find(id="shareholding")
            if sec is None:
                for s in soup.find_all("section"):
                    if "Shareholding Pattern" in (s.get_text() or ""):
                        sec = s
                        break
            if sec is not None:
                best, best_cols = None, 0
                for t in sec.find_all("table"):
                    cols = len(t.select("thead th"))
                    if cols > best_cols:
                        best_cols, best = cols, t
                if best is not None:
                    hdrs, rows = _extract_screener_table(best)
                    hdrs = [h for h in hdrs if h and len(h) > 2]
                    rows = {k: [c.replace('%', '') for c in v] for k, v in rows.items()}
                    holdings = _build_holdings(hdrs, rows)
                    if holdings:
                        result['holdings'] = holdings
        except Exception:
            pass

        # Quarterly results
        try:
            sec = soup.find(id="quarters")
            if sec is None:
                for s in soup.find_all("section"):
                    if (s.get_text() or "").strip().startswith("Quarterly"):
                        sec = s
                        break
            if sec is not None:
                table = sec.find("table")
                if table is not None:
                    hdrs, rows = _extract_screener_table(table)
                    hdrs = [h for h in hdrs if h and len(h) > 1]
                    rows = {k: [c.replace(',', '') for c in v] for k, v in rows.items()}
                    quarterly = _build_quarterly(hdrs, rows)
                    if quarterly:
                        result['quarterly_results'] = quarterly
        except Exception:
            pass

        return result
    except Exception:
        return {}


@cached(1800)           # shareholding/quarterly: 30 min
def fetch_screener_data(ticker):
    """Dispatcher: try the fast HTTP path first; fall back to the Playwright scrape
    only if HTTP returns nothing. Result is cached for 30 min either way."""
    data = fetch_screener_http(ticker)
    if data.get("holdings") or data.get("quarterly_results"):
        return data
    return _fetch_screener_playwright(ticker)


def _fetch_screener_playwright(ticker):
    """Fallback: Screener.in shareholding + quarterly via Playwright (slow, launches Chromium)."""
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return {}

    result = {}
    url    = f"https://www.screener.in/company/{ticker}/consolidated/"

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page    = browser.new_page(user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120")
            page.goto(url, timeout=30000, wait_until="domcontentloaded")
            page.wait_for_timeout(4000)

            # Shareholding
            try:
                sh = page.evaluate(
                    "() => {"
                    "  let sec = document.querySelector('#shareholding');"
                    "  if (!sec) { document.querySelectorAll('section').forEach(function(s) {"
                    "    if (!sec && s.innerText && s.innerText.includes('Shareholding Pattern')) sec = s;"
                    "  }); }"
                    "  if (!sec) return null;"
                    "  const tables = sec.querySelectorAll('table');"
                    "  let best = null, bestCols = 0;"
                    "  tables.forEach(function(t) {"
                    "    const c = t.querySelectorAll('thead th').length;"
                    "    if (c > bestCols) { bestCols = c; best = t; }"
                    "  });"
                    "  if (!best) return null;"
                    "  const hdrs = Array.from(best.querySelectorAll('thead th')).map(function(th) { return th.innerText.trim(); }).filter(function(h) { return h && h.length > 2; });"
                    "  const rows = {};"
                    "  best.querySelectorAll('tbody tr').forEach(function(tr) {"
                    "    const cells = Array.from(tr.querySelectorAll('td')).map(function(td) { return td.innerText.trim().replace('%',''); });"
                    "    if (cells.length > 1) rows[cells[0].toLowerCase()] = cells.slice(1);"
                    "  });"
                    "  return { hdrs: hdrs, rows: rows };"
                    "}"
                )
                if sh and sh.get('hdrs') and sh.get('rows'):
                    hdrs = sh['hdrs']
                    rows = sh['rows']
                    n    = len(hdrs)
                    idx  = list(range(max(0, n-4), n))
                    q4   = [hdrs[i] for i in idx]

                    def get_row(keys):
                        for k, v in rows.items():
                            if any(key in k for key in keys):
                                return [str(v[i]) if i < len(v) else 'N/A' for i in idx]
                        return ['N/A']*4

                    promoter = get_row(['promoter'])
                    fii      = get_row(['fii','foreign'])
                    dii      = get_row(['dii','domestic'])
                    if q4 and promoter[0] != 'N/A':
                        result['holdings'] = {'quarters': q4, 'promoter': promoter, 'fii': fii, 'dii': dii}
            except Exception:
                pass

            # Quarterly results
            try:
                qr = page.evaluate(
                    "() => {"
                    "  let sec = document.querySelector('#quarters');"
                    "  if (!sec) { document.querySelectorAll('section').forEach(function(s) {"
                    "    if (!sec && s.innerText && s.innerText.trim().startsWith('Quarterly')) sec = s;"
                    "  }); }"
                    "  if (!sec) return null;"
                    "  const table = sec.querySelector('table');"
                    "  if (!table) return null;"
                    "  const hdrs = Array.from(table.querySelectorAll('thead th')).map(function(th) { return th.innerText.trim(); }).filter(function(h) { return h && h.length > 1; });"
                    "  const rows = {};"
                    "  table.querySelectorAll('tbody tr').forEach(function(tr) {"
                    "    const cells = Array.from(tr.querySelectorAll('td')).map(function(td) { return td.innerText.trim().replace(/,/g,''); });"
                    "    if (cells.length > 1) rows[cells[0].toLowerCase()] = cells.slice(1);"
                    "  });"
                    "  return { hdrs: hdrs, rows: rows };"
                    "}"
                )
                if qr and qr.get('hdrs') and qr.get('rows'):
                    hdrs = qr['hdrs']
                    rows = qr['rows']
                    n    = len(hdrs)
                    num_q = min(3, n)
                    ci    = list(range(n - num_q, n))
                    yi    = [max(0, i - 4) for i in ci]
                    qlbls = [hdrs[i] for i in ci]

                    def get_qr(keys):
                        for k, v in rows.items():
                            if any(key in k for key in keys):
                                return [str(v[i]).strip() + ' cr' if i < len(v) else 'N/A' for i in ci]
                        return ['N/A'] * num_q

                    def get_yoy(keys):
                        for k, v in rows.items():
                            if any(key in k for key in keys):
                                out = []
                                for c2, p2 in zip(ci, yi):
                                    try:
                                        cv2 = float(str(v[c2]).replace(',',''))
                                        pv2 = float(str(v[p2]).replace(',',''))
                                        if pv2 != 0 and c2 != p2:
                                            pct = round((cv2-pv2)/abs(pv2)*100, 1)
                                            out.append(f"+{pct}%" if pct >= 0 else f"{pct}%")
                                        else:
                                            out.append('N/A')
                                    except Exception:
                                        out.append('N/A')
                                        return out
                        return ['N/A'] * num_q

                    revenue = get_qr(['sales','revenue','net sales'])
                    profit  = get_qr(['net profit','profit after tax','pat'])
                    eps_v   = get_qr(['eps','earning'])
                    if qlbls and revenue[0] != 'N/A':
                        result['quarterly_results'] = {
                            'quarters':    qlbls,
                            'revenue':     revenue,
                            'revenue_yoy': get_yoy(['sales','revenue','net sales']),
                            'profit':      profit,
                            'profit_yoy':  get_yoy(['net profit','profit after tax','pat']),
                            'eps':         [e.replace(' cr','') for e in eps_v],
                            'eps_yoy':     get_yoy(['eps','earning']),
                        }
            except Exception:
                pass

            browser.close()
    except Exception:
        pass
    return result


@cached(900)            # news: 15 min
def fetch_news_rss(company_name):
    try:
        import urllib.request, urllib.parse, xml.etree.ElementTree as ET
        q   = urllib.parse.quote(company_name + " stock india")
        url = f"https://news.google.com/rss/search?q={q}&hl=en-IN&gl=IN&ceid=IN:en"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=10) as r:
            root = ET.fromstring(r.read())
        ch    = root.find("channel") or root
        items = []
        for item in ch.findall("item")[:6]:
            title    = (item.findtext("title") or "").strip()
            pub_date = (item.findtext("pubDate") or "").strip()
            src_el   = item.find("source")
            src      = src_el.text if src_el is not None else "Google News"
            date_str = ""
            for fmt in ["%a, %d %b %Y %H:%M:%S %z", "%a, %d %b %Y %H:%M:%S %Z"]:
                try:
                    date_str = datetime.strptime(pub_date[:31].strip(), fmt).strftime("%d %b %Y").upper()
                    break
                except Exception:
                    pass
            if title and len(title) > 15:
                items.append({"headline": title, "date": date_str, "source": src})
        return items
    except Exception:
        return []


@cached(1800)           # company analysis (Gemini): 30 min; only successes cached
def fetch_gemini(company):
    if not GEMINI_API_KEY:
        return None, "GEMINI_API_KEY not set. Run: setx GEMINI_API_KEY your_key — then restart CMD."
    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return None, "google-genai not installed. Run: pip install google-genai"

    prompt = (
        "You are an Indian stock market analyst. "
        "Research this company: " + company + ". "
        "Return ONLY valid JSON — no markdown, no backticks, no explanation before or after. "
        "JSON structure: {"
        '"company_name":"full official name",'
        '"ticker":"correct NSE ticker e.g. RELIANCE not RIL",'
        '"sector":"sector name",'
        '"description":"2-3 lines about what company does",'
        '"current_price":"0",'
        '"week_52_high":"0",'
        '"week_52_low":"0",'
        '"cagr":{"ytd":"+/-XX%","3yr":"+/-XX%","5yr":"+/-XX%","10yr":"+/-XX%"},'
        '"candle_analysis":{'
        '"above_21_ema_daily":true,'
        '"ema_note":"price vs EMA note",'
        '"price_volume_breakout":false,'
        '"breakout_note":"breakout note",'
        '"volume_spurt":false,'
        '"volume_note":"volume note",'
        '"rsi_value":"XX.X",'
        '"rsi_signal":"Neutral",'
        '"rsi_note":"rsi note",'
        '"chart_patterns_last_quarter":["pattern name"],'
        '"pattern_detail":"2-3 lines on chart pattern"},'
        '"fundamental_checks":{'
        '"roe_above_20":true,"roe_value":"XX%","roe_note":"note",'
        '"roce_above_20":true,"roce_value":"XX%","roce_note":"note",'
        '"sales_cagr_15_to_20":true,"sales_cagr_value":"XX%","sales_cagr_note":"note"},'
        '"upcoming_meetings":[{"date":"DD MMM YYYY","event":"event description"}]'
        "}"
    )

    client   = genai.Client(api_key=GEMINI_API_KEY)
    # Target models for 2026. Updated to handle current versioning.
    # Fast models first (flash) — the big research JSON on Pro was a major chunk of the
    # 30-60s. Pro is kept as a last-resort fallback. Reorder if you prefer Pro's quality
    # over speed.
    MODELS   = ["gemini-3-flash-preview", "gemini-3.1-flash-lite-preview", "gemini-flash-latest", "gemini-3.1-pro-preview", "gemini-pro-latest"]
    last_err = "No models available"

    for model in MODELS:
        for attempt in range(3): # Try each model 3 times with backoff if 503
            try:
                cfg_args = {"temperature": 0.2, "max_output_tokens": 6000}
                if "2.5" in model or "3.0" in model: # Future proofing
                    try:
                        cfg_args["thinking_config"] = types.ThinkingConfig(thinking_budget=0)
                    except Exception:
                        pass

                resp = client.models.generate_content(
                    model=model,
                    contents=prompt,
                    config=types.GenerateContentConfig(**cfg_args)
                )

                text = ""
                try: text = resp.text or ""
                except Exception: pass

                if not text:
                    try:
                        for cand in resp.candidates:
                            for part in cand.content.parts:
                                if hasattr(part, "text") and part.text and len(part.text) > 30:
                                    text += part.text
                    except Exception: pass

                if not text:
                    continue

                clean = text.replace("```json","").replace("```","").strip()
                s = clean.find("{")
                e = clean.rfind("}")
                if s == -1 or e == -1:
                    continue

                data = json.loads(clean[s:e+1])
                return data, None

            except Exception as ex:
                err = str(ex)
                last_err = err
                # 429 = Rate Limit, 503 = Overloaded, 500 = Internal Error
                if "429" in err or "quota" in err.lower() or "RESOURCE_EXHAUSTED" in err:
                    time.sleep(2 * (attempt + 1)) # Wait longer for quota
                    continue 
                if "503" in err or "unavailable" in err.lower() or "500" in err:
                    time.sleep(1 * (attempt + 1)) # Exponential backoff for demand
                    continue
                if "404" in err or "not found" in err.lower():
                    break # Skip to next model immediately for 404
                
                # For other errors, skip to next model
                break

    if "429" in last_err or "quota" in last_err.lower() or "RESOURCE_EXHAUSTED" in last_err:
        return None, "Gemini API Free Tier rate limit exceeded. Please wait a moment and try again."
    return None, f"All Gemini models failed. Error: {last_err[:200]}"


@cached(1800)           # P/E (slow .info call): 30 min
def fetch_pe(ticker):
    try:
        import yfinance as yf
        for suffix in [".NS", ".BO", ""]:
            try:
                t = yf.Ticker(ticker + suffix)
                pe = t.info.get("trailingPE") or t.info.get("forwardPE")
                if pe:
                    return round(float(pe), 2)
            except Exception:
                continue
    except Exception:
        pass
    return "N/A"

def fetch_stock_action_gemini(company):
    if not GEMINI_API_KEY:
        return "GEMINI_API_KEY not set. Cannot fetch summary."
    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return "google-genai not installed."

    prompt = (
        f"You are a short, concise financial analyst. "
        f"Briefly summarize the most recent block deals, bulk deals, or significant change of hands for {company}. "
        "Return just a simple 2-3 sentence paragraph of facts. Do not use markdown, arrays, or JSON. Just plain text."
    )

    client = genai.Client(api_key=GEMINI_API_KEY)
    MODELS = ["gemini-3.1-flash-lite-preview", "gemini-3-flash-preview", "gemini-flash-latest", "gemini-pro-latest"]
    for model in MODELS:
        try:
            cfg_args = {"temperature": 0.2, "max_output_tokens": 1000}
            if "2.5" in model:
                try: cfg_args["thinking_config"] = types.ThinkingConfig(thinking_budget=0)
                except Exception: pass
            resp = client.models.generate_content(
                model=model, contents=prompt, config=types.GenerateContentConfig(**cfg_args)
            )
            text = ""
            try: text = resp.text or ""
            except Exception: pass
            if not text:
                try:
                    for cand in resp.candidates:
                        for part in cand.content.parts:
                            if hasattr(part, "text") and part.text: text += part.text
                except Exception: pass
            if text:
                return text.strip()
        except Exception:
            continue
    return "No recent block deal information could be found or fetched."

def resolve_ticker_gemini(company):
    if not GEMINI_API_KEY:
        return ""
    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return ""

    prompt = f"Return ONLY the exact NSE (National Stock Exchange of India) ticker symbol for the company '{company}'. Example: For Reliance Industries return RELIANCE. Return strictly the uppercase ticker text and absolutely nothing else."
    
    client = genai.Client(api_key=GEMINI_API_KEY)
    MODELS = ["gemini-3.1-flash-lite-preview", "gemini-3-flash-preview", "gemini-flash-latest", "gemini-pro-latest"]
    for model in MODELS:
        try:
            cfg_args = {"temperature": 0.0, "max_output_tokens": 10}
            resp = client.models.generate_content(
                model=model, contents=prompt, config=types.GenerateContentConfig(**cfg_args)
            )
            text = ""
            try: text = resp.text or ""
            except Exception: pass
            if not text:
                try:
                    for cand in resp.candidates:
                        for part in cand.content.parts:
                            if hasattr(part, "text") and part.text: text += part.text
                except Exception: pass
            if text:
                return text.strip().upper()
        except Exception: pass
    return ""


def _scrape_chartink_playwright(url, max_pages=3):
    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        return [], "Playwright not installed", []

    all_names = []
    all_rich = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                user_agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120",
                viewport={"width": 1280, "height": 900}
            )
            page = context.new_page()
            # Wait for DOM parse, not the full 'load' event — Chartink keeps live
            # connections open so 'load' often never fires (causing the 60s timeout).
            try:
                page.goto(url, timeout=45000, wait_until="domcontentloaded")
            except Exception:
                page.goto(url, timeout=45000, wait_until="commit")
            try:
                page.wait_for_selector("table.scan-results-table", timeout=30000)
            except Exception:
                pass

            # Click the Run Scan button to run the scan with live data
            try:
                btn = page.locator("text='Run Scan'")
                if btn.count() > 0:
                    btn.first.click()
                    time.sleep(4)  # Wait for results to refresh
            except Exception:
                pass

            time.sleep(2)

            # Read the header row once so we can locate the % change column by name.
            header = page.evaluate(
                "() => {"
                "  const t = document.querySelector('table.scan-results-table');"
                "  if (!t) return [];"
                "  const h = t.querySelector('thead tr');"
                "  if (!h) return [];"
                "  return Array.from(h.querySelectorAll('th')).map(c => c.innerText.trim().toLowerCase());"
                "}"
            ) or []
            def col_index(*keys):
                for i, h in enumerate(header):
                    if any(k in h for k in keys):
                        return i
                return None
            idx_chg   = col_index("% chg", "chg %", "change", "per chg")
            idx_price = col_index("price", "ltp", "close")
            idx_sym   = col_index("symbol", "stock name", "nse", "name")

            for page_num in range(1, max_pages + 1):
                rows_data = page.evaluate(
                    "() => {"
                    "  const table = document.querySelector('table.scan-results-table');"
                    "  if (!table) return [];"
                    "  const result = [];"
                    "  table.querySelectorAll('tbody tr').forEach(function(row) {"
                    "    const cells = Array.from(row.querySelectorAll('td')).map(function(c) { return c.innerText.trim(); });"
                    "    result.push(cells);"
                    "  });"
                    "  return result;"
                    "}"
                )
                names = []
                rich = []
                for cells in (rows_data or []):
                    if len(cells) >= 2:
                        # Symbol column: use detected index, else fall back to cell[1]
                        si = idx_sym if (idx_sym is not None and idx_sym < len(cells)) else 1
                        name = cells[si].strip()
                        if not name or len(name) <= 1:
                            continue
                        try:
                            float(name); continue      # skip pure-number cells
                        except ValueError:
                            pass
                        def _pct(v):
                            try:
                                return round(float(str(v).replace('%','').replace(',','').strip()), 2)
                            except (TypeError, ValueError):
                                return None
                        per_chg = _pct(cells[idx_chg]) if (idx_chg is not None and idx_chg < len(cells)) else None
                        close   = _pct(cells[idx_price]) if (idx_price is not None and idx_price < len(cells)) else None
                        names.append(name)
                        rich.append({"symbol": name, "name": name, "per_chg": per_chg, "close": close, "volume": None})

                if not names:
                    break
                all_names.extend(names)
                all_rich.extend(rich)

                if page_num >= max_pages:
                    break

                clicked = page.evaluate(
                    "() => {"
                    "  const sels = ['button[aria-label=\"next page\"]','.footer__navigation__page-btn--next','.next-page button'];"
                    "  for (const s of sels) {"
                    "    const b = document.querySelector(s);"
                    "    if (b && !b.disabled) { b.click(); return true; }"
                    "  }"
                    "  const btns = document.querySelectorAll('button, a');"
                    "  for (const b of btns) {"
                    "    const t = b.innerText.trim();"
                    "    if ((t === '>' || t === '›' || t === 'Next') && !b.disabled) { b.click(); return true; }"
                    "  }"
                    "  return false;"
                    "}"
                )
                if not clicked:
                    break
                time.sleep(4)

            browser.close()
    except Exception as e:
        return [], str(e), []

    # De-dupe preserving order
    seen, names_u, rich_u = set(), [], []
    for n, rr in zip(all_names, all_rich):
        if n in seen:
            continue
        seen.add(n)
        names_u.append(n)
        rich_u.append(rr)
    return names_u, None, rich_u


def scrape_chartink_http(url):
    """FAST path: run a saved Chartink screener via its JSON 'process' endpoint — no browser.
    Returns (names, None) on success, or ([], reason) so the caller can fall back."""
    try:
        import re
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                          "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        }
        r = cffi_requests.get(url, headers=headers, impersonate="chrome120", timeout=10)
        if r.status_code != 200:
            return [], f"page status {r.status_code}", []
        html = r.text

        m = re.search(r'name="csrf-token"\s+content="([^"]+)"', html)
        if not m:
            return [], "no csrf token", []
        csrf = m.group(1)

        clause = None
        for pat in (
            r'name="scan_clause"[^>]*value="([^"]*)"',
            r'"scan_clause"\s*:\s*"((?:[^"\\]|\\.)*)"',
            r'scan_clause\\?":\\?"((?:[^"\\]|\\.)*)"',
        ):
            mm = re.search(pat, html)
            if mm:
                clause = mm.group(1)
                break
        if not clause:
            return [], "no scan clause", []
        # Unescape HTML entities and backslash escapes
        clause = clause.replace("&quot;", '"').replace("&amp;", "&")
        try:
            clause = clause.encode().decode("unicode_escape")
        except Exception:
            pass

        post_headers = {
            **headers,
            "x-csrf-token":     csrf,
            "x-requested-with": "XMLHttpRequest",
            "Referer":          url,
            "Origin":           "https://chartink.com",
            "Content-Type":     "application/x-www-form-urlencoded; charset=UTF-8",
        }
        resp = cffi_requests.post(
            "https://chartink.com/screener/process",
            data={"scan_clause": clause}, headers=post_headers,
            cookies=r.cookies, impersonate="chrome120", timeout=15,
        )
        if resp.status_code != 200:
            return [], f"process status {resp.status_code}", []
        rows = (resp.json() or {}).get("data", []) or []
        names = []
        rich = []
        for row in rows:
            sym = row.get("nsecode") or row.get("name") or row.get("bsecode")
            if not sym:
                continue
            sym = str(sym).strip()
            names.append(sym)
            # Chartink returns per_chg (% change) and close (LTP) per row.
            def _num(v):
                try:
                    return round(float(v), 2)
                except (TypeError, ValueError):
                    return None
            rich.append({
                "symbol":  sym,
                "name":    str(row.get("name") or sym).strip(),
                "per_chg": _num(row.get("per_chg")),
                "close":   _num(row.get("close")),
                "volume":  row.get("volume"),
            })
        # De-dupe on symbol while preserving Chartink's native order.
        seen, names_u, rich_u = set(), [], []
        for n, rr in zip(names, rich):
            if n in seen:
                continue
            seen.add(n)
            names_u.append(n)
            rich_u.append(rr)
        return names_u, None, rich_u
    except Exception as e:
        return [], str(e), []


def scrape_chartink_rich(url, max_pages=3):
    """Return (rich_rows, err): rows in Chartink's native order with % change and price.
    Fast cached HTTP path → headless browser reading Chartink's JSON → old table scrape.
    An empty list with err=None is a valid 'no stocks match right now' answer."""
    import chartink as _ck
    rows, err, _path = _ck.run(url)
    if rows is not None:
        return rows, None
    names, err2, rich = _scrape_chartink_playwright(url, max_pages=max_pages)
    if names:
        return rich, None
    return [], err or err2


def scrape_chartink(url, max_pages=3):
    """Symbols only (order-preserving)."""
    rows, err = scrape_chartink_rich(url, max_pages)
    return [r["symbol"] for r in rows], err


_nse_cookie_cache = {"cookie": None, "ts": 0}
_nse_cookie_lock  = _threading.Lock()

def _get_nse_cookies(session_headers):
    """Fetch NSE session cookies, reusing them for up to 3 min across requests."""
    now = time.time()
    with _nse_cookie_lock:
        if _nse_cookie_cache["cookie"] and now - _nse_cookie_cache["ts"] < 180:
            return _nse_cookie_cache["cookie"]
    import urllib.request
    req0 = urllib.request.Request("https://www.nseindia.com", headers=session_headers)
    with urllib.request.urlopen(req0, timeout=3) as r:
        raw_cookies = r.headers.get_all("Set-Cookie") or []
        cookie_str  = "; ".join([c.split(";")[0] for c in raw_cookies])
    with _nse_cookie_lock:
        _nse_cookie_cache["cookie"] = cookie_str
        _nse_cookie_cache["ts"]     = now
    return cookie_str

# www.nseindia.com often refuses cloud servers. When it does, every call used to wait for
# the 3 s timeouts (cookie + request) before the Yahoo fallback ran, on every page view.
# After 3 refusals in a row we stop asking for 10 minutes, then try again once.
_nse_breaker = {"fails": 0, "open_until": 0.0}
NSE_BREAKER_FAILS = 3
NSE_BREAKER_SECONDS = 600


def _nse_blocked():
    return time.time() < _nse_breaker["open_until"]


def _nse_result(ok, err=None):
    import urllib.error
    with _nse_cookie_lock:
        if ok:
            _nse_breaker["fails"] = 0
            return
        # A 404 for one bad symbol says nothing about NSE being reachable.
        if isinstance(err, urllib.error.HTTPError) and err.code not in (401, 403, 429, 503):
            return
        _nse_breaker["fails"] += 1
        if _nse_breaker["fails"] >= NSE_BREAKER_FAILS:
            _nse_breaker["open_until"] = time.time() + NSE_BREAKER_SECONDS
            _nse_breaker["fails"] = NSE_BREAKER_FAILS - 1      # one more failure re-opens it
            print(f"[NSE] www.nseindia.com not answering; skipping it for {NSE_BREAKER_SECONDS // 60} min")


def get_nse_data(endpoint):
    import urllib.request, urllib.error
    if _nse_blocked():
        return None
    session_headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120",
        "Accept":          "application/json, text/plain, */*",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "Referer":         "https://www.nseindia.com/",
        "Connection":      "keep-alive",
    }
    try:
        session_headers["Cookie"] = _get_nse_cookies(session_headers)
        req = urllib.request.Request(
            f"https://www.nseindia.com{endpoint}",
            headers=session_headers
        )
        import gzip, io
        with urllib.request.urlopen(req, timeout=3) as r:
            raw = r.read()
            if r.headers.get("Content-Encoding") == "gzip":
                raw = gzip.decompress(raw)
            out = json.loads(raw.decode("utf-8"))
        _nse_result(True)
        return out
    except Exception as e:
        # On failure, drop cached cookies so the next call re-handshakes.
        with _nse_cookie_lock:
            _nse_cookie_cache["cookie"] = None
        _nse_result(False, e)
        return None

def _pcr_sigfmt(ce_oi, pe_oi, exp):
    pcr = round(pe_oi / ce_oi, 2) if ce_oi > 0 else 0
    return {"expiry": exp, "ce_oi": int(ce_oi), "pe_oi": int(pe_oi), "pcr": pcr,
            "signal": "Bullish" if pcr > 1.2 else "Bearish" if pcr < 0.8 else "Neutral"}


def _pcr_rows_niftytrader(symbol):
    """[(sort_date, expiry_label, ce_oi, pe_oi), ...] ascending, or []. Longer
    timeout + one retry (the old 3s timeout was the main cause of blank PCR)."""
    import urllib.request
    url = f"https://webapi.niftytrader.in/webapi/option/option-chain-data?symbol={symbol.lower()}"
    headers = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
               "Accept": "application/json", "Referer": "https://www.niftytrader.in/"}
    for attempt in range(2):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=9) as r:
                data = json.loads(r.read().decode("utf-8"))
            op = (data.get("resultData", {}) or {}).get("opDatas", []) or []
            agg = {}
            for it in op:
                exp = it.get("expiry_date", "") or ""
                if "T" in exp: exp = exp.split("T")[0]
                if not exp: continue
                a = agg.setdefault(exp, {"ce": 0, "pe": 0})
                a["ce"] += it.get("calls_oi", 0) or 0
                a["pe"] += it.get("puts_oi", 0) or 0
            rows = []
            for exp, a in agg.items():
                try: sk = datetime.strptime(exp, "%Y-%m-%d")
                except Exception: sk = datetime.max
                rows.append((sk, exp, a["ce"], a["pe"]))
            rows.sort(key=lambda x: x[0])
            if rows:
                return rows
        except Exception as e:
            print(f"PCR niftytrader attempt {attempt+1} failed for {symbol}: {e}")
    return []


def _pcr_rows_nse(symbol):
    """NSE option-chain fallback → same row shape, or []."""
    try:
        data = get_nse_data(f"/api/option-chain-indices?symbol={symbol.upper()}")
        recs = ((data or {}).get("records", {}) or {}).get("data", []) or []
        if not recs:
            return []
        agg = {}
        for it in recs:
            exp = it.get("expiryDate", "") or ""
            if not exp: continue
            a = agg.setdefault(exp, {"ce": 0, "pe": 0})
            a["ce"] += (it.get("CE") or {}).get("openInterest", 0) or 0
            a["pe"] += (it.get("PE") or {}).get("openInterest", 0) or 0
        rows = []
        for exp, a in agg.items():
            try: sk = datetime.strptime(exp, "%d-%b-%Y")
            except Exception: sk = datetime.max
            rows.append((sk, exp, a["ce"], a["pe"]))
        rows.sort(key=lambda x: x[0])
        return rows
    except Exception as e:
        print(f"PCR NSE fallback failed for {symbol}: {e}")
        return []


_PCR_LIVE_SKIP_UNTIL = {}


@cached(180)            # option PCR: 3 min
def fetch_pcr_data(symbol="NIFTY"):
    """Weekly (nearest expiry) and monthly (last expiry of that month) put/call ratio.
    Live sources first (niftytrader, NSE option chain), both of which usually refuse our
    cloud server; then NSE's official end-of-day F&O file, which works from the cloud."""
    import fo_bhav
    rows, src = [], None
    if time.time() >= _PCR_LIVE_SKIP_UNTIL.get(symbol, 0):     # don't wait ~20 s on sources that just failed
        rows, src = _pcr_rows_niftytrader(symbol), "niftytrader"
        if not rows:
            rows, src = _pcr_rows_nse(symbol), "nse"
        if not rows:
            _PCR_LIVE_SKIP_UNTIL[symbol] = time.time() + 30 * 60
    if rows:
        by_iso = {}
        for sk, label, ce, pe in rows:
            if sk != datetime.max:
                by_iso[sk.date().isoformat()] = (label, ce, pe)
        wk, mo = fo_bhav.pick_expiries(list(by_iso))
        if wk:
            return {"weekly": _pcr_sigfmt(by_iso[wk][1], by_iso[wk][2], by_iso[wk][0]),
                    "monthly": _pcr_sigfmt(by_iso[mo][1], by_iso[mo][2], by_iso[mo][0]),
                    "symbol": symbol, "source": src, "same_contract": wk == mo}
    try:
        return fo_bhav.pcr_from_bhav(symbol, fo_bhav.latest())
    except Exception as e:
        print(f"PCR end-of-day fallback failed for {symbol}: {e}")
        return None


@cached(300)            # nifty 1y chart: 5 min
def fetch_nifty_chart_data():
    try:
        import yfinance as yf
        ticker = yf.Ticker("^NSEI")
        df     = ticker.history(period="1y", interval="1d")
        if len(df) < 10: return None

        df.index = df.index.tz_localize(None)
        closes   = df["Close"].tolist()

        k21  = 2 / 22
        ema21 = [closes[0]]
        for c in closes[1:]:
            ema21.append(c * k21 + ema21[-1] * (1 - k21))

        dma200 = []
        for i in range(len(closes)):
            if i < 199:
                dma200.append(None)
            else:
                dma200.append(round(sum(closes[i-199:i+1]) / 200, 2))

        current_200dma = dma200[-1]
        current_price  = round(closes[-1], 2)
        above_200dma   = current_price > current_200dma if current_200dma else None

        records = []
        for i, (idx, row) in enumerate(df.iterrows()):
            records.append({
                "date":   idx.strftime("%Y-%m-%d"),
                "open":   round(float(row["Open"]),   2),
                "high":   round(float(row["High"]),   2),
                "low":    round(float(row["Low"]),    2),
                "close":  round(float(row["Close"]),  2),
                "volume": int(row["Volume"]),
                "ema21":  round(ema21[i], 2),
                "dma200": dma200[i],
            })

        return {
            "ohlcv":         records,
            "current_price": current_price,
            "current_ema21": round(ema21[-1], 2),
            "current_200dma":current_200dma,
            "above_200dma":  above_200dma,
            "days":          len(records),
        }
    except Exception as e:
        return None

@cached(600)            # FII stats: 10 min
def fetch_fii_data():
    try:
        data = get_nse_data("/api/fii-stats?type=equity")
        if not data:
            data = get_nse_data("/api/fii-stats")
        if not data:
            return None

        result = {}
        if isinstance(data, list):
            for item in data:
                name = str(item.get("name","") or item.get("type","")).lower()
                if "index" in name or "future" in name:
                    result["futures"] = {
                        "long":       item.get("longContracts",  item.get("longOI", 0)),
                        "short":      item.get("shortContracts", item.get("shortOI", 0)),
                        "net":        item.get("netContracts",   item.get("netOI", 0)),
                        "long_val":   item.get("longValue",  0),
                        "short_val":  item.get("shortValue", 0),
                        "label":      "Index Futures",
                    }
                elif "option" in name:
                    result["options"] = {
                        "long":  item.get("longContracts",  0),
                        "short": item.get("shortContracts", 0),
                        "net":   item.get("netContracts",   0),
                        "label": "Index Options",
                    }
        elif isinstance(data, dict):
            result = data

        return result if result else None
    except Exception as e:
        return None

@cached(600)            # FII derivatives: 10 min
def fetch_fii_derivative_stats():
    try:
        data = get_nse_data("/api/participant-wise-trading-date-wise?tradeDate=&category=FIIS")
        if not data:
            data = get_nse_data("/api/participant-wise-open-interest?type=FIIS")
        if not data:
            return None
        return data
    except Exception as e:
        return None


# (group, display name, yfinance symbol, unit)
GLOBAL_ASSETS = [
    # Commodities
    ("commodities", "Gold",          "GC=F", "$/oz"),
    ("commodities", "Silver",        "SI=F", "$/oz"),
    ("commodities", "Crude (WTI)",   "CL=F", "$/bbl"),
    ("commodities", "Crude (Brent)", "BZ=F", "$/bbl"),
    ("commodities", "Natural Gas",   "NG=F", "$/MMBtu"),
    ("commodities", "Copper",        "HG=F", "$/lb"),
    # Asia
    ("asia", "Nikkei 225 (Japan)",     "^N225",     ""),
    ("asia", "Hang Seng (HK)",         "^HSI",      ""),   # real index, not the India ETF
    ("asia", "Shanghai Composite",     "000001.SS", ""),
    ("asia", "KOSPI (Korea)",          "^KS11",     ""),
    ("asia", "Taiwan Weighted",        "^TWII",     ""),
    ("asia", "ASX 200 (Australia)",    "^AXJO",     ""),
    ("asia", "Sensex (India)",         "^BSESN",    ""),
    ("asia", "Nifty 50 (India)",       "^NSEI",     ""),
    # Europe
    ("europe", "DAX (Germany)",        "^GDAXI",    ""),
    ("europe", "FTSE 100 (UK)",        "^FTSE",     ""),
    ("europe", "CAC 40 (France)",      "^FCHI",     ""),
    ("europe", "Euro Stoxx 50",        "^STOXX50E", ""),
    ("europe", "FTSE MIB (Italy)",     "FTSEMIB.MI",""),
    ("europe", "IBEX 35 (Spain)",      "^IBEX",     ""),
    # US
    ("us", "Dow Jones",        "^DJI",  ""),
    ("us", "S&P 500",          "^GSPC", ""),
    ("us", "Nasdaq",           "^IXIC", ""),
    ("us", "Russell 2000",     "^RUT",  ""),
    ("us", "S&P Futures",      "ES=F",  ""),
    ("us", "Nasdaq Futures",   "NQ=F",  ""),
    ("us", "Dow Futures",      "YM=F",  ""),
    ("us", "VIX (Volatility)", "^VIX",  ""),
    # Currencies
    ("currencies", "USD / INR", "USDINR=X", ""),
    ("currencies", "EUR / USD", "EURUSD=X", ""),
    ("currencies", "USD / JPY", "JPY=X",    ""),
]

@cached(60)            # fresh values, but batch makes even a cache miss fast
def fetch_global_market_data():
    """All indices/commodities/FX in two batched yfinance calls: 15-minute candles for the live price,
    daily candles for official closes. See global_prices.py for how price and previous close are chosen."""
    import yfinance as yf
    import global_prices
    from datetime import datetime, timezone
    symbols = [a[2] for a in GLOBAL_ASSETS]
    df = intra = None
    try:
        df = yf.download(symbols, period="10d", interval="1d", group_by="ticker",
                         threads=True, progress=False, auto_adjust=False)
    except Exception:
        df = None
    try:
        intra = yf.download(symbols, period="5d", interval="15m", group_by="ticker", ignore_tz=False,
                            threads=True, progress=False, auto_adjust=False, prepost=False)
    except Exception as e:
        print(f"[Global] intraday download failed: {e}")
        intra = None

    groups = {"commodities": [], "asia": [], "europe": [], "us": [], "currencies": []}
    movers = []
    for group, name, sym, unit in GLOBAL_ASSETS:
        curr, prev, _as_of = global_prices.quote(sym, intra, df)
        if curr is None:
            groups[group].append({"name": name, "price": "N/A", "change": 0, "pct": 0, "unit": unit})
            continue
        change = curr - prev
        pct = (change / prev * 100) if prev else 0
        groups[group].append({
            "name": name, "price": round(curr, 2), "change": round(change, 2),
            "pct": round(pct, 2), "unit": unit,
        })
        if group in ("asia", "europe", "us") and prev:
            movers.append({"name": name, "pct": round(pct, 2)})

    movers.sort(key=lambda x: abs(x["pct"]), reverse=True)
    return {
        **groups,
        "movers":  movers[:5],
        "updated": datetime.now(timezone.utc).strftime("%d %b %Y %H:%M UTC"),
    }


@cached(300)           # live market news: 5 min
def fetch_global_market_news():
    """Live, market-only headlines from Google News RSS — newest first, top 15."""
    import concurrent.futures
    queries = [
        "stock market today when:2d",
        "world stock markets when:2d",
        "Wall Street Nasdaq S&P when:2d",
        "Sensex Nifty India market when:2d",
    ]
    all_items = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(queries)) as pool:
        futs = [pool.submit(_fetch_google_news, q, 10) for q in queries]
        for f in concurrent.futures.as_completed(futs):
            try:
                all_items += f.result() or []
            except Exception:
                pass
    seen, out = set(), []
    for it in sorted(all_items, key=lambda x: x.get("timestamp", 0), reverse=True):
        h = it["headline"].strip().lower()
        if h in seen:
            continue
        seen.add(h)
        out.append(it)
        if len(out) >= 15:
            break
    return out


@cached(21600)         # economic events: 6h
def fetch_econ_events_grounded():
    """This week's key macro events via Gemini + Google Search grounding (live, not memory).
    Returns [] if grounding/keys unavailable so the UI simply hides the section."""
    if not GEMINI_API_KEY:
        return []
    try:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=GEMINI_API_KEY)
        prompt = (
            "Use web search to find the most important SCHEDULED macroeconomic events for the "
            "current week across US, Eurozone, UK, Japan, China and India — central-bank rate "
            "decisions, CPI/inflation, PMI, GDP and jobs reports. "
            "Return ONLY JSON (no markdown): "
            "[{\"date\":\"Mon DD\",\"region\":\"US|EU|UK|Japan|China|India\","
            "\"title\":\"short event name\",\"importance\":\"high|medium\"}]. "
            "Max 10 items, sorted by date."
        )
        try:
            tools = [types.Tool(google_search=types.GoogleSearch())]
        except Exception:
            tools = None
        for model in ["gemini-3-flash-preview", "gemini-flash-latest"]:
            try:
                cfg = types.GenerateContentConfig(temperature=0.2,
                                                  tools=tools) if tools else types.GenerateContentConfig(temperature=0.2)
                resp = client.models.generate_content(model=model, contents=prompt, config=cfg)
                text = resp.text or ""
                s, e = text.find("["), text.rfind("]")
                if s != -1 and e != -1:
                    return json.loads(text[s:e + 1])
            except Exception:
                continue
    except Exception:
        pass
    return []


@cached(900)            # global news (Gemini): 15 min
def fetch_global_news_gemini():
    if not GEMINI_API_KEY:
        return []
    try:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=GEMINI_API_KEY)
        prompt = (
            "You are a global market news aggregator. "
            "Identify the top 7 most important global market news stories from the last 24 hours. "
            "Focus on US markets, European markets, and major commodities/currencies. "
            "Return ONLY valid JSON — no markdown, no backticks. "
            "JSON structure: [{\"headline\": \"...\", \"summary\": \"...\", \"source\": \"...\"}]"
        )
        MODELS = ["gemini-3.1-flash-lite-preview", "gemini-3-flash-preview", "gemini-flash-latest"]
        for model in MODELS:
            try:
                resp = client.models.generate_content(model=model, contents=prompt)
                text = resp.text or ""
                clean = text.replace("```json","").replace("```","").strip()
                s = clean.find("[")
                e = clean.rfind("]")
                if s != -1 and e != -1:
                    return json.loads(clean[s:e+1])
            except Exception:
                continue
    except Exception:
        pass
    return []


@cached(900)            # war news (Gemini): 15 min
def fetch_war_news_gemini():
    if not GEMINI_API_KEY:
        return []
    try:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=GEMINI_API_KEY)
        prompt = (
            "You are a global war and geopolitical news aggregator. "
            "Identify the most important recent war-related news stories from the last 24-48 hours. "
            "Provide news from exactly these 4 perspectives: US, Iran, Crude Oil, and Hormuz. "
            "Return a maximum of 15 news items in total. "
            "Return ONLY valid JSON \u2014 no markdown, no backticks. "
            "JSON structure: [{\"headline\": \"...\", \"summary\": \"...\", \"perspective\": \"US\"|\"Iran\"|\"Crude Oil\"|\"Hormuz\", \"source\": \"...\"}]"
        )
        MODELS = ["gemini-3.1-flash-lite-preview", "gemini-3-flash-preview", "gemini-flash-latest"]
        for model in MODELS:
            try:
                resp = client.models.generate_content(model=model, contents=prompt)
                text = resp.text or ""
                clean = text.replace("```json","").replace("```","").strip()
                s = clean.find("[")
                e = clean.rfind("]")
                if s != -1 and e != -1:
                    return json.loads(clean[s:e+1])
            except Exception:
                continue
    except Exception:
        pass
    return []


def _parse_rss_dt(pub_date):
    from datetime import datetime, timezone
    for fmt in ("%a, %d %b %Y %H:%M:%S %z", "%a, %d %b %Y %H:%M:%S %Z"):
        try:
            dt = datetime.strptime(pub_date[:31].strip(), fmt)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt
        except Exception:
            pass
    return None

def _time_ago(dt):
    if not dt:
        return ""
    from datetime import datetime, timezone
    secs = (datetime.now(timezone.utc) - dt).total_seconds()
    secs = max(0, secs)
    if secs < 120:    return "just now"
    if secs < 3600:   return f"{int(secs//60)}m ago"
    if secs < 86400:  return f"{int(secs//3600)}h ago"
    return f"{int(secs//86400)}d ago"

def _fetch_google_news(query, limit=14):
    """Live headlines from Google News RSS for a query, newest first."""
    import urllib.request, urllib.parse, xml.etree.ElementTree as ET
    items = []
    try:
        q   = urllib.parse.quote(query)
        url = f"https://news.google.com/rss/search?q={q}&hl=en-IN&gl=IN&ceid=IN:en"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=8) as r:
            root = ET.fromstring(r.read())
        ch = root.find("channel") or root
        for item in ch.findall("item"):
            title = (item.findtext("title") or "").strip()
            link  = (item.findtext("link")  or "").strip()
            pub   = (item.findtext("pubDate") or "").strip()
            src_el = item.find("source")
            src = (src_el.text if (src_el is not None and src_el.text) else "")
            # Google News titles read "Headline - Source"; split the source out.
            headline = title
            if " - " in title:
                head, tail = title.rsplit(" - ", 1)
                if head and tail:
                    headline = head
                    if not src:
                        src = tail.strip()
            if not src:
                src = "Google News"
            dt = _parse_rss_dt(pub)
            if headline and len(headline) > 12:
                items.append({
                    "headline":  headline.strip(),
                    "source":    src,
                    "date":      dt.strftime("%d %b %Y").upper() if dt else "",
                    "time_ago":  _time_ago(dt),
                    "timestamp": dt.timestamp() if dt else 0,
                    "link":      link,
                })
        items.sort(key=lambda x: x["timestamp"], reverse=True)
    except Exception:
        pass
    return items[:limit]

# Two tracked conflicts. `when:7d` keeps Google News to the last week for freshness.
WAR_CONFLICTS = [
    {"key": "iran",    "flag": "🛢️", "title": "US · Iran · Middle East", "query": "Iran Israel US war strike when:7d", "color": "#ef4444"},
    {"key": "ukraine", "flag": "🇺🇦", "title": "Russia · Ukraine",        "query": "Russia Ukraine war when:7d",          "color": "#3b82f6"},
]

@cached(60, stale_for=120)   # 1 min; a repeat open is instant and fetches newer headlines behind the scenes
def fetch_war_news_rss():
    """Live war news from Google News RSS — both conflicts fetched in parallel."""
    import concurrent.futures
    from datetime import datetime, timezone
    conflicts = [dict(c) for c in WAR_CONFLICTS]
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(conflicts)) as pool:
        futs = {c["key"]: pool.submit(_fetch_google_news, c["query"], 14) for c in conflicts}
        for c in conflicts:
            try:
                c["items"] = futs[c["key"]].result()
            except Exception:
                c["items"] = []
    return {
        "conflicts": conflicts,
        "updated":   datetime.now(timezone.utc).strftime("%d %b %Y %H:%M UTC"),
    }


# ══════════════════════════════════════════════════════════════
#  API ROUTES
# ══════════════════════════════════════════════════════════════

@app.route('/api/war_news', methods=['GET'])
def get_war_news():
    # No server-side cache: the user wants the latest headlines on every open.
    # Two parallel RSS pulls keep it fast (~1-2s).
    return jsonify(fetch_war_news_rss())

def fetch_telegram_messages(channel_name="marketwisdom_official"):
    """Scrapes the public preview page of a Telegram channel."""
    url = f"https://t.me/s/{channel_name}"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    
    try:
        res = cffi_requests.get(url, headers=headers, impersonate="chrome110", timeout=10)
        if res.status_code != 200:
            return {"error": f"Failed to fetch Telegram channel (Status {res.status_code})"}
            
        soup = BeautifulSoup(res.content, "html.parser")
        messages = []
        
        # Telegram preview page uses 'tgme_widget_message' class for each post
        post_elements = soup.find_all("div", class_="tgme_widget_message")
        
        for post in post_elements:
            # Extract text
            text_el = post.find("div", class_="tgme_widget_message_text")
            # Convert <br> to newlines for better JSON formatting
            if text_el:
                for br in text_el.find_all("br"):
                    br.replace_with("\\n")
                text = text_el.get_text().replace("\\n", "\n").strip()
            else:
                text = ""
                
            # Extract timestamp
            time_el = post.find("time")
            timestamp = time_el.get("datetime") if time_el else ""
            
            # Extract post link
            link_el = post.find("a", class_="tgme_widget_message_date")
            link = link_el.get("href") if link_el else ""
            
            # Skip empty messages without text (like pure image posts if we don't handle them)
            # Or we can include them. Let's include them.
            messages.append({
                "text": text,
                "timestamp": timestamp,
                "link": link
            })
            
        # Return the last 20 messages in reverse chronological order (newest first)
        messages.reverse()
        return {
            "channel": channel_name,
            "messages": messages[:20],
            "fetch_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        }
    except Exception as e:
        return {"error": str(e)}

@cached(60, stale_for=120)
def _telegram_feed_data(channel):
    return fetch_telegram_messages(channel)


@app.route('/api/telegram_feed', methods=['GET'])
def telegram_feed():
    return jsonify(_telegram_feed_data("marketwisdom_official"))



# ══════════════════════════════════════════════════════════════
#  INDICES HEATMAP  (replicates NSE's live indices heatmap)
#  Source: NSE /api/allIndices — one call returns every index with its
#  percentChange, last value, and advance/decline breadth. We group the
#  indices the way NSE's own page does so the tiles read familiarly.
# ══════════════════════════════════════════════════════════════

# Classify each index into a section + keep NSE's rough display order.
_HEATMAP_GROUPS = [
    ("Broad Market", [
        "NIFTY 50", "NIFTY NEXT 50", "NIFTY 100", "NIFTY 200", "NIFTY 500",
        "NIFTY MIDCAP 50", "NIFTY MIDCAP 100", "NIFTY MIDCAP 150",
        "NIFTY SMALLCAP 50", "NIFTY SMALLCAP 100", "NIFTY SMALLCAP 250",
        "NIFTY MIDSMALLCAP 400", "NIFTY LARGEMIDCAP 250", "NIFTY MICROCAP 250",
        "NIFTY TOTAL MARKET", "NIFTY500 MULTICAP 50:25:25",
    ]),
    ("Sectoral", [
        "NIFTY BANK", "NIFTY AUTO", "NIFTY FINANCIAL SERVICES", "NIFTY FIN SERVICE",
        "NIFTY FMCG", "NIFTY IT", "NIFTY MEDIA", "NIFTY METAL", "NIFTY PHARMA",
        "NIFTY PSU BANK", "NIFTY PRIVATE BANK", "NIFTY REALTY",
        "NIFTY HEALTHCARE INDEX", "NIFTY CONSUMER DURABLES", "NIFTY OIL & GAS",
        "NIFTY FINANCIAL SERVICES 25/50",
    ]),
    ("Thematic", [
        "NIFTY COMMODITIES", "NIFTY INDIA CONSUMPTION", "NIFTY CPSE",
        "NIFTY ENERGY", "NIFTY INFRASTRUCTURE", "NIFTY MNC", "NIFTY PSE",
        "NIFTY SERVICES SECTOR", "NIFTY INDIA DIGITAL", "NIFTY INDIA MANUFACTURING",
        "NIFTY INDIA DEFENCE", "NIFTY MOBILITY", "NIFTY EV & NEW AGE AUTOMOTIVE",
    ]),
    ("Strategy", [
        "NIFTY DIVIDEND OPPORTUNITIES 50", "NIFTY50 VALUE 20", "NIFTY100 QUALITY 30",
        "NIFTY50 EQUAL WEIGHT", "NIFTY100 EQUAL WEIGHT", "NIFTY100 LOW VOLATILITY 30",
        "NIFTY ALPHA 50", "NIFTY200 MOMENTUM 30", "NIFTY MIDCAP150 MOMENTUM 50",
    ]),
]


def _classify_index(name):
    up = (name or "").upper().strip()
    for group, members in _HEATMAP_GROUPS:
        if up in members:
            return group, members.index(up)
    # Fallbacks by keyword so new/renamed indices still land somewhere sensible
    if any(k in up for k in ("BANK", "AUTO", "FMCG", "IT", "PHARMA", "METAL",
                             "REALTY", "MEDIA", "ENERGY", "OIL", "HEALTH",
                             "CONSUMER DURABLES", "FINANCIAL", "FIN SERVICE")):
        return "Sectoral", 999
    if any(k in up for k in ("MIDCAP", "SMALLCAP", "NIFTY 50", "NIFTY 100",
                             "NIFTY 200", "NIFTY 500", "NEXT 50", "TOTAL MARKET",
                             "MICROCAP", "MULTICAP", "LARGEMID")):
        return "Broad Market", 999
    return "Other", 999


@cached(60)          # heatmap: refresh at most once a minute
def fetch_indices_heatmap():
    data = get_nse_data("/api/allIndices")
    if not data or "data" not in data:
        # NSE blocked the server (common on cloud hosts) or is down.
        # 1st fallback: niftyindices.com live feed (NSE Indices Ltd, every Nifty index).
        # 2nd fallback: Yahoo Finance (major indices only).
        for fb_fn in (_heatmap_from_niftyindices, _heatmap_from_yfinance):
            try:
                fb = fb_fn()
            except Exception as e:
                print(f"[Heatmap] {fb_fn.__name__} failed: {e}")
                fb = None
            if fb and fb.get("groups"):
                return fb
        return {"ok": False, "error": "Could not reach NSE allIndices feed", "groups": []}

    def _num(v):
        try:
            return round(float(v), 2)
        except (TypeError, ValueError):
            return None

    buckets = {}
    for row in data.get("data", []):
        name = (row.get("index") or row.get("indexSymbol") or "").strip()
        if not name:
            continue
        group, order = _classify_index(name)
        if group == "Other":
            continue        # skip fixed-income / misc indices NSE hides from the heatmap
        pct = _num(row.get("percentChange"))
        buckets.setdefault(group, []).append({
            "name":     name,
            "last":     _num(row.get("last")),
            "pct":      pct,
            "change":   _num(row.get("variation")),
            "advances": row.get("advances"),
            "declines": row.get("declines"),
            "unchanged": row.get("unchanged"),
            "_order":   order,
        })

    groups = []
    for group, _members in _HEATMAP_GROUPS:
        rows = buckets.get(group, [])
        if not rows:
            continue
        rows.sort(key=lambda r: (r["_order"], r["name"]))
        for r in rows:
            r.pop("_order", None)
        groups.append({"group": group, "indices": rows})

    ts = data.get("timestamp") or _ist_now().strftime("%d-%b-%Y %H:%M:%S")
    total = sum(len(g["indices"]) for g in groups)
    return {"ok": True, "groups": groups, "timestamp": ts, "count": total}


def _ist_now():
    from datetime import timezone
    return datetime.now(timezone(timedelta(hours=5, minutes=30)))


def _heatmap_num(v):
    try:
        if isinstance(v, str):
            v = v.replace(",", "").replace("%", "").strip()
        f = float(v)
        return round(f, 2) if f == f else None
    except (TypeError, ValueError):
        return None


def _heatmap_from_niftyindices():
    """Live values for every Nifty index from NSE Indices Ltd's public feed
    (the file niftyindices.com's own 'live indices' widget reads). Field names are
    matched loosely; % change is computed from last vs previous close if absent."""
    import re as _re
    r = cffi_requests.get("https://iislliveblob.niftyindices.com/jsonfiles/LiveIndicesWatch.json",
                          headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0",
                                   "Referer": "https://www.niftyindices.com/",
                                   "Accept": "application/json, text/plain, */*"},
                          impersonate="chrome120", timeout=8)
    if r.status_code != 200:
        return None
    payload = r.json()
    rows = payload.get("data") if isinstance(payload, dict) else payload
    if not isinstance(rows, list):
        return None

    def key(d, *pats):
        for p in pats:
            for k in d.keys():
                if _re.fullmatch(p, k, _re.I):
                    return d[k]
        return None

    buckets, stamp = {}, None
    for row in rows:
        if not isinstance(row, dict):
            continue
        name = str(key(row, r"index_?name", r"indexsymbol", r"index", r"name") or "").strip().upper()
        if not name:
            continue
        group, order = _classify_index(name)
        if group == "Other":
            continue
        last = _heatmap_num(key(row, r"last", r"last_?price", r"current_?value", r"ltp"))
        prev = _heatmap_num(key(row, r"previous_?close", r"prev_?close", r"previousclose"))
        pct = _heatmap_num(key(row, r"perc_?change", r"percent_?change", r"p_?change", r"pchange"))
        chg = _heatmap_num(key(row, r"change", r"variation", r"net_?change"))
        if pct is None and last is not None and prev:
            pct = round((last - prev) / prev * 100, 2)
        if chg is None and last is not None and prev:
            chg = round(last - prev, 2)
        if last is None:
            continue
        stamp = stamp or key(row, r"time_?val", r"time", r"timestamp", r"last_?updated")
        buckets.setdefault(group, []).append({"name": name, "last": last, "pct": pct, "change": chg,
                                             "advances": None, "declines": None, "unchanged": None,
                                             "_order": order})
    groups = []
    for group, _members in _HEATMAP_GROUPS:
        rs = buckets.get(group, [])
        if not rs:
            continue
        rs.sort(key=lambda x: (x["_order"], x["name"]))
        for x in rs:
            x.pop("_order", None)
        groups.append({"group": group, "indices": rs})
    total = sum(len(g["indices"]) for g in groups)
    if total < 10:                       # not the payload we expect → let Yahoo try
        return None
    return {"ok": True, "groups": groups, "count": total, "source": "niftyindices",
            "timestamp": str(stamp) if stamp else _ist_now().strftime("%d-%b-%Y %H:%M:%S")}


# Yahoo Finance tickers for the NSE indices that have them. Used only as a
# fallback when NSE's own feed is unreachable (e.g. blocked from the cloud host)
# or outside market hours. Breadth (advances/declines) isn't available here.
_YF_INDEX_MAP = [
    ("NIFTY 50",            "Broad Market", "^NSEI"),
    ("NIFTY 100",           "Broad Market", "^CNX100"),
    ("NIFTY 200",           "Broad Market", "^CNX200"),
    ("NIFTY 500",           "Broad Market", "^CRSLDX"),
    ("NIFTY MIDCAP 50",     "Broad Market", "^NSEMDCP50"),
    ("NIFTY MIDCAP 100",    "Broad Market", "NIFTY_MIDCAP_100.NS"),
    ("NIFTY SMALLCAP 100",  "Broad Market", "^CNXSC"),
    ("NIFTY BANK",          "Sectoral",     "^NSEBANK"),
    ("NIFTY AUTO",          "Sectoral",     "^CNXAUTO"),
    ("NIFTY FINANCIAL SERVICES", "Sectoral","NIFTY_FIN_SERVICE.NS"),
    ("NIFTY FMCG",          "Sectoral",     "^CNXFMCG"),
    ("NIFTY IT",            "Sectoral",     "^CNXIT"),
    ("NIFTY MEDIA",         "Sectoral",     "^CNXMEDIA"),
    ("NIFTY METAL",         "Sectoral",     "^CNXMETAL"),
    ("NIFTY PHARMA",        "Sectoral",     "^CNXPHARMA"),
    ("NIFTY PSU BANK",      "Sectoral",     "^CNXPSUBANK"),
    ("NIFTY REALTY",        "Sectoral",     "^CNXREALTY"),
    ("NIFTY ENERGY",        "Thematic",     "^CNXENERGY"),
    ("NIFTY INFRASTRUCTURE","Thematic",     "^CNXINFRA"),
    ("NIFTY COMMODITIES",   "Thematic",     "^CNXCMDT"),
    ("NIFTY PSE",           "Thematic",     "^CNXPSE"),
    ("NIFTY MNC",           "Thematic",     "^CNXMNC"),
    ("NIFTY INDIA CONSUMPTION", "Thematic", "^CNXCONSUM"),
]


def _heatmap_from_yfinance():
    """Last-resort fallback via Yahoo Finance (major indices only, no breadth).
    Today's move = latest price vs the previous SESSION's close, with Yahoo's
    daily rows de-duplicated by date (during market hours Yahoo often returns
    today twice, which used to give a false 0.00%). An index with no price for
    today's session is flagged stale and shows '—' instead of 0.00%."""
    try:
        import yfinance as yf
        symbols = [t for _n, _g, t in _YF_INDEX_MAP]
        now = _ist_now()
        today = now.date()
        in_session = now.weekday() < 5 and (9, 15) <= (now.hour, now.minute) <= (15, 30)

        def dl(**kw):
            try:
                return yf.download(symbols, group_by="ticker", threads=True, progress=False,
                                   auto_adjust=False, **kw)
            except Exception:
                return None
        daily = dl(period="10d", interval="1d")
        intra = dl(period="1d", interval="5m")

        def series(df, sym):
            """[(ist_datetime, close)] with NaNs dropped, oldest → newest."""
            out = []
            try:
                sub = df[sym]["Close"]
            except Exception:
                return out
            for ts, v in sub.items():
                try:
                    f = float(v)
                except (TypeError, ValueError):
                    continue
                if f != f:
                    continue
                try:
                    t = ts.tz_convert("Asia/Kolkata") if getattr(ts, "tzinfo", None) else ts
                except Exception:
                    t = ts
                out.append((t, f))
            return out

        buckets = {}
        for name, group, sym in _YF_INDEX_MAP:
            by_date = {}
            for t, c in series(daily, sym):
                by_date[t.date()] = c                     # keep the last row per date (dedupe)
            intr = series(intra, sym)
            live = [(t, c) for t, c in intr if t.date() == today]
            if live:
                curr, cdate, as_of = live[-1][1], today, live[-1][0].strftime("%H:%M")
            elif by_date:
                cdate = max(by_date)
                curr, as_of = by_date[cdate], cdate.strftime("%d %b")
            else:
                continue
            prev_dates = [d for d in by_date if d < cdate]
            prev = by_date[max(prev_dates)] if prev_dates else None
            stale = in_session and cdate < today              # no price yet for today's session
            pct = round((curr - prev) / prev * 100, 2) if (prev and not stale) else None
            buckets.setdefault(group, []).append({
                "name": name, "last": _heatmap_num(curr), "pct": pct,
                "change": _heatmap_num(curr - prev) if (prev and not stale) else None,
                "advances": None, "declines": None, "unchanged": None,
                "stale": stale, "as_of": as_of,
            })

        groups = []
        for group, _members in _HEATMAP_GROUPS:
            rows = buckets.get(group, [])
            if not rows:
                continue
            rows.sort(key=lambda r: r["name"])
            groups.append({"group": group, "indices": rows})
        if not groups:
            return None
        total = sum(len(g["indices"]) for g in groups)
        return {"ok": True, "groups": groups, "count": total,
                "timestamp": now.strftime("%d-%b-%Y %H:%M:%S"), "source": "yfinance"}
    except Exception as e:
        print(f"[Heatmap] yfinance fallback failed: {e}")
        return None


@app.route("/api/indices_heatmap")
def api_indices_heatmap():
    try:
        return jsonify(fetch_indices_heatmap())
    except Exception as e:
        return jsonify({"ok": False, "error": str(e), "groups": []}), 200


@app.route("/api/global_market")
def api_global_market():
    try:
        import concurrent.futures
        from datetime import datetime
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            f_mkt  = pool.submit(fetch_global_market_data)
            f_news = pool.submit(fetch_global_market_news)
            f_evt  = pool.submit(fetch_econ_events_grounded)

            def safe(f, d):
                try:
                    return f.result()
                except Exception:
                    return d

            market = dict(safe(f_mkt, {}) or {})      # copy: don't write into the cached dict
            market["news"]      = safe(f_news, [])
            market["events"]    = safe(f_evt, [])
            market["timestamp"] = datetime.now().strftime("%d %b %Y  %H:%M:%S")
        return jsonify(market)
    except Exception as e:
        return jsonify({"error": str(e)}), 400


@app.route("/api/stock", methods=["POST"])
def api_stock():
    try:
        body    = request.get_json()
        company = (body.get("company","") or "").strip()
        ticker  = (body.get("ticker","")  or "").strip().upper()

        if not company:
            return jsonify({"error": "Company name is required"}), 400

        # ── Resolve the ticker cheaply FIRST so we don't have to wait for the big
        # Gemini analysis before starting the data fetches. If the client didn't pass
        # a ticker, a tiny 10-token Gemini call (~1s) gets it. ──
        if not ticker:
            ticker = resolve_ticker_gemini(company) or ""
        t = ticker

        # ── Now fire EVERYTHING at once: the heavy Gemini research call runs alongside
        # price / screener / candles / news instead of blocking them. Total time becomes
        # ~the single slowest call rather than the sum of all of them. ──
        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            tasks = {"gemini": pool.submit(fetch_gemini, company)}
            if t:
                tasks["price"]    = pool.submit(fetch_live_price, t)
                tasks["screener"] = pool.submit(fetch_screener_data, t)
                tasks["ohlcv"]    = pool.submit(fetch_ohlcv, t)
            tasks["news"] = pool.submit(fetch_news_rss, company)

            def _safe(key, default):
                fut = tasks.get(key)
                if not fut:
                    return default
                try:
                    return fut.result()
                except Exception:
                    return default

            data, err = _safe("gemini", (None, "Gemini analysis failed"))
            if err or not data:
                return jsonify({"error": err or "No analysis available"}), 400

            # Prefer a real ticker from Gemini's analysis if the client gave none and
            # the cheap resolver came back empty (data fetches just won't have run).
            if not t and data.get("ticker"):
                t = data["ticker"]

            if t and "price" not in tasks:
                # Rare path: ticker only became known from the Gemini analysis, so the
                # data fetches weren't started above. Run them now (in parallel).
                tasks["price"]    = pool.submit(fetch_live_price, t)
                tasks["screener"] = pool.submit(fetch_screener_data, t)
                tasks["ohlcv"]    = pool.submit(fetch_ohlcv, t)

            if t:
                price, hi52, lo52 = _safe("price", (None, None, None))
                if price:
                    data["current_price"] = str(price)
                    data["week_52_high"]  = str(hi52)
                    data["week_52_low"]   = str(lo52)

                sc = _safe("screener", {}) or {}
                if sc.get("holdings"):
                    data["holdings"] = sc["holdings"]
                if sc.get("quarterly_results"):
                    data["quarterly_results"] = sc["quarterly_results"]

                ohlcv = _safe("ohlcv", [])
                if ohlcv:
                    data["ohlcv"] = ohlcv

            news = _safe("news", [])
            if news:
                data["news"] = news

        today    = date.today()
        live_mtg = []
        for m in data.get("upcoming_meetings", []):
            ds = m.get("date","")
            for fmt in ["%d %b %Y", "%d %B %Y"]:
                try:
                    if datetime.strptime(ds.strip(), fmt).date() >= today:
                        live_mtg.append(m)
                    break
                except Exception:
                    pass
        data["upcoming_meetings"] = live_mtg

        return jsonify(data)

    except Exception as ex:
        import traceback
        tb = traceback.format_exc()
        print(f"Server Error: {ex}\n{tb}")
        return jsonify({"error": f"Server error: {str(ex)}"}), 400


# ════════════════════════════════════════════════════════════════════════
#  STOCK OVERVIEW  —  same content/criteria as Stock Research, but sourced the
#  "best-in-class" way: numbers are COMPUTED from price history or pulled from
#  real sources (NSE quote + Screener.in) instead of being generated by the LLM.
#  The LLM is used only for the qualitative description. Much faster + accurate.
# ════════════════════════════════════════════════════════════════════════

def _ema_series(values, period):
    if not values:
        return []
    k = 2.0 / (period + 1)
    out = [values[0]]
    for v in values[1:]:
        out.append(v * k + out[-1] * (1 - k))
    return out

def _rsi(closes, period=14):
    """Wilder's 14-period RSI."""
    if len(closes) < period + 1:
        return None
    gains  = [max(closes[i] - closes[i-1], 0) for i in range(1, len(closes))]
    losses = [max(closes[i-1] - closes[i], 0) for i in range(1, len(closes))]
    avg_g = sum(gains[:period]) / period
    avg_l = sum(losses[:period]) / period
    for i in range(period, len(gains)):
        avg_g = (avg_g * (period - 1) + gains[i]) / period
        avg_l = (avg_l * (period - 1) + losses[i]) / period
    if avg_l == 0:
        return 100.0
    rs = avg_g / avg_l
    return round(100 - 100 / (1 + rs), 1)

def _pct(p):
    if p is None:
        return "N/A"
    return f"+{p}%" if p >= 0 else f"{p}%"

def fetch_price_history(ticker, period="10y"):
    """Daily OHLCV history from yfinance (.NS then .BO). Returns a list of dicts."""
    try:
        import yfinance as yf
        for suffix in [".NS", ".BO"]:
            try:
                df = yf.Ticker(ticker + suffix).history(period=period, interval="1d")
                if len(df) < 30:
                    continue
                df.index = df.index.tz_localize(None)
                rows = []
                for idx, r in df.iterrows():
                    rows.append({
                        "date":   idx.strftime("%Y-%m-%d"),
                        "open":   float(r["Open"]),  "high":  float(r["High"]),
                        "low":    float(r["Low"]),   "close": float(r["Close"]),
                        "volume": int(r["Volume"]),
                    })
                return rows
            except Exception:
                continue
    except Exception:
        pass
    return []

def compute_cagr(history):
    """YTD total return + 3/5/10-yr CAGR from a daily close series."""
    if not history or len(history) < 2:
        return None
    closes = [h["close"] for h in history]
    last   = closes[-1]
    out    = {}
    cur_year = history[-1]["date"][:4]
    ytd_start = next((h["close"] for h in history if h["date"][:4] == cur_year and h["close"] > 0), None)
    if ytd_start:
        out["ytd"] = _pct(round((last / ytd_start - 1) * 100, 1))
    for years, key in [(3, "3yr"), (5, "5yr"), (10, "10yr")]:
        back = years * 252
        if len(closes) > back and closes[-back-1] > 0:
            out[key] = _pct(round(((last / closes[-back-1]) ** (1 / years) - 1) * 100, 1))
        else:
            out[key] = "N/A"
    return out

def compute_technicals(history):
    """RSI, 21-EMA position, breakout and volume-spurt flags (all computed)."""
    if not history or len(history) < 30:
        return None
    closes = [h["close"]  for h in history]
    vols   = [h["volume"] for h in history]
    highs  = [h["high"]   for h in history]
    ema21  = _ema_series(closes, 21)
    rsi    = _rsi(closes, 14)
    last_c, last_e, last_v = closes[-1], ema21[-1], vols[-1]
    look      = highs[-61:-1] if len(highs) > 61 else highs[:-1]
    prior_hi  = max(look) if look else last_c
    vwin      = vols[-21:-1] if len(vols) > 21 else vols[:-1]
    avg_vol   = (sum(vwin) / len(vwin)) if vwin else 0
    vmult     = round(last_v / avg_vol, 1) if avg_vol > 0 else None
    breakout  = (last_c >= prior_hi) and (avg_vol > 0 and last_v > 1.2 * avg_vol)
    vol_spurt = (avg_vol > 0 and last_v > 2.0 * avg_vol)
    sig = "Overbought" if (rsi or 0) >= 70 else "Oversold" if (rsi is not None and rsi <= 30) else "Neutral"
    return {
        "rsi_value":  str(rsi) if rsi is not None else "N/A",
        "rsi_signal": sig,
        "rsi_note":   f"14-period Wilder RSI from daily closes — {sig.lower()} momentum.",
        "above_21_ema_daily": bool(last_c > last_e),
        "ema_note":   f"Last close Rs.{round(last_c,2)} vs 21-EMA Rs.{round(last_e,2)}.",
        "price_volume_breakout": bool(breakout),
        "breakout_note": f"60-day high Rs.{round(prior_hi,2)}; volume {vmult if vmult is not None else 'N/A'}x average.",
        "volume_spurt": bool(vol_spurt),
        "volume_note":  f"Latest volume {vmult if vmult is not None else 'N/A'}x the 20-day average.",
    }

def build_chart_ohlcv(history, days=126):
    """Last ~6 months of OHLCV with 21-EMA and 200-DMA for the candlestick chart."""
    if not history:
        return []
    closes_all = [h["close"] for h in history]
    ema_all = _ema_series(closes_all, 21)
    dma = []
    for i in range(len(closes_all)):
        dma.append(round(sum(closes_all[i-199:i+1]) / 200, 2) if i >= 199 else None)
    out, start = [], max(0, len(history) - days)
    for i in range(start, len(history)):
        h = history[i]
        out.append({
            "date":  h["date"],
            "open":  round(h["open"], 2),  "high":  round(h["high"], 2),
            "low":   round(h["low"], 2),   "close": round(h["close"], 2),
            "volume": h["volume"], "ema21": round(ema_all[i], 2), "dma200": dma[i],
        })
    return out

def _parse_screener_tables(soup):
    """Extract shareholding + quarterly tables from a parsed Screener page."""
    result = {}
    try:
        sec = soup.find(id="shareholding")
        if sec is None:
            for s in soup.find_all("section"):
                if "Shareholding Pattern" in (s.get_text() or ""):
                    sec = s
                    break
        if sec is not None:
            best, best_cols = None, 0
            for t in sec.find_all("table"):
                cols = len(t.select("thead th"))
                if cols > best_cols:
                    best_cols, best = cols, t
            if best is not None:
                hdrs, rows = _extract_screener_table(best)
                hdrs = [h for h in hdrs if h and len(h) > 2]
                rows = {k: [c.replace('%', '') for c in v] for k, v in rows.items()}
                holdings = _build_holdings(hdrs, rows)
                if holdings:
                    result['holdings'] = holdings
    except Exception:
        pass
    try:
        sec = soup.find(id="quarters")
        if sec is None:
            for s in soup.find_all("section"):
                if (s.get_text() or "").strip().startswith("Quarterly"):
                    sec = s
                    break
        if sec is not None:
            table = sec.find("table")
            if table is not None:
                hdrs, rows = _extract_screener_table(table)
                hdrs = [h for h in hdrs if h and len(h) > 1]
                rows = {k: [c.replace(',', '') for c in v] for k, v in rows.items()}
                quarterly = _build_quarterly(hdrs, rows)
                if quarterly:
                    result['quarterly_results'] = quarterly
    except Exception:
        pass
    return result

def _parse_screener_ratios(soup):
    """Best-effort: ROE, ROCE (top ratios) and 5-yr compounded sales growth."""
    import re
    out = {}
    try:
        lis = soup.select("#top-ratios li") or soup.find_all("li")
        for li in lis:
            t   = " ".join((li.get_text() or "").split())
            low = t.lower()
            m   = re.search(r'(-?\d+(?:\.\d+)?)\s*%', t) or re.search(r'(-?\d+(?:\.\d+)?)', t)
            if not m:
                continue
            if 'roce' in low and 'roce' not in out:
                out['roce'] = m.group(1)
            elif ('roe' in low or 'return on equity' in low) and 'roe' not in out:
                out['roe'] = m.group(1)
    except Exception:
        pass
    try:
        for tbl in soup.find_all("table"):
            if "Compounded Sales Growth" in (tbl.get_text() or ""):
                for tr in tbl.find_all("tr"):
                    cells = [c.get_text(strip=True) for c in tr.find_all(["td", "th"])]
                    if len(cells) >= 2 and "5 year" in cells[0].lower():
                        m = re.search(r'(-?\d+(?:\.\d+)?)', cells[1])
                        if m:
                            out['sales_growth_5y'] = m.group(1)
                break
    except Exception:
        pass
    return out

@cached(1800)           # fundamentals change slowly: 30 min
def fetch_screener_full(ticker):
    """One Screener.in GET → shareholding, quarterly, ROE/ROCE, 5-yr sales growth."""
    url = f"https://www.screener.in/company/{ticker}/consolidated/"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
                      "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    try:
        res = cffi_requests.get(url, headers=headers, impersonate="chrome120", timeout=8)
        if res.status_code != 200:
            return {}
        soup = BeautifulSoup(res.content, "html.parser")
        out  = _parse_screener_tables(soup)
        ratios = _parse_screener_ratios(soup)
        if ratios:
            out["ratios"] = ratios
        return out
    except Exception:
        return {}

def _fundamentals_from_ratios(ratios):
    def num(x):
        try:
            return float(str(x).replace('%', '').strip())
        except Exception:
            return None
    roe, roce, sg = num(ratios.get('roe')), num(ratios.get('roce')), num(ratios.get('sales_growth_5y'))
    return {
        "roe_above_20":        (roe > 20) if roe is not None else None,
        "roe_value":           (f"{roe}%" if roe is not None else "N/A"),
        "roe_note":            "Return on equity (Screener.in).",
        "roce_above_20":       (roce > 20) if roce is not None else None,
        "roce_value":          (f"{roce}%" if roce is not None else "N/A"),
        "roce_note":           "Return on capital employed (Screener.in).",
        "sales_cagr_15_to_20": (15 <= sg <= 20) if sg is not None else None,
        "sales_cagr_value":    (f"{sg}%" if sg is not None else "N/A"),
        "sales_cagr_note":     "5-year compounded sales growth (Screener.in).",
    }

@cached(1800)
def fetch_overview_meta_gemini(company):
    """Small, fast LLM call for qualitative fields ONLY (no numbers)."""
    if not GEMINI_API_KEY:
        return {}
    try:
        from google import genai
        from google.genai import types
    except ImportError:
        return {}
    prompt = ('Return ONLY JSON, no markdown: '
              '{"company_name":"full official name","ticker":"NSE ticker",'
              '"sector":"sector","description":"2 concise lines on what the company does"} '
              'for the Indian listed company: ' + company)
    try:
        client = genai.Client(api_key=GEMINI_API_KEY)
        for model in ["gemini-3-flash-preview", "gemini-3.1-flash-lite-preview", "gemini-flash-latest"]:
            try:
                resp = client.models.generate_content(
                    model=model, contents=prompt,
                    config=types.GenerateContentConfig(temperature=0.1, max_output_tokens=400))
                text = resp.text or ""
                s, e = text.find("{"), text.rfind("}")
                if s != -1 and e != -1:
                    return json.loads(text[s:e+1])
            except Exception:
                continue
    except Exception:
        pass
    return {}

def resolve_ticker_screener(query):
    """Resolve a company name → NSE ticker using Screener's free search API."""
    try:
        res = cffi_requests.get(
            "https://www.screener.in/api/company/search/",
            params={"q": query},
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120"},
            impersonate="chrome120", timeout=6)
        if res.status_code == 200:
            arr = res.json()
            if arr:
                slug = [p for p in (arr[0].get("url", "") or "").split("/") if p]
                if len(slug) >= 2 and slug[0] == "company":
                    return slug[1].upper()
    except Exception:
        pass
    return ""

@cached(300)            # whole assembled overview: 5 min
def _build_overview(ticker, company):
    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        f_quote = pool.submit(fetch_quote_nse, ticker)
        f_hist  = pool.submit(fetch_price_history, ticker, "10y")
        f_scr   = pool.submit(fetch_screener_full, ticker)
        f_meta  = pool.submit(fetch_overview_meta_gemini, company)
        f_news  = pool.submit(fetch_news_rss, company)

        def safe(f, d):
            try:
                return f.result()
            except Exception:
                return d

        price, hi52, lo52 = safe(f_quote, (None, None, None))
        history = safe(f_hist, [])
        scr     = safe(f_scr, {}) or {}
        meta    = safe(f_meta, {}) or {}
        news    = safe(f_news, [])

    data = {
        "company_name": meta.get("company_name") or company,
        "ticker":       ticker,
        "sector":       meta.get("sector", ""),
        "description":  meta.get("description", ""),
    }
    if price:
        data["current_price"] = str(price)
        data["week_52_high"]  = str(hi52)
        data["week_52_low"]   = str(lo52)
    elif history:
        recent = history[-252:]
        data["current_price"] = str(round(history[-1]["close"], 2))
        data["week_52_high"]  = str(round(max(h["high"] for h in recent), 2))
        data["week_52_low"]   = str(round(min(h["low"]  for h in recent), 2))

    cagr = compute_cagr(history)
    if cagr:
        data["cagr"] = cagr
    tech = compute_technicals(history)
    if tech:
        data["candle_analysis"] = tech
    if scr.get("ratios"):
        data["fundamental_checks"] = _fundamentals_from_ratios(scr["ratios"])
    if scr.get("holdings"):
        data["holdings"] = scr["holdings"]
    if scr.get("quarterly_results"):
        data["quarterly_results"] = scr["quarterly_results"]
    chart = build_chart_ohlcv(history)
    if chart:
        data["ohlcv"] = chart
    if news:
        data["news"] = news
    # Wyckoff read with the Wyckoff scanner's own rules (daily + weekly), from the history above
    try:
        import screener as _S
        rows = []
        for h in history[-520:]:
            try:
                rows.append((datetime.strptime(h["date"], "%Y-%m-%d").date(), float(h["close"]),
                             float(h.get("volume") or 0), float(h["high"]), float(h["low"])))
            except Exception:
                continue
        data["wyckoff"] = _S.wyckoff_for_stock(rows)
    except Exception as e:
        print(f"[Overview] wyckoff failed for {ticker}: {e}")
    return data

@app.route("/api/stock_overview", methods=["POST"])
def api_stock_overview():
    try:
        body    = request.get_json() or {}
        company = (body.get("company", "") or "").strip()
        ticker  = (body.get("ticker", "")  or "").strip().upper()
        if not company and not ticker:
            return jsonify({"error": "Company name or ticker is required"}), 400

        if not ticker:
            ticker = resolve_ticker_screener(company) or resolve_ticker_gemini(company) or ""
        if not ticker:
            return jsonify({"error": f"Could not resolve an NSE ticker for '{company}'. Try the exact ticker."}), 400

        return jsonify(_build_overview(ticker, company or ticker))
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": str(e)}), 400


@app.route("/api/stock_action", methods=["POST"])
def api_stock_action():
    try:
        body = request.get_json()
        company = (body.get("company","") or "").strip()
        ticker = (body.get("ticker","") or "").strip().upper()

        if not company:
            return jsonify({"error": "Company name is required"}), 400

        if not ticker:
            ticker = resolve_ticker_gemini(company)
            if not ticker:
                return jsonify({"error": f"Could not automatically find NSE ticker for {company}. Please try a more specific name."}), 400

        pe = fetch_pe(ticker)
        action_summary = fetch_stock_action_gemini(company)
        news = fetch_news_rss(company)

        return jsonify({
            "pe": pe,
            "action_summary": action_summary,
            "news": news
        })
    except Exception as ex:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": str(ex)}), 400


@app.route("/api/rate", methods=["POST"])
def api_rate():
    try:
        user = current_user()
        if not user:
            return jsonify({"ok": False, "error": "Please sign in to save ratings."}), 401
        body    = request.get_json()
        ticker  = (body.get("ticker","") or "").strip().upper()
        name    = (body.get("company_name","") or "").strip()
        sector  = (body.get("sector","") or "").strip()
        price   = (body.get("price","") or "").strip()
        rating  = (body.get("rating","") or "").strip().lower()

        if not ticker or rating not in ["good","average","bad"]:
            return jsonify({"ok": False, "error": "Invalid input"})

        add_or_update_stock(ticker, name, sector, price, rating, user_id=user["email"])
        return jsonify({"ok": True})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 400


@app.route("/api/watchlist/delete", methods=["POST"])
def api_watchlist_delete():
    try:
        user = current_user()
        if not user:
            return jsonify({"ok": False, "error": "Please sign in first."}), 401
        ticker = (request.get_json().get("ticker","") or "").strip().upper()
        if ticker:
            delete_stock(ticker, user_id=user["email"])
        return jsonify({"ok": True})
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 400


@app.route("/api/watchlist/data")
def api_watchlist_data():
    try:
        user = current_user()
        if not user:
            return jsonify({"error": "Please sign in to view your watchlist."}), 401
        stocks = get_all_stocks(user_id=user["email"])
        
        import concurrent.futures
        def enrich(stock):
            live_p, _, _ = fetch_live_price(stock["ticker"])
            stock["live_price"] = live_p if live_p else "N/A"
            return stock
            
        with concurrent.futures.ThreadPoolExecutor(max_workers=10) as executor:
            stocks = list(executor.map(enrich, stocks))
            
        return jsonify(stocks)
    except Exception as e:
         return jsonify({"error": str(e)}), 400

def fetch_vix_support_resistance(nifty_price):
    try:
        import yfinance as yf
        import math
        vix = yf.Ticker("^INDIAVIX")
        hist = vix.history(period="5d")
        if len(hist) < 2: return None
        
        current_vix = float(hist["Close"].iloc[-1])
        prev_close_vix = float(hist["Close"].iloc[-2])
        
        def calc_levels(v_price, v_vix):
            daily_move = v_price * (v_vix / 100) / math.sqrt(252)
            return {
                "vix": round(v_vix, 2),
                "r2": round(v_price + 2 * daily_move, 2),
                "r1": round(v_price + daily_move, 2),
                "s1": round(v_price - daily_move, 2),
                "s2": round(v_price - 2 * daily_move, 2),
            }
            
        return {
            "current": calc_levels(nifty_price, current_vix),
            "close": calc_levels(nifty_price, prev_close_vix)
        }
    except Exception as e:
        import traceback
        print("VIX error:", traceback.format_exc())
        return None

@cached(120)
def _india_vix_pair():
    """Return (current_vix, prev_close_vix) so VIX can be fetched in parallel."""
    try:
        import yfinance as yf
        hist = yf.Ticker("^INDIAVIX").history(period="5d")
        if len(hist) >= 2:
            return float(hist["Close"].iloc[-1]), float(hist["Close"].iloc[-2])
        if len(hist) == 1:
            v = float(hist["Close"].iloc[-1])
            return v, v
    except Exception:
        pass
    return None, None

def _vix_levels_from(nifty_price, cur_vix, prev_vix):
    """Compute the VIX-implied expected range from already-fetched VIX values."""
    import math
    if not nifty_price or cur_vix is None:
        return None
    def calc(v_price, v_vix):
        daily = v_price * (v_vix / 100) / math.sqrt(252)
        return {
            "vix": round(v_vix, 2),
            "r2": round(v_price + 2 * daily, 2), "r1": round(v_price + daily, 2),
            "s1": round(v_price - daily, 2),     "s2": round(v_price - 2 * daily, 2),
        }
    return {
        "current": calc(nifty_price, cur_vix),
        "close":   calc(nifty_price, prev_vix if prev_vix is not None else cur_vix),
    }

def _nifty_extra_metrics(chart):
    """Day move, RSI(14) and distance from the 200-DMA — all computed from the chart series."""
    out = {}
    try:
        closes = [r["close"] for r in chart.get("ohlcv", [])]
        if len(closes) >= 2 and closes[-2]:
            chg = closes[-1] - closes[-2]
            out["day_change"]     = round(chg, 2)
            out["day_change_pct"] = round(chg / closes[-2] * 100, 2)
        rsi = _rsi(closes, 14)
        if rsi is not None:
            out["rsi"] = rsi
        cp, d200 = chart.get("current_price"), chart.get("current_200dma")
        if cp and d200:
            out["pct_from_200dma"] = round((cp - d200) / d200 * 100, 2)
    except Exception:
        pass
    return out


def _nifty_session(chart):
    """Today's Nifty session (open / high / low / last) for the Gann levels, which are built
    from today's opening price. Angel One's exchange feed first (exact open from 9:15), else
    Yahoo's daily candle if it already has today's bar. None before the market opens."""
    from datetime import time as _dtime
    now = datetime.utcnow() + timedelta(hours=5, minutes=30)
    today = now.date()
    if today.weekday() >= 5 or now.time() < _dtime(9, 15):
        return None
    try:
        import angel
        if angel.configured():
            k = angel.spot_key("NIFTY")
            q = angel.quotes([k]).get(k) if k else None
            ok_day = True
            ft = ((q or {}).get("time") or "").strip()
            for fmt in ("%d-%b-%Y %H:%M:%S", "%d-%m-%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
                try:
                    ok_day = datetime.strptime(ft, fmt).date() == today
                    break
                except ValueError:
                    continue
            if q and q.get("open") and ok_day:
                return {"date": today.isoformat(), "open": round(q["open"], 2), "high": q.get("high"), "low": q.get("low"),
                        "ltp": q.get("ltp"), "source": "Angel One (NSE feed)"}
    except Exception as e:
        print(f"[Nifty] session open via Angel: {e}")
    bars = (chart or {}).get("ohlcv") or []
    if bars and bars[-1].get("date") == today.isoformat() and bars[-1].get("open"):
        b = bars[-1]
        return {"date": b["date"], "open": b["open"], "high": b["high"], "low": b["low"],
                "ltp": (chart or {}).get("current_price"), "source": "Yahoo Finance"}
    return None


@app.route("/api/nifty/oi-writers")
def api_oi_writers():
    """Calls vs puts written today near the money (ATM ± 2), weekly or monthly expiry."""
    import oi_writers
    oi_writers.ensure_started()
    which = request.args.get("expiry", "weekly")
    which = which if which in ("weekly", "monthly") else "weekly"
    try:
        width = max(1, min(5, int(request.args.get("width", 2))))
    except ValueError:
        width = 2
    try:
        return jsonify(oi_writers.view("NIFTY", which, width=width))
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"empty": True, "message": "Could not build the option-writers view: " + str(e)[:120]}), 200


@app.route("/api/radar/analyze")
def api_radar_analyze():
    """Options Strategy Radar: market view + ranked strategies for one F&O underlying."""
    import options_radar
    sym = (request.args.get("symbol") or "NIFTY").upper().strip()
    exp = (request.args.get("expiry") or "").strip() or None
    try:
        return jsonify(options_radar.get(sym, exp, force=request.args.get("force") == "1"))
    except options_radar.RadarError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": "Could not analyse %s: %s" % (sym, str(e)[:140])}), 500


@app.route("/api/radar/screener")
def api_radar_screener():
    """Options Strategy Radar across indices and liquid F&O stocks (refreshed in the background)."""
    import options_radar
    return jsonify(options_radar.screener(refresh=request.args.get("refresh") == "1"))


@app.route("/api/radar/symbols")
def api_radar_symbols():
    import angel
    try:
        return jsonify({"symbols": angel.underlyings()})
    except Exception as e:
        return jsonify({"symbols": ["NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY"], "error": str(e)[:100]})


@app.route("/api/nifty/oi-strikes")
def api_oi_strikes():
    """Open interest of each CE/PE strike near the money (ATM ± 2) over the last few sessions."""
    import oi_writers
    oi_writers.ensure_started()
    which = request.args.get("expiry", "weekly")
    which = which if which in ("weekly", "monthly") else "weekly"
    try:
        days = max(1, min(7, int(request.args.get("days", 4))))
    except ValueError:
        days = 4
    try:
        return jsonify(oi_writers.multi_view("NIFTY", which, days=days))
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"empty": True, "message": "Could not build the strike-wise OI view: " + str(e)[:120]}), 200


@app.route("/api/nifty")
def api_nifty():
    try:
        import concurrent.futures
        # All five sources are independent — fetch them at once instead of one-by-one.
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            f_chart = pool.submit(fetch_nifty_chart_data)
            f_vix   = pool.submit(_india_vix_pair)
            f_npcr  = pool.submit(fetch_pcr_data, "NIFTY")
            f_bpcr  = pool.submit(fetch_pcr_data, "BANKNIFTY")
            f_fii   = pool.submit(fetch_fii_derivative_stats)

            def safe(f, d):
                try:
                    return f.result()
                except Exception:
                    return d

            chart            = safe(f_chart, None)
            cur_vix, prv_vix = safe(f_vix, (None, None))
            nifty_pcr        = safe(f_npcr, None)
            bnf_pcr          = safe(f_bpcr, None)
            fii              = safe(f_fii, None)

        result = {}
        if chart:
            chart = dict(chart)                  # don't write into the cached copy
            chart.update(_nifty_extra_metrics(chart))
            try:
                chart["session"] = _nifty_session(chart)
            except Exception as e:
                print(f"[Nifty] session: {e}")
                chart["session"] = None
            result["chart"] = chart
            lv = _vix_levels_from(chart.get("current_price"), cur_vix, prv_vix)
            if lv:
                result["vix_levels"] = lv
        if nifty_pcr:
            result["nifty_pcr"] = nifty_pcr
        if bnf_pcr:
            result["banknifty_pcr"] = bnf_pcr
        if not fii:
            fii = fetch_fii_data()       # fallback only if the derivative feed was empty
        if fii:
            result["fii"] = fii

        if not result:
            return jsonify({"error": "Could not fetch any data from NSE. Check internet connection."}), 400

        result["timestamp"] = datetime.now().strftime("%d %b %Y  %H:%M:%S")
        return jsonify(result)

    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": str(e)}), 400


# ══════════════════════════════════════════════════════════════
#  CHARTINK BACKGROUND JOBS  (per-user; keep running across navigation)
#  Start a scan, navigate anywhere, come back — the page resumes the poll
#  and shows the saved result. One job per user per mode (single/compare).
#  Note: job state is in-process; a server restart clears an in-flight scan.
# ══════════════════════════════════════════════════════════════
_chartink_jobs = {}
_chartink_jobs_lock = _threading.Lock()


def _scanner_name_from_url(url):
    try:
        slug = [p for p in url.split("?")[0].split("/") if p][-1]
        return slug.replace("-", " ").title()
    except Exception:
        return "Scanner"


@app.route("/api/chartink/run", methods=["POST"])
def api_chartink_run():
    """Run one screener (single) or two (compare). Both screeners are fetched at the
    same time over the fast path and the result is returned IN THIS RESPONSE
    (status 'done'). Only if Chartink can't be read that way does it fall back to a
    background browser job (status 'started'; the page then polls)."""
    import chartink as _ck
    import concurrent.futures
    user = current_user()
    if not user:
        return jsonify({"error": "Please sign in first."}), 401
    body = request.get_json() or {}
    mode = (body.get("mode") or "").strip()
    if mode not in ("single", "compare"):
        return jsonify({"error": "mode must be 'single' or 'compare'"}), 400
    scope = user["email"]
    key = f"{scope}::{mode}"

    if mode == "single":
        url = _ck.normalize_url(body.get("url"))
        if not _ck.valid_url(url):
            return jsonify({"error": "Please paste a Chartink screener link like https://chartink.com/screener/your-scan"}), 400
        payload = {"url": url, "name": (body.get("name") or "").strip()[:80] or _scanner_name_from_url(url)}
        urls = [url]
        try:
            save_chartink_scanner(scope, url, payload["name"])
        except Exception as e:
            print(f"[Chartink] save scanner failed: {e}")
    else:
        url1, url2 = _ck.normalize_url(body.get("url1")), _ck.normalize_url(body.get("url2"))
        bad = [n for n, u in (("Screener 1", url1), ("Screener 2", url2)) if not _ck.valid_url(u)]
        if bad:
            return jsonify({"error": " and ".join(bad) + " must be a Chartink screener link like https://chartink.com/screener/your-scan"}), 400
        payload = {"url1": url1, "url2": url2,
                   "label1": (body.get("label1") or "").strip()[:60] or "Screener 1",
                   "label2": (body.get("label2") or "").strip()[:60] or "Screener 2"}
        urls = [url1, url2]
        for u, n in ((url1, payload["label1"]), (url2, payload["label2"])):
            try:
                save_chartink_scanner(scope, u, n if n.lower() not in ("screener 1", "screener 2")
                                      else _scanner_name_from_url(u))
            except Exception:
                pass

    with _chartink_jobs_lock:
        if _chartink_jobs.get(key, {}).get("status") == "running":
            return jsonify({"status": "running", "message": "A scan is already running for this section."})
        _chartink_jobs[key] = {"status": "running", "error": None,
                               "results": _chartink_jobs.get(key, {}).get("results")}

    def build(rows_by_url, took, path):
        if mode == "single":
            rows = rows_by_url[payload["url"]]
            res = {"mode": "single", "url": payload["url"], "name": payload["name"], "rows": rows,
                   "stocks": [r["symbol"] for r in rows], "count": len(rows)}
        else:
            res = _ck.compare(payload["url1"], payload["url2"], payload["label1"], payload["label2"],
                              rows_by_url[payload["url1"]], rows_by_url[payload["url2"]])
        res["timestamp"] = _ist_now().strftime("%d %b %Y  %H:%M:%S")
        res["took"] = round(took, 1)
        res["path"] = path
        return res

    # 1) fast path, both screeners at once, answered inline
    t0 = time.time()
    got, errs = {}, {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(urls)) as pool:
        futs = {pool.submit(_ck.run_fast, u): u for u in dict.fromkeys(urls)}
        for f in concurrent.futures.as_completed(futs):
            u = futs[f]
            try:
                got[u] = f.result()
            except Exception as e:
                errs[u] = str(e)
    if not errs:
        result = build(got, time.time() - t0, "fast")
        with _chartink_jobs_lock:
            _chartink_jobs[key] = {"status": "done", "error": None, "results": result}
        return jsonify({"status": "done", "results": result})

    # 2) fallback for the screener(s) the fast path couldn't read: background browser job
    print(f"[Chartink] fast path failed for {list(errs)}: {errs}; using browser fallback")

    def worker():
        try:
            for u in list(errs):
                rows, err = scrape_chartink_rich(u, 3)
                if err and not rows:
                    label = "Screener 1" if (mode == "compare" and u == payload.get("url1")) else \
                            "Screener 2" if mode == "compare" else "Scanner"
                    raise Exception(f"{label}: {err}")
                got[u] = rows
            result = build(got, time.time() - t0, "browser")
            with _chartink_jobs_lock:
                _chartink_jobs[key] = {"status": "done", "error": None, "results": result}
        except Exception as e:
            with _chartink_jobs_lock:
                prev = _chartink_jobs.get(key, {}).get("results")
                _chartink_jobs[key] = {"status": "error", "error": str(e), "results": prev}

    _threading.Thread(target=worker, daemon=True).start()
    return jsonify({"status": "started"})


@app.route("/api/chartink/status")
def api_chartink_status():
    user = current_user()
    if not user:
        return jsonify({"error": "Please sign in first."}), 401
    mode = (request.args.get("mode") or "").strip()
    job = _chartink_jobs.get(f"{user['email']}::{mode}")
    if not job:
        return jsonify({"status": "idle"})
    return jsonify({"status": job["status"], "error": job.get("error")})


@app.route("/api/chartink/results")
def api_chartink_results():
    user = current_user()
    if not user:
        return jsonify({"error": "Please sign in first."}), 401
    mode = (request.args.get("mode") or "").strip()
    job = _chartink_jobs.get(f"{user['email']}::{mode}")
    if not job or not job.get("results"):
        return jsonify({"empty": True})
    return jsonify(job["results"])


@app.route("/api/chartink/saved")
def api_chartink_saved():
    user = current_user()
    if not user:
        return jsonify({"error": "Please sign in first."}), 401
    # "shared": scanners saved by the admins, visible to every signed-in user.
    # "scanners": this user's own saved scanners (minus any already in the shared list).
    is_admin = _is_admin_email(user["email"])
    try:
        shared = get_chartink_scanners_by_users(ADMIN_EMAILS)
    except Exception as e:
        print(f"[Chartink] shared scanners failed: {e}")
        shared = []
    try:
        shared_urls = {s["url"] for s in shared}
        own = [s for s in get_chartink_scanners(user["email"]) if s.get("url") not in shared_urls]
        return jsonify({"shared": shared, "scanners": own, "is_admin": is_admin})
    except Exception as e:
        return jsonify({"shared": shared, "scanners": [], "is_admin": is_admin, "error": str(e)})


@app.route("/api/chartink/saved/delete", methods=["POST"])
def api_chartink_saved_delete():
    user = current_user()
    if not user:
        return jsonify({"error": "Please sign in first."}), 401
    url = ((request.get_json() or {}).get("url") or "").strip()
    if not url:
        return jsonify({"ok": True})
    try:
        shared_urls = {s["url"] for s in get_chartink_scanners_by_users(ADMIN_EMAILS)}
    except Exception:
        shared_urls = set()
    if url in shared_urls:
        if not _is_admin_email(user["email"]):
            return jsonify({"error": "This is a shared Market Wisdom scanner; only an admin can remove it."}), 403
        delete_chartink_scanner_for_users(ADMIN_EMAILS, url)     # removes it for everyone
        return jsonify({"ok": True, "removed_shared": True})
    delete_chartink_scanner(user["email"], url)
    return jsonify({"ok": True})


@app.route("/api/chartink", methods=["POST"])
def api_chartink():
    body   = request.get_json()
    url1   = body.get("url1","").strip()
    url2   = body.get("url2","").strip()
    label1 = body.get("label1","Screener 1")
    label2 = body.get("label2","Screener 2")

    if not url1 or not url2:
        return jsonify({"error": "Both URLs are required"}), 400

    # Fetch both screeners at once instead of one after the other.
    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(scrape_chartink, url1, 3)
        f2 = pool.submit(scrape_chartink, url2, 3)
        try:
            list1, err1 = f1.result()
        except Exception as e:
            list1, err1 = [], str(e)
        try:
            list2, err2 = f2.result()
        except Exception as e:
            list2, err2 = [], str(e)

    if err1: return jsonify({"error": f"Screener 1 error: {err1}"}), 400
    if err2: return jsonify({"error": f"Screener 2 error: {err2}"}), 400

    set1   = set(list1)
    set2   = set(list2)
    common = sorted(set1 & set2)

    return jsonify({
        "list1":        sorted(list1),
        "list2":        sorted(list2),
        "common":       common,
        "only_in_1":    sorted(set1 - set2),
        "only_in_2":    sorted(set2 - set1),
        "count1":       len(list1),
        "count2":       len(list2),
        "common_count": len(common),
    })

from nse_api import get_option_chain
@app.route("/api/nse/option_chain")
def api_nse_option_chain():
    symbol = request.args.get("symbol", "NIFTY")
    if _nse_blocked():
        return jsonify({"error": "NSE's website isn't answering our server right now. Please try again in a few minutes."}), 400
    data = get_option_chain(symbol)
    if "error" in data:
        return jsonify(data), 400
    return jsonify(data)


from screener import run_screener
from database import save_screener_results, get_screener_results
import threading


@app.route("/api/hidden_gems/deepdive", methods=["POST"])
def api_hidden_gems_deepdive():
    """On-demand institutional-style AI breakdown for ONE gem, grounded strictly
    in the live numbers we pass in (so Gemini reasons, it does not invent data)."""
    user = current_user()
    if not user:
        return jsonify({"error": "Please sign in first."}), 401
    body = request.get_json() or {}
    sym = (body.get("ticker") or "").strip().upper()
    if not sym:
        return jsonify({"error": "ticker required"}), 400
    if not GEMINI_API_KEY:
        return jsonify({"error": "AI analysis is not configured on the server."}), 501

    # Only trust numbers the client got from our own scan result.
    def g(k):
        v = body.get(k)
        return v if v is not None else "n/a"
    facts = (
        f"Stock: {sym}\n"
        f"Setups detected: {', '.join(body.get('setups') or []) or 'n/a'}\n"
        f"Price: Rs {g('price')}\n"
        f"Wonder Score: {g('wonder_score')} (technical {g('tech_score')} + fundamental {g('fund_score')})\n"
        f"Daily RSI: {g('rsi_d')}, Weekly RSI: {g('rsi_w')}\n"
        f"Relative strength vs Nifty (6m): {g('rs_6m')}%\n"
        f"Distance below 52-week high: {g('dist_52wh')}%\n"
        f"Recent volume surge (10d vs 50d): {g('vol_surge')}x\n"
        f"MACD bullish: {g('macd_bull')}, Golden stack (50>200 DMA): {g('golden_stack')}\n"
        f"ROE: {g('roe')}%, ROCE: {g('roce')}%, Sales growth: {g('sales_g')}%, "
        f"Profit growth: {g('profit_g')}%, P/E: {g('pe')}, Market cap: Rs {g('mcap')} Cr\n"
    )
    prompt = (
        "You are a senior portfolio strategist at a top institutional desk writing a crisp "
        "internal note on an Indian stock flagged by a 'hidden gems' momentum+quality scan. "
        "Use ONLY the verified figures below — do NOT invent any numbers, price targets, or "
        "financials not given. If something is 'n/a', say it's not available.\n\n"
        f"{facts}\n"
        "Write a tight institutional note with these sections (plain text, no markdown headers, "
        "use short labelled lines):\n"
        "1. THE SETUP — in 2-3 sentences, what pattern this is and why it can precede a big move.\n"
        "2. WHAT'S WORKING — the strongest 2-3 signals from the data.\n"
        "3. THE RISKS — the 2-3 things that could invalidate it (be honest).\n"
        "4. WHAT TO WATCH — the specific trigger/level a trader should confirm before acting.\n"
        "End with one line: 'Not investment advice — do your own research.' "
        "Keep it under 220 words. Plain text only."
    )

    try:
        from google import genai
        from google.genai import types
        client = genai.Client(api_key=GEMINI_API_KEY)
        MODELS = ["gemini-3.1-flash-lite-preview", "gemini-3-flash-preview",
                  "gemini-flash-latest", "gemini-pro-latest"]
        for model in MODELS:
            try:
                resp = client.models.generate_content(
                    model=model, contents=prompt,
                    config=types.GenerateContentConfig(temperature=0.3, max_output_tokens=1200),
                )
                text = ""
                try: text = resp.text or ""
                except Exception: pass
                if not text:
                    try:
                        for cand in resp.candidates:
                            for part in cand.content.parts:
                                if getattr(part, "text", None): text += part.text
                    except Exception: pass
                if text:
                    return jsonify({"ok": True, "analysis": text.strip()})
            except Exception:
                continue
        return jsonify({"error": "AI could not generate an analysis right now."}), 200
    except ImportError:
        return jsonify({"error": "google-genai not installed."}), 501


# In-memory state for background scans
_screener_state = {}  # { "india": {"status": "running"/"done"/"error", "error": "..."} }
_screener_lock = threading.Lock()


def _run_screener_background(market):
    """Run the screener in a background thread and save results to DB."""
    try:
        data = run_screener(market)
        save_screener_results(market, data)
        with _screener_lock:
            _screener_state[market] = {"status": "done"}
        print(f"[Screener] Background scan for {market} completed and saved.")
    except Exception as e:
        import traceback
        print(f"[Screener] Background scan error: {traceback.format_exc()}")
        with _screener_lock:
            _screener_state[market] = {"status": "error", "error": str(e)}


@app.route("/api/screener/start", methods=["POST"])
def api_screener_start():
    """Start a background scan. Returns immediately."""
    market = request.args.get("market", "india").lower()
    if market not in ("india", "us", "india_next500", "india_master", "india_smallmid_master", "india_microcap", "india_hidden_gems", "india_wyckoff", "india_multibagger"):
        return jsonify({"error": "Invalid market."}), 400

    with _screener_lock:
        current = _screener_state.get(market, {})
        if current.get("status") == "running":
            return jsonify({"status": "already_running", "message": "A scan is already in progress."})

        _screener_state[market] = {"status": "running"}

    t = threading.Thread(target=_run_screener_background, args=(market,), daemon=True)
    t.start()

    return jsonify({"status": "started", "message": f"Scan started for {market}."})


@app.route("/api/screener/status")
def api_screener_status():
    """Check if a background scan is running or done."""
    market = request.args.get("market", "india").lower()
    with _screener_lock:
        state = _screener_state.get(market, {"status": "idle"})
    return jsonify(state)


@app.route("/api/screener/results")
def api_screener_results():
    """Get last saved results from the database."""
    market = request.args.get("market", "india").lower()
    if market not in ("india", "us", "india_next500", "india_master", "india_smallmid_master", "india_microcap", "india_hidden_gems", "india_wyckoff", "india_multibagger"):
        return jsonify({"error": "Invalid market."}), 400

    data, updated_at = get_screener_results(market)
    if data is None:
        return jsonify({"empty": True, "message": "No previous scan results found. Click 'Scan Now' to run your first scan."})

    data["timestamp"] = updated_at
    data["empty"] = False
    return jsonify(data)


def _scanner_run_blocking(market):
    """Used by the 8 AM auto-run: run one scanner to the end (or wait for a scan someone already started)."""
    with _screener_lock:
        busy = _screener_state.get(market, {}).get("status") == "running"
        if not busy:
            _screener_state[market] = {"status": "running", "by": "auto"}
    if busy:
        for _ in range(60 * 60 // 10):               # someone else's scan of the same market: wait for it
            time.sleep(10)
            with _screener_lock:
                st = _screener_state.get(market, {})
            if st.get("status") != "running":
                return st.get("status") == "done", st.get("error") or "finished (started by a user)"
        return False, "an earlier scan is still running after 1 hour"
    _run_screener_background(market)
    with _screener_lock:
        st = _screener_state.get(market, {})
    return st.get("status") == "done", st.get("error") or ""


@app.route("/api/scanners/auto")
def api_scanners_auto_status():
    """Admin: what the 8 AM auto-run did (per scanner: ok/failed, seconds taken)."""
    u, err = _require_admin()
    if err:
        return err
    import scanner_auto
    return jsonify(scanner_auto.status())


@app.route("/api/scanners/auto/run", methods=["POST"])
def api_scanners_auto_run():
    """Admin: run every scanner now, one after another (same as the 8 AM run)."""
    u, err = _require_admin()
    if err:
        return err
    import scanner_auto
    scanner_auto.ensure_started(_scanner_run_blocking)
    if scanner_auto.status()["running"]:
        return jsonify({"status": "already_running"})
    threading.Thread(target=scanner_auto.run_all, kwargs={"who": u.get("email", "admin")}, daemon=True,
                     name="scanner-auto-now").start()
    return jsonify({"status": "started"})


# ── Corporate Action New Orders (BSE "Award of Order / Receipt of Order") ──
from orders import get_orders_view, get_feed_view, get_raw_view, resolve_pdf_url as _orders_pdf_url


@app.route("/api/corp")
def api_corp():
    """Corporate Actions tabs: feed = orders | meets | press (BSE Company Update
    sub-categories, Equity segment, last 3 filing days + PDF key points + scores)."""
    try:
        feed = (request.args.get("feed") or "orders").lower()
        force = request.args.get("refresh") == "1"
        if (request.args.get("mode") or "raw").lower() == "full":     # analysis view (kept for later)
            return jsonify(get_feed_view(feed, force=force))
        return jsonify(get_raw_view(feed, force=force))               # BSE records as listed on bseindia.com
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": f"Corporate actions feed failed: {e}", "days": [], "watch": [], "stats": {}}), 500


@app.route("/api/corp/ingest", methods=["POST"])
def api_corp_ingest():
    """Admin-only: rows the admin's browser fetched from BSE (BSE blocks our cloud
    server, not people's browsers). Validated + saved so every visitor sees them."""
    _, err = _require_admin()
    if err: return err
    try:
        from orders import ingest_browser_rows
        body = request.get_json(silent=True) or {}
        return jsonify(ingest_browser_rows((body.get("feed") or "orders").lower(), body.get("rows") or []))
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": f"Could not save: {e}"}), 500


@app.route("/api/orders")
def api_orders():
    """Last 3 filing-days of BSE order announcements + breakout analytics.
    Answers from the saved store immediately; refreshes/enriches in the background."""
    try:
        return jsonify(get_orders_view(force=request.args.get("refresh") == "1"))
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": f"Orders feed failed: {e}", "days": [], "watch": [], "stats": {}}), 500


@app.route("/api/orders/pdf")
@app.route("/api/corp/pdf")
def api_orders_pdf():
    """Redirect to the BSE attachment (it moves from AttachLive to AttachHis over time)."""
    from flask import redirect
    url = _orders_pdf_url(request.args.get("f", ""))
    if not url:
        return jsonify({"error": "Invalid attachment name."}), 400
    return redirect(url, code=302)


@app.route("/api/market-mood")
def api_market_mood():
    """Is this a market to buy stocks in? (trend, VIX, breadth, 52-week highs/lows)"""
    import market_regime, eod
    eod.ensure_started()
    try:
        return jsonify(market_regime.get())
    except Exception as e:
        return jsonify({"ready": False, "message": "Market mood unavailable: " + str(e)[:100]})


@app.route("/api/track-record")
def api_track_record():
    """Admin: how each scanner's picks actually did (1/3/5/10 days, vs Nifty)."""
    u, err = _require_admin()
    if err:
        return err
    import track_record
    src = request.args.get("source")
    if src:
        return jsonify(track_record.recent(src))
    return jsonify(track_record.summary())


@app.route("/api/track-record/evaluate", methods=["POST"])
def api_track_record_eval():
    u, err = _require_admin()
    if err:
        return err
    import track_record
    try:
        return jsonify(track_record.evaluate())
    except Exception as e:
        return jsonify({"error": "Scoring failed: " + str(e)[:140]}), 500


@app.route("/api/swing")
def api_swing():
    """Admin: swing-trade picks with entry/stop/target and historical odds; sectors, events, F&O, delivery."""
    u, err = _require_admin()
    if err:
        return err
    import swing, eod, threading
    eod.ensure_started()
    d = swing.get()
    data = eod.get(wait=False)
    latest = ((data or {}).get("index", {}).get("NIFTY") or {}).get("d", [None])[-1] if data else None
    building = False
    if (not d or (latest and d.get("session") != latest)) and not getattr(api_swing, "_busy", False):
        def run():
            api_swing._busy = True
            try:
                swing.build()
            except Exception as e:
                print(f"[Swing] build: {e}")
                try:
                    import jobs
                    jobs.beat("swing", False, str(e)[:200])
                except Exception:
                    pass
            finally:
                api_swing._busy = False
        threading.Thread(target=run, daemon=True, name="swing-build").start()
        building = True
    out = dict(d or {"picks": [], "empty": True})
    out["building"] = building or getattr(api_swing, "_busy", False)
    return jsonify(out)


@app.route("/api/health")
def api_health():
    """Admin: every background job — last success, errors, overdue."""
    u, err = _require_admin()
    if err:
        return err
    import jobs
    return jsonify(jobs.status())


@app.route("/api/health/test-telegram", methods=["POST"])
def api_health_tg():
    u, err = _require_admin()
    if err:
        return err
    import telegram_push
    target = (request.get_json(silent=True) or {}).get("target") or "admin"
    if target == "global":
        if not telegram_push.configured("channel"):
            return jsonify({"ok": False, "message": "Channel isn't set up: add TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID in Azure."})
        import global_snapshot
        try:
            ok = global_snapshot.post()
        except Exception as e:
            return jsonify({"ok": False, "message": "Couldn't build the snapshot: " + str(e)[:120]})
        return jsonify({"ok": ok, "message": "Global snapshot posted — check the channel." if ok else "Telegram refused the post."})
    if target == "channel":
        if not telegram_push.configured("channel"):
            return jsonify({"ok": False, "message": "Channel isn't set up: add TELEGRAM_BOT_TOKEN and TELEGRAM_CHANNEL_ID in Azure."})
        ok = telegram_push._send(os.environ.get("TELEGRAM_CHANNEL_ID", "").strip(), "✅ Market Wisdom — channel posting is working.")
        return jsonify({"ok": ok, "message": "Posted — check the channel." if ok else
                        "Telegram refused: make the bot an admin of the channel (with 'Post Messages') and check the channel id."})
    if not telegram_push.configured("admin"):
        return jsonify({"ok": False, "message": "Telegram isn't set up: add TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_CHAT_ID in Azure."})
    ok = telegram_push._send(os.environ.get("TELEGRAM_ADMIN_CHAT_ID", "").strip(), "✅ Market Wisdom test message — alerts are working.")
    return jsonify({"ok": ok, "message": "Sent — check Telegram." if ok else
                    "Telegram refused: press START in your bot's chat first, then check the token and your chat id."})


@app.route("/api/stock-of-the-day")
def api_stock_of_the_day():
    """Stocks found by the most scanners (built at 9 AM, shown until 11 PM). Open to everyone, like
    Stock Overview; only rebuilding the list is for admins."""
    rebuild = request.args.get("rebuild") == "1"
    if rebuild:
        u, err = _require_admin()
        if err:
            return err
    import stock_of_day
    stock_of_day.ensure_started()
    try:
        if rebuild:
            stock_of_day.build()
        return jsonify(stock_of_day.view())
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"show": False, "message": "Could not build Stock of the Day: " + str(e)[:120]}), 200


@app.route("/api/ipo", methods=["GET"])
def api_ipo():
    """IPO Watch: open / upcoming / about-to-list IPOs with grey market premium (public)."""
    import ipo
    ipo.init(nse_get=get_nse_data)
    try:
        return jsonify(ipo.get_view())
    except Exception as e:
        return jsonify({"error": "Could not load IPOs: " + str(e)[:120]}), 500


@app.route("/api/ipo/refresh", methods=["POST"])
def api_ipo_refresh():
    """Admin: fetch every source now and show what each returned (for checking the feeds)."""
    u, err = _require_admin()
    if err:
        return err
    import ipo
    ipo.init(nse_get=get_nse_data)
    try:
        store = ipo.refresh(force_ai=bool((request.get_json(silent=True) or {}).get("ai")))
        out = ipo.view(store)
        out["sources_detail"] = store.get("sources")
        return jsonify(out)
    except Exception as e:
        return jsonify({"error": "Refresh failed: " + str(e)[:160]}), 500


@app.route("/api/auto-sales", methods=["GET"])
def api_auto_sales():
    """Monthly sales tracker (?seg=pv cars, default · ?seg=2w two-wheelers): last 4 months by maker + NSE sales filings."""
    import auto_sales
    try:
        return jsonify(auto_sales.build_view(seg=request.args.get("seg")))
    except Exception as e:
        return jsonify({"error": "Could not build car sales: " + str(e)[:120]}), 500


@app.route("/api/auto-sales", methods=["POST"])
def api_auto_sales_save():
    """Admin: add/replace one month ({month, rows, sources, industry, industry_ly}) or {month, delete: true}."""
    u, err = _require_admin()
    if err:
        return err
    import auto_sales
    body = request.get_json(silent=True) or {}
    seg = auto_sales.segment_key(body.get("seg") or request.args.get("seg"))
    try:
        if body.get("delete"):
            auto_sales.delete_month(body.get("month"), user=u.get("email"), seg=seg)
        else:
            auto_sales.save_month(body.get("month"), body.get("rows"), body.get("sources"),
                                  body.get("industry"), body.get("industry_ly"), user=u.get("email"), seg=seg)
    except ValueError as e:
        return jsonify({"error": str(e)}), 400
    except Exception as e:
        return jsonify({"error": "Could not save: " + str(e)[:120]}), 500
    return jsonify(auto_sales.build_view(seg=seg))


@app.route("/api/auto-sales/collect", methods=["POST"])
def api_auto_sales_collect():
    """Admin: look for the newest month's numbers now (runs in the background, ~1 min)."""
    u, err = _require_admin()
    if err:
        return err
    import auto_sales, auto_sales_collect
    if not auto_sales.auto_enabled():
        return jsonify({"error": "Automatic collection needs GEMINI_API_KEY on the server."}), 400
    seg = auto_sales.segment_key((request.get_json(silent=True) or {}).get("seg") or request.args.get("seg"))
    threading.Thread(target=auto_sales_collect.collect, args=(seg,), daemon=True, name="auto-sales-now").start()
    return jsonify({"ok": True, "started": True})


@app.route("/api/results/nifty50")
def api_results_nifty50():
    """Nifty50 Result Analyzer: last 4 quarters for every Nifty 50 company.
    Answers from the saved copy at once; refreshes in the background when stale."""
    try:
        from results import get_view as _results_view
        return jsonify(_results_view(force=request.args.get("refresh") == "1"))
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": f"Results page failed: {e}", "companies": [], "cols": []}), 500


@app.route("/api/results/company")
def api_results_company():
    """Re-fetch one Nifty 50 company now (e.g. it announced results an hour ago)."""
    import re as _re
    sym = (request.args.get("sym") or "").upper().strip()
    if not _re.fullmatch(r"[A-Z0-9&\-]{1,20}", sym):
        return jsonify({"error": "Invalid symbol."}), 400
    try:
        from results import refresh_company as _results_refresh
        return jsonify(_results_refresh(sym))
    except ValueError as e:
        return jsonify({"error": str(e)}), 404
    except Exception as e:
        return jsonify({"error": str(e)}), 502


@app.route("/api/results/lookup")
def api_results_lookup():
    """Result Analyzer search box: any company by name, NSE symbol or BSE code."""
    import re as _re
    q = (request.args.get("q") or "").strip()
    refresh = request.args.get("refresh") == "1"
    if not q:
        return jsonify({"error": "Type a company name or NSE symbol."}), 400
    if len(q) > 60:
        return jsonify({"error": "That name is too long."}), 400
    try:
        from results import lookup_company as _results_lookup
        tried = []
        qu = q.upper().replace(".NS", "").replace(".BO", "").strip()
        if _re.fullmatch(r"[A-Z0-9&\-]{1,20}", qu):          # looks like a symbol: try it directly
            tried.append(qu)
            rec = _results_lookup(qu, refresh)
            if rec:
                return jsonify(rec)
        for resolver in (resolve_ticker_screener, resolve_ticker_gemini):
            try:
                sym = (resolver(q) or "").upper().strip()
            except Exception:
                sym = ""
            if sym and sym not in tried and _re.fullmatch(r"[A-Z0-9&\-]{1,20}", sym):
                tried.append(sym)
                rec = _results_lookup(sym, refresh)
                if rec:
                    return jsonify(rec)
        return jsonify({"error": f"Couldn't find quarterly results for '{q}'. Try the exact NSE symbol "
                                 f"(e.g. DIXON, WHEELS) or the full company name."}), 404
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": f"Lookup failed: {e}"}), 500


@cached(900)                 # 15 min per symbol — results only change after new data
def _mb_check_symbol(symbol):
    from multibagger import analyze_stock_v2          # 115-point model, same engine as the scan
    return analyze_stock_v2(symbol)


@app.route("/api/multibagger/check")
def api_multibagger_check():
    """Run the Multibagger Early Signal check on ONE stock the user types.
    Accepts an NSE symbol (WHEELS), a BSE code (532xxx) or a company name
    ("wheels india"); names are resolved via Screener.in search, then Gemini."""
    import re as _re
    q = (request.args.get("q") or "").strip()
    if not q:
        return jsonify({"error": "Type a stock name or NSE symbol."}), 400
    if len(q) > 60:
        return jsonify({"error": "That name is too long."}), 400
    try:
        tried = []
        qu = q.upper().replace(".NS", "").replace(".BO", "").strip()
        if _re.fullmatch(r"[A-Z0-9&\-]{1,20}", qu):
            tried.append(qu)
            res = _mb_check_symbol(qu)
            if res:
                return jsonify(res)
        for resolver in (resolve_ticker_screener, resolve_ticker_gemini):
            try:
                sym = (resolver(q) or "").upper().strip()
            except Exception:
                sym = ""
            if sym and sym not in tried:
                tried.append(sym)
                res = _mb_check_symbol(sym)
                if res:
                    return jsonify(res)
        return jsonify({"error": f"Couldn't find price data for '{q}'. Try the exact NSE symbol "
                                 f"(e.g. WHEELS, SPECTRUM)."}), 404
    except Exception as e:
        import traceback
        print(traceback.format_exc())
        return jsonify({"error": f"Check failed: {e}"}), 500


from flask import send_from_directory

def fetch_telegram_messages(channel_name="marketwisdom_official"):
    """Scrapes the public preview page of a Telegram channel."""
    url = f"https://t.me/s/{channel_name}"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    
    try:
        res = cffi_requests.get(url, headers=headers, impersonate="chrome110", timeout=10, verify=False)
        if res.status_code != 200:
            return {"error": f"Failed to fetch Telegram channel (Status {res.status_code})"}
            
        soup = BeautifulSoup(res.content, "html.parser")
        messages = []
        
        # Telegram preview page uses 'tgme_widget_message' class for each post
        post_elements = soup.find_all("div", class_="tgme_widget_message")
        
        for post in post_elements:
            # Extract text
            text_el = post.find("div", class_="tgme_widget_message_text")
            # Convert <br> to newlines for better JSON formatting
            if text_el:
                for br in text_el.find_all("br"):
                    br.replace_with("\\n")
                text = text_el.get_text().replace("\\n", "\n").strip()
            else:
                text = ""
                
            # Extract timestamp
            time_el = post.find("time")
            timestamp = time_el.get("datetime") if time_el else ""
            
            # Extract post link
            link_el = post.find("a", class_="tgme_widget_message_date")
            link = link_el.get("href") if link_el else ""
            
            # Skip empty messages without text
            if not text:
                continue
                
            messages.append({
                "text": text,
                "timestamp": timestamp,
                "link": link
            })
            
        # Return the last 20 messages in reverse chronological order (newest first)
        messages.reverse()
        return {
            "channel": channel_name,
            "messages": messages[:20],
            "fetch_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        }
    except Exception as e:
        return {"error": str(e)}

@app.route("/api/telegram_feed")
def api_telegram_feed():
    # Use the public channel provided by the user
    return jsonify(_telegram_feed_data("marketwisdom_official"))

# ══════════════════════════════════════════════════════════════
#  REITs / InvITs  — list, live quotes, announcements & dividend ex-dates
#  Small, stable universe of exchange-listed trusts. Price via NSE quote API
#  (yfinance fallback); dividend/ex-date via NSE corporate-actions (yfinance
#  dividend history fallback). Drives the app-wide ex-date alert system.
# ══════════════════════════════════════════════════════════════
REITS_INVITS = [
    # (NSE symbol, display name, type, yahoo ticker)
    # India has only 4 listed REITs — this REIT set is complete.
    ("EMBASSY",   "Embassy Office Parks REIT",          "REIT",  "EMBASSY.NS"),
    ("MINDSPACE", "Mindspace Business Parks REIT",       "REIT",  "MINDSPACE.NS"),
    ("BIRET",     "Brookfield India Real Estate Trust",  "REIT",  "BIRET.NS"),
    ("NXST",      "Nexus Select Trust",                  "REIT",  "NXST.NS"),
    ("INDIGRID",  "India Grid Trust (IndiGrid)",         "InvIT", "INDIGRID.NS"),
    ("PGINVIT",   "PowerGrid Infrastructure InvIT",      "InvIT", "PGINVIT.NS"),
    ("IRBINVIT",  "IRB InvIT Fund",                      "InvIT", "IRBINVIT.NS"),
]


def _nse_corp_actions(symbol):
    """Dividend corporate actions for a symbol from NSE. Returns list of
    {purpose, ex_date(ISO), record_date, amount} or []."""
    import re
    try:
        data = get_nse_data(f"/api/corporates-corporateActions?index=equities&symbol={symbol}")
        if not isinstance(data, list):
            data = (data or {}).get("data") if isinstance(data, dict) else None
        out = []
        for row in (data or []):
            subject = (row.get("subject") or row.get("purpose") or "")
            if "divid" not in subject.lower():
                continue
            exd = row.get("exDate") or row.get("ex_date") or ""
            iso = _to_iso_date(exd)
            amt = None
            m = re.search(r'(?:rs\.?|₹)\s*([\d.]+)', subject.lower())
            if m:
                try: amt = float(m.group(1))
                except Exception: amt = None
            out.append({"purpose": subject.strip(), "ex_date": iso,
                        "ex_date_raw": exd, "record_date": row.get("recDate", ""),
                        "amount": amt})
        return out
    except Exception:
        return []


def _to_iso_date(s):
    """Parse NSE date formats (e.g. '03-Oct-2026') to 'YYYY-MM-DD', else ''."""
    if not s:
        return ""
    for fmt in ("%d-%b-%Y", "%d-%b-%Y %H:%M:%S", "%Y-%m-%d", "%d-%m-%Y"):
        try:
            return datetime.strptime(str(s).strip(), fmt).strftime("%Y-%m-%d")
        except Exception:
            continue
    return ""


def _yf_dividends(yticker, n=6):
    """Past distributions (newest first) from Yahoo, plus Yahoo's upcoming ex-date if it has one.
    Yahoo adds a payout only on its ex-date, so this is the history, not the early warning."""
    out = []
    try:
        import yfinance as yf
        t = yf.Ticker(yticker)
        divs = t.dividends
        if divs is not None and len(divs):
            for ts, amt in list(divs.items())[-n:][::-1]:
                try:
                    a = round(float(amt), 3)
                except Exception:
                    a = None
                out.append({"purpose": "Distribution (Yahoo)", "ex_date": ts.strftime("%Y-%m-%d"),
                            "ex_date_raw": ts.strftime("%Y-%m-%d"), "record_date": "",
                            "amount": a if a == a else None, "source": "Yahoo"})
        try:
            cal = t.calendar or {}
            exd = cal.get("Ex-Dividend Date") if isinstance(cal, dict) else None
            if exd:
                iso = exd.isoformat()[:10] if hasattr(exd, "isoformat") else str(exd)[:10]
                if iso >= date.today().isoformat() and all(d["ex_date"] != iso for d in out):
                    out.insert(0, {"purpose": "Upcoming (Yahoo)", "ex_date": iso, "ex_date_raw": iso,
                                   "record_date": "", "amount": None, "source": "Yahoo"})
        except Exception:
            pass
    except Exception:
        pass
    return out


def _merge_dividends(nse_dists, others):
    """NSE filings win; drop another source's entry within 3 days of an NSE one (same payout)."""
    merged = [dict(d, purpose="Distribution (NSE filing)" if d.get("source") == "NSE filing" else "Distribution (NSE)")
              for d in nse_dists]
    for o in others:
        od = date.fromisoformat(o["ex_date"])
        dup = next((m for m in merged if abs((date.fromisoformat(m["ex_date"]) - od).days) <= 3), None)
        if dup:
            if dup.get("amount") is None and o.get("amount") is not None:
                dup["amount"] = o["amount"]
            continue
        merged.append(o)
    merged.sort(key=lambda d: d["ex_date"], reverse=True)
    return merged


@cached(600)           # REIT/InvIT board: 10 min (NSE filings are read every 5 min)
def fetch_reits_invits():
    import concurrent.futures
    import nse_feeds, reit_feed
    today = date.today()
    nse_store = nse_feeds._load()

    def one(item):
        sym, name, kind, yt = item
        row = {"symbol": sym, "name": name, "type": kind,
               "price": None, "change_pct": None, "yield": None,
               "dividends": [], "next_ex_date": None, "next_amount": None}
        # price
        try:
            p, hi, lo = fetch_quote_nse(sym)
            if p: row["price"] = round(float(p), 2)
        except Exception:
            pass
        if row["price"] is None:
            try:
                import yfinance as yf
                closes = yf.Ticker(yt).history(period="5d")["Close"].dropna()   # Yahoo leaves blank (NaN) rows
                if len(closes):
                    row["price"] = round(float(closes.iloc[-1]), 2)
                    if len(closes) > 1:
                        prev = float(closes.iloc[-2])
                        if prev:
                            row["change_pct"] = round((row["price"] - prev) / prev * 100, 2)
            except Exception:
                pass
        # dividends / ex-dates: the trust's own NSE filings (days ahead) + NSE API (if reachable) + Yahoo history
        nv = reit_feed.view(sym, nse_store, today)
        nse_d = [dict(d, ex_date_raw=d["ex_date"]) for d in nv["dists"]]
        api_d = [dict(d, source="NSE") for d in _nse_corp_actions(sym) if d.get("ex_date")]
        divs = _merge_dividends(nse_d + [d for d in api_d if not any(d["ex_date"] == x["ex_date"] for x in nse_d)],
                                _yf_dividends(yt))
        row["dividends"] = divs[:6]
        t_iso = today.isoformat()
        upcoming = sorted((d for d in divs if d["ex_date"] >= t_iso), key=lambda d: d["ex_date"])
        if upcoming:
            nx = upcoming[0]
            row.update(next_ex_date=nx["ex_date"], next_amount=nx.get("amount"),
                       next_record_date=nx.get("record_date") or nx["ex_date"],
                       next_buy_by=reit_feed.buy_by(nx["ex_date"]), next_announced=nx.get("announced"),
                       next_link=nx.get("link"), next_source=nx.get("source"))
        past = [d for d in divs if d["ex_date"] < t_iso]
        if past:
            row["prev_ex_date"], row["prev_amount"] = past[0]["ex_date"], past[0].get("amount")
        row["next_meeting"] = nv["meeting"]
        row["filings"] = nv["filings"]
        return row

    rows = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=7) as ex:
        rows = list(ex.map(one, REITS_INVITS))
    st = nse_feeds.status(nse_store)
    return {"funds": rows, "timestamp": datetime.now().strftime("%d %b %Y  %H:%M"),
            "nse_updated_at": st.get("updated_at"), "nse_error": st.get("error") or nse_store.get("reit_error")}


def _active_dividend_alerts():
    """All REIT/InvIT dividends whose ex-date is today or in the future.
    Each becomes an alert the user must Read/Snooze. alert_id = SYMBOL:EXDATE."""
    data = fetch_reits_invits()
    today = date.today().isoformat()
    alerts = []
    import reit_feed
    for f in data.get("funds", []):
        for d in f.get("dividends", []):
            exd = d.get("ex_date")
            if exd and exd >= today:                 # from the day it's announced through the ex-date day
                alerts.append({
                    "alert_id": f"{f['symbol']}:{exd}",
                    "symbol": f["symbol"], "name": f["name"], "type": f["type"],
                    "ex_date": exd, "record_date": d.get("record_date", ""),
                    "amount": d.get("amount"), "purpose": d.get("purpose", "Dividend"),
                    "buy_by": reit_feed.buy_by(exd), "announced": d.get("announced"),
                })
    return alerts


@app.route("/api/reits_invits")
def api_reits_invits():
    try:
        return jsonify(fetch_reits_invits())
    except Exception as e:
        return jsonify({"funds": [], "error": str(e)}), 200


@app.route("/api/alerts/active")
def api_alerts_active():
    """Ex-date alerts this signed-in user should currently see — excludes ones
    read today or currently snoozed. (Signed-in users only, per-account.)"""
    user = current_user()
    if not user:
        return jsonify({"alerts": []})          # logged-out: no alerts
    from database import get_alert_actions
    today = date.today().isoformat()
    now = datetime.now()
    try:
        actions = get_alert_actions(user["email"])
    except Exception:
        actions = {}
    out = []
    for a in _active_dividend_alerts():
        act = actions.get(a["alert_id"])
        if act:
            # Read today → hide for the rest of today (reappears tomorrow if ex-date not passed)
            if act.get("action") == "read" and act.get("acted_date") == today:
                continue
            # Snoozed and still within the snooze window → hide
            if act.get("action") == "snooze" and act.get("snooze_until"):
                try:
                    if now < datetime.strptime(act["snooze_until"], "%Y-%m-%d %H:%M:%S"):
                        continue
                except Exception:
                    pass
        out.append(a)
    return jsonify({"alerts": out})


@app.route("/api/alerts/action", methods=["POST"])
def api_alerts_action():
    user = current_user()
    if not user:
        return jsonify({"error": "Please sign in first."}), 401
    body = request.get_json() or {}
    alert_id = (body.get("alert_id") or "").strip()
    action = (body.get("action") or "").strip()
    if not alert_id or action not in ("read", "snooze"):
        return jsonify({"error": "alert_id and action(read|snooze) required"}), 400
    from database import record_alert_action
    today = date.today().isoformat()
    snooze_until = None
    if action == "snooze":
        snooze_until = (datetime.now() + timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")
    try:
        record_alert_action(user["email"], alert_id, action, today, snooze_until)
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    return jsonify({"ok": True, "snooze_until": snooze_until})


# ── Nifty SD2 intraday short strangle (bottom of the Nifty Analysis page) ──
@app.route("/api/nifty/sd2")
def api_nifty_sd2():
    if not current_user():
        return jsonify({"error": "Please sign in first."}), 401
    import sd2
    try:
        return jsonify(sd2.view())
    except Exception as e:
        return jsonify({"error": str(e)[:200]}), 200


# ── Gyaan levels (Gann Square of 9 from Nifty's open) → Telegram at 9:16 AM ──
@app.route("/api/health/post-gann", methods=["POST"])
def api_post_gann():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import gann_levels
    try:
        ok, msg = gann_levels.post()
        return jsonify({"ok": ok, "message": msg})
    except Exception as e:
        return jsonify({"ok": False, "message": str(e)[:160]})


try:
    import gann_levels as _gann
    _gann.ensure_started()
except Exception as _e:
    print(f"[Gyaan] start: {_e}")


# ── Market Brain (machine learning on our own data; admins only for now) ──
@app.route("/api/ml/brain")
def api_ml_brain():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import ml_brain
    try:
        return jsonify(ml_brain.view())
    except Exception as e:
        return jsonify({"error": str(e)[:200]}), 200


@app.route("/api/ml/retrain", methods=["POST"])
def api_ml_retrain():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import ml_brain
    return jsonify({"started": ml_brain.retrain_bg()})


try:
    import ml_brain as _ml
    _ml.ensure_started()
except Exception as _e:
    print(f"[ML] start: {_e}")


# ── Ask MarketWisdom (AI agent over our own data; admins only for now) ──
@app.route("/api/agent/status")
def api_agent_status():
    import agent
    u = current_user()
    if not u or not agent.allowed(u):
        return jsonify({"allowed": False}), 403
    return jsonify(agent.status(u))


@app.route("/api/agent/ask", methods=["POST"])
def api_agent_ask():
    import agent
    u = current_user()
    if not u:
        return jsonify({"error": "Please sign in first."}), 401
    body = request.get_json(silent=True) or {}
    hist = body.get("history") if isinstance(body.get("history"), list) else []
    code, out = agent.ask(u, str(body.get("question") or ""), hist)
    return jsonify(out), code


@app.route("/api/agent/log")
def api_agent_log():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    from database import get_screener_results as _gsr
    d, _ = _gsr("agent_log")
    return jsonify({"log": list(reversed(d or []))[:100]})


# ── Daily market recap → Telegram (8 PM on trading days) ──
@app.route("/api/health/post-recap", methods=["POST"])
def api_post_recap():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import daily_recap
    try:
        ok, msg = daily_recap.post(force=True)
        return jsonify({"ok": ok, "message": msg})
    except Exception as e:
        return jsonify({"ok": False, "message": str(e)[:160]})


try:
    import daily_recap as _recap
    _recap.ensure_started()
except Exception as _e:
    print(f"[Recap] start: {_e}")


# ── Weekend market wrap → Telegram (12 PM Saturday and Sunday) ──
@app.route("/api/health/post-weekend", methods=["POST"])
def api_post_weekend():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import weekend_snapshot
    try:
        ok, msg = weekend_snapshot.post(force=True)
        return jsonify({"ok": ok, "message": msg})
    except Exception as e:
        return jsonify({"ok": False, "message": str(e)[:160]})


try:
    import weekend_snapshot as _wk
    _wk.ensure_started()
except Exception as _e:
    print(f"[Weekend] start: {_e}")


# ── Mutual funds (public page: AMFI list + mfapi.in history) ──────────────
@app.route("/api/mf/search")
def api_mf_search():
    import mutual_funds as mf
    q = (request.args.get("q") or "").strip()[:80]
    try:
        return jsonify({"results": mf.search(q, direct_only=request.args.get("direct", "1") == "1",
                                            growth_only=request.args.get("growth", "1") == "1")})
    except Exception as e:
        return jsonify({"results": [], "error": str(e)[:200]}), 200


@app.route("/api/mf/fund/<int:code>")
def api_mf_fund(code):
    import mutual_funds as mf
    try:
        return jsonify(mf.fund(code))
    except Exception as e:
        return jsonify({"error": "Couldn't load this fund: " + str(e)[:160]}), 200


@app.route("/api/mf/benchmark")
def api_mf_benchmark():
    import mutual_funds as mf
    try:
        return jsonify(mf.bench_series() or {"error": "Benchmark not available right now."})
    except Exception as e:
        return jsonify({"error": str(e)[:160]}), 200


@app.route("/api/mf/top")
def api_mf_top():
    import mutual_funds as mf
    try:
        return jsonify(mf.top(request.args.get("cat") or None))
    except Exception as e:
        return jsonify({"ready": False, "error": str(e)[:200]}), 200


@app.route("/api/mf/top/rebuild", methods=["POST"])
def api_mf_top_rebuild():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import mutual_funds as mf
    return jsonify({"started": mf.run_board_bg()})


try:
    import mutual_funds as _mf
    _mf.ensure_started()
except Exception as _e:
    print(f"[MF] start: {_e}")


@app.route("/api/sector-pulse")
def api_sector_pulse():
    """Live sector data for the Indices Heatmap page (public, cached, never waits on Angel)."""
    import sector_pulse
    try:
        return jsonify(sector_pulse.view())
    except Exception as e:
        return jsonify({"error": str(e)[:200]}), 200


@app.route("/api/nifty/oi-chain")
def api_nifty_oi_chain():
    """Open interest by strike (Nifty Analysis page, any signed-in user; shared 1-minute cache)."""
    if not current_user():
        return jsonify({"error": "Please sign in first."}), 401
    import options_radar
    exp = (request.args.get("expiry") or "").strip()[:10] or None
    try:
        return jsonify(options_radar.oi_chain("NIFTY", exp))
    except Exception as e:
        return jsonify({"error": str(e)[:200]}), 200


@app.route("/api/nifty/sd2m")
def api_nifty_sd2m():
    """Modified SD2 (with adjustments): today, real record, 1-year estimate. Reads saved results only."""
    if not current_user():
        return jsonify({"error": "Please sign in first."}), 401
    import sd2m
    try:
        return jsonify(sd2m.view())
    except Exception as e:
        return jsonify({"error": str(e)[:200]}), 200


@app.route("/api/nifty/sd2m/rebuild", methods=["POST"])
def api_nifty_sd2m_rebuild():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import sd2m
    return jsonify({"started": sd2m.run_backtest_bg()})


try:
    import sd2m as _sd2m
    _sd2m.ensure_started()
except Exception as _e:
    print(f"[SD2m] start: {_e}")


@app.route("/api/nifty/sd2/live")
def api_nifty_sd2_live():
    """Running P&L of today's open SD2 trade (one shared quote call at most every 20 s)."""
    if not current_user():
        return jsonify({"error": "Please sign in first."}), 401
    import sd2
    try:
        return jsonify(sd2.live_view())
    except Exception as e:
        return jsonify({"status": "open", "err": str(e)[:160]}), 200


@app.route("/api/nifty/sd2/backtest", methods=["POST"])
def api_nifty_sd2_backtest():
    u = current_user()
    if not u or not u.get("is_admin"):
        return jsonify({"error": "Admins only."}), 403
    import sd2
    return jsonify({"started": sd2.run_backtest_bg(), "running": True})


try:
    import sd2 as _sd2
    _sd2.ensure_started()
except Exception as _e:
    print(f"[SD2] start: {_e}")


# ── Frontend files, compressed once and kept in memory ────────────────────
# Each file is read and compressed (brotli + gzip) the first time it's asked for and again
# only when it changes on disk, so visitors get the small version without the server
# re-compressing 400 KB of JavaScript on every request. ETag/If-None-Match → 304.
import hashlib as _hashlib
import mimetypes as _mimetypes
from flask import Response as _Response, abort as _abort

_FRONTEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "frontend"))
_COMPRESSIBLE_EXT = {".js", ".css", ".html", ".svg", ".json", ".xml", ".txt", ".webmanifest"}
_static_mem = {}
_static_lock = _threading.Lock()


def _static_entry(full):
    st = os.stat(full)
    ent = _static_mem.get(full)
    if ent and ent["mtime"] == st.st_mtime and ent["size"] == st.st_size:
        return ent
    with open(full, "rb") as fh:
        data = fh.read()
    gz = br = None
    if os.path.splitext(full)[1].lower() in _COMPRESSIBLE_EXT and len(data) > 1024:
        import gzip as _gzip
        gz = _gzip.compress(data, 9)
        try:
            import brotli as _brotli
            br = _brotli.compress(data, quality=11)
        except Exception:
            br = None
    ent = {"mtime": st.st_mtime, "size": st.st_size, "data": data, "gz": gz, "br": br,
           "etag": _hashlib.md5(data).hexdigest()[:20]}
    with _static_lock:
        _static_mem[full] = ent
    return ent


def _send_static(rel, mimetype=None):
    full = os.path.abspath(os.path.join(_FRONTEND_DIR, rel))
    if not full.startswith(_FRONTEND_DIR + os.sep) or not os.path.isfile(full):
        _abort(404)
    ent = _static_entry(full)
    ae = (request.headers.get("Accept-Encoding") or "").lower()
    enc, body = None, ent["data"]
    if ent["br"] and "br" in ae:
        enc, body = "br", ent["br"]
    elif ent["gz"] and "gzip" in ae:
        enc, body = "gzip", ent["gz"]
    mt = mimetype or _mimetypes.guess_type(full)[0] or "application/octet-stream"
    resp = _Response(body, mimetype=mt)
    if enc:
        resp.headers["Content-Encoding"] = enc
    if ent["gz"]:
        resp.headers["Vary"] = "Accept-Encoding"
    resp.set_etag(ent["etag"] + ("-" + enc if enc else ""))
    resp.last_modified = ent["mtime"]
    return resp.make_conditional(request)


def _warm_static():
    for f in ("index.html", "app.js", "style.css", "api.js", "auth.js", "components.js", "daytrader.js", "paper.js"):
        try:
            _static_entry(os.path.join(_FRONTEND_DIR, f))
        except Exception:
            pass


if os.environ.get("MW_NO_POLLERS") != "1":
    _threading.Thread(target=_warm_static, daemon=True, name="static-warm").start()


@app.route("/")
def index():
    return _send_static("index.html")


@app.route("/privacy")
def privacy_alias():
    return _send_static("privacy.html")


@app.route("/.well-known/assetlinks.json")
def assetlinks():
    return send_from_directory(os.path.join("..", "frontend", ".well-known"),
                               "assetlinks.json", mimetype="application/json")


@app.route("/ads.txt")
def ads_txt():
    return send_from_directory("../frontend", "ads.txt", mimetype="text/plain")


@app.route("/robots.txt")
def robots_txt():
    return send_from_directory("../frontend", "robots.txt", mimetype="text/plain")


@app.route("/sitemap.xml")
def sitemap_xml():
    return send_from_directory("../frontend", "sitemap.xml", mimetype="application/xml")

@app.route("/<path:path>")
def serve_frontend(path):
    # Serve static file if it exists, otherwise fallback to index.html
    static_path = os.path.abspath(os.path.join(_FRONTEND_DIR, path))
    if static_path.startswith(_FRONTEND_DIR + os.sep) and os.path.isfile(static_path):
        return _send_static(path)
    return _send_static("index.html")

# Day Trader Scanner page: its own endpoints (/api/daytrader/*), separate from the screeners.
from daytrader_routes import daytrader_bp
app.register_blueprint(daytrader_bp)

# Paper Trading page: practice accounts with live Angel One prices (/api/paper/*).
from paper_routes import paper_bp
app.register_blueprint(paper_bp)

# Home page market pulse (public, cached) and the header's stock search (/api/home/pulse, /api/stock-search).
from home_pulse import home_bp
app.register_blueprint(home_bp)

# Angel One live price stream (WebSocket): angel.quotes() answers from it during market hours.
try:
    import angel_ws
    angel_ws.ensure_started()
except Exception as _e:
    print(f"[Angel WS] not started: {_e}")

if __name__ == "__main__":
    app.run(debug=True, port=5000)
