"""Morning auto-run of the stock scanners.

At 8:00 AM IST (SCANNER_AUTO_AT to change it) every scanner in the screener family is run once,
one after another, and its results saved — so the scanner pages open with the previous session's
closing data already scanned.

It runs on a morning only when there is a new closing session to scan: Tuesday–Saturday after a
trading day (Saturday picks up Friday's close). Sunday and Monday would scan the same Friday
close again, so they are skipped, as are mornings after NSE holidays. If the server was asleep or
restarting at 8:00, the run starts as soon as it is back (until 3 PM). What was done is kept in the
database, so a restart never repeats a finished run.

Day Trader has its own schedule (4:20 PM daily scan, 9:50 / 11:00 AM opening-range scans), and
the Chartink comparator runs live in seconds, so neither is part of this run.
"""
import datetime as dt
import os
import threading
import time
import traceback

# Wyckoff first: it is the scanner every signed-in user can open.
ORDER = ("india_wyckoff", "india", "india_next500", "india_master", "india_smallmid_master",
         "india_microcap", "india_hidden_gems", "india_multibagger", "us")
LABELS = {"india_wyckoff": "Wyckoff", "india": "Stock Screener (Nifty 500)", "india_next500": "Stock Screener (next 500)",
          "india_master": "Master Screener", "india_smallmid_master": "Small/Mid Master", "india_microcap": "Micro Cap",
          "india_hidden_gems": "Hidden Gems", "india_multibagger": "Multibagger Signal", "us": "Stock Screener (S&P 500)"}
STATE_KEY = "scanner_auto_state"
CATCH_UP_UNTIL = dt.time(15, 0)

_st = {"started": False, "running": False, "current": None, "run_one": None}
_lock = threading.Lock()


def run_at():
    try:
        h, m = (os.environ.get("SCANNER_AUTO_AT") or "08:00").strip().split(":")
        return dt.time(int(h), int(m))
    except Exception:
        return dt.time(8, 0)


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def last_session(today):
    """The latest trading day before `today` (whose close is what a morning scan sees)."""
    d = today - dt.timedelta(days=1)
    for _ in range(10):
        if _trading(d):
            return d
        d -= dt.timedelta(days=1)
    return d


def due(n, state):
    """Should a run start now? -> (bool, session date)."""
    if not (run_at() <= n.time() < CATCH_UP_UNTIL):
        return False, None
    sess = last_session(n.date())
    return state.get("session") != sess.isoformat(), sess


def _load():
    try:
        from database import get_screener_results
        d, _ = get_screener_results(STATE_KEY)
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _save(st):
    try:
        from database import save_screener_results
        save_screener_results(STATE_KEY, st)
    except Exception as e:
        print(f"[ScannerAuto] could not save state: {e}")


def _keep_awake():
    """Azure puts an idle site to sleep, which would kill a long scan. While the run lasts, visit our
    own public address every 4 minutes so the site counts as busy."""
    import urllib.request
    url = (os.environ.get("SITE_URL") or "https://marketwisdom.co.in").rstrip("/") + "/api/version"
    while _st["running"]:
        try:
            urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "MarketWisdom-keepawake"}), timeout=20).read()
        except Exception:
            pass
        for _ in range(24):
            if not _st["running"]:
                return
            time.sleep(10)


def run_all(session=None, who="auto"):
    """Run every scanner, one by one. `run_one(market)` blocks and returns (ok, message)."""
    with _lock:
        if _st["running"]:
            return False
        _st["running"] = True
    if os.environ.get("MW_NO_POLLERS") != "1":
        threading.Thread(target=_keep_awake, daemon=True, name="scanner-keepawake").start()
    n = now_ist()
    state = _load()
    state.update(session=(session or last_session(n.date())).isoformat(), started=n.strftime("%d %b %Y %I:%M %p"),
                 finished=None, by=who, results={})
    _save(state)
    try:
        todo = list(ORDER)
        for attempt in (1, 2):                       # one retry for anything that failed
            failed = []
            for m in todo:
                _st["current"] = m
                t0 = time.time()
                try:
                    ok, msg = _st["run_one"](m)
                except Exception as e:
                    ok, msg = False, str(e)[:160]
                    print(f"[ScannerAuto] {m}: {traceback.format_exc()}")
                state["results"][m] = {"ok": ok, "msg": (msg or "")[:160], "secs": round(time.time() - t0),
                                       "at": now_ist().strftime("%I:%M %p"), "attempt": attempt}
                _save(state)
                if not ok:
                    failed.append(m)
            if not failed:
                break
            todo = failed
            time.sleep(60)
        state["finished"] = now_ist().strftime("%d %b %Y %I:%M %p")
        _save(state)
        try:
            import jobs
            bad = [m for m, r in state["results"].items() if not r["ok"]]
            jobs.beat("scanner_auto", not bad, "%d scanners done" % len(state["results"]) if not bad
                      else "failed: " + ", ".join(LABELS.get(m, m) for m in bad))
        except Exception:
            pass
        print(f"[ScannerAuto] done: " + ", ".join(f"{m}={'ok' if r['ok'] else 'FAILED'} ({r['secs']}s)"
                                                   for m, r in state["results"].items()))
        return True
    finally:
        _st["running"] = False
        _st["current"] = None


def _loop():
    time.sleep(90)                                   # let the app finish starting
    while True:
        try:
            n = now_ist()
            go, sess = due(n, _load())
            if go and not _st["running"]:
                print(f"[ScannerAuto] starting the morning run for the {sess} close")
                run_all(sess)
        except Exception as e:
            print(f"[ScannerAuto] loop: {e}")
        time.sleep(60)


def ensure_started(run_one):
    _st["run_one"] = run_one
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1" or os.environ.get("SCANNER_AUTO", "1") == "0":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="scanner-auto").start()


def status():
    st = _load()
    return {"run_at": run_at().strftime("%H:%M"), "running": _st["running"], "current": LABELS.get(_st["current"]),
            "session": st.get("session"), "started": st.get("started"), "finished": st.get("finished"), "by": st.get("by"),
            "results": [dict(scanner=LABELS.get(m, m), **(st.get("results") or {}).get(m, {})) for m in ORDER
                        if m in (st.get("results") or {})]}
