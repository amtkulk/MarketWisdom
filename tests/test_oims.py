exec(open('/home/claude/mwtest/test_oiw.py').read().split('T = lambda h, m')[0])
import datetime as dt, io, zipfile, csv
def bhav_zip(day, oi_fn, spot):
    buf = io.StringIO(); w = csv.writer(buf)
    w.writerow(["TradDt", "BizDt", "TckrSymb", "XpryDt", "StrkPric", "OptnTp", "OpnIntrst", "ChngInOpnIntrst", "UndrlygPric"])
    for exp in (WK, MO):
        for k in range(25000, 26801, 50):
            for t in ("CE", "PE"):
                w.writerow([day, day, "NIFTY", exp, "%.1f" % k, t, oi_fn(exp, k, t), 0, spot])
    z = io.BytesIO(); zf = zipfile.ZipFile(z, "w"); zf.writestr("b.csv", buf.getvalue()); zf.close(); return z.getvalue()
DAYS = {dt.date(2026, 12, 7): 400_000, dt.date(2026, 12, 8): 700_000, dt.date(2026, 12, 9): 1_000_000}
dl = []
def download(d):
    dl.append(d)
    base = DAYS.get(d)
    if base is None: return None
    return bhav_zip(d.isoformat(), lambda e, k, t: base + (300_000 if (k, t) == (26000, "CE") else 0), 25850 + (d.day - 7) * 20)
fo_bhav._download = download
fo_bhav.latest = lambda *a, **k: fo_bhav.parse_bhavcopy(download(dt.date(2026, 12, 9)))
T = lambda h, m: dt.datetime(2026, 12, 10, h, m)
W.snapshot("NIFTY", T(9, 18))
ADD.update({(WK, 26000, "CE"): 900_000, (WK, 25800, "PE"): 200_000})
W.snapshot("NIFTY", T(10, 0))
W.now_ist = lambda: T(10, 2)
v = W.multi_view("NIFTY", "weekly", days=4)
print([ (p["d"][-2:], p["t"], p["src"]) for p in v["points"]], v["default"], v["atm"])
assert [p["src"] for p in v["points"]] == ["close", "close", "close", "live", "live"]
s26 = next(s for s in v["series"] if s["id"] == "26000CE")
assert s26["values"] == [700000, 1000000, 1300000, 1000000, 1900000], s26["values"]
assert v["default"][0] == "26000CE" and v["default"][1] == "25800PE", v["default"]
assert len(v["series"]) == 10 and v["spot_series"][:3] == [25850, 25870, 25890]
n_dl = len(dl); W.multi_view("NIFTY", "weekly", days=4); assert len(dl) == n_dl, "past days cached"
m = W.multi_view("NIFTY", "monthly"); assert m["expiry"] == MO
import app as A
j = A.app.test_client().get("/api/nifty/oi-strikes?expiry=weekly&days=3").get_json()
assert len(j["points"]) == 4 and j["points"][0]["d"] == "2026-12-08", j["points"]
# before today's first reading: past days only
W.now_ist = lambda: dt.datetime(2026, 12, 11, 8, 0)
v2 = W.multi_view("NIFTY", "weekly", days=3); assert [p["d"][-2:] for p in v2["points"]][-2:] == ["10", "10"] and v2["points"][0]["d"] == "2026-12-08"
print("OIMS OK")
