"""Daily prices (open/high/low/close/volume, ~2 years) for the Nifty 500, with each stock's industry.

One shared store for the swing-trade scanner, sector strength, market mood, historical odds and the
scanner track record. Downloaded from Yahoo after the close (4:40 PM IST on trading days) and kept on
local disk, so a restart doesn't download it again. Other symbols (e.g. micro caps a scanner picked)
can be fetched on demand with extra().
"""
import datetime as dt
import io
import os
import pickle
import threading
import time
import urllib.request

PERIOD = "2y"
BATCH = 100
CACHE = os.environ.get("MW_EOD_CACHE", "/tmp/mw_eod.pkl")
INDEXES = {"NIFTY": "^NSEI", "VIX": "^INDIAVIX", "BANKNIFTY": "^NSEBANK"}
REFRESH_AFTER = dt.time(16, 40)
_mem = {"data": None, "loading": False, "extra": {}}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def last_session(n=None):
    """The latest session whose close should be in the data now."""
    n = n or now_ist()
    d = n.date()
    if not (_trading(d) and n.time() >= REFRESH_AFTER):
        d -= dt.timedelta(days=1)
    for _ in range(10):
        if _trading(d):
            return d
        d -= dt.timedelta(days=1)
    return d


def universe():
    """[(symbol, company, industry)] for the Nifty 500 (NSE's list; kept a week)."""
    try:
        from database import get_screener_results, save_screener_results
        u, _ = get_screener_results("eod_universe")
        if isinstance(u, dict) and u.get("rows") and time.time() - u.get("at", 0) < 7 * 86400:
            return [tuple(r) for r in u["rows"]]
    except Exception:
        u = None
    rows = []
    try:
        import pandas as pd
        req = urllib.request.Request("https://archives.nseindia.com/content/indices/ind_nifty500list.csv",
                                     headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120"})
        with urllib.request.urlopen(req, timeout=15) as r:
            df = pd.read_csv(io.StringIO(r.read().decode("utf-8")))
        for _, x in df.iterrows():
            s = str(x.get("Symbol") or "").strip()
            if s:
                rows.append((s, str(x.get("Company Name") or s).strip(), str(x.get("Industry") or "Other").strip()))
    except Exception as e:
        print(f"[EOD] Nifty 500 list: {e}")
    if len(rows) < 100:
        if isinstance(u, dict) and u.get("rows"):
            return [tuple(r) for r in u["rows"]]
        try:
            import screener
            rows = [(s, s, "Other") for s in screener.NIFTY_FALLBACK]
        except Exception:
            rows = []
    else:
        try:
            from database import save_screener_results
            save_screener_results("eod_universe", {"rows": rows, "at": time.time()})
        except Exception:
            pass
    return rows


def download(tickers, period=PERIOD):
    """{yahoo_ticker: {'d': [date iso], 'o','h','l','c','v': [floats]}}"""
    import yfinance as yf
    out = {}
    for i in range(0, len(tickers), BATCH):
        part = tickers[i:i + BATCH]
        for attempt in range(2):
            try:
                df = yf.download(part, period=period, interval="1d", group_by="ticker", threads=True,
                                 progress=False, auto_adjust=False)
                break
            except Exception as e:
                df = None
                print(f"[EOD] batch {i}: {e}")
                time.sleep(3)
        if df is None or getattr(df, "empty", True):
            continue
        for t in part:
            try:
                sub = df[t] if getattr(df.columns, "nlevels", 1) > 1 else df
                sub = sub.dropna(subset=["Close"])
                if len(sub) < 30:
                    continue
                out[t] = {"d": [x.date().isoformat() for x in sub.index], "o": [float(x) for x in sub["Open"]],
                          "h": [float(x) for x in sub["High"]], "l": [float(x) for x in sub["Low"]],
                          "c": [float(x) for x in sub["Close"]], "v": [float(x) for x in sub["Volume"]]}
            except Exception:
                continue
        time.sleep(1)
    return out


def _fresh(data):
    if not data:
        return False
    nifty = (data.get("index") or {}).get("NIFTY") or {}
    return bool(nifty.get("d")) and nifty["d"][-1] >= last_session().isoformat()


def refresh():
    """Download everything again. Returns the data."""
    t0 = time.time()
    uni = universe()
    syms = [u[0] for u in uni]
    raw = download([s + ".NS" for s in syms])
    idx = download(list(INDEXES.values()))
    data = {"at": now_ist().strftime("%d %b %Y, %I:%M %p"), "session": last_session().isoformat(),
            "stocks": {s: raw[s + ".NS"] for s in syms if s + ".NS" in raw},
            "info": {u[0]: {"name": u[1], "industry": u[2]} for u in uni},
            "index": {k: idx.get(v) for k, v in INDEXES.items()}}
    ok = len(data["stocks"]) > 0.6 * max(len(syms), 1) and data["index"].get("NIFTY")
    try:
        import jobs
        jobs.beat("eod_data", bool(ok), "%d of %d stocks in %ds" % (len(data["stocks"]), len(syms), time.time() - t0)
                  if ok else "only %d of %d stocks downloaded" % (len(data["stocks"]), len(syms)))
    except Exception:
        pass
    if ok:
        _mem["data"] = data
        try:
            with open(CACHE + ".tmp", "wb") as f:
                pickle.dump(data, f)
            os.replace(CACHE + ".tmp", CACHE)
        except Exception as e:
            print(f"[EOD] cache write: {e}")
    return data if ok else (_mem["data"] or data)


def get(wait=True):
    """The shared data; downloads it if missing (blocking when `wait`), refreshes in the background when old."""
    d = _mem["data"]
    if d is None and os.path.exists(CACHE):
        try:
            with open(CACHE, "rb") as f:
                d = _mem["data"] = pickle.load(f)
        except Exception:
            d = None
    if _fresh(d):
        return d
    if d is None and wait:
        with _lock:
            if _mem["data"] is None:
                return refresh()
            return _mem["data"]
    refresh_soon()
    return d


def refresh_soon():
    if _mem["loading"]:
        return
    _mem["loading"] = True

    def run():
        try:
            refresh()
            after_refresh()
        except Exception as e:
            print(f"[EOD] refresh: {e}")
            try:
                import jobs
                jobs.beat("eod_data", False, str(e)[:200])
            except Exception:
                pass
        finally:
            _mem["loading"] = False
    threading.Thread(target=run, daemon=True, name="eod-refresh").start()


def after_refresh():
    """Everything that is computed from the new daily prices."""
    for mod, fn in (("swing", "build"), ("track_record", "evaluate")):
        try:
            getattr(__import__(mod), fn)()
        except Exception as e:
            print(f"[EOD] {mod}.{fn}: {e}")


def extra(symbols, period="6mo"):
    """Prices for symbols outside the Nifty 500 (kept for 6 hours)."""
    want = [s for s in symbols if s not in (_mem["data"] or {}).get("stocks", {})
            and time.time() - _mem["extra"].get(s, (0, None))[0] > 6 * 3600]
    if want:
        got = download([s + ".NS" for s in want], period)
        for s in want:
            _mem["extra"][s] = (time.time(), got.get(s + ".NS"))
    stocks = (_mem["data"] or {}).get("stocks", {})
    return {s: stocks.get(s) or _mem["extra"].get(s, (0, None))[1] for s in symbols}


def series(sym):
    d = _mem["data"] or {}
    return (d.get("stocks") or {}).get(sym) or (d.get("index") or {}).get(sym) or _mem["extra"].get(sym, (0, None))[1]


def _loop():
    time.sleep(120)
    while True:
        try:
            if not _fresh(_mem["data"]) and not _mem["loading"]:
                n = now_ist()
                if n.time() >= REFRESH_AFTER or n.time() < dt.time(8, 30) or _mem["data"] is None:
                    refresh_soon()
            _evening_jobs()
            import jobs
            jobs.watch_late()
        except Exception as e:
            print(f"[EOD] loop: {e}")
        time.sleep(300)


_evening = {"day": None}


def _evening_jobs():
    """After NSE publishes its evening files (~7:15 PM): F&O positioning + delivery, then the swing list
    again with them. In the morning, rebuild the swing list if the server slept through the evening."""
    n = now_ist()
    day = n.date().isoformat()
    if _trading(n.date()) and n.time() >= dt.time(19, 15) and _evening["day"] != day and _fresh(_mem["data"]):
        _evening["day"] = day
        for mod, fn in (("fno_positioning", "build"), ("swing", "build")):
            try:
                getattr(__import__(mod), fn)()
            except Exception as e:
                print(f"[EOD] evening {mod}: {e}")
                try:
                    import jobs
                    jobs.beat(mod if mod != "fno_positioning" else "fno_positioning", False, str(e)[:200])
                except Exception:
                    pass
    if dt.time(7, 30) <= n.time() <= dt.time(9, 0) and _fresh(_mem["data"]):
        try:
            import swing
            d = swing.get() or {}
            if d.get("session") != _mem["data"]["index"]["NIFTY"]["d"][-1]:
                import fno_positioning
                fno_positioning.build()
                swing.build()
        except Exception as e:
            print(f"[EOD] morning swing: {e}")


_started = [False]


def ensure_started():
    if _started[0] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _started[0] = True
    threading.Thread(target=_loop, daemon=True, name="eod-loop").start()
