"""IPO Watch: open, upcoming and about-to-list IPOs (mainboard + SME) with the grey market premium.

Sources, merged by company name:
  1. NiftyTrader's public GMP pages  → GMP, expected listing, dates, lot size, issue size, mainboard/SME
  2. NSE's IPO APIs (when NSE answers our server)  → official price band, dates, times subscribed
  3. Gemini + Google Search (every few hours)  → a one-line "what the company does", price band and
     subscription for names the others lack, and the whole list if both sources above fail

GMP is unofficial: it is the premium quoted in an unregulated grey market. We keep one GMP
reading per IPO per day so the page can show whether it is rising or falling.
"""
import datetime as dt
import json
import os
import re
import threading
import time

STORE_KEY = "ipo_store"
REFRESH_EVERY = 30 * 60          # NiftyTrader + NSE
AI_EVERY = 3 * 3600              # Gemini enrichment
NT_PAGES = (("https://www.niftytrader.in/ipo/gmp/mainboard", "Mainboard"),
            ("https://www.niftytrader.in/ipo/gmp/sme", "SME"),
            ("https://www.niftytrader.in/ipo/gmp", None))
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
MODELS = ("gemini-2.5-flash", "gemini-2.0-flash")

_state = {"started": False, "running": False, "nse_get": None, "last_err": {}, "last_run": 0.0, "last_ai": 0.0}
_lock = threading.Lock()


def init(nse_get=None):
    _state["nse_get"] = nse_get


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


# ── small parsers ──────────────────────────────────────────────────────────

_STOP = {"ipo", "ltd", "limited", "the", "india", "private", "pvt", "and", "&", "co", "company", "sme", "nse", "bse"}


def norm(name):
    t = re.sub(r"\(.*?\)", " ", (name or "").lower())
    t = re.sub(r"[^a-z0-9 ]+", " ", t)
    return [w for w in t.split() if w not in _STOP]


def same(a, b):
    ta, tb = norm(a), norm(b)
    if not ta or not tb:
        return False
    if ta[0] != tb[0]:
        return False
    sa, sb = set(ta), set(tb)
    return len(sa & sb) / max(1, min(len(sa), len(sb))) >= 0.6


def clean_name(name):
    n = re.sub(r"\s+", " ", (name or "")).strip()
    n = re.sub(r"\s+IPO\b.*$", "", n, flags=re.I).strip()
    return n


def num(v):
    if v is None:
        return None
    if isinstance(v, (int, float)):
        return float(v)
    m = re.search(r"-?\d[\d,]*\.?\d*", str(v))
    if not m:
        return None
    try:
        return float(m.group(0).replace(",", ""))
    except ValueError:
        return None


def pdate(v):
    """'11 Dec 2026', '11-Dec-2026', '2026-12-11', '11/12/2026' → 'YYYY-MM-DD' or None."""
    if not v:
        return None
    s = str(v).strip()
    for f in ("%Y-%m-%d", "%d %b %Y", "%d-%b-%Y", "%d %B %Y", "%d/%m/%Y", "%b %d, %Y", "%d %b %y", "%d-%b-%y",
              "%a, %d %b %Y", "%a, %b %d, %Y"):
        try:
            return dt.datetime.strptime(s, f).date().isoformat()
        except ValueError:
            pass
    m = re.search(r"(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -,]*(\d{4})", s)
    if m:
        try:
            return dt.datetime.strptime("%s %s %s" % m.groups(), "%d %b %Y").date().isoformat()
        except ValueError:
            pass
    m = re.search(r"(\d{4})-(\d{2})-(\d{2})", s)
    return "%s-%s-%s" % m.groups() if m else None


def price_band(s):
    """'Rs.95 to Rs.100' / '₹340-351' / '351' → (low, high)."""
    if s is None:
        return None, None
    if isinstance(s, (int, float)):
        return float(s), float(s)
    xs = [float(x.replace(",", "")) for x in re.findall(r"\d[\d,]*\.?\d*", str(s))]
    xs = [x for x in xs if x > 0]
    if not xs:
        return None, None
    return min(xs[:2]), max(xs[:2])


# ── source 1: NiftyTrader ──────────────────────────────────────────────────

def _http(url, timeout=15):
    from curl_cffi import requests as cffi
    r = cffi.get(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*"},
                 impersonate="chrome120", timeout=timeout)
    if r.status_code != 200:
        raise RuntimeError("HTTP %s" % r.status_code)
    return r.text


def _cells(tr):
    return [re.sub(r"\s+", " ", c.get_text(" ", strip=True)) for c in tr.find_all(["td", "th"])]


def parse_nt_table(html, kind=None):
    """Rows of NiftyTrader's GMP table → list of dicts."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for table in soup.find_all("table"):
        head = None
        for tr in table.find_all("tr"):
            cells = _cells(tr)
            low = [c.lower() for c in cells]
            if head is None:
                if any("gmp" in c for c in low) and any("company" in c or "ipo" in c for c in low):
                    head = low
                continue
            if len(cells) < 5:
                continue
            row = dict(zip(head, cells))

            def col(*keys, skip=None):
                for k in head:
                    if any(x in k for x in keys) and not (skip and skip in k):
                        return row.get(k)
                return None
            name = clean_name(col("company", "ipo name", "name"))
            if not name:
                continue
            link = None
            for a in tr.find_all("a", href=True):
                h = a["href"]
                if "/ipo/" in h and "gmp" not in h:
                    link = h if h.startswith("http") else "https://www.niftytrader.in" + (h if h.startswith("/") else "/" + h)
                    break
            gmp = num(col("gmp"))
            est_txt = col("est") or ""
            est = None
            m = re.search(r"₹\s*([\d,]+\.?\d*)", est_txt)
            if m:
                est = float(m.group(1).replace(",", ""))
            size_txt = col("issue size", "issue price", "size") or ""
            size = num(size_txt) if "cr" in size_txt.lower() else None
            price = None
            if "cr" not in size_txt.lower() and num(size_txt):
                price = num(size_txt)
            if price is None and est is not None and gmp is not None:
                price = round(est - gmp, 2)
            out.append({
                "name": name, "type": kind, "gmp": gmp, "est_listing": est, "price_high": price,
                "issue_size_cr": size, "lot": int(num(col("lot")) or 0) or None,
                "open": pdate(col("open")), "close": pdate(col("close")),
                "allotment": pdate(col("allot")), "listing": pdate(col("listing", skip="est")),
                "nt_status": col("status"), "nt_url": link,
            })
        if out:
            break
    return out


def fetch_niftytrader():
    rows, errs = [], []
    seen_kind = False
    for url, kind in NT_PAGES:
        if kind is None and seen_kind:
            continue                      # the combined page is only a fallback
        try:
            got = parse_nt_table(_http(url), kind)
            if got:
                seen_kind = seen_kind or bool(kind)
                for g in got:
                    if not any(same(g["name"], r["name"]) for r in rows):
                        rows.append(g)
            else:
                errs.append("%s: no table" % url.rsplit("/", 1)[-1])
        except Exception as e:
            errs.append("%s: %s" % (url.rsplit("/", 1)[-1], str(e).splitlines()[0][:80]))
    return rows, errs


# ── source 2: NSE ──────────────────────────────────────────────────────────

def _nse_rows(data, status):
    if isinstance(data, dict):
        data = data.get("data") or data.get("activeIssues") or []
    out = []
    for d in data or []:
        if not isinstance(d, dict):
            continue
        name = clean_name(d.get("companyName") or d.get("company") or d.get("symbol"))
        if not name:
            continue
        lo, hi = price_band(d.get("issuePrice") or d.get("priceBand"))
        series = (d.get("series") or "").upper()
        subs = num(d.get("noOfTimeIssueSubscribed") or d.get("noOfTimesIssueSubscribed"))
        out.append({"name": name, "symbol": d.get("symbol"), "type": "SME" if series == "SME" else ("Mainboard" if series else None),
                    "price_low": lo, "price_high": hi, "open": pdate(d.get("issueStartDate")),
                    "close": pdate(d.get("issueEndDate")), "subs_total": subs, "exchange": "NSE",
                    "issue_size_txt": d.get("issueSize")})
    return out


_nse_sess = {"s": None, "at": 0.0}


def nse_get(path):
    """NSE JSON the way a browser gets it: Chrome-like TLS, cookies from the IPO page, then the API.
    NSE refuses plain scripts from cloud servers far more often than a real browser session.
    Falls back to the app's own NSE helper."""
    errs = []
    try:
        from curl_cffi import requests as cffi
        for attempt in range(2):
            if _nse_sess["s"] is None or time.time() - _nse_sess["at"] > 240 or attempt:
                ss = cffi.Session(impersonate="chrome120")
                ss.get("https://www.nseindia.com/market-data/all-upcoming-issues-ipo",
                       headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml,*/*;q=0.8",
                                "Accept-Language": "en-US,en;q=0.9"}, timeout=12)
                _nse_sess.update(s=ss, at=time.time())
            r = _nse_sess["s"].get("https://www.nseindia.com" + path, timeout=12,
                                    headers={"User-Agent": UA, "Accept": "application/json, text/plain, */*",
                                             "Referer": "https://www.nseindia.com/market-data/all-upcoming-issues-ipo",
                                             "X-Requested-With": "XMLHttpRequest"})
            if r.status_code == 200 and r.text.lstrip()[:1] in "[{":
                return r.json()
            errs.append("HTTP %s" % r.status_code)
            _nse_sess["s"] = None
    except Exception as e:
        errs.append(str(e).splitlines()[0][:60])
        _nse_sess["s"] = None
    g = _state.get("nse_get")
    if g:
        d = g(path)
        if d is not None:
            return d
    _state["last_err"]["nse"] = ", ".join(dict.fromkeys(errs)) or "no answer"
    return None


def fetch_nse():
    g = nse_get
    rows, errs = [], []
    for ep, st in (("/api/ipo-current-issue", "open"), ("/api/all-upcoming-issues?category=ipo", "upcoming")):
        try:
            d = g(ep)
            if d is None:
                errs.append(ep.split("?")[0] + ": " + _state["last_err"].get("nse", "no answer"))
                continue
            rows += _nse_rows(d, st)
        except Exception as e:
            errs.append(ep + ": " + str(e)[:60])
    return rows, errs


# ── issue split (fresh vs OFS) from NiftyTrader's IPO page ─────────────────

def slug_url(name):
    return "https://www.niftytrader.in/ipo/" + re.sub(r"[^a-z0-9]+", "-", clean_name(name).lower()).strip("-") + "-ipo"


def parse_nt_detail(html):
    """'Fresh Issue 2,56,41,025 shares ₹900.00 Cr' / 'Offer for Sale … ₹283.57 Cr' → {fresh_cr, ofs_cr, total_cr}."""
    from bs4 import BeautifulSoup
    txt = re.sub(r"\s+", " ", BeautifulSoup(html, "html.parser").get_text(" ", strip=True))
    out = {}
    for key, pat in (("fresh_cr", r"Fresh Issue"), ("ofs_cr", r"Offer for Sale|OFS"), ("total_cr", r"Total Issue")):
        for m in re.finditer(pat, txt, flags=re.I):
            seg = txt[m.end():m.end() + 90]
            a = re.search(r"₹\s*([\d,]+\.?\d*)\s*(Cr|crore)", seg, flags=re.I)
            if a:
                out[key] = float(a.group(1).replace(",", ""))
                break
    if "fresh_cr" in out and "ofs_cr" not in out and re.search(r"(no|nil)\s+(offer for sale|ofs)|fresh issue only|entirely (a )?fresh", txt, re.I):
        out["ofs_cr"] = 0.0
    if "ofs_cr" in out and "fresh_cr" not in out and re.search(r"(no|nil)\s+fresh|offer for sale only|entirely (an )?(offer for sale|ofs)", txt, re.I):
        out["fresh_cr"] = 0.0
    if out.get("total_cr") and "fresh_cr" in out and "ofs_cr" not in out and out["total_cr"] - out["fresh_cr"] >= 0:
        out["ofs_cr"] = round(out["total_cr"] - out["fresh_cr"], 2)
    return out


def fetch_nt_details(items, limit=8):
    """Fill fresh/OFS for current IPOs that don't have it (re-check every 12 h)."""
    done, errs = 0, []
    now = time.time()
    for it in items:
        if done >= limit:
            break
        if status_of(it) not in ("open", "upcoming", "closed"):
            continue
        m = it.setdefault("money", {})
        if m.get("fresh_cr") is not None and m.get("ofs_cr") is not None:
            continue
        if now - m.get("nt_tried", 0) < 12 * 3600:
            continue
        m["nt_tried"] = now
        done += 1
        for url in dict.fromkeys([it.get("nt_url"), slug_url(it["name"])]):
            if not url:
                continue
            try:
                d = parse_nt_detail(_http(url))
                if d.get("fresh_cr") is not None or d.get("ofs_cr") is not None:
                    for k, v in d.items():
                        m[k] = v
                    m["split_src"] = "nt"
                    break
            except Exception as e:
                errs.append("%s: %s" % (url.rsplit("/", 1)[-1], str(e).splitlines()[0][:50]))
    return done, errs


# ── category-wise subscription ─────────────────────────────────────────────

SUB_KEYS = ("qib", "nii", "bnii", "snii", "retail", "emp", "total")


def _cat(label):
    l = (label or "").lower()
    if "qualified" in l or re.search(r"\bqib", l):
        return "qib"
    if "employee" in l:
        return "emp"
    if "retail" in l or re.search(r"\brii\b", l):
        return "retail"
    if "non institutional" in l or "non-institutional" in l or re.search(r"\b[bs]?nii\b|\bhni", l) or "bidders with" in l:
        if re.search(r"more than|above|> ?(rs|₹)|bnii|big", l):
            return "bnii"
        if re.search(r"up ?to|upto|between|less than|< ?(rs|₹)|snii|small", l):
            return "snii"
        return "nii"
    if l.strip().startswith("total") or "total" == l.strip():
        return "total"
    return None


def parse_nse_category(d):
    rows = d.get("dataList") or d.get("data") or [] if isinstance(d, dict) else d or []
    out = {}
    for r in rows:
        if not isinstance(r, dict):
            continue
        k = _cat(r.get("category") or r.get("categoryName") or "")
        if not k or k in out:
            continue
        v = None
        for f in ("noOfTotalMeant", "noOfTimesSubscribed", "subscriptionTimes", "times"):
            if r.get(f) not in (None, "", "-"):
                v = num(r.get(f))
                break
        if v is None:
            off, bid = num(r.get("noOfShareOffered") or r.get("noOfSharesOffered")), num(r.get("noOfSharesBid") or r.get("noOfShareBid"))
            if off and bid is not None:
                v = round(bid / off, 2)
        if v is not None:
            out[k] = v
    if out:
        t = (d.get("updateTime") or d.get("timestamp") or "") if isinstance(d, dict) else ""
        out["as_of"] = _nice_time(t) or now_ist().strftime("%-d %b, %I:%M %p")
    return out


def _nice_time(t):
    t = str(t or "").strip()
    for f in ("%d-%b-%Y %H:%M:%S", "%d-%b-%Y %H:%M", "%d-%m-%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            d = dt.datetime.strptime(t, f)
            return "%d %s, %s" % (d.day, d.strftime("%b"), d.strftime("%I:%M %p").lstrip("0"))
        except ValueError:
            pass
    return t[:40]


def fetch_nse_subs(items):
    g = nse_get
    got, errs = 0, []
    today = now_ist().date().isoformat()
    for it in items:
        if not it.get("symbol") or status_of(it) != "open" and it.get("close") != today:
            continue
        try:
            d = g("/api/ipo-active-category?symbol=" + str(it["symbol"]))
            s = parse_nse_category(d) if d else {}
            if s.get("total") is not None or len(s) > 2:
                set_subs(it, s, "nse")
                got += 1
            elif d is None:
                errs.append(it["symbol"] + ": " + _state["last_err"].get("nse", "no answer"))
        except Exception as e:
            errs.append(str(e)[:60])
    return got, errs


def set_subs(it, s, src):
    """Keep the newest category-wise figures. During bidding the numbers only go up, so a lower
    total (a stale search result) is ignored."""
    cur = it.get("subs") or {}
    new = {k: s[k] for k in SUB_KEYS if s.get(k) is not None and s[k] >= 0}
    if not new:
        return False
    if new.get("total") is None and len(new) < 3:
        return False
    if cur.get("total") is not None and new.get("total") is not None and new["total"] < cur["total"] * 0.98:
        return False                      # went backwards: an older figure
    new["as_of"] = s.get("as_of") or now_ist().strftime("%d %b, %I:%M %p")
    new["src"] = src
    new["day"] = now_ist().date().isoformat()
    it["subs"] = new
    if new.get("total") is not None:
        it["subs_total"] = new["total"]
    if new.get("retail") is not None:
        it["subs_retail"] = new["retail"]
    return True


# ── source 3: Gemini + Google Search ───────────────────────────────────────

def _gemini(prompt):
    """(parsed JSON, errors) from Gemini with Google Search."""
    if not os.environ.get("GEMINI_API_KEY", "").strip():
        return None, ["no GEMINI_API_KEY"]
    from google import genai
    from google.genai import types
    client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY", "").strip())
    errs = []
    for model in MODELS:
        try:
            cfg = types.GenerateContentConfig(temperature=0, tools=[types.Tool(google_search=types.GoogleSearch())])
            resp = client.models.generate_content(model=model, contents=prompt, config=cfg)
            arr = _json_from(resp.text)
            if arr is not None:
                return arr, errs
            errs.append(model + ": no JSON")
        except Exception as e:
            errs.append("%s: %s" % (model, str(e).splitlines()[0][:80]))
    return None, errs


KINDS = ("debt", "expansion", "working_capital", "lending", "acquisition", "general", "other")


def fetch_ai_money(items, limit=6):
    """Objects of the issue + who is selling, from the prospectus (once per IPO; retried every 6 h if missing)."""
    now = time.time()
    want = [it for it in items if status_of(it) in ("open", "upcoming", "closed")
            and not (it.get("money") or {}).get("objects") and now - (it.get("money") or {}).get("ai_tried", 0) >= 6 * 3600][:limit]
    if not want:
        return 0, []
    for it in want:
        it.setdefault("money", {})["ai_tried"] = now
    prompt = (
        "For each of these Indian IPOs, use Google Search to read the red herring prospectus summary "
        "(Objects of the Issue, issue structure): %s.\n"
        "Reply with ONLY a JSON array, one object per IPO: {\"name\": ..., \"fresh_cr\": fresh issue size in ₹ crore "
        "(0 if none), \"ofs_cr\": offer-for-sale size in ₹ crore (0 if none), \"sellers\": who sells in the OFS in at most "
        "8 words (e.g. 'Promoters and private equity investor XYZ') or null, \"objects\": [{\"what\": plain English, at most "
        "8 words, \"cr\": ₹ crore or null, \"kind\": one of %s}] (at most 4, biggest first; 'general' for general "
        "corporate purposes)}. Use null when you can't find it; do not guess numbers."
        % ("; ".join(it["name"] + (" (%s)" % it["type"] if it.get("type") else "") for it in want), ", ".join(KINDS)))
    arr, errs = _gemini(prompt)
    got = 0
    for d in arr if isinstance(arr, list) else []:
        if not isinstance(d, dict) or not d.get("name"):
            continue
        it = next((x for x in want if same(x["name"], clean_name(d["name"]))), None)
        if not it:
            continue
        m = it["money"]
        objs = []
        for o in (d.get("objects") or [])[:4]:
            if isinstance(o, dict) and o.get("what"):
                k = str(o.get("kind") or "other").lower().strip()
                objs.append({"what": str(o["what"]).strip()[:70], "cr": num(o.get("cr")), "kind": k if k in KINDS else "other"})
        if objs:
            m["objects"] = objs
        if d.get("sellers"):
            m["sellers"] = str(d["sellers"]).strip()[:70]
        for k in ("fresh_cr", "ofs_cr"):
            v = num(d.get(k))
            if v is not None and m.get(k) is None:
                m[k] = v
                m["split_src"] = m.get("split_src") or "ai"
        got += 1
    return got, errs


def fetch_ai_subs(items):
    """Latest category-wise subscription for IPOs being bid on now (or that closed today)."""
    today = now_ist().date().isoformat()
    want = [it for it in items if status_of(it) == "open" or (it.get("close") == today)]
    want = [it for it in want if (it.get("subs") or {}).get("src") != "nse" or (it.get("subs") or {}).get("day") != today]
    if not want:
        return 0, []
    prompt = (
        "Today is %s (India). Using Google Search (Chittorgarh, NSE/BSE, Moneycontrol, Economic Times), give the LATEST "
        "category-wise subscription status of these IPOs: %s.\n"
        "Reply with ONLY a JSON array: {\"name\": ..., \"as_of\": e.g. 'Dec 9, 5:00 PM (Day 1)', \"qib\": times subscribed "
        "by QIBs excluding anchor, \"nii\": NII/HNI total, \"bnii\": big NII (above ₹10 lakh), \"snii\": small NII "
        "(₹2-10 lakh), \"retail\": retail, \"emp\": employee, \"total\": overall}. Numbers are 'times' (e.g. 2.35). "
        "Use null for a category with no reservation or no data yet; if bidding has not started, all null. Do not guess."
        % (now_ist().strftime("%d %B %Y %I:%M %p"), "; ".join(it["name"] + " IPO" for it in want)))
    arr, errs = _gemini(prompt)
    got = 0
    for d in arr if isinstance(arr, list) else []:
        if not isinstance(d, dict) or not d.get("name"):
            continue
        it = next((x for x in want if same(x["name"], clean_name(d["name"]))), None)
        if it and set_subs(it, {k: num(d.get(k)) for k in SUB_KEYS} | {"as_of": str(d.get("as_of") or "")[:40] or None}, "ai"):
            got += 1
    return got, errs


# ── Gemini: the list itself (fallback) and one-line descriptions ───────────

def _json_from(text):
    text = (text or "").replace("```json", "").replace("```", "")
    a, b = text.find("["), text.rfind("]")
    if a != -1 and b > a:
        try:
            return json.loads(text[a:b + 1])
        except ValueError:
            pass
    a, b = text.find("{"), text.rfind("}")
    if a != -1 and b > a:
        try:
            d = json.loads(text[a:b + 1])
            return d.get("ipos") if isinstance(d, dict) else d
        except ValueError:
            return None
    return None


def fetch_ai(names=None):
    if not os.environ.get("GEMINI_API_KEY", "").strip():
        return [], ["no GEMINI_API_KEY"]
    from google import genai
    from google.genai import types
    today = now_ist().date()
    focus = ("Cover at least these: " + "; ".join(names[:25]) + ". ") if names else ""
    prompt = (
        "Today is %s. Using Google Search, list every IPO in India (NSE/BSE mainboard and SME) that is open for "
        "subscription now, opens within the next 14 days, or has closed but not yet listed. %s"
        "Reply with ONLY a JSON array; one object per IPO with keys: name (company name without 'IPO'), "
        "type ('Mainboard' or 'SME'), exchange ('NSE', 'BSE' or 'NSE, BSE'), price_low, price_high (rupees), lot (shares), "
        "issue_size_cr (crore), open, close, allotment, listing (all YYYY-MM-DD or null), gmp (latest grey market "
        "premium in rupees per share, or null), subs_total and subs_retail (times subscribed so far, or null), "
        "about (what the company does, plain English, at most 10 words). Use null when not known; do not guess."
        % (today.strftime("%d %B %Y"), focus))
    client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY", "").strip())
    errs = []
    for model in MODELS:
        try:
            cfg = types.GenerateContentConfig(temperature=0, tools=[types.Tool(google_search=types.GoogleSearch())])
            resp = client.models.generate_content(model=model, contents=prompt, config=cfg)
            arr = _json_from(resp.text)
            if not isinstance(arr, list):
                errs.append(model + ": no JSON")
                continue
            out = []
            for d in arr:
                if not isinstance(d, dict) or not d.get("name"):
                    continue
                lo, hi = num(d.get("price_low")), num(d.get("price_high"))
                t = str(d.get("type") or "")
                out.append({"name": clean_name(d["name"]), "type": "SME" if "sme" in t.lower() else ("Mainboard" if t else None),
                            "exchange": d.get("exchange"), "price_low": lo, "price_high": hi or lo,
                            "lot": int(num(d.get("lot")) or 0) or None, "issue_size_cr": num(d.get("issue_size_cr")),
                            "open": pdate(d.get("open")), "close": pdate(d.get("close")),
                            "allotment": pdate(d.get("allotment")), "listing": pdate(d.get("listing")),
                            "gmp": num(d.get("gmp")), "subs_total": num(d.get("subs_total")),
                            "subs_retail": num(d.get("subs_retail")),
                            "about": (str(d.get("about") or "").strip()[:90] or None)})
            return out, errs
        except Exception as e:
            errs.append("%s: %s" % (model, str(e).splitlines()[0][:80]))
    return [], errs


# ── store + merge ──────────────────────────────────────────────────────────

def _load():
    try:
        from database import get_screener_results
        data, _ = get_screener_results(STORE_KEY)
        if isinstance(data, dict):
            data.setdefault("items", [])
            data.setdefault("hist", {})
            return data
    except Exception as e:
        print(f"[IPO] load: {e}")
    return {"items": [], "hist": {}, "updated": None, "sources": {}}


def _save(store):
    from database import save_screener_results
    save_screener_results(STORE_KEY, store)


FIELDS = ("type", "exchange", "price_low", "price_high", "lot", "issue_size_cr", "open", "close", "allotment", "listing",
          "gmp", "est_listing", "subs_total", "subs_retail", "about", "symbol", "nt_url")


def merge(items, rows, src, prefer=()):
    """Fold `rows` from one source into `items`. Fields in `prefer` overwrite; others only fill gaps."""
    for r in rows:
        it = next((x for x in items if same(x["name"], r["name"])), None)
        if it is None:
            it = {"name": r["name"], "src": {}}
            items.append(it)
        for f in FIELDS:
            v = r.get(f)
            if v in (None, "", 0) and not (f == "gmp" and v == 0 and src == "nt"):
                continue
            if f in prefer or it.get(f) in (None, ""):
                it[f] = v
                it["src"][f] = src
        it.setdefault("seen", {})[src] = now_ist().date().isoformat()
    return items


def status_of(it, today=None):
    today = today or now_ist().date().isoformat()
    o, c, l = it.get("open"), it.get("close"), it.get("listing")
    if l and l <= today:
        return "listed"
    if c and c < today:
        return "closed"
    if o and o <= today and (not c or today <= c):
        return "open"
    if o and o > today:
        return "upcoming"
    return "unknown"


def _record_gmp(store):
    today = now_ist().date().isoformat()
    hist = store.setdefault("hist", {})
    for it in store["items"]:
        if it.get("gmp") is None or it.get("src", {}).get("gmp") != "nt":
            continue
        k = " ".join(norm(it["name"]))
        h = hist.setdefault(k, [])
        if h and h[-1][0] == today:
            h[-1][1] = it["gmp"]
        else:
            h.append([today, it["gmp"]])
        del h[:-10]


def _prune(store):
    """Forget IPOs that listed more than 3 days ago (or have no dates and weren't seen for 3 days)."""
    cut = (now_ist().date() - dt.timedelta(days=3)).isoformat()
    keep = []
    for it in store["items"]:
        last_seen = max((it.get("seen") or {}).values() or ["0"])
        if it.get("listing") and it["listing"] < cut:
            continue
        if not it.get("listing") and not it.get("close") and last_seen < cut:
            continue
        if it.get("close") and it["close"] < cut and not it.get("listing"):
            continue
        keep.append(it)
    store["items"] = keep
    live = {" ".join(norm(i["name"])) for i in keep}
    store["hist"] = {k: v for k, v in (store.get("hist") or {}).items() if k in live}


def refresh(force_ai=False, allow_ai=True):
    """Fetch all sources, merge, save. Returns the store."""
    with _lock:
        if _state["running"]:
            return _load()
        _state["running"] = True
    try:
        store = _load()
        items = store["items"]
        # a fresh read replaces the GMP/dates for everything NiftyTrader lists
        nt, nt_err = fetch_niftytrader()
        nse, nse_err = fetch_nse()
        merge(items, nt, "nt", prefer=("gmp", "est_listing", "open", "close", "allotment", "listing", "lot", "issue_size_cr", "type"))
        merge(items, nse, "nse", prefer=("price_low", "price_high", "subs_total", "symbol"))
        srcs = store.setdefault("sources", {})
        srcs["niftytrader"] = {"ok": bool(nt), "rows": len(nt), "err": nt_err[:3], "at": now_ist().strftime("%d %b %H:%M")}
        srcs["nse"] = {"ok": bool(nse), "rows": len(nse), "err": nse_err[:3], "at": now_ist().strftime("%d %b %H:%M")}
        # Gemini: every few hours, sooner when an IPO is missing its description or price band
        need = [i["name"] for i in items if status_of(i) in ("open", "upcoming", "closed") and (not i.get("about") or not i.get("price_low"))]
        ai_due = force_ai or allow_ai and time.time() - store.get("ai_at", 0) >= AI_EVERY or (need and time.time() - store.get("ai_at", 0) >= 3600) \
            or (not nt and not nse and time.time() - store.get("ai_at", 0) >= 1800)
        _, det_err = fetch_nt_details(items)
        nse_subs, nse_sub_err = fetch_nse_subs(items)
        if det_err:
            srcs["niftytrader_detail"] = {"ok": False, "err": det_err[:3], "at": now_ist().strftime("%d %b %H:%M")}
        srcs["nse_subscription"] = {"ok": bool(nse_subs), "rows": nse_subs, "err": nse_sub_err[:2], "at": now_ist().strftime("%d %b %H:%M")}
        if allow_ai or force_ai:
            n = now_ist()
            today = n.date().isoformat()
            bidding = [i for i in items if status_of(i) == "open" or i.get("close") == today]
            missing = [i for i in bidding if (i.get("subs") or {}).get("total") is None]
            due = time.time() - store.get("ai_subs_at", 0) >= 3600
            if bidding and (force_ai or due and (missing or dt.time(10, 0) <= n.time() <= dt.time(23, 30))):
                g, e = fetch_ai_subs(items)
                store["ai_subs_at"] = time.time()
                srcs["ai_subscription"] = {"ok": not e or bool(g), "rows": g, "err": e[:2], "at": n.strftime("%d %b %H:%M")}
            g, e = fetch_ai_money(items)
            if g or e:
                srcs["ai_money"] = {"ok": bool(g), "rows": g, "err": e[:2], "at": n.strftime("%d %b %H:%M")}
        if ai_due and (allow_ai or force_ai):
            ai, ai_err = fetch_ai(need or [i["name"] for i in items][:25])
            if not nt:                 # nothing better: take its whole list
                merge(items, ai, "ai")
            else:                      # only describe/complete the IPOs we already know
                merge(items, [a for a in ai if any(same(a["name"], i["name"]) for i in items)], "ai")
            store["ai_at"] = time.time()
            srcs["ai"] = {"ok": bool(ai), "rows": len(ai), "err": ai_err[:3], "at": now_ist().strftime("%d %b %H:%M")}
        for it in items:
            if it.get("price_high") and it.get("gmp") is not None:
                it["est_listing"] = round(it["price_high"] + it["gmp"], 2)
        _record_gmp(store)
        _prune(store)
        store["updated"] = now_ist().strftime("%d %b %Y, %I:%M %p")
        store["updated_ts"] = time.time()
        _save(store)
        try:
            import jobs
            jobs.beat("ipo", bool(nt or nse or items), "%d IPOs" % len(items) if (nt or nse or items) else "no source answered: " + "; ".join((nt_err + nse_err)[:2]))
        except Exception:
            pass
        return store
    finally:
        _state["running"] = False
        _state["last_run"] = time.time()


def refresh_soon(force=False):
    if _state["running"] or (not force and time.time() - _state["last_run"] < 120):
        return
    threading.Thread(target=lambda: _safe(refresh), daemon=True, name="ipo-refresh").start()


def _safe(fn, *a, **k):
    try:
        return fn(*a, **k)
    except Exception as e:
        print(f"[IPO] refresh failed: {e}")


def telegram_digest(n=None):
    """Morning post to the Telegram channel: IPOs open today / opening today, with GMP and subscription."""
    import telegram_push as tg
    n = n or now_ist()
    if not tg.configured("channel"):
        return False
    st = _load()
    if st.get("tg_day") == n.date().isoformat():
        return False
    v = view(st)
    rows = [x for x in v["items"] if x["status"] == "open" or (x["status"] == "upcoming" and x.get("open") == v["today"])]
    if not rows:
        return False
    lines = ["🚀 <b>IPOs today</b> · %s" % n.strftime("%d %b"), ""]
    for x in rows[:12]:
        g = x.get("gmp")
        gm = ("GMP ₹%s (%+.1f%%)" % (("%g" % g), x["gmp_pct"]) if g is not None and x.get("gmp_pct") is not None else "GMP n/a")
        sb = x.get("subs") or {}
        sub = (" · subscribed %.1f× (retail %.1f×)" % (sb["total"], sb.get("retail") or 0)) if sb.get("total") is not None else ""
        when = "closes %s" % x.get("close") if x["status"] == "open" else "opens today"
        lines.append("• <b>%s</b> (%s) — %s · %s%s" % (tg.esc(x["name"]), x.get("type") or "IPO", when, gm, sub))
    lines += ["", "GMP is unofficial. Details: marketwisdom.co.in/#ipo"]
    if tg.channel("\n".join(lines)):
        st["tg_day"] = n.date().isoformat()
        _save(st)
        return True
    return False


def _loop():
    time.sleep(45)
    while True:
        n = now_ist()
        if 7 <= n.hour < 23:
            st = _load()
            if time.time() - (st.get("updated_ts") or 0) >= REFRESH_EVERY - 30:
                _safe(refresh)
            if n.time() >= dt.time(9, 15) and n.weekday() < 5:          # no channel posts on weekends
                _safe(telegram_digest)
        time.sleep(300)


def ensure_started():
    if _state["started"] or os.environ.get("MW_NO_POLLERS") == "1":
        return
    _state["started"] = True
    threading.Thread(target=_loop, daemon=True, name="ipo-poller").start()


# ── the page's view ────────────────────────────────────────────────────────

def demand(pct):
    if pct is None:
        return None
    if pct >= 30:
        return "Very strong"
    if pct >= 10:
        return "Strong"
    if pct >= 3:
        return "Moderate"
    if pct > -1:
        return "Flat"
    return "Weak (below issue price)"


def view(store=None):
    store = store or _load()
    today = now_ist().date().isoformat()
    hist = store.get("hist") or {}
    out = []
    for it in store["items"]:
        x = {k: it.get(k) for k in ("name",) + FIELDS}
        x["status"] = status_of(it, today)
        if x["status"] == "unknown":
            continue
        hi = x.get("price_high")
        if hi and x.get("gmp") is not None:
            x["gmp_pct"] = round(x["gmp"] / hi * 100, 1)
        x["demand"] = demand(x.get("gmp_pct"))
        if hi and x.get("lot"):
            x["min_invest"] = round(hi * x["lot"])
        h = hist.get(" ".join(norm(it["name"]))) or []
        prev = [v for d, v in h if d < today]
        if prev and x.get("gmp") is not None:
            x["gmp_prev"] = prev[-1]
            x["gmp_change"] = round(x["gmp"] - prev[-1], 2)
        x["gmp_trend"] = [v for _, v in h]
        sb = it.get("subs") or {}
        if sb:
            x["subs"] = {k: sb.get(k) for k in SUB_KEYS + ("as_of", "src")}
            r = sb.get("retail")
            if r and r > 1:
                x["retail_chance"] = max(2, round(r))          # retail lots go by lottery: ≈ 1 in N
        m = it.get("money") or {}
        fr, of = m.get("fresh_cr"), m.get("ofs_cr")
        if fr is not None or of is not None or m.get("objects"):
            mm = {"fresh_cr": fr, "ofs_cr": of, "objects": m.get("objects") or [], "sellers": m.get("sellers")}
            if fr is not None and of is not None and fr + of > 0:
                mm["fresh_pct"] = round(fr / (fr + of) * 100)
                p = mm["fresh_pct"]
                mm["verdict"] = ("All new money for the company" if p >= 99 else
                                 "Mostly new money for the company" if p >= 65 else
                                 "Part new money, part shareholders selling" if p > 35 else
                                 "Mostly existing shareholders selling" if p > 0 else
                                 "Only existing shareholders selling — the company gets no money")
            x["money"] = mm
        x["gmp_src"] = (it.get("src") or {}).get("gmp")
        out.append(x)
    order = {"open": 0, "upcoming": 1, "closed": 2, "listed": 3}
    out.sort(key=lambda x: (order[x["status"]], x.get("close") if x["status"] == "open" else
                            x.get("open") if x["status"] == "upcoming" else x.get("listing") or "9", x["name"]))
    return {"items": out, "updated": store.get("updated"), "today": today,
            "sources": {k: {"ok": v.get("ok"), "at": v.get("at")} for k, v in (store.get("sources") or {}).items()}}


def get_view():
    store = _load()
    age = time.time() - (store.get("updated_ts") or 0)
    if not store.get("items") and age > 300:
        _safe(refresh, allow_ai=False)    # very first visit: build it now from the fast sources…
        store = _load()
        refresh_soon(force=True)          # …and add descriptions / subscription in the background
    elif age > REFRESH_EVERY + 300:
        refresh_soon()
    ensure_started()
    return view(store)
