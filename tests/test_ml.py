"""Market Brain: labels, a planted pattern the model must find, honest test split, Nifty range, history snapshot, routes."""
import sys, os, types, random, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.makedirs("/home/claude/mwtest/runs/ml", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/ml")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "pymongo", "mplfinance", "google.genai"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
try:
    import sklearn  # noqa
except Exception:
    print("scikit-learn not installed — skipping"); raise SystemExit(0)
import database; database.init_db()
import fake_eod
import numpy as np
import ml_brain as M

END = dt.date(2026, 12, 18)
data = fake_eod.install(end=END)
days = fake_eod.trading_days(END, 500)
for i in range(60, 200):                                   # more stocks, so there is enough to learn from
    data["stocks"]["X%03d" % i] = fake_eod.series(days, 60 + i, 0.0003, 0.02, i)
    data["info"]["X%03d" % i] = {"name": "x", "industry": fake_eod.INDS[i % 6]}

# ── label logic on a hand-made series ──
s = {"d": [d.isoformat() for d in days[:100]], "o": [100.0] * 100, "h": [101.0] * 100, "l": [99.0] * 100, "c": [100.0] * 100, "v": [1e6] * 100}
s["h"][90] = 106                                           # day 89's trade: +5% reached on day 90 → win
s["h"][95], s["l"][95] = 106, 96.5                         # day 94: both on the same day → loss
s["l"][97] = 96.9                                          # day 96: stop first → loss
f = M._stock_frame("T", s, "IT")
assert f["y"].iloc[89] == 1 and f["y"].iloc[94] == 0 and f["y"].iloc[96] == 0 and f["y"].iloc[50] == 0, f["y"].iloc[[50, 89, 94, 96]].tolist()
assert np.isnan(f["y"].iloc[-1]) and np.isnan(f["y"].iloc[-3])
s2 = dict(s, c=list(s["c"]), o=list(s["o"]), h=list(s["h"]), l=list(s["l"]))
s2["c"][60] = 50; s2["o"][60] = 50; s2["h"][60] = 51; s2["l"][60] = 49     # a split-like jump → nearby labels dropped
f2 = M._stock_frame("T", s2, "IT")
assert np.isnan(f2["y"].iloc[57]) and np.isnan(f2["y"].iloc[60])

# ── plant a pattern: a volume spike (4x) is followed by a +7% day with no stop hit ──
rng = random.Random(1)
for sym, st in data["stocks"].items():
    for t in range(60, len(st["d"]) - 4):
        if rng.random() < 0.06:
            st["v"][t] *= 4
            st["o"][t + 1] = st["c"][t]
            st["h"][t + 1] = max(st["h"][t + 1], st["o"][t + 1] * 1.07)
            st["l"][t + 1] = max(st["l"][t + 1], st["o"][t + 1] * 0.985)
            st["c"][t + 1] = st["o"][t + 1] * 1.05
            for k in (2, 3):
                st["l"][t + k] = max(st["l"][t + k], st["o"][t + 1] * 0.98)
out = M.train()
mt = out["metrics"]
assert mt["auc"] > 0.6 and mt["top10_daily"] > mt["base"] * 1.25 and out["verdict"][0] == "good", (mt, out["verdict"])
assert out["importance"][0]["feature"] == "volx", out["importance"][:3]
assert out["test"][0] > out["train"][1], (out["train"], out["test"])                # tested only on later dates
assert out["session"] == END.isoformat() and len(out["top"]) == 25 and out["top"][0]["prob"] >= out["top"][-1]["prob"]
assert len(out["calibration"]) == 10 and out["calibration"][-1]["actual"] > out["calibration"][0]["actual"]
assert out["ranks"][out["top"][0]["sym"]] == 1 and len(out["scores"]) == out["universe_today"]
n = out["nifty"]
assert n and n["move_typical"] < n["move_70"] < n["move_90"] and n["band_70"][0] < n["close"] < n["band_70"][1] and 0 <= n["checked"]["move"] <= 100

# ── no pattern → honest 'none' verdict ──
fake_eod.install(end=END)
out2 = M.train()
assert out2["verdict"][0] in ("none", "weak") and abs(out2["metrics"]["auc"] - 0.5) < 0.08, out2["metrics"]

# ── history snapshot + page data ──
import market_regime, sector_pulse, options_radar, stock_of_day
market_regime.get = lambda: {"state": "good", "label": "Good", "vix": 13.2, "nifty": 26000}
sector_pulse.view = lambda: {"live": {"breadth": {"adv": 300, "dec": 200}, "sectors": [{"label": "IT", "avg": 1.2, "adv": 20, "dec": 5, "flow_x": 1.3}]}}
options_radar.oi_chain = lambda sym, exp=None: {"expiry": "2026-12-22", "spot": 26000, "pcr": 0.9, "support": 25800, "resistance": 26200}
stock_of_day.view = lambda: {"rows": [{"symbol": "STK05", "hits": 3}, {"symbol": "NOTIN500", "hits": 2}]}
snap = M.snapshot(dt.datetime(2026, 12, 18, 15, 45))
assert snap["mood"]["state"] == "good" and snap["sectors"]["IT"][0] == 1.2 and snap["nifty_oi"]["pcr"] == 0.9 and snap["sotd"][0] == ["STK05", 3]
hs = M.history_status()
assert hs["days"] == 1 and all(p["days"] == 1 for p in hs["parts"])
v = M.view()
assert v["model"] and "scores" not in v["model"] and v["sotd"][0]["sym"] in ("STK05", "NOTIN500") and v["history"]["days"] == 1
assert next(x for x in v["sotd"] if x["sym"] == "NOTIN500")["prob"] is None

# ── routes: admins only ──
import app as A
c = A.app.test_client()
A.current_user = lambda: {"email": "u@x", "is_admin": False}; A._session_user = A.current_user
assert c.get("/api/ml/brain").status_code == 403 and c.post("/api/ml/retrain").status_code == 403
A.current_user = lambda: {"email": "a@x", "is_admin": True}; A._session_user = A.current_user
j = c.get("/api/ml/brain").get_json()
assert j["model"]["metrics"] and j["history"]["days"] == 1
print("ML OK", mt, out["importance"][:3])
