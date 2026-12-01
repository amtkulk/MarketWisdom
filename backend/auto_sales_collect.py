"""Collects each month's car and two-wheeler sales automatically, so nobody has to type them.

From the 1st of a month (when makers publish last month's numbers) a background job runs
every 30 minutes until every maker is in, at most until the 10th:

  1. Official filings first. Listed makers (Maruti, Tata PV, Mahindra, Hyundai, Hero, TVS,
     Bajaj, Eicher, Ather) post their sales release on NSE. The PDF is read and Gemini pulls
     out the domestic figure for the month (and the same month last year).
  2. Web search for the rest. Unlisted makers (Kia, Toyota, Honda, Suzuki, Yamaha, …) only
     publish press releases. Gemini with Google Search looks them up. A number is accepted
     only if two separate searches give the same figure (within 0.5%).

Every number must also pass sanity checks (not wildly different from the previous month or
from last year). Numbers already on the page — typed by an admin or collected earlier — are
never overwritten. Without GEMINI_API_KEY nothing runs.
"""
import datetime as dt
import json
import os
import threading
import time
import urllib.request

import auto_sales as S

MODELS = ["gemini-3-flash-preview", "gemini-flash-latest"]
RUN_EVERY_BUSY = 30 * 60        # 1st–3rd, 8 am–11 pm IST
RUN_EVERY_QUIET = 3 * 60 * 60   # other days up to the 10th
LAST_DAY = 10

# NSE symbol → maker key, per segment
PDF_MAKERS = {
    "pv": {"MARUTI": "maruti", "TMPV": "tata", "TATAMOTORS": "tata", "M&M": "mahindra", "HYUNDAI": "hyundai"},
    "2w": {"HEROMOTOCO": "hero", "TVSMOTOR": "tvs", "BAJAJ-AUTO": "bajaj", "EICHERMOT": "re", "ATHERENERG": "ather"},
}

# What exactly to read for each maker (matches how the page's figures are defined).
DEFINE = {
    "maruti": "Maruti Suzuki: domestic passenger vehicle sales (exclude light commercial vehicles, supplies to other makers such as Toyota, and exports)",
    "tata": "Tata Motors Passenger Vehicles: domestic passenger vehicle sales including EVs (exclude exports)",
    "mahindra": "Mahindra & Mahindra: domestic utility vehicles / SUVs (passenger vehicles only; exclude commercial vehicles, tractors, exports)",
    "hyundai": "Hyundai Motor India: domestic sales (exclude exports)",
    "kia": "Kia India: domestic sales (exclude exports)",
    "toyota": "Toyota Kirloskar Motor: domestic sales (exclude exports)",
    "skodavw": "Skoda Auto Volkswagen India: Skoda + Volkswagen domestic sales combined",
    "mg": "JSW MG Motor India: domestic retail/wholesale as the company reports",
    "honda": "Honda Cars India: domestic sales (exclude exports)",
    "renault": "Renault India: domestic sales",
    "nissan": "Nissan Motor India: domestic sales (exclude exports)",
    "hero": "Hero MotoCorp: domestic two-wheeler dispatches including Vida EVs (exclude exports)",
    "honda2w": "Honda Motorcycle & Scooter India (HMSI): domestic two-wheeler sales (exclude exports)",
    "tvs": "TVS Motor: domestic two-wheeler sales (motorcycles + scooters + mopeds incl. EVs; exclude exports and three-wheelers)",
    "bajaj": "Bajaj Auto: domestic two-wheeler sales (exclude exports and commercial vehicles)",
    "re": "Royal Enfield (Eicher Motors): domestic motorcycle sales (exclude exports)",
    "suzuki": "Suzuki Motorcycle India: domestic sales (exclude exports)",
    "yamaha": "India Yamaha Motor: domestic sales (exclude exports)",
    "ather": "Ather Energy: domestic sales / dispatches",
    "ola": "Ola Electric: VAHAN registrations for the month (Ola does not publish dispatches)",
}

_state = {"started": False, "running": False, "last": {}}
_lock = threading.Lock()


def _define(seg, key):
    return DEFINE.get("honda2w" if (seg == "2w" and key == "honda") else key, key)


def _ist_now():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _due_month(today):
    """The month whose numbers come out this month (December → November)."""
    first = today.replace(day=1)
    return (first - dt.timedelta(days=1)).strftime("%Y-%m")


def _client():
    from google import genai
    return genai.Client(api_key=os.environ.get("GEMINI_API_KEY", "").strip())


def _json_from(text):
    text = (text or "").replace("```json", "").replace("```", "")
    a, b = text.find("{"), text.rfind("}")
    return json.loads(text[a:b + 1]) if a != -1 and b > a else None


def _ask(contents, search=False):
    """(parsed JSON or None, [[title, url], …] grounding sources)."""
    from google.genai import types
    client = _client()
    tools = [types.Tool(google_search=types.GoogleSearch())] if search else None
    for model in MODELS:
        try:
            cfg = types.GenerateContentConfig(temperature=0, tools=tools) if tools else types.GenerateContentConfig(temperature=0)
            resp = client.models.generate_content(model=model, contents=contents, config=cfg)
            data = _json_from(resp.text)
            if data is None:
                continue
            src = []
            try:
                for ch in (resp.candidates[0].grounding_metadata.grounding_chunks or [])[:4]:
                    if ch.web and ch.web.uri:
                        src.append([ch.web.title or "Web source", ch.web.uri])
            except Exception:
                pass
            return data, src
        except Exception as e:
            print(f"[AutoSales] Gemini ({model}) failed: {e}")
            continue
    return None, []


def _int(v):
    try:
        n = int(float(str(v).replace(",", "").strip()))
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def sane(units, ly=None, prev=None):
    """Reject figures that can't be right for one maker in one month."""
    if not units or units > 3_000_000:
        return False
    if prev and not (0.35 <= units / prev <= 2.5):
        return False
    if ly and not (0.3 <= units / ly <= 3.0):
        return False
    return True


# ── 1. official NSE filings ────────────────────────────────────────────────

def _fetch_pdf(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0",
                                               "Accept": "application/pdf,*/*", "Referer": "https://www.nseindia.com/"})
    with urllib.request.urlopen(req, timeout=25) as r:
        data = r.read(8 * 1024 * 1024)
    return data if data[:4] == b"%PDF" else None


def from_filings(seg, month, missing, prev_rows, done_links):
    """{key: row} read from the makers' NSE sales filings published since the 1st."""
    from google.genai import types
    import nse_feeds
    out, sources = {}, []
    want = PDF_MAKERS[seg]
    rel = S._release_day(month).isoformat()
    label = S.month_label(month)
    try:
        items = nse_feeds.display_items("autosales")
    except Exception as e:
        print(f"[AutoSales] filings: {e}")
        return out, sources
    for it in sorted(items, key=lambda x: x["dt"]):
        key = want.get(it.get("code"))
        url = it.get("pdf_url") or ""
        if not key or key not in missing or key in out or it["dt"][:10] < rel or url in done_links:
            continue
        if not url.lower().endswith(".pdf"):
            continue
        done_links.add(url)
        try:
            pdf = _fetch_pdf(url)
        except Exception as e:
            print(f"[AutoSales] PDF {url}: {e}")
            done_links.discard(url)          # try again next run
            continue
        if not pdf:
            continue
        prompt = ("This is a company's stock-exchange filing. If it reports monthly vehicle sales, extract: "
                  f"{_define(seg, key)}, for {label}, and for the same month one year earlier. "
                  'Return ONLY JSON: {"month": "YYYY-MM the figures are for", "units": int or null, '
                  '"ly": int or null}. Use null if the filing does not give that exact figure.')
        data, _ = _ask([types.Part.from_bytes(data=pdf, mime_type="application/pdf"), prompt])
        if not data or str(data.get("month", ""))[:7] != month:
            continue
        u, ly = _int(data.get("units")), _int(data.get("ly"))
        if sane(u, ly, (prev_rows.get(key) or {}).get("units")):
            out[key] = {"units": u, "ly": ly if (ly and sane(u, ly)) else None, "src": "nse-pdf"}
            sources.append(["NSE filing (%s)" % it.get("code"), url])
    return out, sources


# ── 2. web search, two independent passes must agree ───────────────────────

def from_search(seg, month, missing, prev_rows):
    if not missing:
        return {}, []
    label = S.month_label(month)
    rel = S._release_day(month).strftime("%d %B %Y")
    lines = "\n".join(f'- "{k}": {_define(seg, k)}' for k in missing)
    prompt = (f"Search the web for India's monthly vehicle sales for {label}, which companies publish from {rel}. "
              f"For each company below give the figure it officially reported for {label} (domestic only, as defined), "
              f"and the figure for the same month one year earlier. If a company has not published {label} numbers yet, "
              "or you cannot find the exact figure, use null — never estimate.\n"
              f"{lines}\n"
              'Return ONLY JSON: {"makers": {"<key>": {"units": int or null, "ly": int or null}}}')
    runs = []
    for _ in range(2):
        data, src = _ask(prompt, search=True)
        runs.append(((data or {}).get("makers") or {}, src))
    (a, src_a), (b, src_b) = runs
    out = {}
    for k in missing:
        ua, ub = _int((a.get(k) or {}).get("units")), _int((b.get(k) or {}).get("units"))
        if not ua or not ub or abs(ua - ub) > 0.005 * max(ua, ub):
            continue
        la, lb = _int((a.get(k) or {}).get("ly")), _int((b.get(k) or {}).get("ly"))
        ly = la if (la and lb and abs(la - lb) <= 0.005 * max(la, lb)) else None
        if sane(ua, ly, (prev_rows.get(k) or {}).get("units")):
            out[k] = {"units": ua, "ly": ly if (ly and sane(ua, ly)) else None, "src": "web"}
    return out, (src_a + src_b)[:4] if out else []


# ── the job ────────────────────────────────────────────────────────────────

def missing_makers(seg, month):
    """Makers that reported last month but have no figure yet for `month`."""
    months = S.all_months(None, seg)
    cur = (months.get(month) or {}).get("rows") or {}
    prev = (months.get(S._prev_month(month)) or {}).get("rows") or {}
    keys = [c[0] for c in S._seg(seg)["companies"]]
    return [k for k in keys if (prev.get(k) or {}).get("units") and not (cur.get(k) or {}).get("units")], prev


def collect(seg, month=None, today=None):
    """One pass for one segment. Returns the keys added."""
    if not S.auto_enabled():
        return []
    today = today or _ist_now().date()
    month = month or _due_month(today)
    missing, prev = missing_makers(seg, month)
    if not missing:
        S.merge_auto(month, {}, seg=seg, run_info="all makers in")
        return []
    store = S._load(seg)
    done_links = set(((store.get("auto") or {}).get("pdf_done") or {}).get(month) or [])
    rows, sources = {}, []
    try:
        r1, s1 = from_filings(seg, month, set(missing), prev, done_links)
        rows.update(r1); sources += s1
    except Exception as e:
        print(f"[AutoSales] filings pass ({seg}): {e}")
    try:
        r2, s2 = from_search(seg, month, [k for k in missing if k not in rows], prev)
        rows.update(r2); sources += s2
    except Exception as e:
        print(f"[AutoSales] search pass ({seg}): {e}")
    added = S.merge_auto(month, rows, sources, seg=seg,
                         run_info="added %d: %s" % (len(rows), ", ".join(sorted(rows))) if rows else "nothing new yet")
    if done_links:
        st = S._load(seg)
        st.setdefault("auto", {}).setdefault("pdf_done", {})[month] = sorted(done_links)[-40:]
        S._save(st, seg)
    if added:
        print(f"[AutoSales] {seg} {month}: added {', '.join(added)}")
    return added


def _due_to_run(seg, now):
    if now.day > LAST_DAY:
        return False
    busy = now.day <= 3 and 8 <= now.hour < 23
    if not busy and not (7 <= now.hour < 23):
        return False
    every = RUN_EVERY_BUSY if busy else RUN_EVERY_QUIET
    last = _state["last"].get(seg)
    if last is None:
        last = (S._load(seg).get("auto") or {}).get("last_run_ts") or 0     # survives restarts/deploys
    return time.time() - last >= every


def run_due(now=None):
    now = now or _ist_now()
    for seg in ("pv", "2w"):
        try:
            if not _due_to_run(seg, now):
                continue
            missing, _ = missing_makers(seg, _due_month(now.date()))
            _state["last"][seg] = time.time()
            if missing:
                collect(seg, today=now.date())
        except Exception as e:
            print(f"[AutoSales] auto collect {seg}: {e}")


def _loop():
    time.sleep(90)                       # let the server finish starting
    while True:
        with _lock:
            _state["running"] = True
        try:
            run_due()
        finally:
            with _lock:
                _state["running"] = False
        time.sleep(300)


def ensure_started():
    if _state["started"] or os.environ.get("MW_NO_POLLERS") == "1" or not S.auto_enabled():
        return
    with _lock:
        if _state["started"]:
            return
        _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="auto-sales-collect").start()
