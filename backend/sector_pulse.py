"""Sector Pulse: live sector data for the Indices Heatmap page.

Three parts, each cached and shared by everyone viewing the page:
  live   — every Nifty 500 stock's live price from Angel One, grouped by NSE sector: how many are up
           or down, average move, money flowing in (turnover today vs the 20-day average), new
           52-week highs/lows, top movers. Refreshed at most every 2 minutes, in the background.
  daily  — from the shared daily price history (eod.py): 1-week / 1-month / 3-month returns, how many
           stocks are above their 50- and 200-day averages, and a sector-rotation map (strength vs
           Nifty, and whether that strength is rising or fading). Recomputed when the daily data changes.
  race   — today's minute-by-minute path of the main sectoral indices from Angel 5-minute candles
           (% from the previous close). Refreshed at most every 5 minutes.
Nothing here places orders or needs a login.
"""
import datetime as dt
import threading
import time

LIVE_TTL_OPEN, LIVE_TTL_CLOSED = 120, 30 * 60
RACE_TTL_OPEN, RACE_TTL_CLOSED = 300, 60 * 60
_state = {"live": None, "live_at": 0.0, "live_busy": False, "live_err": None,
          "race": None, "race_at": 0.0, "race_busy": False, "race_err": None,
          "daily": None, "daily_key": None}
_lock = threading.Lock()

SHORT = {
    "Financial Services": "Financials", "Information Technology": "IT", "Automobile and Auto Components": "Auto",
    "Fast Moving Consumer Goods": "FMCG", "Oil Gas & Consumable Fuels": "Oil & Gas", "Metals & Mining": "Metals & Mining",
    "Media Entertainment & Publication": "Media", "Construction Materials": "Cement & Materials",
    "Consumer Durables": "Consumer Durables", "Consumer Services": "Consumer Services", "Capital Goods": "Capital Goods",
    "Healthcare": "Healthcare", "Telecommunication": "Telecom", "Power": "Power", "Realty": "Realty",
    "Chemicals": "Chemicals", "Construction": "Construction", "Textiles": "Textiles", "Services": "Services",
    "Diversified": "Diversified", "Forest Materials": "Forest Materials",
}

# Sectoral indices for the intraday race: (label, names to look for in Angel's index list)
RACE = [("Nifty 50", ["NIFTY 50", "NIFTY"]), ("Bank", ["NIFTY BANK"]), ("IT", ["NIFTY IT"]), ("Auto", ["NIFTY AUTO"]),
        ("FMCG", ["NIFTY FMCG"]), ("Pharma", ["NIFTY PHARMA"]), ("Metal", ["NIFTY METAL"]), ("Realty", ["NIFTY REALTY"]),
        ("Energy", ["NIFTY ENERGY"]), ("PSU Bank", ["NIFTY PSU BANK"]), ("Fin Service", ["NIFTY FIN SERVICE", "NIFTY FINANCIAL SERVICES"]),
        ("Media", ["NIFTY MEDIA"]), ("Pvt Bank", ["NIFTY PVT BANK", "NIFTY PRIVATE BANK"]),
        ("Infra", ["NIFTY INFRA", "NIFTY INFRASTRUCTURE"]), ("Healthcare", ["NIFTY HEALTHCARE", "NIFTY HEALTHCARE INDEX"])]


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def _session_day(n):
    """Today if the market has opened today, else the last trading day."""
    d = n.date()
    if _trading(d) and n.time() >= dt.time(9, 15):
        return d
    d -= dt.timedelta(days=1)
    for _ in range(10):
        if _trading(d):
            return d
        d -= dt.timedelta(days=1)
    return d


def market_open(n=None):
    n = n or now_ist()
    return _trading(n.date()) and dt.time(9, 15) <= n.time() <= dt.time(15, 31)


def label(industry):
    return SHORT.get(industry, industry)


def _f(x, nd=2):
    try:
        return round(float(x), nd)
    except (TypeError, ValueError):
        return None


# ── daily: returns, trend breadth, rotation ───────────────────────────────

def _prior(series, day):
    """Index of the last row strictly before `day` (iso) in an eod series, or None."""
    ds = series.get("d") or []
    i = len(ds) - 1
    while i >= 0 and ds[i] >= day:
        i -= 1
    return i if i >= 0 else None


def build_daily(data=None):
    """Per-sector multi-period stats from the daily history. Returns a dict (also kept in memory)."""
    import eod
    data = data or eod.get(wait=False)
    if not data or not data.get("stocks"):
        return None
    key = (data.get("at"), data.get("session"))
    if _state["daily_key"] == key and _state["daily"]:
        return _state["daily"]
    nifty = (data.get("index") or {}).get("NIFTY") or {}
    nd = nifty.get("d") or []
    if len(nd) < 80:
        return None
    win = nd[-75:]                                   # rotation window
    ndx = {d: c for d, c in zip(nd, nifty["c"])}
    info = data.get("info") or {}
    by = {}
    per_stock = {}
    for sym, s in data["stocks"].items():
        c = s.get("c") or []
        if len(c) < 30:
            continue
        ind = (info.get(sym) or {}).get("industry") or "Other"
        r = lambda k: (c[-1] / c[-1 - k] - 1) * 100 if len(c) > k and c[-1 - k] else None
        sma = lambda k: sum(c[-k:]) / k if len(c) >= k else None
        s50, s200 = sma(50), sma(200)
        st = {"r1w": r(5), "r1m": r(21), "r3m": r(63), "r6m": r(126),
              "a50": (c[-1] > s50) if s50 else None, "a200": (c[-1] > s200) if s200 else None}
        per_stock[sym] = {k: _f(v) for k, v in st.items() if k.startswith("r")}
        cm = dict(zip(s["d"], c))
        base = cm.get(win[0])
        path = [cm.get(d) / base if base and cm.get(d) else None for d in win]
        by.setdefault(ind, []).append((st, path))
    rows = []
    for ind, xs in by.items():
        if len(xs) < 3 or ind == "Other":
            continue
        med = lambda k: _median([x[0][k] for x in xs if x[0][k] is not None])
        share = lambda k: _pct([x[0][k] for x in xs if x[0][k] is not None])
        # equal-weight sector index over the window, relative to Nifty
        idxs = []
        for j, d in enumerate(win):
            vals = [x[1][j] for x in xs if x[1][j] is not None]
            idxs.append(sum(vals) / len(vals) if vals else None)
        rs = [(v / (ndx[d] / ndx[win[0]])) if v and ndx.get(d) else None for v, d in zip(idxs, win)]
        rot = _rotation(rs)
        rows.append({"industry": ind, "label": label(ind), "stocks": len(xs),
                     "r1w": _f(med("r1w")), "r1m": _f(med("r1m")), "r3m": _f(med("r3m")), "r6m": _f(med("r6m")),
                     "above50": share("a50"), "above200": share("a200"), **rot})
    nc = nifty["c"]
    nret = {k: _f((nc[-1] / nc[-1 - n] - 1) * 100) for k, n in (("r1w", 5), ("r1m", 21), ("r3m", 63), ("r6m", 126)) if len(nc) > n}
    rows.sort(key=lambda r: -(r["r1m"] if r["r1m"] is not None else -999))
    out = {"session": data.get("session"), "at": data.get("at"), "sectors": rows, "nifty": nret, "stocks": per_stock}
    _state["daily"], _state["daily_key"] = out, key
    return out


def _median(xs):
    xs = sorted(xs)
    if not xs:
        return None
    m = len(xs) // 2
    return xs[m] if len(xs) % 2 else (xs[m - 1] + xs[m]) / 2


def _pct(flags):
    return round(sum(1 for f in flags if f) / len(flags) * 100) if flags else None


def _rotation(rs):
    """Sector strength vs Nifty: x = relative strength vs its own 50-day average (%),
    y = how x changed over the last 10 sessions. Plus a short weekly trail for the chart."""
    vals = [v for v in rs if v]
    if len(vals) < 65:
        return {"rs_x": None, "rs_y": None, "quadrant": None, "trail": []}

    def x_at(i):                                   # i = index into rs (negative from the end)
        seg = [v for v in rs[:len(rs) + i + 1][-50:] if v]
        cur = rs[i]
        return (cur / (sum(seg) / len(seg)) - 1) * 100 if cur and seg else None

    pts = []
    for k in (20, 15, 10, 5, 0):                   # every week, last 4 weeks + today
        i = -1 - k
        x, x10 = x_at(i), x_at(i - 10)
        if x is not None and x10 is not None:
            pts.append([round(x, 2), round(x - x10, 2)])
    if not pts:
        return {"rs_x": None, "rs_y": None, "quadrant": None, "trail": []}
    x, y = pts[-1]
    q = "Leading" if x >= 0 and y >= 0 else "Weakening" if x >= 0 else "Lagging" if y < 0 else "Improving"
    return {"rs_x": x, "rs_y": y, "quadrant": q, "trail": pts}


# ── live: Nifty 500 quotes grouped by sector ──────────────────────────────

def build_live(n=None):
    import angel
    import eod
    n = n or now_ist()
    data = eod.get(wait=False)
    if not data or not data.get("info"):
        raise RuntimeError("The daily Nifty 500 list isn't loaded yet.")
    m = angel.load_master()
    info = data["info"]
    keys, sym_of = [], {}
    for sym in info:
        v = m["eq"].get(sym)
        if v:
            k = ("NSE", str(v[0]))
            keys.append(k)
            sym_of[k] = sym
    if len(keys) < 50:
        raise RuntimeError("Angel One's stock list isn't loaded yet.")
    q = angel.quotes(keys, max_age=60)
    day = _session_day(n).isoformat()
    daily = build_daily(data) or {}
    dstk = daily.get("stocks") or {}
    stocks = []
    for k, sym in sym_of.items():
        x = q.get(k)
        if not x or not x.get("ltp"):
            continue
        prev = x.get("close") or None
        pct = x.get("chg_pct")
        if pct is None and prev:
            pct = (x["ltp"] / prev - 1) * 100
        s = (data.get("stocks") or {}).get(sym) or {}
        i = _prior(s, day) if s else None
        vol = x.get("volume") or 0
        avg_v = avg_t = hi52 = lo52 = None
        if i is not None and i >= 19:
            vs = s["v"][i - 19:i + 1]
            avg_v = sum(vs) / 20
            avg_t = sum(a * b for a, b in zip(vs, s["c"][i - 19:i + 1])) / 20
            hi52 = max(s["h"][max(0, i - 251):i + 1])
            lo52 = min(s["l"][max(0, i - 251):i + 1])
        ind = (info.get(sym) or {}).get("industry") or "Other"
        stocks.append({"sym": sym, "name": (info.get(sym) or {}).get("name") or sym, "industry": ind,
                       "ltp": _f(x["ltp"]), "pct": _f(pct), "turnover": x["ltp"] * vol,
                       "avg_turnover": avg_t, "vol_x": _f(vol / avg_v, 1) if avg_v else None,
                       "new_high": bool(hi52 and (x.get("high") or 0) > hi52), "new_low": bool(lo52 and x.get("low") and x["low"] < lo52),
                       "off_high": _f((x["ltp"] / max(hi52, x.get("high") or 0, x["ltp"]) - 1) * 100, 1) if hi52 else None,
                       "r1m": (dstk.get(sym) or {}).get("r1m")})
    if len(stocks) < 50:
        raise RuntimeError("Angel One returned prices for only %d stocks." % len(stocks))
    by = {}
    for s in stocks:
        by.setdefault(s["industry"], []).append(s)
    sectors = []
    for ind, xs in by.items():
        if ind == "Other" and len(xs) < 3:
            continue
        pcts = [s["pct"] for s in xs if s["pct"] is not None]
        turn = sum(s["turnover"] for s in xs)
        avg_turn = sum(s["avg_turnover"] for s in xs if s["avg_turnover"])
        movers = sorted([s for s in xs if s["pct"] is not None], key=lambda s: -s["pct"])
        sectors.append({"industry": ind, "label": label(ind), "stocks": len(xs),
                        "adv": sum(1 for p in pcts if p > 0), "dec": sum(1 for p in pcts if p < 0), "unch": sum(1 for p in pcts if p == 0),
                        "avg": _f(sum(pcts) / len(pcts)) if pcts else None, "median": _f(_median(pcts)),
                        "turnover_cr": _f(turn / 1e7, 0), "flow_x": _f(turn / avg_turn, 2) if avg_turn else None,
                        "highs": sum(1 for s in xs if s["new_high"]), "lows": sum(1 for s in xs if s["new_low"]),
                        "top": [_brief(s) for s in movers[:3]], "bottom": [_brief(s) for s in movers[::-1][:3]],
                        "list": [{k: s[k] for k in ("sym", "name", "ltp", "pct", "vol_x", "off_high", "r1m", "new_high", "new_low")}
                                 | {"turnover_cr": _f(s["turnover"] / 1e7, 1)} for s in movers]})
    sectors.sort(key=lambda r: -(r["avg"] if r["avg"] is not None else -999))
    allp = [s["pct"] for s in stocks if s["pct"] is not None]
    tot_turn = sum(s["turnover"] for s in stocks)
    tot_avg = sum(s["avg_turnover"] for s in stocks if s["avg_turnover"])
    breadth = {"stocks": len(stocks), "adv": sum(1 for p in allp if p > 0), "dec": sum(1 for p in allp if p < 0),
               "unch": sum(1 for p in allp if p == 0), "up3": sum(1 for p in allp if p >= 3), "down3": sum(1 for p in allp if p <= -3),
               "highs": sum(1 for s in stocks if s["new_high"]), "lows": sum(1 for s in stocks if s["new_low"]),
               "turnover_cr": _f(tot_turn / 1e7, 0), "flow_x": _f(tot_turn / tot_avg, 2) if tot_avg else None,
               "avg": _f(sum(allp) / len(allp)) if allp else None}
    hot = sorted([s for s in stocks if s["vol_x"] and s["pct"] is not None and s["turnover"] > 5e7], key=lambda s: -s["vol_x"])[:10]
    return {"at": n.strftime("%I:%M %p"), "day": day, "open": market_open(n), "breadth": breadth, "sectors": sectors,
            "volume_spikes": [_brief(s) for s in hot]}


def _brief(s):
    return {"sym": s["sym"], "pct": s["pct"], "ltp": s["ltp"], "vol_x": s["vol_x"], "label": label(s["industry"])}


# ── race: sectoral indices through the day ────────────────────────────────

def _idx_token(m, names):
    norm = lambda s: "".join(ch for ch in s.upper() if ch.isalnum())
    table = {norm(k): v for k, v in m["idx"].items()}
    for nm in names:
        t = table.get(norm(nm))
        if t:
            return t
    return None


def build_race(n=None):
    import angel
    n = n or now_ist()
    m = angel.load_master()
    day = _session_day(n)
    start = dt.datetime.combine(day - dt.timedelta(days=6), dt.time(9, 15))
    end = min(n, dt.datetime.combine(day, dt.time(15, 30)))
    series, times = [], None
    for lab, names in RACE:
        tok = _idx_token(m, names)
        if not tok:
            continue
        try:
            rows = angel.candles("NSE", tok, "FIVE_MINUTE", start, end)
        except Exception as e:
            print(f"[SectorPulse] {lab}: {e}")
            continue
        prev, pts = None, []
        for r in rows or []:
            ts = str(r[0])
            if ts[:10] < day.isoformat():
                prev = float(r[4])
            elif ts[:10] == day.isoformat():
                pts.append((ts[11:16], float(r[4])))
        if not prev or not pts:
            continue
        series.append({"label": lab, "t": [p[0] for p in pts], "pct": [round((p[1] / prev - 1) * 100, 2) for p in pts],
                       "last": round(pts[-1][1], 2), "now": round((pts[-1][1] / prev - 1) * 100, 2)})
    if not series:
        raise RuntimeError("No sector index candles from Angel One.")
    series.sort(key=lambda s: -s["now"])
    return {"day": day.isoformat(), "at": n.strftime("%I:%M %p"), "series": series}


# ── shared, cached access for the page ────────────────────────────────────

def _bg(kind, fn):
    if _state[kind + "_busy"]:
        return

    def run():
        _state[kind + "_busy"] = True
        try:
            _state[kind] = fn()
            _state[kind + "_at"] = time.time()
            _state[kind + "_err"] = None
            try:
                import database
                database.save_screener_results("sector_pulse_" + kind, _state[kind])
            except Exception:
                pass
        except Exception as e:
            _state[kind + "_err"] = str(e)[:160]
            _state[kind + "_at"] = time.time() - (_ttl(kind) - 60)       # try again in a minute
            print(f"[SectorPulse] {kind}: {e}")
        finally:
            _state[kind + "_busy"] = False
    threading.Thread(target=run, daemon=True, name="sector-" + kind).start()


def _ttl(kind):
    op = market_open()
    return (LIVE_TTL_OPEN if op else LIVE_TTL_CLOSED) if kind == "live" else (RACE_TTL_OPEN if op else RACE_TTL_CLOSED)


def _saved(kind):
    if _state[kind] is None:
        try:
            import database
            d, _ = database.get_screener_results("sector_pulse_" + kind)
            if isinstance(d, dict) and d:
                _state[kind] = d
        except Exception:
            pass
    return _state[kind]


def view():
    """What the page shows. Never waits on Angel: serves the last result and refreshes it in the background."""
    out = {"market_open": market_open(), "now": now_ist().strftime("%I:%M %p")}
    try:
        import angel
        configured = angel.configured()
    except Exception:
        configured = False
    with _lock:
        for kind, fn in (("live", build_live), ("race", build_race)):
            cur = _saved(kind)
            if configured and time.time() - _state[kind + "_at"] > _ttl(kind):
                _bg(kind, fn)
            out[kind] = cur
            out[kind + "_busy"] = _state[kind + "_busy"]
            out[kind + "_err"] = _state[kind + "_err"] if configured else "Live prices need Angel One, which isn't connected."
    try:
        d = build_daily()
        out["daily"] = {k: v for k, v in d.items() if k != "stocks"} if d else None
    except Exception as e:
        out["daily"] = None
        out["daily_err"] = str(e)[:160]
    return out
