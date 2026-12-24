"""Telegram sending: long messages split at line breaks, formatting errors resent as plain text, the reason kept;
global snapshot: a failed post is retried (3 min apart, up to 3 tries, inside the 45-minute window);
the FII/PCR block can't hold the post up."""
import sys, os, types, time, json, io, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/tgsend", exist_ok=True); os.chdir("/home/claude/mwtest/runs/tgsend")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", TELEGRAM_BOT_TOKEN="T", TELEGRAM_CHANNEL_ID="@c")
for m in ("yfinance", "pymongo", "mplfinance"):
    sys.modules.setdefault(m, types.ModuleType(m))
import database; database.init_db()
import telegram_push as tg, global_snapshot as G
import urllib.request, urllib.error

# splitting
long = "\n".join("<b>Row %d</b> some text here to make it longer %s" % (i, "x" * 40) for i in range(120))
parts = tg._parts(long)
assert len(parts) >= 2 and all(len(p) <= tg.LIMIT for p in parts) and "\n".join(parts) == long
assert all(p.count("<b>") == p.count("</b>") for p in parts)          # never inside a tag
assert tg._parts("short") == ["short"]

# sending: Telegram's answers
sent = []
def fake_urlopen(req, timeout=0):
    body = json.loads(req.data.decode()); sent.append(body)
    if fake_urlopen.mode == "parse" and body.get("parse_mode") == "HTML":
        raise urllib.error.HTTPError(req.full_url, 400, "Bad Request", {}, io.BytesIO(b'{"ok":false,"description":"Bad Request: can\'t parse entities: unclosed tag"}'))
    if fake_urlopen.mode == "down":
        raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, io.BytesIO(b'{"ok":false,"description":"Forbidden: bot is not a member of the channel chat"}'))
    return io.BytesIO(b'{"ok":true}')
urllib.request.urlopen = fake_urlopen
fake_urlopen.mode = "ok"
assert tg.channel(long) and len(sent) == len(parts)
sent.clear(); fake_urlopen.mode = "parse"
assert tg.channel("<b>broken & <i>tag") is True
assert sent[0]["parse_mode"] == "HTML" and "parse_mode" not in sent[1] and sent[1]["text"] == "broken & tag"
sent.clear(); fake_urlopen.mode = "down"
assert tg.channel("hello there") is False
assert "bot is not a member" in tg.last_error["text"], tg.last_error

# snapshot retries
day = dt.date(2026, 12, 24)
G.now_ist = lambda: dt.datetime(2026, 12, 24, 8, 1)
assert G.due(sent={}, tries={}) == (8, 0)
G._mark(day.isoformat(), (8, 0)); G._try_note(day.isoformat(), (8, 0)); G._try_note(day.isoformat(), (8, 0), False, "HTTP 403: Forbidden")
assert G.due() is None                                                # just failed: wait 3 minutes
t = G._tries(); t[day.isoformat()]["8:00"]["at"] -= 200; database.save_screener_results("tg_global_tries", t)
assert G.due() == (8, 0)                                              # retry
for _ in range(2):
    G._try_note(day.isoformat(), (8, 0)); G._try_note(day.isoformat(), (8, 0), False, "x")
t = G._tries(); t[day.isoformat()]["8:00"]["at"] -= 200; database.save_screener_results("tg_global_tries", t)
assert G._tries()[day.isoformat()]["8:00"]["n"] == 3 and G.due() is None            # 3 tries: stop
G.now_ist = lambda: dt.datetime(2026, 12, 24, 9, 0)
assert G.due() is None                                                # outside the window anyway
# a successful slot isn't retried; a slot marked by the old version (no try record) isn't either
G.now_ist = lambda: dt.datetime(2026, 12, 24, 9, 14)
G._mark(day.isoformat(), (9, 13)); G._try_note(day.isoformat(), (9, 13)); G._try_note(day.isoformat(), (9, 13), True)
t = G._tries(); t[day.isoformat()]["9:13"]["at"] -= 500; database.save_screener_results("tg_global_tries", t)
assert G.due() is None
G.now_ist = lambda: dt.datetime(2026, 12, 24, 12, 5)
G._mark(day.isoformat(), (12, 0)); assert G.due() is None

# the loop end to end: Telegram refuses, then accepts on the retry
import jobs
database.save_screener_results("tg_global_sent", {}); database.save_screener_results("tg_global_tries", {})
G.now_ist = lambda: dt.datetime(2026, 12, 24, 15, 1)
G.fetch = lambda: {"us": [{"name": "Dow Futures", "price": 1, "change": 1, "pct": 1}], "asia": [], "europe": [], "commodities": [], "currencies": []}
fake_urlopen.mode = "down"; tg._sent.clear()
slot = G.due(); assert slot == (15, 0)
G._mark(day.isoformat(), slot); G._try_note(day.isoformat(), slot)
ok = G.post(slot); G._try_note(day.isoformat(), slot, ok, tg.last_error["text"])
assert not ok and G._tries()[day.isoformat()]["15:0".replace(":0", ":00")]["err"].startswith("HTTP 403")
t = G._tries(); t[day.isoformat()]["15:00"]["at"] -= 200; database.save_screener_results("tg_global_tries", t)
fake_urlopen.mode = "ok"
assert G.due() == (15, 0) and G.post((15, 0))

# FII/PCR block can't hold the post up
G._india_lines = lambda: (time.sleep(3), ["never"])[1]
t0 = time.time(); assert G.india_lines(budget=0.5) == [] and time.time() - t0 < 1.5
G._india_lines = lambda: ["🏦 FII"]
assert G.india_lines() == ["🏦 FII"]
print("telegram send ALL PASS")
