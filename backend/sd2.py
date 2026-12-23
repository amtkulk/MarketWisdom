"""SD2: intraday short strangle on Nifty, sized by twice the opening straddle.

The rule (as specified by the site owner):
  1. ATM strike = Nifty's opening price rounded to the nearest 50.
  2. Straddle = ATM call + ATM put, priced at about 9:16 AM (the 9:16 one-minute candle close).
  3. Distance = 2 × straddle, rounded down to the nearest 100 points (330 × 2 = 660 → 600).
  4. Sell the call at ATM + distance and the put at ATM − distance, at about 9:20 AM (9:20 candle close).
  5. Buy both back at 3:00 PM (price at 15:00). Intraday only. Nearest (weekly) expiry.

Two records are kept:
  * live    — real option prices from Angel One's one-minute candles, every trading day from now on
              (and for recent days whose weekly contract is still trading)
  * model   — the last year, estimated: Nifty's real one-minute prices and India VIX from Angel, with
              option prices calculated by the Black-76 model (Angel keeps no history for expired
              options). Far-away strikes usually trade a little richer than the model says, so treat
              those numbers as a guide to how often and how badly the trade goes wrong, not exact rupees.
"""
import datetime as dt
import math
import os
import threading
import time

STEP = 50
ROUND = 100
R = 0.065
T_STRADDLE, T_ENTRY, T_EXIT = dt.time(9, 16), dt.time(9, 20), dt.time(15, 0)
CHUNK_DAYS = 28
_lock = threading.Lock()
_state = {"bt_running": False, "bt_err": None, "started": False, "last_try": None}


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _db():
    import database
    return database


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def distance(straddle, rule=None):
    """Distance of the sold strikes from ATM, from 2 × straddle.
    Rule 1-2: round down to 100 (660 → 600).
    Rule 3 (from 22 Dec 2026): within each hundred, under 25 → down to the hundred, 25-50 → the fifty,
    over 50 → up to the next hundred (524 → 500, 540 → 550, 551 → 600, 660 → 700)."""
    rule = RULE_VERSION if rule is None else rule
    x = 2 * straddle
    if rule < 3:
        return max(ROUND, int(x // ROUND) * ROUND)
    v = int(round(x))
    h, r = v // 100 * 100, v % 100
    return max(50, h if r < 25 else h + 50 if r <= 50 else h + 100)


def atm(open_px):
    return int(round(open_px / STEP) * STEP)


def _lot():
    try:
        import angel
        exps = angel.expiries("NIFTY")
        ch = angel.chain_contracts("NIFTY", exps[0])
        c = next(iter(next(iter(ch.values())).values()))
        return int(c[5])
    except Exception:
        return 65


def _charges(lot, entries, exits):
    try:
        import paper
        return round(sum(paper.charges("FO", "NRML", "SELL", lot, px, "CE") for px in entries) +
                     sum(paper.charges("FO", "NRML", "BUY", lot, px, "CE") for px in exits), 2)
    except Exception:
        return 0.0


# ── candles ────────────────────────────────────────────────────────────────

def _rows(c):
    """Angel candles → {HH:MM: (o, h, l, c)} for one day."""
    out = {}
    for r in c or []:
        ts = str(r[0])
        out[ts[11:16]] = (float(r[1]), float(r[2]), float(r[3]), float(r[4]))
    return out


def _at_close(rows, t):
    """Close of the one-minute candle starting at t (or the nearest earlier one)."""
    k = t.strftime("%H:%M")
    if k in rows:
        return rows[k][3]
    earlier = [x for x in rows if x <= k]
    return rows[max(earlier)][3] if earlier else None


def _exit_px(rows):
    """Price at 3:00 PM: open of the 15:00 candle, else close of 14:59."""
    if "15:00" in rows:
        return rows["15:00"][0]
    return _at_close(rows, dt.time(14, 59))


def _day_candles(exch, token, d, start=dt.time(9, 15), end=dt.time(15, 1)):
    import angel
    return _rows(angel.candles(exch, token, "ONE_MINUTE", dt.datetime.combine(d, start), dt.datetime.combine(d, end)))


def weekly_expiry_for(d, expiries=None):
    """The nearest expiry on or after day d (from Angel's list when given, else the Tuesday rule)."""
    if expiries:
        later = [e for e in sorted(expiries) if e >= d.isoformat()]
        if later:
            return later[0]
    wd = 1 if d >= dt.date(2025, 9, 1) else 3                    # Tuesday since Sep 2025, Thursday before
    e = d + dt.timedelta(days=(wd - d.weekday()) % 7)
    while not _trading(e):
        e -= dt.timedelta(days=1)
    if e < d:
        e = d + dt.timedelta(days=7 + (wd - d.weekday()) % 7)
        while not _trading(e):
            e -= dt.timedelta(days=1)
    return e.isoformat()


RULE_VERSION = 3
RULE_FROM = dt.date(2026, 12, 22)           # real trades from this day on: next-week expiry on Mon/expiry day + new rounding
SL_PER_LOT = 1500                           # stop loss: exit both legs once the loss reaches ₹1,500 per lot
SL_FROM = dt.date(2026, 12, 21)


def trade_expiry(d, expiries=None, rule=RULE_VERSION):
    """The expiry SD2 trades on day d.
    Rule 1: the nearest weekly expiry.
    Rule 2 (from 22 Dec 2026): if the nearest expiry is today or tomorrow (expiry day, and the Monday
    before a Tuesday expiry), use the following week's expiry instead — those last-two-day contracts
    pay too little premium for the risk."""
    e = weekly_expiry_for(d, expiries)
    if rule >= 2 and (dt.date.fromisoformat(e) - d).days <= 1:
        later = [x for x in sorted(expiries or []) if x > e]
        e = later[0] if later else weekly_expiry_for(dt.date.fromisoformat(e) + dt.timedelta(days=1))
    return e


def rule_for(d):
    return RULE_VERSION if d >= RULE_FROM else 1


def _sl_hit(rec, ce, pe, upto="15:00"):
    """First minute (from 9:21) whose closing prices put the trade ₹SL_PER_LOT per lot in the red."""
    lot = rec.get("lot") or 65
    limit = SL_PER_LOT / lot
    for m in sorted(set(ce) & set(pe)):
        if "09:21" <= m <= upto:
            cx, px_ = ce[m][3], pe[m][3]
            if rec["credit"] - (cx + px_) <= -limit:
                return m, cx, px_
    return None


def _close(rec, d, ce, pe, cx, px_, exit_at, reason):
    """Fill in the exit and save the closed record."""
    import angel
    sk = angel.spot_key("NIFTY")
    worst = 0.0
    for m in sorted(set(ce) & set(pe)):
        if "09:20" <= m <= exit_at:
            worst = min(worst, rec["credit"] - (ce[m][1] + pe[m][1]))         # both at their highs that minute
    idx = _day_candles(sk[0], sk[1], d, start=dt.time(9, 20))
    hi = max((v[1] for k, v in idx.items() if k <= exit_at), default=None)
    lo = min((v[2] for k, v in idx.items() if k <= exit_at), default=None)
    pts = rec["credit"] - (cx + px_)
    lot = rec["lot"]
    ch = _charges(lot, [rec["ce_entry"], rec["pe_entry"]], [cx, px_])
    rec.update(ce_exit=round(cx, 2), pe_exit=round(px_, 2), pts=round(pts, 2), pnl=round(pts * lot), charges=ch,
               net=round(pts * lot - ch), worst_pts=round(worst, 2), worst=round(worst * lot),
               breached=bool((hi and hi >= rec["ce_strike"]) or (lo and lo <= rec["pe_strike"])),
               nifty_hi=hi, nifty_lo=lo, status="closed", exit_at=exit_at, exit_reason=reason)
    rec.pop("live", None)
    _db().save_screener_results("sd2:" + d.isoformat(), rec)
    _forget_view()
    return rec


def check_sl(d, n=None):
    """While today's trade is open: exit it if the stop loss was reached (read from minute prices)."""
    n = n or now_ist()
    rec, _ = _db().get_screener_results("sd2:" + d.isoformat())
    if not (isinstance(rec, dict) and rec.get("status") == "open" and rec.get("credit")) or d < SL_FROM:
        return None
    upto = min(n.time(), dt.time(15, 0)).strftime("%H:%M")
    ce = _day_candles("NFO", rec["ce_token"], d, start=dt.time(9, 20), end=min(n.time(), dt.time(15, 1)))
    pe = _day_candles("NFO", rec["pe_token"], d, start=dt.time(9, 20), end=min(n.time(), dt.time(15, 1)))
    hit = _sl_hit(rec, ce, pe, upto)
    if not hit:
        return None
    m, cx, px_ = hit
    r = _close(rec, d, ce, pe, cx, px_, m, "stop loss")
    _beat(True, "stop loss at %s · P&L ₹%s" % (m, r.get("net")))
    return r


# ── live record (real option prices) ──────────────────────────────────────

def build_day(d, n=None):
    """Real-price record for trading day d, as far as the clock allows. Returns the record."""
    import angel
    n = n or now_ist()
    key = "sd2:" + d.isoformat()
    db = _db()
    rec, _ = db.get_screener_results(key)
    rec = rec if isinstance(rec, dict) else {}
    if rec.get("status") == "closed":
        return rec
    today = d == n.date()
    t_now = n.time() if today else dt.time(23, 59)
    if t_now < dt.time(9, 17):
        return {"day": d.isoformat(), "status": "waiting", "message": "The trade is set up at 9:16–9:20 AM."}
    sk = angel.spot_key("NIFTY")
    if not rec.get("atm"):
        idx = _day_candles(sk[0], sk[1], d, end=dt.time(9, 18))
        if "09:15" not in idx:
            return {"day": d.isoformat(), "status": "no_data", "message": "No Nifty prices for this day yet."}
        open_px = idx["09:15"][0]
        all_exp = angel.expiries("NIFTY")
        exp = trade_expiry(d, all_exp, rule_for(d)) if today else trade_expiry(d, rule=rule_for(d))
        if exp not in all_exp:
            return {"day": d.isoformat(), "status": "no_data", "message": "The %s contract has expired; its prices are no longer available." % exp}
        ch = angel.chain_contracts("NIFTY", exp)
        k0 = atm(open_px)
        if k0 not in ch or not ch[k0].get("CE") or not ch[k0].get("PE"):
            return {"day": d.isoformat(), "status": "no_data", "message": "ATM %d not found for expiry %s." % (k0, exp)}
        ce = _day_candles("NFO", ch[k0]["CE"][0], d, end=dt.time(9, 18))
        pe = _day_candles("NFO", ch[k0]["PE"][0], d, end=dt.time(9, 18))
        c916, p916 = _at_close(ce, T_STRADDLE), _at_close(pe, T_STRADDLE)
        if not c916 or not p916:
            return {"day": d.isoformat(), "status": "no_data", "message": "No ATM option prices at 9:16."}
        straddle = c916 + p916
        dist = distance(straddle, rule_for(d))
        kc, kp = k0 + dist, k0 - dist
        strikes = sorted(ch)
        kc = int(kc if kc in ch else min(strikes, key=lambda k: abs(k - kc)))
        kp = int(kp if kp in ch else min(strikes, key=lambda k: abs(k - kp)))
        rec = {"day": d.isoformat(), "expiry": exp, "open": round(open_px, 2), "atm": k0,
               "atm_ce": round(c916, 2), "atm_pe": round(p916, 2), "straddle": round(straddle, 2), "width": round(2 * straddle, 2),
               "dist": dist, "ce_strike": kc, "pe_strike": kp, "ce_token": str(ch[kc]["CE"][0]), "pe_token": str(ch[kp]["PE"][0]),
               "ce_tsym": ch[kc]["CE"][1], "pe_tsym": ch[kp]["PE"][1], "lot": int(ch[kc]["CE"][5]), "status": "set"}
        db.save_screener_results(key, rec)
        _forget_view()
    if t_now < dt.time(9, 21):
        return rec
    if not rec.get("ce_entry"):
        ce = _day_candles("NFO", rec["ce_token"], d, end=dt.time(9, 22))
        pe = _day_candles("NFO", rec["pe_token"], d, end=dt.time(9, 22))
        ce_e, pe_e = _at_close(ce, T_ENTRY), _at_close(pe, T_ENTRY)
        if not ce_e or not pe_e:
            rec["message"] = "Waiting for 9:20 prices of the sold options."
            return rec
        rec.update(ce_entry=round(ce_e, 2), pe_entry=round(pe_e, 2), credit=round(ce_e + pe_e, 2), status="open")
        db.save_screener_results(key, rec)
        _forget_view()
    if t_now < dt.time(15, 1):
        return rec
    ce = _day_candles("NFO", rec["ce_token"], d, start=dt.time(9, 20))
    pe = _day_candles("NFO", rec["pe_token"], d, start=dt.time(9, 20))
    if d >= SL_FROM:
        hit = _sl_hit(rec, ce, pe)
        if hit:
            return _close(rec, d, ce, pe, hit[1], hit[2], hit[0], "stop loss")
    cx, px_ = _exit_px(ce), _exit_px(pe)
    if cx is None or px_ is None:
        rec["message"] = "Waiting for the 3:00 PM prices."
        return rec
    return _close(rec, d, ce, pe, cx, px_, "15:00", "3 PM")


_intra = {}
INTRA_TTL = 5 * 60          # minute candles of the two sold options: refetched at most every 5 min
LIVE_TTL = 20               # running P&L: one shared quote call at most every 20 s, whoever is watching
_live_cache = {"at": 0.0, "key": None, "data": None}


def _intraday(rec, d, n):
    """The two sold options minute by minute since 9:20 (kept for a minute): latest closes + best/worst so far."""
    key = (d.isoformat(), rec["ce_token"], rec["pe_token"])
    c = _intra.get(key)
    if c and time.time() - c["at"] < INTRA_TTL:
        return c
    end = min(n.time(), dt.time(15, 0))
    ce = _day_candles("NFO", rec["ce_token"], d, start=dt.time(9, 20), end=end)
    pe = _day_candles("NFO", rec["pe_token"], d, start=dt.time(9, 20), end=end)
    mins = sorted(set(ce) & set(pe))
    path = [(m, rec["credit"] - (ce[m][3] + pe[m][3])) for m in mins if m >= "09:20"]
    c = {"at": time.time(), "ce": ce[mins[-1]][3] if mins else None, "pe": pe[mins[-1]][3] if mins else None,
         "min": mins[-1] if mins else None,
         "best": max(path, key=lambda x: x[1]) if path else None, "worst": min(path, key=lambda x: x[1]) if path else None}
    _intra.clear()
    _intra[key] = c
    return c


_close_try = {"at": 0.0}
_sl_try = {"at": 0.0}


def _final(rec):
    """Today's closed trade in the same shape as the running P&L."""
    lot = rec.get("lot") or 65
    at = rec.get("exit_at") or "15:00"
    return {"status": "closed", "src": "final", "at": dt.datetime.strptime(at, "%H:%M").strftime("%I:%M %p").lstrip("0"), "exit_reason": rec.get("exit_reason"), "ce": rec.get("ce_exit"), "pe": rec.get("pe_exit"),
            "pts": rec.get("pts"), "pnl": rec.get("pnl"), "charges": rec.get("charges"), "net": rec.get("net"),
            "ce_pnl": round((rec["ce_entry"] - rec["ce_exit"]) * lot), "pe_pnl": round((rec["pe_entry"] - rec["pe_exit"]) * lot),
            "worst": rec.get("worst"), "nifty": None}


def live_view(n=None):
    """Running P&L for the page while today's trade is open (9:20 AM – 3:00 PM), then the 3:00 PM result.
    Light: one shared, cached quote call. After 3:01 PM, if the background job hasn't saved the close yet,
    the first viewer finishes it (at most one try a minute), so the result shows straight away."""
    n = n or now_ist()
    d = n.date()
    rec, _ = _db().get_screener_results("sd2:" + d.isoformat())
    if isinstance(rec, dict) and rec.get("status") == "closed" and rec.get("ce_exit") is not None:
        return _final(rec)
    if not (isinstance(rec, dict) and rec.get("status") == "open" and rec.get("credit")):
        return {"status": (rec or {}).get("status") if isinstance(rec, dict) else None}
    c = _live_cache
    if n.time() >= dt.time(15, 1):
        if time.time() - _close_try["at"] > 60:
            _close_try["at"] = time.time()
            try:
                with _lock:
                    r = build_day(d, n)
                if r.get("status") == "closed":
                    _beat(True, "closed · sell %s CE / %s PE · P&L ₹%s" % (r.get("ce_strike"), r.get("pe_strike"), r.get("net")))
                    return _final(r)
            except Exception as e:
                print(f"[SD2] close: {e}")
        last = c["data"] if c["key"] == d.isoformat() and c["data"] and c["data"].get("pnl") is not None else None
        out = dict(last or {}, status="exiting",
                   message="Squared off at 3:00 PM — saving the final 3:00 PM prices, this takes a minute." + (" Last price seen is shown below." if last else ""))
        return out
    if c["key"] == d.isoformat() and c["data"] and time.time() - c["at"] < LIVE_TTL:
        return c["data"]
    with _lock:
        if c["key"] == d.isoformat() and c["data"] and time.time() - c["at"] < LIVE_TTL:
            return c["data"]
        out = dict(live_pnl(rec, d, n), status="open")
        c.update(at=time.time(), key=d.isoformat(), data=out)
    if out.get("pnl") is not None and out["pnl"] <= -SL_PER_LOT and d >= SL_FROM and time.time() - _sl_try["at"] > 60:
        _sl_try["at"] = time.time()
        try:
            with _lock:
                r = check_sl(d, n)
            if r:
                c.update(data=None)
                return _final(r)
        except Exception as e:
            print(f"[SD2] sl: {e}")
    out["sl_per_lot"] = SL_PER_LOT
    return out


def live_pnl(rec, d, n, sk=None):
    """Running profit or loss of today's open trade: live prices, else the latest one-minute candle."""
    import angel
    sk = sk or angel.spot_key("NIFTY")
    lot, out = rec["lot"], {"at": n.strftime("%I:%M %p")}
    cl = pl = spot = None
    try:
        q = angel.quotes([("NFO", rec["ce_token"]), ("NFO", rec["pe_token"]), sk], max_age=15)
        cl, pl = (q.get(("NFO", rec["ce_token"])) or {}).get("ltp"), (q.get(("NFO", rec["pe_token"])) or {}).get("ltp")
        spot = (q.get(sk) or {}).get("ltp")
        out["src"] = "live"
    except Exception as e:
        out["err"] = str(e)[:120]
    intra = None
    try:
        intra = _intraday(rec, d, n)
    except Exception as e:
        out.setdefault("err", str(e)[:120])
    if (not cl or not pl) and intra and intra.get("ce") and intra.get("pe"):
        cl, pl = intra["ce"], intra["pe"]
        h, m = map(int, intra["min"].split(":"))
        out.update(src="candle", at=dt.time(h, m).strftime("%I:%M %p"))
    if not cl or not pl:
        out["err"] = out.get("err") or "No price for the sold options yet."
        return out
    pts = rec["credit"] - (cl + pl)
    ch = _charges(lot, [rec["ce_entry"], rec["pe_entry"]], [cl, pl])
    out.update(ce=round(cl, 2), pe=round(pl, 2), nifty=spot, pts=round(pts, 2), pnl=round(pts * lot),
               ce_pnl=round((rec["ce_entry"] - cl) * lot), pe_pnl=round((rec["pe_entry"] - pl) * lot),
               charges=ch, net=round(pts * lot - ch))
    if intra and intra.get("best"):
        out.update(best=round(max(intra["best"][1], pts) * lot), best_at=intra["best"][0],
                   worst=round(min(intra["worst"][1], pts) * lot), worst_at=intra["worst"][0])
    out.pop("err", None)
    return out


def live_records(n=None, days=40):
    """Today's record plus closed real records, newest first."""
    n = n or now_ist()
    out = []
    d = n.date()
    for _ in range(days):
        if _trading(d):
            rec, _ = _db().get_screener_results("sd2:" + d.isoformat())
            if isinstance(rec, dict) and rec:
                out.append(rec)
        d -= dt.timedelta(days=1)
    return out


def backfill_recent(n=None):
    """Real records for recent days whose weekly contract is still trading (Angel keeps their candles)."""
    import angel
    n = n or now_ist()
    exps = angel.expiries("NIFTY")
    if not exps:
        return 0
    made = 0
    d = n.date() - dt.timedelta(days=1)
    for _ in range(10):
        if _trading(d) and trade_expiry(d, rule=rule_for(d)) in exps:
            rec, _ = _db().get_screener_results("sd2:" + d.isoformat())
            if not (isinstance(rec, dict) and rec.get("status") == "closed"):
                try:
                    if build_day(d, n).get("status") == "closed":
                        made += 1
                except Exception as e:
                    print(f"[SD2] backfill {d}: {e}")
        d -= dt.timedelta(days=1)
    return made


# ── model backtest (last year) ─────────────────────────────────────────────

def _ncdf(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def b76(F, K, T, sig, typ):
    df = math.exp(-R * T)
    if T <= 0 or sig <= 0:
        return df * max(F - K, 0.0) if typ == "CE" else df * max(K - F, 0.0)
    s = sig * math.sqrt(T)
    d1 = (math.log(F / K) + 0.5 * s * s) / s
    d2 = d1 - s
    return df * (F * _ncdf(d1) - K * _ncdf(d2)) if typ == "CE" else df * (K * _ncdf(-d2) - F * _ncdf(-d1))


def _price(spot, K, when, expiry, vix, typ):
    e = dt.datetime.combine(dt.date.fromisoformat(expiry), dt.time(15, 30))
    T = max((e - when).total_seconds(), 60) / (365 * 86400)
    return b76(spot * math.exp(R * T), K, T, vix / 100, typ)


def _fetch_history(start, end):
    """Per-day Nifty + VIX minute data, kept in the database: {date: {o, n916, n920, n1500, hi, lo, v916, v920, v1500}}.

    Works backwards from the newest month and saves after every month, so if Angel stops answering
    part-way the months already fetched are kept and used. Returns (hist, problem or None)."""
    import angel
    db = _db()
    hist, _ = db.get_screener_results("sd2_hist")
    hist = hist if isinstance(hist, dict) else {}
    sk, vk = angel.spot_key("NIFTY"), angel.vix_key()
    e = end
    while e >= start:
        d = max(start, e - dt.timedelta(days=CHUNK_DAYS - 1))
        days = [x for x in (d + dt.timedelta(days=i) for i in range((e - d).days + 1)) if _trading(x)]
        if any(x.isoformat() not in hist for x in days):
            try:
                nifty = angel.candles(sk[0], sk[1], "ONE_MINUTE", dt.datetime.combine(d, dt.time(9, 15)), dt.datetime.combine(e, dt.time(15, 30)))
                vix = angel.candles(vk[0], vk[1], "ONE_MINUTE", dt.datetime.combine(d, dt.time(9, 15)), dt.datetime.combine(e, dt.time(15, 30)))
            except Exception as ex:
                return hist, str(ex)[:160]
            byday, vday = {}, {}
            for r in nifty or []:
                byday.setdefault(str(r[0])[:10], []).append(r)
            for r in vix or []:
                vday.setdefault(str(r[0])[:10], []).append(r)
            for day in days:
                k = day.isoformat()
                rows, vrows = _rows(byday.get(k)), _rows(vday.get(k))
                if "09:15" not in rows or not vrows:
                    continue
                trade = {m: v for m, v in rows.items() if "09:20" <= m <= "15:00"}
                hist[k] = {"o": rows["09:15"][0], "n916": _at_close(rows, T_STRADDLE), "n920": _at_close(rows, T_ENTRY),
                           "n1500": _exit_px(rows), "hi": max(v[1] for v in trade.values()) if trade else None,
                           "lo": min(v[2] for v in trade.values()) if trade else None,
                           "v916": _at_close(vrows, T_STRADDLE), "v920": _at_close(vrows, T_ENTRY), "v1500": _exit_px(vrows)}
            db.save_screener_results("sd2_hist", hist)
        e = d - dt.timedelta(days=1)
    return hist, None


def backtest(days=365, n=None):
    """Replay the rule over the last year with model prices; save and return the summary."""
    n = n or now_ist()
    end = n.date() - dt.timedelta(days=1)
    start = end - dt.timedelta(days=days)
    hist, problem = _fetch_history(start, end)
    lot = _lot()
    trades = _replay(hist, start, end, lot, RULE_VERSION)
    old_rule = _replay(hist, start, end, lot, 1)
    return _finish_backtest(n, lot, trades, old_rule, problem)


def _replay(hist, start, end, lot, rule):
    trades = []
    for k in sorted(hist):
        if k < start.isoformat() or k > end.isoformat():
            continue
        h = hist[k]
        if not all(h.get(x) for x in ("o", "n916", "n920", "n1500", "v916", "v920", "v1500")):
            continue
        d = dt.date.fromisoformat(k)
        exp = trade_expiry(d, rule=rule)
        k0 = atm(h["o"])
        t916, t920, t1500 = (dt.datetime.combine(d, t) for t in (T_STRADDLE, T_ENTRY, T_EXIT))
        straddle = _price(h["n916"], k0, t916, exp, h["v916"], "CE") + _price(h["n916"], k0, t916, exp, h["v916"], "PE")
        dist = distance(straddle, rule)
        kc, kp = k0 + dist, k0 - dist
        ce_e, pe_e = _price(h["n920"], kc, t920, exp, h["v920"], "CE"), _price(h["n920"], kp, t920, exp, h["v920"], "PE")
        ce_x, pe_x = _price(h["n1500"], kc, t1500, exp, h["v1500"], "CE"), _price(h["n1500"], kp, t1500, exp, h["v1500"], "PE")
        pts = (ce_e + pe_e) - (ce_x + pe_x)
        worst = pts
        if h.get("hi") and h.get("lo"):
            mid = dt.datetime.combine(d, dt.time(12, 0))
            vmax = max(h["v920"], h["v1500"])
            for s in (h["hi"], h["lo"]):
                worst = min(worst, (ce_e + pe_e) - (_price(s, kc, mid, exp, vmax, "CE") + _price(s, kp, mid, exp, vmax, "PE")))
        stopped = rule >= 3 and worst * lot <= -SL_PER_LOT
        if stopped:                                   # stop loss: out at -₹1,500/lot (the exact minute isn't known here)
            pts = -SL_PER_LOT / lot
            ce_x, pe_x = ce_e + pe_e + SL_PER_LOT / lot, 0.0
        ch = _charges(lot, [ce_e, pe_e], [ce_x, pe_x])
        trades.append({"stopped": bool(stopped), "day": k, "expiry": exp, "dte": (dt.date.fromisoformat(exp) - d).days, "open": round(h["o"], 1), "atm": k0,
                       "straddle": round(straddle, 1), "dist": dist, "ce_strike": kc, "pe_strike": kp,
                       "credit": round(ce_e + pe_e, 2), "pts": round(pts, 2), "pnl": round(pts * lot), "net": round(pts * lot - ch),
                       "worst": round(worst * lot), "breached": bool((h.get("hi") or 0) >= kc or (h.get("lo") or 1e9) <= kp),
                       "move_pct": round((h["n1500"] / h["o"] - 1) * 100, 2), "range_pct": round(((h.get("hi") or 0) - (h.get("lo") or 0)) / h["o"] * 100, 2),
                       "vix": round(h["v916"], 2)})
    return trades


def _finish_backtest(n, lot, trades, old_rule, problem):
    out = {"built": n.strftime("%d %b %Y, %I:%M %p"), "lot": lot, "summary": summarize(trades),
           "months": monthly(trades), "trades": trades, "first": trades[0]["day"] if trades else None,
           "last": trades[-1]["day"] if trades else None, "rule": RULE_VERSION,
           "old_rule_summary": summarize(old_rule) if old_rule else None}
    if not trades:
        raise RuntimeError(problem or "No Nifty minute prices came back from Angel One.")
    if problem:
        out["partial"] = "Angel One stopped answering part-way (%s), so this covers only the days it sent. The rest is added at the next daily update." % problem
        old = get_backtest()
        if old and old.get("rule") == RULE_VERSION and old.get("summary") and old["summary"]["trades"] > len(trades):
            return old                                  # keep the fuller record already saved
    _db().save_screener_results("sd2_backtest", out)
    _forget_view()
    return out


def summarize(trades):
    if not trades:
        return None
    net = [t["net"] for t in trades]
    wins = [x for x in net if x > 0]
    losses = [x for x in net if x <= 0]
    eq, peak, dd = 0, 0, 0
    for x in net:
        eq += x
        peak = max(peak, eq)
        dd = min(dd, eq - peak)
    return {"trades": len(trades), "win_pct": round(len(wins) / len(trades) * 100), "total": round(sum(net)),
            "avg": round(sum(net) / len(net)), "avg_win": round(sum(wins) / len(wins)) if wins else 0,
            "avg_loss": round(sum(losses) / len(losses)) if losses else 0, "best": max(net), "worst": min(net),
            "max_dd": round(dd), "breach_days": sum(1 for t in trades if t["breached"]),
            "worst_intraday": min(t["worst"] for t in trades), "stopped": sum(1 for t in trades if t.get("stopped")), "avg_credit": round(sum(t["credit"] for t in trades) / len(trades), 2),
            "avg_dist": round(sum(t["dist"] for t in trades) / len(trades))}


def monthly(trades):
    by = {}
    for t in trades:
        m = t["day"][:7]
        b = by.setdefault(m, {"month": m, "trades": 0, "net": 0, "wins": 0, "worst": 0})
        b["trades"] += 1
        b["net"] += t["net"]
        b["wins"] += t["net"] > 0
        b["worst"] = min(b["worst"], t["net"])
    return [dict(b, win_pct=round(b["wins"] / b["trades"] * 100)) for b in sorted(by.values(), key=lambda x: x["month"])]


def get_backtest():
    d, _ = _db().get_screener_results("sd2_backtest")
    return d


def run_backtest_bg(force=False):
    """Start the 1-year backtest. During market hours it only runs if there is none yet (or force=True),
    because it downloads a year of minute prices from Angel One."""
    if _state["bt_running"]:
        return False
    try:
        import jobs
        if not force and jobs.market_busy() and get_backtest():
            _state["bt_err"] = "Rebuild waits until 3:35 PM (market hours)."
            return False
    except Exception:
        pass

    def go():
        _state["bt_running"] = True
        _state["bt_err"] = None
        try:
            backtest()
        except Exception as e:
            _state["bt_err"] = str(e)[:200]
            print(f"[SD2] backtest: {e}")
        finally:
            _state["bt_running"] = False
    threading.Thread(target=go, daemon=True, name="sd2-backtest").start()
    return True


_view_cache = {"at": 0.0, "day": None, "data": None}
VIEW_TTL = 10 * 60          # the page only reads saved results; they change at 9:21 AM, 3:01 PM and once a day


def _forget_view():
    _view_cache["at"] = 0.0


def view():
    """Everything the Nifty page needs, read from saved results only.

    Nothing is fetched from Angel or calculated here: today's trade is recorded by the background
    job at 9:21 AM and 3:01 PM, and the 1-year record is rebuilt once a day after the close.
    So opening the page is quick and can't start heavy work on the server."""
    n = now_ist()
    today = n.date()
    c = _view_cache
    if c["data"] is not None and c["day"] == today and time.time() - c["at"] < VIEW_TTL:
        out = dict(c["data"])
        out["model_running"] = _state["bt_running"]
        return out
    out = {"now": n.strftime("%d %b %Y, %I:%M %p"), "rule": {"round": ROUND, "straddle_at": "9:16 AM", "entry_at": "9:20 AM", "exit_at": "3:00 PM", "next_expiry_near": True}}
    try:
        import angel
        if not angel.configured():
            out["error"] = "Angel One isn't connected, so option prices aren't available."
            return out
    except Exception:
        pass
    if _trading(today):
        rec, _ = _db().get_screener_results("sd2:" + today.isoformat())
        if isinstance(rec, dict) and rec:
            out["today"] = rec
        elif n.time() < dt.time(9, 21):
            out["today"] = {"day": today.isoformat(), "status": "waiting", "message": "Today's strikes are worked out at 9:16–9:20 AM and shown here from about 9:25 AM."}
        else:
            lt = _state.get("last_try") or {}
            why = (" Last try at %s: %s. Trying again every 2 minutes — the 9:16 and 9:20 prices are read back from Angel's "
                   "minute history, so the trade is still recorded correctly once Angel answers." % (lt["at"], lt["error"])
                   if lt.get("day") == today.isoformat() and lt.get("error") else " It updates at about 9:25 AM and 3:05 PM.")
            out["today"] = {"day": today.isoformat(), "status": "pending", "message": "Today's trade hasn't been recorded yet." + why}
    else:
        out["today"] = {"day": today.isoformat(), "status": "holiday", "message": "No trading today."}
    out["real"] = [r for r in live_records(n) if r.get("status") == "closed"]
    out["real_summary"] = summarize([dict(r, credit=r.get("credit", 0)) for r in reversed(out["real"])]) if out["real"] else None
    out["model"] = get_backtest()
    out["model_running"] = _state["bt_running"]
    out["model_error"] = _state["bt_err"]
    c.update(at=time.time(), day=today, data=out)
    return out


def _safe(fn):
    try:
        return fn()
    except Exception as e:
        print(f"[SD2] {e}")


def _beat(ok, note):
    try:
        import jobs
        jobs.beat("sd2", ok, note)
    except Exception:
        pass


TRIES_PER_DAY, RETRY_GAP = 3, 60 * 60


def _daily_due(n):
    """True when the once-a-day work (recent real days + the 1-year record) should run now.

    Runs after the 3:01 PM close on trading days. If there is no 1-year record at all yet, it runs
    on any day. A failed run is tried again an hour later, at most 3 times a day (remembered in the
    database), so a failure or a server restart can't make it run again and again."""
    t, _ = _db().get_screener_results("sd2_daily_try")
    t = t if isinstance(t, dict) and t.get("day") == n.date().isoformat() else None
    if t and (t.get("ok") or t.get("tries", 0) >= TRIES_PER_DAY or time.time() - t.get("at", 0) < RETRY_GAP):
        return False
    bt = get_backtest()
    if not bt or bt.get("rule") != RULE_VERSION:            # no record yet, or made with an older rule: rebuild now
        return True
    return _trading(n.date()) and n.time() >= dt.time(15, 5)


def daily(n=None):
    """The once-a-day work: real records for recent days, then the 1-year estimate."""
    n = n or now_ist()
    t, _ = _db().get_screener_results("sd2_daily_try")
    tries = t.get("tries", 0) if isinstance(t, dict) and t.get("day") == n.date().isoformat() else 0
    _db().save_screener_results("sd2_daily_try", {"day": n.date().isoformat(), "tries": tries + 1, "at": time.time(), "ok": False})
    _safe(lambda: backfill_recent(n))
    _forget_view()
    _state["bt_running"] = True
    _state["bt_err"] = None
    ok = False
    try:
        backtest(n=n)
        ok = True
    except Exception as e:
        left = TRIES_PER_DAY - tries - 1
        _state["bt_err"] = str(e)[:200] + (" — will try again in an hour." if left > 0 else " — will try again after tomorrow's close.")
        print(f"[SD2] backtest: {e}")
    finally:
        _state["bt_running"] = False
        _db().save_screener_results("sd2_daily_try", {"day": n.date().isoformat(), "tries": tries + 1, "at": time.time(), "ok": ok})
        _forget_view()


def _loop():
    """Background job, so nothing heavy runs when someone opens the page:
    today's trade after 9:21 AM and after 3:01 PM, and the daily rebuild after the close."""
    time.sleep(90)
    while True:
        try:
            import angel
            n = now_ist()
            if angel.configured() and _trading(n.date()) and dt.time(9, 21) <= n.time() <= dt.time(23, 0):
                rec, _ = _db().get_screener_results("sd2:" + n.date().isoformat())
                st = (rec or {}).get("status") if isinstance(rec, dict) else None
                want = "closed" if n.time() >= dt.time(15, 1) else "open"
                if st != "closed" and st != want:
                    with _lock:
                        try:
                            r = build_day(n.date(), n)
                        except Exception as e:
                            _state["last_try"] = {"day": n.date().isoformat(), "at": n.strftime("%I:%M %p"), "error": str(e)[:200]}
                            _forget_view()
                            raise
                    _state["last_try"] = {"day": n.date().isoformat(), "at": n.strftime("%I:%M %p"),
                                          "error": None if r.get("status") in ("open", "closed", "set") else (r.get("message") or r.get("status"))}
                    _forget_view()
                    if r.get("status") in ("open", "closed"):
                        _beat(True, "%s · sell %s CE / %s PE%s" % (r["status"], r.get("ce_strike"), r.get("pe_strike"),
                                                                  (" · P&L ₹%s" % r.get("net")) if r.get("status") == "closed" else ""))
                    elif n.time() >= dt.time(9, 40):
                        _beat(False, r.get("message") or r.get("status"))
                elif st == "open" and n.time() < dt.time(15, 1):
                    with _lock:
                        check_sl(n.date(), n)                  # every 2 minutes: stop loss reached?
            if angel.configured() and not _state["bt_running"] and _daily_due(n):
                daily(n)
        except Exception as e:
            print(f"[SD2] {e}")
            _beat(False, str(e)[:120])
        time.sleep(120)


def ensure_started():
    if _state["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="sd2").start()
