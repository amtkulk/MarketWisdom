"""Modified SD2: 15-minute sustain, CE/PE shifts, no daily limit, stop loss, 3 PM exit, live record, 1-year estimate, route."""
import sys, os, types, math, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/sd2m", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/sd2m")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import sd2, sd2m as M

MIN = M.MINUTES


def path(segments, default=25720.0):
    """[(from 'HH:MM', to 'HH:MM', level)] → spot function."""
    lv = {}
    for m in MIN:
        v = default
        for a, b, x in segments:
            if a <= m <= b:
                v = x
        lv[m] = v
    return lambda m: lv[m]


def price_for(spot):
    # simple option value: intrinsic + 5 points of time value
    return lambda k, t, m: max(0.0, (spot(m) - k) if t == "CE" else (k - spot(m))) + 5.0


# 1) Nifty falls 120 points at 10:00 and stays → call moves 100 lower after 15 closes (at 10:14); base 25,620
sp = path([("10:00", "10:59", 25600), ("11:00", "11:40", 25730)])
r = M.run_day(price_for(sp), sp, 26100, 25200, 5.0, 5.0, 25720, 65)
e = [x for x in r["events"] if x.get("leg")]
assert e[0]["at"] == "10:14" and e[0]["leg"] == "CE" and e[0]["from"] == 26100 and e[0]["to"] == 26000 and e[0]["new_base"] == 25620, e
# 2) then it rises to 25,730 (≥ 25,620 + 100) from 11:00 → put moves 100 higher at 11:14; base back to 25,720
assert e[1]["at"] == "11:14" and e[1]["leg"] == "PE" and e[1]["from"] == 25200 and e[1]["to"] == 25300 and e[1]["new_base"] == 25720, e
assert r["adjustments"] == 2 and r["status"] == "closed" and r["reason"] == "3 PM" and r["exit_at"] == "15:00"
assert r["legs"]["CE"]["strike"] == 26000 and r["legs"]["PE"]["strike"] == 25300
# 3) no daily limit: a third (and fourth) qualifying move shifts again
sp3 = path([("10:00", "10:59", 25600), ("11:00", "11:40", 25730), ("12:00", "15:29", 25500)])
r3 = M.run_day(price_for(sp3), sp3, 26100, 25200, 5.0, 5.0, 25720, 65)
assert r3["adjustments"] == 4 and r3["events"][-1].get("leg") and [x["at"] for x in r3["events"] if x.get("leg")] == ["10:14", "11:14", "12:14", "12:29"], r3["events"]
assert r3["legs"]["CE"]["strike"] == 25800 and r3["legs"]["PE"]["strike"] == 25300 and r3["base"] == 25520
# 3b) the user's example: open 25,570, sold 26,200 CE; below 25,470 for 15 min -> 26,100; below 25,370 -> 26,000; below 25,270 -> 25,900
spx = path([("10:00", "10:59", 25460), ("11:00", "11:59", 25360), ("12:00", "15:29", 25260)], default=25560)
rx = M.run_day(price_for(spx), spx, 26200, 25000, 5.0, 5.0, 25570, 65)
ce = [(x["at"], x["from"], x["to"]) for x in rx["events"] if x.get("leg") == "CE"]
assert ce == [("10:14", 26200, 26100), ("11:14", 26100, 26000), ("12:14", 26000, 25900)], ce
assert rx["base"] == 25270 and rx["reason"] == "3 PM"
# the plain comparison still makes no adjustments; a cap can still be passed in
assert M.run_day(price_for(sp3), sp3, 26100, 25200, 5.0, 5.0, 25720, 65, max_adj=0)["adjustments"] == 0
assert M.run_day(price_for(sp3), sp3, 26100, 25200, 5.0, 5.0, 25720, 65, max_adj=2)["adjustments"] == 2
# 4) 14 minutes below then back inside → no shift (count restarts)
sp4 = path([("10:00", "10:13", 25600), ("10:20", "10:33", 25600)])
r4 = M.run_day(price_for(sp4), sp4, 26100, 25200, 5.0, 5.0, 25720, 65)
assert r4["adjustments"] == 0, r4["events"]
# 5) exactly 100 below counts (≤ base − 100)
sp5 = path([("10:00", "10:30", 25620)])
assert M.run_day(price_for(sp5), sp5, 26100, 25200, 5.0, 5.0, 25720, 65)["events"][0]["at"] == "10:14"
# 6) stop loss: a crash puts the trade ₹1,500 per lot down → everything closed at that minute
sp6 = path([("11:00", "15:29", 25100)])
r6 = M.run_day(price_for(sp6), sp6, 26100, 25200, 5.0, 5.0, 25720, 65)
assert r6["reason"] == "stop loss" and r6["exit_at"] == "11:00" and r6["pts"] * 65 <= -1500, (r6["exit_at"], r6["pts"])
# booked profit from a shift counts toward the stop loss total
# 7) open (not final): open points reported, nothing booked yet
r7 = M.run_day(price_for(sp4), sp4, 26100, 25200, 5.0, 5.0, 25720, 65, upto="12:00", final=False)
assert r7["status"] == "open" and r7["as_of"] == "12:00" and r7["booked_pts"] == 0 and r7["open_pts"] == r7["pts"]
m7 = M._money(dict(r7), 65)
assert m7["net"] < m7["pnl"] and "sells" not in m7

# ── live record from real one-minute candles (fake Angel) ──
import angel
DAY = dt.date(2026, 12, 21)
angel.configured = lambda: True
angel.spot_key = lambda s: ("NSE", "99926000")
tok = {}
def chain_contracts(sym, exp):
    out = {}
    for k in range(25000, 26500, 50):
        out[float(k)] = {t: ("T%d%s" % (k, t), "NIFTY%d%s" % (k, t), t, exp, float(k), 65, 0.05, "IDX") for t in ("CE", "PE")}
    return out
angel.chain_contracts = chain_contracts
angel.expiries = lambda sym, today=None: ["2026-12-22", "2026-12-29"]
def day_candles(exch, token, d, start=dt.time(9, 15), end=dt.time(15, 1)):
    s0, s1 = start.strftime("%H:%M"), end.strftime("%H:%M")
    out = {}
    for m in MIN:
        if s0 <= m < s1:
            if token == "99926000":
                v = sp(m)
            else:
                k, t = int(token[1:6]), token[6:]
                v = max(0.0, (sp(m) - k) if t == "CE" else (k - sp(m))) + 5.0
            out[m] = (v, v, v, v)
    return out
sd2._day_candles = day_candles
database.save_screener_results("sd2:" + DAY.isoformat(), {"day": DAY.isoformat(), "expiry": "2026-12-22", "open": 25720.0, "atm": 25700, "dist": 400,
    "ce_strike": 26100, "pe_strike": 25200, "ce_token": "T26100CE", "pe_token": "T25200PE", "ce_entry": 5.0, "pe_entry": 5.0, "credit": 10.0, "lot": 65, "status": "closed"})
at = lambda h, m: dt.datetime.combine(DAY, dt.time(h, m))
assert M.build_day(DAY, at(9, 21))["status"] == "waiting"
o = M.build_day(DAY, at(10, 30))
assert o["status"] == "open" and o["adjustments"] == 1 and o["legs"]["CE"]["strike"] == 26000 and o["as_of"] == "10:30", o
c = M.build_day(DAY, at(15, 5))
assert c["status"] == "closed" and c["adjustments"] == 2 and c["exit_at"] == "15:00" and c["net"] is not None and c["entry"]["credit"] == 10.0
assert M.build_day(DAY, at(16, 0)) is not None and database.get_screener_results("sd2m:" + DAY.isoformat())[0]["status"] == "closed"
assert M.build_day(dt.date(2026, 12, 15), at(16, 0))["status"] == "waiting"            # no SD2 record that day

# ── when Angel's minute-candle service refuses: replay from live quotes recorded each minute ──
DAY2 = dt.date(2026, 12, 22)
database.save_screener_results("sd2:" + DAY2.isoformat(), dict(database.get_screener_results("sd2:" + DAY.isoformat())[0], day=DAY2.isoformat()))
at2 = lambda h, m: dt.datetime.combine(DAY2, dt.time(h, m))
def fake_quotes(keys, max_age=3.0):
    m = M._qm[0]
    out = {}
    for k in keys:
        if k[1] == "99926000":
            out[k] = {"ltp": sp(m)}
        else:
            kk, t = int(k[1][1:6]), k[1][6:]
            out[k] = {"ltp": max(0.0, (sp(m) - kk) if t == "CE" else (kk - sp(m))) + 5.0}
    return out
angel.quotes = fake_quotes
M._qm = [None]
for m in MIN:
    if m > "11:00":
        break
    M._qm[0] = m
    M.record_tick(dt.datetime.combine(DAY2, dt.datetime.strptime(m, "%H:%M").time()) + dt.timedelta(seconds=55))
tk = M.ticks(DAY2)
assert len(tk["n"]) == 106 and "T26000CE" in tk["o"] and "T25300PE" in tk["o"] and len(tk["o"]) == 25, (len(tk["n"]), len(tk["o"]))
def refuse(*a, **k):
    raise angel.AngelError("Angel One is limiting requests right now (HTTP 403) — trying again shortly")
sd2._day_candles = refuse
M._cc.clear()
q = M.build_day(DAY2, at2(11, 0))
assert q["status"] == "open" and q["from_quotes"] and q["adjustments"] == 1 and q["events"][0]["at"] == "10:14", q
assert q["legs"]["CE"]["strike"] == 26000 and q["as_of"] == "11:00"
# candles up to 10:05, quotes after: the same trade
def early(exch, token, d, start=dt.time(9, 15), end=dt.time(15, 1)):
    return day_candles(exch, token, d, start, min(end, dt.time(10, 6)))
sd2._day_candles = early
M._cc.clear()
database.save_screener_results("sd2m:" + DAY2.isoformat(), None)
q2 = M.build_day(DAY2, at2(11, 0))
assert q2["from_quotes"] and q2["adjustments"] == 1 and q2["events"][0]["at"] == "10:14" and abs(q2["net"] - q["net"]) < 1
# while quotes are being recorded, candles are asked for at most every 10 minutes, and only the new minutes
calls = []
def counting(exch, token, d, start=dt.time(9, 15), end=dt.time(15, 1)):
    calls.append((token, start.strftime("%H:%M")))
    return day_candles(exch, token, d, start, end)
sd2._day_candles = counting
M._cc.clear()
M.build_day(DAY2, at2(10, 50)); n1 = len(calls)
M.build_day(DAY2, at2(10, 52)); assert len(calls) == n1, "asked for candles again within 10 minutes"
for _cv in M._cc.values():
    _cv["at"] -= 700
M.build_day(DAY2, at2(11, 0))
assert len(calls) > n1 and all(s0 >= "10:4" for _, s0 in calls[n1:]), calls[n1:]          # only from the last minute held
# a day closed partly on quotes is not final: rebuilt from candles later
sd2._day_candles = refuse
M._cc.clear()
before = database.get_screener_results("sd2m:" + DAY2.isoformat())[0]
try:
    M.build_day(DAY2, at2(15, 5)); raise AssertionError("closed the day with prices missing after 11:00")
except RuntimeError as e:
    assert "Waiting for Angel" in str(e)
assert database.get_screener_results("sd2m:" + DAY2.isoformat())[0] == before          # last good record kept
for m in MIN:                                                                          # quotes for the rest of the day
    if "11:00" < m <= "15:01":
        M._qm[0] = m
        M.record_tick(dt.datetime.combine(DAY2, dt.datetime.strptime(m, "%H:%M").time()) + dt.timedelta(seconds=55))
cq = M.build_day(DAY2, at2(15, 5))
assert cq["status"] == "closed" and cq["from_quotes"] and cq.get("note") and not M._done(cq)
sd2._day_candles = day_candles
M._cc.clear()
cf = M.build_day(DAY2, at2(16, 0))
assert cf["status"] == "closed" and not cf["from_quotes"] and M._done(cf)
# 22 Dec 2026 as it happened: Nifty opened 25,570.90, fell, sat near 25,280 around 12:30-13:30, closed ~25,420.
# Angel gave Nifty and the first two calls but refused the NEXT call strike: the day must wait, not close with 1 shift.
DAY3 = dt.date(2026, 12, 23)
def p22(m):
    if m < "09:27": return 25560.0
    if m < "12:00": return 25427.0
    if m < "13:30": return 25283.0
    return 25420.7
def c22(exch, token, d, start=dt.time(9, 15), end=dt.time(15, 1)):
    if token == "T26050CE" and c22.refuse:
        raise angel.AngelError("Angel One's minute-price service is limiting requests — pausing 120 s before asking again")
    s0, s1 = start.strftime("%H:%M"), end.strftime("%H:%M")
    out = {}
    for m in MIN:
        if s0 <= m < s1:
            if token == "99926000":
                v = p22(m)
            else:
                k, t = int(token[1:6]), token[6:]
                v = max(0.0, (p22(m) - k) if t == "CE" else (k - p22(m))) + 8.0
            out[m] = (v, v, v, v)
    return out
c22.refuse = True
sd2._day_candles = c22
M._cc.clear()
database.save_screener_results("sd2:" + DAY3.isoformat(), {"day": DAY3.isoformat(), "expiry": "2026-12-29", "open": 25570.9, "atm": 25550, "dist": 700,
    "ce_strike": 26250, "pe_strike": 24850, "ce_token": "T26250CE", "pe_token": "T24850PE", "ce_entry": 11.0, "pe_entry": 15.0, "credit": 26.0, "lot": 65, "status": "closed"})
at3 = lambda h, m: dt.datetime.combine(DAY3, dt.time(h, m))
try:
    M.build_day(DAY3, at3(19, 0)); raise AssertionError("finished 22 Dec without the 26050 CE prices")
except RuntimeError as e:
    assert "26050 CE" in str(e), e
assert database.get_screener_results("sd2m:" + DAY3.isoformat())[0] is None
c22.refuse = False
M._cc.clear()
r22 = M.build_day(DAY3, at3(19, 5))
ce22 = [(x["at"], x["from"], x["to"]) for x in r22["events"] if x.get("leg") == "CE"]
# below 25,470.90 from 9:27 -> 9:41; below 25,370.90 from 12:00 -> 12:14; below 25,270.90 never (25,283)
assert ce22 == [("09:41", 26250, 26150), ("12:14", 26150, 26050)], ce22
assert r22["status"] == "closed" and M._done(r22) and r22["fix"] == M.FIX
# a record saved before the fix is rebuilt
assert not M._done(dict(r22, fix=0)) and not M._done({k: v for k, v in r22.items() if k != "fix"})

# Angel's candle service: after a refusal, no new request for 2 minutes
import time as _tm
sent = []
_oc = angel._call
angel._call = lambda path, body: (sent.append(1), (_ for _ in ()).throw(angel.AngelError("Angel One is limiting requests right now (HTTP 403) — trying again shortly")))[1]
angel._hist_gap["limited"] = 0.0
for _ in range(3):
    try:
        angel.candles("NSE", "1", "ONE_MINUTE", dt.datetime(2026, 12, 22, 9, 15), dt.datetime(2026, 12, 22, 9, 30))
    except angel.AngelError as e:
        last_err = str(e)
assert len(sent) == 1 and "pausing" in last_err, (sent, last_err)
angel._call = _oc
angel._hist_gap["limited"] = 0.0
print("live:", c["adjustments"], c["net"], [x.get("action") for x in c["events"]])

# ── 1-year estimate: real-looking minute paths + VIX ──
sd2._trading = lambda d: d.weekday() < 5
sd2._lot = lambda: 65
P = {}
d = dt.date(2025, 12, 1)
i = 0
while d <= dt.date(2026, 12, 18):
    if d.weekday() < 5:
        o_ = 24000 + i * 6
        drift = [0.0, -0.007, 0.006, -0.03, 0.002][i % 5]                  # some days fall, some rise, one in five crashes 3%
        n_ = [round(o_ * (1 + drift * k / 374 + 0.0006 * math.sin(k / 9 + i)), 2) for k in range(375)]
        P[d.isoformat()] = {"o": o_, "n": n_, "v": [13.0 + (i % 7) * 0.4] * 75}
        i += 1
    d += dt.timedelta(days=1)
database.save_screener_results("sd2m_paths", P)
b = M.backtest(days=365, n=dt.datetime(2026, 12, 19, 10, 0))
s, ps = b["summary"], b["plain_summary"]
assert 250 <= s["trades"] <= 262 and ps["trades"] == s["trades"], (s["trades"], ps["trades"])
assert s["adj_days"] > 0 and 0 < s["avg_adj"] and b["rules"] == M.RULES
assert all(t["net"] >= -1500 - 400 for t in b["trades"]), min(t["net"] for t in b["trades"])           # stop loss caps the day (+ slippage/charges)
assert any(t["stopped"] for t in b["trades"]) and s["stopped"] >= 1
assert b["months"] and b["first"] <= b["last"] and not b["partial"]
print("estimate: with adjustments", s["total"], s["win_pct"], "% · without", ps["total"], ps["win_pct"], "% · adj days", s["adj_days"])

# ── page data + route ──
M.now_ist = lambda: at(15, 30)
v = M.view()
assert v["today"]["status"] == "closed" and len(v["real"]) == 1 and v["real_summary"]["trades"] == 1 and v["model"]["summary"]
import app as A
cl = A.app.test_client()
A.current_user = lambda: None; A._session_user = A.current_user
assert cl.get("/api/nifty/sd2m").status_code == 401
A.current_user = lambda: {"email": "u@x", "is_admin": False}; A._session_user = A.current_user
j = cl.get("/api/nifty/sd2m").get_json()
assert j["today"]["status"] == "closed" and j["rules"]["sustain_min"] == 15
assert cl.post("/api/nifty/sd2m/rebuild").status_code == 403
# a slow 1-year estimate must not hold up today's live record (it shared a lock, freezing the page at 11:52)
import time as _t
_orig_bt = M.backtest
M.backtest = lambda: (_t.sleep(1.5), {"summary": {"trades": 1}})[1]
assert M.run_backtest_bg()
_t.sleep(0.2)
assert M._state["bt_running"] and M._lock.acquire(timeout=0.3), "estimate is holding the live record's lock"
M._lock.release()
while M._state["bt_running"]:
    _t.sleep(0.1)
M.backtest = _orig_bt
# the page says when today's prices are behind
day = at(13, 3).date().isoformat()
database.save_screener_results("sd2m:" + day, {"day": day, "status": "open", "as_of": "11:52", "events": [], "legs": {}})
M.now_ist = lambda: at(13, 3)
M._state["last_try"] = {"day": day, "message": "Last try failed: rate limit"}
st = M.view()["today"].get("stale") or ""
assert "11:52" in st and "rate limit" in st, st
database.save_screener_results("sd2m:" + day, {"day": day, "status": "open", "as_of": "13:01", "events": [], "legs": {}})
assert not M.view()["today"].get("stale")
print("SD2M OK")
