import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.chdir("/home/claude/mwtest/runs/sotd")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
from database import save_screener_results as save
import stock_of_day as S
NOW = [dt.datetime(2026, 12, 14, 9, 0)]      # Monday 9 AM
S.now_ist = lambda: NOW[0]
R = lambda *t: [{"ticker": x + ".NS" if i % 2 else x, "score": 90 - i, "price": 100 + i, "name": x.title() + " Ltd"} for i, x in enumerate(t)]
save("india_master", {"results": R("TCS", "INFY", "HDFCBANK", "KPITTECH", "TRENT")})
save("india_smallmid_master", {"results": R("KPITTECH", "POLYCAB", "DIXON", "CDSL")})
save("india_microcap", {"results": R("TINYCO", "SMALLX")})
save("india_hidden_gems", {"results": R("POLYCAB", "CDSL", "TINYCO", "KPITTECH")})
mb = R("KPITTECH", "DIXON", "POLYCAB", "JUNK")
mb[3]["stage"] = "redflag"; mb[1]["stage"] = "discovery"; mb[1]["stage_label"] = "🔍 Discovery"
save("india_multibagger", {"results": mb})
save("daytrader_daily", {"scanned_at_ist": "11 Dec 2026 04:20 PM", "results": [{"ticker": "KPITTECH", "setup_labels": ["Breakout"], "price": 1500}, {"ticker": "JUNK", "setup_labels": ["Pullback"]}, {"ticker": "DIXON", "setups": ["nr7"]}]})
save("daytrader_orb", {"scanned_at_ist": "11 Dec 2026 11:00 AM", "results": [{"ticker": "KPITTECH", "setup_labels": ["ORB"]}, {"ticker": "CDSL", "setup_labels": ["ORB"]}]})
d = S.build()
print([(r["symbol"], r["hits"], [f["label"] for f in r["found"]]) for r in d["rows"]])
syms = [r["symbol"] for r in d["rows"]]
assert syms[0] == "KPITTECH" and d["rows"][0]["hits"] == 6, d["rows"][0]
assert "JUNK" not in syms                         # red-flag multibagger row ignored; 1 hit left
assert "TCS" not in syms and "TINYCO" in syms     # TINYCO: microcap + gems
assert d["sources_ok"] == 7 and d["rows"][0]["price"] is not None
# ORB run today after 9 AM is not used; stale source dropped
save("daytrader_orb", {"scanned_at_ist": "14 Dec 2026 09:50 AM", "results": [{"ticker": "TCS"}]})
NOW[0] = dt.datetime(2026, 12, 14, 10, 0)
d2 = S.build(); assert any(s["status"] == "skipped" for s in d2["sources"]) and "TCS" not in [r["symbol"] for r in d2["rows"]]
save("daytrader_daily", {"scanned_at_ist": "01 Dec 2026 04:20 PM", "results": [{"ticker": "TCS"}]})
d3 = S.build(); assert any(s["status"] == "stale" for s in d3["sources"])
# top 15 cap
save("india_hidden_gems", {"results": R(*["S%02d" % i for i in range(40)])})
save("india_master", {"results": R(*["S%02d" % i for i in range(40)])})
d4 = S.build(); assert len(d4["rows"]) == 15 and d4["total_candidates"] >= 40 and "S00" in [r["symbol"] for r in d4["rows"]] and d4["rows"][0]["hits"] >= d4["rows"][-1]["hits"]
# visibility window and once-a-day build
NOW[0] = dt.datetime(2026, 12, 15, 8, 59); v = S.view(); assert not v["show"] and "today" in v["message"]
NOW[0] = dt.datetime(2026, 12, 15, 9, 1); v = S.view(); assert v["show"] and v["day"] == "2026-12-15"
built = v["built"]; NOW[0] = dt.datetime(2026, 12, 15, 15, 0); assert S.view()["built"] == built     # not rebuilt during the day
NOW[0] = dt.datetime(2026, 12, 15, 23, 0); v = S.view(); assert not v["show"] and "tomorrow" in v["message"]
import app as A
c = A.app.test_client()
NOW[0] = dt.datetime(2026, 12, 15, 10, 0)
r = c.get("/api/stock-of-the-day"); assert r.status_code == 200 and r.get_json()["show"] and r.get_json()["rows"]   # signed out: shown
assert c.get("/api/stock-of-the-day?rebuild=1").status_code == 401                                               # rebuild: admins only
A.current_user = lambda: {"email": "a@b.c", "name": "A", "is_admin": True}; A._session_user = A.current_user; A._has_consent = lambda e: True
NOW[0] = dt.datetime(2026, 12, 15, 10, 0)
j = c.get("/api/stock-of-the-day").get_json(); assert j["show"] and j["rows"], j
# live open + CMP from Angel (one shared call, cached 30 s)
import angel
syms = [r["symbol"] for r in j["rows"]]
angel._master.update(date="x", eq={sy: (str(5000 + i), sy + "-EQ", 0.05) for i, sy in enumerate(syms)}, idx={}, fo={}, mcx={}, tok={}, mtok={}, loaded_at="t", error=None)
angel.load_master = lambda force=False: angel._master
angel.configured = lambda: True
qc = []
def quotes(keys, max_age=3.0):
    qc.append(len(keys))
    return {k: {"ltp": 110.0, "open": 100.0, "close": 105.0, "chg_pct": None} for k in keys[1:]}      # first stock: no quote
angel.quotes = quotes
S._live.update(at=0.0, key=None)
j = c.get("/api/stock-of-the-day").get_json()
r1, r2 = j["rows"][0], j["rows"][1]
assert r1["cmp"] is None and r1["open"] is None
assert r2["open"] == 100.0 and r2["cmp"] == 110.0 and r2["from_open_pct"] == 10.0 and r2["chg_pct"] == 4.76, r2
assert j["live_at"] == "10:00 AM" and qc == [len(syms)]
c.get("/api/stock-of-the-day"); assert len(qc) == 1                     # cached
saved = S._load(); assert "cmp" not in saved["rows"][1]                  # live prices are never written into the saved list
print("SOTD OK")
