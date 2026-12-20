"""Weekend wrap: weekly moves, candle pattern, sectors, Nifty 50 movers, FX/commodities, 52-week highs/lows, posting."""
import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.makedirs("/home/claude/mwtest/runs/weekend", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/weekend")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", TELEGRAM_BOT_TOKEN="x", TELEGRAM_CHANNEL_ID="@c")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import fake_eod, eod, screener, telegram_push as tg
import weekend_snapshot as W

FRI = dt.date(2026, 12, 18)
data = fake_eod.install(end=FRI)
MON = dt.date(2026, 12, 14)
assert W.week_start(dt.date(2026, 12, 19)) == MON and W.week_start(dt.date(2026, 12, 20)) == MON

# Nifty: a clean uptrend this week (each day higher high and higher low); Bank Nifty: clean downtrend
def shape(s, base, step):
    n = len(s["d"])
    for k, i in enumerate(range(n - 6, n)):          # last Friday of the previous week + this week's 5 days
        c = base + step * k
        s["o"][i], s["c"][i], s["h"][i], s["l"][i] = c - step / 4, c, c + 20, c - 20
shape(data["index"]["NIFTY"], 26000, 50)
shape(data["index"]["BANKNIFTY"], 59000, -120)
m = W.weekly_move(data["index"]["NIFTY"], MON)
assert m["pts"] == 250 and m["days"] == 5 and abs(m["pct"] - 250 / 26000 * 100) < 0.01, m
p = W.pattern(data["index"]["NIFTY"], MON)
assert p["hh"] == 5 and p["hl"] == 5 and "uptrend" in p["verdict"], p
pb = W.pattern(data["index"]["BANKNIFTY"], MON)
assert "downtrend" in pb["verdict"] and W.weekly_move(data["index"]["BANKNIFTY"], MON)["pts"] == -600

# STK05: new 52-week high this week; STK10: new 52-week low
s5, s10 = data["stocks"]["STK05"], data["stocks"]["STK10"]
s5["h"][-1] = max(s5["h"][-260:]) * 1.05
s10["l"][-2] = min(s10["l"][-260:]) * 0.95

screener._fetch_nse_index_csv = lambda fn: ["STK%02d" % i for i in range(50)]
screener.get_nifty_next500_tickers = lambda: ["EXT1.NS", "STK01.NS"]
ext = fake_eod.series(fake_eod.trading_days(FRI, 500), 50, 0.0, 0.01, 77)
ext["h"][-3] = max(ext["h"]) * 1.1
dl = []
def download(tickers, period="2y"):
    dl.append((tuple(tickers), period))
    out = {}
    for t in tickers:
        if t == "EXT1.NS":
            out[t] = ext
        elif t.endswith("=X") or t.endswith("=F"):
            base = {"USDINR=X": 84.0, "BZ=F": 74.0, "CL=F": 70.0, "GC=F": 2600.0, "SI=F": 30.0}[t]
            sr = fake_eod.series(fake_eod.trading_days(FRI, 60), base, 0, 0.001, hash(t) % 100)
            sr["c"][-1] = sr["c"][-6] * (1.006 if t in ("USDINR=X", "GC=F") else 0.98)
            out[t] = sr
    return out
eod.download = download

w = W.build(dt.datetime(2026, 12, 19, 12, 0))
assert w["week"] == "2026-12-14" and w["indices"]["NIFTY"]["move"]["pts"] == 250
assert len(w["sectors_top"]) == 3 and len(w["sectors_bottom"]) == 3
assert w["sectors_top"][0]["pct"] >= w["sectors_top"][-1]["pct"] >= w["sectors_bottom"][0]["pct"]
assert len(w["gainers"]) == 5 and w["gainers"][0]["pct"] >= w["gainers"][-1]["pct"] and w["losers"][0]["pct"] <= w["losers"][-1]["pct"]
assert all(int(r["sym"][3:]) < 50 for r in w["gainers"] + w["losers"])                # Nifty 50 only
assert {"USD/INR", "Brent crude", "WTI crude", "Gold", "Silver"} <= set(w["fx"]), w["fx"]
assert w["fx"]["USD/INR"]["pct"] > 0 and w["fx"]["Brent crude"]["pct"] < 0
H = [r["sym"] for r in w["highs"]]; Lo = [r["sym"] for r in w["lows"]]
assert "STK05" in H and "EXT1" in H and "STK10" in Lo, (H, Lo)
assert w["universe"] == 61
assert any("EXT1.NS" in t and per == "2y" for t, per in dl) and not any("STK01.NS" in t for t, _ in dl)    # only the missing ones downloaded

text = W.message(w)
for frag in ("Weekend Market Wrap", "Week of 14–18 Dec 2026", "Nifty 50", "Bank Nifty", "+250 pts", "−600 pts", "uptrend", "downtrend",
             "Best sectors", "Weakest sectors", "top 5 gainers", "top 5 losers", "rupee weakened", "Brent crude", "Gold", "Silver",
             "New 52-week highs", "New 52-week lows", "STK05", "EXT1", "STK10"):
    assert frag in text, frag
assert len(text) < 4096, len(text)

# posting: Saturday and Sunday 12:00-1:00 PM, once a day; Sunday reuses Saturday's build
sent = []
tg._send = lambda chat, t, silent=False: (sent.append(t), True)[1]
assert not W.due(dt.datetime(2026, 12, 19, 11, 59)) and W.due(dt.datetime(2026, 12, 19, 12, 0)) and not W.due(dt.datetime(2026, 12, 19, 13, 1))
assert not W.due(dt.datetime(2026, 12, 18, 12, 0))                                    # Friday
ok, msg = W.post(dt.datetime(2026, 12, 19, 12, 1))
assert ok and len(sent) == 1 and not W.due(dt.datetime(2026, 12, 19, 12, 30))
assert not W.post(dt.datetime(2026, 12, 19, 12, 31))[0]
n = len(dl)
assert W.due(dt.datetime(2026, 12, 20, 12, 5))
ok, _ = W.post(dt.datetime(2026, 12, 20, 12, 5))
assert ok and len(sent) == 2 and len(dl) == n and sent[1] == sent[0]                  # no new downloads on Sunday
ok, _ = W.post(dt.datetime(2026, 12, 20, 12, 40), force=True)                          # admin button: always posts
assert ok and len(sent) == 3
print("weekend OK")
print(text)
