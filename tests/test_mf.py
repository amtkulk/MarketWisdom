"""Mutual funds: AMFI file parsing, search, NAV stats vs a hand check, benchmark, category board."""
import sys, os, types, math, json, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/mf", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/mf")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import mutual_funds as mf

TODAY = dt.date(2026, 12, 14)
mf.now_ist = lambda: dt.datetime(2026, 12, 14, 20, 0)

# ── a fake AMFI file: 3 categories, direct/regular, growth/IDCW, plus a close-ended scheme ──
FUNDS = []
amfi = ["Scheme Code;ISIN Div Payout/ ISIN Growth;ISIN Div Reinvestment;Scheme Name;Net Asset Value;Date", ""]
code = 100000
for cat, cagr in (("Equity Scheme - Flexi Cap Fund", 0.14), ("Equity Scheme - Small Cap Fund", 0.20), ("Other Scheme - Index Funds", 0.12)):
    amfi += ["Open Ended Schemes(%s)" % cat, ""]
    for h, house in enumerate(("Alpha Mutual Fund", "Beta Mutual Fund", "UTI Mutual Fund")):
        amfi += [house, ""]
        for plan in ("Direct Plan", "Regular Plan"):
            for opt in ("Growth", "IDCW"):
                code += 1
                nm = "%s %s - %s - %s" % (house.replace(" Mutual Fund", ""), cat.split(" - ")[1].replace(" Fund", "") + " Fund", plan, opt)
                if cat.endswith("Index Funds") and house.startswith("UTI"):
                    nm = "UTI Nifty 50 Index Fund - %s - %s" % (plan, opt)
                FUNDS.append({"code": code, "name": nm, "cagr": cagr + 0.01 * h - (0.01 if plan == "Regular Plan" else 0), "cat": cat, "house": house})
                amfi.append("%d;INF%06d;-;%s;123.4567;12-Dec-2026" % (code, code, nm))
        amfi.append("")
amfi += ["Close Ended Schemes(Equity Scheme - ELSS)", "", "Gamma Mutual Fund", "", "999999;INF1;-;Gamma Closed Fund - Growth;10;12-Dec-2026"]
AMFI_TEXT = "\n".join(amfi)

START = dt.date(2015, 1, 1)


def nav_series(f):
    rows, d, i = [], START, 0
    while d <= dt.date(2026, 12, 12):
        if d.weekday() < 5:
            t = (d - START).days / 365.0
            wob = 0.06 * math.sin(i / 40.0 + f["code"] % 7)
            if dt.date(2020, 2, 20) <= d <= dt.date(2020, 6, 30):
                wob -= 0.25 * math.sin((d - dt.date(2020, 2, 20)).days / 131 * math.pi)   # a 2020-style fall and recovery
            rows.append((d, 10 * (1 + f["cagr"]) ** t * (1 + wob)))
            i += 1
        d += dt.timedelta(days=1)
    return rows


SER = {f["code"]: nav_series(f) for f in FUNDS}
calls = []


class Resp:
    def __init__(self, text=None, js=None):
        self.text, self._js = text, js
    def json(self):
        return self._js
    def raise_for_status(self):
        pass


def fake_http(url, timeout=30):
    calls.append(url)
    if "NAVAll" in url:
        return Resp(text=AMFI_TEXT)
    code = int(url.split("/mf/")[1].split("?")[0])
    f = next(x for x in FUNDS if x["code"] == code)
    rows = SER[code]
    if "startDate=" in url:
        sd = dt.date.fromisoformat(url.split("startDate=")[1][:10])
        rows = [r for r in rows if r[0] >= sd]
    return Resp(js={"meta": {"fund_house": f["house"], "scheme_category": f["cat"], "scheme_code": code, "scheme_name": f["name"]},
                    "data": [{"date": d.strftime("%d-%m-%Y"), "nav": "%.4f" % v} for d, v in reversed(rows)], "status": "SUCCESS"})


mf._http = fake_http
mf.MIN_LIST = 10

# ── list + search ──
L = mf.scheme_list()
assert len(L) == len(FUNDS) and all(s["category"] for s in L), len(L)          # close-ended scheme dropped
assert L[0]["house"] == "Alpha Mutual Fund" and L[0]["category"] == "Equity Scheme - Flexi Cap Fund" and L[0]["nav"] == 123.4567
mf._state["list_at"] = 0
mf.LIST_TTL = 10 ** 9
mf.scheme_list(); n = len(calls); mf.scheme_list()
assert len(calls) == n
r = mf.search("smallcap beta")
assert len(r) == 1 and "Beta Small Cap" in r[0]["name"] and "Direct" in r[0]["name"] and r[0]["category"] == "Small Cap", r
assert len(mf.search("small cap", direct_only=False, growth_only=False)) == 12
assert len(mf.search("small cap")) == 3
assert mf.search("") == []
assert mf.bench_code() == next(f["code"] for f in FUNDS if f["name"] == "UTI Nifty 50 Index Fund - Direct Plan - Growth")

# ── stats vs hand calculation ──
fcode = r[0]["code"]
F = mf.fund(fcode)
rows = SER[fcode]
end = rows[-1][0]
def at(d):
    return [v for dd, v in rows if dd <= d][-1]
exp3 = ((rows[-1][1] / at(end - dt.timedelta(days=1095))) ** (365 / 1095) - 1) * 100
assert abs(F["returns"]["3Y"] - exp3) < 0.01, (F["returns"]["3Y"], exp3)
exp1m = (rows[-1][1] / at(end - dt.timedelta(days=30)) - 1) * 100
assert abs(F["returns"]["1M"] - exp1m) < 0.01
assert F["returns"]["10Y"] is not None and F["returns"]["Launch"] is not None
assert F["nifty"]["3Y"] is not None and F["returns"]["3Y"] > F["nifty"]["3Y"]         # small cap grows faster here
assert F["mdd"] < -15 and "2020-02-19" <= F["mdd_when"][1] <= "2020-07-01", (F["mdd"], F["mdd_when"])
assert F["vol3y"] > 0 and F["sharpe3y"] is not None
ys = {y["year"]: y for y in F["years"]}
assert 2016 in ys and 2026 in ys and ys[2026]["ytd"] and "nifty" in ys[2016]
assert abs(ys[2019]["fund"] - (at(dt.date(2019, 12, 31)) / at(dt.date(2018, 12, 31)) - 1) * 100) < 0.01
assert F["rolling3y"]["samples"] > 300 and F["rolling3y"]["min"] <= F["rolling3y"]["median"] <= F["rolling3y"]["max"]
assert F["rolling3y"]["beat_pct"] >= 50, F["rolling3y"]
assert len(F["series"]["d"]) == len(rows) and F["series"]["d"][0] == START.isoformat() and F["plan"] == "Direct" and F["option"] == "Growth"
json.dumps(F)
n = len(calls); mf.fund(fcode); assert len(calls) == n          # cached
B = mf.bench_series()
assert B["d"][-1] == "2026-12-11"

# ── board ──
b = mf.build_board(pause=0)
cats = [c["category"] for c in b["categories"]]
assert cats == ["Small Cap", "Flexi Cap", "Index Funds"], cats
assert len(b["funds"]) == 9 and all("Direct" in x["name"] for x in b["funds"]), len(b["funds"])
assert all(any("startDate=" in c for c in calls if c.endswith(str(x["code"])) or ("/%d?" % x["code"]) in c) for x in b["funds"])
T = mf.top("Small Cap")
assert T["ready"] and [x["r3y"] for x in T["funds"]] == sorted([x["r3y"] for x in T["funds"]], reverse=True)
assert T["funds"][0]["name"].startswith("UTI") and T["nifty"]["r3y"] is not None
assert mf.top()["category"] == "Flexi Cap"
# AMFI down after a restart → yesterday's saved list; nothing saved → mfapi's own list
mf._state.update(list=None, list_at=0)
_h = mf._http
def down(url, timeout=30):
    if "NAVAll" in url: raise IOError("amfi down")
    return _h(url, timeout)
mf._http = down
assert len(mf.scheme_list()) == len(FUNDS) and mf.scheme_list()[0]["category"]
database.save_screener_results("mf_list", [])
mf._state.update(list=None, list_at=0)
def down2(url, timeout=30):
    if "NAVAll" in url: raise IOError("amfi down")
    if url.endswith("/mf"): return Resp(js=[{"schemeCode": f["code"], "schemeName": f["name"]} for f in FUNDS])
    return _h(url, timeout)
mf._http = down2
assert len(mf.scheme_list()) == len(FUNDS) and len(mf.search("small cap")) == 3
mf._http = _h
print("MF OK", F["returns"], F["rolling3y"], cats)
