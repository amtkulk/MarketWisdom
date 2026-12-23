"""FII long / short positions in index futures and options, from NSE's participant-wise open interest file.

NSE publishes it every trading evening (~6–7 PM IST) on the same archive host as the F&O bhavcopy:
    https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_DDMMYYYY.csv
Rows: Client, DII, FII, Pro, TOTAL. Columns (number of contracts): Future Index Long/Short,
Future Stock Long/Short, Option Index Call/Put Long/Short, Option Stock …, Total Long/Short.

Each day's FII row is kept in the database (key fii_poi:<date>) so a morning post never needs NSE.
"""
import csv
import datetime as dt
import io
import time

URL = "https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_{dmy}.csv"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
KEY = "fii_poi:"
PUBLISH_HOUR = 19                 # look for today's file from 7 PM
_miss = {}                        # date -> last time it wasn't there (don't ask NSE again for 30 min)

COLS = {                          # our name -> NSE column heading (lower-case, spaces squeezed)
    "fut_idx_long": "future index long", "fut_idx_short": "future index short",
    "fut_stk_long": "future stock long", "fut_stk_short": "future stock short",
    "idx_call_long": "option index call long", "idx_put_long": "option index put long",
    "idx_call_short": "option index call short", "idx_put_short": "option index put short",
    "total_long": "total long contracts", "total_short": "total short contracts",
}


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def _db():
    import database
    return database


def _num(s):
    try:
        return int(float(str(s).replace(",", "").strip() or 0))
    except ValueError:
        return 0


def parse(text):
    """{'FII': {...}, 'DII': {...}, ...} from the CSV text (title line, then a header row)."""
    rows = list(csv.reader(io.StringIO(text)))
    head_i = next((i for i, r in enumerate(rows) if r and r[0].strip().lower().startswith("client type")), None)
    if head_i is None:
        return {}
    head = [" ".join(h.strip().lower().split()) for h in rows[head_i]]
    out = {}
    for r in rows[head_i + 1:]:
        if not r or not r[0].strip():
            continue
        who = r[0].strip().upper()
        rec = {}
        for k, h in COLS.items():
            if h in head and head.index(h) < len(r):
                rec[k] = _num(r[head.index(h)])
        out[who] = rec
    return out


def _download(d):
    from curl_cffi import requests as cffi
    r = cffi.get(URL.format(dmy=d.strftime("%d%m%Y")), headers={"User-Agent": UA, "Accept": "*/*"},
                 impersonate="chrome120", timeout=30)
    if r.status_code == 200 and b"Client Type" in r.content[:600]:
        return r.content.decode("utf-8", "replace")
    return None                   # holiday / not published yet


def for_date(d, download=None):
    """The FII row for one trading day (saved copy first, then NSE), or None."""
    iso = d.isoformat()
    saved, _ = _db().get_screener_results(KEY + iso)
    if isinstance(saved, dict) and saved.get("fut_idx_long") is not None:
        return saved
    if time.time() - _miss.get(iso, 0) < 1800:
        return None
    try:
        text = (download or _download)(d)
    except Exception as e:
        print(f"[FII OI] {iso}: {e}")
        text = None
    rows = parse(text) if text else {}
    fii = rows.get("FII") or rows.get("FPI")
    if not fii or fii.get("fut_idx_long") is None:
        _miss[iso] = time.time()
        return None
    fii = dict(fii, day=iso)
    _db().save_screener_results(KEY + iso, fii)
    return fii


def _candidates(n):
    d = n.date() if n.hour >= PUBLISH_HOUR else n.date() - dt.timedelta(days=1)
    out = []
    while len(out) < 8:
        if d.weekday() < 5:
            out.append(d)
        d -= dt.timedelta(days=1)
    return out


def latest(n=None, download=None):
    """{'today': FII row of the newest published day, 'prev': the trading day before (or None)}."""
    n = n or now_ist()
    got = []
    for d in _candidates(n):
        r = for_date(d, download)
        if r:
            got.append(r)
            if len(got) == 2:
                break
    if not got:
        return None
    return {"today": got[0], "prev": got[1] if len(got) > 1 else None}


def _in(v):
    """Indian digit grouping: 1234567 -> 12,34,567."""
    s = str(abs(int(v)))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts + [tail])
    return ("-" if v < 0 else "") + s


def _signed(v):
    return ("+" if v > 0 else "−" if v < 0 else "±") + _in(abs(v))


def lines(info):
    """Telegram lines for the FII block (HTML)."""
    if not info:
        return []
    t, p = info["today"], info.get("prev")
    day = dt.date.fromisoformat(t["day"]).strftime("%d %b").lstrip("0")
    L, S = t.get("fut_idx_long", 0), t.get("fut_idx_short", 0)
    pct = round(L * 100 / (L + S)) if L + S else 0
    mood = "mostly short" if pct < 40 else "mostly long" if pct > 60 else "balanced"
    out = ["🏦 <b>FII positions — %s close</b> (NSE participant data)" % day,
           "Index futures: %s long · %s short → <b>%d%% long</b> (%s)" % (_in(L), _in(S), pct, mood)]
    if p:
        dl, ds = L - p.get("fut_idx_long", 0), S - p.get("fut_idx_short", 0)
        pp = p.get("fut_idx_long", 0) + p.get("fut_idx_short", 0)
        was = round(p.get("fut_idx_long", 0) * 100 / pp) if pp else 0
        out.append("  vs previous day: longs %s · shorts %s (was %d%% long)" % (_signed(dl), _signed(ds), was))
    cl, cs, pl, ps = (t.get(k, 0) for k in ("idx_call_long", "idx_call_short", "idx_put_long", "idx_put_short"))
    out.append("Index calls: %s bought · %s sold (net %s)" % (_in(cl), _in(cs), _signed(cl - cs)))
    out.append("Index puts: %s bought · %s sold (net %s)" % (_in(pl), _in(ps), _signed(pl - ps)))
    sl, ss = t.get("fut_stk_long", 0), t.get("fut_stk_short", 0)
    if sl + ss:
        out.append("Stock futures: %d%% long" % round(sl * 100 / (sl + ss)))
    out.append("<i>Numbers are contracts.</i>")
    return out
