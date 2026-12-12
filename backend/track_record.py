"""Scanner track record: does each scanner's list actually make money?

Whenever a scanner saves results, its top picks are logged with the session they are based on. Every
evening (after the daily prices update) each logged pick is scored: return after 1, 3, 5 and 10
trading days (close to close), the best and worst point within 3 days, and Nifty over the same days.
The summary per scanner — average return, win rate, how often +5% was reached within 3 days, and the
edge over Nifty — is what tells us which scanners to trust and which to drop.
"""
import datetime as dt
import threading
import time

TRACKED = {
    "india": "Stock Screener (Nifty 500)", "india_next500": "Stock Screener (next 500)",
    "india_master": "Master Screener", "india_smallmid_master": "Small/Mid Master", "india_microcap": "Micro Cap",
    "india_hidden_gems": "Hidden Gems", "india_wyckoff": "Wyckoff", "india_multibagger": "Multibagger Signal",
    "daytrader_daily": "Day Trader (daily)", "daytrader_orb": "Day Trader (opening range)",
    "stock_of_day": "⭐ Stock of the Day", "swing": "🚀 Swing Trades",
}
LOG_TOP = 20          # picks stored per scan
STAT_TOP = 10         # picks counted in the stats (what people actually look at)
HORIZONS = (1, 3, 5, 10)
KEEP_DAYS = 200
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _db():
    import database
    return database


def _clean(t):
    return str(t or "").upper().replace(".NS", "").replace(".BO", "").strip()


def _entry_date(source, n):
    """The session whose close the picks are based on."""
    import eod
    if source == "daytrader_orb" and eod._trading(n.date()):
        return n.date()                       # opening-range picks are made during today's session
    if eod._trading(n.date()) and n.time() >= dt.time(15, 30):
        return n.date()
    d = n.date() - dt.timedelta(days=1)
    for _ in range(10):
        if eod._trading(d):
            return d
        d -= dt.timedelta(days=1)
    return d


def _rows(source, data):
    if not isinstance(data, dict):
        return []
    rows = data.get("results") if source != "stock_of_day" else data.get("rows")
    if source == "swing":
        rows = data.get("picks")
    out, seen = [], set()
    for r in rows or []:
        if not isinstance(r, dict) or r.get("error"):
            continue
        if source == "india_multibagger" and r.get("stage") in ("weak", "redflag", "nodata"):
            continue
        if source == "india_wyckoff" and not r.get("phase"):
            continue
        s = _clean(r.get("ticker") or r.get("symbol"))
        if not s or s in seen:
            continue
        seen.add(s)
        out.append({"s": s, "rank": len(out) + 1, "px": r.get("price") or r.get("entry")})
        if len(out) >= LOG_TOP:
            break
    return out


def record(source, data, n=None):
    """Log a scanner's picks (called whenever it saves results)."""
    if source not in TRACKED:
        return
    picks = _rows(source, data)
    if not picks:
        return
    n = n or now_ist()
    day = n.date().isoformat()
    key = "picks:" + day
    db = _db()
    with _lock:
        doc, _ = db.get_screener_results(key)
        doc = doc if isinstance(doc, dict) else {}
        doc[source] = {"at": n.strftime("%H:%M"), "entry_date": _entry_date(source, n).isoformat(), "picks": picks}
        db.save_screener_results(key, doc)
        idx, _ = db.get_screener_results("picks_index")
        idx = sorted(set((idx or []) + [day]))[-KEEP_DAYS:]
        db.save_screener_results("picks_index", idx)


def _score(series, entry_date, entry_px=None):
    """Returns per horizon, best/worst within 3 days, from a price series."""
    d = series["d"]
    i = None
    for j in range(len(d) - 1, -1, -1):
        if d[j] <= entry_date:
            i = j
            break
    if i is None:
        return None
    base = entry_px if entry_px and d[i] == entry_date and entry_px > 0 else series["c"][i]
    out = {"entry": round(base, 2), "entry_date": d[i]}
    for h in HORIZONS:
        if i + h < len(d):
            out["r%d" % h] = round((series["c"][i + h] / base - 1) * 100, 2)
    if i + 3 < len(d):
        out["up3"] = round((max(series["h"][i + 1:i + 4]) / base - 1) * 100, 2)
        out["dn3"] = round((min(series["l"][i + 1:i + 4]) / base - 1) * 100, 2)
    return out


def evaluate():
    """Score every logged pick that has new price data; rebuild the summary."""
    import eod
    t0 = time.time()
    data = eod.get(wait=True)
    nifty = (data or {}).get("index", {}).get("NIFTY")
    if not nifty:
        raise RuntimeError("no Nifty prices")
    db = _db()
    days, _ = db.get_screener_results("picks_index")
    days = days or []
    cut = (now_ist().date() - dt.timedelta(days=KEEP_DAYS)).isoformat()
    all_rows = []
    need = set()
    docs = {}
    for day in days:
        if day < cut:
            continue
        doc, _ = db.get_screener_results("picks:" + day)
        if isinstance(doc, dict):
            docs[day] = doc
            for src, rec in doc.items():
                for p in rec.get("picks", []):
                    if "r10" not in (p.get("eval") or {}):
                        need.add(p["s"])
    prices = eod.extra(sorted(need)) if need else {}
    for day, doc in docs.items():
        changed = False
        for src, rec in doc.items():
            ed = rec.get("entry_date") or day
            nf = _score(nifty, ed)
            for p in rec.get("picks", []):
                ev = p.get("eval") or {}
                if "r10" not in ev:
                    ser = prices.get(p["s"]) or eod.series(p["s"])
                    if ser:
                        new = _score(ser, ed, p.get("px") if src == "daytrader_orb" else None)
                        if new and new != ev:
                            if nf:
                                for h in HORIZONS:
                                    if "r%d" % h in new and "r%d" % h in nf:
                                        new["x%d" % h] = round(new["r%d" % h] - nf["r%d" % h], 2)
                            p["eval"] = ev = new
                            changed = True
                all_rows.append((src, day, p))
        if changed:
            db.save_screener_results("picks:" + day, doc)
    summary = summarize(all_rows)
    db.save_screener_results("track_summary", summary)
    try:
        import jobs
        jobs.beat("track_record", True, "%d picks scored in %ds" % (len(all_rows), time.time() - t0))
    except Exception:
        pass
    return summary


def _avg(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(xs) / len(xs), 2) if xs else None


def _pct(xs):
    xs = [x for x in xs if x is not None]
    return round(sum(1 for x in xs if x) / len(xs) * 100) if xs else None


def summarize(rows, n=None):
    n = n or now_ist()
    out = []
    for src, label in TRACKED.items():
        mine = [(d, p) for s, d, p in rows if s == src and p.get("rank", 99) <= STAT_TOP]
        if not mine:
            out.append({"source": src, "label": label, "picks": 0})
            continue
        res = {"source": src, "label": label, "picks": len(mine), "days": len({d for d, _ in mine}),
               "first": min(d for d, _ in mine), "last": max(d for d, _ in mine)}
        for win, cutoff in (("all", "0000"), ("30d", (n.date() - dt.timedelta(days=30)).isoformat())):
            ev = [p.get("eval") or {} for d, p in mine if d >= cutoff]
            r3 = [e.get("r3") for e in ev if e.get("r3") is not None]
            block = {"scored": len(r3)}
            for h in HORIZONS:
                block["avg_r%d" % h] = _avg([e.get("r%d" % h) for e in ev])
                block["edge_r%d" % h] = _avg([e.get("x%d" % h) for e in ev])
            block["win3"] = _pct([e["r3"] > 0 for e in ev if e.get("r3") is not None])
            block["hit5_3d"] = _pct([e["up3"] >= 5 for e in ev if e.get("up3") is not None])
            block["avg_dn3"] = _avg([e.get("dn3") for e in ev])
            res[win] = block
        a = res["all"]
        if a["scored"] < 30:
            res["verdict"], res["tone"] = "Too early to judge (%d scored picks; need 30+)" % a["scored"], "neutral"
        elif (a.get("edge_r3") or 0) >= 0.4 and (a.get("win3") or 0) >= 50:
            res["verdict"], res["tone"] = "Beating Nifty — keep", "good"
        elif (a.get("edge_r3") or 0) <= -0.3:
            res["verdict"], res["tone"] = "Lagging Nifty — consider dropping", "bad"
        else:
            res["verdict"], res["tone"] = "About the same as Nifty", "neutral"
        out.append(res)
    out.sort(key=lambda r: (r["picks"] == 0, -((r.get("all") or {}).get("edge_r3") or -99)))
    return {"sources": out, "built": n.strftime("%d %b %Y, %I:%M %p"), "stat_top": STAT_TOP, "horizons": list(HORIZONS)}


def summary():
    doc, _ = _db().get_screener_results("track_summary")
    return doc or {"sources": [], "built": None}


def recent(source, limit_days=15):
    """Recent picks of one scanner with their scores (for the drill-down list)."""
    db = _db()
    days, _ = db.get_screener_results("picks_index")
    out = []
    for day in sorted(days or [], reverse=True):
        doc, _ = db.get_screener_results("picks:" + day)
        rec = (doc or {}).get(source)
        if rec:
            out.append({"day": day, "at": rec.get("at"), "entry_date": rec.get("entry_date"),
                        "picks": [p for p in rec["picks"] if p.get("rank", 99) <= STAT_TOP]})
        if len(out) >= limit_days:
            break
    return {"source": source, "label": TRACKED.get(source, source), "days": out}
