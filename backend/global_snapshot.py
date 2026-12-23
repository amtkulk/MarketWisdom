"""Global market snapshot posted to the Telegram channel at fixed times, Monday to Friday (IST):
6:00 AM, 8:00 AM, 9:13 AM, 12:00 PM, 3:00 PM, 6:00 PM, 9:00 PM and 11:00 PM. Nothing on Saturday or Sunday.
Order: Dow & Nasdaq futures, Asia, commodities, currencies, Europe, then the US markets.

Uses the same data as the Global Market page (/api/global_market). Each slot is posted once a day;
what was sent is kept in the database, so a restart never posts twice. If the server was asleep at a
slot it still posts up to 45 minutes late, and skips it after that (an old snapshot isn't useful).
"""
import datetime as dt
import os
import sys
import threading
import time

SLOTS = ((6, 0), (8, 0), (9, 13), (12, 0), (15, 0), (18, 0), (21, 0), (23, 0))
LATE_OK = 45            # minutes
FUTURES = ("Dow Futures", "Nasdaq Futures")         # shown first, in this order
TITLES = {
    (6, 0): "🌅 Good morning — how the world closed overnight",
    (8, 0): "☕ Before the Indian open — Asia is trading",
    (9, 13): "🔔 Indian market opens in 2 minutes",
    (12, 0): "🕛 Midday global check",
    (15, 0): "⏳ Last half hour in India — Europe is open",
    (18, 0): "🌆 After the Indian close",
    (21, 0): "🇺🇸 US market is open",
    (23, 0): "🌙 Late night global check",
}
INDIA_SLOTS = ((8, 0), (9, 13))                     # morning posts also carry FII positions + Nifty PCR
_st = {"started": False}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def fetch():
    """The Global Market page's data, fetched inside the server."""
    app = sys.modules.get("app")
    if not app:
        import app                                   # noqa: F401  (in tests)
        app = sys.modules["app"]
    r = app.app.test_client().get("/api/global_market")
    if r.status_code != 200:
        raise RuntimeError("global market data unavailable (HTTP %s)" % r.status_code)
    return r.get_json()


def _chg_text(price, chg, index=False):
    """'+650 pts' for indices, '+12.40' for commodities, '+0.12' for currencies (decimals by size)."""
    nd = 0 if abs(price) >= 1000 else 2 if abs(price) >= 10 else 4
    sign = "+" if chg > 0 else "−" if chg < 0 else "±"
    return sign + "{:,.{}f}".format(abs(chg), nd) + (" pts" if index else "")


def _row(d, index=False):
    from telegram_push import esc
    p = d.get("price")
    if p in (None, "N/A"):
        return None
    try:
        pct = float(d.get("pct") or 0)
    except (TypeError, ValueError):
        pct = 0.0
    dot = "🟢" if pct > 0.05 else "🔴" if pct < -0.05 else "⚪"
    try:
        pf = float(p)
        price = "{:,.2f}".format(pf)
        chg = d.get("change")
        chg = float(chg) if chg not in (None, "", "N/A") else (pf - pf / (1 + pct / 100) if pct > -100 else 0.0)
        return "%s %s  <b>%s</b>  %s (%+.2f%%)" % (dot, esc(d.get("name")), price, _chg_text(pf, chg, index), pct)
    except (TypeError, ValueError):
        return "%s %s  <b>%s</b>  %+.2f%%" % (dot, esc(d.get("name")), str(p), pct)


def pcr_lines(data=None, today=None):
    """Nifty PCR for the current weekly and monthly expiry, from NSE's end-of-day F&O file."""
    import fo_bhav
    data = data if data is not None else fo_bhav.latest()
    exps = ((data or {}).get("symbols") or {}).get("NIFTY")
    if not exps:
        return []
    today = today or now_ist().date()
    wk, mo = fo_bhav.pick_expiries(list(exps), today)
    if not wk:
        return []

    def one(label, e):
        a = exps[e]
        pcr = round(a["pe"] / a["ce"], 2) if a.get("ce") else 0
        sig = "bullish (puts written)" if pcr > 1.2 else "bearish (calls written)" if pcr < 0.8 else "neutral"
        return "%s (%s): <b>%.2f</b> · %s" % (label, dt.date.fromisoformat(e).strftime("%d %b").lstrip("0"), pcr, sig)
    asof = dt.date.fromisoformat(data["trade_date"]).strftime("%d %b").lstrip("0") if data.get("trade_date") else ""
    out = ["📊 <b>Nifty PCR</b>" + (" — %s close" % asof if asof else "")]
    if wk == mo:
        out.append(one("Weekly = monthly", wk))
        nxt = sorted(e for e in exps if e[:7] > wk[:7])
        if nxt:
            nm = max(e for e in nxt if e[:7] == nxt[0][:7])
            out.append(one("Next monthly", nm))
    else:
        out.append(one("Weekly", wk))
        out.append(one("Monthly", mo))
    return out


def india_lines():
    """FII positions + Nifty PCR. Never raises: a missing piece is just left out."""
    out = []
    try:
        import fii_positions
        out += fii_positions.lines(fii_positions.latest())
    except Exception as e:
        print(f"[Global TG] FII positions: {e}")
    try:
        p = pcr_lines()
        if p:
            out += ([""] if out else []) + p
    except Exception as e:
        print(f"[Global TG] PCR: {e}")
    return out


def message(data, slot):
    from telegram_push import esc
    n = now_ist()
    lines = ["<b>%s</b>" % TITLES.get(slot, "🌍 Global markets"), "🕐 %s IST" % n.strftime("%d %b, %I:%M %p").replace(" 0", " "), ""]
    us = data.get("us") or []
    fut = [d for d in us if "futures" in str(d.get("name", "")).lower()]
    sections = (
        ("🇺🇸 US futures", [d for name in FUTURES for d in fut if d.get("name") == name]),
        ("🌏 Asia", (data.get("asia") or [])[:6]),
        ("🛢️ Commodities", (data.get("commodities") or [])[:5]),
        ("💱 Currencies", (data.get("currencies") or [])[:4]),
        ("🇪🇺 Europe", (data.get("europe") or [])[:4]),
        ("🇺🇸 US markets", [d for d in us if d not in fut][:5]),
    )
    for head, items in sections:                    # order asked for by the site owner
        idx = head.split(" ", 1)[1] in ("US futures", "Asia", "Europe", "US markets")
        rows = [x for x in (_row(d, idx and "VIX" not in str(d.get("name"))) for d in items) if x]
        if rows:
            lines.append("<b>%s</b>" % head)
            lines += rows
            lines.append("")
    if slot in INDIA_SLOTS:
        ind = india_lines()
        if ind:
            lines += ind + [""]
    mv = data.get("movers") or []
    if mv:
        lines.append("⚡ <b>Biggest moves:</b> " + ", ".join("%s %+.1f%%" % (esc(m.get("name")), float(m.get("pct") or 0)) for m in mv[:4]))
        lines.append("")
    news = [x for x in (data.get("news") or []) if x.get("headline")][:3]
    if news:
        lines.append("📰 <b>Top news</b>")
        for x in news:
            h = esc(x["headline"])
            lines.append("• " + ('<a href="%s">%s</a>' % (esc(x["link"]), h) if x.get("link") else h))
        lines.append("")
    lines.append("More: marketwisdom.co.in")
    return "\n".join(lines)


def post(slot=None):
    """Build and post one snapshot now. Returns True when Telegram accepted it."""
    import telegram_push as tg
    if not tg.configured("channel"):
        return False
    data = fetch()
    if not any(data.get(k) for k in ("us", "asia", "europe", "commodities")):
        raise RuntimeError("global market data came back empty")
    ok = tg.channel(message(data, slot or (now_ist().hour, now_ist().minute)), silent=slot in ((23, 0), (6, 0)))
    try:
        import jobs
        jobs.beat("tg_global", ok, "posted %s" % (("%d:%02d" % slot) if slot else "on demand") if ok else "Telegram refused the post")
    except Exception:
        pass
    return ok


def _sent():
    try:
        from database import get_screener_results
        d, _ = get_screener_results("tg_global_sent")
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _mark(day, slot):
    from database import save_screener_results
    d = _sent()
    d = {k: v for k, v in d.items() if k >= (now_ist().date() - dt.timedelta(days=3)).isoformat()}
    d.setdefault(day, [])
    key = "%d:%02d" % slot
    if key not in d[day]:
        d[day].append(key)
    save_screener_results("tg_global_sent", d)


def due(n=None, sent=None):
    """The slot to post now, if any."""
    n = n or now_ist()
    if n.weekday() >= 5:                            # no scheduled posts on Saturday or Sunday
        return None
    sent = _sent() if sent is None else sent
    done = set(sent.get(n.date().isoformat(), []))
    for h, m in SLOTS:
        t = dt.datetime.combine(n.date(), dt.time(h, m))
        if t <= n <= t + dt.timedelta(minutes=LATE_OK) and "%d:%02d" % (h, m) not in done:
            return (h, m)
    return None


def _loop():
    time.sleep(20)
    while True:
        try:
            import telegram_push as tg
            if tg.configured("channel"):
                slot = due()
                if slot:
                    with _lock:
                        if due() == slot:
                            _mark(now_ist().date().isoformat(), slot)     # mark first: never double-post
                            try:
                                post(slot)
                            except Exception as e:
                                print(f"[GlobalSnapshot] {e}")
                                import jobs
                                jobs.beat("tg_global", False, str(e)[:200])
        except Exception as e:
            print(f"[GlobalSnapshot] loop: {e}")
        time.sleep(30)


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="tg-global").start()
