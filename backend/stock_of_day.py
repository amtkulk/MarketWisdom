"""Stock of the Day: the stocks that show up in the most scanners.

At 9:00 AM IST every day we read the latest saved results of seven scanners — Master, Small/Mid Master,
Micro Cap, Hidden Gems, Multibagger Signal, Day Trader (daily) and Day Trader (opening range) — and
count, for each stock, how many of them picked it. Stocks found by at least two scanners are ranked
by that count, then by how high the scanners ranked them, and the top 15 are kept. The list is shown
from 9 AM to 11 PM and rebuilt the next morning.

Master, Small/Mid and Micro Cap cover different company sizes, so a stock normally can't be in all
three — "found in all seven" would almost always be empty, which is why we rank by count instead.
"""
import datetime as dt
import os
import threading
import time

TOP_N = 15
MIN_HITS = 2
BUILD_AT = dt.time(9, 0)
SHOW_UNTIL = dt.time(23, 0)
STALE_DAYS = 5
STORE_KEY = "stock_of_day"
SOURCES = (                      # (storage key, label, short label)
    ("india_master", "Master Screener", "Master"),
    ("india_smallmid_master", "Small/Mid Master", "Small/Mid"),
    ("india_microcap", "Micro Cap", "Micro Cap"),
    ("india_hidden_gems", "Hidden Gems", "Gems"),
    ("india_multibagger", "Multibagger Signal", "Multibagger"),
    ("daytrader_daily", "Day Trader (daily)", "Day Trader"),
    ("daytrader_orb", "Day Trader (opening range)", "ORB"),
)
_st = {"started": False}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _clean(t):
    return str(t or "").upper().replace(".NS", "").replace(".BO", "").strip()


def _saved_date(updated_at):
    """'12 Dec 2026  08:14:03' → date (the server clock may be UTC; a few hours either way doesn't matter here)."""
    try:
        return dt.datetime.strptime(" ".join(str(updated_at).split()), "%d %b %Y %H:%M:%S").date()
    except Exception:
        return None


def _ist_time(s):
    try:
        return dt.datetime.strptime(str(s).strip(), "%d %b %Y %I:%M %p")
    except Exception:
        return None


def _usable(key, row):
    """Rows a scanner merely lists but doesn't actually rate as a pick are left out."""
    if row.get("error"):
        return False
    if key == "india_multibagger" and row.get("stage") in ("weak", "redflag", "nodata"):
        return False
    if key == "india_wyckoff" and not row.get("phase"):
        return False
    return bool(_clean(row.get("ticker") or row.get("symbol")))


def _why(key, row):
    if key == "india_multibagger":
        return row.get("stage_label") or "Multibagger signal"
    if key.startswith("daytrader"):
        labels = row.get("setup_labels") or row.get("setups") or []
        return ", ".join(str(x) for x in labels[:2]) or "setup"
    if row.get("score") is not None:
        return "score %s" % row["score"]
    return None


def build(n=None):
    """Read every scanner's latest results and make today's list."""
    from database import get_screener_results
    n = n or now_ist()
    cutoff = dt.datetime.combine(n.date(), BUILD_AT)
    hits, used = {}, []
    for key, label, short in SOURCES:
        try:
            data, updated = get_screener_results(key)
        except Exception as e:
            used.append({"key": key, "label": label, "status": "error", "note": str(e)[:80]})
            continue
        rows = (data or {}).get("results") or []
        if not rows:
            used.append({"key": key, "label": label, "status": "empty", "note": "no saved results"})
            continue
        when = _ist_time((data or {}).get("scanned_at_ist"))
        day = when.date() if when else _saved_date(updated)
        if key == "daytrader_orb" and when and when > cutoff:
            used.append({"key": key, "label": label, "status": "skipped", "note": "today's scan came after 9 AM"})
            continue
        if day and (n.date() - day).days > STALE_DAYS:
            used.append({"key": key, "label": label, "status": "stale", "note": "last scanned " + day.strftime("%d %b")})
            continue
        good = [r for r in rows if _usable(key, r)]
        total = len(good)
        for i, r in enumerate(good):
            sym = _clean(r.get("ticker") or r.get("symbol"))
            h = hits.setdefault(sym, {"symbol": sym, "name": None, "price": None, "found": [], "strength": 0.0})
            if key in h.get("_keys", []):            # same stock listed twice by one scanner
                continue
            h.setdefault("_keys", []).append(key)
            pos = 1 - i / max(total, 1)                 # 1.0 for a scanner's top pick, ~0 for its last
            h["strength"] += pos
            h["name"] = h["name"] or r.get("name")
            if r.get("price") is not None:
                h["price"] = r["price"]
            h["found"].append({"key": key, "label": short, "rank": i + 1, "of": total, "why": _why(key, r)})
        used.append({"key": key, "label": label, "status": "ok", "rows": total,
                     "day": day.isoformat() if day else None,
                     "when": when.strftime("%d %b, %I:%M %p") if when else (day.strftime("%d %b") if day else None)})
    # a weak market: fewer, stronger picks
    try:
        import market_regime
        mood = market_regime.state()
    except Exception:
        mood = None
    need, top = {"avoid": (3, 5), "careful": (2, 10)}.get(mood, (MIN_HITS, TOP_N))
    picks = [h for h in hits.values() if len(h["found"]) >= need]
    picks.sort(key=lambda h: (-len(h["found"]), -h["strength"], h["symbol"]))
    total_found = len(picks)
    out_rows = []
    for i, h in enumerate(picks[:top]):
        h.pop("_keys", None)
        h["rank"] = i + 1
        h["hits"] = len(h["found"])
        h["strength"] = round(h["strength"] / len(SOURCES) * 100)
        h["found"].sort(key=lambda f: f["rank"])
        out_rows.append(h)
    ok = [u for u in used if u["status"] == "ok"]
    doc = {"day": n.date().isoformat(), "built": n.strftime("%d %b %Y, %I:%M %p"), "rows": out_rows,
           "total_candidates": total_found, "sources": used, "sources_ok": len(ok), "sources_total": len(SOURCES),
           "max_hits": max((r["hits"] for r in out_rows), default=0), "mood": mood, "min_hits": need, "top": top}
    try:
        from database import save_screener_results
        save_screener_results(STORE_KEY, doc)
    except Exception as e:
        print(f"[StockOfDay] save: {e}")
    print(f"[StockOfDay] {len(out_rows)} picks from {len(ok)}/{len(SOURCES)} scanners ({total_found} found in {need}+)")
    try:
        import jobs
        jobs.beat("stock_of_day", len(ok) >= 3, "%d picks from %d/%d scanners" % (len(out_rows), len(ok), len(SOURCES))
                  if len(ok) >= 3 else "only %d of %d scanners had usable results" % (len(ok), len(SOURCES)))
    except Exception:
        pass
    _post_telegram(doc)
    return doc


def _post_telegram(doc):
    """Post the list to the Telegram channel (once a day, when configured)."""
    try:
        import telegram_push as tg
        if not doc.get("rows") or not tg.configured("channel") or now_ist().weekday() >= 5:     # no channel posts on weekends
            return
        lines = ["⭐ <b>Stock of the Day</b> · %s" % tg.esc(doc["built"]), "Stocks picked by the most of our scanners:", ""]
        for r in doc["rows"][:10]:
            lines.append("%d. <b>%s</b> — %d of %d scanners (%s)" % (r["rank"], tg.esc(r["symbol"]), r["hits"], doc["sources_total"],
                                                                     tg.esc(", ".join(f["label"] for f in r["found"][:4]))))
        lines += ["", "Not a buy recommendation — do your own checks. marketwisdom.co.in"]
        tg.channel("\n".join(lines))
    except Exception as e:
        print(f"[StockOfDay] telegram: {e}")


def _load():
    try:
        from database import get_screener_results
        d, _ = get_screener_results(STORE_KEY)
        return d if isinstance(d, dict) else None
    except Exception:
        return None


def view():
    """Today's list between 9 AM and 11 PM; otherwise when the next one comes."""
    n = now_ist()
    if not (BUILD_AT <= n.time() < SHOW_UNTIL):
        nxt = "today" if n.time() < BUILD_AT else "tomorrow"
        return {"show": False, "message": "The next Stock of the Day list comes out at 9:00 AM %s." % nxt}
    doc = _load()
    if not doc or doc.get("day") != n.date().isoformat():
        with _lock:
            doc = _load()
            if not doc or doc.get("day") != n.date().isoformat():
                doc = build(n)              # first visit after 9 AM if the server was asleep at 9
    out = dict(doc, show=True, until="11:00 PM")
    try:
        out["rows"], out["live_at"] = add_live(doc.get("rows") or [], n)
    except Exception as e:
        out["live_err"] = str(e)[:120]
    return out


_live = {"at": 0.0, "key": None, "data": {}}
LIVE_TTL = 30


def add_live(rows, n=None):
    """Today's open and the current price (CMP) for each stock, from Angel One. One shared quote call,
    at most every 30 seconds, whoever is looking."""
    import angel
    n = n or now_ist()
    rows = [dict(r) for r in rows]
    if not rows or not angel.configured():
        return rows, None
    syms = tuple(sorted(r["symbol"] for r in rows))
    c = _live
    if c["key"] != syms or time.time() - c["at"] > LIVE_TTL:
        m = angel.load_master()
        keys = {}
        for sym in syms:
            v = m["eq"].get(sym)
            if v:
                keys[sym] = ("NSE", str(v[0]))
        q = angel.quotes(list(keys.values()), max_age=LIVE_TTL) if keys else {}
        c.update(at=time.time(), key=syms, data={sym: q.get(k) or {} for sym, k in keys.items()}, when=n.strftime("%I:%M %p"))
    for r in rows:
        x = c["data"].get(r["symbol"]) or {}
        ltp, op, prev = x.get("ltp"), x.get("open"), x.get("close")
        r["open"] = round(op, 2) if op else None
        r["cmp"] = round(ltp, 2) if ltp else None
        r["chg_pct"] = round(x["chg_pct"], 2) if x.get("chg_pct") is not None else (round((ltp / prev - 1) * 100, 2) if ltp and prev else None)
        r["from_open_pct"] = round((ltp / op - 1) * 100, 2) if ltp and op else None
    return rows, c.get("when")


def _loop():
    time.sleep(60)
    while True:
        try:
            n = now_ist()
            if BUILD_AT <= n.time() < SHOW_UNTIL:
                d = _load()
                if not d or d.get("day") != n.date().isoformat():
                    with _lock:
                        d = _load()
                        if not d or d.get("day") != n.date().isoformat():
                            build(n)
        except Exception as e:
            print(f"[StockOfDay] {e}")
        time.sleep(60)


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="stock-of-day").start()
