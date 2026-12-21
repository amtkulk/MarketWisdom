"""Daily recap: FII/DII parsing + Gemini fallback, index/sector/movers from quotes, OI verdict, message, schedule."""
import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.makedirs("/home/claude/mwtest/runs/recap", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/recap")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", TELEGRAM_BOT_TOKEN="x", TELEGRAM_CHANNEL_ID="@c")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import angel, ipo, options_radar, global_snapshot, weekend_snapshot, telegram_push as tg
import daily_recap as R

DAY = dt.date(2026, 12, 21)
R._trading = lambda d: d.weekday() < 5

# ── FII/DII ──
NSE = [{"category": "DII **", "date": "21-Dec-2026", "buyValue": "15,234.10", "sellValue": "12,890.55", "netValue": "2,343.55"},
       {"category": "FII/FPI **", "date": "21-Dec-2026", "buyValue": "11,002.00", "sellValue": "12,236.40", "netValue": "-1,234.40"}]
p = R.parse_fiidii(NSE)
assert p == {"dii": {"buy": 15234.1, "sell": 12890.55, "net": 2343.55}, "fii": {"buy": 11002.0, "sell": 12236.4, "net": -1234.4}, "date": "2026-12-21"}, p
ipo.nse_get = lambda path: NSE
assert R.fii_dii(DAY)["source"] == "NSE"
stale = [dict(r, date="18-Dec-2026") for r in NSE]
ipo.nse_get = lambda path: stale
ipo._gemini = lambda prompt: ([{"category": "FII", "date": "2026-12-21", "buy": 1, "sell": 3, "net": -2}, {"category": "DII", "date": "2026-12-21", "buy": 5, "sell": 1, "net": 4}], [])
g = R.fii_dii(DAY)
assert g["source"].startswith("web") and g["fii"]["net"] == -2
ipo._gemini = lambda prompt: ([], [])
assert R.fii_dii(DAY)["date"] == "2026-12-18"                         # falls back to the latest NSE day, shown with its date
ipo.nse_get = lambda path: NSE

# ── quotes: indices, sectors, Nifty 50 ──
N50 = ["AAA", "BBB", "CCC", "DDD", "EEE", "FFF", "GGG"]
weekend_snapshot.nifty50_list = lambda: N50
idx = {"NIFTY 50": "99926000", "NIFTY BANK": "99926009", "INDIA VIX": "99926017", "NIFTY IT": "1", "NIFTY REALTY": "2", "NIFTY AUTO": "3"}
angel._master.update(date="x", eq={s: (str(500 + i), s + "-EQ", 0.05) for i, s in enumerate(N50)}, idx=idx, fo={}, mcx={}, tok={}, mtok={}, loaded_at="t", error=None)
angel.load_master = lambda force=False: angel._master
PX = {"99926000": (25581.0, 25730.15), "99926009": (58210.0, 58620.0), "99926017": (14.2, 13.75), "1": (38500, 38040), "2": (900, 919.3), "3": (27000, 26990)}
for i, s in enumerate(N50):
    PX[str(500 + i)] = (100 + (i - 3) * 1.5, 100.0)
def quotes(keys, max_age=3.0):
    return {k: {"ltp": PX[k[1]][0], "close": PX[k[1]][1], "high": PX[k[1]][0] * 1.004, "low": PX[k[1]][0] * 0.996} for k in keys if k[1] in PX}
angel.quotes = quotes
ix, sec = R.index_moves()
assert ix["NIFTY"]["pts"] == -149.15 and ix["BANKNIFTY"]["pct"] == -0.7 and ix["VIX"]["close"] == 14.2, ix
assert [s["name"] for s in sec] == ["Nifty IT", "Nifty Auto", "Nifty Bank", "Nifty Realty"], sec
gn, ls, n = R.nifty50_movers()
assert [x["sym"] for x in gn] == ["GGG", "FFF", "EEE"] and [x["sym"] for x in ls] == ["AAA", "BBB", "CCC"] and n == 7

# ── option writing verdict ──
def chain(ce, pe, exp="2026-12-29"):
    rows = [{"strike": 25600 + 50 * i, "ce": {"chg_lots": ce[i]}, "pe": {"chg_lots": pe[i]}} for i in range(len(ce))]
    return {"expiry": exp, "expiries": [exp, "2027-01-05"], "atm": 25600, "lot": 65, "chain": rows, "pcr": 0.82, "support": 25500, "resistance": 26000}
options_radar.oi_chain = lambda sym, exp=None: chain([50000, 120000, 30000], [20000, 10000, 15000])
o = R.oi_activity(DAY)
assert o["verdict"] == "calls written aggressively" and o["top_ce"] == 25650 and o["ce_add_lots"] == 200000, o
options_radar.oi_chain = lambda sym, exp=None: chain([10000, 5000, 0], [40000, 90000, 30000])
assert R.oi_activity(DAY)["verdict"] == "puts written aggressively"
options_radar.oi_chain = lambda sym, exp=None: chain([-1000, -5000, 0], [-4000, -9000, 0])
assert "unwound" in R.oi_activity(DAY)["verdict"]
seen = []
def oc(sym, exp=None):
    seen.append(exp)
    return chain([10, 10, 10], [10, 10, 10], exp or "2026-12-21")
options_radar.oi_chain = oc
assert "equally" in R.oi_activity(DAY)["verdict"] and seen == [None, "2027-01-05"]   # expired today → next expiry
options_radar.oi_chain = lambda sym, exp=None: chain([50000, 120000, 30000], [20000, 10000, 15000])

global_snapshot.fetch = lambda: {"currencies": [{"name": "USD / INR", "price": 85.42, "change": 0.12, "pct": 0.14}]}

# the Nifty page's option-writers numbers (used first when today's readings exist)
import oi_writers
def ow_view(sym, which, day=None, width=2):
    if which == "weekly":
        return {"day": day, "expiry": "2026-12-22", "ce_writing": [1e6, 3.23e7], "pe_writing": [5e5, 7.93e6], "pcr_change": 0.25, "atm": 25550, "same_contract": False,
                "reading": oi_writers.reading(3.23e7, 7.93e6), "updated": "15:30"}
    return {"day": day, "expiry": "2026-12-29", "ce_writing": [4.1e6], "pe_writing": [-2e5], "pcr_change": None, "same_contract": False, "reading": {}}
oi_writers.view = ow_view
assert R._lakh(3.23e7) == "+323 L" and R._lakh(7.93e6) == "+79.3 L" and R._lakh(-2e5) == "−2.0 L" and R._lakh(42500) == "+0.42 L"

# ── whole message ──
r = R.build(dt.datetime(2026, 12, 21, 20, 0))
t = R.message(r)
for frag in ("Market Recap — Mon 21 Dec 2026", "Nifty 50", "25,581.00", "−149 pts", "−0.58%", "Bank Nifty", "−410 pts", "India VIX", "14.20",
             "FII: net sold ₹1,234 Cr", "DII: net bought ₹2,344 Cr", "Option writers today", "Calls written <b>+323 L</b>", "Puts written <b>+79.3 L</b>",
             "Put÷Call 0.25", "Call writers are far more active", "Monthly 29 Dec: calls +41.0 L · puts −2.0 L", "most calls added at 25,650", "PCR 0.82",
             "USD/INR <b>85.42</b>", "rupee weakened", "GGG +4.50%", "AAA −4.50%", "Best sector:</b> Nifty IT", "Worst sector:</b> Nifty Realty"):
    assert frag in t, (frag, t)
assert len(t) < 4096 and not r["errors"], r["errors"]
print(t)

# a failing part doesn't stop the recap
ipo.nse_get = lambda path: (_ for _ in ()).throw(IOError("blocked"))
ipo._gemini = lambda p: ([], ["x"])
r2 = R.build(dt.datetime(2026, 12, 21, 20, 0))
assert r2["fii"] is None and "Not available yet today." in R.message(r2)

# ── schedule ──
sent = []
tg._send = lambda chat, text, silent=False: (sent.append(text), True)[1]
assert not R.due(dt.datetime(2026, 12, 21, 19, 59)) and R.due(dt.datetime(2026, 12, 21, 20, 0)) and not R.due(dt.datetime(2026, 12, 21, 21, 31))
assert not R.due(dt.datetime(2026, 12, 19, 20, 0))                        # Saturday
ok, _ = R.post(dt.datetime(2026, 12, 21, 20, 1))
assert ok and len(sent) == 1 and not R.due(dt.datetime(2026, 12, 21, 20, 10)) and not R.post(dt.datetime(2026, 12, 21, 20, 30))[0]
assert R.post(dt.datetime(2026, 12, 21, 20, 30), force=True)[0] and len(sent) == 2
# no Nifty close → error (nothing posted)
angel.quotes = lambda keys, max_age=3.0: {}
try:
    R.build(dt.datetime(2026, 12, 22, 20, 0)); raise SystemExit("should fail")
except RuntimeError as e:
    assert "Nifty close" in str(e)

# ── the snapshot rows now show points ──
row = global_snapshot._row({"name": "Dow Futures", "price": 50176.0, "change": 653.4, "pct": 1.32}, True)
assert "+653 pts (+1.32%)" in row, row
assert "−20 (-0.55%)" in global_snapshot._row({"name": "Gold", "price": 3657.5, "change": -20.2, "pct": -0.55})
# ── the evening case: NSE's file for TODAY is already in → change is measured against the previous trading day ──
import importlib, fo_bhav
O = importlib.reload(options_radar)
O.now_ist = lambda: dt.datetime(2026, 12, 21, 20, 5)                      # Monday evening
TODAY = {"trade_date": "2026-12-21", "strikes": {"NIFTY": {"2026-12-29": {"25600.0": [900, 800]}}}}
PREV = {"trade_date": "2026-12-18", "strikes": {"NIFTY": {"2026-12-29": {"25600.0": [500, 700]}}}}
asked = []
fo_bhav.latest = lambda *a, **k: TODAY
fo_bhav.for_date = lambda d, *a, **k: (asked.append(d), PREV)[1]
assert O._prev_oi("NIFTY", "2026-12-29") == {25600.0: [500, 700]} and asked == [dt.date(2026, 12, 18)], asked   # Friday, skipping the weekend
fo_bhav.latest = lambda *a, **k: PREV                                     # daytime: latest file is already the previous day
asked.clear()
assert O._prev_oi("NIFTY", "2026-12-29") == {25600.0: [500, 700]} and asked == []
# no change data at all → said plainly, not '±0'
options_radar.oi_chain = lambda sym, exp=None: {"expiry": "2026-12-29", "expiries": ["2026-12-29"], "atm": 25600, "lot": 65, "pcr": 0.57,
                                               "chain": [{"strike": 25600, "ce": {"chg_lots": None}, "pe": {"chg_lots": None}}]}
o = R.oi_activity(DAY)
assert o["no_change"]
t = R.message({"day": "2026-12-21", "indices": {}, "oi": o, "errors": {}})
assert "isn't available yet" in t and "±0.00" not in t and "PCR 0.57" in t
print("recap OK")
