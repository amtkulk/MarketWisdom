"""Sector Pulse: daily sector stats + rotation, live breadth from quotes, intraday race, cached view."""
import sys, os, types, time, math, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.makedirs("/home/claude/mwtest/runs/sector", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/sector")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import fake_eod
END = dt.date(2026, 12, 11)
data = fake_eod.install(end=END, strong=("IT",))
import angel, sector_pulse as sp

sp._trading = lambda d: d.weekday() < 5
NOW = dt.datetime(2026, 12, 14, 11, 0)
sp.now_ist = lambda: NOW

# ── daily ──
d = sp.build_daily()
secs = {r["industry"]: r for r in d["sectors"]}
assert set(secs) == set(fake_eod.INDS), secs.keys()
it = secs["IT"]
assert it["stocks"] == 10 and it["r3m"] > secs["Banks"]["r3m"], (it, secs["Banks"])
assert it["quadrant"] in ("Leading", "Weakening", "Lagging", "Improving") and len(it["trail"]) == 5, it
assert it["rs_x"] > 0, it                                    # the strong sector beats Nifty vs its own average
assert 0 <= it["above50"] <= 100 and it["above200"] is not None
assert sp.build_daily() is d                                 # cached until the daily data changes
assert d["nifty"]["r1m"] is not None and "STK00" in d["stocks"]

# ── live ──
toks = {s: str(1000 + i) for i, s in enumerate(sorted(data["info"]))}
angel._master.update(date="x", eq={s: (t, s + "-EQ", 0.05) for s, t in toks.items()},
                     idx={"NIFTY 50": "99926000", "NIFTY BANK": "99926009", "NIFTY IT": "99926008", "NIFTY AUTO": "99926029"},
                     fo={}, mcx={}, tok={}, mtok={}, loaded_at="t", error=None)
angel.load_master = lambda force=False: angel._master
angel.configured = lambda: True
sym_of = {t: s for s, t in toks.items()}
qcalls = []


def quotes(keys, max_age=3.0):
    qcalls.append(len(keys))
    out = {}
    for ex, tok in keys:
        s = sym_of[tok]
        c = data["stocks"][s]["c"][-1]
        i = int(s[3:])
        pct = (i % 7 - 3) * 0.9                              # -2.7 … +2.7
        if s == "STK05": pct = 4.2
        ltp = c * (1 + pct / 100)
        vol = data["stocks"][s]["v"][-1] * (3.5 if s == "STK05" else 0.8)
        hi = max(data["stocks"][s]["h"][-252:]) * 1.01 if s == "STK05" else ltp * 1.002
        out[(ex, tok)] = {"ltp": ltp, "close": c, "chg_pct": pct, "high": hi, "low": ltp * 0.99, "volume": vol}
    return out


angel.quotes = quotes
L = sp.build_live(NOW)
b = L["breadth"]
assert b["stocks"] == 60 and b["adv"] + b["dec"] + b["unch"] == 60, b
assert b["up3"] == 1 and b["highs"] >= 1, b
assert len(L["sectors"]) == 6 and L["sectors"][0]["avg"] >= L["sectors"][-1]["avg"]
s5 = next(s for s in L["sectors"] for x in s["list"] if x["sym"] == "STK05")
row5 = next(x for x in s5["list"] if x["sym"] == "STK05")
assert row5["new_high"] and row5["vol_x"] >= 2 and row5["off_high"] == 0 and row5["pct"] == 4.2, row5
assert s5["top"][0]["sym"] == "STK05"
assert L["volume_spikes"][0]["sym"] == "STK05", L["volume_spikes"][:2]
assert all(s["flow_x"] and 0.5 < s["flow_x"] < 2 for s in L["sectors"]), [s["flow_x"] for s in L["sectors"]]
assert sum(s["stocks"] for s in L["sectors"]) == 60

# ── race ──
DAY = dt.date(2026, 12, 14)


def candles(exch, token, interval, start, end):
    out = []
    base = {"99926000": 26000, "99926009": 59000, "99926008": 38000, "99926029": 27000}[token]
    drift = {"99926000": 0.2, "99926009": -0.6, "99926008": 1.1, "99926029": 0.0}[token]
    for dday, close in ((dt.date(2026, 12, 11), base),):
        out.append([dday.isoformat() + "T15:25:00+05:30", close, close, close, close, 0])
    t = dt.datetime.combine(DAY, dt.time(9, 15))
    k = 0
    while t <= end:
        v = base * (1 + drift / 100 * k / 20)
        out.append([t.strftime("%Y-%m-%dT%H:%M:00+05:30"), v, v, v, v, 0])
        t += dt.timedelta(minutes=5); k += 1
    return out


angel.candles = candles
R = sp.build_race(NOW)
labs = [s["label"] for s in R["series"]]
assert labs[0] == "IT" and labs[-1] == "Bank" and len(labs) == 4, labs
it = R["series"][0]
assert it["t"][0] == "09:15" and it["t"][-1] == "11:00" and abs(it["now"] - 1.1 * 21 / 20) < 0.02, it
assert R["series"][-1]["pct"][0] == 0.0

# ── view: serves cached, refreshes in the background, never blocks ──
sp._state.update(live=None, live_at=0.0, race=None, race_at=0.0)
t0 = time.time()
v = sp.view()
assert time.time() - t0 < 1.0
assert v["daily"] and "stocks" not in v["daily"] and v["live"] is None and v["live_busy"] is True
for _ in range(100):
    if not sp._state["live_busy"] and not sp._state["race_busy"]:
        break
    time.sleep(0.05)
v = sp.view()
assert v["live"]["breadth"]["stocks"] == 60 and v["race"]["series"], v.keys()
assert v["market_open"] is True
n = len(qcalls)
sp.view(); sp.view()
time.sleep(0.2)
assert len(qcalls) == n                                     # within 2 minutes: no new Angel calls
assert database.get_screener_results("sector_pulse_live")[0]["breadth"]["stocks"] == 60
# after a restart the last result is served straight from the database
sp._state.update(live=None, live_at=time.time(), race=None, race_at=time.time())
v = sp.view()
assert v["live"]["breadth"]["stocks"] == 60 and v["race"]["series"]
# Angel down → error reported, nothing crashes
sp._state.update(live_at=0.0)
angel.quotes = lambda keys, max_age=3.0: (_ for _ in ()).throw(angel.AngelError("down"))
sp.view()
for _ in range(100):
    if not sp._state["live_busy"]:
        break
    time.sleep(0.05)
v = sp.view()
assert "down" in (v["live_err"] or "") and v["live"]["breadth"]["stocks"] == 60, v["live_err"]
print("sector pulse OK", b, labs)
