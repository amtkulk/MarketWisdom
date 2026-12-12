"""What futures & options traders and delivery buyers are doing in each stock (end of day).

From NSE's daily files (served from nsearchives, which answers cloud servers):
  * F&O bhavcopy      → stock futures OI change + price change → long buildup / short covering /
                         short buildup / long unwinding; biggest fresh call OI above the price
  * security-wise file → delivery quantity and delivery %, compared with the 20-day average
A "delivery spike" (today's delivered shares ≥ 2× their 20-day average on an up day) is a classic sign
of genuine buying rather than intraday churn.
"""
import csv
import datetime as dt
import io
import time

DELIV_URL = "https://nsearchives.nseindia.com/products/content/sec_bhavdata_full_{dmy}.csv"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
HISTORY = 21
_miss = {}


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _db():
    import database
    return database


def parse_delivery(text):
    """CSV text → {SYM: [deliv_qty, deliv_pct, close, prev_close, traded_qty]} for EQ/BE series."""
    out = {}
    rd = csv.DictReader(io.StringIO(text))
    for r in rd:
        r = {(k or "").strip(): (v or "").strip() for k, v in r.items()}
        if r.get("SERIES") not in ("EQ", "BE"):
            continue
        try:
            out[r["SYMBOL"]] = [float(r.get("DELIV_QTY") or 0), float(r.get("DELIV_PER") or 0),
                                float(r.get("CLOSE_PRICE") or 0), float(r.get("PREV_CLOSE") or 0),
                                float(r.get("TTL_TRD_QNTY") or 0)]
        except (ValueError, KeyError):
            continue
    return out


def _download_delivery(d):
    from curl_cffi import requests as cffi
    r = cffi.get(DELIV_URL.format(dmy=d.strftime("%d%m%Y")), headers={"User-Agent": UA, "Accept": "*/*"},
                 impersonate="chrome120", timeout=40)
    if r.status_code == 200 and b"SYMBOL" in r.content[:200]:
        return r.content.decode("utf-8", "ignore")
    return None


def delivery_day(d, download=None):
    key = "deliv:" + d.isoformat()
    got, _ = _db().get_screener_results(key)
    if isinstance(got, dict) and got:
        return got
    if time.time() - _miss.get(d, 0) < 3 * 3600:
        return None
    text = (download or _download_delivery)(d)
    if not text:
        _miss[d] = time.time()
        return None
    rows = parse_delivery(text)
    if rows:
        _db().save_screener_results(key, rows)
    return rows or None


def _sessions(n, count):
    import eod
    out, d = [], n.date() if n.time() >= dt.time(18, 0) else n.date() - dt.timedelta(days=1)
    while len(out) < count and (n.date() - d).days < 45:
        if eod._trading(d):
            out.append(d)
        d -= dt.timedelta(days=1)
    return out


def build(n=None, download=None):
    """Positioning for every F&O stock + delivery spikes for all stocks."""
    import fo_bhav
    n = n or now_ist()
    t0 = time.time()
    bhav = fo_bhav.latest() or {}
    days = _sessions(n, HISTORY)
    hist = []
    for d in days:
        rows = delivery_day(d, download)
        if rows:
            hist.append((d, rows))
    out = {"built": n.strftime("%d %b %Y, %I:%M %p"), "fno_date": bhav.get("trade_date"), "fno": [], "delivery": []}
    for sym, f in (bhav.get("fut") or {}).items():
        if not f.get("close") or not f.get("prev") or not f.get("oi"):
            continue
        pc = (f["close"] / f["prev"] - 1) * 100
        oc = f["chg"] / max(f["oi"] - f["chg"], 1) * 100
        if abs(pc) < 0.3 and abs(oc) < 2:
            label = None
        elif oc >= 0:
            label = "Long buildup" if pc >= 0 else "Short buildup"
        else:
            label = "Short covering" if pc >= 0 else "Long unwinding"
        o = (bhav.get("opt") or {}).get(sym) or {}
        top = o.get("top_ce")
        out["fno"].append({"symbol": sym, "price_chg": round(pc, 2), "oi_chg": round(oc, 2), "label": label,
                           "fut_close": f["close"], "pcr": round(o["pe"] / o["ce"], 2) if o.get("ce") and o.get("pe") else None,
                           "call_oi_chg": o.get("ce_chg"), "put_oi_chg": o.get("pe_chg"),
                           "top_call": {"strike": top[0], "chg": top[1], "oi": top[2]} if top and top[1] > 0 else None})
    out["fno"].sort(key=lambda r: -abs(r["oi_chg"]))
    if hist:
        last_d, last = hist[0]
        out["delivery_date"] = last_d.isoformat()
        for sym, (dq, dp, c, pcl, tq) in last.items():
            past = [h[1][sym][0] for h in hist[1:] if sym in h[1]]
            if len(past) < 10 or not pcl:
                continue
            avg = sum(past) / len(past)
            if avg <= 0:
                continue
            x = dq / avg
            chg = (c / pcl - 1) * 100
            if x >= 2 and chg > 0 and dp >= 35:
                out["delivery"].append({"symbol": sym, "times": round(x, 1), "deliv_pct": dp, "price_chg": round(chg, 2), "close": c})
        out["delivery"].sort(key=lambda r: -r["times"])
        out["delivery"] = out["delivery"][:60]
    ok = bool(out["fno"]) or bool(hist)
    _db().save_screener_results("fno_positioning", out)
    try:
        import jobs
        jobs.beat("fno_positioning", ok, "%d F&O stocks, %d delivery spikes (%d days of delivery data)" % (len(out["fno"]), len(out["delivery"]), len(hist))
                  if ok else "neither NSE file was available")
    except Exception:
        pass
    return out


def get():
    d, _ = _db().get_screener_results("fno_positioning")
    return d or {}
