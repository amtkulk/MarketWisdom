import sys, os, types, datetime as dt, time
sys.path.insert(0, "/home/claude/marketwisdom/backend"); sys.path.insert(0, "/home/claude/mwtest")
os.makedirs("/home/claude/mwtest/runs/tg", exist_ok=True); os.chdir("/home/claude/mwtest/runs/tg")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", TELEGRAM_BOT_TOKEN="t", TELEGRAM_ADMIN_CHAT_ID="1", TELEGRAM_CHANNEL_ID="@ch")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import database; database.init_db()
import telegram_push as tg
sent = []
tg._send = lambda chat, text, silent=False: sent.append((chat, text)) or True
tg.admin = lambda text: sent.append(("1", text))
# job failure -> one admin alert per hour
import jobs
jobs.beat("eod_data", False, "Yahoo timeout"); jobs.beat("eod_data", False, "Yahoo timeout again")
assert sum(1 for c, t in sent if "Daily prices" in t) == 1, sent
# IPO digest to the channel, once a day
import ipo
ipo.now_ist = lambda: dt.datetime(2026, 12, 14, 9, 20)
database.save_screener_results(ipo.STORE_KEY, {"items": [
    {"name": "Acme Tech", "type": "Mainboard", "open": "2026-12-12", "close": "2026-12-16", "listing": "2026-12-19", "price_high": 100, "gmp": 12,
     "subs": {"total": 3.4, "retail": 2.1}, "src": {}},
    {"name": "Old Co", "type": "SME", "open": "2026-12-01", "close": "2026-12-03", "listing": "2026-12-08", "src": {}}], "hist": {}})
assert ipo.telegram_digest() and not ipo.telegram_digest()
msg = [t for c, t in sent if c == "@ch"][-1]
assert "Acme Tech" in msg and "GMP ₹12 (+12.0%)" in msg and "3.4×" in msg and "Old Co" not in msg, msg
# Stock of the Day posts its list
import stock_of_day as S
S.now_ist = lambda: dt.datetime(2026, 12, 14, 9, 0)
for k, rows in (("india_master", ["A", "B"]), ("india_hidden_gems", ["A"]), ("india_multibagger", ["A", "B"]), ("daytrader_daily", ["B"])):
    database.save_screener_results(k, {"results": [{"ticker": x} for x in rows]})
S.build()
assert any("Stock of the Day" in t and "<b>A</b>" in t for c, t in sent if c == "@ch"), sent[-1]
# paper fill for an admin -> private message; for others -> nothing
import paper_orders as PO
sys.modules["app"] = types.SimpleNamespace(ADMIN_EMAILS={"boss@x.com"})
n0 = len(sent); PO._notify("someone@x.com", {"label": "TCS", "kind": "SL"}, "Stop-loss hit"); assert len(sent) == n0
PO._notify("Boss@x.com", {"label": "TCS", "kind": "SL"}, "Stop-loss hit (trigger 3,100.00)"); assert "TCS" in sent[-1][1] and sent[-1][0] == "1"
print("TELEGRAM OK")
