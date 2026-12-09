"""Paper Trading: fake money, real prices.

Every signed-in user gets two practice accounts:
  EQ  Rs 5,00,000  stocks: Delivery (CNC: buy with cash, sell what you hold) and
                   Intraday (MIS: long or short, 20% margin = 5x like Angel One,
                   squared off automatically at 3:20 PM)
  FO  Rs 10,00,000 index and stock options and futures (NRML), single legs or whole
                   strategies (straddle, strangle, iron condor, spreads) as one basket.
                   Margin for selling and futures is asked from Angel One's margin
                   calculator for the WHOLE portfolio after the trade (span + exposure,
                   hedge benefit included), the same way a broker blocks it. If Angel's
                   calculator can't be reached, an estimate is used and labelled.

Prices: Angel One live quotes; a buy fills at the best ask and a sell at the best bid
(last price if the book is empty). Charges: Angel One brokerage + STT + exchange + SEBI +
stamp + GST at 2026 rates. Expired contracts settle at intrinsic value (options) / the spot
close (futures). When an account runs low the user can ask for a fresh start; an admin
approves it. Nothing here touches a real broker account.
"""
import datetime as dt
import math
import os
import threading
import time
import uuid

import angel

CAPITAL = {"EQ": 500000.0, "FO": 1000000.0, "MCX": 1000000.0}
SEGS = tuple(CAPITAL)
DERIV = ("FO", "MCX")                        # segments traded with contracts (lots, margin, expiry)
EXCH = {"FO": "NFO", "MCX": "MCX"}
SEG_LABEL = {"EQ": "Equity", "FO": "F&O", "MCX": "Commodity"}
MCX_OPEN = dt.time(9, 0)
MCX_HOLIDAY_OPEN = dt.time(17, 0)            # on most NSE holidays MCX still has its evening session
MIS_MARGIN = 0.20
MIS_SQUAREOFF = dt.time(15, 20)
OPEN, CLOSE = dt.time(9, 15), dt.time(15, 30)
REFILL_BELOW = 0.10           # a fresh start can be requested when available funds < 10% of capital
MAX_ORDERS = 400
MARGIN_TTL = 60               # seconds before an account's blocked margin is recomputed on view
REQ_KEY = "paper_requests"
IST = angel.IST

_locks, _locks_guard = {}, threading.Lock()


class PaperError(ValueError):
    pass


def now_ist():
    return dt.datetime.now(IST).replace(tzinfo=None)


def _lock(key):
    with _locks_guard:
        return _locks.setdefault(key, threading.RLock())


def _key(email, seg):
    return "paper:%s:%s" % (email.lower(), seg)


def is_trading_day(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def mcx_close(d):
    """MCX closes at 11:55 PM while the US is on winter time (Nov–Mar) and 11:30 PM otherwise."""
    try:
        from zoneinfo import ZoneInfo
        noon = dt.datetime(d.year, d.month, d.day, 12, tzinfo=ZoneInfo("America/New_York"))
        summer = bool(noon.dst())
    except Exception:
        summer = 3 <= d.month <= 10
    return dt.time(23, 30) if summer else dt.time(23, 55)


def close_time(seg, d):
    return mcx_close(d) if seg == "MCX" else CLOSE


def market_open(n=None, seg="EQ"):
    n = n or now_ist()
    if seg == "MCX":
        if n.weekday() >= 5:
            return False
        start = MCX_OPEN if is_trading_day(n.date()) else MCX_HOLIDAY_OPEN
        return start <= n.time() < mcx_close(n.date())
    return is_trading_day(n.date()) and OPEN <= n.time() < CLOSE


def _check_hours(seg="EQ"):
    if os.environ.get("PAPER_ALLOW_OFFHOURS") == "1":
        return
    if not market_open(seg=seg):
        if seg == "MCX":
            raise PaperError("MCX is closed. Commodity orders can be placed 9:00 AM – %s on weekdays."
                             % mcx_close(now_ist().date()).strftime("%-I:%M PM"))
        raise PaperError("The market is closed. Orders can be placed 9:15 AM – 3:30 PM on NSE trading days.")


# ── storage ────────────────────────────────────────────────────────────────

def _db():
    import database
    return database


def new_account(email, seg, name=""):
    return {"email": email.lower(), "name": name, "seg": seg, "capital": CAPITAL[seg], "cash": CAPITAL[seg],
            "positions": {}, "orders": [], "realized": 0.0, "charges": 0.0, "refills": 0,
            "blocked": 0.0, "blocked_at": 0, "margin_src": None,
            "created": now_ist().strftime("%d %b %Y %H:%M"), "last_sweep": None}


def load(email, seg, name=""):
    acc = _db().paper_get(_key(email, seg))
    if not acc:
        acc = new_account(email, seg, name)
        _db().paper_put(_key(email, seg), acc)
    return acc


def save(acc):
    acc["orders"] = acc["orders"][-MAX_ORDERS:]
    _db().paper_put(_key(acc["email"], acc["seg"]), acc)


# ── prices (swappable in tests) ─────────────────────────────────────────────

def eq_quotes(symbols):
    """{SYMBOL: quote} — Angel live; Yahoo as a fallback for stocks when Angel isn't connected."""
    out = {}
    if angel.configured():
        keys = {}
        for s in symbols:
            e = angel.equity(s)
            if e:
                keys[("NSE", e["token"])] = s
        if keys:
            q = angel.quotes(list(keys))
            for k, s in keys.items():
                if k in q and q[k].get("ltp"):
                    out[s] = dict(q[k], source="Angel One (live)")
        return out
    try:
        import yfinance as yf
        for s in symbols:
            fi = yf.Ticker(s + ".NS").fast_info
            px = float(fi["last_price"])
            prev = float(fi.get("previous_close") or 0) or None
            if px > 0:
                out[s] = {"ltp": px, "bid": None, "ask": None, "close": prev,
                          "chg_pct": round((px / prev - 1) * 100, 2) if prev else None, "source": "Yahoo (may lag)"}
    except Exception as e:
        print(f"[Paper] Yahoo quote failed: {e}")
    return out


def fo_quotes(tokens, seg="FO"):
    """{token: quote} for NFO / MCX contracts (Angel only)."""
    if not tokens:
        return {}
    q = angel.quotes([(EXCH[seg], str(t)) for t in tokens])
    return {k[1]: v for k, v in q.items()}


def spot_quote(und, seg="FO", expiry=None):
    """The underlying's price. Commodities have no spot on the exchange: their options are on
    the future, so the price used is the nearest future expiring on/after `expiry`."""
    if seg != "MCX":
        k = angel.spot_key(und)
        q = angel.quotes([k]).get(k) if k else None
        if q and q.get("ltp"):
            return q
    fut = angel.futures(und, exch=EXCH[seg])               # index spot missing → nearest future
    if expiry:
        fut = [c for c in fut if c[3] >= expiry] or fut
    if fut:
        f = fo_quotes([fut[0][0]], seg).get(fut[0][0])
        if f and f.get("ltp"):
            return dict(f, from_future=True, future=fut[0][1])
    return None


def margin_api(legs):
    return angel.margin(legs)["total"]


# ── charges (Angel One brokerage + statutory, 2026) ────────────────────────

# Angel One's published rate card (angelone.in/exchange-transaction-charges), NSE.
# "turnover" = quantity × price; for options it is the PREMIUM turnover.
#   brokerage  Delivery / Intraday: the lower of ₹20 or 0.1% per executed order, minimum ₹5
#              Futures / Options:   ₹20 per executed order
#   STT        Delivery 0.1% buy & sell · Intraday 0.025% sell · Futures 0.05% sell · Options 0.15% sell
#              (+ 0.15% of the settlement value when a bought option expires in the money)
#   exchange   NSE transaction charges: equity 0.0030699% · futures 0.0018299% · options 0.0355299%, both sides
#   SEBI       ₹10 per crore (0.0001%) both sides        IPFT  0.0000001% both sides
#   stamp      buy side only: Delivery 0.015% · Intraday 0.003% · Futures 0.002% · Options 0.003%
#   GST        18% on brokerage + exchange + SEBI + IPFT
#   DP         ₹20 + GST per stock per day when Delivery shares are sold (CDSL + Angel), none otherwise
# Angel's first-30-days free brokerage offer for new accounts is not applied.
# MCX (commodity, non-agri) — Angel One rate card + MCX:
#   brokerage ₹20 per executed order · CTT futures 0.01% sell, options 0.05% sell (on premium)
#   MCX transaction charges futures 0.0021%, options 0.0418% (premium) · SEBI ₹10/crore
#   stamp (buy) futures 0.002%, options 0.003% · GST 18% on brokerage + transaction + SEBI · no IPFT
RATES = {
    "MCXFUT": {"stt_buy": 0.0, "stt_sell": 0.0001, "exch": 0.000021, "stamp": 0.00002, "ipft": 0.0},
    "MCXOPT": {"stt_buy": 0.0, "stt_sell": 0.0005, "exch": 0.000418, "stamp": 0.00003, "ipft": 0.0},
    "CNC": {"stt_buy": 0.001, "stt_sell": 0.001, "exch": 0.000030699, "stamp": 0.00015},
    "MIS": {"stt_buy": 0.0, "stt_sell": 0.00025, "exch": 0.000030699, "stamp": 0.00003},
    "FUT": {"stt_buy": 0.0, "stt_sell": 0.0005, "exch": 0.000018299, "stamp": 0.00002},
    "OPT": {"stt_buy": 0.0, "stt_sell": 0.0015, "exch": 0.000355299, "stamp": 0.00003},
}
SEBI_RATE, IPFT_RATE, GST_RATE = 0.000001, 0.000000001, 0.18
DP_CHARGE = 20.0
OPT_EXERCISE_STT = 0.0015
CHARGE_PARTS = ("brokerage", "stt", "exchange", "sebi", "ipft", "stamp", "gst", "dp")


def charge_breakdown(seg, product, side, qty, px, kind=None, dp=False):
    """{brokerage, stt, exchange, sebi, ipft, stamp, gst, dp, total} for one executed order."""
    t = abs(qty) * px
    buy = side == "BUY"
    if seg == "EQ":
        r = RATES["CNC" if product == "CNC" else "MIS"]
        brok = max(5.0, min(20.0, 0.001 * t))
    elif seg == "MCX":
        r = RATES["MCXFUT" if kind == "FUT" else "MCXOPT"]
        brok = 20.0
    else:
        r = RATES["FUT" if kind == "FUT" else "OPT"]
        brok = 20.0
    stt = (r["stt_buy"] if buy else r["stt_sell"]) * t                 # CTT for commodities
    exch, sebi, ipft = r["exch"] * t, SEBI_RATE * t, r.get("ipft", IPFT_RATE) * t
    stamp = r["stamp"] * t if buy else 0.0
    dpc = DP_CHARGE if (dp and seg == "EQ" and product == "CNC" and not buy) else 0.0
    gst = GST_RATE * (brok + exch + sebi + ipft + dpc)
    bd = {"brokerage": brok, "stt": stt, "exchange": exch, "sebi": sebi, "ipft": ipft, "stamp": stamp, "gst": gst, "dp": dpc}
    bd = {k: round(v, 4) for k, v in bd.items()}
    bd["total"] = round(sum(bd[k] for k in CHARGE_PARTS), 2)
    return bd


def charges(seg, product, side, qty, px, kind=None, dp=False):
    return charge_breakdown(seg, product, side, qty, px, kind, dp)["total"]


def _sum_bd(bds):
    out = {k: 0.0 for k in CHARGE_PARTS}
    for b in bds:
        for k in CHARGE_PARTS:
            out[k] += b.get(k, 0.0)
    out = {k: round(v, 2) for k, v in out.items()}
    out["total"] = round(sum(out[k] for k in CHARGE_PARTS), 2)
    return out


def _book_charges(acc, bd):
    """Add one order's charges to the account totals (overall and by component)."""
    acc["charges"] = round(acc.get("charges", 0.0) + bd["total"], 2)
    tot = acc.setdefault("charges_by", {})
    for k in CHARGE_PARTS:
        tot[k] = round(tot.get(k, 0.0) + bd.get(k, 0.0), 2)


# ── position maths ─────────────────────────────────────────────────────────

def _apply(pos, dq, px):
    """Net a signed trade of dq units at px into pos (dict with qty, avg). -> realized P&L."""
    q0, a0 = pos.get("qty", 0), pos.get("avg", 0.0)
    q1 = q0 + dq
    realized = 0.0
    if q0 and (q0 > 0) != (dq > 0):
        closing = min(abs(q0), abs(dq))
        realized = closing * (px - a0) * (1 if q0 > 0 else -1)
        if q1 == 0:
            a1 = 0.0
        elif (q1 > 0) == (q0 > 0):
            a1 = a0
        else:
            a1 = px
    else:
        a1 = (abs(q0) * a0 + abs(dq) * px) / abs(q1) if q1 else 0.0
    pos["qty"], pos["avg"] = q1, round(a1, 4)
    pos["realized"] = round(pos.get("realized", 0.0) + realized, 2)
    return realized


def _fill_price(q, side):
    if not q:
        return None
    p = q.get("ask") if side == "BUY" else q.get("bid")
    return float(p) if p and p > 0 else (float(q["ltp"]) if q.get("ltp") else None)


def _order(acc, **kw):
    o = {"id": uuid.uuid4().hex[:10], "time": now_ist().strftime("%d %b %Y %H:%M:%S")}
    o.update(kw)
    acc["orders"].append(o)
    return o


def _intr(kind, strike, s):
    return max(0.0, s - strike) if kind == "CE" else max(0.0, strike - s)


# ── equity ─────────────────────────────────────────────────────────────────

def _mis_blocked(acc):
    return round(sum(abs(p["qty"]) * p["avg"] * MIS_MARGIN for p in acc["positions"].values()
                     if p.get("product") == "MIS" and p["qty"]), 2)


def place_equity(email, symbol, side, qty, product, name="", price=None, note=None):
    """price: fill at this price instead of the live bid/ask (a limit or target order that has been reached)."""
    symbol, side, product = (symbol or "").upper().strip(), (side or "").upper(), (product or "CNC").upper()
    try:
        qty = int(qty)
    except (TypeError, ValueError):
        raise PaperError("Quantity must be a whole number of shares.")
    if qty < 1:
        raise PaperError("Quantity must be at least 1 share.")
    if side not in ("BUY", "SELL") or product not in ("CNC", "MIS"):
        raise PaperError("Bad order.")
    _check_hours()
    n = now_ist()
    if product == "MIS" and n.time() >= MIS_SQUAREOFF and os.environ.get("PAPER_ALLOW_OFFHOURS") != "1":
        raise PaperError("Intraday (MIS) orders close at 3:20 PM, when open intraday positions are squared off.")
    q = eq_quotes([symbol]).get(symbol)
    px = float(price) if price else _fill_price(q, side)
    if not px:
        raise PaperError("No live price for %s right now. Check the symbol (NSE code, e.g. HINDZINC)." % symbol)
    with _lock(_key(email, "EQ")):
        acc = load(email, "EQ", name)
        sweep(acc)
        pk = "%s|%s" % (symbol, product)
        pos = acc["positions"].get(pk) or {"key": pk, "symbol": symbol, "product": product, "qty": 0, "avg": 0.0,
                                          "realized": 0.0, "opened": n.strftime("%Y-%m-%d")}
        today = n.strftime("%Y-%m-%d")
        dp_days = acc.setdefault("dp_days", {})
        dp = product == "CNC" and side == "SELL" and dp_days.get(symbol) != today     # DP once per stock per day
        bd = charge_breakdown("EQ", product, side, qty, px, dp=dp)
        ch = bd["total"]
        dq = qty if side == "BUY" else -qty
        if product == "CNC":
            if side == "BUY":
                need = qty * px + ch
                avail = acc["cash"] - _mis_blocked(acc)
                if need > avail + 1e-6:
                    raise PaperError("Not enough funds: this needs ₹{:,.2f} (incl. ₹{:,.2f} charges) and you have ₹{:,.2f} available."
                                     .format(need, ch, max(0, avail)))
                acc["cash"] -= need
            else:
                if pos["qty"] < qty:
                    raise PaperError("You hold %d %s in Delivery. To sell shares you don't own, use Intraday (MIS)." % (pos["qty"], symbol))
                acc["cash"] += qty * px - ch
            realized = _apply(pos, dq, px)
        else:
            before = abs(pos["qty"])
            realized = _apply(pos, dq, px)
            cash_after = acc["cash"] + realized - ch
            acc["positions"][pk] = pos
            blocked_after = _mis_blocked(acc)
            if abs(pos["qty"]) > before and cash_after - blocked_after < -1e-6:
                acc["positions"] = load(email, "EQ")["positions"]          # undo
                raise PaperError("Not enough margin: intraday needs 20% of the value (₹{:,.2f}); you'd be short by ₹{:,.2f}."
                                 .format(abs(pos["qty"]) * px * MIS_MARGIN, blocked_after - cash_after))
            acc["cash"] = cash_after
        acc["realized"] = round(acc["realized"] + realized, 2)
        _book_charges(acc, bd)
        if dp:
            dp_days[symbol] = today
            acc["dp_days"] = {k: v for k, v in dp_days.items() if v == today}
        acc["cash"] = round(acc["cash"], 2)
        if pos["qty"]:
            acc["positions"][pk] = pos
        else:
            acc["positions"].pop(pk, None)
        o = _order(acc, seg="EQ", symbol=symbol, side=side, qty=qty, price=round(px, 2), product=product,
                   charges=ch, charges_detail=bd, realized=round(realized, 2), source=(q or {}).get("source"))
        if note:
            o["note"] = note
        save(acc)
        return o, acc


def convert_equity(email, symbol, qty=None, to="CNC", name=""):
    """Convert an open Intraday (MIS) position to Delivery (CNC), fully or partly, like a
    broker's "convert position". Same day, until the 3:20 PM intraday square-off.

      • Intraday BUY → Delivery: the shares move to your holdings at your buy price; the full
        value is now paid from cash (instead of 20% margin). Needs enough available cash.
      • Intraday SELL (short) → Delivery: only if you hold the shares in Delivery; it becomes
        a sale of those shares at your short price (P&L booked against your holding's cost).

    Charges are re-worked as a delivery trade: the difference (delivery STT 0.1% and stamp
    duty instead of the intraday rates, DP charge on a delivery sale) is charged now."""
    symbol, to = (symbol or "").upper().strip(), (to or "CNC").upper()
    if to != "CNC":
        raise PaperError("Only Intraday → Delivery conversion is available.")
    _check_hours()
    n = now_ist()
    if n.time() >= MIS_SQUAREOFF and os.environ.get("PAPER_ALLOW_OFFHOURS") != "1":
        raise PaperError("Intraday positions can be converted until 3:20 PM (after that they are squared off).")
    with _lock(_key(email, "EQ")):
        acc = load(email, "EQ", name)
        sweep(acc)
        mk, ck = "%s|MIS" % symbol, "%s|CNC" % symbol
        mis = acc["positions"].get(mk)
        if not mis or not mis["qty"]:
            raise PaperError("No open intraday position in %s." % symbol)
        have = abs(mis["qty"])
        try:
            k = have if qty in (None, "", 0, "0") else int(qty)
        except (TypeError, ValueError):
            raise PaperError("Quantity must be a whole number of shares.")
        if k < 1 or k > have:
            raise PaperError("You can convert 1 to %d shares of %s." % (have, symbol))
        px = mis["avg"]
        long = mis["qty"] > 0
        today = n.strftime("%Y-%m-%d")
        cnc = acc["positions"].get(ck) or {"key": ck, "symbol": symbol, "product": "CNC", "qty": 0, "avg": 0.0,
                                           "realized": 0.0, "opened": today}
        side = "BUY" if long else "SELL"
        dp_days = acc.setdefault("dp_days", {})
        dp = (not long) and dp_days.get(symbol) != today
        full = charge_breakdown("EQ", "CNC", side, k, px, dp=dp)
        paid = charge_breakdown("EQ", "MIS", side, k, px)
        bd = {kk: round(max(0.0, full[kk] - paid[kk]), 2) for kk in CHARGE_PARTS}
        bd["total"] = round(sum(bd[kk] for kk in CHARGE_PARTS), 2)
        realized = 0.0
        if long:
            blocked_after = _mis_blocked(acc) - k * px * MIS_MARGIN
            need = k * px + bd["total"]
            if acc["cash"] - need - blocked_after < -1e-6:
                raise PaperError("Not enough funds to take delivery: it needs ₹{:,.2f} (value ₹{:,.2f} + ₹{:,.2f} extra delivery charges); "
                                 "you have ₹{:,.2f} available. Try converting fewer shares."
                                 .format(need, k * px, bd["total"], max(0.0, acc["cash"] - blocked_after)))
            acc["cash"] -= need
            mis["qty"] -= k
            _apply(cnc, k, px)
        else:
            if cnc["qty"] < k:
                raise PaperError("A short intraday position can only become a delivery sale of shares you hold. "
                                 "You hold %d %s in Delivery." % (max(0, cnc["qty"]), symbol))
            realized = _apply(cnc, -k, px)
            mis["qty"] += k
            acc["cash"] += k * px - bd["total"]
            acc["realized"] = round(acc["realized"] + realized, 2)
            if dp:
                dp_days[symbol] = today
        _book_charges(acc, bd)
        for key, p in ((mk, mis), (ck, cnc)):
            if p["qty"]:
                acc["positions"][key] = p
            else:
                acc["positions"].pop(key, None)
        acc["cash"] = round(acc["cash"], 2)
        o = _order(acc, seg="EQ", symbol=symbol, side="CONVERT", qty=k, price=round(px, 2), product="CNC",
                   from_product="MIS", direction=side, charges=bd["total"], charges_detail=bd, realized=round(realized, 2),
                   note=("moved to holdings at your intraday buy price" if long
                         else "sold from your holdings at your intraday short price")
                        + ("; charges = the extra for delivery" if bd["total"] else ""))
        if long and mk not in acc["positions"]:
            # the whole intraday position became delivery: its stop-loss / target follow it
            for x in acc.get("pending") or []:
                if x["status"] == "open" and x.get("key") == mk:
                    x.update(key=ck, product="CNC")
        save(acc)
        return o, acc


# ── F&O ────────────────────────────────────────────────────────────────────

def _fo_pos(contract_tuple, und, seg="FO"):
    tok, tsym, kind, exp, strike, lot, tick, cls = contract_tuple
    return {"key": tok, "token": tok, "tsym": tsym, "und": und, "kind": kind, "expiry": exp, "strike": strike,
            "lot": lot, "cls": cls, "exch": EXCH[seg], "qty": 0, "avg": 0.0, "realized": 0.0}


def _approx_margin(positions, spots):
    """Fallback SPAN-like estimate per underlying+expiry: the worst loss at expiry over a
    ±scan range (12% index / 20% stock) using the legs' payoffs, plus 2% / 3.5% exposure on
    short notional. Defined-risk strategies come out near their max loss, like a broker."""
    groups = {}
    for p in positions:
        if p["qty"]:
            groups.setdefault((p["und"], p["expiry"]), []).append(p)
    total = 0.0
    for (und, exp), legs in groups.items():
        s = spots.get(und)
        if not s:
            continue
        cls = legs[0]["cls"]
        rng, expo = {"IDX": (0.12, 0.02), "COM": (0.10, 0.03)}.get(cls, (0.20, 0.035))
        shorts = [p for p in legs if p["qty"] < 0 or p["kind"] == "FUT"]
        if not shorts:
            continue
        lo, hi = s * (1 - rng), s * (1 + rng)
        grid = [lo + (hi - lo) * i / 80 for i in range(81)] + [p["strike"] for p in legs if p["strike"] and lo <= p["strike"] <= hi]
        def value(S):
            v = 0.0
            for p in legs:
                if p["kind"] == "FUT":
                    v += p["qty"] * (S - s)
                else:
                    v += p["qty"] * (_intr(p["kind"], p["strike"], S) - _intr(p["kind"], p["strike"], s))
            return v
        worst = max(0.0, -min(value(S) for S in grid))
        short_notional = sum(abs(p["qty"]) * s for p in shorts if p["qty"] < 0 or p["kind"] == "FUT")
        total += worst + expo * short_notional
    return round(total, 2)


def margin_required(positions, spots=None, ltps=None):
    """Margin blocked for the open F&O positions -> (amount, source).
    Angel's calculator on the whole basket, minus what it charges for the long options alone
    (their premium is already paid in cash), so hedges get their benefit."""
    pos = [p for p in positions if p["qty"]]
    risky = [p for p in pos if p["kind"] == "FUT" or p["qty"] < 0]
    if not risky:
        return 0.0, "none"
    ltps = ltps or {}
    legs = [{"exchange": p.get("exch") or "NFO", "token": p["token"], "qty": abs(p["qty"]), "side": "BUY" if p["qty"] > 0 else "SELL",
             "product": "CARRYFORWARD", "price": ltps.get(p["token"]) or p["avg"]} for p in pos]
    try:
        if not angel.configured():
            raise angel.AngelError("not configured")
        total = margin_api(legs)
        longs = [l for l, p in zip(legs, pos) if p["qty"] > 0 and p["kind"] != "FUT"]
        prem = margin_api(longs) if longs else 0.0
        return round(max(0.0, total - prem), 2), "Angel One margin calculator"
    except Exception as e:
        print(f"[Paper] margin API unavailable, using an estimate: {e}")
        return _approx_margin(pos, spots or {}), "estimate (Angel's calculator unavailable)"


def _resolve_legs(legs, seg="FO"):
    out = []
    for l in legs or []:
        und, c = angel.contract(l.get("token"), exch=EXCH[seg])
        if not c:
            raise PaperError("Unknown contract %s; refresh the %s." % (l.get("token"), "commodity prices" if seg == "MCX" else "option chain"))
        side = (l.get("side") or "").upper()
        try:
            lots = int(l.get("lots"))
        except (TypeError, ValueError):
            raise PaperError("Lots must be a whole number.")
        if side not in ("BUY", "SELL") or lots < 1:
            raise PaperError("Each leg needs BUY or SELL and at least 1 lot.")
        if c[3] < now_ist().date().isoformat():
            raise PaperError("%s has expired." % c[1])
        out.append({"und": und, "c": c, "side": side, "lots": lots, "qty": lots * c[5], "price": l.get("price")})
    if not out:
        raise PaperError("No legs to trade.")
    if len(out) > 8:
        raise PaperError("A basket can have at most 8 legs.")
    return out


def fo_marks(acc, extra_tokens=()):
    """Quotes for all open positions (+extra tokens) and the spots of their underlyings."""
    seg = acc["seg"]
    toks = [p["token"] for p in acc["positions"].values()] + [str(t) for t in extra_tokens]
    q = fo_quotes(list(dict.fromkeys(toks)), seg)
    spots = {}
    for und in {p["und"] for p in acc["positions"].values()}:
        sq = spot_quote(und, seg)
        if sq:
            spots[und] = sq["ltp"]
    return q, spots


def _fo_numbers(positions, ltp):
    short_liab = long_val = fut_mtm = unreal = 0.0
    for p in positions:
        if not p["qty"]:
            continue
        px = ltp.get(p["token"], p.get("last") or p["avg"])
        if p["kind"] == "FUT":
            fut_mtm += p["qty"] * (px - p["avg"])
        elif p["qty"] > 0:
            long_val += p["qty"] * px
        else:
            short_liab += -p["qty"] * px
        unreal += p["qty"] * (px - p["avg"])
    return short_liab, long_val, fut_mtm, unreal


def place_fo(email, legs, strategy=None, name="", seg="FO", note=None):
    seg = seg if seg in DERIV else "FO"
    _check_hours(seg)
    rl = _resolve_legs(legs, seg)
    with _lock(_key(email, seg)):
        acc = load(email, seg, name)
        sweep(acc)
        q, spots = fo_marks(acc, [l["c"][0] for l in rl])
        for l in rl:
            if l["und"] not in spots:
                sq = spot_quote(l["und"], seg)
                if sq:
                    spots[l["und"]] = sq["ltp"]
        positions = {k: dict(v) for k, v in acc["positions"].items()}
        cash, realized_tot, ch_tot, fills, reduce_only, bds = acc["cash"], 0.0, 0.0, [], True, []
        gid = uuid.uuid4().hex[:8] if len(rl) > 1 or strategy else None
        for l in rl:
            c = l["c"]
            px = float(l["price"]) if l.get("price") else _fill_price(q.get(c[0]), l["side"])
            if not px:
                raise PaperError("No live price for %s right now; try again in a moment." % c[1])
            pos = positions.get(c[0]) or _fo_pos(c, l["und"], seg)
            before = pos["qty"]
            dq = l["qty"] if l["side"] == "BUY" else -l["qty"]
            if not before or (before > 0) == (dq > 0) or abs(dq) > abs(before):
                reduce_only = False
            r = _apply(pos, dq, px)
            bd = charge_breakdown(seg, "NRML", l["side"], l["qty"], px, c[2])
            ch = bd["total"]
            bds.append(bd)
            if c[2] == "FUT":
                cash += r - ch
            else:
                cash += (l["qty"] * px if l["side"] == "SELL" else -l["qty"] * px) - ch
            pos["last"] = px
            if gid and not pos.get("strategy"):
                pos["strategy"], pos["strategy_name"] = gid, strategy or "Basket"
            positions[c[0]] = pos
            realized_tot += r
            ch_tot += ch
            fills.append({"token": c[0], "tsym": c[1], "side": l["side"], "lots": l["lots"], "qty": l["qty"],
                          "price": round(px, 2), "charges": ch, "charges_detail": bd, "realized": round(r, 2)})
        open_pos = [p for p in positions.values() if p["qty"]]
        ltp = {t: (v.get("ltp") or 0) for t, v in q.items()}
        blocked, src = margin_required(open_pos, spots, ltp)
        short_liab, long_val, fut_mtm, _ = _fo_numbers(open_pos, ltp)
        available = cash - short_liab + fut_mtm - blocked
        if available < -1e-6 and not reduce_only:
            raise PaperError("Not enough margin: after this trade the account would need ₹{:,.0f} margin ({}) and be short by ₹{:,.0f}."
                             .format(blocked, src, -available))
        acc["positions"] = {p["key"]: p for p in open_pos}
        acc["cash"] = round(cash, 2)
        acc["realized"] = round(acc["realized"] + realized_tot, 2)
        tot_bd = _sum_bd(bds)
        _book_charges(acc, tot_bd)
        acc["blocked"], acc["blocked_at"], acc["margin_src"] = blocked, time.time(), src
        o = _order(acc, seg=seg, strategy=strategy, group=gid, legs=fills, charges=tot_bd["total"], charges_detail=tot_bd,
                   realized=round(realized_tot, 2), margin_after=blocked, margin_src=src)
        if note:
            o["note"] = note
        save(acc)
        return o, acc


def close_fo(email, keys=None, strategy=None, name="", seg="FO"):
    """Square off positions (by token keys, or every leg of a strategy group)."""
    seg = seg if seg in DERIV else "FO"
    acc = load(email, seg, name)
    pos = [p for p in acc["positions"].values() if (keys and p["key"] in keys) or (strategy and p.get("strategy") == strategy)]
    if not pos:
        raise PaperError("Nothing to close.")
    legs = [{"token": p["token"], "side": "SELL" if p["qty"] > 0 else "BUY", "lots": abs(p["qty"]) // p["lot"]} for p in pos]
    return place_fo(email, legs, strategy=("Exit: " + pos[0].get("strategy_name", "")) if strategy else None, name=name, seg=seg)


# ── settlement: intraday square-off + expiry ───────────────────────────────

def sweep(acc, n=None):
    """Square off old/late intraday positions and settle expired contracts. Mutates acc."""
    n = n or now_ist()
    changed = False
    if acc["seg"] == "EQ":
        due = [p for p in acc["positions"].values() if p.get("product") == "MIS" and p["qty"] and
               (p.get("opened", "") < n.date().isoformat() or n.time() >= MIS_SQUAREOFF)]
        if due:
            q = eq_quotes([p["symbol"] for p in due])
            for p in due:
                px = (q.get(p["symbol"]) or {}).get("ltp") or p.get("last") or p["avg"]
                side = "SELL" if p["qty"] > 0 else "BUY"
                qty = abs(p["qty"])
                bd = charge_breakdown("EQ", "MIS", side, qty, px)
                ch = bd["total"]
                r = _apply(p, -p["qty"], px)
                acc["cash"] = round(acc["cash"] + r - ch, 2)
                acc["realized"] = round(acc["realized"] + r, 2)
                _book_charges(acc, bd)
                acc["positions"].pop(p["key"], None)
                _order(acc, seg="EQ", symbol=p["symbol"], side=side, qty=qty, price=round(px, 2), product="MIS",
                       charges=ch, charges_detail=bd, realized=round(r, 2), note="Auto square-off (intraday, 3:20 PM)")
                changed = True
    else:
        seg = acc["seg"]
        today = n.date().isoformat()
        cl = close_time(seg, n.date())
        due = [p for p in acc["positions"].values() if p["expiry"] < today or (p["expiry"] == today and n.time() >= cl)]
        if due:
            spots, own = {}, {}
            if seg == "MCX":
                # a commodity future settles at its own last price; an option on its underlying future
                try:
                    own = {t: v["ltp"] for t, v in fo_quotes([p["token"] for p in due], seg).items() if v.get("ltp")}
                except Exception:
                    own = {}
            for und, exp in {(p["und"], p["expiry"]) for p in due}:
                try:
                    sq = spot_quote(und, seg, exp if seg == "MCX" else None)
                    if sq:
                        spots[und] = sq["ltp"]
                except Exception:
                    pass
            for p in due:
                s = own.get(p["token"]) if (seg == "MCX" and p["kind"] == "FUT") else spots.get(p["und"])
                if s is None:
                    if p["expiry"] == today:
                        continue                                  # try again when a price is available
                    s = p.get("last_spot")
                if s is None:
                    val = p.get("last") or 0.0
                else:
                    val = s if p["kind"] == "FUT" else _intr(p["kind"], p["strike"], s)
                q0 = p["qty"]
                r = _apply(p, -q0, val)
                # STT on exercise: a bought option that expires in the money pays 0.15% of its settlement value
                bd = {k: 0.0 for k in CHARGE_PARTS}
                if seg != "MCX" and p["kind"] != "FUT" and q0 > 0 and val > 0:
                    bd["stt"] = round(OPT_EXERCISE_STT * q0 * val, 2)
                bd["total"] = round(bd["stt"], 2)
                # futures: the profit or loss is paid; options: a long receives qty × value, a short pays it
                acc["cash"] = round(acc["cash"] + (r if p["kind"] == "FUT" else q0 * val) - bd["total"], 2)
                acc["realized"] = round(acc["realized"] + r, 2)
                _book_charges(acc, bd)
                acc["positions"].pop(p["key"], None)
                _order(acc, seg=seg, legs=[{"token": p["token"], "tsym": p["tsym"], "side": "EXPIRY", "qty": 0,
                                            "price": round(val, 2), "realized": round(r, 2)}],
                       charges=bd["total"], charges_detail=bd, realized=round(r, 2),
                       note="Expiry settlement at %s" % (
                           ("intrinsic value vs the underlying future" if seg == "MCX" else "intrinsic value" + (" (STT on exercise 0.15%)" if bd["stt"] else ""))
                           if p["kind"] != "FUT" else ("last traded price" if seg == "MCX" else "spot close")))
                changed = True
            if changed:
                acc["blocked_at"] = 0
    acc["last_sweep"] = n.strftime("%Y-%m-%d %H:%M")
    return changed


# ── summaries ──────────────────────────────────────────────────────────────

def summary(email, seg, name=""):
    with _lock(_key(email, seg)):
        acc = load(email, seg, name)
        if sweep(acc):
            save(acc)
        if any(o.get("status") == "open" for o in acc.get("pending") or []):
            import paper_orders
            try:
                if paper_orders.process(email, seg, name):
                    acc = load(email, seg, name)
            except Exception as e:
                print(f"[Paper] pending orders for {email}/{seg}: {e}")
            paper_orders.watch(email, seg)
        if seg == "EQ":
            return _eq_summary(acc)
        return _fo_summary(acc)          # F&O and commodities


def _eq_summary(acc):
    syms = sorted({p["symbol"] for p in acc["positions"].values()})
    q = eq_quotes(syms) if syms else {}
    rows, hold_val, hold_cost, mis_unreal, day = [], 0.0, 0.0, 0.0, 0.0
    for p in acc["positions"].values():
        qq = q.get(p["symbol"]) or {}
        ltp = qq.get("ltp") or p.get("last") or p["avg"]
        pnl = p["qty"] * (ltp - p["avg"])
        if qq.get("ltp"):
            p["last"] = ltp
        if p["product"] == "CNC":
            hold_val += p["qty"] * ltp
            hold_cost += p["qty"] * p["avg"]
            if qq.get("close"):
                day += p["qty"] * (ltp - qq["close"])
        else:
            mis_unreal += pnl
        rows.append({"key": p["key"], "symbol": p["symbol"], "product": p["product"], "qty": p["qty"], "avg": round(p["avg"], 2),
                     "ltp": round(ltp, 2), "value": round(p["qty"] * ltp, 2), "pnl": round(pnl, 2),
                     "pnl_pct": round((ltp / p["avg"] - 1) * 100 * (1 if p["qty"] > 0 else -1), 2) if p["avg"] else None,
                     "chg_pct": qq.get("chg_pct"), "live": bool(qq.get("ltp")), "source": qq.get("source")})
    rows.sort(key=lambda r: (r["product"], r["symbol"]))
    blocked = _mis_blocked(acc)
    available = acc["cash"] - blocked + min(0.0, mis_unreal)
    value = acc["cash"] + hold_val + mis_unreal
    return _common(acc, {"positions": rows, "holdings_value": round(hold_val, 2), "invested": round(hold_cost, 2),
                         "mis_unrealized": round(mis_unreal, 2), "day_pnl": round(day, 2), "blocked": blocked,
                         "available": round(available, 2), "account_value": round(value, 2)})


def _fo_summary(acc):
    pos = list(acc["positions"].values())
    q, spots = fo_marks(acc) if pos else ({}, {})
    ltp = {t: (v.get("ltp") or 0) for t, v in q.items()}
    for p in pos:
        if ltp.get(p["token"]):
            p["last"] = ltp[p["token"]]
        if spots.get(p["und"]):
            p["last_spot"] = spots[p["und"]]
    if pos and time.time() - (acc.get("blocked_at") or 0) > MARGIN_TTL:
        acc["blocked"], acc["margin_src"] = margin_required(pos, spots, ltp)
        acc["blocked_at"] = time.time()
        save(acc)
    elif not pos:
        acc["blocked"] = 0.0
    short_liab, long_val, fut_mtm, unreal = _fo_numbers(pos, ltp)
    rows = []
    for p in pos:
        px = ltp.get(p["token"]) or p.get("last") or p["avg"]
        qq = q.get(p["token"]) or {}
        rows.append({"key": p["key"], "tsym": p["tsym"], "und": p["und"], "kind": p["kind"], "expiry": p["expiry"],
                     "strike": p["strike"], "lot": p["lot"], "lots": p["qty"] // p["lot"] if p["lot"] else None,
                     "qty": p["qty"], "avg": round(p["avg"], 2), "ltp": round(px, 2), "pnl": round(p["qty"] * (px - p["avg"]), 2),
                     "chg_pct": qq.get("chg_pct"), "live": bool(qq.get("ltp")), "strategy": p.get("strategy"),
                     "strategy_name": p.get("strategy_name"), "spot": spots.get(p["und"])})
    rows.sort(key=lambda r: (r["strategy"] or "~", r["und"], r["expiry"], r["kind"], r["strike"] or 0))
    blocked = acc.get("blocked") or 0.0
    value = acc["cash"] + long_val - short_liab + fut_mtm
    available = acc["cash"] - short_liab + fut_mtm - blocked
    return _common(acc, {"positions": rows, "blocked": round(blocked, 2), "margin_src": acc.get("margin_src"),
                         "unrealized": round(unreal, 2), "long_value": round(long_val, 2), "short_liability": round(short_liab, 2),
                         "available": round(available, 2), "account_value": round(value, 2)})


def _common(acc, d):
    pend = [r for r in requests_list() if r["email"] == acc["email"] and r["seg"] == acc["seg"] and r["status"] == "pending"]
    d.update({"seg": acc["seg"], "capital": acc["capital"], "cash": round(acc["cash"], 2), "realized": acc["realized"],
              "charges": acc["charges"], "charges_by": acc.get("charges_by") or {}, "refills": acc["refills"], "created": acc["created"],
              "total_pnl": round(d["account_value"] - acc["capital"], 2),
              "orders": list(reversed(acc["orders"][-60:])), "market_open": market_open(seg=acc["seg"]),
              "pending": _pending_view(acc),
              "close_time": close_time(acc["seg"], now_ist().date()).strftime("%-I:%M %p"),
              "can_request": d["available"] < acc["capital"] * REFILL_BELOW and not pend,
              "pending_request": pend[0] if pend else None, "refill_below": acc["capital"] * REFILL_BELOW})
    return d


def _pending_view(acc):
    import paper_orders
    return paper_orders.view(acc)


# ── admin: who is using Paper Trading, and how they're doing ────────────────

def _is_trade(o):
    return bool(o.get("legs") or o.get("side") or o.get("fills")) and "Fresh start" not in (o.get("note") or "")


def users_overview():
    """One row per user: which segments they trade (Equity / F&O / both) and the P&L of each,
    at current prices. Quotes for everyone's open positions are fetched in one batch per
    segment. Read-only: nothing is saved, swept or charged."""
    accs = []
    for k in _db().paper_keys("paper:"):
        parts = k.split(":")
        if len(parts) == 3 and parts[2] in SEGS:
            a = _db().paper_get(k)
            if a:
                accs.append(a)
    eq_syms = sorted({p["symbol"] for a in accs if a["seg"] == "EQ" for p in a["positions"].values()})
    der_toks = {sg: sorted({str(p["token"]) for a in accs if a["seg"] == sg for p in a["positions"].values()}) for sg in DERIV}
    eq_q, der_q, live = {}, {}, True
    try:
        eq_q = eq_quotes(eq_syms) if eq_syms else {}
    except Exception as e:
        print(f"[Paper] overview EQ quotes: {e}")
        live = False
    for sg in DERIV:
        try:
            der_q[sg] = fo_quotes(der_toks[sg], sg) if der_toks[sg] else {}
        except Exception as e:
            print(f"[Paper] overview {sg} quotes: {e}")
            der_q[sg] = {}
            live = False

    users = {}
    for a in accs:
        pos = [p for p in a["positions"].values() if p.get("qty")]
        if a["seg"] == "EQ":
            hold_val = mis_unreal = unreal = 0.0
            for p in pos:
                ltp = (eq_q.get(p["symbol"]) or {}).get("ltp") or p.get("last") or p["avg"]
                pnl = p["qty"] * (ltp - p["avg"])
                unreal += pnl
                if p["product"] == "CNC":
                    hold_val += p["qty"] * ltp
                else:
                    mis_unreal += pnl
            value = a["cash"] + hold_val + mis_unreal
        else:
            ltp = {t: (v.get("ltp") or 0) for t, v in der_q[a["seg"]].items() if v.get("ltp")}
            short_liab, long_val, fut_mtm, unreal = _fo_numbers(pos, ltp)
            value = a["cash"] + long_val - short_liab + fut_mtm
        trades = [o for o in a.get("orders") or [] if _is_trade(o)]
        u = users.setdefault(a["email"], {"email": a["email"], "name": a.get("name") or "", "seg": {}})
        u["name"] = u["name"] or a.get("name") or ""
        u["seg"][a["seg"]] = {
            "capital": a["capital"], "account_value": round(value, 2), "pnl": round(value - a["capital"], 2),
            "pnl_pct": round((value / a["capital"] - 1) * 100, 2) if a["capital"] else None,
            "realized": round(a.get("realized") or 0.0, 2), "unrealized": round(unreal, 2),
            "charges": round(a.get("charges") or 0.0, 2), "open_positions": len(pos), "trades": len(trades),
            "last_trade": trades[-1]["time"] if trades else None, "refills": a.get("refills") or 0,
            "started": a.get("created"), "active": bool(trades or pos)}
    out = []
    for u in users.values():
        act = [s for s in SEGS if (u["seg"].get(s) or {}).get("active")]
        u["using_segs"] = act
        u["using"] = ("All three" if len(act) == 3 else " + ".join(SEG_LABEL[s] for s in act)) if act else "Not traded yet"
        u["total_pnl"] = round(sum(x["pnl"] for x in u["seg"].values()), 2)
        lt = [x["last_trade"] for x in u["seg"].values() if x["last_trade"]]
        u["last_trade"] = max(lt, key=lambda t: dt.datetime.strptime(t, "%d %b %Y %H:%M:%S")) if lt else None
        out.append(u)
    out.sort(key=lambda u: (u["using"] == "Not traded yet",
                            -(dt.datetime.strptime(u["last_trade"], "%d %b %Y %H:%M:%S").timestamp() if u["last_trade"] else 0)))
    tot = {s: round(sum((u["seg"].get(s) or {}).get("pnl", 0) for u in out), 2) for s in SEGS}
    return {"users": out, "count": len(out),
            "trading": sum(1 for u in out if u["using"] != "Not traded yet"),
            "by_seg": {s: sum(1 for u in out if s in u["using_segs"]) for s in SEGS},
            "by_use": {"Not traded yet": sum(1 for u in out if u["using"] == "Not traded yet"),
                       "More than one": sum(1 for u in out if len(u["using_segs"]) > 1)},
            "total_pnl": tot, "live": live and angel.configured(),
            "as_of": now_ist().strftime("%d %b %Y %H:%M:%S")}


# ── access: Paper Trading is by approval (admins always have it) ────────────

ACCESS_KEY = "paper_access"
# Approval switch. Off for now: every signed-in user can use Paper Trading. The approval
# code below stays in place; to require approval again set PAPER_APPROVAL=1 in Azure settings.
APPROVAL_REQUIRED = os.environ.get("PAPER_APPROVAL", "0").strip() == "1"


def _access_doc():
    return _db().paper_get(ACCESS_KEY) or {"users": {}}


def access_status(email, is_admin=False):
    """'admin' | 'approved' | 'pending' | 'rejected' | 'revoked' | 'none'."""
    if is_admin:
        return "admin"
    if not APPROVAL_REQUIRED:
        return "approved"
    return (_access_doc()["users"].get((email or "").lower()) or {}).get("status", "none")


def has_access(email, is_admin=False):
    return access_status(email, is_admin) in ("admin", "approved")


def access_info(email, is_admin=False):
    u = _access_doc()["users"].get((email or "").lower()) or {}
    return {"status": access_status(email, is_admin), "required": APPROVAL_REQUIRED, "requested_at": u.get("requested_at"),
            "decided_at": u.get("decided_at"), "note": u.get("note")}


def request_access(email, name="", note=""):
    email = (email or "").lower()
    doc = _access_doc()
    cur = doc["users"].get(email) or {}
    if cur.get("status") == "approved":
        raise PaperError("You already have access.")
    if cur.get("status") == "pending":
        raise PaperError("Your request is already waiting for approval.")
    doc["users"][email] = {"status": "pending", "name": name, "requested_at": now_ist().strftime("%d %b %Y %H:%M"),
                           "requested_iso": now_ist().isoformat(),
                           "note": (note or "")[:300], "history": (cur.get("history") or [])[-10:] + ([cur["status"]] if cur.get("status") else [])}
    _db().paper_put(ACCESS_KEY, doc)
    return doc["users"][email]


def set_access(email, action, admin_email):
    """action: approve | reject | revoke."""
    email = (email or "").lower()
    doc = _access_doc()
    u = doc["users"].get(email)
    if not u:
        raise PaperError("No such user in the access list.")
    status = {"approve": "approved", "reject": "rejected", "revoke": "revoked"}.get(action)
    if not status:
        raise PaperError("Unknown action.")
    if action in ("approve", "reject") and u["status"] != "pending" and not (action == "approve" and u["status"] in ("revoked", "rejected")):
        raise PaperError("This request was already %s." % u["status"])
    if action == "revoke" and u["status"] != "approved":
        raise PaperError("Only approved users can be revoked.")
    u.update(status=status, decided_by=admin_email, decided_at=now_ist().strftime("%d %b %Y %H:%M"))
    _db().paper_put(ACCESS_KEY, doc)
    return u


def access_list():
    """Everyone who asked, newest first, with whether they already have practice accounts."""
    keys = set(_db().paper_keys("paper:"))
    out = []
    for email, u in _access_doc()["users"].items():
        out.append(dict({k: v for k, v in u.items() if k != "history"}, email=email,
                        has_accounts=any(("paper:%s:%s" % (email, s)) in keys for s in SEGS)))
    out.sort(key=lambda r: r.get("requested_iso") or "", reverse=True)        # newest first…
    out.sort(key=lambda r: r["status"] != "pending")                          # …with pending ones on top
    return out


# ── fresh-start requests (admin approves) ──────────────────────────────────

def requests_list():
    doc = _db().paper_get(REQ_KEY) or {"items": []}
    return doc["items"]


def request_refill(email, seg, name=""):
    s = summary(email, seg, name)
    if s["pending_request"]:
        raise PaperError("You already have a request waiting for approval.")
    if not s["can_request"]:
        raise PaperError("You can ask for a fresh start once your available funds fall below ₹{:,.0f}.".format(s["refill_below"]))
    doc = _db().paper_get(REQ_KEY) or {"items": []}
    item = {"id": uuid.uuid4().hex[:10], "email": email.lower(), "name": name, "seg": seg,
            "at": now_ist().strftime("%d %b %Y %H:%M"), "status": "pending",
            "account_value": s["account_value"], "available": s["available"], "refills_so_far": s["refills"]}
    doc["items"].append(item)
    doc["items"] = doc["items"][-500:]
    _db().paper_put(REQ_KEY, doc)
    return item


def decide(req_id, approve, admin_email):
    doc = _db().paper_get(REQ_KEY) or {"items": []}
    item = next((r for r in doc["items"] if r["id"] == req_id), None)
    if not item:
        raise PaperError("Request not found.")
    if item["status"] != "pending":
        raise PaperError("This request was already %s." % item["status"])
    item.update(status="approved" if approve else "rejected", decided_by=admin_email,
                decided_at=now_ist().strftime("%d %b %Y %H:%M"))
    if approve:
        reset(item["email"], item["seg"], admin_email)
    _db().paper_put(REQ_KEY, doc)
    return item


def reset(email, seg, by):
    """Fresh start: open positions are closed at the last price (no charges), cash back to full capital."""
    with _lock(_key(email, seg)):
        acc = load(email, seg)
        closed = len(acc["positions"])
        acc["positions"] = {}
        acc["cash"] = CAPITAL[seg]
        acc["capital"] = CAPITAL[seg]
        acc["blocked"] = 0.0
        acc["refills"] = acc.get("refills", 0) + 1
        acc["realized"], acc["charges"], acc["charges_by"] = 0.0, 0.0, {}
        _order(acc, seg=seg, note="Fresh start approved by admin: ₹{:,.0f} (refill #{}, {} open position(s) closed)".format(
            CAPITAL[seg], acc["refills"], closed), charges=0.0, realized=0.0)
        save(acc)
        return acc


# ── option chain + strategies ───────────────────────────────────────────────

def chain(und, expiry=None, n=12, seg="FO"):
    seg = seg if seg in DERIV else "FO"
    ex = EXCH[seg]
    und = und.upper()
    exps = angel.expiries(und, exch=ex)
    futs = angel.futures(und, exch=ex)
    if not exps and not futs:
        raise PaperError("No %s contracts for %s." % ("MCX" if seg == "MCX" else "F&O", und))
    expiry = expiry if expiry in exps else (exps[0] if exps else None)
    cons = angel.chain_contracts(und, expiry, exch=ex) if expiry else {}
    strikes = sorted(cons)
    sq = spot_quote(und, seg, expiry)
    spot = sq["ltp"] if sq else None
    if exps and not strikes:
        raise PaperError("No strikes for %s %s." % (und, expiry))
    atm = (min(strikes, key=lambda k: abs(k - spot)) if spot else strikes[len(strikes) // 2]) if strikes else None
    i = strikes.index(atm) if strikes else 0
    pick = strikes[max(0, i - n): i + n + 1]
    toks = [cons[k][t][0] for k in pick for t in ("CE", "PE") if t in cons[k]]
    fut_list = futs[:3]
    q = fo_quotes(toks + [c[0] for c in fut_list], seg)
    rows = []
    for k in pick:
        row = {"strike": k, "atm": k == atm}
        for t in ("CE", "PE"):
            c = cons[k].get(t)
            if c:
                qq = q.get(c[0]) or {}
                row[t] = {"token": c[0], "tsym": c[1], "lot": c[5], "ltp": qq.get("ltp"), "chg": qq.get("chg"),
                          "chg_pct": qq.get("chg_pct"), "oi": qq.get("oi"), "bid": qq.get("bid"), "ask": qq.get("ask"),
                          "volume": qq.get("volume")}
        rows.append(row)
    fut = futs
    fq = q.get(fut[0][0]) if fut else None
    lot = next((c[5] for k in pick for c in cons[k].values()), None) or (fut[0][5] if fut else None)
    return {"seg": seg, "und": und, "expiry": expiry, "expiries": exps, "spot": spot, "spot_chg_pct": (sq or {}).get("chg_pct"),
            "spot_from_future": bool((sq or {}).get("from_future")), "spot_future": (sq or {}).get("future"),
            "atm": atm, "lot": lot, "rows": rows,
            "future": {"token": fut[0][0], "tsym": fut[0][1], "expiry": fut[0][3], "lot": fut[0][5],
                       "ltp": (fq or {}).get("ltp"), "chg_pct": (fq or {}).get("chg_pct")} if fut else None,
            "futures": [{"token": c[0], "tsym": c[1], "expiry": c[3], "lot": c[5], "ltp": (q.get(c[0]) or {}).get("ltp"),
                         "chg_pct": (q.get(c[0]) or {}).get("chg_pct"), "bid": (q.get(c[0]) or {}).get("bid"),
                         "ask": (q.get(c[0]) or {}).get("ask"), "volume": (q.get(c[0]) or {}).get("volume"),
                         "oi": (q.get(c[0]) or {}).get("oi")} for c in fut_list],
            "at": now_ist().strftime("%H:%M:%S"), "market_open": market_open(seg=seg)}


# Strategy library. Each leg: (strike offset in strikes from ATM as f(g, w), "CE"/"PE"/"FUT", BUY/SELL,
# ratio (lots per strategy lot), expiry: 0 = the chosen expiry, 1 = the next one).
#   g = "Strikes from ATM" (how far out the OTM / sold legs sit), w = "Wing width" (gap to the next leg)
# Definitions follow the usual NSE conventions (e.g. Sensibull's strategy builder): blog.sensibull.com.
B_, S_ = "BUY", "SELL"
_Z = lambda g, w: 0
STRATEGIES = {
    # ── bullish ──
    "long_call":       ("Long call", "Bullish", "Buy an at-the-money call. Gains if the market rises; loss limited to the premium.", "", [(_Z, "CE", B_, 1, 0)]),
    "short_put":       ("Short put", "Bullish", "Sell an out-of-the-money put and keep the premium if the market stays above it.", "g", [(lambda g, w: -g, "PE", S_, 1, 0)]),
    "bull_call_spread": ("Bull call spread", "Bullish", "Buy an ATM call, sell a higher call. Cheaper than a call; profit capped.", "w", [(_Z, "CE", B_, 1, 0), (lambda g, w: w, "CE", S_, 1, 0)]),
    "bull_put_spread": ("Bull put spread", "Bullish", "Sell an ATM put, buy a lower put. Collects premium; loss capped.", "w", [(_Z, "PE", S_, 1, 0), (lambda g, w: -w, "PE", B_, 1, 0)]),
    "call_ratio_back_spread": ("Call ratio back spread", "Bullish", "Sell 1 ATM call, buy 2 higher calls. Big gains on a sharp rise.", "w", [(_Z, "CE", S_, 1, 0), (lambda g, w: w, "CE", B_, 2, 0)]),
    "long_synthetic":  ("Long synthetic future", "Bullish", "Buy an ATM call and sell an ATM put: behaves like buying the future.", "", [(_Z, "CE", B_, 1, 0), (_Z, "PE", S_, 1, 0)]),
    "range_forward":   ("Range forward", "Bullish", "Buy an OTM call funded by selling an OTM put.", "g", [(lambda g, w: g, "CE", B_, 1, 0), (lambda g, w: -g, "PE", S_, 1, 0)]),
    "bull_butterfly":  ("Bull butterfly", "Bullish", "A call butterfly placed above the market: best if it rises to the middle strike.", "gw", [(lambda g, w: g, "CE", B_, 1, 0), (lambda g, w: g + w, "CE", S_, 2, 0), (lambda g, w: g + 2 * w, "CE", B_, 1, 0)]),
    "bull_condor":     ("Bull condor", "Bullish", "A call condor placed above the market: profits in a band above the price.", "gw", [(lambda g, w: g, "CE", B_, 1, 0), (lambda g, w: g + w, "CE", S_, 1, 0), (lambda g, w: g + 2 * w, "CE", S_, 1, 0), (lambda g, w: g + 3 * w, "CE", B_, 1, 0)]),
    "long_call_calendar": ("Long calendar with calls", "Bullish", "Sell a near-expiry OTM call, buy the same strike in the next expiry.", "g", [(lambda g, w: g, "CE", S_, 1, 0), (lambda g, w: g, "CE", B_, 1, 1)]),
    "long_futures":    ("Long futures", "Bullish", "Buy the nearest future.", "", [(None, "FUT", B_, 1, 0)]),
    "protective_put":  ("Protective put (long future + put)", "Bullish", "Buy the future and an ATM put as insurance.", "", [(None, "FUT", B_, 1, 0), (_Z, "PE", B_, 1, 0)]),
    "covered_call":    ("Covered call (long future + call)", "Bullish", "Buy the future, sell an OTM call to earn premium.", "g", [(None, "FUT", B_, 1, 0), (lambda g, w: g, "CE", S_, 1, 0)]),
    # ── bearish ──
    "long_put":        ("Long put", "Bearish", "Buy an at-the-money put. Gains if the market falls; loss limited to the premium.", "", [(_Z, "PE", B_, 1, 0)]),
    "short_call":      ("Short call", "Bearish", "Sell an out-of-the-money call and keep the premium if the market stays below it.", "g", [(lambda g, w: g, "CE", S_, 1, 0)]),
    "bear_put_spread": ("Bear put spread", "Bearish", "Buy an ATM put, sell a lower put. Cheaper than a put; profit capped.", "w", [(_Z, "PE", B_, 1, 0), (lambda g, w: -w, "PE", S_, 1, 0)]),
    "bear_call_spread": ("Bear call spread", "Bearish", "Sell an ATM call, buy a higher call. Collects premium; loss capped.", "w", [(_Z, "CE", S_, 1, 0), (lambda g, w: w, "CE", B_, 1, 0)]),
    "put_ratio_back_spread": ("Put ratio back spread", "Bearish", "Sell 1 ATM put, buy 2 lower puts. Big gains on a sharp fall.", "w", [(_Z, "PE", S_, 1, 0), (lambda g, w: -w, "PE", B_, 2, 0)]),
    "short_synthetic": ("Short synthetic future", "Bearish", "Sell an ATM call and buy an ATM put: behaves like selling the future.", "", [(_Z, "CE", S_, 1, 0), (_Z, "PE", B_, 1, 0)]),
    "risk_reversal":   ("Risk reversal", "Bearish", "Buy an OTM put funded by selling an OTM call.", "g", [(lambda g, w: g, "CE", S_, 1, 0), (lambda g, w: -g, "PE", B_, 1, 0)]),
    "bear_butterfly":  ("Bear butterfly", "Bearish", "A put butterfly placed below the market: best if it falls to the middle strike.", "gw", [(lambda g, w: -g, "PE", B_, 1, 0), (lambda g, w: -g - w, "PE", S_, 2, 0), (lambda g, w: -g - 2 * w, "PE", B_, 1, 0)]),
    "bear_condor":     ("Bear condor", "Bearish", "A put condor placed below the market: profits in a band below the price.", "gw", [(lambda g, w: -g, "PE", B_, 1, 0), (lambda g, w: -g - w, "PE", S_, 1, 0), (lambda g, w: -g - 2 * w, "PE", S_, 1, 0), (lambda g, w: -g - 3 * w, "PE", B_, 1, 0)]),
    "long_put_calendar": ("Long calendar with puts", "Bearish", "Sell a near-expiry OTM put, buy the same strike in the next expiry.", "g", [(lambda g, w: -g, "PE", S_, 1, 0), (lambda g, w: -g, "PE", B_, 1, 1)]),
    "short_futures":   ("Short futures", "Bearish", "Sell the nearest future.", "", [(None, "FUT", S_, 1, 0)]),
    "protective_call": ("Protective call (short future + call)", "Bearish", "Sell the future and buy an ATM call as insurance.", "", [(None, "FUT", S_, 1, 0), (_Z, "CE", B_, 1, 0)]),
    "covered_put":     ("Covered put (short future + put)", "Bearish", "Sell the future, sell an OTM put to earn premium.", "g", [(None, "FUT", S_, 1, 0), (lambda g, w: -g, "PE", S_, 1, 0)]),
    # ── neutral (range-bound, premium selling) ──
    "short_straddle":  ("Short straddle", "Neutral", "Sell ATM call + put. Most premium; unlimited risk on a big move.", "", [(_Z, "CE", S_, 1, 0), (_Z, "PE", S_, 1, 0)]),
    "short_strangle":  ("Short strangle", "Neutral", "Sell OTM call + put. Profits if the market stays between them.", "g", [(lambda g, w: g, "CE", S_, 1, 0), (lambda g, w: -g, "PE", S_, 1, 0)]),
    "iron_condor":     ("Iron condor", "Neutral", "Short strangle with protective wings: limited profit, limited loss.", "gw", [(lambda g, w: g, "CE", S_, 1, 0), (lambda g, w: g + w, "CE", B_, 1, 0), (lambda g, w: -g, "PE", S_, 1, 0), (lambda g, w: -g - w, "PE", B_, 1, 0)]),
    "iron_butterfly":  ("Iron butterfly", "Neutral", "Short straddle with protective wings: more premium than a condor, narrower zone.", "w", [(_Z, "CE", S_, 1, 0), (_Z, "PE", S_, 1, 0), (lambda g, w: w, "CE", B_, 1, 0), (lambda g, w: -w, "PE", B_, 1, 0)]),
    "call_butterfly":  ("Long call butterfly", "Neutral", "Buy 1 lower call, sell 2 ATM calls, buy 1 higher call. Cheap; best if it pins the middle.", "w", [(lambda g, w: -w, "CE", B_, 1, 0), (_Z, "CE", S_, 2, 0), (lambda g, w: w, "CE", B_, 1, 0)]),
    "put_butterfly":   ("Long put butterfly", "Neutral", "Buy 1 higher put, sell 2 ATM puts, buy 1 lower put.", "w", [(lambda g, w: w, "PE", B_, 1, 0), (_Z, "PE", S_, 2, 0), (lambda g, w: -w, "PE", B_, 1, 0)]),
    "broken_wing_call_butterfly": ("Broken-wing call butterfly", "Neutral", "A call butterfly with a wider upper wing: little or no cost, risk on one side.", "w", [(_Z, "CE", B_, 1, 0), (lambda g, w: w, "CE", S_, 2, 0), (lambda g, w: 3 * w, "CE", B_, 1, 0)]),
    "broken_wing_put_butterfly": ("Broken-wing put butterfly", "Neutral", "A put butterfly with a wider lower wing.", "w", [(_Z, "PE", B_, 1, 0), (lambda g, w: -w, "PE", S_, 2, 0), (lambda g, w: -3 * w, "PE", B_, 1, 0)]),
    "batman":          ("Batman", "Neutral", "Call ratio spread above + put ratio spread below (two 'bat ears' of profit).", "gw", [(lambda g, w: g, "CE", B_, 1, 0), (lambda g, w: g + w, "CE", S_, 2, 0), (lambda g, w: -g, "PE", B_, 1, 0), (lambda g, w: -g - w, "PE", S_, 2, 0)]),
    "double_plateau":  ("Double plateau", "Neutral", "Bull condor above + bear condor below: two flat profit zones.", "gw", [(lambda g, w: g, "CE", B_, 1, 0), (lambda g, w: g + w, "CE", S_, 1, 0), (lambda g, w: g + 2 * w, "CE", S_, 1, 0), (lambda g, w: g + 3 * w, "CE", B_, 1, 0), (lambda g, w: -g, "PE", B_, 1, 0), (lambda g, w: -g - w, "PE", S_, 1, 0), (lambda g, w: -g - 2 * w, "PE", S_, 1, 0), (lambda g, w: -g - 3 * w, "PE", B_, 1, 0)]),
    "jade_lizard":     ("Jade lizard", "Neutral", "Sell an OTM put + a call spread above. No upside risk if the credit exceeds the spread width.", "gw", [(lambda g, w: -g, "PE", S_, 1, 0), (lambda g, w: g, "CE", S_, 1, 0), (lambda g, w: g + w, "CE", B_, 1, 0)]),
    "reverse_jade_lizard": ("Reverse jade lizard", "Neutral", "Sell an OTM call + a put spread below.", "gw", [(lambda g, w: g, "CE", S_, 1, 0), (lambda g, w: -g, "PE", S_, 1, 0), (lambda g, w: -g - w, "PE", B_, 1, 0)]),
    "call_ratio_spread": ("Call ratio spread", "Neutral", "Buy 1 ATM call, sell 2 higher calls. Profits on a mild rise; risk on a sharp one.", "w", [(_Z, "CE", B_, 1, 0), (lambda g, w: w, "CE", S_, 2, 0)]),
    "put_ratio_spread": ("Put ratio spread", "Neutral", "Buy 1 ATM put, sell 2 lower puts. Profits on a mild fall; risk on a sharp one.", "w", [(_Z, "PE", B_, 1, 0), (lambda g, w: -w, "PE", S_, 2, 0)]),
    "double_calendar": ("Double calendar", "Neutral", "Call calendar above + put calendar below: earns from the near expiry decaying faster.", "g", [(lambda g, w: g, "CE", S_, 1, 0), (lambda g, w: g, "CE", B_, 1, 1), (lambda g, w: -g, "PE", S_, 1, 0), (lambda g, w: -g, "PE", B_, 1, 1)]),
    # ── big move expected (volatility) ──
    "long_straddle":   ("Long straddle", "Big move", "Buy ATM call + put. Gains on a big move either way.", "", [(_Z, "CE", B_, 1, 0), (_Z, "PE", B_, 1, 0)]),
    "long_strangle":   ("Long strangle", "Big move", "Buy OTM call + put. Cheaper than a straddle; needs a bigger move.", "g", [(lambda g, w: g, "CE", B_, 1, 0), (lambda g, w: -g, "PE", B_, 1, 0)]),
    "reverse_iron_condor": ("Long (reverse) iron condor", "Big move", "Buy an OTM strangle, sell further wings: limited-risk bet on a breakout.", "gw", [(lambda g, w: g, "CE", B_, 1, 0), (lambda g, w: g + w, "CE", S_, 1, 0), (lambda g, w: -g, "PE", B_, 1, 0), (lambda g, w: -g - w, "PE", S_, 1, 0)]),
    "reverse_iron_butterfly": ("Long (reverse) iron butterfly", "Big move", "Buy the ATM straddle, sell wings: cheaper long straddle with capped profit.", "w", [(_Z, "CE", B_, 1, 0), (_Z, "PE", B_, 1, 0), (lambda g, w: w, "CE", S_, 1, 0), (lambda g, w: -w, "PE", S_, 1, 0)]),
    "short_call_butterfly": ("Short call butterfly", "Big move", "Sell 1 lower call, buy 2 ATM calls, sell 1 higher call.", "w", [(lambda g, w: -w, "CE", S_, 1, 0), (_Z, "CE", B_, 2, 0), (lambda g, w: w, "CE", S_, 1, 0)]),
    "short_put_butterfly": ("Short put butterfly", "Big move", "Sell 1 higher put, buy 2 ATM puts, sell 1 lower put.", "w", [(lambda g, w: w, "PE", S_, 1, 0), (_Z, "PE", B_, 2, 0), (lambda g, w: -w, "PE", S_, 1, 0)]),
    "strip":           ("Strip", "Big move", "Buy 1 ATM call + 2 ATM puts: big move expected, more likely down.", "", [(_Z, "CE", B_, 1, 0), (_Z, "PE", B_, 2, 0)]),
    "strap":           ("Strap", "Big move", "Buy 2 ATM calls + 1 ATM put: big move expected, more likely up.", "", [(_Z, "CE", B_, 2, 0), (_Z, "PE", B_, 1, 0)]),
}
TEMPLATES = {k: v[0] for k, v in STRATEGIES.items()}


def strategy_list():
    return [{"key": k, "name": v[0], "group": v[1], "about": v[2], "uses": v[3],
             "calendar": any(l[4] for l in v[4]), "futures": any(l[1] == "FUT" for l in v[4]),
             "legs": len(v[4])} for k, v in STRATEGIES.items()]


def build(und, expiry, template, lots=1, gap=2, width=2, seg="FO"):
    """Legs for a strategy: gap = strikes from ATM for the OTM legs, width = distance between legs, in strikes."""
    if template not in STRATEGIES:
        raise PaperError("Unknown strategy.")
    seg = seg if seg in DERIV else "FO"
    ex = EXCH[seg]
    und = und.upper()
    exps = angel.expiries(und, exch=ex)
    if expiry not in exps:
        expiry = exps[0] if exps else expiry
    needs_opts = any(l[1] != "FUT" for l in STRATEGIES[template][4])
    if needs_opts and not exps:
        raise PaperError("%s has no options listed; only futures can be traded." % und)
    cons = angel.chain_contracts(und, expiry, exch=ex) if exps else {}
    strikes = sorted(cons)
    sq = spot_quote(und, seg, expiry)
    if not needs_opts and sq:
        strikes = strikes or [sq["ltp"]]
    if not strikes or not sq:
        raise PaperError("No live price for %s right now." % und)
    i = strikes.index(min(strikes, key=lambda k: abs(k - sq["ltp"])))
    atm = strikes[i]
    lots, gap, width = max(1, int(lots)), max(0, int(gap)), max(1, int(width))
    spec = STRATEGIES[template][4]
    later = [e for e in exps if e > expiry]
    fut = angel.futures(und, exch=ex)
    if seg == "MCX" and expiry and fut:
        fut = [c for c in fut if c[3] >= expiry] or fut      # the option's underlying future
    legs = []
    for off, kind, side, ratio, ex in spec:
        if kind == "FUT":
            if not fut:
                raise PaperError("No futures contract listed for %s." % und)
            c = fut[0]
        else:
            if ex == 0:
                j = i + off(gap, width)
                if j < 0 or j >= len(strikes):
                    raise PaperError("A strike needed for this strategy isn't listed; try a smaller 'strikes from ATM' or wing width.")
                c = cons[strikes[j]].get(kind)
            else:
                if not later:
                    raise PaperError("This strategy needs the next expiry too, and none is listed after %s." % expiry)
                want = strikes[i + off(gap, width)] if 0 <= i + off(gap, width) < len(strikes) else atm
                nxt = angel.chain_contracts(und, later[0], exch=ex)
                if not nxt:
                    raise PaperError("No contracts listed for the next expiry.")
                k = min(nxt, key=lambda x: abs(x - want))
                c = nxt[k].get(kind)
        if not c:
            raise PaperError("A contract needed for this strategy isn't listed; try different settings.")
        legs.append({"token": c[0], "side": side, "lots": lots * ratio})
    return legs


def preview(legs, und=None, seg="FO"):
    """Live prices, net premium, broker margin for the basket on its own, and the payoff at expiry."""
    seg = seg if seg in DERIV else "FO"
    rl = _resolve_legs(legs, seg)
    q = fo_quotes([l["c"][0] for l in rl], seg)
    und = und or rl[0]["und"]
    opt_exps = sorted(l["c"][3] for l in rl if l["c"][2] != "FUT")
    sq = spot_quote(und, seg, opt_exps[0] if opt_exps else None)
    spot = sq["ltp"] if sq else None
    out, net = [], 0.0
    pos = []
    for l in rl:
        c = l["c"]
        px = _fill_price(q.get(c[0]), l["side"]) or 0.0
        sign = 1 if l["side"] == "BUY" else -1
        net += -sign * l["qty"] * px if c[2] != "FUT" else 0.0
        out.append({"token": c[0], "tsym": c[1], "kind": c[2], "strike": c[4], "expiry": c[3], "side": l["side"],
                    "lots": l["lots"], "lot": c[5], "qty": l["qty"], "price": round(px, 2),
                    "ltp": (q.get(c[0]) or {}).get("ltp")})
        p = _fo_pos(c, l["und"], seg)
        p["qty"], p["avg"] = sign * l["qty"], px
        pos.append(p)
    m, src = margin_required(pos, {und: spot} if spot else {}, {c["token"]: c["price"] for c in out})
    entry = _sum_bd([charge_breakdown(seg, "NRML", o["side"], o["qty"], o["price"], o["kind"]) for o in out])
    exit_ = _sum_bd([charge_breakdown(seg, "NRML", "SELL" if o["side"] == "BUY" else "BUY", o["qty"], o["price"], o["kind"]) for o in out])
    ch = entry["total"]
    return {"legs": out, "spot": spot, "net_premium": round(net, 2), "margin": m, "margin_src": src,
            "charges": round(ch, 2), "charges_detail": entry, "charges_exit": exit_["total"],
            "payoff": payoff(pos, spot) if spot else None}


# ── Black-Scholes, only to value a later-expiry leg at the nearer expiry (calendar spreads) ──
RATE = 0.065


def _ncdf(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def bs_price(kind, S, K, T, vol, r=RATE):
    if T <= 0 or vol <= 0:
        return _intr(kind, K, S)
    if S <= 0:
        return 0.0 if kind == "CE" else K * math.exp(-r * T)
    d1 = (math.log(S / K) + (r + vol * vol / 2) * T) / (vol * math.sqrt(T))
    d2 = d1 - vol * math.sqrt(T)
    if kind == "CE":
        return S * _ncdf(d1) - K * math.exp(-r * T) * _ncdf(d2)
    return K * math.exp(-r * T) * _ncdf(-d2) - S * _ncdf(-d1)


def implied_vol(kind, price, S, K, T, r=RATE):
    lo, hi = 0.01, 3.0
    if price <= _intr(kind, K, S) + 1e-6 or T <= 0:
        return 0.15
    for _ in range(60):
        mid = (lo + hi) / 2
        if bs_price(kind, S, K, T, mid, r) > price:
            hi = mid
        else:
            lo = mid
    return (lo + hi) / 2


def payoff(pos, spot, today=None):
    """P&L at the nearest expiry over a price range: max profit / loss (or unlimited), breakevens, curve.
    Legs expiring later (calendars) are valued with Black-Scholes at their own implied volatility."""
    today = today or now_ist().date()
    opt_exps = sorted({p["expiry"] for p in pos if p["kind"] != "FUT"})
    first = opt_exps[0] if opt_exps else None
    yrs = lambda e: max(0.0, (dt.date.fromisoformat(e) - today).days) / 365.0
    later = {}
    for p in pos:
        if p["kind"] != "FUT" and first and p["expiry"] > first:
            T_now = max(yrs(p["expiry"]), 1 / 365)
            iv = implied_vol(p["kind"], p["avg"], spot, p["strike"], T_now)
            later[id(p)] = (yrs(p["expiry"]) - yrs(first), iv)
    lo, hi = spot * 0.6, spot * 1.4
    strikes = sorted({p["strike"] for p in pos if p["strike"]})
    # prices can't go below zero, so the downside is checked all the way to 0 (a finite worst case);
    # "unlimited" can only come from the upside, where the line still slopes at the right edge
    low_tail = [spot * f for f in (0.0, 0.05, 0.1, 0.2, 0.3, 0.4, 0.5)]
    grid = sorted(set(low_tail + [lo + (hi - lo) * i / 200 for i in range(201)] + [k for k in strikes if 0 < k <= hi]))
    def pl(S):
        v = 0.0
        for p in pos:
            if p["kind"] == "FUT":
                end = S
            elif id(p) in later:
                T, iv = later[id(p)]
                end = bs_price(p["kind"], S, p["strike"], T, iv)
            else:
                end = _intr(p["kind"], p["strike"], S)
            v += p["qty"] * (end - p["avg"])
        return v
    vals = [pl(S) for S in grid]
    slope_hi = vals[-1] - vals[-2]
    tol = 1e-6 if not later else max(1.0, 1e-4 * max(abs(x) for x in vals))   # calendars flatten out slowly
    mx, mn = max(vals), min(vals)
    zero_edge = lambda v: abs(vals[0] - v) < 1e-6 and abs(vals[1] - vals[0]) > tol   # extreme reached only at price 0
    be = []
    for i in range(1, len(grid)):
        a, b = vals[i - 1], vals[i]
        if (a < 0 <= b) or (a >= 0 > b):
            x = grid[i - 1] + (grid[i] - grid[i - 1]) * (0 - a) / ((b - a) or 1)
            be.append(round(x, 2))
    # the chart zooms to where the strikes and breakevens are (the wide range is only for max profit / loss)
    pts = strikes + be + [spot]
    span = max(max(abs(x - spot) for x in pts) * 1.6, spot * 0.04)
    clo, chi = max(lo, spot - span), min(hi, spot + span)
    cg = sorted(set([clo + (chi - clo) * i / 80 for i in range(81)] + [k for k in strikes if clo <= k <= chi]))
    return {"max_profit": None if slope_hi > tol else round(mx, 2),
            "max_loss": None if slope_hi < -tol else round(mn, 2),
            "profit_at_zero": slope_hi <= tol and zero_edge(mx), "loss_at_zero": slope_hi >= -tol and zero_edge(mn),
            "breakevens": [x for x in be if x > 0], "at_spot": round(pl(spot), 2), "at_date": first,
            "calendar": bool(later), "curve": [[round(x, 2), round(pl(x), 2)] for x in cg]}


# ── background: square-off + expiry for everyone ───────────────────────────

_bg = {"started": False}


def _bg_loop():
    while True:
        try:
            n = now_ist()
            nse_window = is_trading_day(n.date()) and dt.time(15, 20) <= n.time() <= dt.time(16, 30)
            mcx_window = n.weekday() < 5 and mcx_close(n.date()) <= n.time() <= dt.time(23, 59, 59) \
                or dt.time(6, 0) <= n.time() <= dt.time(6, 10)           # catch-up for anything missed overnight
            if nse_window or mcx_window:
                for k in _db().paper_keys("paper:"):
                    parts = k.split(":")
                    if len(parts) != 3:
                        continue
                    _, email, seg = parts
                    if (seg == "MCX" and not mcx_window) or (seg != "MCX" and not nse_window):
                        continue
                    if seg == "EQ" and n.time() > dt.time(15, 45):
                        continue
                    with _lock(k):
                        acc = _db().paper_get(k)
                        if acc and acc.get("positions") and sweep(acc, n):
                            save(acc)
        except Exception as e:
            print(f"[Paper] background sweep: {e}")
        time.sleep(60)


def ensure_background():
    if _bg["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _bg["started"] = True
    threading.Thread(target=_bg_loop, daemon=True, name="paper-sweep").start()
