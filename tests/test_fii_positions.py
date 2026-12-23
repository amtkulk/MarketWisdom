"""FII long/short from NSE's participant OI file + Nifty PCR in the morning Telegram posts."""
import os, sys, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.environ["MW_NO_POLLERS"] = "1"
os.environ.setdefault("MW_DB_PATH", "/tmp/mw_fii_test.db")
for m in ("yfinance", "pymongo", "mplfinance"):
    sys.modules.setdefault(m, types.ModuleType(m))
import database
database.init_db()
import fii_positions as F, global_snapshot as G, fo_bhav

CSV = '''"Participant wise Open Interest (no. of contracts) in Equity Derivatives as on Dec {d}, 2026"
Client Type,Future Index Long,Future Index Short,Future Stock Long,Future Stock Short\t,Option Index Call Long,Option Index Put Long,Option Index Call Short,Option Index Put Short,Option Stock Call Long,Option Stock Put Long,Option Stock Call Short,Option Stock Put Short,Total Long Contracts\t,Total Short Contracts\t
Client,250000,120000,2500000,600000,4000000,3500000,3000000,3200000,900000,500000,700000,400000,11500000,8000000
DII,80000,30000,200000,2400000,100,0,0,50000,0,0,100,0,280100,2480100
FII,{fl},{fs},1700000,1300000,900000,800000,700000,500000,100000,90000,80000,60000,5000000,4800000
Pro,60000,70000,400000,500000,1500000,1400000,1800000,1700000,300000,200000,400000,300000,4300000,4900000
TOTAL,460000,460000,4800000,4800000,6400000,5700000,5500000,5450000,1300000,790000,1180000,760000,21080100,20180100
'''
files = {dt.date(2026, 12, 22): CSV.format(d=22, fl="72000", fs="168000"),
         dt.date(2026, 12, 21): CSV.format(d=21, fl="70000", fs="160000")}
asked = []
def dl(d):
    asked.append(d)
    return files.get(d)
rows = F.parse(files[dt.date(2026, 12, 22)])
assert rows["FII"]["fut_idx_long"] == 72000 and rows["FII"]["fut_idx_short"] == 168000 and rows["FII"]["total_short"] == 4800000, rows["FII"]
assert rows["FII"]["fut_stk_short"] == 1300000          # heading with a stray tab still found
# morning of Wed 23 Dec: newest file is Tue 22 Dec, previous Mon 21 Dec
info = F.latest(dt.datetime(2026, 12, 23, 8, 0), download=dl)
assert info["today"]["day"] == "2026-12-22" and info["prev"]["day"] == "2026-12-21"
L = "\n".join(F.lines(info))
print(L)
assert "72,000 long · 1,68,000 short → <b>30% long</b> (mostly short)" in L
assert "longs +2,000 · shorts +8,000 (was 30% long)" in L
assert "Index calls: 9,00,000 bought · 7,00,000 sold (net +2,00,000)" in L and "net +3,00,000" in L
assert "Stock futures: 57% long" in L
# saved: the next post doesn't ask NSE again
asked.clear()
assert F.latest(dt.datetime(2026, 12, 23, 9, 13), download=dl)["today"]["day"] == "2026-12-22" and asked == []
# today's file is looked for only from 7 PM
assert F._candidates(dt.datetime(2026, 12, 23, 18, 0))[0] == dt.date(2026, 12, 22)
assert F._candidates(dt.datetime(2026, 12, 23, 19, 30))[0] == dt.date(2026, 12, 23)
assert F._in(12345678) == "1,23,45,678" and F._in(999) == "999" and F._in(-150000) == "-1,50,000"
assert F.lines(None) == []

# PCR: weekly and monthly the same contract (29 Dec) -> also next monthly; otherwise weekly + monthly
bh = {"trade_date": "2026-12-22", "symbols": {"NIFTY": {
    "2026-12-22": {"ce": 9e6, "pe": 9e6, "ce_chg": 0, "pe_chg": 0},
    "2026-12-29": {"ce": 1.0e7, "pe": 8.6e6, "ce_chg": 0, "pe_chg": 0},
    "2027-01-05": {"ce": 3e6, "pe": 4e6, "ce_chg": 0, "pe_chg": 0},
    "2027-01-26": {"ce": 5e6, "pe": 6.5e6, "ce_chg": 0, "pe_chg": 0}}}}
P = G.pcr_lines(bh, dt.date(2026, 12, 23))
print("\n".join(P))
assert P[0] == "📊 <b>Nifty PCR</b> — 22 Dec close"
assert P[1] == "Weekly = monthly (29 Dec): <b>0.86</b> · neutral" and P[2] == "Next monthly (26 Jan): <b>1.30</b> · bullish (puts written)", P
P2 = G.pcr_lines(bh, dt.date(2026, 12, 30))
assert P2[1] == "Weekly (5 Jan): <b>1.33</b> · bullish (puts written)" and P2[2] == "Monthly (26 Jan): <b>1.30</b> · bullish (puts written)", P2
assert G.pcr_lines({"symbols": {}}, dt.date(2026, 12, 23)) == []

# in the 8:00 and 9:13 posts only
F.latest = lambda *a, **k: info
fo_bhav.latest = lambda *a, **k: bh
G.now_ist = lambda: dt.datetime(2026, 12, 23, 8, 0)
data = {"us": [{"name": "Dow Futures", "price": 50000, "change": 100, "pct": 0.2}], "asia": [], "europe": [], "commodities": [], "currencies": []}
m8 = G.message(data, (8, 0))
assert "FII positions — 22 Dec close" in m8 and "Nifty PCR" in m8 and m8.index("US futures") < m8.index("FII positions")
assert "FII positions" in G.message(data, (9, 13)) and "FII positions" not in G.message(data, (12, 0))
# a failure in either piece never stops the post
F.latest = lambda *a, **k: (_ for _ in ()).throw(RuntimeError("NSE down"))
assert "FII positions" not in G.message(data, (8, 0)) and "Nifty PCR" in G.message(data, (8, 0))
print("fii positions ALL PASS")
