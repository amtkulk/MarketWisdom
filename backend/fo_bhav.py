"""Put/Call ratio from NSE's official end-of-day F&O file ("UDiFF bhavcopy").

The live option-chain APIs (NSE's www site, niftytrader) refuse our cloud server, which
left the Nifty Analysis PCR cards permanently empty. NSE publishes every strike's closing
open interest each trading evening (~6 pm IST) on nsearchives.nseindia.com — the same
archive host our server already reads corporate filings from — so we compute PCR from it:

    PCR = total put open interest ÷ total call open interest   (per expiry)

It's end-of-day: during market hours it shows the previous session's close.
"""
import csv
import datetime as dt
import io
import threading
import time
import zipfile

IST = dt.timezone(dt.timedelta(hours=5, minutes=30))
URL = "https://nsearchives.nseindia.com/content/fo/BhavCopy_NSE_FO_0_0_0_{ymd}_F_0000.csv.zip"
SYMBOLS = ("NIFTY", "BANKNIFTY", "FINNIFTY", "MIDCPNIFTY")
STORE_KEY = "fo_bhav_pcr"
RECHECK_SECS = 20 * 60          # look for a newer file at most this often
PUBLISH_HOUR = 17               # file normally appears ~17:30–19:00 IST
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"

_lock = threading.Lock()
_mem = {"data": None, "checked": 0.0}


def now_ist():
    return dt.datetime.now(IST)


def _parse_date(s):
    s = (s or "").strip()
    for fmt in ("%Y-%m-%d", "%d-%b-%Y", "%d-%m-%Y", "%d/%m/%Y", "%Y%m%d"):
        try:
            return dt.datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def parse_bhavcopy(raw_zip):
    """zip bytes → {'trade_date': iso, 'symbols': {SYM: {expiry_iso: {'ce','pe','ce_chg','pe_chg'}}}, 'spot': {SYM: px},
    'strikes': {SYM: {expiry_iso: {strike: [ce_oi, pe_oi]}}}} (strike-wise only for the next 70 days of expiries)."""
    zf = zipfile.ZipFile(io.BytesIO(raw_zip))
    name = next(n for n in zf.namelist() if n.lower().endswith(".csv"))
    text = io.TextIOWrapper(zf.open(name), encoding="utf-8-sig", newline="")
    rd = csv.DictReader(text)
    out, spot, tdate, strikes = {}, {}, None, {}
    fut, opt = {}, {}                               # every F&O stock: futures OI/price, option OI totals
    horizon = (now_ist().date() + dt.timedelta(days=70)).isoformat()
    for r in rd:
        sym = (r.get("TckrSymb") or "").strip().upper()
        ot = (r.get("OptnTp") or "").strip().upper()
        if sym and sym not in SYMBOLS:
            try:
                oi_ = float(r.get("OpnIntrst") or 0)
                chg_ = float(r.get("ChngInOpnIntrst") or 0)
                exp_ = (r.get("XpryDt") or "").strip()
                tdate = tdate or _parse_date(r.get("TradDt") or r.get("BizDt"))
                if ot in ("CE", "PE"):
                    o = opt.setdefault(sym, {"ce": 0.0, "pe": 0.0, "ce_chg": 0.0, "pe_chg": 0.0, "top_ce": None})
                    k = "ce" if ot == "CE" else "pe"
                    o[k] += oi_
                    o[k + "_chg"] += chg_
                    sp_ = float(r.get("StrkPric") or 0)
                    und = float(r.get("UndrlygPric") or 0)
                    if ot == "CE" and und and sp_ > und and (o["top_ce"] is None or chg_ > o["top_ce"][1]):
                        o["top_ce"] = [sp_, chg_, oi_]
                elif (r.get("FinInstrmTp") or "").strip().upper() in ("STF", "FUTSTK") or not ot:
                    f = fut.setdefault(sym, {"oi": 0.0, "chg": 0.0, "exp": None, "close": None, "prev": None})
                    f["oi"] += oi_
                    f["chg"] += chg_
                    if f["exp"] is None or exp_ < f["exp"]:
                        f.update(exp=exp_, close=float(r.get("ClsPric") or 0) or None,
                                 prev=float(r.get("PrvsClsgPric") or 0) or None)
            except (ValueError, TypeError):
                pass
            continue
        if sym not in SYMBOLS:
            continue
        if ot not in ("CE", "PE"):
            continue
        exp = _parse_date(r.get("XpryDt") or r.get("FininstrmActlXpryDt"))
        if not exp:
            continue
        tdate = tdate or _parse_date(r.get("TradDt") or r.get("BizDt"))
        try:
            oi = float(r.get("OpnIntrst") or 0)
            chg = float(r.get("ChngInOpnIntrst") or 0)
        except ValueError:
            continue
        a = out.setdefault(sym, {}).setdefault(exp.isoformat(), {"ce": 0.0, "pe": 0.0, "ce_chg": 0.0, "pe_chg": 0.0})
        k = "ce" if ot == "CE" else "pe"
        a[k] += oi
        a[k + "_chg"] += chg
        if exp.isoformat() <= horizon:
            try:
                sp = float(r.get("StrkPric") or 0)
            except ValueError:
                sp = 0
            if sp > 0:
                key = ("%g" % sp)
                cell = strikes.setdefault(sym, {}).setdefault(exp.isoformat(), {}).setdefault(key, [0.0, 0.0])
                cell[0 if ot == "CE" else 1] += oi
        try:
            px = float(r.get("UndrlygPric") or 0)
            if px > 0:
                spot[sym] = px
        except ValueError:
            pass
    if not out:
        raise ValueError("no index options found in the file")
    return {"trade_date": tdate.isoformat() if tdate else None, "symbols": out, "spot": spot, "strikes": strikes,
            "fut": fut, "opt": opt}


def _candidate_dates(now=None):
    """Trading-day guesses, newest first (today only once it's likely published)."""
    now = now or now_ist()
    d = now.date() if now.hour >= PUBLISH_HOUR else now.date() - dt.timedelta(days=1)
    out = []
    while len(out) < 8:
        if d.weekday() < 5:
            out.append(d)
        d -= dt.timedelta(days=1)
    return out


def _download(d):
    from curl_cffi import requests as cffi
    r = cffi.get(URL.format(ymd=d.strftime("%Y%m%d")), headers={"User-Agent": UA, "Accept": "*/*"},
                 impersonate="chrome120", timeout=40)
    if r.status_code == 200 and r.content[:2] == b"PK":
        return r.content
    return None                                   # 404 / holiday / not published yet


def _load_saved():
    try:
        from database import get_screener_results
        data, _ = get_screener_results(STORE_KEY)
        return data if isinstance(data, dict) and data.get("symbols") else None
    except Exception:
        return None


def _save(data):
    try:
        from database import save_screener_results
        save_screener_results(STORE_KEY, data)
    except Exception as e:
        print(f"[FO bhav] save failed: {e}")


def latest(download=None, now=None):
    """Newest parsed bhavcopy (memory → DB → NSE). Never raises; returns None if nothing."""
    download = download or _download
    with _lock:
        data = _mem["data"] or _load_saved()
        _mem["data"] = data
        newest_possible = _candidate_dates(now)[0].isoformat()
        old = None
        if data and ("strikes" not in data or "fut" not in data) and not _mem.get("upgraded"):   # saved by an older version:
            old, data, _mem["checked"], _mem["upgraded"] = data, None, 0, True  # fetch again for strike-wise OI
        fresh = data and data.get("trade_date") == newest_possible
        if fresh or time.time() - _mem["checked"] < RECHECK_SECS:
            return data or old
        _mem["checked"] = time.time()
        have = (data or {}).get("trade_date") or ""
        for d in _candidate_dates(now):
            if d.isoformat() <= have:
                break                                # nothing newer than what we hold
            try:
                raw = download(d)
            except Exception as e:
                print(f"[FO bhav] {d}: {e}")
                continue
            if not raw:
                continue
            try:
                parsed = parse_bhavcopy(raw)
            except Exception as e:
                print(f"[FO bhav] parse {d}: {e}")
                continue
            parsed["trade_date"] = parsed.get("trade_date") or d.isoformat()
            parsed["fetched_at"] = now_ist().strftime("%d %b %Y %H:%M IST")
            _mem["data"] = parsed
            _save(parsed)
            try:
                import jobs
                jobs.beat("fo_bhav", True, "file for " + str(parsed.get("trade_date")))
            except Exception:
                pass
            return parsed
        if data is None and old is not None:
            _mem["data"] = old
        return data or old


_day_miss = {}


def for_date(d, download=None):
    """Strike-wise OI from the end-of-day file of one past trading day: {'trade_date', 'strikes', 'spot'} or None.
    Kept in the database once fetched (only the strike-wise part)."""
    iso = d.isoformat()
    key = "fo_bhav_day:" + iso
    if _mem.get("data") and (_mem["data"] or {}).get("trade_date") == iso and _mem["data"].get("strikes"):
        return _mem["data"]
    try:
        from database import get_screener_results
        got, _ = get_screener_results(key)
        if isinstance(got, dict) and got.get("strikes"):
            return got
    except Exception:
        pass
    if time.time() - _day_miss.get(iso, 0) < 1800:
        return None
    try:
        raw = (download or _download)(d)
        if not raw:
            _day_miss[iso] = time.time()
            return None
        parsed = parse_bhavcopy(raw)
        slim = {"trade_date": parsed.get("trade_date") or iso, "strikes": parsed.get("strikes") or {}, "spot": parsed.get("spot") or {}}
        try:
            from database import save_screener_results
            save_screener_results(key, slim)
        except Exception as e:
            print(f"[FO bhav] save day {iso}: {e}")
        return slim
    except Exception as e:
        print(f"[FO bhav] day {iso}: {e}")
        _day_miss[iso] = time.time()
        return None


def pick_expiries(expiries, today=None):
    """(weekly, monthly) from expiry ISO dates: nearest live expiry, and the last expiry in
    that expiry's month (the monthly contract). For indices with only monthly options
    (BANKNIFTY since Nov 2024) both are the same contract."""
    today = (today or now_ist().date()).isoformat()
    live = sorted(e for e in expiries if e >= today) or sorted(expiries)
    if not live:
        return None, None
    wk = live[0]
    monthly = max(e for e in live if e[:7] == wk[:7])
    return wk, monthly


def pcr_from_bhav(symbol, data, today=None):
    """Same shape as app.fetch_pcr_data's result, from the end-of-day file."""
    exps = (data or {}).get("symbols", {}).get(symbol.upper())
    if not exps:
        return None
    # expiries still running today (a Tuesday-evening file read on Wednesday skips Tuesday's expiry)
    wk, mo = pick_expiries(list(exps), today)
    def fmt(e):
        a = exps[e]
        ce, pe = a["ce"], a["pe"]
        pcr = round(pe / ce, 2) if ce > 0 else 0
        return {"expiry": dt.date.fromisoformat(e).strftime("%d-%b-%Y"), "ce_oi": int(ce), "pe_oi": int(pe),
                "ce_oi_chg": int(a["ce_chg"]), "pe_oi_chg": int(a["pe_chg"]), "pcr": pcr,
                "signal": "Bullish" if pcr > 1.2 else "Bearish" if pcr < 0.8 else "Neutral"}
    return {"weekly": fmt(wk), "monthly": fmt(mo), "symbol": symbol.upper(), "source": "nse_eod",
            "as_of": data.get("trade_date"), "same_contract": wk == mo,
            "spot": (data.get("spot") or {}).get(symbol.upper())}
