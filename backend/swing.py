"""Swing Trades: stocks with a real chance of +5–10% in 2–3 days, with entry, stop, target and the
historical odds of the setup.

Setups (from 2 years of daily prices for the Nifty 500):
  breakout   "coiled spring": an uptrending stock near its 52-week high that has moved in a tight range
             for 8 sessions on drying volume, breaking out today on 1.5×+ volume with a strong close
  ready      the same coil, within 3% of breaking out — a buy-stop just above the range
  leader     a top-ranked stock (20-day strength) inside one of the 3 strongest sectors, near its highs
  gap        a gap-up of 4%+ on 2×+ volume in the last 3 sessions that has held (often results news)
Boosters (from NSE's daily files and filings): futures long buildup / short covering, delivery spikes,
fresh order wins, large bulk/block buy deals. Only stocks that move enough (ATR ≥ 2% a day) qualify —
a stock that moves 1% a day won't make 5–10% in three.

Historical odds: each setup is replayed over the last ~2 years on every Nifty 500 stock: how often the
price reached +5% within 3 days before touching the stop. Shown per setup, and per stock when it has
enough history. Odds are a guide from the past, not a promise.
"""
import csv
import datetime as dt
import io
import time

MIN_ATR = 2.0          # % a day
WIN = 5.0              # the +5% goal
HOLD = 3               # days
TOP = 15
SETUP_BASE = {"breakout": 40, "gap": 35, "leader": 30, "ready": 25}
SETUP_LABEL = {"breakout": "🚀 Breakout today", "ready": "🎯 Ready to break out", "leader": "🏆 Sector leader", "gap": "⚡ Gap-up that held"}


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


# ── indicators ─────────────────────────────────────────────────────────────

def _prep(s):
    import numpy as np
    c, h, l, o, v = (np.asarray(s[k], dtype=float) for k in ("c", "h", "l", "o", "v"))
    n = len(c)
    prev = np.concatenate([[c[0]], c[:-1]])
    tr = np.maximum(h - l, np.maximum(abs(h - prev), abs(l - prev)))

    def sma(x, w):
        out = np.full(n, np.nan)
        if n >= w:
            cs = np.cumsum(np.insert(x, 0, 0.0))
            out[w - 1:] = (cs[w:] - cs[:-w]) / w
        return out
    return {"c": c, "h": h, "l": l, "o": o, "v": v, "n": n, "atr": sma(tr, 14), "s20": sma(c, 20), "s50": sma(c, 50),
            "s200": sma(c, 200), "v50": sma(v, 50), "d": s["d"]}


def _coil(p, i):
    """Base of the 8 sessions before i: (high, low, width %, atr %, volume dried up?)"""
    c, h, l, v = p["c"], p["h"], p["l"], p["v"]
    bh, bl = h[i - 8:i].max(), l[i - 8:i].min()
    atrp = p["atr"][i - 1] / c[i - 1] * 100
    width = (bh - bl) / c[i - 1] * 100
    dry = v[i - 5:i].mean() < 0.85 * p["v50"][i - 1]
    return bh, bl, width, atrp, dry


def _uptrend(p, i):
    import numpy as np
    c = p["c"]
    hi52 = p["h"][max(0, i - 250):i + 1].max()
    return (not np.isnan(p["s200"][i])) and c[i] > p["s50"][i] > p["s200"][i] and c[i] >= 0.85 * hi52


def _stop(entry, low_ref, atr):
    st = max(low_ref, entry - 1.5 * atr)
    if st >= entry * 0.99:
        st = entry - atr
    return st


def breakout_at(p, i):
    """Breakout today at i → (entry, stop) or None."""
    if i < 210:
        return None
    bh, bl, width, atrp, dry = _coil(p, i)
    c, o, h, l, v = p["c"][i], p["o"][i], p["h"][i], p["l"][i], p["v"][i]
    if atrp < MIN_ATR or width > 2.5 * atrp or not dry or not _uptrend(p, i):
        return None
    strong = h > l and (c - l) / (h - l) >= 0.7
    if c > bh and v >= 1.5 * p["v50"][i - 1] and c >= o and strong:
        return c, _stop(c, bl, p["atr"][i])
    return None


def ready_at(p, i):
    """Today only: the coil includes today; price within 3% under its top → (buy-stop, stop, top)."""
    if i < 210 or i != p["n"] - 1:
        return None
    bh, bl, width, atrp, dry = _coil_now(p)
    c = p["c"][i]
    if atrp < MIN_ATR or width > 2.5 * atrp or not dry or not _uptrend(p, i):
        return None
    if bh * 0.97 <= c <= bh:
        entry = bh * 1.002
        return entry, _stop(entry, bl, p["atr"][i]), bh
    return None


def _coil_now(p):
    """The coil ending today (for 'ready': today is part of the base)."""
    i = p["n"]
    c, h, l, v = p["c"], p["h"], p["l"], p["v"]
    bh, bl = h[i - 8:i].max(), l[i - 8:i].min()
    atrp = p["atr"][i - 1] / c[i - 1] * 100
    return bh, bl, (bh - bl) / c[i - 1] * 100, atrp, v[i - 5:i].mean() < 0.85 * p["v50"][i - 1]


def gap_at(p, i):
    """A 4%+ gap-up on 2×+ volume in the last 3 sessions up to i that has held → (entry, stop, gap day index)."""
    if i < 60:
        return None
    c, o, l, v = p["c"], p["o"], p["l"], p["v"]
    atrp = p["atr"][i] / c[i] * 100
    if atrp < MIN_ATR:
        return None
    for j in range(i, i - 3, -1):
        if o[j] >= c[j - 1] * 1.04 and v[j] >= 2 * p["v50"][j - 1] and c[j] >= c[j - 1] * 1.03 and c[i] > c[j - 1] * 1.02 \
                and min(l[j:i + 1]) > c[j - 1]:
            return c[i], _stop(c[i], l[j], p["atr"][i]), j
    return None


def _outcome(p, i, entry, stop):
    """Within the next 3 days: did +5% come before the stop? (a day touching both counts as a loss)"""
    tgt = entry * (1 + WIN / 100)
    for k in range(i + 1, min(i + 1 + HOLD, p["n"])):
        if p["l"][k] <= stop:
            return "stop"
        if p["h"][k] >= tgt:
            return "win"
    if i + HOLD < p["n"]:
        return "flat"
    return None


# ── sectors ────────────────────────────────────────────────────────────────

def sectors(preps, info, nifty):
    import numpy as np
    nc = nifty["c"]
    n5, n20 = (nc[-1] / nc[-6] - 1) * 100, (nc[-1] / nc[-21] - 1) * 100
    by = {}
    for sym, p in preps.items():
        if p["n"] < 25:
            continue
        ind = (info.get(sym) or {}).get("industry") or "Other"
        by.setdefault(ind, []).append(((p["c"][-1] / p["c"][-6] - 1) * 100, (p["c"][-1] / p["c"][-21] - 1) * 100, sym))
    rows = []
    for ind, xs in by.items():
        if len(xs) < 4:
            continue
        r5 = float(np.median([x[0] for x in xs]))
        r20 = float(np.median([x[1] for x in xs]))
        up = sum(1 for x in xs if x[0] > 0) / len(xs) * 100
        rows.append({"industry": ind, "stocks": len(xs), "r5": round(r5, 2), "r20": round(r20, 2), "vs_nifty5": round(r5 - n5, 2),
                     "vs_nifty20": round(r20 - n20, 2), "rising": round(up),
                     "score": round((r5 - n5) * 0.6 + (r20 - n20) * 0.4, 2),
                     "leaders": [x[2] for x in sorted(xs, key=lambda x: -x[1])[:3]]})
    rows.sort(key=lambda r: -r["score"])
    for k, r in enumerate(rows):
        r["rank"] = k + 1
    return rows, {"r5": round(n5, 2), "r20": round(n20, 2)}


# ── events ─────────────────────────────────────────────────────────────────

def _orders(days=4):
    """Fresh order-win filings by symbol (from the Corporate Actions feed)."""
    out = {}
    try:
        import nse_feeds
        cut = (now_ist().date() - dt.timedelta(days=days)).isoformat()
        for it in nse_feeds.display_items("orders"):
            if it.get("code") and it["date"] >= cut:
                out.setdefault(it["code"], []).append({"date": it["date"], "text": (it.get("headline") or it.get("category") or "")[:140],
                                                       "link": it.get("pdf_url")})
    except Exception as e:
        print(f"[Swing] orders: {e}")
    return out


def _results_filed(syms, days=5):
    out = set()
    try:
        import nse_feeds
        store = nse_feeds._load()
        cut = (now_ist() - dt.timedelta(days=days)).strftime("%Y-%m-%d")
        for s in syms:
            for f in nse_feeds.symbol_filings(s, store):
                if str(f.get("when") or "") >= cut and "result" in (f.get("subject") or "").lower():
                    out.add(s)
    except Exception:
        pass
    return out


def parse_deals(text, kind):
    rows = []
    for r in csv.DictReader(io.StringIO(text)):
        r = {(k or "").strip().lower(): (v or "").strip() for k, v in r.items()}
        try:
            side = (r.get("buy/sell") or r.get("buy / sell") or "").upper()
            qty = float((r.get("quantity traded") or r.get("quantity") or "0").replace(",", ""))
            px = float((r.get("trade price / wght. avg. price") or r.get("trade price") or r.get("price") or "0").replace(",", ""))
            sym = (r.get("symbol") or "").upper()
        except ValueError:
            continue
        if sym and side.startswith("BUY") and qty * px >= 5e7:          # ₹5 crore+
            rows.append({"symbol": sym, "client": (r.get("client name") or "")[:60], "value_cr": round(qty * px / 1e7, 1),
                         "price": px, "kind": kind, "date": r.get("date")})
    return rows


def _deals():
    """Today's large bulk/block BUY deals (NSE archive CSVs); the last 3 days are kept."""
    import database
    today = now_ist().date().isoformat()
    store, _ = database.get_screener_results("deals_store")
    store = store if isinstance(store, dict) else {}
    if store.get("_fetched") != today or now_ist().time() >= dt.time(18, 0) and store.get("_evening") != today:
        try:
            from curl_cffi import requests as cffi
            got = []
            for kind in ("bulk", "block"):
                r = cffi.get("https://nsearchives.nseindia.com/content/equities/%s.csv" % kind, impersonate="chrome120", timeout=30,
                             headers={"User-Agent": "Mozilla/5.0 Chrome/124.0", "Accept": "*/*"})
                if r.status_code == 200:
                    got += parse_deals(r.text, kind)
            if got:
                store[today] = got
            store["_fetched"] = today
            if now_ist().time() >= dt.time(18, 0):
                store["_evening"] = today
            keep = sorted(k for k in store if not k.startswith("_"))[-3:]
            store = {k: v for k, v in store.items() if k.startswith("_") or k in keep}
            database.save_screener_results("deals_store", store)
        except Exception as e:
            print(f"[Swing] deals: {e}")
    out = {}
    for k, v in store.items():
        if not k.startswith("_"):
            for d in v:
                out.setdefault(d["symbol"], []).append(dict(d, day=k))
    return out


# ── the build ──────────────────────────────────────────────────────────────

def backtest(preps):
    """Replay each setup over history: P(+5% before the stop within 3 days), per setup and per stock."""
    agg = {k: {"n": 0, "win": 0, "stop": 0, "r3": 0.0} for k in ("breakout", "gap", "leader")}
    per = {}
    for sym, p in preps.items():
        if p["n"] < 260:
            continue
        for i in range(210, p["n"] - HOLD):
            for setup, fn in (("breakout", breakout_at), ("gap", gap_at)):
                hit = fn(p, i)
                if not hit:
                    continue
                if setup == "gap" and hit[2] != i:
                    continue                              # count each gap once, on its day
                res = _outcome(p, i, hit[0], hit[1])
                if res is None:
                    continue
                a = agg[setup]
                a["n"] += 1
                if res in ("win", "stop"):
                    a[res] += 1
                a["r3"] += float((p["c"][i + HOLD] / hit[0] - 1) * 100)
                ps = per.setdefault(sym, {}).setdefault(setup, [0, 0])
                ps[0] += 1
                ps[1] += res == "win"
    out = {}
    for k, a in agg.items():
        if a["n"]:
            out[k] = {"signals": a["n"], "win_pct": round(a["win"] / a["n"] * 100), "stop_pct": round(a["stop"] / a["n"] * 100),
                      "avg_r3": round(a["r3"] / a["n"], 2)}
    return out, per


def _leader_odds(preps, rs_rank_hist=None):
    """Leader setup replayed: top-15% 20-day strength, above rising 20/50-day averages, within 4% of the 20-day high."""
    import numpy as np
    syms = [s for s, p in preps.items() if p["n"] >= 260]
    if not syms:
        return None
    n = min(preps[s]["n"] for s in syms)
    wins = stops = cnt = 0
    r3 = 0.0
    for i in range(230, n - HOLD, 5):                   # every 5th day keeps this quick
        perf = []
        for s in syms:
            p = preps[s]
            j = p["n"] - n + i
            perf.append(((p["c"][j] / p["c"][j - 20] - 1), s, j))
        perf.sort()
        top = perf[int(len(perf) * 0.85):]
        for _, s, j in top:
            p = preps[s]
            c = p["c"][j]
            if not (c > p["s20"][j] > p["s50"][j] and c >= p["h"][j - 19:j + 1].max() * 0.96):
                continue
            if p["atr"][j] / c * 100 < MIN_ATR:
                continue
            entry, stop = c, _stop(c, p["s20"][j], p["atr"][j])
            res = _outcome(p, j, entry, stop)
            if res is None:
                continue
            cnt += 1
            wins += res == "win"
            stops += res == "stop"
            r3 += float((p["c"][j + HOLD] / entry - 1) * 100)
    if not cnt:
        return None
    return {"signals": cnt, "win_pct": round(wins / cnt * 100), "stop_pct": round(stops / cnt * 100), "avg_r3": round(r3 / cnt, 2)}


def build():
    import eod
    import market_regime
    t0 = time.time()
    data = eod.get(wait=True)
    if not data or not data.get("stocks"):
        raise RuntimeError("no daily prices")
    info = data.get("info") or {}
    preps = {s: _prep(x) for s, x in data["stocks"].items() if len(x["c"]) >= 60}
    nifty = data["index"]["NIFTY"]
    sect, nret = sectors(preps, info, nifty)
    top_sect = {r["industry"] for r in sect[:3]}
    sect_rank = {r["industry"]: r["rank"] for r in sect}
    odds, per = backtest(preps)
    lo = _leader_odds(preps)
    if lo:
        odds["leader"] = lo
    odds["ready"] = odds.get("breakout")                 # 'ready' becomes a breakout when it triggers
    # 20-day strength rank today
    perf = sorted(((p["c"][-1] / p["c"][-21] - 1) * 100, s) for s, p in preps.items() if p["n"] >= 25)
    rs_pct = {s: round(k / max(len(perf) - 1, 1) * 100) for k, (_, s) in enumerate(perf)}
    orders = _orders()
    deals = _deals()
    try:
        import fno_positioning
        fno = fno_positioning.get()
    except Exception:
        fno = {}
    fno_map = {r["symbol"]: r for r in fno.get("fno") or []}
    deliv_map = {r["symbol"]: r for r in fno.get("delivery") or []}
    mood = market_regime.state()

    cands = {}
    for s, p in preps.items():
        i = p["n"] - 1
        if p["n"] < 210:
            continue
        c = float(p["c"][i])
        atr = float(p["atr"][i])
        atrp = atr / c * 100
        ind = (info.get(s) or {}).get("industry") or "Other"
        found = []
        b = breakout_at(p, i)
        if b:
            found.append(("breakout", b[0], b[1], None))
        else:
            r = ready_at(p, i)
            if r:
                found.append(("ready", r[0], r[1], r[2]))
        g = gap_at(p, i)
        if g:
            found.append(("gap", g[0], g[1], p["d"][g[2]]))
        if ind in top_sect and rs_pct.get(s, 0) >= 85 and atrp >= MIN_ATR and c > p["s20"][i] > p["s50"][i] \
                and c >= p["h"][i - 19:i + 1].max() * 0.96:
            found.append(("leader", c, _stop(c, p["s20"][i], atr), None))
        if not found:
            continue
        found.sort(key=lambda f: -SETUP_BASE[f[0]])
        setup, entry, stop, extra = found[0]
        entry, stop = float(entry), float(stop)
        risk = (entry - stop) / entry * 100
        if risk <= 0 or risk > 8:
            continue
        o = odds.get(setup) or {}
        st = (per.get(s) or {}).get(setup if setup != "ready" else "breakout")
        stock_odds = {"signals": st[0], "win_pct": round(st[1] / st[0] * 100)} if st and st[0] >= 4 else None
        win = (stock_odds or o).get("win_pct")
        reasons, score = [], SETUP_BASE[setup] + (win or 0) * 0.4 + min(atrp, 5) * 2
        for f in found:
            if f[0] == "breakout":
                reasons.append("broke out of an 8-day tight range on %.1f× normal volume" % (p["v"][i] / p["v50"][i - 1]))
            elif f[0] == "ready":
                reasons.append("coiled in a tight 8-day range on drying volume, %.1f%% below the breakout level" % ((f[3] - c) / f[3] * 100))
            elif f[0] == "gap":
                reasons.append("gapped up on heavy volume on %s and held the gap" % f[3])
            elif f[0] == "leader":
                reasons.append("top %d%% strongest stock over 20 days, in a top-3 sector" % (100 - rs_pct.get(s, 0) or 1))
        if len(found) > 1:
            score += 8 * (len(found) - 1)
        sr = sect_rank.get(ind)
        if sr and sr <= 3 and setup != "leader":
            score += 8
            reasons.append("its sector (%s) is #%d this week" % (ind, sr))
        fp = fno_map.get(s)
        if fp and fp.get("label") in ("Long buildup", "Short covering"):
            score += 8
            reasons.append("futures: %s (price %+.1f%%, OI %+.1f%%)" % (fp["label"].lower(), fp["price_chg"], fp["oi_chg"]))
        elif fp and fp.get("label") == "Short buildup":
            score -= 8
            reasons.append("caution: futures show short buildup")
        if fp and fp.get("top_call") and fp["top_call"]["strike"] > c:
            reasons.append("fresh call OI at %g" % fp["top_call"]["strike"])
        dl = deliv_map.get(s)
        if dl:
            score += 6
            reasons.append("delivery %.1f× its 20-day average (%.0f%% delivered)" % (dl["times"], dl["deliv_pct"]))
        if s in orders:
            score += 5
            reasons.append("new order win filed " + orders[s][0]["date"])
        if s in deals:
            score += 5
            d0 = deals[s][0]
            reasons.append("%s buy deal ₹%s Cr by %s" % (d0["kind"], d0["value_cr"], d0["client"] or "a large buyer"))
        cands[s] = {"symbol": s, "name": (info.get(s) or {}).get("name"), "industry": ind, "setup": setup, "setup_label": SETUP_LABEL[setup],
                    "setups": [f[0] for f in found], "price": round(c, 2), "chg": round(float((c / p["c"][i - 1] - 1) * 100), 2),
                    "entry": round(entry, 2), "stop": round(stop, 2), "risk_pct": round(risk, 2),
                    "target": round(entry * (1 + max(WIN, 2 * risk) / 100), 2), "target2": round(entry * 1.10, 2),
                    "atr_pct": round(float(atrp), 2), "rs": rs_pct.get(s), "sector_rank": sr, "odds": o or None, "stock_odds": stock_odds,
                    "score": int(round(float(score))), "reasons": reasons, "buy_stop": setup == "ready", "ticker": s}
    ranked = sorted(cands.values(), key=lambda r: -r["score"])
    limit, floor = {"avoid": (5, 75), "careful": (10, 55)}.get(mood, (TOP, 0))
    picks = [r for r in ranked if r["score"] >= floor][:limit]
    for k, r in enumerate(picks):
        r["rank"] = k + 1
    gaps = [r for r in ranked if "gap" in r["setups"]]
    res_syms = _results_filed([r["symbol"] for r in gaps])
    for r in gaps:
        if r["symbol"] in res_syms:
            r["reasons"].insert(0, "results filed in the last few days — post-results drift candidate")
    doc = {"built": now_ist().strftime("%d %b %Y, %I:%M %p"), "session": data["index"]["NIFTY"]["d"][-1], "mood": mood,
           "picks": picks, "limit": limit, "breakouts": [r for r in ranked if r["setup"] == "breakout"][:25],
           "ready": [r for r in ranked if r["setup"] == "ready"][:25], "leaders": [r for r in ranked if "leader" in r["setups"]][:25],
           "gaps": gaps[:25], "sectors": sect, "nifty": nret, "odds": odds,
           "events": {"orders": [dict(symbol=s, **v[0]) for s, v in list(orders.items())[:30]],
                      "deals": sorted((dict(d) for v in deals.values() for d in v), key=lambda d: -d["value_cr"])[:30]},
           "fno": {"date": fno.get("fno_date"), "long": [r for r in fno.get("fno") or [] if r["label"] in ("Long buildup", "Short covering")][:25],
                   "short": [r for r in fno.get("fno") or [] if r["label"] in ("Short buildup", "Long unwinding")][:15],
                   "calls": sorted([r for r in fno.get("fno") or [] if r.get("top_call")], key=lambda r: -r["top_call"]["chg"])[:15]},
           "delivery": {"date": fno.get("delivery_date"), "rows": (fno.get("delivery") or [])[:25]},
           "universe": len(preps), "secs": round(time.time() - t0, 1)}
    import database
    database.save_screener_results("swing", doc)
    try:
        import jobs
        jobs.beat("swing", True, "%d picks from %d stocks (%.0fs)" % (len(picks), len(preps), time.time() - t0))
    except Exception:
        pass
    return doc


def get():
    import database
    d, _ = database.get_screener_results("swing")
    return d
