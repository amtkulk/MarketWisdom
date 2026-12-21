"""Options Strategy Radar: reads the live option chain, works out the market view and ranks option
strategies with real strikes, prices, risk, probability and margin.

Idea from github.com/85599/options-strategy-radar, rebuilt for this app and corrected:
  * data from Angel One (NSE's option-chain website blocks cloud servers): live bid/ask, OI, lot sizes
  * implied volatility worked out per strike with Black-76 on the implied forward (put-call parity),
    so it is consistent for indices and stocks alike
  * "cheap" / "rich" premium judged by IV versus the underlying's own realised volatility (HV20),
    not by fixed IV levels that only suit Nifty
  * probability of profit from the full lognormal distribution at expiry (the original treated the
    ATM straddle as one standard deviation, which overstates the odds of every selling strategy)
  * short strikes chosen by delta and moved to the OI walls sellers defend; bull put spread added
  * real margin from Angel's calculator, return on margin, and a liquidity check on every leg
"""
import datetime as dt
import math
import threading
import time

R = 0.065                      # risk-free rate (India, approx.)
INDEX_YF = {"NIFTY": "^NSEI", "BANKNIFTY": "^NSEBANK", "FINNIFTY": "NIFTY_FIN_SERVICE.NS", "MIDCPNIFTY": "NIFTY_MID_SELECT.NS"}
SCREEN_STOCKS = ("RELIANCE", "HDFCBANK", "ICICIBANK", "INFY", "TCS", "SBIN", "ITC", "LT", "AXISBANK", "KOTAKBANK",
                 "BHARTIARTL", "MARUTI", "SUNPHARMA", "BAJFINANCE", "M&M", "HINDUNILVR", "TITAN", "TATASTEEL",
                 "HCLTECH", "ADANIENT")
SPREAD_WARN = 0.08             # bid-ask spread above 8% of the price = thin
SQ2 = math.sqrt(2)
SQ2PI = math.sqrt(2 * math.pi)

_hist = {}                     # symbol -> (fetched_at, closes)
_cache = {}                    # (symbol, expiry, lite) -> (at, result)
_screen = {"rows": None, "at": 0.0, "running": False, "progress": "", "errors": []}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


class RadarError(Exception):
    pass


# ── maths ──────────────────────────────────────────────────────────────────

def ncdf(x):
    return 0.5 * (1 + math.erf(x / SQ2))


def npdf(x):
    return math.exp(-0.5 * x * x) / SQ2PI


def b76(F, K, T, sig, typ):
    """Black-76 price of a European option on the forward F."""
    df = math.exp(-R * T)
    if T <= 0 or sig <= 0:
        return df * max(F - K, 0.0) if typ == "CE" else df * max(K - F, 0.0)
    s = sig * math.sqrt(T)
    d1 = (math.log(F / K) + 0.5 * s * s) / s
    d2 = d1 - s
    if typ == "CE":
        return df * (F * ncdf(d1) - K * ncdf(d2))
    return df * (K * ncdf(-d2) - F * ncdf(-d1))


def implied_vol(price, F, K, T, typ):
    if not price or price <= 0 or T <= 0:
        return None
    intrinsic = b76(F, K, 0, 0, typ) * math.exp(-R * T)
    if price <= intrinsic + 1e-6:
        return None
    lo, hi = 0.005, 4.0
    if b76(F, K, T, hi, typ) < price:
        return None
    for _ in range(60):
        mid = (lo + hi) / 2
        if b76(F, K, T, mid, typ) > price:
            hi = mid
        else:
            lo = mid
    return (lo + hi) / 2


def greeks(F, K, T, sig, typ):
    """Per share: delta, gamma, theta (₹/day), vega (₹ per 1 IV point)."""
    if T <= 0 or not sig:
        itm = (F > K) if typ == "CE" else (F < K)
        return {"delta": (1.0 if itm else 0.0) * (1 if typ == "CE" else -1), "gamma": 0.0, "theta": 0.0, "vega": 0.0}
    s = sig * math.sqrt(T)
    d1 = (math.log(F / K) + 0.5 * s * s) / s
    df = math.exp(-R * T)
    pdf = npdf(d1)
    delta = df * ncdf(d1) if typ == "CE" else df * (ncdf(d1) - 1)
    return {"delta": delta, "gamma": df * pdf / (F * s), "theta": -(df * F * pdf * sig / (2 * math.sqrt(T))) / 365,
            "vega": df * F * pdf * math.sqrt(T) / 100}


def ema(vals, n):
    if len(vals) < n:
        return None
    k = 2 / (n + 1)
    e = sum(vals[:n]) / n
    for v in vals[n:]:
        e = v * k + e * (1 - k)
    return e


def rsi(vals, n=14):
    if len(vals) < n + 1:
        return None
    g = l = 0.0
    for i in range(1, n + 1):
        d = vals[i] - vals[i - 1]
        g += max(d, 0)
        l += max(-d, 0)
    ag, al = g / n, l / n
    for i in range(n + 1, len(vals)):
        d = vals[i] - vals[i - 1]
        ag = (ag * (n - 1) + max(d, 0)) / n
        al = (al * (n - 1) + max(-d, 0)) / n
    return 100.0 if al == 0 else 100 - 100 / (1 + ag / al)


def hv(closes, n=20):
    if len(closes) < n + 1:
        return None
    r = [math.log(closes[i] / closes[i - 1]) for i in range(len(closes) - n, len(closes)) if closes[i - 1] > 0]
    if len(r) < 5:
        return None
    m = sum(r) / len(r)
    return math.sqrt(sum((x - m) ** 2 for x in r) / (len(r) - 1)) * math.sqrt(252) * 100


# ── data ───────────────────────────────────────────────────────────────────

def daily_closes(sym):
    """About a year of daily closes from Yahoo, kept for 6 hours."""
    c = _hist.get(sym)
    if c and time.time() - c[0] < 6 * 3600:
        return c[1]
    closes = []
    try:
        import yfinance as yf
        tick = INDEX_YF.get(sym) or (sym.replace("&", "_") + ".NS")
        df = yf.download(tick, period="1y", interval="1d", progress=False, auto_adjust=False, threads=False)
        col = df["Close"]
        if hasattr(col, "columns"):
            col = col.iloc[:, 0]
        closes = [float(x) for x in col.dropna().tolist()]
    except Exception as e:
        print(f"[Radar] history {sym}: {e}")
    _hist[sym] = (time.time(), closes)
    return closes


def _years_to(expiry_iso, n):
    e = dt.datetime.strptime(expiry_iso, "%Y-%m-%d").replace(hour=15, minute=30)
    return max((e - n).total_seconds(), 3 * 3600) / (365 * 86400)


def _mid(q):
    if not q:
        return None
    b, a, l = q.get("bid"), q.get("ask"), q.get("ltp")
    if b and a and a >= b > 0:
        return round((a + b) / 2, 2)
    return l or b or a


def load_chain(sym, expiry, each_side):
    import angel
    sk = angel.spot_key(sym)
    if not sk:
        raise RadarError("No live price for %s." % sym)
    ch = angel.chain_contracts(sym, expiry)
    if not ch:
        raise RadarError("No option contracts for %s %s." % (sym, expiry))
    q0 = angel.quotes([sk], max_age=10).get(sk) or {}
    spot = q0.get("ltp")
    if not spot:
        raise RadarError("No live price for %s right now." % sym)
    strikes = sorted(ch)
    i0 = min(range(len(strikes)), key=lambda i: abs(strikes[i] - spot))
    pick = strikes[max(0, i0 - each_side): i0 + each_side + 1]
    keys, where = [], {}
    for k in pick:
        for typ in ("CE", "PE"):
            c = ch[k].get(typ)
            if c:
                key = ("NFO", str(c[0]))
                keys.append(key)
                where[key] = (k, typ, c)
    qs = angel.quotes(keys, max_age=15)
    grid = {}
    for key, (k, typ, c) in where.items():
        q = qs.get(key) or {}
        grid.setdefault(k, {})[typ] = {"token": str(c[0]), "tsym": c[1], "lot": int(c[5]), "ltp": q.get("ltp"),
                                       "bid": q.get("bid"), "ask": q.get("ask"), "mid": _mid(q), "oi": q.get("oi") or 0,
                                       "close": q.get("close"), "volume": q.get("volume") or 0}
    return spot, q0, grid


# ── analysis ───────────────────────────────────────────────────────────────

def _nearest(strikes, x):
    return min(strikes, key=lambda k: abs(k - x))


def _label(oi, chg, pct):
    if chg is None or pct is None or abs(chg) < max(0.02 * (oi or 0), 1):
        return None
    if chg > 0:
        return "Long buildup" if pct >= 0 else "Short buildup"
    return "Short covering" if pct >= 0 else "Long unwinding"


def _prev_day(today):
    d = today - dt.timedelta(days=1)
    for _ in range(10):
        try:
            import daytrader_core as core
            ok = core.trading_day(d)[0]
        except Exception:
            ok = d.weekday() < 5
        if ok:
            return d
        d -= dt.timedelta(days=1)
    return d


def _prev_oi(sym, expiry):
    """Strike-wise OI at the end of the previous trading day (the base for 'change in OI').
    Usually that's NSE's latest end-of-day file; but once today's file is out (evening), the latest
    file IS today, so the previous trading day's file is used instead."""
    try:
        import fo_bhav
        today = now_ist().date()
        d = fo_bhav.latest() or {}
        if not (d.get("trade_date") and d["trade_date"] < today.isoformat()):
            d = fo_bhav.for_date(_prev_day(today)) or {}
        rows = ((d.get("strikes") or {}).get(sym) or {}).get(expiry) or {}
        return {float(k): v for k, v in rows.items()}
    except Exception as e:
        print(f"[Radar] previous OI: {e}")
    return {}


def analyze(sym, expiry=None, lite=False, oi_only=False):
    import angel
    import fo_bhav
    sym = (sym or "NIFTY").upper().strip()
    n = now_ist()
    exps = angel.expiries(sym)
    if not exps:
        raise RadarError("%s has no F&O contracts." % sym)
    near = expiry if expiry in exps else exps[0]
    if near == n.date().isoformat() and n.time() >= dt.time(15, 30) and len(exps) > 1:
        near = exps[1]
    monthly = fo_bhav.pick_expiries(exps, n.date())[1]
    T = _years_to(near, n)
    dte = (dt.date.fromisoformat(near) - n.date()).days
    is_index = sym in INDEX_YF
    spot, sq, grid = load_chain(sym, near, 12 if lite else (40 if is_index else 25))
    strikes = sorted(k for k in grid if grid[k].get("CE") and grid[k].get("PE"))
    if len(strikes) < 5:
        raise RadarError("Too few strikes with prices for %s." % sym)
    step = min(b - a for a, b in zip(strikes, strikes[1:])) or 1
    lot = next(iter(grid[strikes[0]].values()))["lot"]

    # implied forward from put-call parity at the strikes nearest the spot
    df = math.exp(-R * T)
    fwd = []
    for k in sorted(strikes, key=lambda k: abs(k - spot))[:3]:
        c, p = grid[k]["CE"]["mid"], grid[k]["PE"]["mid"]
        if c and p:
            fwd.append(k + (c - p) / df)
    F = sorted(fwd)[len(fwd) // 2] if fwd else spot * math.exp(R * T)
    if abs(F / spot - 1) > 0.03:
        F = spot * math.exp(R * T)
    atm = _nearest(strikes, F)

    for k in strikes:                                   # IV per contract
        for typ in ("CE", "PE"):
            g = grid[k][typ]
            g["iv"] = implied_vol(g["mid"], F, k, T, typ)
    smile = {}
    for k in strikes:                                   # out-of-the-money side is the cleaner quote
        a, b = grid[k]["CE"]["iv"], grid[k]["PE"]["iv"]
        smile[k] = (a if k >= F else b) or a or b
    ivs = [x for x in (grid[atm]["CE"]["iv"], grid[atm]["PE"]["iv"]) if x]
    atm_iv = sum(ivs) / len(ivs) if ivs else None
    if not atm_iv:
        raise RadarError("Could not work out implied volatility for %s (no clean prices)." % sym)
    sd_move = F * atm_iv * math.sqrt(T)                 # one standard deviation to expiry
    straddle = (grid[atm]["CE"]["mid"] or 0) + (grid[atm]["PE"]["mid"] or 0)

    term_iv = None
    if not lite and not oi_only and monthly and monthly != near:
        try:
            s2, _, g2 = load_chain(sym, monthly, 3)
            T2 = _years_to(monthly, n)
            k2 = _nearest(sorted(g2), s2)
            iv2 = [implied_vol(g2[k2][t]["mid"], s2 * math.exp(R * T2), k2, T2, t) for t in ("CE", "PE") if g2[k2].get(t)]
            iv2 = [x for x in iv2 if x]
            term_iv = sum(iv2) / len(iv2) if iv2 else None
        except Exception as e:
            print(f"[Radar] term {sym}: {e}")

    # OI, PCR, walls, buildup
    prev = _prev_oi(sym, near) if is_index else {}
    tot_ce = sum(grid[k]["CE"]["oi"] for k in strikes)
    tot_pe = sum(grid[k]["PE"]["oi"] for k in strikes)
    pcr = round(tot_pe / tot_ce, 2) if tot_ce else None
    above = [k for k in strikes if k >= spot] or strikes
    below = [k for k in strikes if k <= spot] or strikes
    res = max(above, key=lambda k: grid[k]["CE"]["oi"])
    sup = max(below, key=lambda k: grid[k]["PE"]["oi"])
    res2 = max([k for k in above if k > res] or [res], key=lambda k: grid[k]["CE"]["oi"])
    sup2 = max([k for k in below if k < sup] or [sup], key=lambda k: grid[k]["PE"]["oi"])
    near_k = sorted(strikes, key=lambda k: abs(k - spot))[:7]
    w_ce = w_pe = None
    if prev:
        w_ce = sum(grid[k]["CE"]["oi"] - (prev.get(k) or [0, 0])[0] for k in near_k if k in prev)
        w_pe = sum(grid[k]["PE"]["oi"] - (prev.get(k) or [0, 0])[1] for k in near_k if k in prev)

    if oi_only:                                         # just the open-interest picture (Nifty Analysis page)
        return {"symbol": sym, "spot": round(spot, 2), "expiry": near, "expiries": exps[:8], "lot": lot, "is_index": is_index,
                "atm": atm, "pcr": pcr, "support": sup, "support2": sup2, "resistance": res, "resistance2": res2,
                "chain": _chain_view(grid, strikes, spot, prev, F, T, lot, smile, atm_iv),
                "updated": n.strftime("%d %b %Y, %I:%M %p")}

    closes = [] if lite and not is_index else daily_closes(sym)
    trend = {"available": False}
    h20 = None
    if len(closes) >= 60:
        live = closes + [spot] if abs(closes[-1] / spot - 1) > 0.0015 else closes[:-1] + [spot]
        trend = {"available": True, "ema20": round(ema(live, 20), 2), "ema50": round(ema(live, 50), 2),
                 "rsi": round(rsi(live), 1)}
        h20 = hv(closes, 20)
    chg1d = round((spot / sq["close"] - 1) * 100, 2) if sq.get("close") else None

    # ── market view ──
    d, why = 0.0, []
    if pcr is not None:
        if pcr >= 1.3: d += 1.5; why.append(("+", "PCR %.2f near the money: put writers dominate" % pcr))
        elif pcr >= 1.1: d += 0.75; why.append(("+", "PCR %.2f: mildly bullish positioning" % pcr))
        elif pcr <= 0.7: d -= 1.5; why.append(("-", "PCR %.2f: call writers dominate" % pcr))
        elif pcr <= 0.9: d -= 0.75; why.append(("-", "PCR %.2f: mildly bearish positioning" % pcr))
    if res > sup:
        pos = (spot - sup) / (res - sup)
        if pos > 0.8: d -= 0.75; why.append(("-", "price is close to the %s call wall (resistance)" % _f(res)))
        elif pos < 0.2: d += 0.75; why.append(("+", "price is close to the %s put wall (support)" % _f(sup)))
    if trend["available"]:
        e20, e50 = trend["ema20"], trend["ema50"]
        if spot > e20 > e50: d += 2; why.append(("+", "price above the 20- and 50-day averages: uptrend"))
        elif spot < e20 < e50: d -= 2; why.append(("-", "price below the 20- and 50-day averages: downtrend"))
        elif spot > e50: d += 1; why.append(("+", "price holding above the 50-day average"))
        elif spot < e50: d -= 1; why.append(("-", "price below the 50-day average"))
        r = trend["rsi"]
        if r >= 70: d -= 0.5; why.append(("-", "RSI %.0f: overbought, chasing is risky" % r))
        elif r >= 55: d += 0.5; why.append(("+", "RSI %.0f: positive momentum" % r))
        elif r <= 30: d += 0.5; why.append(("+", "RSI %.0f: oversold, fresh shorts are risky" % r))
        elif r <= 45: d -= 0.5; why.append(("-", "RSI %.0f: weak momentum" % r))
    if chg1d is not None:
        if chg1d >= 1: d += 1; why.append(("+", "up %.1f%% today" % chg1d))
        elif chg1d >= 0.4: d += 0.5; why.append(("+", "up %.1f%% today" % chg1d))
        elif chg1d <= -1: d -= 1; why.append(("-", "down %.1f%% today" % abs(chg1d)))
        elif chg1d <= -0.4: d -= 0.5; why.append(("-", "down %.1f%% today" % abs(chg1d)))
    if w_ce is not None and (w_ce > 0 or w_pe > 0):
        if w_pe > 1.5 * max(w_ce, 1): d += 1; why.append(("+", "today puts are being written far more than calls near the money"))
        elif w_ce > 1.5 * max(w_pe, 1): d -= 1; why.append(("-", "today calls are being written far more than puts near the money"))

    iv_pct = atm_iv * 100
    ratio = (iv_pct / h20) if h20 else None
    regime = "fair"
    if ratio is not None:
        if ratio >= 1.25: regime = "rich"; why.append(("v", "IV %.1f%% vs realised %.1f%%: options are expensive — selling has the edge" % (iv_pct, h20)))
        elif ratio <= 0.9: regime = "cheap"; why.append(("v", "IV %.1f%% vs realised %.1f%%: options are cheap — buying has the edge" % (iv_pct, h20)))
        else: why.append(("v", "IV %.1f%% vs realised %.1f%%: options fairly priced" % (iv_pct, h20)))
    event = False
    if term_iv and atm_iv > term_iv * 1.12:
        event = True; why.append(("v", "this expiry's IV (%.1f%%) is well above the monthly (%.1f%%): an event or expiry move is priced in" % (iv_pct, term_iv * 100)))
    if dte <= 1:
        event = True; why.append(("v", "%s to expiry: big gamma risk, prices can swing fast" % ("expiry day" if dte == 0 else "1 day")))

    if regime == "cheap" and abs(d) <= 1.5:
        view, label = "volatile", "Range now, cheap options — a breakout play"
    elif d >= 1.8: view, label = "bullish", "Bullish"
    elif d <= -1.8: view, label = "bearish", "Bearish"
    elif regime == "rich" or abs(d) <= 0.4: view, label = "neutral", "Range-bound" + (" with rich premiums" if regime == "rich" else "")
    elif d > 0: view, label = "bullish", "Mildly bullish"
    else: view, label = "bearish", "Mildly bearish"
    conf = round(min(abs(d) / 5, 1) * 100) if view in ("bullish", "bearish") else \
        round(min(0.4 + (0.3 if regime != "fair" else 0) + (0.2 if abs(d) < 1 else 0), 1) * 100)

    ctx = dict(sym=sym, F=F, T=T, spot=spot, grid=grid, strikes=strikes, smile=smile, atm=atm, atm_iv=atm_iv,
               step=step, lot=lot, sd=sd_move, res=res, sup=sup, regime=regime, view=view, dte=dte, event=event)
    strats = build_strategies(ctx, with_margin=not lite)

    out = {"symbol": sym, "spot": round(spot, 2), "forward": round(F, 2), "expiry": near, "monthly": monthly,
           "expiries": exps[:8], "dte": dte, "lot": lot, "step": step, "is_index": is_index,
           "chg1d": chg1d, "pcr": pcr, "support": sup, "support2": sup2, "resistance": res, "resistance2": res2,
           "atm": atm, "atm_iv": round(iv_pct, 2), "term_iv": round(term_iv * 100, 2) if term_iv else None,
           "hv20": round(h20, 2) if h20 else None, "iv_hv": round(ratio, 2) if ratio else None, "regime": regime,
           "sd_move": round(sd_move, 1), "sd_pct": round(sd_move / F * 100, 2), "straddle": round(straddle, 2),
           "range_1sd": [round(F - sd_move), round(F + sd_move)], "trend": trend, "view": view, "view_label": label,
           "score": round(d, 2), "confidence": conf, "event": event, "reasons": why,
           "writing_today": {"ce": w_ce, "pe": w_pe} if w_ce is not None else None,
           "strategies": strats, "updated": n.strftime("%d %b %Y, %I:%M %p")}
    if not lite:
        out["chain"] = _chain_view(grid, strikes, spot, prev, F, T, lot, smile, atm_iv)
        out["iv_rank"] = _iv_history(sym, term_iv or atm_iv)
    return out


def _f(x):
    return "{:,.0f}".format(x) if x == int(x) else "{:,.1f}".format(x)


def _chain_view(grid, strikes, spot, prev, F, T, lot, smile, atm_iv):
    """Every loaded strike: OI and change (shares and lots), price, IV, Greeks, buildup, strike PCR."""
    rows = []
    for k in sorted(strikes):
        row = {"strike": k}
        for i, typ in enumerate(("CE", "PE")):
            g = grid[k][typ]
            chg = (g["oi"] - prev[k][i]) if k in prev else None
            pct = ((g["ltp"] / g["close"] - 1) * 100) if g.get("ltp") and g.get("close") else None
            iv = g.get("iv") or smile.get(k) or atm_iv
            gk = greeks(F, k, T, iv, typ)
            row[typ.lower()] = {"oi": g["oi"], "lots": round(g["oi"] / lot) if lot else None, "chg": chg,
                                "chg_lots": round(chg / lot) if chg is not None and lot else None,
                                "ltp": g["ltp"], "close": g.get("close"), "iv": round(g["iv"] * 100, 1) if g.get("iv") else None,
                                "pct": round(pct, 1) if pct is not None else None, "label": _label(g["oi"], chg, pct),
                                "delta": round(gk["delta"], 3), "theta": round(gk["theta"], 2), "vega": round(gk["vega"], 2)}
        row["pcr"] = round(row["pe"]["oi"] / row["ce"]["oi"], 2) if row["ce"]["oi"] else None
        rows.append(row)
    return rows


def _iv_history(sym, iv):
    """Keep one IV reading per day; IV rank once 20 days are collected."""
    try:
        from database import get_screener_results, save_screener_results
        key = "radar_iv:" + sym
        h, _ = get_screener_results(key)
        h = h if isinstance(h, dict) else {}
        h[now_ist().date().isoformat()] = round(iv * 100, 2)
        h = dict(sorted(h.items())[-260:])
        save_screener_results(key, h)
        vals = list(h.values())
        if len(vals) < 20:
            return {"days": len(vals), "need": 20}
        lo, hi = min(vals), max(vals)
        cur = vals[-1]
        return {"days": len(vals), "rank": round((cur - lo) / (hi - lo) * 100) if hi > lo else 50,
                "pctl": round(sum(1 for v in vals if v < cur) / len(vals) * 100), "low": lo, "high": hi}
    except Exception as e:
        print(f"[Radar] IV history: {e}")
        return None


# ── strategies ─────────────────────────────────────────────────────────────

def _delta_strike(ctx, typ, target, side):
    """Strike whose |delta| is closest to target, on the out-of-the-money side."""
    F, T = ctx["F"], ctx["T"]
    cands = [k for k in ctx["strikes"] if (k > F if typ == "CE" else k < F)] or ctx["strikes"]
    return min(cands, key=lambda k: abs(abs(greeks(F, k, T, ctx["smile"].get(k) or ctx["atm_iv"], typ)["delta"]) - target))


def _short_strike(ctx, typ, target):
    """Delta-based short strike, moved out to the OI wall when the wall is a reasonable distance away."""
    k = _delta_strike(ctx, typ, target, "sell")
    wall = ctx["res"] if typ == "CE" else ctx["sup"]
    dw = abs(greeks(ctx["F"], wall, ctx["T"], ctx["smile"].get(wall) or ctx["atm_iv"], typ)["delta"])
    further = wall > k if typ == "CE" else wall < k
    if further and 0.1 <= dw <= 0.35:
        return wall, True
    return k, False


def _wing(ctx, k, typ, width):
    tgt = k + width if typ == "CE" else k - width
    side = [x for x in ctx["strikes"] if (x > k if typ == "CE" else x < k)]
    return _nearest(side, tgt) if side else None


def _leg(ctx, k, typ, action):
    g = ctx["grid"][k][typ]
    px = (g["ask"] if action == "BUY" else g["bid"]) or g["mid"] or g["ltp"]
    if not px:
        return None
    spread = ((g["ask"] - g["bid"]) / g["mid"]) if g.get("bid") and g.get("ask") and g.get("mid") else None
    iv = g.get("iv") or ctx["smile"].get(k) or ctx["atm_iv"]
    gk = greeks(ctx["F"], k, ctx["T"], iv, typ)
    return {"action": action, "type": typ, "strike": k, "price": round(px, 2), "token": g["token"], "tsym": g["tsym"],
            "lot": g["lot"], "bid": g["bid"], "ask": g["ask"], "oi": g["oi"], "iv": round(iv * 100, 1),
            "delta": round(gk["delta"], 3), "spread_pct": round(spread * 100, 1) if spread is not None else None,
            "_g": gk}


def payoff(legs, S):
    v = 0.0
    for l in legs:
        intr = max(S - l["strike"], 0) if l["type"] == "CE" else max(l["strike"] - S, 0)
        v += (intr - l["price"]) if l["action"] == "BUY" else (l["price"] - intr)
    return v


def _stats(ctx, legs):
    """Max profit / loss, breakevens and probability of profit at expiry (lognormal, ATM IV)."""
    F, sig, T = ctx["F"], ctx["atm_iv"], ctx["T"]
    s = sig * math.sqrt(T)
    lo, hi = F * math.exp(-5 * s), F * math.exp(5 * s)
    ks = sorted({l["strike"] for l in legs})
    pts = sorted(set([lo, hi] + ks + [lo + (hi - lo) * i / 600 for i in range(601)]))
    vals = [payoff(legs, x) for x in pts]
    calls = sum((1 if l["action"] == "BUY" else -1) for l in legs if l["type"] == "CE")
    puts = sum((1 if l["action"] == "BUY" else -1) for l in legs if l["type"] == "PE")
    mp = max(vals)
    ml = min(vals)
    unl_profit = calls > 0
    unl_loss = calls < 0
    if puts < 0:                                        # short puts: worst case is the price going to zero
        ml = min(ml, payoff(legs, 0.0))
    to_zero = puts > 0 and payoff(legs, 0.0) > mp * 1.5
    if puts > 0:
        mp = max(mp, payoff(legs, 0.0))
    bes = []
    for i in range(1, len(pts)):
        a, b = vals[i - 1], vals[i]
        if (a < 0 <= b) or (a >= 0 > b):
            x = pts[i - 1] + (pts[i] - pts[i - 1]) * (0 - a) / (b - a) if b != a else pts[i]
            if not bes or abs(x - bes[-1]) > F * 1e-4:
                bes.append(round(x, 1))
    pop = 0.0
    for i in range(1, len(pts)):                        # probability-weighted share of the range that wins
        x0, x1 = pts[i - 1], pts[i]
        pm = payoff(legs, (x0 + x1) / 2)
        if pm > 0:
            z0 = (math.log(x0 / F) + 0.5 * s * s) / s
            z1 = (math.log(x1 / F) + 0.5 * s * s) / s
            pop += ncdf(z1) - ncdf(z0)
    if vals[-1] > 0:
        pop += 1 - ncdf((math.log(hi / F) + 0.5 * s * s) / s)
    if vals[0] > 0:
        pop += ncdf((math.log(lo / F) + 0.5 * s * s) / s)
    return {"max_profit": None if unl_profit else round(mp, 2), "max_loss": None if unl_loss else round(-ml, 2),
            "unlimited_profit": unl_profit or to_zero, "unlimited_loss": unl_loss, "breakevens": bes, "pop": round(pop * 100)}


CATALOG = [
    ("bull_call_spread", "Bull Call Spread", "bullish", "Buy an at-the-money call, sell a higher call. Gains if the price rises; cost and risk are capped."),
    ("bull_put_spread", "Bull Put Spread", "bullish", "Sell a put below the market (at the put wall where possible) and buy a lower put as insurance. Earns the premium if the price stays above the sold strike."),
    ("long_call", "Long Call", "bullish", "Buy an at-the-money call. Unlimited upside on a strong rally; time decay works against you every day."),
    ("bear_put_spread", "Bear Put Spread", "bearish", "Buy an at-the-money put, sell a lower put. Gains if the price falls; cost and risk are capped."),
    ("bear_call_spread", "Bear Call Spread", "bearish", "Sell a call above the market (at the call wall where possible) and buy a higher call as insurance. Earns the premium if the price stays below the sold strike."),
    ("long_put", "Long Put", "bearish", "Buy an at-the-money put. Big gains on a sharp fall; time decay works against you."),
    ("iron_condor", "Iron Condor", "neutral", "Sell a call above and a put below the market, buy further strikes on both sides. Earns the premium if the price stays in the range; loss is capped."),
    ("iron_butterfly", "Iron Butterfly", "neutral", "Sell the at-the-money call and put, buy wings on both sides. Bigger premium than a condor but a narrower winning zone; loss is capped."),
    ("short_strangle", "Short Strangle", "neutral", "Sell a call above and a put below the market with no protection. Largest premium for a range — but the loss is unlimited if the price runs."),
    ("short_straddle", "Short Straddle", "neutral", "Sell the at-the-money call and put. The most premium and the most risk: loses on any big move. For experienced traders with strict stops."),
    ("long_straddle", "Long Straddle", "volatile", "Buy the at-the-money call and put. Profits from a big move either way; loses if the price stays still."),
    ("long_strangle", "Long Strangle", "volatile", "Buy an out-of-the-money call and put. Cheaper than a straddle but needs a bigger move."),
]


def build_strategies(ctx, with_margin=True):
    atm, step = ctx["atm"], ctx["step"]
    width = max(step, round(ctx["sd"] * 0.5 / step) * step)
    debit_w = max(step, round(ctx["sd"] * 0.75 / step) * step)
    out = []

    def L(k, t, a):
        return _leg(ctx, k, t, a) if k is not None and k in ctx["grid"] and ctx["grid"][k].get(t) else None

    plans = {}
    sc, scw = _short_strike(ctx, "CE", 0.25)
    sp, spw = _short_strike(ctx, "PE", 0.25)
    ic_c, icw_c = _short_strike(ctx, "CE", 0.16)
    ic_p, icw_p = _short_strike(ctx, "PE", 0.16)
    plans["bull_call_spread"] = [L(atm, "CE", "BUY"), L(_wing(ctx, atm, "CE", debit_w), "CE", "SELL")]
    plans["bull_put_spread"] = [L(sp, "PE", "SELL"), L(_wing(ctx, sp, "PE", width), "PE", "BUY")]
    plans["long_call"] = [L(atm, "CE", "BUY")]
    plans["bear_put_spread"] = [L(atm, "PE", "BUY"), L(_wing(ctx, atm, "PE", debit_w), "PE", "SELL")]
    plans["bear_call_spread"] = [L(sc, "CE", "SELL"), L(_wing(ctx, sc, "CE", width), "CE", "BUY")]
    plans["long_put"] = [L(atm, "PE", "BUY")]
    plans["iron_condor"] = [L(_wing(ctx, ic_p, "PE", width), "PE", "BUY"), L(ic_p, "PE", "SELL"), L(ic_c, "CE", "SELL"), L(_wing(ctx, ic_c, "CE", width), "CE", "BUY")]
    fly_w = max(width, round((ctx["grid"][atm]["CE"]["mid"] + ctx["grid"][atm]["PE"]["mid"]) / step) * step) if ctx["grid"][atm]["CE"]["mid"] and ctx["grid"][atm]["PE"]["mid"] else width
    plans["iron_butterfly"] = [L(_wing(ctx, atm, "PE", fly_w), "PE", "BUY"), L(atm, "PE", "SELL"), L(atm, "CE", "SELL"), L(_wing(ctx, atm, "CE", fly_w), "CE", "BUY")]
    plans["short_strangle"] = [L(ic_p, "PE", "SELL"), L(ic_c, "CE", "SELL")]
    plans["short_straddle"] = [L(atm, "PE", "SELL"), L(atm, "CE", "SELL")]
    plans["long_straddle"] = [L(atm, "CE", "BUY"), L(atm, "PE", "BUY")]
    plans["long_strangle"] = [L(_delta_strike(ctx, "PE", 0.25, "buy"), "PE", "BUY"), L(_delta_strike(ctx, "CE", 0.25, "buy"), "CE", "BUY")]
    walls = {"bull_put_spread": spw, "bear_call_spread": scw, "iron_condor": icw_c or icw_p, "short_strangle": icw_c or icw_p}

    lot = ctx["lot"]
    for key, name, group, desc in CATALOG:
        legs = plans.get(key) or []
        if not legs or any(l is None for l in legs):
            continue
        if len({(l["strike"], l["type"]) for l in legs}) < len(legs):
            continue
        net = sum(l["price"] * (1 if l["action"] == "SELL" else -1) for l in legs)
        st = _stats(ctx, legs)
        g = {"delta": 0.0, "gamma": 0.0, "theta": 0.0, "vega": 0.0}
        for l in legs:
            sgn = 1 if l["action"] == "BUY" else -1
            for k2 in g:
                g[k2] += sgn * l["_g"][k2]
        thin = [l for l in legs if l["spread_pct"] is None or l["spread_pct"] > SPREAD_WARN * 100]
        s = {"key": key, "name": name, "group": group, "desc": desc, "credit": net > 0,
             "net": round(abs(net), 2), "net_lot": round(abs(net) * lot), "lot": lot,
             "max_profit_lot": round(st["max_profit"] * lot) if st["max_profit"] is not None and not st["unlimited_profit"] else None,
             "max_loss_lot": round(st["max_loss"] * lot) if st["max_loss"] is not None else None,
             "unlimited_profit": st["unlimited_profit"], "unlimited_loss": st["unlimited_loss"],
             "naked": any(l["action"] == "SELL" for l in legs) and (st["unlimited_loss"] or key in ("short_strangle", "short_straddle")),
             "breakevens": st["breakevens"], "pop": st["pop"],
             "greeks": {"delta": round(g["delta"] * lot, 1), "theta": round(g["theta"] * lot), "vega": round(g["vega"] * lot),
                        "gamma": round(g["gamma"] * lot, 4)},
             "thin": [("%s %s" % (_f(l["strike"]), l["type"])) for l in thin], "at_wall": bool(walls.get(key)),
             "legs": [{k: v for k, v in l.items() if k != "_g"} for l in legs]}
        if s["max_profit_lot"] and s["max_loss_lot"]:
            s["reward_risk"] = round(s["max_profit_lot"] / s["max_loss_lot"], 2)
        out.append(s)

    if with_margin:
        for s in out:
            if s["credit"] or s["unlimited_loss"]:
                s["margin"], s["margin_src"] = _margin(ctx, s["legs"])
                if s["margin"] and s.get("max_profit_lot"):
                    s["rom"] = round(s["max_profit_lot"] / s["margin"] * 100, 1)
            else:
                s["margin"], s["margin_src"] = s["net_lot"], "premium paid"
    rank(ctx, out)
    return out


def _margin(ctx, legs):
    try:
        import paper
        pos = [{"token": l["token"], "tsym": l["tsym"], "kind": l["type"], "strike": l["strike"], "lot": l["lot"],
                "qty": l["lot"] * (1 if l["action"] == "BUY" else -1), "avg": l["price"], "exch": "NFO",
                "und": ctx["sym"], "expiry": "x", "cls": "IDX" if ctx["sym"] in INDEX_YF else "STK"} for l in legs]
        amt, src = paper.margin_required(pos, spots={ctx["sym"]: ctx["spot"]}, ltps={l["token"]: l["price"] for l in legs})
        return round(amt), ("Angel One" if "Angel" in src else "estimate")
    except Exception as e:
        print(f"[Radar] margin: {e}")
        return None, None


def rank(ctx, strats):
    view, regime, dte, event = ctx["view"], ctx["regime"], ctx["dte"], ctx["event"]
    opposite = {"bullish": "bearish", "bearish": "bullish"}.get(view)
    for s in strats:
        k, g = s["key"], s["group"]
        fit, note = "viable", "Possible, but not the best match for today's read"
        if g == view:
            fit, note = "recommended", "Fits the %s read" % view
            if k in ("long_call", "long_put") and regime == "rich":
                fit, note = "caution", "Buying expensive options — a spread is cheaper"
            if k in ("bull_call_spread", "bear_put_spread") and regime == "rich":
                fit, note = "viable", "Works, but options are expensive — the credit spread is the better way"
            if k in ("bull_put_spread", "bear_call_spread") and regime == "cheap":
                fit, note = "viable", "Works, but premiums are thin — the debit spread is the better way"
            if k in ("short_strangle", "short_straddle"):
                fit, note = ("caution", "Unlimited risk — prefer the iron condor / butterfly") if regime != "rich" or event else \
                            ("viable", "Rich premiums, but the loss is unlimited — use strict stops")
            if g == "neutral" and regime == "cheap":
                fit, note = "caution", "Premiums are thin for selling"
            if g == "volatile" and regime == "rich":
                fit, note = "caution", "Buying options that are already expensive"
        elif opposite and g == opposite:
            fit, note = "avoid", "Against today's market read"
        elif view == "volatile" and g == "neutral":
            fit, note = "avoid", "Selling premium when a big move is likely"
        elif view == "neutral" and g == "volatile" and regime != "cheap":
            fit, note = "avoid", "Paying for a move the market isn't expecting"
        elif view in ("bullish", "bearish") and g == "neutral" and regime == "rich" and k == "iron_condor":
            fit, note = "viable", "A range trade if the move stalls"
        if s["naked"] and dte <= 1 and fit in ("recommended", "viable"):
            fit, note = "caution", "Unprotected selling into expiry: gamma risk"
        if s["thin"] and fit == "recommended":
            note += " · check liquidity: wide bid-ask on " + ", ".join(s["thin"])
        s["fit"], s["fit_note"] = fit, note
    order = {"recommended": 0, "viable": 1, "caution": 2, "avoid": 3}
    strats.sort(key=lambda s: (order[s["fit"]], -(s.get("pop") or 0)))


# ── cached entry points ───────────────────────────────────────────────────

def get(sym, expiry=None, force=False):
    key = (sym, expiry)
    c = _cache.get(key)
    if c and not force and time.time() - c[0] < 45:
        return c[1]
    out = analyze(sym, expiry)
    _cache[key] = (time.time(), out)
    if len(_cache) > 80:
        for k in sorted(_cache, key=lambda k: _cache[k][0])[:20]:
            _cache.pop(k, None)
    return out


_oi_cache = {}
_oi_lock = threading.Lock()


def oi_chain(sym="NIFTY", expiry=None, ttl=60):
    """Open interest by strike for the Nifty page: one shared build at most every minute per expiry."""
    key = (sym, expiry)
    c = _oi_cache.get(key)
    if c and time.time() - c[0] < ttl:
        return c[1]
    with _oi_lock:
        c = _oi_cache.get(key)
        if c and time.time() - c[0] < ttl:
            return c[1]
        out = analyze(sym, expiry, oi_only=True)
        _oi_cache[key] = (time.time(), out)
        if len(_oi_cache) > 10:
            _oi_cache.pop(min(_oi_cache, key=lambda k: _oi_cache[k][0]), None)
        return out


def screener_list():
    import angel
    have = set(angel.underlyings())
    return [s for s in list(INDEX_YF) + list(SCREEN_STOCKS) if s in have]


def run_screener():
    with _lock:
        if _screen["running"]:
            return False
        _screen.update(running=True, errors=[], progress="starting")
    rows, errs = [], []
    try:
        syms = screener_list()
        for i, sym in enumerate(syms):
            _screen["progress"] = "%d / %d · %s" % (i + 1, len(syms), sym)
            try:
                d = analyze(sym, lite=True)
                top = next((s for s in d["strategies"] if s["fit"] == "recommended"), d["strategies"][0] if d["strategies"] else None)
                rows.append({"symbol": sym, "spot": d["spot"], "chg1d": d["chg1d"], "view": d["view"], "view_label": d["view_label"],
                             "confidence": d["confidence"], "pcr": d["pcr"], "atm_iv": d["atm_iv"], "hv20": d["hv20"],
                             "iv_hv": d["iv_hv"], "regime": d["regime"], "sd_pct": d["sd_pct"], "dte": d["dte"],
                             "expiry": d["expiry"], "support": d["support"], "resistance": d["resistance"], "event": d["event"],
                             "top": top and {"name": top["name"], "pop": top["pop"], "credit": top["credit"], "net_lot": top["net_lot"],
                                             "max_profit_lot": top["max_profit_lot"], "max_loss_lot": top["max_loss_lot"]}})
            except Exception as e:
                errs.append("%s: %s" % (sym, str(e)[:80]))
        rows.sort(key=lambda r: (-r["confidence"], r["symbol"]))
        _screen.update(rows=rows, at=time.time(), errors=errs, generated=now_ist().strftime("%d %b, %I:%M %p"))
        try:
            from database import save_screener_results
            save_screener_results("radar_screen", {"rows": rows, "errors": errs, "generated": _screen["generated"], "at": _screen["at"]})
        except Exception:
            pass
        return True
    finally:
        _screen.update(running=False, progress="")


def screener(refresh=False):
    if _screen["rows"] is None:
        try:
            from database import get_screener_results
            d, _ = get_screener_results("radar_screen")
            if isinstance(d, dict) and d.get("rows") is not None:
                _screen.update(rows=d["rows"], at=d.get("at", 0), errors=d.get("errors", []), generated=d.get("generated"))
        except Exception:
            pass
    stale = time.time() - _screen["at"] > 15 * 60
    if (refresh or stale) and not _screen["running"]:
        threading.Thread(target=run_screener, daemon=True, name="radar-screener").start()
        time.sleep(0.05)
    return {"rows": _screen["rows"] or [], "generated": _screen.get("generated"), "running": _screen["running"],
            "progress": _screen["progress"], "errors": _screen["errors"][:10]}
