"""Synthetic daily prices for ~60 stocks + Nifty/VIX, ending on a given session."""
import datetime as dt, math, random
import eod
def trading_days(end, n):
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5: out.append(d)
        d -= dt.timedelta(days=1)
    return sorted(out)
def series(days, start, drift, vol, seed, vbase=1e6):
    r = random.Random(seed); c = start; o = []
    for i, d in enumerate(days):
        o_ = c * (1 + r.gauss(0, vol / 3)); c = c * math.exp(r.gauss(drift, vol))
        h = max(o_, c) * (1 + abs(r.gauss(0, vol / 2))); l = min(o_, c) * (1 - abs(r.gauss(0, vol / 2)))
        o.append((d.isoformat(), o_, h, l, c, vbase * (0.6 + r.random())))
    return {"d": [x[0] for x in o], "o": [x[1] for x in o], "h": [x[2] for x in o], "l": [x[3] for x in o], "c": [x[4] for x in o], "v": [x[5] for x in o]}
INDS = ["IT", "Banks", "Pharma", "Auto", "Metals", "FMCG"]
def install(end=dt.date(2026, 12, 11), n=500, nifty_drift=0.0006, vix=13.5, strong=("IT",)):
    days = trading_days(end, n)
    stocks, info = {}, {}
    for i in range(60):
        ind = INDS[i % len(INDS)]
        s = "STK%02d" % i
        stocks[s] = series(days, 100 + i * 7, (0.0015 if ind in strong else 0.0002), 0.02, i)
        info[s] = {"name": s.title() + " Ltd", "industry": ind}
    idx = {"NIFTY": series(days, 22000, nifty_drift, 0.008, 999), "VIX": series(days, vix, 0, 0.0001, 5), "BANKNIFTY": series(days, 50000, 0.0004, 0.01, 7)}
    data = {"at": "t", "session": end.isoformat(), "stocks": stocks, "info": info, "index": idx}
    eod._mem["data"] = data
    eod.last_session = lambda n=None: end
    eod.refresh_soon = lambda: None
    eod.extra = lambda syms, period="6mo": {s: stocks.get(s) for s in syms}
    return data
