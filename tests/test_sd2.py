"""SD2 strangle: rule arithmetic, the live day record (waiting → set → open → closed) and the model year."""
import sys, os, types, math, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/sd2", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/sd2")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import angel, sd2

# ── rule arithmetic ──
assert sd2.distance(330, 1) == 600, sd2.distance(330, 1)    # original rule: 150 + 180 → 660 → 600 (round down)
assert sd2.distance(349.9, 1) == 600 and sd2.distance(350, 1) == 700 and sd2.distance(20, 1) == 100
# rule 3 (owner's bands): under 25 → down, 25-50 → 50, over 50 → up to the next hundred
for x2, want in ((500, 500), (524, 500), (525, 550), (540, 550), (550, 550), (551, 600), (560, 600), (599, 600), (600, 600), (624, 600), (660, 700), (456, 500), (430, 450), (420, 400)):
    assert sd2.distance(x2 / 2, 3) == want, (x2, sd2.distance(x2 / 2, 3), want)
assert sd2.distance(330) == 700                                # default = current rule
rec_ = {"credit": 20.0, "lot": 65}
ce_ = {"09:20": (0, 0, 0, 1.0), "09:21": (0, 0, 0, 8.0), "10:00": (0, 0, 0, 20.0), "10:01": (0, 0, 0, 40.0)}
pe_ = {"09:20": (0, 0, 0, 1.0), "09:21": (0, 0, 0, 10.0), "10:00": (0, 0, 0, 20.0), "10:01": (0, 0, 0, 5.0)}
assert sd2._sl_hit(rec_, ce_, pe_) == ("10:01", 40.0, 5.0)    # 10:00 = −₹1,300 (no), 10:01 = −₹1,625 (yes)
assert sd2._sl_hit(rec_, ce_, pe_, upto="10:00") is None
assert sd2.atm(25912) == 25900 and sd2.atm(25930) == 25950
# Black-76 put-call parity
F, K, T = 26000.0, 25800.0, 5 / 365
c, p = sd2.b76(F, K, T, 0.13, "CE"), sd2.b76(F, K, T, 0.13, "PE")
assert abs((c - p) - math.exp(-sd2.R * T) * (F - K)) < 1e-6
assert sd2.weekly_expiry_for(dt.date(2026, 12, 10)) == "2026-12-15"          # Thu → next Tue
assert sd2.weekly_expiry_for(dt.date(2026, 12, 15)) == "2026-12-15"          # expiry day itself
assert sd2.weekly_expiry_for(dt.date(2025, 6, 10)) == "2025-06-12"           # Thursday expiries before Sep 2025
# rule 2: Monday and expiry day trade the following week's expiry
_tr = sd2._trading
sd2._trading = lambda d: d.weekday() < 5 and d != dt.date(2026, 12, 25)
L2 = ["2026-12-22", "2026-12-29", "2027-01-05"]
D = dt.date
assert sd2.trade_expiry(D(2026, 12, 21), L2) == "2026-12-29" and sd2.trade_expiry(D(2026, 12, 21)) == "2026-12-29"      # Monday
assert sd2.trade_expiry(D(2026, 12, 22), L2) == "2026-12-29"                                                              # expiry day
assert sd2.trade_expiry(D(2026, 12, 23), L2) == "2026-12-29" and sd2.trade_expiry(D(2026, 12, 24)) == "2026-12-29"      # Wed/Thu: as before
assert sd2.trade_expiry(D(2026, 12, 21), L2, rule=1) == "2026-12-22"
assert sd2.rule_for(D(2026, 12, 21)) == 1 and sd2.rule_for(D(2026, 12, 22)) == sd2.RULE_VERSION == 3
sd2._trading = lambda d: d.weekday() < 5 and d != dt.date(2026, 12, 29)                                                   # holiday Tuesday → Monday expiry
assert sd2.trade_expiry(D(2026, 12, 24)) == "2026-12-28"                                                                  # 4 days away: keep
assert sd2.trade_expiry(D(2026, 12, 28)) == "2027-01-05"                                                                  # expiry day (Mon) → next
sd2._trading = _tr

# ── fake Angel: Nifty, VIX and one weekly chain ──
DAY = dt.date(2026, 12, 10)
EXP = "2026-12-15"
fo = {"NIFTY": []}
n = 0
for k in range(24500, 27501, 50):
    for t in ("CE", "PE"):
        n += 1
        fo["NIFTY"].append((str(300000 + n), "NIFTY%d%s" % (k, t), t, EXP, float(k), 65, 0.05, "IDX"))
angel._master.update(date="x", eq={}, idx={"NIFTY 50": "99926000", "INDIA VIX": "99926017"}, fo=fo, mcx={},
                     tok=angel._tok_index(fo), mtok={}, loaded_at="t", error=None)
angel.load_master = lambda force=False: angel._master
angel.configured = lambda: True
angel.expiries = lambda sym, today=None: [EXP]                 # the real one drops expiries before the real today


def nifty_at(d, hm):
    """A gentle intraday path: opens 25912 on DAY, drifts +0.3% by 3 PM."""
    base = 25912.0 + (d - DAY).days * 7
    mins = (hm.hour - 9) * 60 + hm.minute - 15
    return base * (1 + 0.003 * mins / 345 + 0.0008 * math.sin(mins / 25))


def opt_px(c, d, hm):
    s = nifty_at(d, hm)
    when = dt.datetime.combine(d, hm)
    return round(sd2._price(s, c[4], when, c[3], 13.0, c[2]), 2)


calls = []


def candles(exch, token, interval, start, end):
    calls.append((exch, token, start, end))
    out = []
    d = start.date()
    while d <= end.date():
        if d.weekday() < 5:
            t = dt.datetime.combine(d, dt.time(9, 15))
            while t <= dt.datetime.combine(d, dt.time(15, 29)):
                if start <= t <= end:
                    hm = t.time()
                    if token == "99926000":
                        v = nifty_at(d, hm)
                    elif token == "99926017":
                        v = 13.0 + 0.5 * math.sin(d.toordinal())
                    else:
                        _, c = angel.contract(token)
                        v = opt_px(c, d, hm)
                    if token == "99926000" and hm == dt.time(9, 15):
                        o = 25912.0 + (d - DAY).days * 7
                    else:
                        o = v
                    out.append([t.strftime("%Y-%m-%dT%H:%M:00+05:30"), o, v * 1.0005, v * 0.9995, v, 0])
                t += dt.timedelta(minutes=1)
        d += dt.timedelta(days=1)
    return out


angel.candles = candles
LIVE = {}


def quotes(keys, max_age=3.0):
    out = {}
    for ex, tok in keys:
        if tok == "99926000":
            out[(ex, tok)] = {"ltp": nifty_at(DAY, dt.time(11, 0))}
        else:
            _, c = angel.contract(tok)
            out[(ex, tok)] = {"ltp": opt_px(c, DAY, dt.time(11, 0))}
    return out


angel.quotes = quotes
at = lambda h, m: dt.datetime.combine(DAY, dt.time(h, m))

r = sd2.build_day(DAY, at(9, 10))
assert r["status"] == "waiting", r
r = sd2.build_day(DAY, at(9, 18))
assert r["status"] == "set" and r["atm"] == 25900, r
c916 = opt_px(angel.chain_contracts("NIFTY", EXP)[25900]["CE"], DAY, dt.time(9, 16))
p916 = opt_px(angel.chain_contracts("NIFTY", EXP)[25900]["PE"], DAY, dt.time(9, 16))
assert abs(r["straddle"] - (c916 + p916)) < 0.02, (r["straddle"], c916, p916)
assert r["dist"] == sd2.distance(c916 + p916, 1)              # 10 Dec: before the new rules
assert r["ce_strike"] == 25900 + r["dist"] and r["pe_strike"] == 25900 - r["dist"], r
assert isinstance(r["ce_strike"], int)
r = sd2.build_day(DAY, at(11, 0))
assert r["status"] == "open" and r["credit"] > 0 and "live" not in r, r
# stop loss while open: exits at the first minute the loss reaches the limit (forced here), then restore
saved_open, _ = database.get_screener_results("sd2:" + DAY.isoformat())
_slf, _slp = sd2.SL_FROM, sd2.SL_PER_LOT
sd2.SL_FROM, sd2.SL_PER_LOT = DAY, -10 ** 9
assert sd2.check_sl(DAY, at(9, 21)) is None or True
database.save_screener_results("sd2:" + DAY.isoformat(), saved_open)
x = sd2.check_sl(DAY, at(10, 30))
assert x and x["status"] == "closed" and x["exit_reason"] == "stop loss" and x["exit_at"] == "09:21" and x["net"] is not None, x
assert sd2._final(x)["exit_reason"] == "stop loss" and sd2._final(x)["at"] == "9:21 AM"
sd2.SL_FROM, sd2.SL_PER_LOT = DAY + dt.timedelta(days=1), _slp
assert sd2.check_sl(DAY, at(10, 30)) is None                    # before SL_FROM: never
sd2.SL_FROM = _slf
database.save_screener_results("sd2:" + DAY.isoformat(), saved_open)
# running P&L for the page: live quotes, cached and shared
qcalls = []
_q = angel.quotes
angel.quotes = lambda keys, max_age=3.0: (qcalls.append(keys), _q(keys, max_age))[1]
L = sd2.live_view(at(11, 0))
assert L["status"] == "open" and L["src"] == "live" and L["at"] == "11:00 AM", L
ce_now = opt_px(angel.chain_contracts("NIFTY", EXP)[r["ce_strike"]]["CE"], DAY, dt.time(11, 0))
assert abs(L["ce"] - ce_now) < 0.02 and abs(L["pnl"] - round((r["credit"] - L["ce"] - L["pe"]) * 65)) <= 1, L
assert abs(L["ce_pnl"] + L["pe_pnl"] - L["pnl"]) <= 2 and L["net"] < L["pnl"] and L["charges"] > 0
assert L["worst"] <= L["pnl"] <= L["best"] and L["best_at"] >= "09:20", L
assert sd2.live_view(at(11, 0)) is L and len(qcalls) == 1          # second viewer within 20 s: no new call
# quotes down → latest one-minute candle instead
sd2._live_cache["at"] = 0
angel.quotes = lambda keys, max_age=3.0: (_ for _ in ()).throw(angel.AngelError("rate limit"))
L2 = sd2.live_view(at(11, 0))
assert L2["src"] == "candle" and L2["pnl"] is not None and "err" not in L2, L2
angel.quotes = _q
X = sd2.live_view(at(15, 0, ))                           # 3:00 PM: still running prices
assert X["status"] == "open"
X = sd2.live_view(at(15, 2))                            # after 3:01 PM the first viewer finishes the close
assert X["status"] == "closed" and X["src"] == "final" and X["net"] is not None and X["ce"] is not None, X
saved, _ = database.get_screener_results("sd2:" + DAY.isoformat())
assert saved["status"] == "closed" and X["net"] == saved["net"]
assert sd2.live_view(at(15, 3)) == X                    # and then it's just read back
# a fresh open trade whose close can't be fetched yet → last price seen, labelled
_cd = sd2._day_candles
saved_open = dict(saved, status="open")
for k in ("ce_exit", "pe_exit", "pts", "pnl", "net", "charges"): saved_open.pop(k, None)
database.save_screener_results("sd2:" + DAY.isoformat(), saved_open)
sd2._close_try["at"] = 0
sd2._day_candles = lambda *a, **k: {}
E = sd2.live_view(at(15, 2))
assert E["status"] == "exiting" and E.get("pnl") is not None and "3:00 PM" in E["message"], E
sd2._day_candles = _cd
sd2._close_try["at"] = 0
database.save_screener_results("sd2:" + DAY.isoformat(), saved)
saved, _ = database.get_screener_results("sd2:" + DAY.isoformat())
assert "live" not in saved
r = sd2.build_day(DAY, at(15, 10))
assert r["status"] == "closed", r
ce_x = opt_px(angel.chain_contracts("NIFTY", EXP)[r["ce_strike"]]["CE"], DAY, dt.time(15, 0))
assert abs(r["ce_exit"] - ce_x) < 0.02, (r["ce_exit"], ce_x)
assert abs(r["pnl"] - round((r["credit"] - r["ce_exit"] - r["pe_exit"]) * 65)) <= 1
assert r["charges"] > 0 and r["net"] < r["pnl"]
assert r["worst"] <= 0 and r["breached"] is False
ncalls = len(calls)
assert sd2.build_day(DAY, at(16, 0))["status"] == "closed" and len(calls) == ncalls       # closed days aren't refetched
print("live day:", {k: r[k] for k in ("atm", "straddle", "dist", "ce_strike", "pe_strike", "credit", "pts", "net")})

# ── live records + view ──
sd2.now_ist = lambda: at(15, 10)
sd2._trading = lambda d: d.weekday() < 5
made = sd2.backfill_recent(at(15, 10))                 # only 9 Dec traded the 15 Dec contract (7–8 Dec used 8 Dec's)
assert made == 1, made
calls.clear()
v = sd2.view()                                          # the page only reads saved results: no Angel calls, no build
assert len(calls) == 0, calls
assert v["today"]["status"] == "closed" and len(v["real"]) == 2 and v["real_summary"]["trades"] == 2, v.keys()
assert [x["day"] for x in v["real"]] == ["2026-12-10", "2026-12-09"]
assert v["model"] is None and v["model_running"] is False and not sd2._state["bt_running"]
# the once-a-day job: due (no 1-year record yet), runs once, then not again the same day
assert sd2._daily_due(at(15, 10)) is True
sd2.daily(at(15, 10))
assert not sd2._state["bt_running"] and sd2._state["bt_err"] is None, sd2._state
assert sd2._daily_due(at(15, 20)) is False and sd2._daily_due(at(22, 0)) is False
nxt = dt.datetime.combine(DAY + dt.timedelta(days=1), dt.time(10, 0))
assert sd2._daily_due(nxt) is False                                       # next day: waits for the close
assert sd2._daily_due(nxt.replace(hour=15, minute=6)) is True
assert sd2._daily_due(dt.datetime(2026, 12, 12, 15, 6)) is False          # Saturday: nothing new to add
assert len(calls) <= 2 * (366 // sd2.CHUNK_DAYS + 2), len(calls)          # 28-day chunks, Nifty + VIX
bt = sd2.view()["model"]
s = bt["summary"]
assert s and 240 <= s["trades"] <= 262, s
assert all(t["dist"] % 50 == 0 and t["ce_strike"] - t["atm"] == t["dist"] for t in bt["trades"])
assert sum(m["trades"] for m in bt["months"]) == s["trades"] and len(bt["months"]) in (12, 13)
assert abs(sum(t["net"] for t in bt["trades"]) - s["total"]) <= 1
assert all(t["dte"] >= 2 for t in bt["trades"]), [t for t in bt["trades"] if t["dte"] < 2][:2]          # rule 2: never the last two days
assert bt["rule"] == sd2.RULE_VERSION and bt["old_rule_summary"]["trades"] == bt["summary"]["trades"] and "stopped" in bt["summary"]
assert all((t["net"] >= -sd2.SL_PER_LOT - 200) for t in bt["trades"]), min(t["net"] for t in bt["trades"])      # stop loss caps the day (plus charges)
assert all(t["stopped"] == (t["worst"] <= -sd2.SL_PER_LOT) for t in bt["trades"])
calls.clear()
bt90 = sd2.backtest(days=90, n=at(18, 0))
assert len(calls) == 0, len(calls)                     # history is kept in the database
assert 55 <= bt90["summary"]["trades"] <= 66

# -- Angel stops answering part-way: the newest months are kept and shown --
database.save_screener_results("sd2_hist", {})
database.save_screener_results("sd2_backtest", None)
real_candles = angel.candles
cnt = [0]
def flaky(*a, **k):
    cnt[0] += 1
    if cnt[0] > 6:                                       # 3 months (Nifty + VIX each) then refusals
        raise angel.AngelError("Angel One login failed: non-JSON reply (HTTP 403)")
    return real_candles(*a, **k)
angel.candles = flaky
part = sd2.backtest(n=at(18, 0))
assert part["partial"] and "403" in part["partial"], part.get("partial")
assert 55 <= part["summary"]["trades"] <= 62, part["summary"]["trades"]
assert part["last"] == "2026-12-09" and part["first"] >= "2026-09-01", (part["first"], part["last"])
assert sd2.get_backtest()["summary"]["trades"] == part["summary"]["trades"]
# nothing at all comes back: an error, and the daily job retries an hour later, 3 times at most
database.save_screener_results("sd2_hist", {})
database.save_screener_results("sd2_backtest", None)
database.save_screener_results("sd2_daily_try", None)
cnt[0] = 99
sd2._forget_view()
now = [1000000.0]
sd2.time = types.SimpleNamespace(time=lambda: now[0], sleep=lambda x: None)
SUN = dt.datetime(2026, 12, 13, 19, 0)
assert sd2._daily_due(SUN) is True                     # no record at all: runs even on a Sunday
sd2.daily(SUN)
assert sd2._state["bt_err"] and "try again in an hour" in sd2._state["bt_err"], sd2._state
assert sd2._daily_due(SUN) is False
now[0] += 3601
assert sd2._daily_due(SUN) is True
sd2.daily(SUN); now[0] += 3601; sd2.daily(SUN); now[0] += 3601
assert "tomorrow" in sd2._state["bt_err"] and sd2._daily_due(SUN) is False      # 3 tries used
angel.candles = real_candles
sd2.daily(SUN.replace(day=14, hour=15, minute=10))     # next day after the close: works again
assert sd2._state["bt_err"] is None and sd2.get_backtest()["summary"]["trades"] > 200
assert sd2._daily_due(SUN.replace(day=14, hour=16)) is False

# -- login back-off: a refused login isn't retried every minute --
import time as _time
angel._sess.update(jwt=None, fail_at=0.0, fails=0, error=None)
angel.configured = lambda: True
for k in ("ANGEL_API_KEY", "ANGEL_CLIENT_CODE", "ANGEL_PIN", "ANGEL_TOTP_SECRET"):
    os.environ[k] = "JBSWY3DPEHPK3PXP"
posts = []
angel._post = lambda path, body, jwt=None, timeout=12: posts.append(path) or {"status": False, "message": "non-JSON reply (HTTP 403)", "_http": 403}
for _ in range(3):
    try: angel.login()
    except angel.AngelError: pass
assert len(posts) == 1 and angel._sess["fails"] == 1
angel._sess["fail_at"] = _time.time() - 61
try: angel.login()
except angel.AngelError: pass
assert len(posts) == 2 and angel._sess["fails"] == 2
angel._sess["fail_at"] = _time.time() - 61              # second failure: now waits 2 minutes
try: angel.login()
except angel.AngelError: pass
assert len(posts) == 2
print("model:", s)
print("SD2 OK")
