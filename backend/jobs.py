"""Health register for the background jobs.

Every job calls beat(name, ok, note) when it finishes a run. The admin health page shows, per job,
the last successful run, the last error and whether it is overdue; a failure (or a job going quiet
when it should be running) sends one Telegram message to the admin, at most once an hour per job.
"""
import datetime as dt
import os
import threading
import time

# name: (label, how often it should succeed in minutes while it is supposed to run, when it runs)
JOBS = {
    "scanner_auto": ("Morning scanner run (8 AM)", 26 * 60, "8:00 AM after each trading day"),
    "stock_of_day": ("Stock of the Day (9 AM)", 26 * 60, "9:00 AM daily"),
    "eod_data": ("Daily prices for Nifty 500", 26 * 60, "after 4:30 PM on trading days"),
    "track_record": ("Scanner track record", 26 * 60, "7:00 PM daily"),
    "swing": ("Swing trade scanner", 26 * 60, "after the daily prices update"),
    "fno_positioning": ("F&O positioning + delivery", 26 * 60, "evening, after NSE files"),
    "ipo": ("IPO & GMP", 45, "every 30 min, 7 AM–11 PM"),
    "oi_writers": ("Nifty option OI readings", 10, "every 3 min in market hours"),
    "paper_orders": ("Paper Trading SL/target watcher", 5, "every 5 s in market hours"),
    "fo_bhav": ("NSE end-of-day F&O file", 26 * 60, "evening on trading days"),
    "daytrader": ("Day Trader scans", 26 * 60, "9:50 / 11:00 AM and 4:20 PM"),
    "telegram": ("Telegram alerts", None, "when there is something to send"),
    "tg_global": ("Global market snapshot → Telegram", 4 * 60, "6, 8, 9:13 AM, 12, 3, 6, 9, 11 PM"),
    "sd2": ("Nifty SD2 strangle record", 70 * 60, "9:21 AM and 3:01 PM on trading days"),
    "mf_board": ("Mutual funds — top funds by category", 26 * 60, "7:00 AM daily"),
    "tg_gann": ("Gann angle levels → Telegram", 70 * 60, "9:16 AM on trading days"),
    "tg_weekend": ("Weekend wrap → Telegram", 8 * 24 * 60, "12:00 PM Saturday and Sunday"),
    "tg_recap": ("Daily recap → Telegram", 70 * 60, "8:00 PM on trading days"),
    "sd2m": ("Modified SD2 (with adjustments) record", 70 * 60, "every 2 min 9:22 AM–3 PM, closed after 3 PM"),
    "ml_train": ("Market Brain — ML model retrain", 70 * 60, "every evening after the daily prices"),
    "ml_history": ("Market Brain — daily history snapshot", 70 * 60, "3:40 PM on trading days"),
    "angel_ws": ("Angel One live price stream", 5, "9:00 AM–3:45 PM on trading days"),
}
MARKET_ONLY = {"oi_writers", "paper_orders", "angel_ws"}
DAYTIME_ONLY = {"ipo", "tg_global"}
_mem = {}
_lock = threading.Lock()
_last_save = [0.0]
_last_alert = {}


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def market_busy(n=None):
    """True from 9:00 AM to 3:35 PM on NSE trading days. Heavy jobs (a year of minute prices, model training)
    wait until after that, so pages and live strategies stay fast and Angel One's limits stay free."""
    n = n or now_ist()
    try:
        import daytrader_core as core
        trading = core.trading_day(n.date())[0]
    except Exception:
        trading = n.weekday() < 5
    return trading and dt.time(9, 0) <= n.time() <= dt.time(15, 35)


def _db_load():
    try:
        from database import get_screener_results
        d, _ = get_screener_results("jobs_health")
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _db_save(force=False):
    if not force and time.time() - _last_save[0] < 60:
        return
    _last_save[0] = time.time()
    try:
        from database import save_screener_results
        save_screener_results("jobs_health", dict(_mem))
    except Exception:
        pass


def beat(name, ok=True, note=None, items=None):
    """Record one run of a job."""
    n = now_ist().strftime("%Y-%m-%d %H:%M:%S")
    with _lock:
        if not _mem:
            _mem.update(_db_load())
        j = _mem.setdefault(name, {"runs": 0, "fails": 0})
        j["runs"] += 1
        j["last_run"] = n
        if ok:
            j["last_ok"] = n
            j["fail_streak"] = 0
            if note is not None:
                j["note"] = str(note)[:200]
            if items is not None:
                j["items"] = items
        else:
            j["fails"] += 1
            j["fail_streak"] = j.get("fail_streak", 0) + 1
            j["last_error"] = str(note or "failed")[:300]
            j["last_error_at"] = n
    _db_save(force=not ok)
    if not ok:
        alert(name, "❌ %s failed: %s" % (JOBS.get(name, (name,))[0], str(note or "")[:300]))


def alert(name, text):
    if time.time() - _last_alert.get(name, 0) < 3600:
        return
    _last_alert[name] = time.time()
    try:
        import telegram_push
        telegram_push.admin("🩺 Market Wisdom · " + text)
    except Exception as e:
        print(f"[Jobs] alert: {e}")


def _expected_now(name, n):
    if name in MARKET_ONLY:
        try:
            import daytrader_core as core
            trading = core.trading_day(n.date())[0]
        except Exception:
            trading = n.weekday() < 5
        return trading and dt.time(9, 20) <= n.time() <= dt.time(15, 25)
    if name in DAYTIME_ONLY:
        return dt.time(7, 30) <= n.time() <= dt.time(22, 45)
    return True


def status():
    n = now_ist()
    with _lock:
        if not _mem:
            _mem.update(_db_load())
        data = dict(_mem)
    out = []
    for name, (label, every, when) in JOBS.items():
        j = data.get(name) or {}
        last_ok = j.get("last_ok")
        age = None
        if last_ok:
            age = (n - dt.datetime.strptime(last_ok, "%Y-%m-%d %H:%M:%S")).total_seconds() / 60
        state = "ok"
        if j.get("fail_streak"):
            state = "failing"
        elif every and _expected_now(name, n) and (age is None or age > every):
            state = "late" if last_ok else "unknown"
        elif not j:
            state = "unknown"
        out.append({"name": name, "label": label, "when": when, "state": state, "last_ok": last_ok,
                    "age_min": round(age) if age is not None else None, "last_error": j.get("last_error"),
                    "last_error_at": j.get("last_error_at"), "note": j.get("note"), "runs": j.get("runs", 0),
                    "fails": j.get("fails", 0)})
    return {"jobs": out, "now": n.strftime("%d %b %Y, %I:%M %p"),
            "telegram": bool(os.environ.get("TELEGRAM_BOT_TOKEN") and os.environ.get("TELEGRAM_ADMIN_CHAT_ID"))}


def watch_late():
    """Called every few minutes: tell the admin once when a job that should be running has gone quiet."""
    for j in status()["jobs"]:
        if j["state"] == "late":
            alert("late:" + j["name"], "⏰ %s hasn't run since %s (expected: %s)." % (j["label"], j["last_ok"] or "never", j["when"]))
