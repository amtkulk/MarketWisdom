"""Daily market recap, posted to the Telegram channel at 8:00 PM IST on trading days.

  1. FII / DII cash-market activity (NSE provisional figures; Gemini with web search as a fallback)
  2. Nifty 50 and Bank Nifty: close, points and % for the day, day range
  3. Nifty options: were calls or puts written more aggressively today (change in open interest)
  4. India VIX
  5. USD/INR
  6. Nifty 50: top 3 gainers and top 3 losers
  7. Best and worst NSE sector index of the day

Prices come from Angel One (after the close its quotes hold the day's final values). Built once,
posted once per day (8:00-9:30 PM window). Nothing on weekends or market holidays.
"""
import datetime as dt
import os
import threading
import time

POST_AT, LATE_UNTIL = dt.time(20, 0), dt.time(21, 30)
_st = {"started": False}
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _trading(d):
    try:
        import daytrader_core as core
        return core.trading_day(d)[0]
    except Exception:
        return d.weekday() < 5


def _num(x):
    try:
        return float(str(x).replace(",", "").strip())
    except (TypeError, ValueError):
        return None


# ── 1. FII / DII ──────────────────────────────────────────────────────────

def parse_fiidii(data):
    """NSE /api/fiidiiTradeReact → {"date", "fii": {buy, sell, net}, "dii": {...}}."""
    out = {}
    for r in data or []:
        cat = str(r.get("category", "")).upper()
        key = "fii" if "FII" in cat or "FPI" in cat else "dii" if "DII" in cat else None
        if not key:
            continue
        out[key] = {"buy": _num(r.get("buyValue")), "sell": _num(r.get("sellValue")), "net": _num(r.get("netValue"))}
        if r.get("date"):
            try:
                out["date"] = dt.datetime.strptime(str(r["date"]).strip(), "%d-%b-%Y").date().isoformat()
            except ValueError:
                pass
    return out if out.get("fii") or out.get("dii") else None


def fii_dii(day):
    import ipo
    got = None
    try:
        got = parse_fiidii(ipo.nse_get("/api/fiidiiTradeReact"))
        if got:
            got["source"] = "NSE"
    except Exception as e:
        print(f"[Recap] FII/DII NSE: {e}")
    if got and got.get("date") == day.isoformat():
        return got
    try:                                            # NSE refused or still yesterday's: ask Gemini with web search
        prompt = ("Find the NSE provisional FII/FPI and DII cash-market activity for %s (India). Return ONLY a JSON array like "
                  '[{"category":"FII","date":"YYYY-MM-DD","buy":12345.67,"sell":12345.67,"net":-123.45},'
                  '{"category":"DII","date":"YYYY-MM-DD","buy":...,"sell":...,"net":...}] with values in rupees crore. '
                  "If the figures for that exact date are not published yet, return []." % day.strftime("%d %B %Y"))
        arr, _ = ipo._gemini(prompt)
        g = {}
        for r in arr or []:
            cat = str(r.get("category", "")).upper()
            key = "fii" if "FII" in cat or "FPI" in cat else "dii" if "DII" in cat else None
            if key and str(r.get("date", ""))[:10] == day.isoformat():
                g[key] = {"buy": _num(r.get("buy")), "sell": _num(r.get("sell")), "net": _num(r.get("net"))}
        if g:
            g.update(date=day.isoformat(), source="web (via Gemini)")
            return g
    except Exception as e:
        print(f"[Recap] FII/DII Gemini: {e}")
    return got                                      # yesterday's figures (shown with their date) or None


# ── 2/4. indices, 6. Nifty 50 movers, 7. sectors (Angel quotes) ───────────

def _quotes(keys):
    import angel
    return angel.quotes(keys, max_age=60) if keys else {}


def index_moves():
    import angel
    import sector_pulse
    m = angel.load_master()
    want = [("NIFTY", "Nifty 50", angel.spot_key("NIFTY")), ("BANKNIFTY", "Bank Nifty", angel.spot_key("BANKNIFTY")), ("VIX", "India VIX", angel.vix_key())]
    sect = []
    for lab, names in sector_pulse.RACE:
        if lab == "Nifty 50":
            continue
        tok = sector_pulse._idx_token(m, names)
        if tok:
            sect.append((lab, ("NSE", str(tok))))
    q = _quotes([k for _, _, k in want] + [k for _, k in sect])

    def mv(x):
        ltp, prev = x.get("ltp"), x.get("close")
        if not ltp or not prev:
            return None
        return {"close": round(ltp, 2), "prev": round(prev, 2), "pts": round(ltp - prev, 2), "pct": round((ltp / prev - 1) * 100, 2),
                "high": x.get("high"), "low": x.get("low")}
    idx = {k: dict(mv(q.get(key) or {}) or {}, name=nm) for k, nm, key in want}
    sectors = sorted([dict(mv(q.get(key) or {}), name="Nifty " + lab) for lab, key in sect if mv(q.get(key) or {})], key=lambda r: -r["pct"])
    return idx, sectors


def nifty50_movers():
    import angel
    import weekend_snapshot
    m = angel.load_master()
    keys = {}
    for sym in weekend_snapshot.nifty50_list():
        v = m["eq"].get(sym)
        if v:
            keys[sym] = ("NSE", str(v[0]))
    q = _quotes(list(keys.values()))
    rows = []
    for sym, k in keys.items():
        x = q.get(k) or {}
        if x.get("ltp") and x.get("close"):
            rows.append({"sym": sym, "close": round(x["ltp"], 2), "pct": round((x["ltp"] / x["close"] - 1) * 100, 2)})
    rows.sort(key=lambda r: -r["pct"])
    return rows[:3], rows[::-1][:3], len(rows)


# ── 3. option writing ─────────────────────────────────────────────────────

def oi_activity(day):
    """Change in Nifty open interest today: calls vs puts, near the money (ATM ± 10 strikes)."""
    import options_radar
    d = options_radar.oi_chain("NIFTY")
    if d.get("expiry") == day.isoformat() and len(d.get("expiries") or []) > 1:   # expired today → use the next one
        d = options_radar.oi_chain("NIFTY", d["expiries"][1])
    ch = d.get("chain") or []
    atm = d.get("atm")
    near = [r for r in ch if atm and abs(r.get("strike", 0) - atm) <= 10 * 50] or ch
    lot = d.get("lot") or 65

    def chg(r, side):
        return ((r.get(side) or {}).get("chg_lots") or 0)
    if not any((r.get("ce") or {}).get("chg_lots") is not None or (r.get("pe") or {}).get("chg_lots") is not None for r in near):
        return {"expiry": d.get("expiry"), "no_change": True, "pcr": d.get("pcr"), "support": d.get("support"), "resistance": d.get("resistance")}
    ce_add = sum(chg(r, "ce") for r in near)
    pe_add = sum(chg(r, "pe") for r in near)
    top_ce = max(near, key=lambda r: chg(r, "ce"), default=None)
    top_pe = max(near, key=lambda r: chg(r, "pe"), default=None)
    if ce_add <= 0 and pe_add <= 0:
        verdict, tilt = "both sides unwound (writers covered)", "positions closing — watch for a bigger move"
    elif ce_add > 0 and ce_add >= 1.3 * max(pe_add, 0):
        verdict, tilt = "calls written aggressively", "sellers see a ceiling above — cautious / bearish tilt"
    elif pe_add > 0 and pe_add >= 1.3 * max(ce_add, 0):
        verdict, tilt = "puts written aggressively", "sellers see a floor below — supportive / bullish tilt"
    else:
        verdict, tilt = "calls and puts written about equally", "range-bound view"
    return {"expiry": d.get("expiry"), "lot": lot, "ce_add_lots": ce_add, "pe_add_lots": pe_add, "verdict": verdict, "tilt": tilt,
            "top_ce": (top_ce or {}).get("strike") if top_ce and chg(top_ce, "ce") > 0 else None, "top_ce_lots": chg(top_ce, "ce") if top_ce else 0,
            "top_pe": (top_pe or {}).get("strike") if top_pe and chg(top_pe, "pe") > 0 else None, "top_pe_lots": chg(top_pe, "pe") if top_pe else 0,
            "pcr": d.get("pcr"), "support": d.get("support"), "resistance": d.get("resistance")}


def writers(day):
    """The Nifty page's 'Option writers — calls vs puts (ATM ± 2)' numbers for today, weekly and monthly."""
    import oi_writers
    out = {}
    for which in ("weekly", "monthly"):
        v = oi_writers.view("NIFTY", which, day=day.isoformat())
        if v.get("empty") or v.get("day") != day.isoformat() or not v.get("ce_writing"):
            continue
        out[which] = {"expiry": v.get("expiry"), "calls": v["ce_writing"][-1], "puts": v["pe_writing"][-1], "ratio": v.get("pcr_change"),
                      "atm": v.get("atm"), "text": (v.get("reading") or {}).get("text"), "same": v.get("same_contract"), "updated": v.get("updated")}
    return out or None


def _lakh(v):
    """Same style as the Nifty page: +323 L, +79.3 L, +4.25 L."""
    a = abs(v)
    s = ("%.0f" if a >= 1e7 else "%.1f" if a >= 1e5 else "%.2f") % (a / 1e5)
    return ("+" if v > 0 else "−" if v < 0 else "") + s + " L"


# ── 5. currency ───────────────────────────────────────────────────────────

def usd_inr():
    import global_snapshot
    for r in (global_snapshot.fetch().get("currencies") or []):
        if "INR" in str(r.get("name", "")).upper() and r.get("price") not in (None, "N/A"):
            return {"price": float(r["price"]), "change": float(r.get("change") or 0), "pct": float(r.get("pct") or 0)}
    return None


# ── build + message ───────────────────────────────────────────────────────

def build(n=None):
    n = n or now_ist()
    day = n.date()
    out = {"day": day.isoformat(), "built": n.strftime("%I:%M %p"), "errors": {}}
    for key, fn in (("fii", lambda: fii_dii(day)), ("idx", index_moves), ("movers", nifty50_movers),
                    ("writers", lambda: writers(day)), ("oi", lambda: oi_activity(day)), ("inr", usd_inr)):
        try:
            out[key] = fn()
        except Exception as e:
            out[key] = None
            out["errors"][key] = str(e)[:120]
    if isinstance(out.get("idx"), tuple):
        out["indices"], out["sectors"] = out.pop("idx")
    else:
        out.pop("idx", None)
    if isinstance(out.get("movers"), tuple):
        out["gainers"], out["losers"], out["n50"] = out.pop("movers")
    else:
        out.pop("movers", None)
    if not (out.get("indices") or {}).get("NIFTY", {}).get("close"):
        raise RuntimeError("No Nifty close from Angel One (%s)." % (out["errors"].get("idx") or "empty"))
    return out


def _f(v, nd=2):
    return "{:,.{}f}".format(v, nd)


def _s(v, nd=2, suf=""):
    return ("+" if v > 0 else "−" if v < 0 else "±") + _f(abs(v), nd) + suf


def _dot(v):
    return "🟢" if v > 0 else "🔴" if v < 0 else "⚪"


def _cr(v):
    return "₹" + _f(abs(v), 0) + " Cr"


def message(r):
    from telegram_push import esc
    day = dt.date.fromisoformat(r["day"])
    L = ["🌙 <b>Market Recap — %s</b>" % day.strftime("%a %d %b %Y"), ""]
    ix = r.get("indices") or {}
    L.append("<b>📊 Indices</b>")
    for k in ("NIFTY", "BANKNIFTY"):
        x = ix.get(k) or {}
        if x.get("close"):
            L.append("%s %s  <b>%s</b>  %s (%s)" % (_dot(x["pts"]), x["name"], _f(x["close"]), _s(x["pts"], 0, " pts"), _s(x["pct"], 2, "%")))
            if x.get("high") and x.get("low"):
                L.append("   Day range %s – %s" % (_f(x["low"], 0), _f(x["high"], 0)))
    v = ix.get("VIX") or {}
    if v.get("close"):
        L.append("%s India VIX  <b>%s</b>  %s (%s)%s" % ("😨" if v["pts"] > 0 else "😌", _f(v["close"]), _s(v["pts"]), _s(v["pct"], 2, "%"),
                                                     " — fear up" if v["pct"] > 3 else " — fear down" if v["pct"] < -3 else ""))
    L.append("")
    f = r.get("fii")
    L.append("<b>💰 FII / DII (cash market, provisional)</b>")
    if f:
        if f.get("date") != r["day"]:
            L.append("<i>Today's figures aren't out yet — these are for %s.</i>" % dt.date.fromisoformat(f["date"]).strftime("%d %b"))
        for k, nm in (("fii", "FII"), ("dii", "DII")):
            x = f.get(k)
            if x and x.get("net") is not None:
                L.append("%s %s: net %s %s%s" % (_dot(x["net"]), nm, "bought" if x["net"] >= 0 else "sold", _cr(x["net"]),
                                                ("  (buy %s · sell %s)" % (_f(x["buy"], 0), _f(x["sell"], 0))) if x.get("buy") and x.get("sell") else ""))
    else:
        L.append("Not available yet today.")
    L.append("")
    o = r.get("oi")
    w = r.get("writers")
    if w and w.get("weekly"):
        x = w["weekly"]
        L.append("<b>✍️ Option writers today — Nifty, ATM ± 2</b> (weekly %s)" % dt.date.fromisoformat(x["expiry"]).strftime("%d %b"))
        L.append("Calls written <b>%s</b> · Puts written <b>%s</b>%s" % (_lakh(x["calls"]), _lakh(x["puts"]), (" · Put÷Call %s" % x["ratio"]) if x.get("ratio") is not None else ""))
        if x.get("text"):
            L.append("👉 " + esc(x["text"]))
        m = w.get("monthly")
        if m and not x.get("same"):
            L.append("   Monthly %s: calls %s · puts %s" % (dt.date.fromisoformat(m["expiry"]).strftime("%d %b"), _lakh(m["calls"]), _lakh(m["puts"])))
        bits = []
        if o and not o.get("no_change"):
            if o.get("top_ce"):
                bits.append("most calls added at %s" % _f(o["top_ce"], 0))
            if o.get("top_pe"):
                bits.append("most puts added at %s" % _f(o["top_pe"], 0))
        if o and o.get("pcr") is not None:
            bits.append("PCR %s" % o["pcr"])
        if bits:
            L.append("   " + " · ".join(bits))
        L.append("")
    elif o and o.get("no_change"):
        L.append("<b>🧾 Nifty options today</b>")
        L.append("Today's change in open interest isn't available yet." + (" PCR %s" % o["pcr"] if o.get("pcr") is not None else ""))
        L.append("")
    elif o:
        lot = o["lot"]
        L.append("<b>🧾 Nifty options today</b> (expiry %s)" % dt.date.fromisoformat(o["expiry"]).strftime("%d %b") if o.get("expiry") else "<b>🧾 Nifty options today</b>")
        L.append("New open interest near the money: calls %s lakh · puts %s lakh contracts" % (_s(o["ce_add_lots"] / 1e5, 2), _s(o["pe_add_lots"] / 1e5, 2)))
        L.append("👉 <b>%s</b> — %s" % (esc(o["verdict"]), esc(o["tilt"])))
        bits = []
        if o.get("top_ce"):
            bits.append("most calls added at %s" % _f(o["top_ce"], 0))
        if o.get("top_pe"):
            bits.append("most puts added at %s" % _f(o["top_pe"], 0))
        if o.get("pcr") is not None:
            bits.append("PCR %s" % o["pcr"])
        if bits:
            L.append("   " + " · ".join(bits))
        L.append("")
    u = r.get("inr")
    if u:
        L.append("<b>💱 Rupee</b>: USD/INR <b>%s</b>  %s (%s) — rupee %s" % (_f(u["price"]), _s(u["change"]), _s(u["pct"], 2, "%"),
                                                                       "weakened" if u["pct"] > 0.02 else "strengthened" if u["pct"] < -0.02 else "flat"))
        L.append("")
    if r.get("gainers"):
        L.append("<b>🚀 Nifty 50 top gainers</b>")
        L.append("   " + " · ".join("%s %s" % (esc(x["sym"]), _s(x["pct"], 2, "%")) for x in r["gainers"]))
        L.append("<b>🔻 Nifty 50 top losers</b>")
        L.append("   " + " · ".join("%s %s" % (esc(x["sym"]), _s(x["pct"], 2, "%")) for x in r["losers"]))
        L.append("")
    sc = r.get("sectors") or []
    if len(sc) >= 2:
        L.append("🏆 <b>Best sector:</b> %s %s (%s)" % (esc(sc[0]["name"]), _s(sc[0]["pct"], 2, "%"), _s(sc[0]["pts"], 0, " pts")))
        L.append("🥀 <b>Worst sector:</b> %s %s (%s)" % (esc(sc[-1]["name"]), _s(sc[-1]["pct"], 2, "%"), _s(sc[-1]["pts"], 0, " pts")))
        L.append("")
    L.append("<i>Information only — not investment advice.</i>")
    L.append("📊 marketwisdom.co.in")
    return "\n".join(L)


# ── posting ───────────────────────────────────────────────────────────────

def _sent():
    try:
        from database import get_screener_results
        d, _ = get_screener_results("tg_recap_sent")
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _mark(day):
    from database import save_screener_results
    d = {k: v for k, v in _sent().items() if k >= (day - dt.timedelta(days=14)).isoformat()}
    d[day.isoformat()] = now_ist().strftime("%H:%M")
    save_screener_results("tg_recap_sent", d)


def _beat(ok, note):
    try:
        import jobs
        jobs.beat("tg_recap", ok, note)
    except Exception:
        pass


def due(n=None):
    n = n or now_ist()
    return n.weekday() < 5 and _trading(n.date()) and POST_AT <= n.time() <= LATE_UNTIL and n.date().isoformat() not in _sent()


def post(n=None, force=False):
    import telegram_push as tg
    n = n or now_ist()
    if not tg.configured("channel"):
        return False, "The Telegram channel isn't set up (TELEGRAM_CHANNEL_ID)."
    if not force and n.date().isoformat() in _sent():
        return False, "Already posted today."
    r = build(n)
    ok = tg.channel(message(r))
    if ok and not force:
        _mark(n.date())
    missing = ", ".join(sorted(r["errors"])) if r.get("errors") else ""
    _beat(ok, ("posted" + (" (missing: %s)" % missing if missing else "")) if ok else "Telegram refused the post")
    return ok, ("Posted the daily recap." + (" Missing: %s." % missing if missing else "")) if ok else "Telegram refused the post."


def _loop():
    time.sleep(50)
    tries = {}
    while True:
        try:
            import telegram_push as tg
            n = now_ist()
            if tg.configured("channel") and due(n):
                day = n.date().isoformat()
                cnt, last = tries.get(day, (0, 0.0))
                if cnt < 6 and time.time() - last >= 300:
                    tries[day] = (cnt + 1, time.time())
                    with _lock:
                        if due():
                            try:
                                post()
                            except Exception as e:
                                print(f"[Recap] {e}")
                                _beat(False, str(e)[:160])
        except Exception as e:
            print(f"[Recap] loop: {e}")
        time.sleep(60)


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _st["started"] = True
    threading.Thread(target=_loop, daemon=True, name="tg-recap").start()
