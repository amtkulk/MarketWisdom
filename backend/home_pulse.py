"""Home page "market pulse": one small, public, cached summary of the market for the dashboard strip.

Everything comes from data the site already collects; each piece is optional (a failure leaves it out):
  * Nifty 50, Bank Nifty, India VIX       — Angel One live quotes (shared cache)
  * Dow futures, Brent crude, USD/INR      — the Global Market page's data
  * market status + countdown              — NSE trading calendar
  * advances / declines, 52-week highs/lows — Sector Pulse's latest Nifty 500 reading
  * FII / DII cash                         — NSE (cached 30 min, no AI fallback here)
  * Nifty PCR weekly/monthly               — NSE end-of-day F&O file
  * FII index futures % long               — NSE participant OI file
  * next expiry / next market holiday
  * Stock of the Day (top 3)               — public sample of the scanners
  * SD2 / Modified SD2 today               — signed-in users only
"""
import datetime as dt
import sys
import threading
import time

from flask import Blueprint, jsonify, request

home_bp = Blueprint("home_pulse", __name__)
TTL = 30                         # seconds
_cache = {"at": 0.0, "data": None}
_fiidii = {"at": 0.0, "data": None}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)
    except Exception:
        return (d.weekday() < 5, "weekend" if d.weekday() >= 5 else "")


def _hol(why):
    return (why or "").replace("NSE holiday:", "").strip()


def market_status(n=None):
    """{state, label, next_label, next_at (ISO, IST)} — pre-open 9:00, open 9:15, close 3:30 PM."""
    n = n or now_ist()
    d, t = n.date(), n.time()
    ok, why = _trading(d)
    at = lambda day, h, m: dt.datetime.combine(day, dt.time(h, m)).isoformat()
    if ok and dt.time(9, 0) <= t < dt.time(9, 15):
        return {"state": "preopen", "label": "Pre-open", "next_label": "Opens", "next_at": at(d, 9, 15)}
    if ok and dt.time(9, 15) <= t < dt.time(15, 30):
        return {"state": "open", "label": "Market open", "next_label": "Closes", "next_at": at(d, 15, 30)}
    nxt = d if (ok and t < dt.time(9, 0)) else d + dt.timedelta(days=1)
    for _ in range(15):
        if _trading(nxt)[0]:
            break
        nxt += dt.timedelta(days=1)
    label = "Closed" if ok else ("Holiday" + (" — " + _hol(why) if _hol(why) else "") if d.weekday() < 5 else "Weekend")
    return {"state": "closed", "label": label, "next_label": "Opens", "next_at": at(nxt, 9, 15)}


def _mv(q):
    ltp, prev = (q or {}).get("ltp"), (q or {}).get("close")
    if not ltp:
        return None
    out = {"ltp": round(ltp, 2)}
    if prev:
        out.update(pts=round(ltp - prev, 2), pct=round((ltp / prev - 1) * 100, 2))
    return out


def indices():
    import angel
    if not angel.configured():
        return []
    want = [("Nifty 50", angel.spot_key("NIFTY")), ("Bank Nifty", angel.spot_key("BANKNIFTY")), ("India VIX", angel.vix_key())]
    q = angel.quotes([k for _, k in want], max_age=20)
    return [dict(m, name=nm) for nm, k in want for m in [_mv(q.get(k))] if m]


def world():
    app = sys.modules.get("app")
    if not app:
        return []
    d = app.fetch_global_market_data() or {}
    pick = {"Dow Futures": "Dow futures", "Crude (Brent)": "Brent crude", "USD / INR": "USD/INR"}
    out = []
    for grp in ("us", "commodities", "currencies"):
        for x in d.get(grp) or []:
            if x.get("name") in pick and isinstance(x.get("price"), (int, float)):
                out.append({"name": pick[x["name"]], "ltp": x["price"], "pts": x.get("change"), "pct": x.get("pct")})
    order = list(pick.values())
    return sorted(out, key=lambda r: order.index(r["name"]))


def breadth():
    import database
    d, _ = database.get_screener_results("sector_pulse_live")
    b = (d or {}).get("breadth") if isinstance(d, dict) else None
    if not b:
        return None
    return {"adv": b.get("adv"), "dec": b.get("dec"), "unch": b.get("unch"), "highs": b.get("highs"), "lows": b.get("lows"),
            "of": b.get("stocks"), "at": d.get("at"), "day": d.get("day")}


def fii_dii():
    if time.time() - _fiidii["at"] < 1800 and _fiidii["data"] is not None:
        return _fiidii["data"]
    import daily_recap
    import ipo
    try:
        got = daily_recap.parse_fiidii(ipo.nse_get("/api/fiidiiTradeReact")) or {}
    except Exception:
        got = {}
    _fiidii.update(at=time.time(), data=got)
    return got


def pcr():
    import fo_bhav
    p = fo_bhav.pcr_from_bhav("NIFTY", fo_bhav.latest())
    if not p:
        return None
    return {"weekly": (p.get("weekly") or {}).get("pcr"), "weekly_exp": (p.get("weekly") or {}).get("expiry"),
            "monthly": (p.get("monthly") or {}).get("pcr"), "monthly_exp": (p.get("monthly") or {}).get("expiry"),
            "same": p.get("same_contract"), "as_of": p.get("as_of")}


def fii_futures():
    import fii_positions
    info = fii_positions.latest()
    if not info:
        return None
    t = info["today"]
    L, S = t.get("fut_idx_long", 0), t.get("fut_idx_short", 0)
    if not L + S:
        return None
    out = {"long_pct": round(L * 100 / (L + S)), "long": L, "short": S, "day": t.get("day")}
    p = info.get("prev")
    if p and p.get("fut_idx_long", 0) + p.get("fut_idx_short", 0):
        out["prev_pct"] = round(p["fut_idx_long"] * 100 / (p["fut_idx_long"] + p["fut_idx_short"]))
    return out


def events(n=None):
    n = n or now_ist()
    out = []
    try:
        import angel
        exps = sorted(e for e in (angel.expiries("NIFTY") or []) if e >= n.date().isoformat())
        if exps:
            out.append({"what": "Nifty weekly expiry", "day": exps[0]})
    except Exception:
        pass
    d = n.date() + dt.timedelta(days=1)
    for _ in range(45):
        ok, why = _trading(d)
        if not ok and d.weekday() < 5:
            out.append({"what": "Market holiday" + (" — " + _hol(why) if _hol(why) else ""), "day": d.isoformat()})
            break
        d += dt.timedelta(days=1)
    return out


def stock_of_day():
    app = sys.modules.get("app")
    if not app:
        return None
    r = app.app.test_client().get("/api/stock-of-the-day")
    d = r.get_json(silent=True) or {}
    if not d.get("show") or not d.get("rows"):
        return None
    return {"built": d.get("built"), "rows": [{"symbol": x.get("symbol"), "name": x.get("name"), "hits": x.get("hits"),
                                               "of": d.get("sources_total"), "cmp": x.get("cmp"), "chg_pct": x.get("chg_pct")}
                                              for x in d["rows"][:3]]}


def strategies(n=None):
    out = {}
    try:
        import sd2
        v = sd2.live_view(n)
        if v and v.get("status") in ("open", "closed", "exiting"):
            out["sd2"] = {"status": v.get("status"), "net": v.get("net", v.get("pnl")), "at": v.get("at")}
    except Exception:
        pass
    try:
        import database
        d = (n or now_ist()).date().isoformat()
        r, _ = database.get_screener_results("sd2m:" + d)
        if isinstance(r, dict) and r.get("status") in ("open", "closed"):
            out["sd2m"] = {"status": r["status"], "net": r.get("net"), "adjustments": r.get("adjustments"), "at": r.get("as_of")}
    except Exception:
        pass
    return out


PARTS = (("indices", indices), ("world", world), ("breadth", breadth), ("fii_dii", fii_dii), ("pcr", pcr),
         ("fii_fut", fii_futures), ("events", events), ("sotd", stock_of_day))


def build(n=None):
    n = n or now_ist()
    out = {"at": n.strftime("%I:%M %p").lstrip("0"), "status": market_status(n)}
    for k, fn in PARTS:
        try:
            out[k] = fn()
        except Exception as e:
            out[k] = None
            print(f"[Pulse] {k}: {e}")
    return out


def get():
    with _lock:
        if _cache["data"] and time.time() - _cache["at"] < TTL:
            return _cache["data"]
        data = build()
        _cache.update(at=time.time(), data=data)
        return data


@home_bp.route("/api/home/pulse")
def pulse():
    data = dict(get())
    app = sys.modules.get("app")
    try:
        user = app.current_user() if app else None
    except Exception:
        user = None
    if user:
        data["strategies"] = strategies()
    data["signed_in"] = bool(user)
    data["status"] = market_status()              # countdown is always current
    return jsonify(data)


@home_bp.route("/api/stock-search")
def stock_search():
    """Symbol search for the header box: NSE stocks by symbol or company name, best matches first."""
    q = (request.args.get("q") or "").strip().upper()
    if len(q) < 1:
        return jsonify({"results": []})
    return jsonify({"results": search(q)})


_names = {"at": 0.0, "list": []}


def _universe():
    """[(SYMBOL, Company name)] — Nifty 500/1000 names from the daily file, plus every NSE equity Angel lists."""
    if _names["list"] and time.time() - _names["at"] < 6 * 3600:
        return _names["list"]
    seen, out = set(), []
    try:
        import eod
        info = (eod.get(wait=False) or {}).get("info") or {}
        for sym, v in info.items():
            seen.add(sym)
            out.append((sym, (v or {}).get("name") or sym))
    except Exception:
        pass
    try:
        import angel
        for sym in (angel.load_master() or {}).get("eq", {}):
            if sym not in seen and sym.replace("-", "").replace("&", "").isalnum():
                seen.add(sym)
                out.append((sym, sym))
    except Exception:
        pass
    if out:
        _names.update(at=time.time(), list=out)
    return out


def search(q, limit=8):
    q = q.upper()
    scored = []
    for sym, name in _universe():
        nm = name.upper()
        if sym == q:
            s = 0
        elif sym.startswith(q):
            s = 1
        elif nm.startswith(q):
            s = 2
        elif q in sym:
            s = 3
        elif q in nm:
            s = 4
        else:
            continue
        scored.append((s, sym != name, len(sym), sym, name))   # names we know first
    scored.sort(key=lambda x: (x[0], not x[1], x[2]))
    return [{"symbol": s[3], "name": s[4]} for s in scored[:limit]]


# ── daily candles for the in-site chart popup (Yahoo; Angel's candle limit is kept for the strategies) ──
_charts = {}
RANGES = {"3m": "3mo", "6m": "6mo", "1y": "1y", "3y": "3y", "5y": "5y"}


def _yf_symbol(sym):
    s = sym.upper().strip()
    if s in ("NIFTY", "NIFTY50", "NIFTY 50"):
        return "^NSEI"
    if s in ("BANKNIFTY", "NIFTY BANK"):
        return "^NSEBANK"
    if s.startswith("^") or "." in s or "=" in s:
        return s
    return (s + ".BO") if s.isdigit() else (s + ".NS")


def candles(sym, rng="1y"):
    key = (sym.upper(), rng)
    hit = _charts.get(key)
    if hit and time.time() - hit[0] < 900:
        return hit[1]
    import yfinance as yf
    df = yf.Ticker(_yf_symbol(sym)).history(period=RANGES.get(rng, "1y"), interval="1d", auto_adjust=False)
    rows = []
    for ts, r in df.iterrows():
        o, h, l, c, v = (r.get("Open"), r.get("High"), r.get("Low"), r.get("Close"), r.get("Volume"))
        if c == c and o == o and c is not None:
            rows.append({"time": ts.strftime("%Y-%m-%d"), "open": round(float(o), 2), "high": round(float(h), 2),
                         "low": round(float(l), 2), "close": round(float(c), 2), "volume": int(v or 0) if v == v else 0})
    if len(_charts) > 300:
        _charts.clear()
    _charts[key] = (time.time(), rows)
    return rows


@home_bp.route("/api/chart")
def chart():
    sym = (request.args.get("symbol") or "").strip()
    rng = request.args.get("range") or "1y"
    if not sym or len(sym) > 25 or rng not in RANGES:
        return jsonify({"error": "Pick a stock."}), 400
    try:
        rows = candles(sym, rng)
    except Exception as e:
        return jsonify({"error": "Price history isn't available right now (%s)." % str(e)[:80]}), 502
    if not rows:
        return jsonify({"error": "No price history found for %s." % sym.upper()}), 404
    return jsonify({"symbol": sym.upper(), "range": rng, "candles": rows})
