"""Paper Trading: pending orders — limit (buy/sell at your price), stop-loss and target.

Kinds of pending order (kept in the account under "pending"):

  LIMIT   enter at your price. BUY fills when the price falls to the limit or below, SELL
          when it rises to the limit or above; fills at the limit (or better, if the price
          jumped past it). A day order: cancelled at the close if not filled. It can carry a
          stop-loss and target, which are placed automatically once it fills.
  SL      stop-loss on an open position. When the last price crosses the trigger the
          position is closed at the market (like a broker's SL-M), so a gap can fill worse
          than the trigger.
  TARGET  take-profit on an open position: closes it at the target price (or better).
  GROUP   for an F&O / commodity strategy: exits every leg when the strategy's open P&L
          falls to −₹X (stop-loss) or reaches +₹Y (target).

A stop-loss and target on the same position are linked: when one fills the other is
cancelled (OCO). Exits are cancelled automatically when the position is closed some other
way (manual exit, 3:20 PM intraday square-off, expiry). Pending orders are checked every
few seconds while the market is open, and again whenever the account is viewed.
No funds are reserved for a pending limit order; they are checked when it fills.
"""
import datetime as dt
import threading
import time
import uuid

import paper as P
from paper import PaperError

KINDS = ("LIMIT", "SL", "TARGET", "GROUP")
MAX_OPEN = 50
CHECK_EVERY = 5            # seconds between checks while a market is open
_watch = {"keys": set(), "started": False, "scanned": False}
_guard = threading.Lock()


def _now():
    return P.now_ist()


def _stamp():
    return _now().strftime("%d %b %Y %H:%M:%S")


def _f(v, what):
    try:
        x = float(str(v).replace(",", "").strip())
    except (TypeError, ValueError):
        raise PaperError("%s must be a number." % what)
    if x <= 0:
        raise PaperError("%s must be more than 0." % what)
    return round(x, 2)


def _watch_key(acc):
    watch(acc["email"], acc["seg"])


def watch(email, seg):
    with _guard:
        _watch["keys"].add(P._key(email, seg))
    ensure_started()


def open_orders(acc):
    return [o for o in acc.get("pending") or [] if o["status"] == "open"]


def _finish(acc, o, status, note=None, **extra):
    o.update(status=status, closed=_stamp(), **extra)
    if note:
        o["note"] = note
    keep = [x for x in acc["pending"] if x["status"] == "open"]
    done = [x for x in acc["pending"] if x["status"] != "open"][-30:]
    acc["pending"] = keep + done


def _cancel_ids(acc, ids, why):
    for x in acc.get("pending") or []:
        if x["id"] in ids and x["status"] == "open":
            _finish(acc, x, "cancelled", why)


def _new(acc, **kw):
    if len(open_orders(acc)) >= MAX_OPEN:
        raise PaperError("You can have at most %d pending orders. Cancel some first." % MAX_OPEN)
    o = {"id": uuid.uuid4().hex[:10], "status": "open", "created": _stamp(), "day": _now().date().isoformat(),
         "seg": acc["seg"]}
    o.update(kw)
    acc.setdefault("pending", []).append(o)
    return o


# ── prices ─────────────────────────────────────────────────────────────────

def _ltp_eq(symbols):
    q = P.eq_quotes(sorted(set(symbols))) if symbols else {}
    return {s: v for s, v in q.items() if v and v.get("ltp")}


def _ltp_fo(seg, tokens):
    q = P.fo_quotes(sorted(set(str(t) for t in tokens)), seg) if tokens else {}
    return {t: v for t, v in q.items() if v and v.get("ltp")}


# ── creating orders ────────────────────────────────────────────────────────

def _pos_for(acc, key):
    p = acc["positions"].get(key)
    if not p or not p.get("qty"):
        raise PaperError("That position is no longer open.")
    return p


def set_exits(email, seg, key, sl=None, target=None, qty=None, name=""):
    """Stop-loss and/or target for one open position (replaces any existing ones for it).
    qty: shares (equity) or lots (F&O / commodity); default the whole position."""
    seg = seg if seg in P.SEGS else "EQ"
    sl = _f(sl, "Stop-loss") if sl not in (None, "", 0, "0") else None
    target = _f(target, "Target") if target not in (None, "", 0, "0") else None
    with P._lock(P._key(email, seg)):
        acc = P.load(email, seg, name)
        P.sweep(acc)
        p = _pos_for(acc, key)
        long = p["qty"] > 0
        unit = 1 if seg == "EQ" else p["lot"]
        have = abs(p["qty"]) // unit
        try:
            n = have if qty in (None, "", 0, "0") else int(qty)
        except (TypeError, ValueError):
            raise PaperError("Quantity must be a whole number.")
        if n < 1 or n > have:
            raise PaperError("You can set this for 1 to %d %s." % (have, "shares" if seg == "EQ" else "lots"))
        old = [o["id"] for o in open_orders(acc) if o.get("key") == key and o["kind"] in ("SL", "TARGET")]
        _cancel_ids(acc, old, "replaced")
        if not sl and not target:
            P.save(acc)
            return []
        if seg == "EQ":
            ltp = (_ltp_eq([p["symbol"]]).get(p["symbol"]) or {}).get("ltp")
            label = p["symbol"]
        else:
            ltp = (_ltp_fo(seg, [p["token"]]).get(p["token"]) or {}).get("ltp")
            label = p["tsym"]
        if ltp:
            if sl and (sl >= ltp if long else sl <= ltp):
                raise PaperError("For a %s position the stop-loss must be %s the current price (%s)."
                                 % ("bought" if long else "sold", "below" if long else "above", "{:,.2f}".format(ltp)))
            if target and (target <= ltp if long else target >= ltp):
                raise PaperError("For a %s position the target must be %s the current price (%s)."
                                 % ("bought" if long else "sold", "above" if long else "below", "{:,.2f}".format(ltp)))
        side = "SELL" if long else "BUY"
        base = dict(key=key, side=side, qty=n * unit, lots=(n if seg != "EQ" else None), label=label,
                    symbol=p.get("symbol"), product=p.get("product"), token=p.get("token"), tsym=p.get("tsym"))
        made = []
        if sl:
            made.append(_new(acc, kind="SL", trigger=sl, **base))
        if target:
            made.append(_new(acc, kind="TARGET", price=target, **base))
        if len(made) == 2:
            made[0]["oco"], made[1]["oco"] = made[1]["id"], made[0]["id"]
        P.save(acc)
        _watch_key(acc)
        return made


def set_group_exit(email, seg, group, sl_loss=None, target_profit=None, name=""):
    """Exit a whole strategy when its open P&L reaches −sl_loss or +target_profit (₹)."""
    if seg not in P.DERIV:
        raise PaperError("Strategy exits are for F&O and commodity strategies.")
    sl_loss = _f(sl_loss, "Stop-loss amount") if sl_loss not in (None, "", 0, "0") else None
    target_profit = _f(target_profit, "Target amount") if target_profit not in (None, "", 0, "0") else None
    with P._lock(P._key(email, seg)):
        acc = P.load(email, seg, name)
        legs = [p for p in acc["positions"].values() if p.get("strategy") == group and p["qty"]]
        if not legs:
            raise PaperError("That strategy is no longer open.")
        _cancel_ids(acc, [o["id"] for o in open_orders(acc) if o["kind"] == "GROUP" and o.get("group") == group], "replaced")
        made = []
        if sl_loss or target_profit:
            made.append(_new(acc, kind="GROUP", group=group, label=legs[0].get("strategy_name") or "Strategy",
                             sl_loss=sl_loss, target_profit=target_profit))
        P.save(acc)
        _watch_key(acc)
        return made


def check_levels(side, ref, sl=None, target=None, what="the current price"):
    """For an entry on `side` at about `ref`: a stop-loss must be on the losing side, a target on the winning side."""
    buy = (side or "").upper() == "BUY"
    sl = _f(sl, "Stop-loss") if sl not in (None, "", 0, "0") else None
    target = _f(target, "Target") if target not in (None, "", 0, "0") else None
    if ref:
        r = "{:,.2f}".format(ref)
        if sl and (sl >= ref if buy else sl <= ref):
            raise PaperError("For a %s the stop-loss must be %s %s (%s)." % ("buy" if buy else "sell", "below" if buy else "above", what, r))
        if target and (target <= ref if buy else target >= ref):
            raise PaperError("For a %s the target must be %s %s (%s)." % ("buy" if buy else "sell", "above" if buy else "below", what, r))
    return sl, target


def attach_after_market(email, seg, key, side, sl=None, target=None, name=""):
    """After a market entry: put a stop-loss / target on the resulting position (the whole of it)."""
    if not sl and not target:
        return None
    acc = P.load(email, seg, name)
    p = acc["positions"].get(key)
    if not p or not p.get("qty") or (p["qty"] > 0) != (side == "BUY"):
        return "The order was filled, but it closed or reduced a position, so no stop-loss/target was added."
    try:
        set_exits(email, seg, key, sl=sl, target=target, name=name)
    except PaperError as e:
        return "The order was filled, but the stop-loss/target wasn't set: %s" % e
    return None


def place_limit(email, seg, price, name="", symbol=None, side=None, qty=None, product=None, token=None, lots=None,
                sl=None, target=None):
    """A limit entry order. Fills now if the price is already at or better than the limit."""
    seg = seg if seg in P.SEGS else "EQ"
    price = _f(price, "Limit price")
    side = (side or "").upper()
    if side not in ("BUY", "SELL"):
        raise PaperError("Choose BUY or SELL.")
    sl, target = check_levels(side, price, sl, target, "your limit price")
    if seg == "EQ":
        symbol, product = (symbol or "").upper().strip(), (product or "CNC").upper()
        try:
            qty = int(qty)
        except (TypeError, ValueError):
            raise PaperError("Quantity must be a whole number of shares.")
        if qty < 1 or product not in ("CNC", "MIS"):
            raise PaperError("Bad order.")
        q = _ltp_eq([symbol]).get(symbol)
        if not q:
            raise PaperError("No live price for %s right now. Check the symbol (NSE code, e.g. HINDZINC)." % symbol)
        spec = dict(symbol=symbol, product=product, qty=qty, label=symbol)
    else:
        und, c = P.angel.contract(token, exch=P.EXCH[seg])
        if not c:
            raise PaperError("Unknown contract; refresh the prices.")
        try:
            lots = int(lots)
        except (TypeError, ValueError):
            raise PaperError("Lots must be a whole number.")
        if lots < 1:
            raise PaperError("At least 1 lot.")
        q = _ltp_fo(seg, [c[0]]).get(c[0])
        if not q:
            raise PaperError("No live price for %s right now." % c[1])
        spec = dict(token=c[0], tsym=c[1], lots=lots, qty=lots * c[5], label=c[1])
    P._check_hours(seg)
    now_px = P._fill_price(q, side)
    marketable = now_px and (now_px <= price if side == "BUY" else now_px >= price)
    with P._lock(P._key(email, seg)):
        acc = P.load(email, seg, name)
        o = _new(acc, kind="LIMIT", side=side, price=price, attach={"sl": sl, "target": target}, **spec)
        P.save(acc)
        _watch_key(acc)
    if marketable:
        process(email, seg, name=name)
        acc = P.load(email, seg, name)
        o = next((x for x in acc.get("pending") or [] if x["id"] == o["id"]), o)
    return o


def cancel(email, seg, oid, name=""):
    with P._lock(P._key(email, seg)):
        acc = P.load(email, seg, name)
        o = next((x for x in open_orders(acc) if x["id"] == oid), None)
        if not o:
            raise PaperError("That order is no longer pending.")
        _finish(acc, o, "cancelled", "cancelled by you")
        P.save(acc)
        return o


# ── the engine ─────────────────────────────────────────────────────────────

def _triggered(o, ltp):
    long_exit = o["side"] == "SELL"          # exits of a bought position sell
    if o["kind"] == "SL":
        return ltp <= o["trigger"] if long_exit else ltp >= o["trigger"]
    if o["kind"] in ("TARGET", "LIMIT"):
        return ltp >= o["price"] if o["side"] == "SELL" else ltp <= o["price"]
    return False


def _group_pnl(acc, group, ltp):
    tot, n = 0.0, 0
    for p in acc["positions"].values():
        if p.get("strategy") == group and p["qty"]:
            px = ltp.get(p["token"])
            if px is None:
                return None, 0
            tot += p["qty"] * (px - p["avg"])
            n += 1
    return tot, n


def process(email, seg, name="", n=None):
    """Check one account's pending orders against live prices and fill what has triggered."""
    n = n or _now()
    key = P._key(email, seg)
    with P._lock(key):
        acc = P.load(email, seg, name)
        pend = open_orders(acc)
        if not pend:
            with _guard:
                _watch["keys"].discard(key)
            return 0
        today = n.date().isoformat()
        changed = 0
        # 1. housekeeping: day limits after the close, exits whose position has gone
        is_open = P.market_open(n, seg)
        past_close = n.time() >= P.close_time(seg, n.date())
        for o in pend:
            if o["kind"] == "LIMIT":
                if o["day"] < today or past_close:
                    _finish(acc, o, "cancelled", "not filled by the close (day order)")
                    changed += 1
                elif seg == "EQ" and o.get("product") == "MIS" and n.time() >= P.MIS_SQUAREOFF:
                    _finish(acc, o, "cancelled", "intraday orders close at 3:20 PM")
                    changed += 1
            elif o["kind"] in ("SL", "TARGET"):
                p = acc["positions"].get(o["key"])
                if not p or not p.get("qty") or (p["qty"] > 0) != (o["side"] == "SELL"):
                    _finish(acc, o, "cancelled", "position already closed")
                    changed += 1
            elif o["kind"] == "GROUP":
                if not any(p.get("strategy") == o["group"] and p["qty"] for p in acc["positions"].values()):
                    _finish(acc, o, "cancelled", "strategy already closed")
                    changed += 1
        if changed:
            P.save(acc)
        pend = open_orders(acc)
        if not pend or not is_open:
            return changed
        # 2. prices
        try:
            if seg == "EQ":
                q = _ltp_eq([o["symbol"] for o in pend])
                ltp = {s: v["ltp"] for s, v in q.items()}
                quote = q
            else:
                toks = [o["token"] for o in pend if o.get("token")]
                toks += [p["token"] for o in pend if o["kind"] == "GROUP"
                         for p in acc["positions"].values() if p.get("strategy") == o["group"]]
                q = _ltp_fo(seg, toks)
                ltp = {t: v["ltp"] for t, v in q.items()}
                quote = q
        except Exception as e:
            print(f"[Paper orders] prices for {key}: {e}")
            return changed
        # 3. what has triggered (stop-losses first)
        hits = []
        for o in sorted(pend, key=lambda x: {"SL": 0, "GROUP": 1, "TARGET": 2, "LIMIT": 3}[x["kind"]]):
            if o["kind"] == "GROUP":
                pnl, legs = _group_pnl(acc, o["group"], ltp)
                if pnl is None:
                    continue
                if (o.get("sl_loss") and pnl <= -o["sl_loss"]) or (o.get("target_profit") and pnl >= o["target_profit"]):
                    hits.append((o, pnl))
                continue
            px = ltp.get(o["symbol"] if seg == "EQ" else o["token"])
            if px is not None and _triggered(o, px):
                hits.append((o, px))
        done = set()
        for o, px in hits:
            if o["id"] in done:
                continue
            acc = P.load(email, seg, name)
            live = next((x for x in open_orders(acc) if x["id"] == o["id"]), None)
            if not live:
                continue                      # cancelled by its OCO partner a moment ago
            try:
                fill, what = _execute(email, seg, live, px, quote.get(live.get("symbol") if seg == "EQ" else live.get("token")), name)
                acc = P.load(email, seg, name)
                live = next((x for x in open_orders(acc) if x["id"] == o["id"]), None)
                if live:
                    _finish(acc, live, "filled", what, fill_price=_fill_px(fill),
                            filled_at=_stamp(), order_id=(fill or {}).get("id"))
                    _notify(email, live, what)
                    if live.get("oco"):
                        _cancel_ids(acc, [live["oco"]], "the other side (%s) filled" % ("stop-loss" if live["kind"] == "SL" else "target"))
                        done.add(live["oco"])
                    a = live.get("attach") or {}
                    if live["kind"] == "LIMIT" and (a.get("sl") or a.get("target")):
                        P.save(acc)
                        _attach_after_fill(email, seg, live, name)
                        acc = P.load(email, seg, name)
                    P.save(acc)
                changed += 1
            except PaperError as e:
                acc = P.load(email, seg, name)
                live = next((x for x in open_orders(acc) if x["id"] == o["id"]), None)
                if live:
                    _finish(acc, live, "rejected", str(e)[:200])
                    P.save(acc)
                changed += 1
            except Exception as e:
                print(f"[Paper orders] fill {o['id']} for {key}: {e}")
        return changed


def _fill_px(rec):
    if not rec:
        return None
    if rec.get("price") is not None:
        return rec["price"]
    legs = rec.get("legs") or []
    return legs[0].get("price") if len(legs) == 1 else None


def _notify(email, o, what):
    """Private Telegram message when an admin's own stop-loss / target / limit order fills."""
    try:
        import sys
        app = sys.modules.get("app")
        admins = getattr(app, "ADMIN_EMAILS", set()) if app else set()
        if email.lower() not in {a.lower() for a in admins}:
            return
        import telegram_push as tg
        tg.admin("📝 Paper Trading: %s %s — %s" % (tg.esc(o.get("label") or ""), o.get("kind", ""), tg.esc(what)))
    except Exception:
        pass


def _execute(email, seg, o, px, q, name):
    """Fill one triggered order. Returns (order record, description)."""
    if o["kind"] == "GROUP":
        how = "stop-loss" if o.get("sl_loss") and px <= -o["sl_loss"] else "target"
        rec, _ = P.close_fo(email, strategy=o["group"], name=name, seg=seg)
        rec_note = "Strategy %s hit at open P&L ₹%s" % (how, "{:,.0f}".format(px))
        _tag(email, seg, rec["id"], rec_note, name)
        return rec, rec_note
    acc = P.load(email, seg, name)
    if o["kind"] in ("SL", "TARGET"):
        p = acc["positions"].get(o["key"])
        if not p or not p.get("qty"):
            raise PaperError("position already closed")
        unit = 1 if seg == "EQ" else p["lot"]
        qty = min(o["qty"], abs(p["qty"]))
        qty -= qty % unit
        if qty <= 0:
            raise PaperError("position already closed")
    else:
        qty = o["qty"]
    if o["kind"] == "SL":
        fill_px = None                                               # at the market, like SL-M
        note = "Stop-loss hit (trigger %s)" % "{:,.2f}".format(o["trigger"])
    else:
        mkt = P._fill_price(q, o["side"]) if q else px
        better = (min if o["side"] == "BUY" else max)(o["price"], mkt or o["price"])
        fill_px = better
        note = ("Target reached (%s)" if o["kind"] == "TARGET" else "Limit order filled (limit %s)") % "{:,.2f}".format(o["price"])
    if seg == "EQ":
        rec, _ = P.place_equity(email, o["symbol"], o["side"], qty, o["product"], name, price=fill_px, note=note)
    else:
        lot_size = acc["positions"][o["key"]]["lot"] if o["kind"] != "LIMIT" else o["qty"] // o["lots"]
        rec, _ = P.place_fo(email, [{"token": o["token"], "side": o["side"], "lots": max(1, qty // lot_size), "price": fill_px}],
                            name=name, seg=seg, note=note)
    return rec, note


def _tag(email, seg, oid, note, name):
    acc = P.load(email, seg, name)
    for o in acc["orders"]:
        if o.get("id") == oid:
            o["note"] = note
    P.save(acc)


def _attach_after_fill(email, seg, o, name):
    a = o.get("attach") or {}
    key = "%s|%s" % (o["symbol"], o["product"]) if seg == "EQ" else o["token"]
    try:
        set_exits(email, seg, key, sl=a.get("sl"), target=a.get("target"),
                  qty=o["qty"] if seg == "EQ" else o.get("lots"), name=name)
    except PaperError as e:
        acc = P.load(email, seg, name)
        for x in acc.get("pending") or []:
            if x["id"] == o["id"]:
                x["note"] = (x.get("note") or "") + " · couldn't place the stop-loss/target: " + str(e)[:120]
        P.save(acc)


# ── background watcher ─────────────────────────────────────────────────────

def _scan_all():
    for k in P._db().paper_keys("paper:"):
        parts = k.split(":")
        if len(parts) != 3:
            continue
        acc = P._db().paper_get(k)
        if acc and open_orders(acc):
            with _guard:
                _watch["keys"].add(k)
    _watch["scanned"] = True


def _loop():
    time.sleep(20)
    try:
        _scan_all()
    except Exception as e:
        print(f"[Paper orders] scan: {e}")
    last_idle = 0.0
    while True:
        n = _now()
        with _guard:
            keys = list(_watch["keys"])
        idle_due = time.time() - last_idle >= 300          # off-hours: tidy up (expire day orders) every 5 min
        if idle_due:
            last_idle = time.time()
        errs = []
        for k in keys:
            _, email, seg = k.split(":")
            if not P.market_open(n, seg) and not idle_due:
                continue
            try:
                process(email, seg, n=n)
            except Exception as e:
                errs.append(str(e)[:100])
                print(f"[Paper orders] {k}: {e}")
        try:
            import jobs
            if P.market_open(n, "EQ"):
                jobs.beat("paper_orders", not errs, errs[0] if errs else "%d accounts watched" % len(keys))
        except Exception:
            pass
        time.sleep(CHECK_EVERY)


def ensure_started():
    import os
    if _watch["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _watch["started"] = True
    threading.Thread(target=_loop, daemon=True, name="paper-orders").start()


def view(acc):
    """Pending orders for the account page: open ones and the recent finished ones."""
    pend = acc.get("pending") or []
    return {"open": [o for o in pend if o["status"] == "open"],
            "recent": list(reversed([o for o in pend if o["status"] != "open"]))[:15]}
