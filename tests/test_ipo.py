import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.chdir("/home/claude/mwtest/runs/ipo")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1"); os.environ.pop("GEMINI_API_KEY", None)
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import ipo
NOW = [dt.datetime(2026, 12, 9, 23, 0)]
ipo.now_ist = lambda: NOW[0]
H = '''<html><body><table><thead><tr><th>#</th><th>Company</th><th>Status</th><th>GMP⇅</th><th>Est. Listing⇅</th><th>Issue Price⇅</th><th>Lot Size⇅</th><th>Open⇅</th><th>Close⇅</th><th>Allotment⇅</th><th>Listing⇅</th></tr></thead><tbody>
<tr><td>1</td><td><a>Atomberg Technologies IPO</a></td><td>Upcoming</td><td>+25</td><td>₹152 (19.69%)</td><td>₹1,329.57 Cr</td><td>118</td><td>11 Dec 2026</td><td>15 Dec 2026</td><td>16 Dec 2026</td><td>18 Dec 2026</td></tr>
<tr><td>2</td><td>Oravel Stays (OYO) IPO</td><td>Upcoming</td><td>+0.2</td><td>1.54% (₹13.2)</td><td>₹3,350.00 Cr</td><td>1153</td><td>11 Dec 2026</td><td>15 Dec 2026</td><td>16 Dec 2026</td><td>18 Dec 2026</td></tr>
<tr><td>7</td><td>Veritas Finance IPO</td><td>Live</td><td>+5</td><td>₹356 (1.42%)</td><td>₹1,183.57 Cr</td><td>42</td><td>09 Dec 2026</td><td>11 Dec 2026</td><td>14 Dec 2026</td><td>16 Dec 2026</td></tr>
<tr><td>10</td><td>Mehta Hitech Industries IPO</td><td>Live</td><td>+25</td><td>₹265 (10.42%)</td><td>₹153.50 Cr</td><td>60</td><td>08 Dec 2026</td><td>10 Dec 2026</td><td>11 Dec 2026</td><td>15 Dec 2026</td></tr>
<tr><td>11</td><td>Old Listed IPO</td><td>Listed</td><td>0</td><td>₹100 (0.00%)</td><td>₹10 Cr</td><td>100</td><td>01 Dec 2026</td><td>03 Dec 2026</td><td>04 Dec 2026</td><td>05 Dec 2026</td></tr>
</tbody></table></body></html>'''
SME = H.replace("Atomberg Technologies", "Sobo Films Holdings").replace("Oravel Stays (OYO)", "Aditya Creative Ornaments").replace("Veritas Finance", "Govindah Nutrition").replace("Mehta Hitech Industries", "Tiny Co")
rows = ipo.parse_nt_table(H, "Mainboard")
assert len(rows) == 5, rows
a = rows[0]
assert a["name"] == "Atomberg Technologies" and a["gmp"] == 25 and a["est_listing"] == 152 and a["price_high"] == 127 and a["lot"] == 118 and a["issue_size_cr"] == 1329.57 and a["open"] == "2026-12-11" and a["listing"] == "2026-12-18", a
assert rows[1]["est_listing"] == 13.2 and rows[1]["price_high"] == 13.0, rows[1]
pages = {"mainboard": H, "sme": SME}
ipo._http = lambda url, timeout=15: pages[url.rsplit("/", 1)[-1]] if url.rsplit("/", 1)[-1] in pages else (_ for _ in ()).throw(RuntimeError("HTTP 404"))
NSE = {"/api/ipo-current-issue": [{"symbol": "VERITAS", "companyName": "Veritas Finance Limited", "series": "EQ", "issueStartDate": "09-Dec-2026", "issueEndDate": "11-Dec-2026", "issuePrice": "Rs.335 to Rs.351", "noOfTimeIssueSubscribed": "2.35"}],
       "/api/all-upcoming-issues?category=ipo": []}
ipo.init(nse_get=lambda ep: NSE.get(ep)); ipo.nse_get = lambda ep: NSE.get(ep)
st = ipo.refresh()
v = ipo.view(st)
names = [x["name"] for x in v["items"]]
print(names)
assert "Old Listed" not in " ".join(names)
ver = next(x for x in v["items"] if x["name"].startswith("Veritas"))
assert ver["status"] == "open" and ver["price_low"] == 335 and ver["price_high"] == 351 and ver["subs_total"] == 2.35 and ver["est_listing"] == 356 and ver["min_invest"] == 351 * 42 and ver["gmp_pct"] == 1.4, ver
assert next(x for x in v["items"] if x["name"].startswith("Sobo"))["type"] == "SME"
assert v["items"][0]["status"] == "open" and v["items"][0]["name"].startswith("Mehta")   # closes first
atom = next(x for x in v["items"] if x["name"].startswith("Atomberg"))
assert atom["status"] == "upcoming" and atom["demand"] == "Strong", atom
# next day: GMP moved -> change vs yesterday
NOW[0] = dt.datetime(2026, 12, 10, 12, 0)
pages["mainboard"] = H.replace("<td>+25</td><td>₹152 (19.69%)", "<td>+31</td><td>₹158 (24.4%)")
v = ipo.view(ipo.refresh())
atom = next(x for x in v["items"] if x["name"].startswith("Atomberg"))
assert atom["gmp"] == 31 and atom["gmp_prev"] == 25 and atom["gmp_change"] == 6 and atom["gmp_trend"] == [25, 31], atom
meh = next(x for x in v["items"] if x["name"].startswith("Mehta"))
assert meh["status"] == "open"
NOW[0] = dt.datetime(2026, 12, 12, 12, 0)
assert next(x for x in ipo.view()["items"] if x["name"].startswith("Mehta"))["status"] == "closed"
# Flask route
import importlib
os.environ["PAPER_ALLOW_OFFHOURS"] = "1"
import app as A
c = A.app.test_client()
ipo.init(nse_get=lambda ep: NSE.get(ep)); ipo.nse_get = lambda ep: NSE.get(ep)
A.get_nse_data = lambda ep: NSE.get(ep)
r = c.get("/api/ipo"); j = r.get_json()
assert r.status_code == 200 and len(j["items"]) >= 6, j
print("IPO OK", len(j["items"]), j["updated"])
for d in ("09-Dec-2026", "11 Dec 2026", "2026-12-11", "Dec 11, 2026", "11/12/2026"):
    assert ipo.pdate(d) in ("2026-12-09", "2026-12-11"), d
print("dates ok")
