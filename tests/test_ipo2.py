import sys, os, types, datetime as dt
exec(open('/home/claude/mwtest/test_ipo.py').read().split('rows = ipo.parse_nt_table')[0])
H = H.replace('<td><a>Atomberg Technologies IPO</a></td>', '<td><a href="/ipo/atomberg-technologies-ipo">Atomberg Technologies IPO</a></td>')
DET = {"atomberg-technologies-ipo": "<div><h2>Issue Breakdown</h2><div>Total Issue</div><div>1,04,69,055 shares</div><div>₹1,329.57 Cr</div><div>Fresh Issue</div><div>31,49,606 shares</div><div>₹400.00 Cr</div><div>Offer for Sale</div><div>73,19,449 shares</div><div>₹929.57 Cr</div></div>",
       "veritas-finance-ipo": "<p>Total Issue 3,37,19,991 shares ₹1,183.57 Cr Fresh Issue 2,56,41,025 shares ₹900.00 Cr Offer for Sale 80,78,966 shares ₹283.57 Cr</p>"}
pages = {"mainboard": H, "sme": SME}
def http(url, timeout=15):
    k = url.rsplit("/", 1)[-1]
    if k in pages: return pages[k]
    if k in DET: return DET[k]
    raise RuntimeError("HTTP 404")
ipo._http = http
d = ipo.parse_nt_detail(DET["atomberg-technologies-ipo"]); assert d == {"fresh_cr": 400.0, "ofs_cr": 929.57, "total_cr": 1329.57}, d
CAT = {"dataList": [
  {"srNo": "1", "category": "Qualified Institutional Buyers(QIBs)", "noOfShareOffered": "6743998", "noOfSharesBid": "858984", "noOfTotalMeant": "0.13"},
  {"srNo": "2", "category": "Non Institutional Investors", "noOfShareOffered": "5057998", "noOfSharesBid": "56910", "noOfTotalMeant": "0.01"},
  {"srNo": "2.1", "category": "(a) Bidders with application size more than Rs. 10 lakhs", "noOfTotalMeant": "0.01"},
  {"srNo": "2.2", "category": "(b) Bidders with application size up to Rs. 10 lakhs", "noOfTotalMeant": "0.02"},
  {"srNo": "3", "category": "Retail Individual Investors(RIIs)", "noOfTotalMeant": "2.53"},
  {"srNo": "5", "category": "Total", "noOfTotalMeant": "1.05"}], "updateTime": "09-Dec-2026 17:00:00"}
s = ipo.parse_nse_category(CAT); assert s["qib"] == 0.13 and s["nii"] == 0.01 and s["bnii"] == 0.01 and s["snii"] == 0.02 and s["retail"] == 2.53 and s["total"] == 1.05, s
NSE = {"/api/ipo-current-issue": [{"symbol": "VERITAS", "companyName": "Veritas Finance Limited", "series": "EQ", "issueStartDate": "09-Dec-2026", "issueEndDate": "11-Dec-2026", "issuePrice": "Rs.335 to Rs.351", "noOfTimeIssueSubscribed": "1.05"}],
       "/api/ipo-active-category?symbol=VERITAS": CAT}
ipo.init(nse_get=lambda ep: NSE.get(ep)); ipo.nse_get = lambda ep: NSE.get(ep)
calls = []
def gem(prompt):
    calls.append(prompt[:40])
    if "Objects of the Issue" in prompt:
        return [{"name": "Atomberg Technologies", "fresh_cr": 400, "ofs_cr": 929.57, "sellers": "Promoters and investors Temasek, A91",
                 "objects": [{"what": "Expand manufacturing capacity", "cr": 150, "kind": "expansion"}, {"what": "Repay loans", "cr": 100, "kind": "debt"}, {"what": "General corporate purposes", "cr": None, "kind": "general"}]},
                {"name": "Mehta Hitech Industries", "fresh_cr": 153.5, "ofs_cr": 0, "objects": [{"what": "Working capital", "cr": 90, "kind": "working_capital"}]}], []
    if "subscription status" in prompt:
        return [{"name": "Mehta Hitech Industries", "as_of": "Dec 9, 5 PM (Day 2)", "qib": 3.1, "nii": 20.4, "bnii": 25.0, "snii": 11.2, "retail": 9.6, "emp": None, "total": 9.9},
                {"name": "Veritas Finance", "qib": 0.05, "retail": 0.5, "total": 0.2}], []
    return [], []
ipo._gemini = gem
os.environ["GEMINI_API_KEY"] = "x"
ipo.fetch_ai = lambda names=None: ([], [])
NOW[0] = dt.datetime(2026, 12, 9, 17, 30)
v = ipo.view(ipo.refresh())
I = {x["name"].split()[0]: x for x in v["items"]}
print({k: (x.get("subs"), x.get("money")) for k, x in I.items() if x.get("subs") or x.get("money")})
ver, atom, meh = I["Veritas"], I["Atomberg"], I["Mehta"]
assert ver["subs"]["src"] == "nse" and ver["subs"]["retail"] == 2.53 and ver["retail_chance"] == 3 and ver["subs_total"] == 1.05, ver["subs"]
assert ver["money"]["fresh_cr"] == 900 and ver["money"]["ofs_cr"] == 283.57 and ver["money"]["fresh_pct"] == 76 and ver["money"]["verdict"] == "Mostly new money for the company", ver["money"]
assert atom["money"]["fresh_pct"] == 30 and atom["money"]["objects"][1]["kind"] == "debt" and "Temasek" in atom["money"]["sellers"] and atom["money"]["verdict"] == "Mostly existing shareholders selling", atom["money"]
assert meh["subs"]["bnii"] == 25.0 and meh["subs"]["src"] == "ai" and meh["money"]["verdict"] == "All new money for the company", meh
# stale lower figure is ignored; higher accepted
it = next(x for x in ipo._load()["items"] if x["name"].startswith("Mehta"))
assert not ipo.set_subs(it, {"total": 5.0, "retail": 4}, "ai")
assert ipo.set_subs(it, {"total": 12.0, "retail": 11, "qib": 4}, "ai") and it["subs"]["total"] == 12.0
# second refresh within the hour: no repeat AI subs call, no repeat money call for filled ones
n0 = len(calls); ipo.refresh(); print("calls", calls)
assert len(calls) == n0 or all(c.startswith("For each") for c in calls[n0:])
print("IPO2 OK")
