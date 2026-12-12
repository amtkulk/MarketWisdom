import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend"); sys.path.insert(0, "/home/claude/mwtest")
os.chdir("/home/claude/mwtest/runs/p1")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import eod, fake_eod, track_record as TR, market_regime as MR, jobs, time
data = fake_eod.install()
days = data["index"]["NIFTY"]["d"]
# log picks "made" on a morning 15 sessions ago (based on the previous session's close)
d0 = dt.date.fromisoformat(days[-15])
TR.record("india_master", {"results": [{"ticker": "STK00.NS", "price": 1}, {"ticker": "STK06"}, {"ticker": "STK01", "error": "x"}]}, n=dt.datetime.combine(d0, dt.time(8, 5)))
TR.record("india_multibagger", {"results": [{"ticker": "STK02", "stage": "weak"}, {"ticker": "STK03", "stage": "discovery"}]}, n=dt.datetime.combine(d0, dt.time(8, 5)))
TR.record("stock_of_day", {"rows": [{"symbol": "STK06"}]}, n=dt.datetime.combine(d0, dt.time(9, 0)))
doc, _ = database.get_screener_results("picks:" + d0.isoformat())
assert [p["s"] for p in doc["india_master"]["picks"]] == ["STK00", "STK06"], doc
assert [p["s"] for p in doc["india_multibagger"]["picks"]] == ["STK03"]
assert doc["india_master"]["entry_date"] == days[-16]                    # based on previous session's close
# the database hook logs automatically
database.save_screener_results("india_hidden_gems", {"results": [{"ticker": "STK12"}]}); time.sleep(0.5)
idx, _ = database.get_screener_results("picks_index"); assert len(idx) == 2, idx
s = TR.evaluate()
m = next(x for x in s["sources"] if x["source"] == "india_master")
ser = data["stocks"]["STK00"]; i = ser["d"].index(days[-16])
exp3 = round((ser["c"][i + 3] / ser["c"][i] - 1) * 100, 2)
doc, _ = database.get_screener_results("picks:" + d0.isoformat())
ev = doc["india_master"]["picks"][0]["eval"]
assert ev["r3"] == exp3 and "r10" in ev and "up3" in ev and "x3" in ev, ev
assert m["picks"] == 2 and m["all"]["scored"] == 2 and m["verdict"].startswith("Too early"), m
rec = TR.recent("india_master"); assert rec["days"][0]["picks"][0]["eval"]["r3"] == exp3
# market mood
v = MR.compute(); print(v["state"], v["label"], v["score"], [c["text"] for c in v["checks"]])
assert v["ready"] and v["state"] in ("good", "careful", "avoid") and v["breadth"] is not None and v["vix"]
fake_eod.install(nifty_drift=-0.002, vix=24, strong=()); MR._cache["val"] = None
v2 = MR.compute(); assert v2["state"] == "avoid", (v2["score"], v2["checks"])
# Stock of the Day tightens in a weak market
import stock_of_day as S
S.now_ist = lambda: dt.datetime(2026, 12, 14, 9, 0)
R = lambda *t: [{"ticker": x} for x in t]
for k, rows in (("india_master", R("A", "B", "C")), ("india_hidden_gems", R("A", "B")), ("india_multibagger", R("A")), ("daytrader_daily", R("C"))):
    database.save_screener_results(k, {"results": rows})
MR._cache["val"] = None
d = S.build(); assert d["mood"] == "avoid" and [r["symbol"] for r in d["rows"]] == ["A"], d["rows"]
# health
jobs.beat("ipo", True, "5 IPOs"); jobs.beat("eod_data", False, "Yahoo timeout")
st = {j["name"]: j for j in jobs.status()["jobs"]}
assert st["ipo"]["state"] == "ok" and st["eod_data"]["state"] == "failing" and st["eod_data"]["last_error"] == "Yahoo timeout"
assert st["stock_of_day"]["state"] == "ok"
# routes
import app as A
c = A.app.test_client()
assert c.get("/api/market-mood").get_json()["ready"]
assert c.get("/api/health").status_code in (401, 403)
A.current_user = lambda: {"email": "a@b.c", "name": "A", "is_admin": True}; A._session_user = A.current_user; A._has_consent = lambda e: True
assert len(c.get("/api/health").get_json()["jobs"]) == len(jobs.JOBS)
assert c.get("/api/track-record").get_json()["sources"]
print("P1 OK")
