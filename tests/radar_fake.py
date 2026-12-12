"""Fake Angel chain for NIFTY (weekly+monthly) and RELIANCE (monthly), priced with Black-76 + smile."""
import math, datetime as dt
import angel, options_radar as O
def setup(spot=25900.0, atm_iv=0.13, now=dt.datetime(2026, 12, 11, 11, 0), stock_spot=1500.0):
    O.now_ist = lambda: now
    angel.now_ist = lambda: now
    S = {"NIFTY": spot, "RELIANCE": stock_spot}
    fo = {"NIFTY": [], "RELIANCE": []}
    toks = {}
    n = [0]
    def add(und, exp, k, t, lot, cls):
        n[0] += 1; tok = str(200000 + n[0])
        c = (tok, "%s%s%g%s" % (und, exp, k, t), t, exp, float(k), lot, 0.05, cls)
        fo[und].append(c); toks[tok] = (und, c)
    for exp in ("2026-12-15", "2026-12-29", "2027-01-26"):
        for k in range(24000, 27801, 50): add("NIFTY", exp, k, "CE", 65, "IDX"); add("NIFTY", exp, k, "PE", 65, "IDX")
    for exp in ("2026-12-29", "2027-01-26"):
        for k in range(1300, 1701, 10): add("RELIANCE", exp, k, "CE", 500, "STK"); add("RELIANCE", exp, k, "PE", 500, "STK")
    angel._master.update(date="x", eq={"RELIANCE": ("2885", "RELIANCE-EQ", 0.05)}, idx={"NIFTY 50": "99926000"}, fo=fo, mcx={},
                         tok=angel._tok_index(fo), mtok={}, loaded_at="t", error=None)
    angel.load_master = lambda force=False: angel._master
    angel.configured = lambda: False
    def iv_of(und, k, F, T, exp):
        base = atm_iv if und == "NIFTY" else 0.24
        if und == "NIFTY" and exp == "2026-12-15": base *= 1.0
        m = math.log(k / F)
        return base * (1 - 1.2 * m + 6 * m * m)        # skew: puts richer
    def quotes(keys, max_age=3.0):
        out = {}
        for ex, tok in keys:
            if tok == "99926000": out[(ex, tok)] = {"ltp": S["NIFTY"], "close": S["NIFTY"] / 1.004}; continue
            if tok == "2885": out[(ex, tok)] = {"ltp": S["RELIANCE"], "close": S["RELIANCE"] / 0.995}; continue
            und, c = toks[tok]
            T = O._years_to(c[3], O.now_ist())
            F = S[und] * math.exp(O.R * T)
            iv = iv_of(und, c[4], F, T, c[3])
            p = O.b76(F, c[4], T, iv, c[2])
            p = max(p, 0.05)
            sp = max(0.05, p * 0.01)
            k = c[4]
            if und == "NIFTY":
                oi = 2_000_000 * math.exp(-((k - (26200 if c[2] == "CE" else 25600)) / 250) ** 2) + 300_000
            else:
                oi = 400_000 * math.exp(-((k - (1550 if c[2] == "CE" else 1450)) / 30) ** 2) + 50_000
            out[(ex, tok)] = {"ltp": round(p, 2), "bid": round(p - sp / 2, 2), "ask": round(p + sp / 2, 2), "oi": oi, "close": round(p * 1.02, 2), "volume": 1000}
        return out
    angel.quotes = quotes
    angel.underlyings = lambda exch="NFO": ["NIFTY", "RELIANCE"]
    up = [24000 * (1.0006 ** i) * (1 + 0.006 * math.sin(i / 3)) for i in range(250)]
    O.daily_closes = lambda sym: [x * (spot / up[-1]) for x in up] if sym == "NIFTY" else [x * (stock_spot / up[-1]) for x in up]
    return S
