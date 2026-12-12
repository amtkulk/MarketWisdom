import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/sa", exist_ok=True); os.chdir("/home/claude/mwtest/runs/sa")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import scanner_auto as S
D = dt.datetime
# which mornings run (Dec 2026: 25 Dec is an NSE holiday if listed; use plain weeks)
st = {}
def go(d, h=8, m=0):
    ok, sess = S.due(D(*d, h, m), st); return ok, sess and sess.isoformat()
assert go((2026, 12, 10), 7, 59) == (False, None)
assert go((2026, 12, 10)) == (True, "2026-12-09")           # Thu: Wed close
st["session"] = "2026-12-09"; assert go((2026, 12, 10), 9)[0] is False   # already done
assert go((2026, 12, 12)) == (True, "2026-12-11")           # Sat: Fri close
st["session"] = "2026-12-11"
assert go((2026, 12, 13))[0] is False and go((2026, 12, 14))[0] is False   # Sun, Mon skip
assert go((2026, 12, 15)) == (True, "2026-12-14")           # Tue: Mon close
assert go((2026, 12, 15), 15, 1)[0] is False                # past catch-up window
# run_all with a fake scanner runner; one market fails once then succeeds
calls = []
fails = {"india_microcap": 1}
def run_one(m):
    calls.append(m)
    if fails.get(m):
        fails[m] -= 1; return False, "Yahoo timeout"
    return True, ""
S._st["run_one"] = run_one
S.time.sleep = lambda s: None
assert S.run_all(dt.date(2026, 12, 9))
assert calls == list(S.ORDER) + ["india_microcap"], calls
s = S.status()
assert s["session"] == "2026-12-09" and s["finished"] and all(r["ok"] for r in s["results"]) and len(s["results"]) == 9, s
assert next(r for r in s["results"] if r["scanner"] == "Micro Cap")["attempt"] == 2
assert S.due(D(2026, 12, 10, 8, 30), S._load())[0] is False   # state persisted: no repeat after restart
# Flask: _scanner_run_blocking runs the real path with a stub screener
import app as A
A.run_screener = lambda market: {"results": [{"symbol": "X"}], "market": market}
ok, msg = A._scanner_run_blocking("india_wyckoff"); assert ok, msg
d, _ = database.get_screener_results("india_wyckoff"); assert d["results"][0]["symbol"] == "X"
A.run_screener = lambda market: (_ for _ in ()).throw(RuntimeError("boom"))
ok, msg = A._scanner_run_blocking("india"); assert not ok and "boom" in msg
c = A.app.test_client()
assert c.get("/api/scanners/auto").status_code in (401, 403)
print("SCANNER AUTO OK")
