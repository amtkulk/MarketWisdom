"""Mutual funds: search, NAV history and stats for any Indian fund, plus a daily 'top funds by category' board.

Sources (both free, no key):
  * AMFI's daily NAV file  — every active scheme with its category, fund house and latest NAV
  * mfapi.in               — full NAV history of any scheme by its AMFI scheme code
Benchmark: Nifty 50 via the UTI Nifty 50 Index Fund (Direct, Growth) — its NAV includes dividends, so it's a
fair total-return comparison (the plain Nifty price index would flatter every fund by ~1.3% a year).
"""
import datetime as dt
import math
import os
import re
import threading
import time
from collections import OrderedDict

AMFI_URLS = ["https://portal.amfiindia.com/spages/NAVAll.txt", "https://www.amfiindia.com/spages/NAVAll.txt"]
MFAPI = "https://api.mfapi.in/mf"
UA = {"User-Agent": "Mozilla/5.0 (MarketWisdom; +https://marketwisdom.co.in)"}
RF = 6.5                                    # risk-free rate for the Sharpe ratio, % a year
LIST_TTL = 12 * 3600
MIN_LIST = 1000                             # a real AMFI file has ~10,000 schemes; fewer means a broken download
FUND_TTL = 6 * 3600
BOARD_GROUPS = ("Equity Scheme", "Hybrid Scheme", "Other Scheme - Index Funds", "Solution Oriented Scheme")
_state = {"list": None, "list_at": 0.0, "bench": None, "bench_at": 0.0, "board_busy": False, "board_err": None, "started": False,
          "board_progress": None}
_funds = OrderedDict()
_lock = threading.Lock()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _http(url, timeout=30):
    import requests
    r = requests.get(url, headers=UA, timeout=timeout)
    r.raise_for_status()
    return r


def _db():
    import database
    return database


# ── scheme list (AMFI file, fallback mfapi list) ──────────────────────────

def parse_amfi(text):
    """AMFI NAVAll.txt → [{code, name, house, category, nav, date, isin}] (open-ended schemes only)."""
    out, cat, house = [], None, None
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if ";" in line:
            p = [x.strip() for x in line.split(";")]
            if len(p) < 6 or not p[0].isdigit():
                continue
            try:
                nav = float(p[4])
            except ValueError:
                nav = None
            out.append({"code": int(p[0]), "name": p[3], "house": house, "category": cat, "nav": nav,
                        "date": p[5], "isin": p[1] if p[1] not in ("-", "") else None})
            continue
        m = re.match(r"^(Open Ended|Close Ended|Interval Fund) Schemes\s*\((.+)\)$", line)
        if m:
            cat = m.group(2).strip() if m.group(1) == "Open Ended" else None
        else:
            house = line
    return [s for s in out if s["category"]]


def scheme_list(force=False):
    """All active open-ended schemes (cached 12 h, kept in the database for restarts)."""
    if not force and _state["list"] and time.time() - _state["list_at"] < LIST_TTL:
        return _state["list"]
    with _lock:
        if not force and _state["list"] and time.time() - _state["list_at"] < LIST_TTL:
            return _state["list"]
        rows, err = None, None
        for u in AMFI_URLS:
            try:
                rows = parse_amfi(_http(u).text)
                if len(rows) > MIN_LIST:
                    break
            except Exception as e:
                err = e
        if (not rows or len(rows) <= MIN_LIST) and not _state["list"]:
            saved, _ = _db().get_screener_results("mf_list")
            if isinstance(saved, list) and saved:     # yesterday's AMFI list beats a list without categories
                _state["list"], _state["list_at"] = saved, time.time() - LIST_TTL + 1800
                return saved
        if not rows or len(rows) <= MIN_LIST:
            try:                                    # AMFI down: mfapi's own list (names only, no categories)
                j = _http(MFAPI, timeout=40).json()
                alt = [{"code": int(x["schemeCode"]), "name": x["schemeName"], "house": None, "category": "", "nav": None, "date": None, "isin": None}
                       for x in j if str(x.get("schemeCode", "")).isdigit()]
                if len(alt) > MIN_LIST and not _state["list"]:
                    _state["list"], _state["list_at"] = alt, time.time() - LIST_TTL + 1800      # retry AMFI in 30 min
                    return alt
            except Exception as e:
                err = err or e
        if rows and len(rows) > MIN_LIST:
            _state["list"], _state["list_at"] = rows, time.time()
            try:
                _db().save_screener_results("mf_list", rows)
            except Exception:
                pass
        elif not _state["list"]:
            saved, _ = _db().get_screener_results("mf_list")
            if isinstance(saved, list) and saved:
                _state["list"], _state["list_at"] = saved, time.time() - LIST_TTL + 1800
            else:
                raise RuntimeError("Couldn't load the AMFI fund list (%s)." % (err or "no data"))
        return _state["list"]


def plan_of(name):
    n = name.lower()
    return "Direct" if "direct" in n else "Regular"


def option_of(name):
    n = name.lower()
    if re.search(r"idcw|dividend|payout|reinvest|bonus", n):
        return "IDCW"
    return "Growth"


def short_cat(cat):
    if not cat:
        return ""
    c = re.sub(r"^(Equity|Hybrid|Debt|Other|Solution Oriented) Scheme\s*-\s*", "", cat)
    return re.sub(r"\s+Fund$", "", c.strip())


def _norm(s):
    return re.sub(r"[^a-z0-9 ]", " ", s.lower())


def search(q, direct_only=True, growth_only=True, limit=25):
    words = [w for w in _norm(q).split() if w]
    if not words:
        return []
    alias = {"midcap": "mid cap", "smallcap": "small cap", "largecap": "large cap", "flexicap": "flexi cap", "multicap": "multi cap", "elss": "elss"}
    words = sum([alias.get(w, w).split() for w in words], [])
    out = []
    for s in scheme_list():
        if direct_only and plan_of(s["name"]) != "Direct":
            continue
        if growth_only and option_of(s["name"]) != "Growth":
            continue
        hay = _norm(s["name"] + " " + (s["house"] or "") + " " + (s["category"] or ""))
        if all(w in hay for w in words):
            nm = _norm(s["name"])
            score = sum(3 for w in words if w in nm) + (2 if nm.startswith(words[0]) else 0) - len(s["name"]) / 100
            out.append((score, s))
    out.sort(key=lambda x: -x[0])
    return [{"code": s["code"], "name": s["name"], "house": s["house"], "category": short_cat(s["category"]),
             "group": (s["category"] or "").split(" - ")[0], "nav": s["nav"], "date": s["date"]} for _, s in out[:limit]]


# ── NAV history + stats ───────────────────────────────────────────────────

def _parse_hist(j):
    rows = []
    for r in j.get("data") or []:
        try:
            d = dt.datetime.strptime(r["date"], "%d-%m-%Y").date()
            v = float(r["nav"])
        except (KeyError, ValueError, TypeError):
            continue
        if v > 0:
            rows.append((d, v))
    rows.sort()
    # drop duplicate dates
    out = []
    for d, v in rows:
        if out and out[-1][0] == d:
            out[-1] = (d, v)
        else:
            out.append((d, v))
    return out


def history(code, start=None):
    """[(date, nav)] oldest first, cached 6 h (full history only)."""
    code = int(code)
    if start is None:
        c = _funds.get(code)
        if c and time.time() - c["at"] < FUND_TTL:
            _funds.move_to_end(code)
            return c["meta"], c["rows"]
    url = MFAPI + "/%d" % code + (("?startDate=%s&endDate=%s" % (start.isoformat(), now_ist().date().isoformat())) if start else "")
    j = _http(url, timeout=40).json()
    rows = _parse_hist(j)
    if start:
        rows = [r for r in rows if r[0] >= start]
    meta = j.get("meta") or {}
    if not rows:
        raise RuntimeError("No NAV history for scheme %s." % code)
    if start is None:
        _funds[code] = {"at": time.time(), "meta": meta, "rows": rows}
        while len(_funds) > 120:
            _funds.popitem(last=False)
    return meta, rows


def bench_code():
    """The UTI Nifty 50 Index Fund, Direct, Growth — found by name in the AMFI list."""
    try:
        for s in scheme_list():
            n = s["name"].lower()
            if "uti" in n and "nifty 50 index" in n and "direct" in n and option_of(s["name"]) == "Growth":
                return s["code"]
    except Exception:
        pass
    return 120716


def benchmark():
    if _state["bench"] and time.time() - _state["bench_at"] < FUND_TTL:
        return _state["bench"]
    try:
        _, rows = history(bench_code())
        _state["bench"], _state["bench_at"] = rows, time.time()
    except Exception as e:
        print(f"[MF] benchmark: {e}")
        if not _state["bench"]:
            return None
    return _state["bench"]


def _at(rows, d):
    """NAV on or before date d (binary search), or None if d is before the first NAV."""
    lo, hi = 0, len(rows) - 1
    if not rows or d < rows[0][0]:
        return None
    while lo < hi:
        mid = (lo + hi + 1) // 2
        if rows[mid][0] <= d:
            lo = mid
        else:
            hi = mid - 1
    return rows[lo][1]


PERIODS = [("1M", 30), ("3M", 91), ("6M", 182), ("1Y", 365), ("3Y", 1095), ("5Y", 1826), ("10Y", 3652)]


def _ret(rows, end, days):
    v0 = _at(rows, end - dt.timedelta(days=days))
    v1 = _at(rows, end)
    if not v0 or not v1 or rows[0][0] > end - dt.timedelta(days=days) + dt.timedelta(days=7):
        return None
    r = v1 / v0
    return (r ** (365.0 / days) - 1) * 100 if days >= 365 else (r - 1) * 100


def _weekly(rows, since=None):
    out, last_wk = [], None
    for d, v in rows:
        if since and d < since:
            continue
        wk = d.isocalendar()[:2]
        if wk != last_wk:
            out.append((d, v))
            last_wk = wk
        else:
            out[-1] = (d, v)
    return out


def _vol(rows, end, years=3):
    w = _weekly(rows, end - dt.timedelta(days=int(365 * years)))
    rs = [w[i][1] / w[i - 1][1] - 1 for i in range(1, len(w))]
    if len(rs) < 26:
        return None
    m = sum(rs) / len(rs)
    return math.sqrt(sum((x - m) ** 2 for x in rs) / (len(rs) - 1)) * math.sqrt(52) * 100


def _mdd(rows, since=None):
    peak, dd, pk_d, worst = None, 0.0, None, (None, None)
    for d, v in rows:
        if since and d < since:
            continue
        if peak is None or v > peak:
            peak, pk_d = v, d
        x = v / peak - 1
        if x < dd:
            dd, worst = x, (pk_d, d)
    return round(dd * 100, 2), [w.isoformat() if w else None for w in worst]


def _years(rows, bench):
    out = []
    if not rows:
        return out
    y0, y1 = rows[0][0].year, rows[-1][0].year
    for y in range(y0 + 1, y1 + 1):
        a, b = _at(rows, dt.date(y - 1, 12, 31)), _at(rows, dt.date(y, 12, 31))
        if not a or not b:
            continue
        r = {"year": y, "fund": round((b / a - 1) * 100, 2), "ytd": y == y1}
        if bench:
            ba, bb = _at(bench, dt.date(y - 1, 12, 31)), _at(bench, dt.date(y, 12, 31))
            if ba and bb and bench[0][0] <= dt.date(y - 1, 12, 31):
                r["nifty"] = round((bb / ba - 1) * 100, 2)
        out.append(r)
    return out


def _rolling(rows, bench, years=3):
    """Rolling `years`-year CAGR, sampled weekly: spread + how often it beat Nifty."""
    days = int(365 * years)
    w = _weekly(rows)
    vals, beat, n = [], 0, 0
    for d, v in w:
        st = d - dt.timedelta(days=days)
        if st < rows[0][0]:
            continue
        v0 = _at(rows, st)
        if not v0:
            continue
        r = ((v / v0) ** (1 / years) - 1) * 100
        vals.append(r)
        if bench and st >= bench[0][0]:
            b0, b1 = _at(bench, st), _at(bench, d)
            if b0 and b1:
                n += 1
                beat += r > ((b1 / b0) ** (1 / years) - 1) * 100
    if len(vals) < 10:
        return None
    s = sorted(vals)
    return {"years": years, "samples": len(vals), "min": round(s[0], 2), "median": round(s[len(s) // 2], 2), "max": round(s[-1], 2),
            "pos_pct": round(sum(1 for x in vals if x > 0) / len(vals) * 100), "above10_pct": round(sum(1 for x in vals if x >= 10) / len(vals) * 100),
            "beat_pct": round(beat / n * 100) if n else None}


def stats(rows, bench=None):
    end = rows[-1][0]
    rets = {k: _ret(rows, end, d) for k, d in PERIODS}
    life_days = (end - rows[0][0]).days
    rets["Launch"] = ((rows[-1][1] / rows[0][1]) ** (365.0 / life_days) - 1) * 100 if life_days >= 365 else None
    nret = {k: _ret(bench, end, d) for k, d in PERIODS} if bench else {}
    if bench and life_days >= 365 and bench[0][0] <= rows[0][0]:
        b0, b1 = _at(bench, rows[0][0]), _at(bench, end)
        nret["Launch"] = ((b1 / b0) ** (365.0 / life_days) - 1) * 100 if b0 and b1 else None
    v3 = _vol(rows, end)
    mdd3, mdd3_when = _mdd(rows, end - dt.timedelta(days=1095))
    mdd, mdd_when = _mdd(rows)
    prev = rows[-2][1] if len(rows) > 1 else None
    out = {"nav": rows[-1][1], "date": end.isoformat(), "start": rows[0][0].isoformat(),
           "day_chg": round((rows[-1][1] / prev - 1) * 100, 2) if prev else None,
           "returns": {k: (round(v, 2) if v is not None else None) for k, v in rets.items()},
           "nifty": {k: (round(v, 2) if v is not None else None) for k, v in nret.items()},
           "vol3y": round(v3, 2) if v3 else None, "mdd3y": mdd3, "mdd3y_when": mdd3_when, "mdd": mdd, "mdd_when": mdd_when,
           "sharpe3y": round((rets["3Y"] - RF) / v3, 2) if v3 and rets.get("3Y") is not None else None,
           "years": _years(rows, bench), "rolling3y": _rolling(rows, bench, 3), "rolling1y": _rolling(rows, bench, 1)}
    if bench:
        bv = _vol(bench, end)
        out["nifty_vol3y"] = round(bv, 2) if bv else None
        out["nifty_mdd3y"] = _mdd(bench, end - dt.timedelta(days=1095))[0]
    return out


def fund(code):
    code = int(code)
    meta, rows = history(code)
    bench = benchmark()
    st = stats(rows, bench)
    info = next((s for s in (_state["list"] or []) if s["code"] == code), None)
    name = meta.get("scheme_name") or (info or {}).get("name") or str(code)
    return {"code": code, "name": name, "house": meta.get("fund_house") or (info or {}).get("house"),
            "category": short_cat(meta.get("scheme_category") or (info or {}).get("category")),
            "group": (meta.get("scheme_category") or (info or {}).get("category") or "").split(" - ")[0],
            "plan": plan_of(name), "option": option_of(name), "isin": meta.get("isin_growth") or (info or {}).get("isin"),
            **st,
            "series": {"d": [d.isoformat() for d, _ in rows], "n": [round(v, 4) for _, v in rows]}}


def bench_series():
    b = benchmark()
    if not b:
        return None
    return {"name": "Nifty 50 (UTI Nifty 50 Index Fund, Direct)", "d": [d.isoformat() for d, _ in b], "n": [round(v, 4) for _, v in b]}


# ── top funds by category (built once a day) ──────────────────────────────

def board_candidates():
    out = []
    for s in scheme_list():
        cat = s["category"] or ""
        if not any(cat.startswith(g) for g in BOARD_GROUPS):
            continue
        if plan_of(s["name"]) != "Direct" or option_of(s["name"]) != "Growth":
            continue
        if re.search(r"\b(etf|fof|fund of fund)\b", s["name"].lower()) and "Index" not in cat:
            continue
        out.append(s)
    return out


def build_board(pause=0.25):
    cands = board_candidates()
    bench = benchmark()
    start = now_ist().date() - dt.timedelta(days=1826 + 20)
    rows_out, fails = [], 0
    _state["board_progress"] = [0, len(cands)]
    for i, s in enumerate(cands):
        _state["board_progress"] = [i, len(cands)]
        try:
            _, rows = history(s["code"], start=start)
        except Exception:
            fails += 1
            if fails > 40 and fails > len(rows_out):
                raise RuntimeError("mfapi.in isn't answering (%d failures)." % fails)
            continue
        finally:
            if pause:
                time.sleep(pause)
        if len(rows) < 30 or (now_ist().date() - rows[-1][0]).days > 10:
            continue
        end = rows[-1][0]
        r = {k: _ret(rows, end, d) for k, d in (("1Y", 365), ("3Y", 1095), ("5Y", 1826))}
        v = _vol(rows, end)
        rows_out.append({"code": s["code"], "name": s["name"], "house": s["house"], "category": short_cat(s["category"]),
                         "group": s["category"].split(" - ")[0], "nav": rows[-1][1], "date": end.isoformat(),
                         "r1y": _r(r["1Y"]), "r3y": _r(r["3Y"]), "r5y": _r(r["5Y"]), "vol3y": _r(v),
                         "mdd3y": _mdd(rows, end - dt.timedelta(days=1095))[0],
                         "sharpe3y": _r((r["3Y"] - RF) / v) if v and r["3Y"] is not None else None})
    if not rows_out:
        raise RuntimeError("No fund histories came back.")
    cats = {}
    for r in rows_out:
        c = cats.setdefault(r["category"], {"category": r["category"], "group": r["group"], "funds": 0})
        c["funds"] += 1
    nret = {}
    if bench:
        e = bench[-1][0]
        nret = {k: _r(_ret(bench, e, d)) for k, d in (("r1y", 365), ("r3y", 1095), ("r5y", 1826))}
        nret["vol3y"] = _r(_vol(bench, e))
    out = {"built": now_ist().strftime("%d %b %Y, %I:%M %p"), "funds": rows_out, "nifty": nret,
           "categories": sorted(cats.values(), key=_cat_order)}
    _db().save_screener_results("mf_board", out)
    return out


CAT_ORDER = ["Large Cap", "Large & Mid Cap", "Mid Cap", "Small Cap", "Multi Cap", "Flexi Cap", "Focused", "Value", "Contra",
             "Dividend Yield", "ELSS", "Sectoral/ Thematic", "Aggressive Hybrid", "Balanced Hybrid", "Dynamic Asset Allocation or Balanced Advantage",
             "Multi Asset Allocation", "Equity Savings", "Conservative Hybrid", "Arbitrage", "Index Funds"]
GROUP_ORDER = {"Equity Scheme": 0, "Hybrid Scheme": 1, "Other Scheme": 2, "Solution Oriented Scheme": 3}


def _cat_order(c):
    return (GROUP_ORDER.get(c["group"], 9), CAT_ORDER.index(c["category"]) if c["category"] in CAT_ORDER else 99, c["category"])


def _r(v, nd=2):
    return round(v, nd) if v is not None else None


def get_board():
    d, _ = _db().get_screener_results("mf_board")
    return d if isinstance(d, dict) else None


def top(category=None, limit=40):
    b = get_board()
    if not b:
        return {"ready": False, "busy": _state["board_busy"], "progress": _state["board_progress"], "error": _state["board_err"]}
    funds = b["funds"]
    cat = category or "Flexi Cap"
    rows = [f for f in funds if f["category"] == cat]
    rows.sort(key=lambda f: -(f["r3y"] if f["r3y"] is not None else (f["r1y"] - 100 if f["r1y"] is not None else -999)))
    return {"ready": True, "built": b["built"], "category": cat, "categories": b["categories"], "nifty": b.get("nifty"),
            "funds": rows[:limit], "total": len(rows)}


def run_board_bg():
    if _state["board_busy"]:
        return False

    def go():
        _state["board_busy"] = True
        _state["board_err"] = None
        try:
            b = build_board()
            _beat(True, "%d funds" % len(b["funds"]))
        except Exception as e:
            _state["board_err"] = str(e)[:200]
            _beat(False, str(e)[:120])
            print(f"[MF] board: {e}")
        finally:
            _state["board_busy"] = False
            _state["board_progress"] = None
    threading.Thread(target=go, daemon=True, name="mf-board").start()
    return True


def _beat(ok, note):
    try:
        import jobs
        jobs.beat("mf_board", ok, note)
    except Exception:
        pass


def _loop():
    """Rebuild the board every morning at 7 AM IST (NAVs for the previous day are out by then)."""
    time.sleep(180)
    while True:
        try:
            n = now_ist()
            b = get_board()
            built_today = b and b.get("built", "")[:11] == n.strftime("%d %b %Y")
            if not b or (n.hour >= 7 and not built_today):
                run_board_bg()
        except Exception as e:
            print(f"[MF] loop: {e}")
        time.sleep(600)


def ensure_started():
    if _state["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="mf").start()
