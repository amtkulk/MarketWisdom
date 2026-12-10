"""Option writers: who is writing (selling) Nifty calls vs puts today, near the money.

Every few minutes during market hours we read live open interest (OI) from Angel One for strikes
around the spot, for the nearest (weekly) expiry and the monthly expiry. "Writing" at a strike is
today's added OI: live OI minus the OI at yesterday's close (from NSE's end-of-day F&O file; if a
strike isn't in that file, its first reading of the day is used instead).

The page sums that for the ATM strike and 2 strikes either side, and draws calls written vs puts
written through the day. Rising call writing = sellers expect a ceiling (resistance); rising put
writing = sellers expect a floor (support).
"""
import datetime as dt
import os
import statistics
import threading
import time

SYMBOLS = {"NIFTY": 50}            # underlying: strike step
BAND = 10                          # strikes recorded each side of the spot
EVERY = 180                        # seconds between readings
OPEN, CLOSE = dt.time(9, 15), dt.time(15, 31)
_st = {"started": False, "last": 0.0, "err": None}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def market_open(n=None):
    n = n or now_ist()
    return _trading(n.date()) and OPEN <= n.time() <= CLOSE


def _key(sym, day):
    return "oiw:%s:%s" % (sym, day)


def _load(sym, day):
    try:
        from database import get_screener_results
        d, _ = get_screener_results(_key(sym, day))
        return d if isinstance(d, dict) else None
    except Exception:
        return None


def _save(sym, day, doc):
    from database import save_screener_results
    save_screener_results(_key(sym, day), doc)


def pick(sym, today=None):
    """(weekly, monthly) expiry ISO dates from Angel's contract list."""
    import angel
    import fo_bhav
    return fo_bhav.pick_expiries(angel.expiries(sym, today=today), today)


def atm(spot, step):
    return int(round(spot / step) * step)


def snapshot(sym="NIFTY", n=None):
    """Read live OI around the spot for both expiries and append it to today's record."""
    import angel
    n = n or now_ist()
    day = n.date().isoformat()
    step = SYMBOLS[sym]
    sk = angel.spot_key(sym)
    q = angel.quotes([sk]).get(sk) or {}
    spot = q.get("ltp")
    if not spot:
        raise RuntimeError("no spot price from Angel")
    wk, mo = pick(sym, n.date())
    if not wk:
        raise RuntimeError("no expiries")
    centre = atm(spot, step)
    want = {centre + i * step for i in range(-BAND, BAND + 1)}
    keys, where = [], {}
    for exp in dict.fromkeys([wk, mo]):
        ch = angel.chain_contracts(sym, exp)
        for strike in want:
            for typ in ("CE", "PE"):
                c = (ch.get(strike) or ch.get(float(strike)) or {}).get(typ)
                if c:
                    k = ("NFO", str(c[0]))
                    keys.append(k)
                    where[k] = (exp, strike, typ)
    qs = angel.quotes(keys, max_age=30)
    snap = {"t": n.strftime("%H:%M"), "spot": round(spot, 2), "oi": {}}
    for k, (exp, strike, typ) in where.items():
        v = qs.get(k) or {}
        if v.get("oi") is None:
            continue
        cell = snap["oi"].setdefault(exp, {}).setdefault(str(strike), [None, None, None, None])
        i = 0 if typ == "CE" else 1
        cell[i] = v["oi"]
        cell[2 + i] = v.get("ltp")
    if not snap["oi"]:
        raise RuntimeError("Angel returned no open interest")
    with _lock:
        doc = _load(sym, day) or {"sym": sym, "day": day, "step": step, "snaps": []}
        doc["weekly"], doc["monthly"] = wk, mo
        if doc["snaps"] and doc["snaps"][-1]["t"] == snap["t"]:
            doc["snaps"][-1] = snap
        else:
            doc["snaps"].append(snap)
        _save(sym, day, doc)
    return snap


# ── the view ───────────────────────────────────────────────────────────────

def _baseline(sym, exp, day):
    """{strike: (ce_oi, pe_oi)} at the last close before `day`, from NSE's end-of-day file, + its date."""
    try:
        import fo_bhav
        data = fo_bhav.latest()
    except Exception:
        return {}, None
    if not data or not data.get("trade_date") or data["trade_date"] >= day:
        return {}, None
    rows = ((data.get("strikes") or {}).get(sym) or {}).get(exp) or {}
    return {str(int(float(k))): (v[0], v[1]) for k, v in rows.items()}, data["trade_date"]


def _scale(snap_oi, base):
    """Angel's OI and the NSE file's OI should be in the same unit (shares). If they aren't,
    the median ratio at the strikes both have tells us the factor (e.g. the lot size)."""
    r = []
    for s, cell in snap_oi.items():
        b = base.get(s)
        if not b:
            continue
        for i in (0, 1):
            if cell[i] and b[i] and b[i] > 0:
                r.append(cell[i] / b[i])
    if len(r) < 4:
        return 1.0
    m = statistics.median(r)
    return 1.0 if 0.5 <= m <= 2 else m


def view(sym="NIFTY", which="weekly", day=None, width=2):
    """Series of calls vs puts written today (ATM ± width strikes) + a strike table."""
    n = now_ist()
    day = day or n.date().isoformat()
    doc = _load(sym, day)
    if not doc or not doc.get("snaps"):
        # before the first reading today: show the last day we have
        for back in range(1, 8):
            d = (n.date() - dt.timedelta(days=back)).isoformat()
            doc = _load(sym, d)
            if doc and doc.get("snaps"):
                day = d
                break
        else:
            return {"empty": True, "message": "Readings start when the market opens (every 3 minutes from 9:15 AM).",
                    "market_open": market_open(n)}
    exp = doc.get(which) or doc.get("weekly")
    step = doc.get("step") or SYMBOLS.get(sym, 50)
    snaps = [s for s in doc["snaps"] if exp in s["oi"]]
    if not snaps:
        return {"empty": True, "message": "No readings for this expiry yet."}
    last = snaps[-1]
    centre = atm(last["spot"], step)
    strikes = [str(centre + i * step) for i in range(-width, width + 1)]
    base, base_date = _baseline(sym, exp, day)
    first = {}
    for s in snaps:                                   # first reading of the day per strike (fallback baseline)
        for k, cell in s["oi"][exp].items():
            f = first.setdefault(k, [None, None])
            for i in (0, 1):
                if f[i] is None and cell[i] is not None:
                    f[i] = cell[i]
    scale = _scale(snaps[0]["oi"][exp], base) if base else 1.0

    def b0(k, i):
        bb = base.get(k)
        if bb and bb[i]:
            return bb[i] * scale, "close"
        f = first.get(k, [None, None])[i]
        return f, "first"

    times, ce, pe, ce_tot, pe_tot, spot = [], [], [], [], [], []
    used_first = set()
    for s in snaps:
        cc = pp = tc = tp = 0.0
        ok = False
        for k in strikes:
            cell = s["oi"][exp].get(k)
            if not cell:
                continue
            for i in (0, 1):
                if cell[i] is None:
                    continue
                b, how = b0(k, i)
                if b is None:
                    continue
                if how == "first":
                    used_first.add((k, i))
                ok = True
                if i == 0:
                    cc += cell[0] - b
                    tc += cell[0]
                else:
                    pp += cell[1] - b
                    tp += cell[1]
        if ok:
            times.append(s["t"])
            ce.append(round(cc))
            pe.append(round(pp))
            ce_tot.append(round(tc))
            pe_tot.append(round(tp))
            spot.append(s["spot"])
    table = []
    for k in strikes:
        cell = last["oi"][exp].get(k) or [None, None, None, None]
        row = {"strike": int(k), "atm": int(k) == centre}
        for i, t in ((0, "ce"), (1, "pe")):
            b, _ = b0(k, i)
            row[t + "_oi"] = cell[i]
            row[t + "_chg"] = round(cell[i] - b) if cell[i] is not None and b is not None else None
            row[t + "_ltp"] = cell[2 + i]
        table.append(row)
    c_now, p_now = (ce[-1] if ce else 0), (pe[-1] if pe else 0)
    return {"sym": sym, "day": day, "expiry": exp, "which": which, "weekly": doc.get("weekly"), "monthly": doc.get("monthly"),
            "same_contract": doc.get("weekly") == doc.get("monthly"), "atm": centre, "spot": last["spot"], "strikes": [int(x) for x in strikes],
            "times": times, "ce_writing": ce, "pe_writing": pe, "ce_oi": ce_tot, "pe_oi": pe_tot, "spot_series": spot,
            "table": table, "updated": last["t"], "market_open": market_open(n) and day == n.date().isoformat(),
            "baseline": ("close of " + base_date) if base and not used_first else
                        ("first reading today" if not base else "close of %s (first reading for some strikes)" % base_date),
            "reading": reading(c_now, p_now), "pcr_change": round(p_now / c_now, 2) if c_now > 0 and p_now > 0 else None,
            "every_min": EVERY // 60}


def reading(c, p):
    """Plain-language read of today's writing near the money."""
    big = max(abs(c), abs(p))
    if big == 0:
        return {"tone": "neutral", "text": "No fresh writing near the money yet."}
    if c > 0 and p > 0:
        if p >= 1.5 * c:
            return {"tone": "bull", "text": "Put writers are far more active than call writers: sellers are building a floor (support) below the market. Bullish tilt."}
        if c >= 1.5 * p:
            return {"tone": "bear", "text": "Call writers are far more active than put writers: sellers are building a ceiling (resistance) above the market. Bearish tilt."}
        return {"tone": "neutral", "text": "Both calls and puts are being written in similar amounts: sellers expect a range near the current level."}
    if p > 0 >= c:
        return {"tone": "bull", "text": "Puts are being written while calls are being closed (short covering): bullish."}
    if c > 0 >= p:
        return {"tone": "bear", "text": "Calls are being written while puts are being closed (put writers exiting): bearish."}
    return {"tone": "neutral", "text": "Both sides are closing positions (OI falling): writers are stepping back; a bigger move may be coming."}


# ── background reader ─────────────────────────────────────────────────────

def _loop():
    time.sleep(30)
    while True:
        try:
            if market_open():
                import angel
                if angel.configured():
                    for sym in SYMBOLS:
                        snapshot(sym)
                    _st["err"] = None
                _st["last"] = time.time()
        except Exception as e:
            _st["err"] = str(e)[:160]
            print(f"[OI writers] {e}")
        time.sleep(EVERY)


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="oi-writers").start()
