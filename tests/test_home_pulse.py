"""Home dashboard pulse (public, cached), market status/countdown, stock search, chart data route."""
import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/pulse", exist_ok=True); os.chdir("/home/claude/mwtest/runs/pulse")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import app as A, home_pulse as H
D = dt.datetime

# market status (2026: 25 Dec is an NSE holiday, 26-27 Dec weekend)
s = H.market_status(D(2026, 12, 24, 9, 5));   assert s["state"] == "preopen" and s["next_at"] == "2026-12-24T09:15:00"
s = H.market_status(D(2026, 12, 24, 11, 0));  assert s["state"] == "open" and s["next_label"] == "Closes" and s["next_at"] == "2026-12-24T15:30:00"
s = H.market_status(D(2026, 12, 24, 16, 0));  assert s["state"] == "closed" and s["label"] == "Closed" and s["next_at"] == "2026-12-28T09:15:00", s
s = H.market_status(D(2026, 12, 25, 11, 0));  assert s["label"] == "Holiday — Christmas" and s["next_at"] == "2026-12-28T09:15:00", s
s = H.market_status(D(2026, 12, 26, 11, 0));  assert s["label"] == "Weekend"
s = H.market_status(D(2026, 12, 28, 7, 30));  assert s["state"] == "closed" and s["next_at"] == "2026-12-28T09:15:00"
ev = H.events(D(2026, 12, 23, 20, 0))
assert {"what": "Market holiday — Christmas", "day": "2026-12-25"} in ev, ev

# pulse: every part optional; a failing part is left out, never breaks the rest
H.indices = lambda: [{"name": "Nifty 50", "ltp": 25512.35, "pts": 47.15, "pct": 0.19}]
H.world = lambda: (_ for _ in ()).throw(RuntimeError("yahoo down"))
H.breadth = lambda: {"adv": 300, "dec": 180}
H.fii_dii = lambda: {}
H.pcr = lambda: {"weekly": 0.86, "same": True}
H.fii_futures = lambda: None
H.stock_of_day = lambda: None
H.PARTS = (("indices", H.indices), ("world", H.world), ("breadth", H.breadth), ("fii_dii", H.fii_dii), ("pcr", H.pcr),
           ("fii_fut", H.fii_futures), ("events", H.events), ("sotd", H.stock_of_day))
H.strategies = lambda n=None: {"sd2": {"status": "open", "net": 642}}
c = A.app.test_client()
A.current_user = lambda: None; A._session_user = A.current_user
r = c.get("/api/home/pulse"); d = r.get_json()
assert r.status_code == 200 and d["indices"][0]["ltp"] == 25512.35 and d["world"] is None and d["breadth"]["adv"] == 300
assert d["signed_in"] is False and "strategies" not in d and d["status"]["state"] in ("open", "closed", "preopen")
A.current_user = lambda: {"email": "u@x", "is_admin": False}; A._session_user = A.current_user
d = c.get("/api/home/pulse").get_json()
assert d["signed_in"] is True and d["strategies"]["sd2"]["net"] == 642
# cached for 30 s: the parts aren't asked again
calls = []
H.indices = lambda: calls.append(1) or []
H.PARTS = (("indices", H.indices),) + H.PARTS[1:]
c.get("/api/home/pulse"); assert not calls
H._cache["at"] = 0; c.get("/api/home/pulse"); assert calls

# real helpers on real-looking inputs (fresh copy of the module, without the stand-ins above)
import importlib; H2 = importlib.reload(H)
import fii_positions, fo_bhav
fii_positions.latest = lambda *a, **k: {"today": {"fut_idx_long": 72000, "fut_idx_short": 168000, "day": "2026-12-23"},
                                         "prev": {"fut_idx_long": 70000, "fut_idx_short": 170000}}
assert H2.fii_futures() == {"long_pct": 30, "long": 72000, "short": 168000, "day": "2026-12-23", "prev_pct": 29}
database.save_screener_results("sector_pulse_live", {"at": "11:40 AM", "day": "2026-12-24", "breadth": {"adv": 312, "dec": 171, "unch": 17, "highs": 14, "lows": 6, "stocks": 500}})
assert H2.breadth() == {"adv": 312, "dec": 171, "unch": 17, "highs": 14, "lows": 6, "of": 500, "at": "11:40 AM", "day": "2026-12-24"}

# stock search: symbol match first, then name; known names before bare symbols
H2._universe = lambda: [("TCS", "Tata Consultancy Services"), ("TATASTEEL", "Tata Steel"), ("TATAMOTORS", "Tata Motors"), ("TATAELXSI", "TATAELXSI"),
                        ("RELIANCE", "Reliance Industries"), ("HDFCBANK", "HDFC Bank"), ("TITAN", "Titan Company")]
res = [x["symbol"] for x in H2.search("TATA")]
assert res[:3] == ["TATASTEEL", "TATAMOTORS", "TATAELXSI"] and res[-1] == "TCS", res          # TCS matched on its name
assert [x["symbol"] for x in H2.search("TCS")] == ["TCS"]
assert [x["symbol"] for x in H2.search("reliance")] == ["RELIANCE"]
assert H2.search("zzzz") == []
r = c.get("/api/stock-search?q="); assert r.get_json() == {"results": []}

# chart data: NSE suffix, indices, cache, errors
import pandas as pd
asked = []
class T:
    def __init__(self, s): asked.append(s); self.s = s
    def history(self, period, interval, auto_adjust):
        idx = pd.to_datetime(["2026-12-22", "2026-12-23"])
        return pd.DataFrame({"Open": [100, 101], "High": [102, 103], "Low": [99, 100], "Close": [101, float("nan")], "Volume": [1000, 2000]}, index=idx)
sys.modules["yfinance"].Ticker = T
rows = H2.candles("tcs", "6m")
assert asked == ["TCS.NS"] and rows == [{"time": "2026-12-22", "open": 100.0, "high": 102.0, "low": 99.0, "close": 101.0, "volume": 1000}]
H2.candles("tcs", "6m"); assert asked == ["TCS.NS"]                                           # cached
assert H2._yf_symbol("NIFTY") == "^NSEI" and H2._yf_symbol("500325") == "500325.BO" and H2._yf_symbol("M&M") == "M&M.NS"
r = c.get("/api/chart?symbol=INFY&range=1y"); assert r.status_code == 200 and r.get_json()["candles"][0]["close"] == 101.0
assert c.get("/api/chart?symbol=&range=1y").status_code == 400 and c.get("/api/chart?symbol=TCS&range=9y").status_code == 400
print("home pulse ALL PASS")
