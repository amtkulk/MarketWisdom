"""Gann Square of 9 angle levels from Nifty's opening price, posted to the Telegram channel at 9:16 AM.
(The message uses angle_levels(); the older Gyaan ladder, levels(), is kept for reference.)

Same ladder the Nifty page used: level(k) = k² when k is odd, k² + 1 when k is even
(…, 25281, 25601, 25921, 26245, 26569, …). The 3 levels above today's open are resistance,
the 3 below are support.

Posted once per trading day (what was sent is kept in the database, so a restart never posts twice).
If the server was asleep at 9:16 it still posts until 9:45; after that the levels are stale for an
opening-based plan and the day is skipped.
"""
import datetime as dt
import math
import os
import threading
import time

POST_AT = dt.time(9, 16)
LATE_UNTIL = dt.time(9, 45)
_st = {"started": False}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def ladder_level(k):
    return k * k if k % 2 else k * k + 1


def levels(price, n=3):
    """{'below': [S3, S2, S1], 'above': [R1, R2, R3]} around `price`."""
    k = max(1, int(math.isqrt(int(price))) - n - 2)
    lv = []
    while len([x for x in lv if x > price]) < n:
        lv.append(ladder_level(k))
        k += 1
    return {"below": [x for x in lv if x < price][-n:], "above": [x for x in lv if x > price][:n]}


def nifty_open(day=None):
    """Today's Nifty 50 opening price from Angel One: the 9:15 one-minute candle, else the live quote's open."""
    import angel
    day = day or now_ist().date()
    sk = angel.spot_key("NIFTY")
    try:
        rows = angel.candles(sk[0], sk[1], "ONE_MINUTE", dt.datetime.combine(day, dt.time(9, 15)), dt.datetime.combine(day, dt.time(9, 16)))
        for r in rows or []:
            if str(r[0])[:16].replace("T", " ") == "%s 09:15" % day.isoformat():
                return float(r[1]), "Angel One 9:15 candle"
    except Exception as e:
        print(f"[Gyaan] candle: {e}")
    q = angel.quotes([sk], max_age=5).get(sk) or {}
    if q.get("open"):
        return float(q["open"]), "Angel One quote"
    raise RuntimeError("Nifty's opening price isn't available from Angel One yet.")


def _fmt(v):
    return "{:,.0f}".format(v) if float(v).is_integer() else "{:,.2f}".format(v)


ANGLES = (45, 90, 135, 180, 225, 270, 315, 360)


def angle_levels(open_px):
    """Gann Square of 9 angle levels, same as the Nifty page: (√open ± angle/360)², rounded.
    [(angle, resistance, support)], 90/180/270/360 are the stronger cardinal angles."""
    root = math.sqrt(open_px)
    return [(a, round((root + a / 360) ** 2), round((root - a / 360) ** 2)) for a in ANGLES]


def message(open_px, day, src=None):
    import telegram_push as tg
    lv = angle_levels(open_px)
    rows = []
    for a, r, _ in reversed(lv):
        d = r - open_px
        rows.append("🔴 R %3d°%s %8s  +%-4d" % (a, "★" if a % 90 == 0 else " ", _fmt(r), round(d)))
    rows.append("🟣 Open    %9s" % _fmt(open_px))
    for a, _, sp in lv:
        d = open_px - sp
        rows.append("🟢 S %3d°%s %8s  −%-4d" % (a, "★" if a % 90 == 0 else " ", _fmt(sp), round(d)))
    lines = ["📐 <b>Nifty Gann Square of 9 — Angle Levels</b>",
             "%s · from today’s open <b>%s</b>" % (day.strftime("%a %d %b %Y"), tg.esc(_fmt(open_px))),
             "",
             "<pre>" + tg.esc("\n".join(rows)) + "</pre>",
             "R = resistance above the open, S = support below. ★ 90°/180°/270°/360° are the stronger (cardinal) angles. "
             "A decisive move through a level often runs to the next one.",
             "",
             "<i>Mechanical levels for learning — not investment advice.</i>",
             "📊 marketwisdom.co.in"]
    return "\n".join(lines)


def _sent():
    try:
        from database import get_screener_results
        d, _ = get_screener_results("tg_gann_angle_sent")
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _mark(day, info):
    from database import save_screener_results
    d = {k: v for k, v in _sent().items() if k >= (day - dt.timedelta(days=7)).isoformat()}
    d[day.isoformat()] = info
    save_screener_results("tg_gann_angle_sent", d)


def _beat(ok, note):
    try:
        import jobs
        jobs.beat("tg_gann", ok, note)
    except Exception:
        pass


def post(n=None, force=False):
    """Post today's levels now. Returns (ok, message)."""
    import telegram_push as tg
    n = n or now_ist()
    if not tg.configured("channel"):
        return False, "The Telegram channel isn't set up (TELEGRAM_CHANNEL_ID)."
    if not _trading(n.date()):
        return False, "No trading today."
    if n.time() < dt.time(9, 15, 30):
        return False, "Nifty hasn't opened yet — the levels go out at 9:16 AM."
    if not force and n.date().isoformat() in _sent():
        return False, "Already posted today."
    px, src = nifty_open(n.date())
    ok = tg.channel(message(px, n.date(), src))
    if ok:
        _mark(n.date(), {"open": px, "at": n.strftime("%H:%M"), "src": src})
    _beat(ok, ("posted · open %s" % _fmt(px)) if ok else "Telegram refused the post")
    return ok, ("Posted — Nifty open %s" % _fmt(px)) if ok else "Telegram refused the post."


def due(n=None):
    n = n or now_ist()
    return (_trading(n.date()) and POST_AT <= n.time() <= LATE_UNTIL and n.date().isoformat() not in _sent())


def _loop():
    time.sleep(15)
    tries = {}
    while True:
        try:
            import telegram_push as tg
            n = now_ist()
            if tg.configured("channel") and due(n):
                day = n.date().isoformat()
                if tries.get(day, 0) < 12:                        # Angel slow at the open: retry every 30 s for 6 min
                    tries[day] = tries.get(day, 0) + 1
                    with _lock:
                        if due():
                            try:
                                post()
                            except Exception as e:
                                print(f"[Gyaan] {e}")
                                if tries[day] >= 12:
                                    _beat(False, str(e)[:160])
        except Exception as e:
            print(f"[Gyaan] loop: {e}")
        time.sleep(30)


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="gyaan-tg").start()
