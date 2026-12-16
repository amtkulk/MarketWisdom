import sys, os, types, datetime as dt, math, json
sys.path.insert(0, "/home/claude/marketwisdom/backend"); sys.path.insert(0, "/home/claude/mwtest")
os.chdir("/home/claude/mwtest/runs/radar")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import options_radar as O, radar_fake, fo_bhav
fo_bhav.latest = lambda *a, **k: None
# maths: IV round trip
p = O.b76(26000, 26300, 10/365, 0.14, "CE"); assert abs(O.implied_vol(p, 26000, 26300, 10/365, "CE") - 0.14) < 1e-4
S = radar_fake.setup()
t0 = __import__("time").time()
d = O.analyze("NIFTY")
print("secs", round(__import__("time").time() - t0, 2))
print(d["view"], d["view_label"], d["confidence"], "IV", d["atm_iv"], "HV", d["hv20"], d["regime"], "F", d["forward"], "atm", d["atm"], "sd", d["sd_move"], "walls", d["support"], d["resistance"], "pcr", d["pcr"])
for r in d["reasons"]: print("  ", r)
assert d["expiry"] == "2026-12-15" and d["monthly"] == "2026-12-29" and d["lot"] == 65
assert abs(d["atm_iv"] - 13.0) < 0.6, d["atm_iv"]                     # recovers the IV we priced with
assert abs(d["forward"] / 25900 - math.exp(0.065 * O._years_to("2026-12-15", O.now_ist()))) < 0.001
assert d["resistance"] == 26200 and d["support"] == 25600, (d["support"], d["resistance"])
names = {s["key"]: s for s in d["strategies"]}
assert len(names) == 12, list(names)
for s in d["strategies"]:
    print("%-17s %-11s pop %3s  net %6s/lot %8s  maxP %8s maxL %8s  BE %s  margin %s rom %s  %s" % (s["name"], s["fit"], s["pop"], "CR" if s["credit"] else "DR", s["net_lot"], s["max_profit_lot"], s["max_loss_lot"], s["breakevens"], s.get("margin"), s.get("rom"), s["fit_note"][:60]))
ic = names["iron_condor"]
assert ic["credit"] and len(ic["breakevens"]) == 2 and ic["max_loss_lot"] > 0 and 40 <= ic["pop"] <= 90, ic
assert ic["legs"][2]["strike"] >= 26200 or abs(ic["legs"][2]["delta"]) <= 0.2
bps = names["bull_put_spread"]; assert bps["legs"][0]["strike"] == 25600 and bps["at_wall"], bps["legs"][0]   # sold at the put wall
assert names["short_strangle"]["unlimited_loss"] and names["short_strangle"]["max_loss_lot"] is None
assert names["long_call"]["unlimited_profit"] and names["long_call"]["max_loss_lot"] == names["long_call"]["net_lot"]
# POP check: long straddle POP + short straddle POP ~ 100 (mirror), within spread effects
assert 95 <= names["long_straddle"]["pop"] + names["short_straddle"]["pop"] <= 105
# margins (estimate path) exist for selling strategies
assert all(s.get("margin") for s in d["strategies"])
assert d["chain"] and len(d["chain"]) >= 41 and d["chain"][0]["ce"]["lots"] is not None and d["iv_rank"]["days"] == 1
# stock: monthly, IV vs HV regime makes sense (IV 24 vs HV low -> rich)
r = O.analyze("RELIANCE")
print("RELIANCE", r["view_label"], r["atm_iv"], r["hv20"], r["regime"], r["lot"], r["expiry"])
assert r["expiry"] == "2026-12-29" and r["lot"] == 500 and r["regime"] == "rich"
# screener
O.run_screener(); sc = O.screener()
assert len(sc["rows"]) == 2 and sc["rows"][0]["top"], sc
# Flask routes (admin gate)
import app as A
c = A.app.test_client()
assert c.get("/api/radar/analyze?symbol=NIFTY").status_code in (401, 403)
A.current_user = lambda: {"email": "a@b.c", "name": "A", "is_admin": True}; A._session_user = A.current_user; A._has_consent = lambda e: True
j = c.get("/api/radar/analyze?symbol=NIFTY").get_json(); assert j["symbol"] == "NIFTY" and j["strategies"], j.get("error")
j = c.get("/api/radar/analyze?symbol=NOPE").get_json(); assert "error" in j
# Nifty page: open interest only (no strategies / margin), signed-in users, shared 1-minute cache
A.current_user = lambda: {"email": "u@b.c", "name": "U", "is_admin": False}; A._session_user = A.current_user
j = c.get("/api/nifty/oi-chain").get_json()
assert j["chain"] and j["atm"] and "strategies" not in j and j["support"] <= j["atm"] <= j["resistance"] + 1e9, j.get("error")
assert {"lots", "chg_lots", "iv", "delta", "theta", "vega", "label"} <= set(j["chain"][0]["ce"]), j["chain"][0]["ce"].keys()
calls = []
_an = O.analyze
O.analyze = lambda *a, **k: (calls.append(k), _an(*a, **k))[1]
O._oi_cache.clear()
c.get("/api/nifty/oi-chain"); c.get("/api/nifty/oi-chain")
assert calls == [{"oi_only": True}], calls
A.current_user = lambda: None; A._session_user = A.current_user
assert c.get("/api/nifty/oi-chain").status_code == 401
print("RADAR OK")
