import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/gs", exist_ok=True); os.chdir("/home/claude/mwtest/runs/gs")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", TELEGRAM_BOT_TOKEN="t", TELEGRAM_CHANNEL_ID="@ch")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import telegram_push as tg, global_snapshot as G
sent = []
tg._send = lambda chat, text, silent=False: sent.append((chat, text, silent)) or True
DATA = {"us": [{"name": "S&P 500", "price": 6012.34, "change": 27, "pct": 0.45}, {"name": "Nasdaq", "price": "N/A", "pct": 0}],
        "asia": [{"name": "Nikkei 225", "price": 40123.5, "pct": -0.8}, {"name": "GIFT Nifty", "price": 26010, "pct": 0.2}],
        "europe": [], "commodities": [{"name": "Gold", "price": 2650.1, "pct": 0.3}], "currencies": [{"name": "USD/INR", "price": 84.12, "pct": 0.01}],
        "movers": [{"name": "Nikkei 225", "pct": -0.8}], "news": [{"headline": "Fed <holds> rates", "link": "https://x.y/z"}]}
G.fetch = lambda: DATA
G.india_lines = lambda: []                     # FII + PCR block: tested in test_fii_positions
NOW = [dt.datetime(2026, 12, 14, 5, 59)]
G.now_ist = lambda: NOW[0]
assert G.due() is None
NOW[0] = dt.datetime(2026, 12, 14, 6, 10); assert G.due() == (6, 0)
NOW[0] = dt.datetime(2026, 12, 14, 9, 13); assert G.due() == (9, 13)
NOW[0] = dt.datetime(2026, 12, 14, 7, 0); assert G.due() is None                 # 6 AM slot missed by >45 min: skipped
NOW[0] = dt.datetime(2026, 12, 14, 6, 2)
assert G.post((6, 0)); G._mark("2026-12-14", (6, 0)); assert G.due() is None      # not posted twice
chat, text, silent = sent[-1]
assert chat == "@ch" and silent and "Good morning" in text and "<b>6,012.34</b>  +27 pts (+0.45%)" in text and "Nasdaq" not in text
assert "🔴 Nikkei 225" in text and "Fed &lt;holds&gt; rates" in text and "USD/INR" in text, text
NOW[0] = dt.datetime(2026, 12, 14, 21, 0); assert G.due() == (21, 0)
assert all(G.due(dt.datetime(2026, 12, 14, h, m), {}) == (h, m) for h, m in G.SLOTS)
# weekends: nothing scheduled on Saturday or Sunday, back on Monday
assert all(G.due(dt.datetime(2026, 12, d, h, m), {}) is None for d in (19, 20) for h, m in G.SLOTS)
assert G.due(dt.datetime(2026, 12, 21, 6, 0), {}) == (6, 0)
# order: Dow & Nasdaq futures, Asia, commodities, currencies, Europe, US markets
FULL = {"us": [{"name": n, "price": 100 + i, "pct": 0.1} for i, n in enumerate(["Dow Jones", "S&P 500", "Nasdaq", "Russell 2000", "S&P Futures", "Nasdaq Futures", "Dow Futures", "VIX (Volatility)"])],
        "asia": [{"name": "Nikkei 225", "price": 1, "pct": 0.1}], "commodities": [{"name": "Gold", "price": 1, "pct": 0.1}],
        "currencies": [{"name": "USD / INR", "price": 1, "pct": 0.1}], "europe": [{"name": "DAX (Germany)", "price": 1, "pct": 0.1}], "movers": [], "news": []}
t = G.message(FULL, (8, 0))
heads = ["<b>🇺🇸 US futures", "<b>🌏 Asia", "<b>🛢️ Commodities", "<b>💱 Currencies", "<b>🇪🇺 Europe", "<b>🇺🇸 US markets"]
pos = [t.index(h) for h in heads]
assert pos == sorted(pos), list(zip(heads, pos))
assert t.index("Dow Futures") < t.index("Nasdaq Futures") < t.index("<b>🌏 Asia") and "S&P Futures" not in t
um = t[t.index("US markets"):]
assert "Dow Jones" in um and "VIX" in um and "Futures" not in um and "Russell 2000" in um, um
print(t)
print("GLOBAL SNAPSHOT OK")
