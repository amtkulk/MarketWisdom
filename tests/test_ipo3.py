exec(open('/home/claude/mwtest/test_ipo2.py').read().split('NOW[0] = dt.datetime(2026, 12, 9, 17, 30)')[0])
NSE.pop("/api/ipo-active-category?symbol=VERITAS")          # NSE category data not available
NOW[0] = dt.datetime(2026, 12, 10, 0, 5)                    # just after midnight
v = ipo.view(ipo.refresh())
I = {x["name"].split()[0]: x for x in v["items"]}
assert I["Mehta"]["subs"]["total"] == 9.9 and I["Veritas"]["subs"]["src"] == "ai", (I["Mehta"].get("subs"), I["Veritas"].get("subs"))
assert any(c.startswith("Today is") for c in calls)
# real nse_get: browser fetch fails here (no network) -> falls back to the app helper
import importlib; importlib.reload(ipo) if False else None
src = open('/home/claude/marketwisdom/backend/ipo.py').read()
ns = {}; import types as T; m = T.ModuleType("ipo_fresh"); exec(compile(src, "ipo_fresh", "exec"), m.__dict__)
m.init(nse_get=lambda ep: {"ok": ep})
print(m.nse_get("/api/x"))
print("IPO3 OK")
