"""Market Brain: machine learning on MarketWisdom's own data.

1. Swing-odds model. For every Nifty 500 stock on every day of the last ~2 years we compute what was
   known that evening (returns, RSI, distance from averages and 52-week high/low, volume surge,
   volatility, breakout, the stock's sector strength, Nifty trend, India VIX) and what happened next:
   did the stock reach +5% before falling -3% within the next 3 trading days, buying at the next open?
   (If both happen on the same day we count it as a loss.) A gradient-boosting model learns the
   pattern. It is tested honestly on the most recent ~30% of dates it never saw ("walk-forward"),
   against the base rate and a simple momentum ranking, then retrained on everything and used to score
   today's stocks.
2. Nifty tomorrow. How big Nifty's next-day range and close-to-close move usually are relative to what
   India VIX implies, calibrated on the past and checked on the most recent days.
3. History logging (Step 0). A compact daily snapshot of market mood, Sector Pulse, Nifty open interest
   and Stock of the Day, so future models have more to learn from.

Retrained every evening after the daily prices update. Results are kept in the database; the page only
reads them. Education only: probabilities from past patterns, not recommendations.
"""
import datetime as dt
import math
import os
import threading
import time

TARGET, STOP, DAYS = 0.05, 0.03, 3
TEST_SHARE, EMBARGO = 0.30, 5
_st = {"started": False, "busy": False, "err": None}
_lock = threading.Lock()

FEATURES = [
    ("r1", "Return today"), ("r5", "1-week return"), ("r20", "1-month return"), ("r60", "3-month return"),
    ("rsi", "RSI (14)"), ("d20", "Distance from 20-day avg"), ("d50", "Distance from 50-day avg"), ("d200", "Distance from 200-day avg"),
    ("dhi", "Distance from 52-week high"), ("dlo", "Distance from 52-week low"), ("volx", "Volume vs 20-day avg"),
    ("atr", "Daily volatility (ATR %)"), ("pos", "Close within today's range"), ("gap", "Today's opening gap"),
    ("brk", "20-day breakout"), ("sec5", "Sector 1-week strength"), ("sec20", "Sector 1-month strength"),
    ("rs20", "Stock vs its sector (1 month)"), ("n5", "Nifty 1-week return"), ("n20", "Nifty 1-month return"),
    ("nab50", "Nifty above 50-day avg"), ("vix", "India VIX"), ("vix5", "India VIX 1-week change"),
]
FCOLS = [f for f, _ in FEATURES]


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _db():
    import database
    return database


def _beat(job, ok, note):
    try:
        import jobs
        jobs.beat(job, ok, note)
    except Exception:
        pass


# ── features + labels ─────────────────────────────────────────────────────

def _stock_frame(sym, s, industry):
    import numpy as np
    import pandas as pd
    df = pd.DataFrame({"d": s["d"], "o": s["o"], "h": s["h"], "l": s["l"], "c": s["c"], "v": s["v"]})
    if len(df) < 80:
        return None
    c, h, l, o, v = df["c"], df["h"], df["l"], df["o"], df["v"]
    pc = c.shift(1)
    out = pd.DataFrame({"d": df["d"], "sym": sym, "ind": industry, "close": c})
    out["r1"] = c / pc - 1
    out["r5"] = c / c.shift(5) - 1
    out["r20"] = c / c.shift(20) - 1
    out["r60"] = c / c.shift(60) - 1
    delta = c.diff()
    up, dn = delta.clip(lower=0), -delta.clip(upper=0)
    ag = up.ewm(alpha=1 / 14, adjust=False).mean()
    al = dn.ewm(alpha=1 / 14, adjust=False).mean()
    out["rsi"] = 100 - 100 / (1 + ag / al.replace(0, np.nan))
    for n in (20, 50, 200):
        out["d%d" % n] = c / c.rolling(n, min_periods=int(n * 0.8)).mean() - 1
    out["dhi"] = c / h.rolling(252, min_periods=120).max() - 1
    out["dlo"] = c / l.rolling(252, min_periods=120).min() - 1
    out["volx"] = v / v.shift(1).rolling(20, min_periods=10).mean()
    tr = pd.concat([h - l, (h - pc).abs(), (l - pc).abs()], axis=1).max(axis=1)
    out["atr"] = tr.rolling(14, min_periods=10).mean() / c
    out["pos"] = ((c - l) / (h - l).replace(0, np.nan))
    out["gap"] = o / pc - 1
    out["brk"] = (c > h.shift(1).rolling(20, min_periods=15).max()).astype(float)
    # label: buy at the next open, +5% before -3% within the next 3 days (same-day both = loss)
    entry = o.shift(-1)
    done = np.zeros(len(df), bool)
    win = np.zeros(len(df), bool)
    for k in range(1, DAYS + 1):
        hk, lk = h.shift(-k).values, l.shift(-k).values
        stop_hit = lk <= entry.values * (1 - STOP)
        tgt_hit = hk >= entry.values * (1 + TARGET)
        win |= ~done & ~stop_hit & tgt_hit
        done |= stop_hit | tgt_hit
    y = win.astype(float)
    y[-DAYS:] = np.nan
    # price jumps that look like splits/bonuses: don't learn from them
    jump = (out["r1"].abs() > 0.25)
    bad = jump.rolling(DAYS + 2, min_periods=1).max().shift(-(DAYS + 1)).fillna(0).astype(bool) | jump
    y[bad.values] = np.nan
    out["y"] = y
    return out


def build_dataset(data=None):
    """One row per stock per day: features (known that evening) + label (what happened next)."""
    import numpy as np
    import pandas as pd
    import eod
    data = data or eod.get(wait=True)
    if not data or not data.get("stocks"):
        raise RuntimeError("Daily prices aren't loaded yet.")
    info = data.get("info") or {}
    frames = [f for f in (_stock_frame(sym, s, (info.get(sym) or {}).get("industry") or "Other")
                          for sym, s in data["stocks"].items() if s and len(s.get("d") or []) >= 80) if f is not None]
    df = pd.concat(frames, ignore_index=True)
    sec = df.groupby(["d", "ind"])[["r5", "r20"]].median().rename(columns={"r5": "sec5", "r20": "sec20"})
    df = df.join(sec, on=["d", "ind"])
    df["rs20"] = df["r20"] - df["sec20"]
    idx = data.get("index") or {}
    n = idx.get("NIFTY") or {}
    vx = idx.get("VIX") or {}
    nd = pd.DataFrame({"d": n.get("d", []), "nc": n.get("c", [])})
    if len(nd):
        nd["n5"] = nd["nc"] / nd["nc"].shift(5) - 1
        nd["n20"] = nd["nc"] / nd["nc"].shift(20) - 1
        nd["nab50"] = (nd["nc"] > nd["nc"].rolling(50, min_periods=40).mean()).astype(float)
        df = df.merge(nd[["d", "n5", "n20", "nab50"]], on="d", how="left")
    else:
        df["n5"] = df["n20"] = df["nab50"] = np.nan
    vd = pd.DataFrame({"d": vx.get("d", []), "vix": vx.get("c", [])})
    if len(vd):
        vd["vix5"] = vd["vix"] / vd["vix"].shift(5) - 1
        df = df.merge(vd[["d", "vix", "vix5"]], on="d", how="left")
    else:
        df["vix"] = df["vix5"] = np.nan
    df[FCOLS] = df[FCOLS].astype("float32")
    df = df.replace([np.inf, -np.inf], np.nan)
    return df.sort_values(["d", "sym"]).reset_index(drop=True)


# ── training + honest testing ─────────────────────────────────────────────

def _model():
    from sklearn.ensemble import HistGradientBoostingClassifier
    return HistGradientBoostingClassifier(max_iter=250, learning_rate=0.05, max_leaf_nodes=31, min_samples_leaf=200,
                                          l2_regularization=1.0, random_state=7)


def _top_rate(p, y, share=0.10):
    import numpy as np
    k = max(1, int(len(p) * share))
    i = np.argsort(-p)[:k]
    return float(y[i].mean())


def _daily_top(df, score, n=10):
    """Average hit rate if you took the n highest-scored stocks each day (how the list would actually be used)."""
    t = df.assign(_s=score).sort_values(["d", "_s"], ascending=[True, False]).groupby("d").head(n)
    return float(t["y"].mean()), int(t["d"].nunique())


def train(data=None, n_top=25):
    import numpy as np
    from sklearn.metrics import roc_auc_score
    from sklearn.inspection import permutation_importance
    t0 = time.time()
    df = build_dataset(data)
    lab = df[df["y"].notna()]
    dates = sorted(lab["d"].unique())
    if len(dates) < 120:
        raise RuntimeError("Not enough history to train (%d days)." % len(dates))
    cut = dates[int(len(dates) * (1 - TEST_SHARE))]
    emb = dates[max(0, dates.index(cut) - EMBARGO)]
    tr, te = lab[lab["d"] < emb], lab[lab["d"] >= cut]
    m = _model().fit(tr[FCOLS], tr["y"].astype(int))
    p = m.predict_proba(te[FCOLS])[:, 1]
    y = te["y"].values
    base = float(y.mean())
    mom = te["r20"].fillna(-9).values
    auc = float(roc_auc_score(y, p)) if 0 < y.sum() < len(y) else None
    top10_daily, ndays = _daily_top(te, p, 10)
    mom10_daily, _ = _daily_top(te, mom, 10)
    buckets = []
    qs = np.quantile(p, np.linspace(0, 1, 11))
    for i in range(10):
        sel = (p >= qs[i]) & (p <= qs[i + 1]) if i == 9 else (p >= qs[i]) & (p < qs[i + 1])
        if sel.sum():
            buckets.append({"bucket": i + 1, "pred": round(float(p[sel].mean()) * 100, 1), "actual": round(float(y[sel].mean()) * 100, 1), "n": int(sel.sum())})
    sub = te.sample(min(15000, len(te)), random_state=3)
    imp = permutation_importance(m, sub[FCOLS], sub["y"].astype(int), scoring="roc_auc", n_repeats=3, random_state=3, n_jobs=1)
    labels = dict(FEATURES)
    importance = sorted([{"feature": f, "label": labels[f], "score": round(float(v) * 100, 2)} for f, v in zip(FCOLS, imp.importances_mean)],
                        key=lambda r: -r["score"])
    # final model on everything, scoring the latest day
    final = _model().fit(lab[FCOLS], lab["y"].astype(int))
    last = df["d"].max()
    today = df[df["d"] == last].copy()
    today["p"] = final.predict_proba(today[FCOLS])[:, 1]
    all_base = float(lab["y"].mean())
    today = today.sort_values("p", ascending=False)

    def row(r):
        return {"sym": r["sym"], "sector": r["ind"], "prob": round(float(r["p"]) * 100, 1), "lift": round(float(r["p"]) / all_base, 2) if all_base else None,
                "close": round(float(r["close"]), 2), "r5": _pct(r["r5"]), "r20": _pct(r["r20"]), "rsi": _num(r["rsi"], 1),
                "volx": _num(r["volx"], 2), "dhi": _pct(r["dhi"]), "brk": bool(r["brk"] == 1), "sec20": _pct(r["sec20"])}
    out = {"built": now_ist().strftime("%d %b %Y, %I:%M %p"), "session": last, "secs": round(time.time() - t0, 1),
           "target": {"up": TARGET * 100, "down": STOP * 100, "days": DAYS},
           "rows": int(len(lab)), "stocks": int(lab["sym"].nunique()), "train": [tr["d"].min(), tr["d"].max(), int(len(tr))],
           "test": [te["d"].min(), te["d"].max(), int(len(te)), ndays],
           "metrics": {"auc": _num(auc, 3), "base": round(base * 100, 1), "top10_daily": round(top10_daily * 100, 1),
                       "momentum10_daily": round(mom10_daily * 100, 1), "top_decile": round(_top_rate(p, y) * 100, 1),
                       "lift": round(top10_daily / base, 2) if base else None},
           "calibration": buckets, "importance": importance, "base_all": round(all_base * 100, 1),
           "top": [row(r) for _, r in today.head(n_top).iterrows()],
           "scores": {r["sym"]: round(float(r["p"]) * 100, 1) for _, r in today.iterrows()},
           "ranks": {r["sym"]: i + 1 for i, (_, r) in enumerate(today.iterrows())}, "universe_today": int(len(today))}
    mt = out["metrics"]
    if mt["lift"] and mt["lift"] >= 1.25 and mt["top10_daily"] >= mt["momentum10_daily"] + 1:
        out["verdict"] = ["good", "The model's daily top 10 hit the target clearly more often than average and than a simple momentum list on dates it never saw."]
    elif mt["lift"] and mt["lift"] >= 1.08:
        out["verdict"] = ["weak", "A small edge over average on unseen dates — useful as one input, not on its own."]
    else:
        out["verdict"] = ["none", "No real edge over average on unseen dates yet — treat the scores as experimental."]
    out["nifty"] = nifty_range(data)
    _db().save_screener_results("ml_brain", out)
    return out


def _pct(v):
    return None if v is None or (isinstance(v, float) and math.isnan(v)) else round(float(v) * 100, 2)


def _num(v, nd=2):
    return None if v is None or (isinstance(v, float) and math.isnan(v)) else round(float(v), nd)


# ── Nifty tomorrow: calibrated from India VIX ─────────────────────────────

def nifty_range(data=None):
    import numpy as np
    import eod
    data = data or eod.get(wait=False) or {}
    idx = data.get("index") or {}
    n, vx = idx.get("NIFTY") or {}, idx.get("VIX") or {}
    vmap = dict(zip(vx.get("d", []), vx.get("c", [])))
    d, h, l, c = n.get("d", []), n.get("h", []), n.get("l", []), n.get("c", [])
    rng, mv, used = [], [], []
    for i in range(1, len(d)):
        v = vmap.get(d[i - 1])
        if not v or not c[i - 1]:
            continue
        exp = v / 100 / math.sqrt(252)                        # one day's move implied by VIX
        rng.append((h[i] - l[i]) / c[i - 1] / exp)
        mv.append(abs(c[i] / c[i - 1] - 1) / exp)
        used.append(d[i])
    if len(rng) < 120 or not d or not vmap.get(d[-1]):
        return None
    k = int(len(rng) * 0.7)
    cover = {}
    for name, xs in (("range", rng), ("move", mv)):
        q = float(np.quantile(xs[:k], 0.7))
        cover[name] = round(float(np.mean(np.array(xs[k:]) <= q)) * 100)   # how often the 70% band held on later days
    v, last = vmap[d[-1]], c[-1]
    exp = v / 100 / math.sqrt(252) * last
    q = lambda xs, p: float(np.quantile(xs, p))
    return {"date": d[-1], "close": round(last, 2), "vix": round(v, 2), "implied_pts": round(exp),
            "range_typical": round(q(rng, 0.5) * exp), "range_70": round(q(rng, 0.7) * exp),
            "move_typical": round(q(mv, 0.5) * exp), "move_70": round(q(mv, 0.7) * exp), "move_90": round(q(mv, 0.9) * exp),
            "band_70": [round(last - q(mv, 0.7) * exp), round(last + q(mv, 0.7) * exp)],
            "checked": cover, "days": len(rng), "check_days": len(rng) - k}


# ── Step 0: daily history snapshots ───────────────────────────────────────

def snapshot(n=None):
    """Compact end-of-day record of what our features showed; kept ~400 days."""
    n = n or now_ist()
    snap = {"at": n.strftime("%H:%M")}
    try:
        import market_regime
        mr = market_regime.get() or {}
        snap["mood"] = {k: mr.get(k) for k in ("state", "label", "nifty", "vix", "above50_pct", "score") if k in mr}
    except Exception as e:
        snap["mood_err"] = str(e)[:80]
    try:
        import sector_pulse
        v = sector_pulse.view()
        live = v.get("live") or {}
        snap["breadth"] = live.get("breadth")
        snap["sectors"] = {s["label"]: [s.get("avg"), s.get("adv"), s.get("dec"), s.get("flow_x")] for s in live.get("sectors") or []}
    except Exception as e:
        snap["sectors_err"] = str(e)[:80]
    try:
        import options_radar
        o = options_radar.oi_chain("NIFTY")
        snap["nifty_oi"] = {k: o.get(k) for k in ("expiry", "spot", "pcr", "support", "resistance", "support2", "resistance2")}
    except Exception as e:
        snap["oi_err"] = str(e)[:80]
    try:
        import stock_of_day
        rows = (stock_of_day.view().get("rows") or [])
        snap["sotd"] = [[r.get("symbol"), r.get("hits")] for r in rows]
    except Exception as e:
        snap["sotd_err"] = str(e)[:80]
    db = _db()
    h, _ = db.get_screener_results("ml_history")
    h = h if isinstance(h, dict) else {}
    h[n.date().isoformat()] = snap
    keep = sorted(h)[-400:]
    db.save_screener_results("ml_history", {k: h[k] for k in keep})
    ok = sum(1 for k in ("mood", "sectors", "nifty_oi", "sotd") if snap.get(k))
    _beat("ml_history", ok >= 2, "%d of 4 parts saved" % ok)
    return snap


def history_status():
    h, _ = _db().get_screener_results("ml_history")
    h = h if isinstance(h, dict) else {}
    parts = {"mood": "Market mood", "sectors": "Sector Pulse (sectors & breadth)", "nifty_oi": "Nifty open interest", "sotd": "Stock of the Day picks"}
    return {"days": len(h), "first": min(h) if h else None, "last": max(h) if h else None,
            "parts": [{"key": k, "label": lab, "days": sum(1 for s in h.values() if s.get(k))} for k, lab in parts.items()]}


# ── page data + schedule ──────────────────────────────────────────────────

def view():
    d, _ = _db().get_screener_results("ml_brain")
    out = {"model": d if isinstance(d, dict) else None, "busy": _st["busy"], "error": _st["err"], "history": history_status()}
    try:
        import stock_of_day
        rows = stock_of_day.view().get("rows") or []
        if out["model"] and rows:
            sc, rk = out["model"].get("scores") or {}, out["model"].get("ranks") or {}
            out["sotd"] = sorted([{"sym": r.get("symbol"), "hits": r.get("hits"), "prob": sc.get(r.get("symbol")), "rank": rk.get(r.get("symbol"))}
                                  for r in rows], key=lambda x: -(x["prob"] if x["prob"] is not None else -1))
    except Exception:
        pass
    if out["model"]:
        out["model"] = {k: v for k, v in out["model"].items() if k not in ("scores", "ranks")}
    return out


def retrain_bg():
    if _st["busy"]:
        return False

    def go():
        _st["busy"], _st["err"] = True, None
        try:
            with _lock:
                m = train()
            _beat("ml_train", True, "%s rows · AUC %s · top-10 hit %s%% vs %s%% base" % (m["rows"], m["metrics"]["auc"], m["metrics"]["top10_daily"], m["metrics"]["base"]))
        except Exception as e:
            _st["err"] = str(e)[:200]
            _beat("ml_train", False, str(e)[:160])
            print(f"[ML] train: {e}")
        finally:
            _st["busy"] = False
    threading.Thread(target=go, daemon=True, name="ml-train").start()
    return True


def _loop():
    time.sleep(300)
    while True:
        try:
            import eod
            n = now_ist()
            d, _ = _db().get_screener_results("ml_brain")
            data = eod.get(wait=False)
            sess = ((data or {}).get("index") or {}).get("NIFTY", {}).get("d", [None])[-1] if data else None
            import jobs
            if data and sess and (not isinstance(d, dict) or d.get("session") != sess) and not _st["busy"] and not jobs.market_busy(n):
                retrain_bg()                                   # new daily prices → retrain (about a minute), outside market hours
            h, _ = _db().get_screener_results("ml_history")
            if n.weekday() < 5 and n.time() >= dt.time(15, 40) and not (isinstance(h, dict) and n.date().isoformat() in h):
                try:
                    import daytrader_core as core
                    trading = core.trading_day(n.date())[0]
                except Exception:
                    trading = True
                if trading:
                    snapshot(n)
        except Exception as e:
            print(f"[ML] loop: {e}")
        time.sleep(600)


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="ml").start()
