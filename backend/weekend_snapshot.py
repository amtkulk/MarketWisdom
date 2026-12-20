"""Weekend market wrap, posted to the Telegram channel at 12:00 PM IST on Saturday and Sunday.

What the week did:
  1. Nifty 50 and Bank Nifty: points and % moved this week
  2. their daily-candle pattern this week (higher highs / higher lows, lower highs / lower lows, mixed)
     and this week's high/low vs last week's
  3. top 3 and bottom 3 sectors (NSE industries of the Nifty 500, median stock)
  4. top 5 gainers and top 5 losers of the Nifty 50
  5. USD/INR (did the rupee strengthen or weaken), crude, gold and silver
  6. Nifty 500 + the next ~500 ("Nifty 1000"): stocks that made a new 52-week high or low this week

Daily prices come from the shared Nifty 500 store (eod.py) plus a once-a-week download of the next
~500 stocks; currencies and commodities from Yahoo. Built once per week and kept in the database, so
Sunday posts the same wrap without downloading again. Posted once per day (12:00-1:00 PM window).
"""
import datetime as dt
import math
import os
import threading
import time

POST_AT, LATE_UNTIL = dt.time(12, 0), dt.time(13, 0)
FX = (("USD/INR", "USDINR=X"), ("Brent crude", "BZ=F"), ("WTI crude", "CL=F"), ("Gold", "GC=F"), ("Silver", "SI=F"))
NIFTY50_FALLBACK = ["ADANIENT", "ADANIPORTS", "APOLLOHOSP", "ASIANPAINT", "AXISBANK", "BAJAJ-AUTO", "BAJFINANCE", "BAJAJFINSV",
                    "BEL", "BHARTIARTL", "CIPLA", "COALINDIA", "DRREDDY", "EICHERMOT", "ETERNAL", "GRASIM", "HCLTECH", "HDFCBANK",
                    "HDFCLIFE", "HINDALCO", "HINDUNILVR", "ICICIBANK", "INDIGO", "INFY", "ITC", "JIOFIN", "JSWSTEEL", "KOTAKBANK",
                    "LT", "M&M", "MARUTI", "MAXHEALTH", "NESTLEIND", "NTPC", "ONGC", "POWERGRID", "RELIANCE", "SBILIFE", "SBIN",
                    "SHRIRAMFIN", "SUNPHARMA", "TATACONSUM", "TATAMOTORS", "TATASTEEL", "TCS", "TECHM", "TITAN", "TRENT", "ULTRACEMCO", "WIPRO"]
_st = {"started": False, "busy": False}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def week_start(d):
    """Monday of the week that `d` belongs to (Saturday/Sunday → the week just ended)."""
    return d - dt.timedelta(days=d.weekday())


# ── pieces ────────────────────────────────────────────────────────────────

def _split(s, monday):
    """(rows of this week, index of the last row before it) for an eod series."""
    friday = (monday + dt.timedelta(days=4)).isoformat()
    m = monday.isoformat()
    idx = [i for i, d in enumerate(s.get("d") or []) if m <= d <= friday]
    before = [i for i, d in enumerate(s.get("d") or []) if d < m]
    return idx, (before[-1] if before else None)


def weekly_move(s, monday):
    idx, p = _split(s, monday)
    if not idx or p is None:
        return None
    c0, c1 = s["c"][p], s["c"][idx[-1]]
    return {"prev": round(c0, 2), "close": round(c1, 2), "pts": round(c1 - c0, 2), "pct": round((c1 / c0 - 1) * 100, 2),
            "high": round(max(s["h"][i] for i in idx), 2), "low": round(min(s["l"][i] for i in idx), 2), "days": len(idx)}


def pattern(s, monday):
    """Daily-candle structure this week: each day's high and low against the day before."""
    idx, p = _split(s, monday)
    if not idx or p is None:
        return None
    seq = [p] + idx
    hh = sum(1 for a, b in zip(seq, seq[1:]) if s["h"][b] > s["h"][a])
    hl = sum(1 for a, b in zip(seq, seq[1:]) if s["l"][b] > s["l"][a])
    n = len(seq) - 1
    lh, ll = n - hh, n - hl
    need = math.ceil(0.6 * n)
    if hh >= need and hl >= need:
        verdict, emoji = "higher highs & higher lows — uptrend", "📈"
    elif lh >= need and ll >= need:
        verdict, emoji = "lower highs & lower lows — downtrend", "📉"
    elif hh >= need and ll >= need:
        verdict, emoji = "higher highs but lower lows — swinging both ways", "↕️"
    elif lh >= need and hl >= need:
        verdict, emoji = "lower highs & higher lows — narrowing, a breakout may be near", "🔺"
    else:
        verdict, emoji = "mixed — no clear pattern (sideways)", "➖"
    out = {"hh": hh, "hl": hl, "lh": lh, "ll": ll, "days": n, "verdict": verdict, "emoji": emoji}
    prev_mon = monday - dt.timedelta(days=7)
    pidx, _ = _split(s, prev_mon)
    if pidx:
        wh, wl = max(s["h"][i] for i in idx), min(s["l"][i] for i in idx)
        ph, pl = max(s["h"][i] for i in pidx), min(s["l"][i] for i in pidx)
        out["week"] = "%s high, %s low than last week" % ("higher" if wh > ph else "lower", "higher" if wl > pl else "lower")
    return out


def _median(xs):
    xs = sorted(xs)
    if not xs:
        return None
    m = len(xs) // 2
    return xs[m] if len(xs) % 2 else (xs[m - 1] + xs[m]) / 2


def sectors(data, monday):
    import sector_pulse
    by = {}
    for sym, s in (data.get("stocks") or {}).items():
        w = weekly_move(s, monday)
        ind = ((data.get("info") or {}).get(sym) or {}).get("industry") or "Other"
        if w and ind != "Other":
            by.setdefault(ind, []).append(w["pct"])
    rows = [{"sector": sector_pulse.label(k), "pct": round(_median(v), 2), "stocks": len(v)} for k, v in by.items() if len(v) >= 3]
    rows.sort(key=lambda r: -r["pct"])
    return rows


def nifty50_list():
    try:
        import screener
        xs = screener._fetch_nse_index_csv("ind_nifty50list.csv")
        if len(xs) >= 45:
            return xs
    except Exception as e:
        print(f"[Weekend] Nifty 50 list: {e}")
    return NIFTY50_FALLBACK


def movers(data, monday, syms):
    rows = []
    for sym in syms:
        s = (data.get("stocks") or {}).get(sym)
        w = weekly_move(s, monday) if s else None
        if w:
            rows.append({"sym": sym, "pct": w["pct"], "close": w["close"]})
    rows.sort(key=lambda r: -r["pct"])
    return rows


def extremes(series_by_sym, monday):
    """Stocks whose high this week topped the previous 52 weeks (and lows that broke them)."""
    highs, lows = [], []
    for sym, s in series_by_sym.items():
        if not s:
            continue
        idx, p = _split(s, monday)
        if not idx or p is None or p < 200:                 # need about a year of history before this week
            continue
        lo_i = max(0, p - 251)
        hi52, lo52 = max(s["h"][lo_i:p + 1]), min(s["l"][lo_i:p + 1])
        wh, wl = max(s["h"][i] for i in idx), min(s["l"][i] for i in idx)
        w = weekly_move(s, monday)
        if wh > hi52:
            highs.append({"sym": sym, "pct": w["pct"] if w else None, "high": round(wh, 2)})
        if wl < lo52:
            lows.append({"sym": sym, "pct": w["pct"] if w else None, "low": round(wl, 2)})
    highs.sort(key=lambda r: -(r["pct"] or 0))
    lows.sort(key=lambda r: (r["pct"] or 0))
    return highs, lows


def fx_moves(monday):
    import eod
    got = eod.download([t for _, t in FX], period="3mo")
    out = {}
    for name, t in FX:
        s = got.get(t)
        w = weekly_move(s, monday) if s else None
        if w:
            out[name] = w
    return out


# ── build + message ───────────────────────────────────────────────────────

def build(n=None):
    import eod
    n = n or now_ist()
    monday = week_start(n.date())
    data = eod.get(wait=True)
    if not data or not data.get("stocks"):
        raise RuntimeError("Daily prices aren't loaded yet.")
    nifty = (data.get("index") or {}).get("NIFTY") or {}
    if not nifty.get("d") or nifty["d"][-1] < eod.last_session().isoformat():     # Friday's prices not in yet
        data = eod.refresh()
    idx = {k: (data.get("index") or {}).get(k) or {} for k in ("NIFTY", "BANKNIFTY")}
    out = {"week": monday.isoformat(), "built": n.strftime("%d %b %Y, %I:%M %p"), "indices": {}}
    for k, s in idx.items():
        out["indices"][k] = {"move": weekly_move(s, monday), "pattern": pattern(s, monday)}
    secs = sectors(data, monday)
    out["sectors_top"], out["sectors_bottom"] = secs[:3], secs[-3:][::-1]
    mv = movers(data, monday, nifty50_list())
    out["gainers"], out["losers"] = mv[:5], mv[::-1][:5]
    try:
        out["fx"] = fx_moves(monday)
    except Exception as e:
        out["fx"], out["fx_err"] = {}, str(e)[:120]
    # 52-week highs / lows across the Nifty 500 and the next ~500
    series = dict(data.get("stocks") or {})
    try:
        import screener
        nxt = [t.replace(".NS", "") for t in screener.get_nifty_next500_tickers()]
        want = [s for s in nxt if s not in series]
        got = eod.download([s + ".NS" for s in want], period="2y") if want else {}
        for s in want:
            if got.get(s + ".NS"):
                series[s] = got[s + ".NS"]
    except Exception as e:
        out["uni_err"] = str(e)[:120]
    out["universe"] = len(series)
    out["highs"], out["lows"] = extremes(series, monday)
    from database import save_screener_results
    save_screener_results("weekend_wrap", out)
    return out


def get_or_build(n=None):
    from database import get_screener_results
    n = n or now_ist()
    d, _ = get_screener_results("weekend_wrap")
    if isinstance(d, dict) and d.get("week") == week_start(n.date()).isoformat() and d.get("indices", {}).get("NIFTY", {}).get("move"):
        return d
    return build(n)


def _fmt(v, nd=2):
    return "{:,.{}f}".format(v, nd)


def _sgn(v, nd=2, suffix="%"):
    return ("+" if v > 0 else "−" if v < 0 else "") + _fmt(abs(v), nd) + suffix


def _dot(v):
    return "🟢" if v > 0 else "🔴" if v < 0 else "⚪"


def message(w):
    from telegram_push import esc
    mon = dt.date.fromisoformat(w["week"])
    fri = mon + dt.timedelta(days=4)
    span = "%d–%d %s %d" % (mon.day, fri.day, fri.strftime("%b"), fri.year) if mon.month == fri.month else \
        "%d %s – %d %s %d" % (mon.day, mon.strftime("%b"), fri.day, fri.strftime("%b"), fri.year)
    L = ["🗓️ <b>Weekend Market Wrap</b>", "Week of %s" % span, ""]
    L.append("<b>📊 Nifty &amp; Bank Nifty this week</b>")
    for k, nm in (("NIFTY", "Nifty 50"), ("BANKNIFTY", "Bank Nifty")):
        x = (w.get("indices") or {}).get(k) or {}
        m, p = x.get("move"), x.get("pattern")
        if not m:
            continue
        L.append("%s <b>%s</b> %s  <b>%s pts</b> (%s)" % (_dot(m["pts"]), nm, _fmt(m["close"]), _sgn(m["pts"], 0, ""), _sgn(m["pct"])))
        L.append("   Week range %s – %s" % (_fmt(m["low"], 0), _fmt(m["high"], 0)))
        if p:
            L.append("   %s Daily candles: %s" % (p["emoji"], esc(p["verdict"])))
            L.append("   (higher highs %d/%d, higher lows %d/%d%s)" % (p["hh"], p["days"], p["hl"], p["days"], ("; " + esc(p["week"])) if p.get("week") else ""))
    L.append("")
    if w.get("sectors_top"):
        L.append("<b>🏆 Best sectors</b>")
        L += ["%d. %s  %s" % (i, esc(r["sector"]), _sgn(r["pct"])) for i, r in enumerate(w["sectors_top"], 1)]
        L.append("<b>🥀 Weakest sectors</b>")
        L += ["%d. %s  %s" % (i, esc(r["sector"]), _sgn(r["pct"])) for i, r in enumerate(w["sectors_bottom"], 1)]
        L.append("")
    if w.get("gainers"):
        L.append("<b>🚀 Nifty 50 — top 5 gainers</b>")
        L += ["%s %s  %s" % (_dot(r["pct"]), esc(r["sym"]), _sgn(r["pct"])) for r in w["gainers"]]
        L.append("<b>🔻 Nifty 50 — top 5 losers</b>")
        L += ["%s %s  %s" % (_dot(r["pct"]), esc(r["sym"]), _sgn(r["pct"])) for r in w["losers"]]
        L.append("")
    fx = w.get("fx") or {}
    if fx:
        L.append("<b>💱 Rupee &amp; commodities</b>")
        u = fx.get("USD/INR")
        if u:
            L.append("%s USD/INR %s → %s (%s) — <b>rupee %s</b>" % ("🔴" if u["pct"] > 0 else "🟢" if u["pct"] < 0 else "⚪", _fmt(u["prev"]), _fmt(u["close"]), _sgn(u["pct"]),
                                                              "weakened" if u["pct"] > 0.02 else "strengthened" if u["pct"] < -0.02 else "flat"))
        for nm, cur in (("Brent crude", "$"), ("WTI crude", "$"), ("Gold", "$"), ("Silver", "$")):
            x = fx.get(nm)
            if x:
                L.append("%s %s %s%s (%s) — %s" % (_dot(x["pct"]), nm, cur, _fmt(x["close"]), _sgn(x["pct"]), "up" if x["pct"] > 0 else "down" if x["pct"] < 0 else "flat"))
        L.append("")
    uni = w.get("universe") or 0
    for key, head, verb in (("highs", "📈 New 52-week highs this week", "high"), ("lows", "📉 New 52-week lows this week", "low")):
        xs = w.get(key) or []
        L.append("<b>%s</b> — %d stock%s (of %d, Nifty 500 + next 500)" % (head, len(xs), "" if len(xs) == 1 else "s", uni))
        if xs:
            shown = xs[:20]
            L.append(", ".join("%s %s" % (esc(r["sym"]), _sgn(r["pct"], 1)) if r.get("pct") is not None else esc(r["sym"]) for r in shown)
                     + (" … +%d more" % (len(xs) - len(shown)) if len(xs) > len(shown) else ""))
        L.append("")
    L.append("<i>Weekly change = Friday's close vs the previous week's close. Information only — not investment advice.</i>")
    L.append("📊 marketwisdom.co.in")
    return "\n".join(L)


# ── posting ───────────────────────────────────────────────────────────────

def _sent():
    try:
        from database import get_screener_results
        d, _ = get_screener_results("tg_weekend_sent")
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _mark(day):
    from database import save_screener_results
    d = {k: v for k, v in _sent().items() if k >= (day - dt.timedelta(days=14)).isoformat()}
    d[day.isoformat()] = now_ist().strftime("%H:%M")
    save_screener_results("tg_weekend_sent", d)


def _beat(ok, note):
    try:
        import jobs
        jobs.beat("tg_weekend", ok, note)
    except Exception:
        pass


def due(n=None):
    n = n or now_ist()
    return n.weekday() >= 5 and POST_AT <= n.time() <= LATE_UNTIL and n.date().isoformat() not in _sent()


def post(n=None, force=False):
    """Post the wrap now (force = the admin button, any day). Returns (ok, message)."""
    import telegram_push as tg
    n = n or now_ist()
    if not tg.configured("channel"):
        return False, "The Telegram channel isn't set up (TELEGRAM_CHANNEL_ID)."
    if not force and n.date().isoformat() in _sent():
        return False, "Already posted today."
    w = get_or_build(n)
    ok = tg.channel(message(w))
    if ok and not force:
        _mark(n.date())
    _beat(ok, ("posted · week of %s" % w["week"]) if ok else "Telegram refused the post")
    return ok, ("Posted the weekend wrap (week of %s)." % w["week"]) if ok else "Telegram refused the post."


def _loop():
    time.sleep(40)
    tries = {}
    while True:
        try:
            import telegram_push as tg
            n = now_ist()
            if tg.configured("channel") and due(n):
                day = n.date().isoformat()
                cnt, last = tries.get(day, (0, 0.0))
                if cnt < 6 and time.time() - last >= 300:     # up to 6 tries, 5 minutes apart
                    tries[day] = (cnt + 1, time.time())
                    with _lock:
                        if due():
                            try:
                                post()
                            except Exception as e:
                                print(f"[Weekend] {e}")
                                _beat(False, str(e)[:160])
        except Exception as e:
            print(f"[Weekend] loop: {e}")
        time.sleep(60)


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="tg-weekend").start()
