"""Gyaan levels to Telegram: ladder, open from Angel, message, once-a-day posting window."""
import sys, os, types, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/gann", exist_ok=True)
os.chdir("/home/claude/mwtest/runs/gann")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", TELEGRAM_BOT_TOKEN="x", TELEGRAM_CHANNEL_ID="@c")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import angel, telegram_push as tg, gann_levels as g

# the ladder the Nifty page used: k² (odd k), k²+1 (even k)
assert [g.ladder_level(k) for k in (159, 160, 161, 162, 163)] == [25281, 25601, 25921, 26245, 26569]
L = g.levels(25989.15)
assert L == {"below": [25281, 25601, 25921], "above": [26245, 26569, 26897]}, L
assert g.levels(25921)["below"][-1] == 25601 and g.levels(25921)["above"][0] == 26245      # open exactly on a level
assert g.levels(100)["above"] == [101, 121, 145]

sent = []
tg._send = lambda chat, text, silent=False: (sent.append((chat, text)), True)[1]
g._trading = lambda d: d.weekday() < 5
angel.spot_key = lambda s: ("NSE", "99926000")
DAY = dt.date(2026, 12, 15)
angel.candles = lambda ex, tok, iv, a, b: [["2026-12-15T09:15:00+05:30", 25989.15, 26001, 25980, 25995, 0]]
at = lambda h, m: dt.datetime.combine(DAY, dt.time(h, m))

assert not g.due(at(9, 15)) and g.due(at(9, 16)) and g.due(at(9, 45)) and not g.due(at(9, 46))
assert not g.due(dt.datetime(2026, 12, 19, 9, 20))                # Saturday
ok, msg = g.post(at(9, 15))
assert not ok and "9:16" in msg and not sent
ok, msg = g.post(at(9, 16))
assert ok and "25,989" in msg and len(sent) == 1, msg
chat, text = sent[0]
assert chat == "@c" and "Angle Levels" in text and "Tue 15 Dec 2026" in text and "<pre>" in text
import math
root = math.sqrt(25989.15)
for a in (45, 90, 180, 360):
    assert "{:,}".format(round((root + a / 360) ** 2)) in text and "{:,}".format(round((root - a / 360) ** 2)) in text, a
assert g.angle_levels(25989.15)[-1] == (360, round((root + 1) ** 2), round((root - 1) ** 2))
assert text.index("R 360") < text.index("R  45") < text.index("Open") < text.index("S  45") < text.index("S 360")
assert not g.due(at(9, 20))
ok, msg = g.post(at(9, 20))
assert not ok and "Already" in msg and len(sent) == 1
assert g._sent()["2026-12-15"]["open"] == 25989.15

# no candle yet → the live quote's open
angel.candles = lambda *a: []
angel.quotes = lambda keys, max_age=3.0: {("NSE", "99926000"): {"open": 26100.0, "ltp": 26110}}
ok, _ = g.post(dt.datetime(2026, 12, 16, 9, 17))
assert ok and "26,100" in sent[-1][1]
# nothing at all → an error, nothing posted, and the day stays due
angel.quotes = lambda keys, max_age=3.0: {}
try:
    g.post(dt.datetime(2026, 12, 17, 9, 16)); raise SystemExit("should fail")
except RuntimeError as e:
    assert "opening price" in str(e)
assert g.due(dt.datetime(2026, 12, 17, 9, 17)) and len(sent) == 2
os.environ["TELEGRAM_CHANNEL_ID"] = ""
assert g.post(dt.datetime(2026, 12, 18, 9, 16))[0] is False
print("gyaan tg OK")
print(text)
