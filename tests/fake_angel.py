"""A fake Angel One feed: NIFTY options/futures (NFO) + CRUDEOIL futures/options and GOLD futures (MCX)."""
import datetime as dt
import angel

def setup(today=dt.date(2026, 12, 2)):
    d = lambda k: (today + dt.timedelta(days=k)).isoformat()
    fo = {"NIFTY": [("50001", "NIFTY26DECFUT", "FUT", d(27), None, 75, 0.1, "IDX")]}
    for i, k in enumerate(range(25000, 26600, 100)):
        fo["NIFTY"] += [("5%04dC" % i, "NIFTY%dCE" % k, "CE", d(7), float(k), 75, 0.05, "IDX"),
                        ("5%04dP" % i, "NIFTY%dPE" % k, "PE", d(7), float(k), 75, 0.05, "IDX")]
    mcx = {"CRUDEOIL": [("70001", "CRUDEOIL18DEC26FUT", "FUT", d(16), None, 100, 1.0, "COM"),
                        ("70002", "CRUDEOIL19JAN27FUT", "FUT", d(48), None, 100, 1.0, "COM")],
           "GOLD": [("80001", "GOLD05FEB27FUT", "FUT", d(65), None, 100, 1.0, "COM")]}
    for i, k in enumerate(range(5800, 6450, 50)):
        mcx["CRUDEOIL"] += [("7%04dC" % i, "CRUDEOIL15DEC26%dCE" % k, "CE", d(13), float(k), 100, 0.1, "COM"),
                            ("7%04dP" % i, "CRUDEOIL15DEC26%dPE" % k, "PE", d(13), float(k), 100, 0.1, "COM")]
    for v in list(fo.values()) + list(mcx.values()):
        v.sort(key=lambda x: (x[3], x[2], x[4] or 0))
    angel._master.update(date="x", eq={"RELIANCE": ("2885", "RELIANCE-EQ", 0.05)}, idx={"NIFTY 50": "99926000"},
                         fo=fo, mcx=mcx, tok=angel._tok_index(fo), mtok=angel._tok_index(mcx), loaded_at="test", error=None)
    angel.load_master = lambda force=False: angel._master
    angel.configured = lambda: True
    PX = {"CRUDEOIL": 6125.0, "GOLD": 131500.0, "NIFTY": 25800.0}

    def price(ex, tok):
        if tok == "99926000": return 25800.0
        name, c = angel.contract(tok, exch="MCX" if ex == "MCX" else "NFO")
        if not c: return None
        s = PX[name] + (8.0 if c[2] == "FUT" and c[3] > d(20) else 0.0)
        if c[2] == "FUT": return s
        intr = max(0, s - c[4]) if c[2] == "CE" else max(0, c[4] - s)
        return round(intr + 40.0 if name == "CRUDEOIL" else intr + 60.0, 2)

    def quotes(keys, max_age=3.0):
        out = {}
        for ex, tok in keys:
            p = price(ex, str(tok))
            if p is not None:
                out[(ex, str(tok))] = {"ltp": p, "bid": round(p - 0.5, 2), "ask": round(p + 0.5, 2), "close": p * 0.99,
                                       "chg_pct": 1.01, "chg": p * 0.01, "oi": 1000, "volume": 5000}
        return out
    angel.quotes = quotes
    calls = []
    def margin(positions):
        calls.append(positions)
        tot = 0.0
        for p in positions:
            name, c = angel.contract(p["token"], exch=p["exchange"])
            val = p["qty"] * (PX[name] if c[2] == "FUT" or p["side"] == "SELL" else p["price"])
            tot += val * (0.12 if c[2] == "FUT" or p["side"] == "SELL" else 1.0)
        return {"total": tot, "components": {}}
    angel.margin = margin
    return PX, calls
