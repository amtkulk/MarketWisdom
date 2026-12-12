import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("runs", exist_ok=True); os.chdir("runs")
os.environ["MW_NO_POLLERS"] = "1"
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import app as A, angel
class FakeDT(dt.datetime):
    NOW = dt.datetime(2026, 12, 7, 8, 40)       # UTC → 14:10 IST
    @classmethod
    def utcnow(cls): return cls.NOW
A.datetime = FakeDT
chart = {"ohlcv": [{"date": "2026-12-04", "open": 26050, "high": 26200, "low": 25990, "close": 26100}], "current_price": 26100}
angel.configured = lambda: True
angel.spot_key = lambda u: ("NSE", "99926000")
angel.quotes = lambda keys, max_age=3: {keys[0]: {"ltp": 26240.5, "open": 26180.0, "high": 26290.0, "low": 26150.0, "time": "07-Dec-2026 14:09:58"}}
s = A._nifty_session(chart); print(s); assert s["open"] == 26180.0 and s["source"].startswith("Angel")
# stale Angel feed (yesterday's) → falls back to Yahoo, which has no bar for today → None
angel.quotes = lambda keys, max_age=3: {keys[0]: {"ltp": 26100, "open": 26050, "time": "04-Dec-2026 15:30:00"}}
assert A._nifty_session(chart) is None
chart["ohlcv"].append({"date": "2026-12-07", "open": 26175.0, "high": 26280, "low": 26140, "close": 26230}); chart["current_price"] = 26230
s = A._nifty_session(chart); assert s["open"] == 26175.0 and s["source"] == "Yahoo Finance", s
# before 9:15 IST → None
FakeDT.NOW = dt.datetime(2026, 12, 7, 3, 30)   # 9:00 IST
assert A._nifty_session(chart) is None
# Saturday → None
FakeDT.NOW = dt.datetime(2026, 12, 5, 8, 0)
assert A._nifty_session(chart) is None
print("ALL OK")
