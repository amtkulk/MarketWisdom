"""Modified SD2: the SD2 short strangle plus intraday adjustments (paper record + 1-year estimate).

Entry exactly as SD2 (same strikes and 9:20 prices). Then, minute by minute until 3:00 PM:
  * base level = Nifty's opening price
  * Nifty closes 100+ points BELOW the base for 15 one-minute candles in a row → buy back the call and
    sell a new call 100 points lower; the base moves down 100
  * Nifty closes 100+ points ABOVE the base for 15 one-minute candles in a row → buy back the put and
    sell a new put 100 points higher; the base moves up 100
  * no limit on adjustments: every further 100 points (held 15 min) shifts again, until the stop loss
    or 3 PM; any candle back inside the level restarts the 15-minute count
  * stop loss: total loss (booked + open) of ₹1,500 per lot closes everything; no profit cap
  * everything is bought back at 3:00 PM
The plain SD2 section is not changed by this module.

Live record: real one-minute option prices from Angel One (built from the SD2 record's entry), updated
every 2 minutes and closed after 3 PM. 1-year estimate: Nifty's real minute path with option prices
calculated from India VIX (Black-76), replayed with and without the adjustments for comparison.
"""
import datetime as dt
import os
import threading
import time

STEP, SUSTAIN, MAX_ADJ = 100, 15, None          # None = no daily limit on adjustments
FIX = 1                                          # records made before the missing-price fix (22 Dec 2026) are rebuilt
RULES = 2                                        # 1 = max 2 a day (until 22 Dec 2026); 2 = no limit
SL_PER_LOT = 1500
MINUTES = ["%02d:%02d" % divmod(555 + i, 60) for i in range(375)]          # 09:15 … 15:29
IDX = {m: i for i, m in enumerate(MINUTES)}
_state = {"started": False, "bt_running": False, "bt_err": None, "bt_failed_at": 0.0, "last_try": None}
BT_RETRY = 30 * 60      # after a failed estimate, wait 30 min before trying again
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _db():
    import database
    return database


def _beat(ok, note):
    try:
        import jobs
        jobs.beat("sd2m", ok, note)
    except Exception:
        pass


# ── the rules (shared by the live record and the estimate) ────────────────

def run_day(price, spot_at, ce_k, pe_k, ce_e, pe_e, base, lot, upto="15:00", final=True, max_adj=MAX_ADJ, sl=SL_PER_LOT):
    """Replay one day minute by minute. price(strike, 'CE'|'PE', 'HH:MM') and spot_at('HH:MM') may return None.
    Returns the day's state: legs, adjustments, booked/open points, status, exit."""
    legs = {"CE": [ce_k, ce_e], "PE": [pe_k, pe_e]}
    booked, events, sells, buys = 0.0, [], [ce_e, pe_e], []
    below = above = adj = 0
    worst, last_cur, last_m, last_spot = 0.0, None, None, None
    status, exit_at, reason = "open", None, None
    for m in MINUTES:
        if m < "09:21" or m > upto:
            continue
        s = spot_at(m)
        cur = {t: price(legs[t][0], t, m) for t in legs}
        if s is None or None in cur.values():
            continue
        last_cur, last_m, last_spot = cur, m, s
        open_pts = sum(legs[t][1] - cur[t] for t in legs)
        worst = min(worst, booked + open_pts)
        if (booked + open_pts) * lot <= -sl:                      # stop loss
            booked += open_pts
            buys += [cur["CE"], cur["PE"]]
            status, exit_at, reason = "closed", m, "stop loss"
            events.append({"at": m, "nifty": round(s, 2), "action": "stop loss — bought back both legs", "ce": cur["CE"], "pe": cur["PE"]})
            break
        if max_adj is None or adj < max_adj:
            below = below + 1 if s <= base - STEP else 0
            above = above + 1 if s >= base + STEP else 0
            if below >= SUSTAIN or above >= SUSTAIN:
                t = "CE" if below >= SUSTAIN else "PE"
                old_k, old_e = legs[t]
                new_k = old_k - STEP if t == "CE" else old_k + STEP
                new_px = price(new_k, t, m)
                if new_px is not None:
                    lvl = base - STEP if t == "CE" else base + STEP
                    booked += old_e - cur[t]
                    buys.append(cur[t])
                    sells.append(new_px)
                    legs[t] = [new_k, new_px]
                    base += -STEP if t == "CE" else STEP
                    adj += 1
                    below = above = 0
                    events.append({"at": m, "nifty": round(s, 2), "leg": t, "from": old_k, "to": new_k, "bought_back": round(cur[t], 2),
                                   "sold": round(new_px, 2), "booked_pts": round(old_e - cur[t], 2), "new_base": base,
                                   "action": "Nifty held %s %s for 15 min → %s %d → %d" % ("below" if t == "CE" else "above", "{:,.0f}".format(lvl), t, old_k, new_k)})
    open_pts = 0.0
    if status == "open" and last_cur:
        open_pts = sum(legs[t][1] - last_cur[t] for t in legs)
        if final:
            booked += open_pts
            open_pts = 0.0
            buys += [last_cur["CE"], last_cur["PE"]]
            status, exit_at, reason = "closed", last_m, "3 PM"
    return {"legs": {t: {"strike": legs[t][0], "sold_at": round(legs[t][1], 2), "now": round(last_cur[t], 2) if last_cur else None} for t in legs},
            "events": events, "adjustments": adj, "booked_pts": round(booked, 2), "open_pts": round(open_pts, 2),
            "pts": round(booked + open_pts, 2), "worst_pts": round(worst, 2), "status": status, "exit_at": exit_at, "reason": reason,
            "base": base, "as_of": last_m, "nifty": last_spot, "sells": sells, "buys": buys}


def _money(r, lot):
    import sd2
    ch = sd2._charges(lot, r["sells"], r["buys"]) if r["buys"] else sd2._charges(lot, r["sells"], [])
    r.update(pnl=round(r["pts"] * lot), charges=round(ch, 2), net=round(r["pts"] * lot - ch), worst=round(r["worst_pts"] * lot))
    r.pop("sells", None)
    r.pop("buys", None)
    return r


# ── live record (real option prices) ─────────────────────────────────────

def _series(rows):
    """{HH:MM: (o,h,l,c)} → price at minute m: last close at or before m, else the first one after."""
    keys = sorted(rows)

    def at(m):
        before = [k for k in keys if k <= m]
        if before:
            return rows[before[-1]][3]
        after = [k for k in keys if k > m]
        return rows[after[0]][3] if after else None
    return at


# ── live minute prices ───────────────────────────────────────────────────
# Angel has two services: live quotes (what SD2's running P&L uses) and minute candles (history).
# The candle service has a much tighter limit; when it refuses, the day is replayed from the
# quotes recorded here once a minute (Nifty + the strikes the trade can move to).
TICK_KEY = "sd2m_ticks:"
BAND = 12                       # strikes recorded on each side: entry strike and 12 shifts of 100
CANDLE_EVERY = 600              # while quotes are being recorded, ask for candles at most every 10 min
_cc = {}                        # (exch, token, day) -> {"rows", "last", "at", "complete"}


def ticks(d):
    t, _ = _db().get_screener_results(TICK_KEY + d.isoformat())
    return t if isinstance(t, dict) else {"n": {}, "o": {}}


def record_tick(n=None):
    """Store this minute's Nifty and option prices from Angel's live quotes (one request)."""
    import angel
    n = n or now_ist()
    d = n.date()
    sk = angel.spot_key("NIFTY")
    keys, toks = [sk], {}
    rec, _ = _db().get_screener_results("sd2:" + d.isoformat())
    if isinstance(rec, dict) and rec.get("ce_strike") and rec.get("expiry"):
        chain = angel.chain_contracts("NIFTY", rec["expiry"]) or {}
        for i in range(BAND + 1):
            for k, t in ((rec["ce_strike"] - STEP * i, "CE"), (rec["pe_strike"] + STEP * i, "PE")):
                c = (chain.get(float(k)) or {}).get(t)
                if c:
                    toks[str(c[0])] = ("NFO", c[0])
        toks[str(rec["ce_token"])] = ("NFO", rec["ce_token"])
        toks[str(rec["pe_token"])] = ("NFO", rec["pe_token"])
    keys += list(toks.values())
    q = angel.quotes(keys, max_age=20)
    m = n.strftime("%H:%M")
    t = ticks(d)
    s = (q.get(sk) or {}).get("ltp")
    if s:
        t["n"][m] = s
    for tok, key in toks.items():
        v = (q.get(key) or {}).get("ltp")
        if v is not None:
            t["o"].setdefault(tok, {})[m] = v
    _db().save_screener_results(TICK_KEY + d.isoformat(), t)
    return t


def _tick_loop():
    import angel
    import sd2
    while True:
        n = now_ist()
        time.sleep(max(1.0, 55 - n.second - n.microsecond / 1e6) if n.second < 55 else 60 - n.second + 55)
        n = now_ist()
        try:
            if angel.configured() and sd2._trading(n.date()) and dt.time(9, 15) <= n.time() <= dt.time(15, 1):
                record_tick(n)
        except Exception as e:
            print(f"[SD2m] tick: {e}")


def _rows_from(vals):
    return {m: (v, v, v, v) for m, v in (vals or {}).items()}


def _candles(exch, tok, d, start, end_t, n, have_ticks):
    """Minute candles, remembered between updates so only the new minutes are asked for."""
    import sd2
    for k in [k for k in _cc if k[2] != d.isoformat()]:
        _cc.pop(k, None)
    c = _cc.setdefault((exch, str(tok), d.isoformat()), {"rows": {}, "last": None, "at": 0.0, "complete": False})
    if c["complete"]:
        return c["rows"]
    if have_ticks and c["rows"] and d == n.date() and n.time() < dt.time(15, 1) and time.time() - c["at"] < CANDLE_EVERY:
        return c["rows"]
    s = start
    if c["last"]:
        h, mi = map(int, c["last"].split(":"))
        s = max(start, (dt.datetime.combine(d, dt.time(h, mi)) - dt.timedelta(minutes=3)).time())
    rows = sd2._day_candles(exch, tok, d, start=s, end=end_t)
    c["rows"].update(rows)
    c["at"] = time.time()
    if c["rows"]:
        c["last"] = max(c["rows"])
    c["complete"] = d < n.date() or (n.time() >= dt.time(15, 2) and end_t >= dt.time(15, 1))
    return c["rows"]


def build_day(d, n=None):
    """Modified-SD2 record for trading day d from real one-minute prices (as far as the clock allows)."""
    import angel
    import sd2
    n = n or now_ist()
    key = "sd2m:" + d.isoformat()
    saved, _ = _db().get_screener_results(key)
    if _done(saved):
        return saved
    base_rec, _ = _db().get_screener_results("sd2:" + d.isoformat())
    if not (isinstance(base_rec, dict) and base_rec.get("ce_entry") and base_rec.get("pe_entry")):
        return {"day": d.isoformat(), "status": "waiting", "message": "Starts once SD2's 9:20 AM entry is recorded."}
    today = d == n.date()
    if today and n.time() < dt.time(9, 22):
        return {"day": d.isoformat(), "status": "waiting", "message": "Starts at 9:20 AM."}
    upto = min(n.time(), dt.time(15, 0)).strftime("%H:%M") if today else "15:00"
    final = (not today) or n.time() >= dt.time(15, 1)
    end_t = (dt.datetime.combine(d, dt.datetime.strptime(upto, "%H:%M").time()) + dt.timedelta(minutes=1)).time()
    sk = angel.spot_key("NIFTY")
    tk = ticks(d)
    have_ticks = bool(tk["n"])
    used_quotes, problem, missing = [False], [None], []

    def merged(exch, tok, start, tick_vals, label=None):
        """Candles where Angel gives them; this minute's recorded quote where it doesn't.
        If Angel refused and the recorded quotes don't reach the current minute, the series is
        incomplete and the day must not be finished on it (that skipped a shift on 22 Dec)."""
        failed = False
        try:
            rows = _candles(exch, tok, d, start, end_t, n, have_ticks)
        except Exception as e:
            problem[0] = str(e)[:140]
            rows, failed = {}, True
            c = _cc.get((exch, str(tok), d.isoformat()))
            if c and c["rows"]:
                rows = dict(c["rows"])          # what we already had; the rest must come from quotes
        out = _rows_from({m: v for m, v in (tick_vals or {}).items() if m <= upto})
        last = max(rows) if rows else ""
        if any(m > last for m in out):
            used_quotes[0] = True
        out = {m: v for m, v in out.items() if m > last}
        out.update(rows)
        reach = max(out) if out else ""
        lim = (dt.datetime.combine(d, dt.datetime.strptime(upto, "%H:%M").time()) - dt.timedelta(minutes=3)).strftime("%H:%M")
        if failed and reach < lim:
            missing.append(label or str(tok))
        return out
    nifty = merged(sk[0], sk[1], dt.time(9, 15), tk["n"], "Nifty")
    if not nifty:
        if problem[0]:
            raise RuntimeError(problem[0])
        return {"day": d.isoformat(), "status": "no_data", "message": "No Nifty minute prices yet."}
    chain = angel.chain_contracts("NIFTY", base_rec["expiry"]) or {}
    cache = {}

    def price(k, t, m):
        if (k, t) not in cache:
            c = (chain.get(float(k)) or {}).get(t)
            if (k, t) == (base_rec["ce_strike"], "CE"):
                tok = base_rec["ce_token"]
            elif (k, t) == (base_rec["pe_strike"], "PE"):
                tok = base_rec["pe_token"]
            else:
                tok = c[0] if c else None
            cache[(k, t)] = _series(merged("NFO", tok, dt.time(9, 20), tk["o"].get(str(tok)), "%d %s" % (k, t))) if tok else (lambda m: None)
        return cache[(k, t)](m)
    spot = _series(nifty)
    lot = base_rec.get("lot") or 65
    r = run_day(price, spot, base_rec["ce_strike"], base_rec["pe_strike"], base_rec["ce_entry"], base_rec["pe_entry"],
                base_rec["open"], lot, upto=upto, final=final)
    if missing:
        # keep the last good record; try again on the next update
        raise RuntimeError("Waiting for Angel's minute prices for %s (%s)" % (", ".join(missing), problem[0] or "not available yet"))
    r = _money(r, lot)
    r.update(day=d.isoformat(), expiry=base_rec["expiry"], open=base_rec["open"], atm=base_rec["atm"], dist=base_rec["dist"],
             entry={"ce_strike": base_rec["ce_strike"], "pe_strike": base_rec["pe_strike"], "ce": base_rec["ce_entry"], "pe": base_rec["pe_entry"],
                    "credit": base_rec["credit"]}, lot=lot, updated=n.strftime("%I:%M %p"), rules=RULES,
             from_quotes=used_quotes[0], fix=FIX)
    if r["status"] == "closed" and used_quotes[0]:
        r["note"] = "Some minutes are from live quotes (Angel's minute-candle service was busy); rebuilt from candles when it allows."
    _db().save_screener_results(key, r)
    return r


def _done(rec):
    """A closed record made under the current rules (older ones get rebuilt if their contracts still trade)."""
    return (isinstance(rec, dict) and rec.get("status") == "closed" and rec.get("rules", 1) == RULES
            and not rec.get("from_quotes") and rec.get("fix", 0) >= FIX)


def records(n=None, days=40):
    n = n or now_ist()
    out, d = [], n.date()
    for _ in range(days):
        rec, _ = _db().get_screener_results("sd2m:" + d.isoformat())
        if isinstance(rec, dict) and rec.get("day"):
            out.append(rec)
        d -= dt.timedelta(days=1)
    return out


def backfill(n=None):
    """Recent days whose SD2 record exists and whose contracts are still trading (Angel keeps their candles)."""
    import angel
    n = n or now_ist()
    exps = set(angel.expiries("NIFTY") or [])
    made = 0
    d = n.date() - dt.timedelta(days=1)
    for _ in range(10):
        rec, _ = _db().get_screener_results("sd2:" + d.isoformat())
        mine, _ = _db().get_screener_results("sd2m:" + d.isoformat())
        if isinstance(rec, dict) and rec.get("ce_entry") and rec.get("expiry") in exps and not _done(mine):
            try:
                if build_day(d, n).get("status") == "closed":
                    made += 1
            except Exception as e:
                print(f"[SD2m] backfill {d}: {e}")
        d -= dt.timedelta(days=1)
    return made


# ── 1-year estimate (Nifty minute path + VIX, Black-76) ───────────────────

def _paths(start, end):
    """{date: {"o": open, "n": [375 minute closes], "v": [75 five-minute VIX closes]}} kept in the database."""
    import angel
    import sd2
    db = _db()
    P, _ = db.get_screener_results("sd2m_paths")
    P = P if isinstance(P, dict) else {}
    sk = vk = None
    e, problem = end, None
    while e >= start:
        d = max(start, e - dt.timedelta(days=sd2.CHUNK_DAYS - 1))
        days = [x for x in (d + dt.timedelta(days=i) for i in range((e - d).days + 1)) if sd2._trading(x)]
        if any(x.isoformat() not in P for x in days):
            try:
                if sk is None:
                    sk, vk = angel.spot_key("NIFTY"), angel.vix_key()
                nifty = angel.candles(sk[0], sk[1], "ONE_MINUTE", dt.datetime.combine(d, dt.time(9, 15)), dt.datetime.combine(e, dt.time(15, 30)))
                vix = angel.candles(vk[0], vk[1], "ONE_MINUTE", dt.datetime.combine(d, dt.time(9, 15)), dt.datetime.combine(e, dt.time(15, 30)))
            except Exception as ex:
                problem = str(ex)[:160]
                break
            by, vb = {}, {}
            for r in nifty or []:
                by.setdefault(str(r[0])[:10], {})[str(r[0])[11:16]] = (float(r[1]), float(r[4]))
            for r in vix or []:
                vb.setdefault(str(r[0])[:10], {})[str(r[0])[11:16]] = float(r[4])
            for day in days:
                k = day.isoformat()
                rows, vr = by.get(k) or {}, vb.get(k) or {}
                if "09:15" not in rows or not vr:
                    continue
                n_ = [round(rows[m][1], 2) if m in rows else None for m in MINUTES]
                v_ = []
                for i in range(0, 375, 5):
                    got = [vr[m] for m in MINUTES[i:i + 5] if m in vr]
                    v_.append(round(got[-1], 2) if got else None)
                P[k] = {"o": rows["09:15"][0], "n": n_, "v": v_}
            db.save_screener_results("sd2m_paths", P)
        e = d - dt.timedelta(days=1)
    keep = (end - dt.timedelta(days=400)).isoformat()
    return {k: v for k, v in P.items() if k >= keep}, problem


def _ffill(xs):
    out, last = [], None
    for x in xs:
        last = x if x is not None else last
        out.append(last)
    first = next((x for x in xs if x is not None), None)
    return [x if x is not None else first for x in out]


def model_day(k, p, lot):
    import sd2
    d = dt.date.fromisoformat(k)
    n_, v5 = _ffill(p["n"]), _ffill(p["v"])
    if not n_ or n_[0] is None or v5[0] is None:
        return None
    vix = [v5[min(i // 5, len(v5) - 1)] for i in range(375)]
    exp = sd2.trade_expiry(d, rule=sd2.RULE_VERSION)
    k0 = sd2.atm(p["o"])
    when = lambda m: dt.datetime.combine(d, dt.datetime.strptime(m, "%H:%M").time())
    i16, i20 = IDX["09:16"], IDX["09:20"]
    straddle = sd2._price(n_[i16], k0, when("09:16"), exp, vix[i16], "CE") + sd2._price(n_[i16], k0, when("09:16"), exp, vix[i16], "PE")
    dist = sd2.distance(straddle, sd2.RULE_VERSION)
    kc, kp = k0 + dist, k0 - dist
    pc = {}

    def price(strike, t, m):
        key = (strike, t, m)
        if key not in pc:
            i = IDX[m]
            pc[key] = sd2._price(n_[i], strike, when(m), exp, vix[i], t)
        return pc[key]
    spot = lambda m: n_[IDX[m]]
    ce_e, pe_e = price(kc, "CE", "09:20"), price(kp, "PE", "09:20")
    out = {}
    for name, mx in (("adj", MAX_ADJ), ("plain", 0)):
        r = _money(run_day(price, spot, kc, kp, ce_e, pe_e, p["o"], lot, max_adj=mx), lot)
        lo, hi = min(n_[i20:IDX["15:00"] + 1]), max(n_[i20:IDX["15:00"] + 1])
        out[name] = {"day": k, "expiry": exp, "open": round(p["o"], 1), "atm": k0, "dist": dist, "ce_strike": kc, "pe_strike": kp,
                     "credit": round(ce_e + pe_e, 2), "pts": r["pts"], "pnl": r["pnl"], "net": r["net"], "worst": r["worst"],
                     "stopped": r["reason"] == "stop loss", "adjustments": r["adjustments"], "exit_at": r["exit_at"],
                     "breached": bool(hi >= kc or lo <= kp), "move_pct": round((n_[IDX["15:00"]] / p["o"] - 1) * 100, 2), "vix": vix[i16],
                     "events": [{"at": e_["at"], "leg": e_.get("leg"), "from": e_.get("from"), "to": e_.get("to")} for e_ in r["events"] if e_.get("leg")]}
    return out


def backtest(days=365, n=None):
    import sd2
    n = n or now_ist()
    end = n.date() - dt.timedelta(days=1)
    start = end - dt.timedelta(days=days)
    P, problem = _paths(start, end)
    lot = sd2._lot()
    adj, plain = [], []
    for k in sorted(P):
        if not (start.isoformat() <= k <= end.isoformat()):
            continue
        try:
            r = model_day(k, P[k], lot)
        except Exception as e:
            print(f"[SD2m] model {k}: {e}")
            r = None
        if r:
            adj.append(r["adj"])
            plain.append(r["plain"])
    if not adj:
        raise RuntimeError(problem or "No Nifty minute prices came back from Angel One.")
    s = sd2.summarize(adj)
    s["stopped"] = sum(1 for t in adj if t["stopped"])
    s["adj_days"] = sum(1 for t in adj if t["adjustments"])
    s["avg_adj"] = round(sum(t["adjustments"] for t in adj) / len(adj), 2)
    ps = sd2.summarize(plain)
    ps["stopped"] = sum(1 for t in plain if t["stopped"])
    out = {"built": n.strftime("%d %b %Y, %I:%M %p"), "lot": lot, "rules": RULES, "summary": s, "plain_summary": ps, "months": sd2.monthly(adj),
           "trades": adj, "first": adj[0]["day"], "last": adj[-1]["day"],
           "partial": ("Angel One stopped answering part-way (%s); this covers the days fetched so far." % problem) if problem else None}
    _db().save_screener_results("sd2m_backtest", out)
    return out


def get_backtest():
    d, _ = _db().get_screener_results("sd2m_backtest")
    return d if isinstance(d, dict) else None


def run_backtest_bg():
    if _state["bt_running"]:
        return False

    def go():
        _state["bt_running"], _state["bt_err"] = True, None
        try:
            b = backtest()                         # no lock: today's live record keeps updating meanwhile
            _beat(True, "estimate rebuilt · %d days" % b["summary"]["trades"])
        except Exception as e:
            _state["bt_err"] = str(e)[:200]
            _state["bt_failed_at"] = time.time()
            print(f"[SD2m] backtest: {e}")
        finally:
            _state["bt_running"] = False
    threading.Thread(target=go, daemon=True, name="sd2m-bt").start()
    return True


# ── page + schedule ───────────────────────────────────────────────────────

def view():
    n = now_ist()
    rec, _ = _db().get_screener_results("sd2m:" + n.date().isoformat())
    today = rec if isinstance(rec, dict) and rec.get("day") else None
    if not today:
        lt = _state.get("last_try") or {}
        today = {"day": n.date().isoformat(), "status": "waiting",
                 "message": (lt.get("message") if lt.get("day") == n.date().isoformat() else None) or "Starts once SD2's 9:20 AM entry is recorded; updated every 2 minutes."}
    if today.get("status") == "open" and today.get("as_of"):
        try:
            hm = min(n.time(), dt.time(15, 0))
            lag = (hm.hour * 60 + hm.minute) - (int(today["as_of"][:2]) * 60 + int(today["as_of"][3:5]))
            if lag > 6 and today.get("day") == n.date().isoformat():
                lt = _state.get("last_try") or {}
                why = lt.get("message") if lt.get("day") == today["day"] and lt.get("message") else "catching up"
                if "limiting" in why:
                    why = ("Angel One's minute-price service is refusing requests (SD2 above uses live quotes, which still work). "
                           "From now on this record also runs on live quotes recorded every minute")
                today = dict(today, stale="Prices last updated %s. %s." % (today["as_of"], why))
        except (TypeError, ValueError):
            pass
    if today.get("status") == "closed" and not _done(today):
        lt = _state.get("last_try") or {}
        why = lt.get("message") if lt.get("day") == today.get("day") and lt.get("message") else ""
        today = dict(today, stale="Being rebuilt with complete minute prices — the result below may change. " + (why or ""))
    real = [r for r in records(n) if r.get("status") == "closed"]
    import sd2
    rs = None
    if real:
        rs = sd2.summarize([dict(r, credit=(r.get("entry") or {}).get("credit", 0), breached=False) for r in reversed(real)])
        rs["adj_days"] = sum(1 for r in real if r.get("adjustments"))
    bt = get_backtest()
    if bt and bt.get("rules", 1) != RULES:
        bt = None                                  # made under the old rules: being rebuilt
    return {"now": n.strftime("%I:%M %p"), "today": today, "real": real, "real_summary": rs, "model": bt,
            "model_running": _state["bt_running"], "model_error": _state["bt_err"],
            "rules": {"step": STEP, "sustain_min": SUSTAIN, "max_adj": MAX_ADJ, "sl_per_lot": SL_PER_LOT}}


def _loop():
    time.sleep(120)
    while True:
        try:
            import angel
            import sd2
            n = now_ist()
            if angel.configured():
                d = n.date()
                if sd2._trading(d) and dt.time(9, 22) <= n.time() <= dt.time(23, 0):
                    mine, _ = _db().get_screener_results("sd2m:" + d.isoformat())
                    if not _done(mine):
                        with _lock:
                            try:
                                r = build_day(d, n)
                                _state["last_try"] = {"day": d.isoformat(), "message": r.get("message")}
                                if r.get("status") == "closed":
                                    _beat(True, "closed · %d adjustment(s) · P&L ₹%s" % (r.get("adjustments", 0), r.get("net")))
                            except Exception as e:
                                _state["last_try"] = {"day": d.isoformat(), "message": "Last try failed: %s" % str(e)[:120]}
                                raise
                b = get_backtest()
                market = sd2._trading(d) and dt.time(9, 0) <= n.time() <= dt.time(15, 35)
                if not market and not _state["bt_running"] and time.time() - _state["bt_failed_at"] > BT_RETRY and (not b or b.get("rules", 1) != RULES or (sd2._trading(d) and n.time() >= dt.time(15, 20) and b.get("last", "") < (d - dt.timedelta(days=1)).isoformat())):
                    with _lock:
                        backfill(n)
                    run_backtest_bg()
        except Exception as e:
            print(f"[SD2m] {e}")
            _beat(False, str(e)[:120])
        time.sleep(120)


def ensure_started():
    if _state["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="sd2m").start()
    threading.Thread(target=_tick_loop, daemon=True, name="sd2m-ticks").start()
