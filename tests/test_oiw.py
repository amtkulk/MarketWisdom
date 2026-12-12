import sys, os, types, datetime as dt, io, zipfile, csv
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.chdir("/home/claude/mwtest/runs/oiw")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import angel, fo_bhav, oi_writers as W
TODAY = dt.date(2026, 12, 10)          # Thursday
WK, MO = "2026-12-15", "2026-12-29"    # weekly Tue, monthly last Tue
fo = {"NIFTY": []}
n = 0
for exp in (WK, MO, "2027-01-26"):
    for k in range(25000, 26801, 50):
        for t in ("CE", "PE"):
            n += 1
            fo["NIFTY"].append((str(100000 + n), "NIFTY%s%d%s" % (exp, k, t), t, exp, float(k), 65, 0.05, "IDX"))
angel._master.update(date="x", eq={}, idx={"NIFTY 50": "99926000"}, fo=fo, mcx={}, tok=angel._tok_index(fo), mtok={}, loaded_at="t", error=None)
angel.load_master = lambda force=False: angel._master
angel.configured = lambda: True
SPOT = [25890.0]
# prev-close OI per strike: 10 lakh shares everywhere; today CE writing at 26000/26050, PE at 25800
ADD = {}
def quotes(keys, max_age=3.0):
    out = {}
    for ex, tok in keys:
        if tok == "99926000":
            out[(ex, tok)] = {"ltp": SPOT[0]}; continue
        _, c = angel.contract(tok)
        oi = 1_000_000 + ADD.get((c[3], int(c[4]), c[2]), 0)
        out[(ex, tok)] = {"ltp": 50.0, "oi": oi}
    return out
angel.quotes = quotes
# end-of-day file for 9 Dec in NSE's UDiFF column layout
buf = io.StringIO(); w = csv.writer(buf)
w.writerow(["TradDt", "BizDt", "TckrSymb", "XpryDt", "StrkPric", "OptnTp", "OpnIntrst", "ChngInOpnIntrst", "UndrlygPric"])
for exp in (WK, MO):
    for k in range(25000, 26801, 50):
        for t in ("CE", "PE"):
            w.writerow(["2026-12-09", "2026-12-09", "NIFTY", exp, "%.1f" % k, t, 1_000_000, 0, 25850])
z = io.BytesIO(); zf = zipfile.ZipFile(z, "w"); zf.writestr("BhavCopy.csv", buf.getvalue()); zf.close()
parsed = fo_bhav.parse_bhavcopy(z.getvalue())
assert parsed["strikes"]["NIFTY"][WK]["26000"] == [1_000_000, 1_000_000], list(parsed["strikes"]["NIFTY"][WK])[:3]
fo_bhav.latest = lambda *a, **k: parsed
T = lambda h, m: dt.datetime(2026, 12, 10, h, m)
W.snapshot("NIFTY", T(9, 18))
ADD.update({(WK, 26000, "CE"): 300_000, (WK, 25800, "PE"): 100_000})
SPOT[0] = 25905.0
W.snapshot("NIFTY", T(10, 0))
ADD.update({(WK, 26000, "CE"): 500_000, (WK, 26050, "CE"): 200_000, (WK, 25800, "PE"): 150_000, (MO, 25800, "PE"): 900_000})
W.snapshot("NIFTY", T(11, 0))
W.now_ist = lambda: T(11, 2)
v = W.view("NIFTY", "weekly")
print(v["times"], v["ce_writing"], v["pe_writing"], v["atm"], v["strikes"], v["baseline"], v["reading"])
assert v["atm"] == 25900 and v["strikes"] == [25800, 25850, 25900, 25950, 26000]
assert v["ce_writing"] == [0, 300000, 500000] and v["pe_writing"] == [0, 100000, 150000], v
assert v["baseline"] == "close of 2026-12-09" and v["reading"]["tone"] == "bear"
row = next(r for r in v["table"] if r["strike"] == 26000); assert row["ce_chg"] == 500000 and row["pe_chg"] == 0
m = W.view("NIFTY", "monthly")
assert m["expiry"] == MO and m["pe_writing"][-1] == 900000 and m["ce_writing"][-1] == 0 and m["reading"]["tone"] == "bull", m["reading"]
# unit mismatch: NSE file in contracts (÷65) is detected and scaled
p2 = fo_bhav.parse_bhavcopy(z.getvalue())
for e in p2["strikes"]["NIFTY"].values():
    for k in e: e[k] = [x / 65 for x in e[k]]
fo_bhav.latest = lambda *a, **k: p2
v2 = W.view("NIFTY", "weekly"); assert v2["ce_writing"][-1] == 500000, v2["ce_writing"]
# no end-of-day file: first reading of the day is the baseline
fo_bhav.latest = lambda *a, **k: None
v3 = W.view("NIFTY", "weekly"); assert v3["baseline"] == "first reading today" and v3["ce_writing"] == [0, 300000, 500000]
# route
import app as A
fo_bhav.latest = lambda *a, **k: parsed
c = A.app.test_client()
j = c.get("/api/nifty/oi-writers?expiry=weekly").get_json()
assert j["expiry"] == WK and len(j["times"]) == 3, j
# next morning before the open: shows yesterday
W.now_ist = lambda: dt.datetime(2026, 12, 11, 8, 0)
assert W.view("NIFTY", "weekly")["day"] == "2026-12-10"
print("OIW OK")
