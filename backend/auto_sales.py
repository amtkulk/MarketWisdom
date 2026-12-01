"""Monthly auto sales tracker: cars (passenger vehicles, segment "pv") and
two-wheelers (segment "2w").

Carmakers and two-wheeler makers publish last month's domestic dispatches (factory → dealer, "wholesales")
on the 1st of every month. There is no free official API with the numbers, so:

  * the page ships with verified figures (SEED below, cross-checked between
    company releases and two trade sources),
  * admins add each new month from a form on the page (saved in the DB; a saved
    month always wins over the seed),
  * the official NSE filings ("sales figures" announcements from the listed
    carmakers) are picked up by nse_feeds' 5-minute reader and listed on the page,
    so on the 1st everyone can open the company's own PDF straight away.
"""
import datetime as dt
import re

STORE_KEY = "auto_sales"
SHOW_MONTHS = 4

# key → display name, NSE symbol if listed in India, chart colour
COMPANIES = [
    ("maruti",   "Maruti Suzuki",      "MARUTI",  "#2563eb"),
    ("tata",     "Tata Motors PV",     "TMPV",    "#0891b2"),
    ("mahindra", "Mahindra",           "M&M",     "#dc2626"),
    ("hyundai",  "Hyundai",            "HYUNDAI", "#7c3aed"),
    ("kia",      "Kia",                None,      "#db2777"),
    ("toyota",   "Toyota Kirloskar",   None,      "#ea580c"),
    ("skodavw",  "Skoda-VW",           None,      "#16a34a"),
    ("mg",       "JSW MG Motor",       None,      "#a16207"),
    ("honda",    "Honda Cars",         None,      "#64748b"),
    ("renault",  "Renault",            None,      "#0f766e"),
    ("nissan",   "Nissan",             None,      "#9333ea"),
]
KEYS = [c[0] for c in COMPANIES]
LISTED_SYMBOLS = {c[2] for c in COMPANIES if c[2]}

# Domestic passenger-vehicle dispatches. "ly" = same month a year earlier.
_S = lambda u, ly=None: {"units": u, "ly": ly}
SEED = {
    # June is kept only so July's month-on-month change can be worked out.
    "2026-06": {"prev_only": True, "rows": {"maruti": _S(147187), "tata": _S(62076), "mahindra": _S(60393), "hyundai": _S(39635),
                         "toyota": _S(28441), "kia": _S(24552), "mg": _S(7568), "honda": _S(5243),
                         "nissan": _S(3006), "renault": _S(4063)},
                "sources": [["Autocar India", "https://www.autocarindia.com/industry/july-2026-car-sales-tata-holds-slim-lead-over-mahindra-440365"]]},
    "2026-07": {"rows": {"maruti": _S(196203, 137776), "tata": _S(62611, 39521), "mahindra": _S(60048, 49871),
                         "hyundai": _S(54210, 43966), "toyota": _S(30516, 29159), "kia": _S(28200, 22135),
                         "mg": _S(8158, 6687), "honda": _S(6014, 4050), "nissan": _S(4518, 1421), "renault": _S(3293, 2575)},
                "industry": 470000, "industry_approx": True,
                "sources": [["Autocar India", "https://www.autocarindia.com/industry/july-2026-car-sales-tata-holds-slim-lead-over-mahindra-440365"],
                            ["DriveSpark", "https://www.drivespark.com/four-wheelers/2026/top-10-carmakers-july-2026-maruti-tata-mahindra-lead-087865.html"]]},
    "2026-08": {"rows": {"maruti": _S(176971, 131278), "tata": _S(65253, 41001), "mahindra": _S(59257, 39399),
                         "hyundai": _S(54396, 44001), "kia": _S(29042, 19608), "toyota": _S(28410, 29302),
                         "skodavw": _S(7933, 7690), "mg": _S(7508, 6578), "honda": _S(5385, 3850),
                         "nissan": _S(3426, 1384), "renault": _S(2842, 3015)},
                "industry": 441576, "industry_ly": 327719,
                "sources": [["Autopunditz", "https://www.autopunditz.com/post/india-car-sales-snapshot-august-2026"],
                            ["Autocar India", "https://www.autocarindia.com/industry/august-2026-car-sales-tata-widens-monthly-lead-over-mahindra-440627"]]},
    "2026-09": {"rows": {"maruti": _S(181838, 132821), "tata": _S(68810, 59667), "mahindra": _S(64092, 56233),
                         "hyundai": _S(57166, 51547), "kia": _S(32017, 22700), "toyota": _S(25027, 27089),
                         "skodavw": _S(8320, 9416), "mg": _S(8018, 6728), "honda": _S(4465, 5305),
                         "renault": _S(3399, 4265), "nissan": _S(3300, 1652)},
                "industry": 457604, "industry_ly": 378457,
                "sources": [["Autopunditz", "https://www.autopunditz.com/post/india-car-sales-september-2026-oem-wise-dispatches"],
                            ["DriveSpark (Tata)", "https://www.drivespark.com/four-wheelers/2026/tata-car-sales-september-2026-68810-units-sold-088299.html"]]},
    "2026-10": {"rows": {"maruti": _S(212384, 176318), "tata": _S(73894, 61134), "mahindra": _S(73338, 71624),
                         "hyundai": _S(62799, 53792), "kia": _S(33462, 29556), "toyota": _S(29521, 40257),
                         "skodavw": _S(9083, 8252), "mg": _S(7014, 6397), "honda": _S(5429, 6394),
                         "renault": _S(4577, 5041), "nissan": _S(3257, 2548)},
                "sources": [["Autocar India", "https://www.autocarindia.com/car-news/october-2026-car-sales-tata-retains-second-place-441189"],
                            ["Business Today", "https://www.businesstoday.in/auto/story/festive-boom-maruti-mahindra-tata-motors-hyundai-post-record-domestic-sales-in-october-565002-2026-11-01"]]},
    # Coming in on 1 Dec 2026 (shown as "early numbers" until most carmakers have reported).
    "2026-11": {"rows": {"maruti": _S(189123, 170971), "tata": _S(60358, 57436), "mahindra": _S(56424, 56336),
                         "hyundai": _S(51850, 50340), "kia": _S(27402, 25489), "toyota": _S(25283, 30085),
                         "mg": _S(8708, 5754), "honda": _S(6047, 5204), "renault": _S(4073, 3662), "nissan": _S(2726)},
                "note": "Maruti's November figure is passenger vehicles only (cars, UVs and Eeco; its 1,92,021 'total domestic' also counts Super Carry LCVs).",
                "sources": [["Autocar India", "https://www.autocarindia.com/industry/november-2026-car-sales-pv-sales-grow-105-percent-yoy-441469"],
                            ["Business Upturn (Maruti)", "https://businessupturn.com/business/maruti-suzuki-reports-total-sales-of-235-478-units-in-november-2026/"],
                            ["Rushlane (Honda)", "https://www.rushlane.com/honda-car-sales-grow-16-in-nov-2026-ahead-of-alpha-ev-debut-12562565.html"]],
                "updated_at": "01 Dec 2026 20:45"},
}

# ── two-wheelers ──────────────────────────────────────────────────────────
COMPANIES_2W = [
    ("hero",   "Hero MotoCorp",            "HEROMOTOCO", "#dc2626"),
    ("honda",  "Honda (HMSI)",             None,         "#64748b"),
    ("tvs",    "TVS Motor",                "TVSMOTOR",   "#2563eb"),
    ("bajaj",  "Bajaj Auto",               "BAJAJ-AUTO", "#0891b2"),
    ("re",     "Royal Enfield (Eicher)",   "EICHERMOT",  "#a16207"),
    ("suzuki", "Suzuki Motorcycle",        None,         "#7c3aed"),
    ("yamaha", "Yamaha",                   None,         "#db2777"),
    ("ather",  "Ather Energy",             "ATHERENERG", "#16a34a"),
    ("ola",    "Ola Electric",             "OLAELEC",    "#111827"),
]
# Ola Electric doesn't publish monthly factory dispatches, so its figures are VAHAN
# registrations (vehicles registered to buyers). Shown for comparison but kept out of
# the total and the market-share column, which are dispatch-based.
RETAIL_ONLY_2W = {"ola"}

# Domestic two-wheeler dispatches (motorcycles + scooters + mopeds, incl. electric).
SEED_2W = {
    "2026-06": {"prev_only": True, "rows": {"hero": _S(502890), "honda": _S(468956), "tvs": _S(411014), "bajaj": _S(166956),
                                            "suzuki": _S(91264), "re": _S(102930), "yamaha": _S(66573), "ather": _S(31063),
                                            "ola": _S(16144)},
                "sources": [["Autocar India", "https://www.autocarindia.com/industry/bike-and-scooter-sales-report-uptick-in-july-2026-440378"]]},
    "2026-07": {"rows": {"hero": _S(501403, 412397), "honda": _S(476436, 466331), "tvs": _S(437394, 308720),
                         "bajaj": _S(165747, 139279), "suzuki": _S(123216, 96029), "re": _S(105317, 76254),
                         "yamaha": _S(72579, 50365), "ather": _S(31044, 15096),
                         "ola": _S(14106, 18449)},
                "industry": 1923483, "industry_ly": 1569120,
                "note": "Ola Electric's July 2025 figure is worked back from its reported growth.",
                "sources": [["DriveSpark (Ola, VAHAN)", "https://www.drivespark.com/two-wheelers/2026/electric-two-wheeler-sales-july-2026-ev-share-crosses-11-percent-087919.html"],
                            ["Autocar India", "https://www.autocarindia.com/industry/bike-and-scooter-sales-report-uptick-in-july-2026-440378"],
                            ["Autopunditz", "https://www.autopunditz.com/post/two-wheeler-sales-july-2026-hero-honda-tvs-bajaj-suzuki"]]},
    "2026-08": {"rows": {"hero": _S(542305, 519139), "honda": _S(517329, 481021), "tvs": _S(433796, 368862),
                         "bajaj": _S(201898, 184109), "suzuki": _S(103118, 91629), "re": _S(114204, 102876),
                         "yamaha": _S(68796, 60413), "ather": _S(29694, 22757),
                         "ola": _S(13916, 19464)},
                "industry": 2034698, "industry_ly": 1841914,
                "sources": [["Autopunditz (Ola, VAHAN)", "https://www.autopunditz.com/post/electric-two-wheeler-sales-august-2026"],
                            ["Autopunditz", "https://www.autopunditz.com/post/two-wheeler-sales-august-2026"],
                            ["Rushlane", "https://www.rushlane.com/two-wheeler-sales-aug-2026-hero-honda-tvs-bajaj-suzuki-royal-enfield-12555175.html"]]},
    "2026-09": {"rows": {"hero": _S(739432, 647591), "honda": _S(636768, 505693), "tvs": _S(482073, 413279),
                         "bajaj": _S(239771, 273188), "suzuki": _S(108806, 105886), "re": _S(121326, 113573),
                         "yamaha": _S(80782, 73307), "ather": _S(30121, 25137),
                         "ola": _S(13452, 13862)},
                "industry": 2463103, "industry_ly": 2170100,
                "sources": [["Autopunditz (Ola, VAHAN)", "https://www.autopunditz.com/post/electric-two-wheeler-sales-september-2026"],
                            ["Autopunditz", "https://www.autopunditz.com/post/two-wheeler-sales-september-2026-1"],
                            ["Autocar India", "https://www.autocarindia.com/industry/september-2026-two-wheeler-sales-hero-reclaims-top-spot-440944"]]},
    # Oct 2025 per maker (except Hero) worked back from each maker's reported growth %.
    "2026-10": {"rows": {"hero": _S(705084, 604829), "honda": _S(664831, 598947), "tvs": _S(514764, 421627),
                         "bajaj": _S(292885, 266477), "suzuki": _S(124599, 103488), "re": _S(121527, 116842),
                         "yamaha": _S(91151, 68380), "ather": _S(33786, 25830),
                         "ola": _S(12096, 16439)},
                "industry": 2577810, "industry_ly": 2220345,
                "note": "October 2025 figures (except Hero and Ola) are worked back from each maker's reported growth.",
                "sources": [["Autocar Professional (Ola, VAHAN)", "https://www.autocarpro.in/analysis/diwali-comes-early-for-electric-2ws-october-sales-cross-223000-tvs-delivers-record-60429-units-135631"],
                            ["Autopunditz", "https://www.autopunditz.com/post/two-wheeler-sales-october-2026-dispatches-market-share"],
                            ["Rushlane", "https://www.rushlane.com/two-wheeler-sales-oct-2026-hero-honda-tvs-bajaj-suzuki-royal-enfield-12560495.html"]]},
    # Coming in from 1 Dec 2026; the rest is added automatically as makers publish.
    "2026-11": {"rows": {"hero": _S(529066, 570520), "honda": _S(530197, 533663), "tvs": _S(400526, 365608),
                         "bajaj": _S(180333, 202510), "re": _S(101926, 90405), "suzuki": _S(95871, 96360),
                         "ola": _S(8771, 8886)},
                "note": "Ola Electric's November figures are early VAHAN counts (late registrations can still be added); November 2025 is worked back from its reported change.",
                "sources": [["Autocar Professional (Hero)", "https://www.autocarpro.in/news/hero-motocorp-dispatches-fall-8-percent-in-november-total-fy27-figures-up-12-percent-136285"],
                            ["Upstox live blog (Honda)", "https://upstox.com/news/market-news/stocks/november-auto-sales-2026-live-updates-maruti-suzuki-hyundai-m-and-m-tata-motors-pv-eicher-motors-force-tvs-hero-moto-corp-share-price/liveblog-204209/"],
                            ["The Bike Junction (TVS)", "https://thebikejunction.com/news/tvs-two-wheeler-sales-november-2026"],
                            ["Business Upturn (Bajaj)", "https://businessupturn.com/business/bajaj-auto-reports-november-2026-sales-with-11-drop-in-domestic-two-wheeler-sales/"],
                            ["Business Upturn (Royal Enfield)", "https://businessupturn.com/business/royal-enfield-november-2026-sales-rise-10-to-1-10-lakh-units-domestic-sales-grow-13/"],
                            ["Autocar Professional (Suzuki)", "https://www.autocarpro.in/news/suzuki-motorcycle-india-dispatches-dip-48-percent-in-november-136286"],
                            ["ElecTree (Ola, VAHAN)", "https://evelectree.com/article/electric-two-wheeler-sales-november-2026-1397"]],
                "updated_at": "01 Dec 2026 20:45"},
}

SEGMENTS = {
    "pv": {"store_key": STORE_KEY, "companies": COMPANIES, "seed": SEED, "noun": "carmakers", "retail": set()},
    "2w": {"store_key": "auto_sales_2w", "companies": COMPANIES_2W, "seed": SEED_2W, "noun": "two-wheeler makers",
           "retail": RETAIL_ONLY_2W},
}
LISTED_SYMBOLS_2W = {c[2] for c in COMPANIES_2W if c[2]}


def _seg(seg):
    return SEGMENTS.get((seg or "pv").lower(), SEGMENTS["pv"])


def segment_key(seg):
    return (seg or "pv").lower() if (seg or "pv").lower() in SEGMENTS else "pv"


MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _load(seg="pv"):
    try:
        from database import get_screener_results
        data, _ = get_screener_results(_seg(seg)["store_key"])
        if isinstance(data, dict):
            return data
    except Exception as e:
        print(f"[AutoSales] load failed: {e}")
    return {}


def _save(store, seg="pv"):
    from database import save_screener_results
    save_screener_results(_seg(seg)["store_key"], store)


def all_months(store=None, seg="pv"):
    """Seed + saved months (saved wins; a saved {'deleted': True} hides a month)."""
    store = store if store is not None else _load(seg)
    months = {k: v for k, v in _seg(seg)["seed"].items()}
    for k, v in (store.get("months") or {}).items():
        if v.get("deleted"):
            months.pop(k, None)
        elif k in months and not v.get("updated_by"):
            # Saved only by the automatic collector: keep its numbers, and still show seed
            # figures for makers it hasn't got (the seed can be newer than the saved copy).
            seed = months[k]
            rows = dict(seed.get("rows") or {})
            rows.update({rk: rv for rk, rv in (v.get("rows") or {}).items() if rv and rv.get("units")})
            src = [list(x) for x in (seed.get("sources") or [])]
            src += [list(x) for x in (v.get("sources") or []) if list(x) not in src]
            months[k] = dict(seed, **{kk: vv for kk, vv in v.items() if kk not in ("rows", "sources")})
            months[k]["rows"], months[k]["sources"] = rows, src[:12]
            months[k].pop("prev_only", None) if not seed.get("prev_only") else None
        else:
            months[k] = v
    return months


def _prev_month(m):
    y, mo = int(m[:4]), int(m[5:])
    return f"{y - 1}-12" if mo == 1 else f"{y}-{mo - 1:02d}"


def _pct(a, b):
    return round((a - b) / b * 100, 1) if a is not None and b else None


def month_label(m, short=False):
    return dt.date(int(m[:4]), int(m[5:]), 1).strftime("%b %Y" if short else "%B %Y")


def _release_day(m):
    """1st of the month after m — the day m's numbers come out."""
    y, mo = int(m[:4]), int(m[5:])
    return dt.date(y + (mo == 12), mo % 12 + 1, 1)


def build_view(today=None, store=None, filings=None, seg="pv"):
    seg = segment_key(seg)
    today = today or dt.date.today()
    months = all_months(store, seg)
    retail = _seg(seg).get("retail") or set()

    def reported(m, with_retail=False):
        return sum(1 for k, r in ((months.get(m) or {}).get("rows") or {}).items()
                   if (with_retail or k not in retail) and r and r.get("units"))

    def complete(m):
        """All makers that reported the month before are in — or a week has passed
        (stragglers that never report shouldn't hold the month back forever)."""
        return reported(m) >= reported(_prev_month(m)) or today >= _release_day(m) + dt.timedelta(days=7)

    # On the 1st makers report through the day. The newest month goes into the table at
    # once with what's in so far ("partial"); KPI tiles and market share stay on the
    # last complete month until everyone has reported.
    order = sorted(m for m, v in months.items() if not v.get("prev_only"))
    # From the 1st, show the month that's due as a column even before the first number is in.
    if order:
        due = dt.date(int(order[-1][:4]) + (order[-1][5:] == "12"), int(order[-1][5:]) % 12 + 1, 1).strftime("%Y-%m")
        if _release_day(due) <= today < _release_day(due) + dt.timedelta(days=7):
            months = dict(months)
            months[due] = {"rows": {}, "sources": []}
            order.append(due)
    partial = order[-1] if order and len(order) > 1 and not complete(order[-1]) else None
    full = [m for m in order if m != partial][-SHOW_MONTHS:]
    shown = full + ([partial] if partial else [])

    cols = []
    for m in shown:
        v = months[m]
        rows = {k: r for k, r in (v.get("rows") or {}).items() if k not in retail}      # totals: dispatches only
        tot = sum(r["units"] for r in rows.values() if r and r.get("units"))
        like = [(r["units"], r["ly"]) for r in rows.values() if r and r.get("units") and r.get("ly")]
        prev = months.get(_prev_month(m)) or {}
        prows = prev.get("rows") or {}
        like_m = [(rows[k]["units"], prows[k]["units"]) for k in rows
                  if rows[k] and rows[k].get("units") and (prows.get(k) or {}).get("units")]
        cols.append({
            "month": m, "label": month_label(m), "short": month_label(m, True),
            "partial": m == partial, "reported": reported(m), "expected": reported(_prev_month(m)),
            "total": tot,
            "total_yoy": _pct(sum(a for a, _ in like), sum(b for _, b in like)) if like else None,
            "total_mom": _pct(sum(a for a, _ in like_m), sum(b for _, b in like_m)) if like_m else None,
            "industry": v.get("industry"), "industry_ly": v.get("industry_ly"),
            "industry_approx": bool(v.get("industry_approx")),
            "industry_yoy": _pct(v.get("industry"), v.get("industry_ly")),
            "sources": v.get("sources") or [], "note": v.get("note"), "updated_by": v.get("updated_by"),
            "updated_at": v.get("auto_updated_at") or v.get("updated_at"),
        })
    ref_index = len(full) - 1                       # last complete month: KPIs + share
    companies = []
    for key, name, sym, color in _seg(seg)["companies"]:
        cells = []
        for c in cols:
            m = c["month"]
            r = ((months[m].get("rows") or {}).get(key)) or {}
            pr = (((months.get(_prev_month(m)) or {}).get("rows") or {}).get(key)) or {}
            u = r.get("units")
            cells.append({"units": u, "ly": r.get("ly"), "yoy": _pct(u, r.get("ly")),
                          "mom": _pct(u, pr.get("units")), "src": r.get("src"),
                          "share": round(u / c["total"] * 100, 1)
                          if u and c["total"] and key not in retail and not c["partial"] else None})
        if any(x["units"] for x in cells):
            companies.append({"key": key, "name": name, "symbol": sym, "color": color, "cells": cells,
                              "retail": key in retail})
    rk = max(ref_index, 0)
    companies.sort(key=lambda co: (co["retail"], -(co["cells"][rk]["units"] or 0)))   # registrations-only rows last

    # next release = the month after the last complete one (after October we wait for 1 December)
    latest = full[-1] if full else None
    nxt, due_now = None, False
    if latest:
        nm_month = dt.date(int(latest[:4]) + (latest[5:] == "12"), int(latest[5:]) % 12 + 1, 1).strftime("%Y-%m")
        nd = _release_day(nm_month)
        nxt = {"date": nd.isoformat(), "month": nm_month, "label": month_label(nm_month)}
        due_now = today >= nd
    st = (store if store is not None else _load(seg)) or {}
    return {
        "segment": seg,
        "months": cols, "companies": companies, "latest": latest, "ref_index": ref_index,
        "partial": partial, "next_release": nxt, "due_now": due_now,
        "auto": {"last_run": (st.get("auto") or {}).get("last_run"), "enabled": auto_enabled()},
        "filings": filings if filings is not None else latest_filings(seg=seg),
        "company_list": [{"key": k, "name": n, "symbol": s, "retail": k in retail} for k, n, s, _ in _seg(seg)["companies"]],
        "raw": {m: {"rows": v.get("rows") or {}, "industry": v.get("industry"), "industry_ly": v.get("industry_ly"),
                    "sources": v.get("sources") or []} for m, v in months.items()},
    }


def auto_enabled():
    import os
    return bool(os.environ.get("GEMINI_API_KEY", "").strip())


def latest_filings(limit=12, seg="pv"):
    """Sales-figure announcements from the listed makers of one segment, newest first (NSE feed)."""
    two = segment_key(seg) == "2w"
    try:
        import nse_feeds
        items = [x for x in nse_feeds.display_items("autosales") if (x.get("code") in LISTED_SYMBOLS_2W) == two]
    except Exception as e:
        print(f"[AutoSales] filings: {e}")
        return []
    items.sort(key=lambda x: x["dt"], reverse=True)
    return [{"company": x["company"], "symbol": x["code"], "when": x["dissem"], "dt": x["dt"],
             "headline": x.get("headline") or x.get("category"), "pdf_url": x.get("pdf_url")} for x in items[:limit]]


def save_month(month, rows, sources=None, industry=None, industry_ly=None, user=None, seg="pv"):
    """Admin entry. rows = {key: {'units': int, 'ly': int|None}}. Returns the saved month."""
    if not MONTH_RE.match(month or ""):
        raise ValueError("Month must look like 2026-11.")
    cfg = _seg(seg)
    names = {c[0]: c[1] for c in cfg["companies"]}

    def num(v, label):
        if v in (None, ""):
            return None
        try:
            n = int(float(str(v).replace(",", "").strip()))
        except ValueError:
            raise ValueError(f"{label}: '{v}' is not a number.")
        if n < 0 or n > 6_000_000:
            raise ValueError(f"{label}: {n} doesn't look like a monthly sales number.")
        return n

    clean = {}
    for k, r in (rows or {}).items():
        if k not in names or not isinstance(r, dict):
            continue
        u, ly = num(r.get("units"), names[k]), num(r.get("ly"), names[k])
        if u is not None:
            clean[k] = {"units": u, "ly": ly}
    if not clean:
        raise ValueError("Enter at least one of the %s' sales for the month." % cfg["noun"])
    src = []
    for s in (sources or [])[:5]:
        if isinstance(s, (list, tuple)) and len(s) == 2 and str(s[1]).startswith("http"):
            src.append([str(s[0])[:60], str(s[1])[:400]])
    store = _load(seg)
    store.setdefault("months", {})
    rec = {"rows": clean, "sources": src,
           "industry": num(industry, "Industry total"), "industry_ly": num(industry_ly, "Industry total last year"),
           "updated_by": user, "updated_at": dt.datetime.now().strftime("%d %b %Y %H:%M")}
    store["months"][month] = rec
    _save(store, seg)
    return rec


def delete_month(month, user=None, seg="pv"):
    if not MONTH_RE.match(month or ""):
        raise ValueError("Month must look like 2026-11.")
    store = _load(seg)
    store.setdefault("months", {})
    store["months"][month] = {"deleted": True, "updated_by": user}
    _save(store, seg)


def merge_auto(month, rows, sources=None, seg="pv", run_info=None):
    """Add automatically collected figures to a month. Only fills makers that have no
    number yet — anything already there (typed by an admin, or collected earlier) stays.
    rows = {key: {'units': int, 'ly': int|None, 'src': 'nse-pdf'|'web'}}. Returns the keys added."""
    seg = segment_key(seg)
    names = {c[0] for c in _seg(seg)["companies"]}
    store = _load(seg)
    store.setdefault("months", {})
    now = dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)
    added = []
    if month and rows:
        cur = all_months(store, seg).get(month) or {}
        rec = {k: v for k, v in cur.items()}
        rec.pop("prev_only", None)
        have = dict(rec.get("rows") or {})
        for k, r in rows.items():
            if k in names and r and r.get("units") and not (have.get(k) or {}).get("units"):
                have[k] = {"units": int(r["units"]), "ly": int(r["ly"]) if r.get("ly") else None,
                           "src": r.get("src") or "auto"}
                added.append(k)
        if added:
            rec["rows"] = have
            src = [list(x) for x in (rec.get("sources") or [])]
            seen = {x[1] for x in src if len(x) == 2}
            for nm, url in (sources or []):
                if url and url not in seen and len(src) < 10:
                    src.append([str(nm)[:60], str(url)[:400]])
                    seen.add(url)
            rec["sources"] = src
            rec["auto_updated_at"] = now.strftime("%d %b %Y %H:%M IST")
            store["months"][month] = rec
    auto = store.setdefault("auto", {})
    auto["last_run"] = now.strftime("%d %b %Y %H:%M IST")
    auto["last_run_ts"] = __import__("time").time()
    if run_info is not None:
        auto["last_result"] = run_info
    _save(store, seg)
    return added
