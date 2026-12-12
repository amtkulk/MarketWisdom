import sys, os, types, datetime as dt, math, io, zipfile, csv
sys.path.insert(0, "/home/claude/marketwisdom/backend"); sys.path.insert(0, "/home/claude/mwtest")
os.chdir("/home/claude/mwtest/runs/swing")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import eod, fake_eod, swing, fno_positioning as FP, fo_bhav, market_regime as MR
data = fake_eod.install()
days = data["index"]["NIFTY"]["d"]
def make(kind):
    """Uptrend 480 days, then an 8-day coil, then (kind) on the last day."""
    n = len(days); c = [100 * (1.0025 ** i) for i in range(n)]
    o, h, l, v = [], [], [], []
    for i in range(n):
        x = c[i]; o.append(x * 0.995); h.append(x * 1.02); l.append(x * 0.98); v.append(1e6)
    top = c[n - 10]
    for i in range(n - 9, n - 1):                       # coil: flat, tight, quiet
        c[i] = top * (1 + 0.004 * math.sin(i)); o[i] = c[i] * 0.998; h[i] = c[i] * 1.012; l[i] = c[i] * 0.988; v[i] = 6e5
    i = n - 1
    if kind == "breakout":
        o[i] = top * 1.005; c[i] = top * 1.045; h[i] = top * 1.05; l[i] = top * 1.0; v[i] = 2.4e6
    elif kind == "ready":
        c[i] = top * 1.0; o[i] = top * 0.995; h[i] = top * 1.008; l[i] = top * 0.99; v[i] = 5e5
    elif kind == "gap":
        for j in range(n - 9, n): c[j] = top; h[j] = top * 1.012; l[j] = top * 0.988; o[j] = top; v[j] = 9e5
        j = n - 2; o[j] = top * 1.06; l[j] = top * 1.05; c[j] = top * 1.08; h[j] = top * 1.09; v[j] = 3e6
        o[i] = c[j]; c[i] = top * 1.09; h[i] = top * 1.1; l[i] = top * 1.07; v[i] = 1.5e6
    return {"d": list(days), "o": o, "h": h, "l": l, "c": c, "v": v}
for k in ("breakout", "ready", "gap"):
    data["stocks"]["T_" + k.upper()] = make(k); data["info"]["T_" + k.upper()] = {"name": k, "industry": "IT"}
# F&O file with stock futures/options, and a delivery file
buf = io.StringIO(); w = csv.writer(buf)
w.writerow(["TradDt", "BizDt", "FinInstrmTp", "TckrSymb", "XpryDt", "StrkPric", "OptnTp", "OpnIntrst", "ChngInOpnIntrst", "UndrlygPric", "ClsPric", "PrvsClsgPric"])
w.writerow(["2026-12-11", "2026-12-11", "STF", "T_BREAKOUT", "2026-12-29", "", "", 1_200_000, 200_000, 0, 104.5, 100])
w.writerow(["2026-12-11", "2026-12-11", "STF", "STK05", "2026-12-29", "", "", 1_000_000, 150_000, 0, 95, 100])
w.writerow(["2026-12-11", "2026-12-11", "STO", "T_BREAKOUT", "2026-12-29", "400", "CE", 500_000, 300_000, 355, 2, 1])
w.writerow(["2026-12-11", "2026-12-11", "IDO", "NIFTY", "2026-12-15", "26000", "CE", 1_000_000, 0, 25900, 50, 40])
z = io.BytesIO(); zf = zipfile.ZipFile(z, "w"); zf.writestr("b.csv", buf.getvalue()); zf.close()
bh = fo_bhav.parse_bhavcopy(z.getvalue())
assert bh["fut"]["T_BREAKOUT"]["chg"] == 200_000 and bh["opt"]["T_BREAKOUT"]["top_ce"][0] == 400, bh["fut"]
fo_bhav.latest = lambda *a, **k: bh
def deliv(d):
    rows = ["SYMBOL, SERIES, DATE1, PREV_CLOSE, OPEN_PRICE, HIGH_PRICE, LOW_PRICE, LAST_PRICE, CLOSE_PRICE, AVG_PRICE, TTL_TRD_QNTY, TURNOVER_LACS, NO_OF_TRADES, DELIV_QTY, DELIV_PER"]
    spike = d.isoformat() == days[-1]
    rows.append("T_GAP, EQ, x, 100, 0, 0, 0, 0, %s, 0, 900000, 0, 0, %d, %s" % ("109" if spike else "100", 700000 if spike else 200000, "77.8" if spike else "40"))
    rows.append("STK01, EQ, x, 100, 0, 0, 0, 0, 101, 0, 900000, 0, 0, 200000, 22")
    return "\n".join(rows)
FP.now_ist = lambda: dt.datetime(2026, 12, 11, 19, 30)
fp = FP.build(download=deliv)
lab = {r["symbol"]: r["label"] for r in fp["fno"]}
assert lab["T_BREAKOUT"] == "Long buildup" and lab["STK05"] == "Short buildup", lab
assert fp["delivery"] and fp["delivery"][0]["symbol"] == "T_GAP" and fp["delivery"][0]["times"] >= 3, fp["delivery"]
# deals parser
dl = swing.parse_deals("Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,Trade Price / Wght. Avg. Price,Remarks\n11-DEC-2026,T_READY,x,BIG FUND LLP,BUY,1000000,105.5,-\n11-DEC-2026,STK01,x,SELLER,SELL,1000000,100,-\n", "bulk")
assert len(dl) == 1 and dl[0]["value_cr"] == 10.6
swing._deals = lambda: {"T_READY": [dict(dl[0], day="2026-12-11")]}
swing._orders = lambda days=4: {"T_GAP": [{"date": "2026-12-10", "text": "Order worth Rs 500 Cr", "link": None}]}
MR._cache["val"] = None
import time; t0 = time.time()
d = swing.build()
print("secs", round(time.time() - t0, 1), "odds", d["odds"])
P = {r["symbol"]: r for r in d["breakouts"] + d["ready"] + d["gaps"] + d["leaders"]}
b, r, g = P.get("T_BREAKOUT"), P.get("T_READY"), P.get("T_GAP")
print(b and (b["setup"], b["entry"], b["stop"], b["target"], b["score"], b["reasons"]))
print(r and (r["setup"], r["entry"], r["stop"], r["reasons"]))
print(g and (g["setup"], g["setups"], g["reasons"]))
assert b and b["setup"] == "breakout" and b["stop"] < b["entry"] < b["target"] and any("long buildup" in x for x in b["reasons"]) and any("400" in x for x in b["reasons"])
assert r and r["setup"] == "ready" and r["buy_stop"] and any("bulk buy deal" in x for x in r["reasons"])
assert g and "gap" in g["setups"] and any("order win" in x for x in g["reasons"]) and any("delivery" in x for x in g["reasons"])
assert [x["score"] for x in d["sectors"]] == sorted([x["score"] for x in d["sectors"]], reverse=True) and d["sectors"][0]["rank"] == 1
assert "leader" in d["odds"] and 0 <= d["odds"]["leader"]["win_pct"] <= 100 and all(0 <= v["win_pct"] <= 100 for v in d["odds"].values() if v)
assert d["picks"] and d["picks"][0]["rank"] == 1
import track_record; time.sleep(0.5)
idx, _ = database.get_screener_results("picks_index"); assert idx, "swing picks logged"
import app as A
A.current_user = lambda: {"email": "a@b.c", "name": "A", "is_admin": True}; A._session_user = A.current_user; A._has_consent = lambda e: True
j = A.app.test_client().get("/api/swing").get_json(); assert j["picks"], j.keys()
print("SWING OK")
