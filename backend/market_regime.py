"""Market mood: is this a market to buy stocks in?

Most long setups fail when the whole market is falling, so every scanner page shows this banner.
Four checks, from the daily prices of Nifty, India VIX and the Nifty 500 (plus live Nifty when Angel
answers):
  trend    Nifty above its 50-day average, and that average rising
  fear     India VIX (below 15 calm, above 20 nervous)
  breadth  share of Nifty 500 stocks above their own 50-day average
  highs    stocks at 52-week highs versus 52-week lows
"""
import time

_cache = {"at": 0.0, "val": None}


def _sma(xs, n):
    return sum(xs[-n:]) / n if len(xs) >= n else None


def compute():
    import eod
    data = eod.get(wait=False)
    if not data:
        eod.refresh_soon()
        return {"ready": False, "message": "Market mood is being prepared (first download of daily prices takes a couple of minutes)."}
    nifty = data["index"].get("NIFTY") or {}
    closes = list(nifty.get("c") or [])
    if len(closes) < 60:
        return {"ready": False, "message": "Not enough Nifty history yet."}
    live = None
    try:
        import angel
        if angel.configured():
            sk = angel.spot_key("NIFTY")
            live = (angel.quotes([sk], max_age=30).get(sk) or {}).get("ltp")
    except Exception:
        live = None
    px = live or closes[-1]
    s50 = _sma(closes, 50)
    s50_prev = sum(closes[-60:-10]) / 50
    s20 = _sma(closes, 20)
    vix_c = (data["index"].get("VIX") or {}).get("c") or []
    vix = vix_c[-1] if vix_c else None
    above = tot = highs = lows = adv = dec = 0
    for s in data["stocks"].values():
        c = s["c"]
        if len(c) < 60:
            continue
        tot += 1
        if c[-1] > sum(c[-50:]) / 50:
            above += 1
        yr = c[-250:]
        if c[-1] >= max(yr) * 0.995:
            highs += 1
        if c[-1] <= min(yr) * 1.005:
            lows += 1
        if c[-1] > c[-2]:
            adv += 1
        elif c[-1] < c[-2]:
            dec += 1
    breadth = round(above / tot * 100) if tot else None
    score, checks = 0.0, []

    def chk(name, good, text, pts):
        nonlocal score
        score += pts
        checks.append({"name": name, "good": good, "text": text})

    if px > s50 and s50 >= s50_prev:
        chk("Trend", True, "Nifty %s is above its rising 50-day average (%s)" % (f"{px:,.0f}", f"{s50:,.0f}"), 1.5)
    elif px > s50:
        chk("Trend", None, "Nifty is above its 50-day average, but that average is flattening", 0.5)
    elif s50 >= s50_prev:
        chk("Trend", None, "Nifty has slipped below its 50-day average (%s)" % f"{s50:,.0f}", -0.5)
    else:
        chk("Trend", False, "Nifty is below a falling 50-day average (%s): downtrend" % f"{s50:,.0f}", -1.5)
    if vix is not None:
        if vix < 15:
            chk("Fear", True, "India VIX %.1f: calm market" % vix, 1)
        elif vix <= 20:
            chk("Fear", None, "India VIX %.1f: normal" % vix, 0)
        else:
            chk("Fear", False, "India VIX %.1f: nervous market, bigger swings" % vix, -1)
    if breadth is not None:
        if breadth >= 60:
            chk("Breadth", True, "%d%% of Nifty 500 stocks are above their 50-day average: broad strength" % breadth, 1)
        elif breadth >= 40:
            chk("Breadth", None, "%d%% of Nifty 500 stocks above their 50-day average: mixed" % breadth, 0)
        else:
            chk("Breadth", False, "Only %d%% of Nifty 500 stocks are above their 50-day average: most stocks are weak" % breadth, -1)
    if highs or lows:
        if highs >= 2 * max(lows, 1):
            chk("Highs", True, "%d stocks at 52-week highs vs %d at lows" % (highs, lows), 0.5)
        elif lows >= 2 * max(highs, 1):
            chk("Highs", False, "%d stocks at 52-week lows vs %d at highs" % (lows, highs), -0.5)
        else:
            chk("Highs", None, "%d at 52-week highs, %d at lows" % (highs, lows), 0)
    if score >= 2:
        state, label, advice = "good", "Good market for buying", "Breakout and momentum setups work best now. Normal position sizes."
    elif score >= 0:
        state, label, advice = "careful", "Be careful", "Mixed market: take only the strongest setups, use smaller size and tight stops."
    else:
        state, label, advice = "avoid", "Stay out / stay light", "Most long setups fail in a market like this. Protect capital; wait for the trend to turn."
    return {"ready": True, "state": state, "label": label, "advice": advice, "score": round(score, 1), "checks": checks,
            "nifty": round(px, 2), "live": bool(live), "sma50": round(s50, 2), "sma20": round(s20, 2) if s20 else None,
            "vix": round(vix, 2) if vix else None, "breadth": breadth, "highs": highs, "lows": lows, "adv": adv, "dec": dec,
            "as_of": nifty["d"][-1]}


def get():
    if _cache["val"] and _cache["val"].get("ready") and time.time() - _cache["at"] < 120:
        return _cache["val"]
    v = compute()
    _cache.update(at=time.time(), val=v)
    return v


def state():
    """'good' / 'careful' / 'avoid' / None — for scanners that tighten up in a weak market."""
    try:
        v = get()
        return v.get("state") if v.get("ready") else None
    except Exception:
        return None
