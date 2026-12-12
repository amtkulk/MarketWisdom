import sys, os, types, datetime as dt, json, shutil
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/home/claude/marketwisdom/backend"); sys.path.insert(0, HERE)
os.makedirs(HERE + "/runs/orders", exist_ok=True); os.chdir(HERE + "/runs/orders")
for f in os.listdir("."):
    if f.endswith(".db"): os.remove(f)
os.environ.update(MW_NO_POLLERS="1", PAPER_ALLOW_OFFHOURS="1")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["google.genai"].types = types.SimpleNamespace()
import app as A, paper, paper_orders as PO, fake_angel
PX, _ = fake_angel.setup()
NOW = [dt.datetime(2026, 12, 2, 11, 0)]          # Wednesday, market open
paper.now_ist = lambda: NOW[0]
EQ = {"RELIANCE": 1500.0, "TCS": 3200.0}
def eq_quotes(symbols):
    return {s: {"ltp": EQ[s], "bid": EQ[s] - 0.1, "ask": EQ[s] + 0.1, "source": "test"} for s in symbols if s in EQ}
paper.eq_quotes = eq_quotes
U = "t@example.com"
A.current_user = lambda: {"email": U, "name": "T", "is_admin": False}
A._session_user = A.current_user; A._has_consent = lambda e: True
c = A.app.test_client()
ok = [0]
def check(cond, msg):
    assert cond, msg
    ok[0] += 1
def post(url, body):
    r = c.post(url, json=body)
    return r.status_code, r.get_json()
def acc(seg="EQ"):
    return c.get("/api/paper/account?seg=" + seg).get_json()

# 1. market buy with SL + target attached
st, j = post("/api/paper/order", {"seg": "EQ", "symbol": "RELIANCE", "side": "BUY", "qty": 10, "product": "CNC", "sl": 1450, "target": 1600})
check(st == 200 and not j.get("warning"), j)
op = j["account"]["pending"]["open"]
check(len(op) == 2 and {o["kind"] for o in op} == {"SL", "TARGET"}, op)
check(op[0]["oco"] == op[1]["id"], "oco linked")
# wrong-side SL rejected before the order
st, j = post("/api/paper/order", {"seg": "EQ", "symbol": "TCS", "side": "BUY", "qty": 1, "product": "CNC", "sl": 3300})
check(st == 400 and "below" in j["error"], j)
check("TCS|CNC" not in acc()["positions"] if isinstance(acc()["positions"], dict) else all(p["symbol"] != "TCS" for p in acc()["positions"]), "no TCS order")

# 2. price rises to target -> sells at target, SL cancelled
EQ["RELIANCE"] = 1601.0
a = acc()
rel = [p for p in a["positions"] if p["symbol"] == "RELIANCE"]
check(not rel, "RELIANCE closed by target: %s" % rel)
check(not a["pending"]["open"], a["pending"])
rec = a["pending"]["recent"]
st_by = {o["kind"]: o["status"] for o in rec}
check(st_by == {"TARGET": "filled", "SL": "cancelled"}, rec)
sell = a["orders"][0]
check(sell["side"] == "SELL" and sell["price"] >= 1600 and "Target" in sell.get("note", ""), sell)

# 3. stop-loss: fills at market (gap below trigger)
EQ["RELIANCE"] = 1500.0
post("/api/paper/order", {"seg": "EQ", "symbol": "RELIANCE", "side": "BUY", "qty": 5, "product": "MIS"})
st, j = post("/api/paper/exits", {"seg": "EQ", "key": "RELIANCE|MIS", "sl": 1480, "target": 1550})
check(st == 200 and len(j["pending"]) == 2, j)
# replace with just an SL
st, j = post("/api/paper/exits", {"seg": "EQ", "key": "RELIANCE|MIS", "sl": 1490})
check(len(j["account"]["pending"]["open"]) == 1, j["account"]["pending"])
EQ["RELIANCE"] = 1470.0
a = acc()
check(not [p for p in a["positions"] if p["symbol"] == "RELIANCE"], "SL closed it")
check(abs(a["orders"][0]["price"] - 1469.9) < 0.01 and "Stop-loss" in a["orders"][0]["note"], a["orders"][0])

# 4. limit buy below market: waits, then fills at limit, attaches SL/target
EQ["RELIANCE"] = 1500.0
st, j = post("/api/paper/order", {"seg": "EQ", "type": "LIMIT", "price": 1490, "symbol": "RELIANCE", "side": "BUY", "qty": 4,
                                  "product": "CNC", "sl": 1450, "target": 1550})
check(st == 200 and j["pending"]["status"] == "open", j)
EQ["RELIANCE"] = 1495.0
check(len(acc()["pending"]["open"]) == 1, "still waiting")
EQ["RELIANCE"] = 1488.0
a = acc()
pos = [p for p in a["positions"] if p["symbol"] == "RELIANCE"]
check(pos and pos[0]["qty"] == 4 and abs(pos[0]["avg"] - 1488.1) < 0.01, pos)   # gapped: filled at ask 1488.1 (better)
kinds = sorted(o["kind"] for o in a["pending"]["open"])
check(kinds == ["SL", "TARGET"], a["pending"])
# marketable limit fills immediately
st, j = post("/api/paper/order", {"seg": "EQ", "type": "LIMIT", "price": 3300, "symbol": "TCS", "side": "BUY", "qty": 1, "product": "CNC"})
check(j["pending"]["status"] == "filled", j["pending"])
# cancel
st, j = post("/api/paper/order", {"seg": "EQ", "type": "LIMIT", "price": 3000, "symbol": "TCS", "side": "BUY", "qty": 1, "product": "CNC"})
st, j = post("/api/paper/pending/cancel", {"seg": "EQ", "id": j["pending"]["id"]})
check(st == 200 and len(j["account"]["pending"]["open"]) == 2, j["account"]["pending"]["open"])
# day order expires at close
post("/api/paper/order", {"seg": "EQ", "type": "LIMIT", "price": 3000, "symbol": "TCS", "side": "BUY", "qty": 1, "product": "CNC"})
NOW[0] = dt.datetime(2026, 12, 2, 15, 31)
a = acc()
check(len(a["pending"]["open"]) == 2 and a["pending"]["recent"][0]["status"] == "cancelled" and "day order" in a["pending"]["recent"][0]["note"], a["pending"])
NOW[0] = dt.datetime(2026, 12, 3, 10, 0)
# manual exit cancels the exits
st, j = post("/api/paper/close", {"seg": "EQ", "key": "RELIANCE|CNC"})
check(not j["account"]["pending"]["open"], j["account"]["pending"])

# 5. MIS -> convert carries exits
post("/api/paper/order", {"seg": "EQ", "symbol": "TCS", "side": "BUY", "qty": 2, "product": "MIS", "sl": 3100})
st, j = post("/api/paper/convert", {"symbol": "TCS", "qty": 2})
op = j["account"]["pending"]["open"]
check(op and op[0]["key"] == "TCS|CNC", op)

# 6. F&O: single option with SL/target; strategy group P&L exit
st, j = post("/api/paper/order", {"seg": "FO", "legs": [{"token": "50008C", "side": "BUY", "lots": 1}], "sl": 50, "target": 200})
check(st == 200 and not j.get("warning") and len(j["account"]["pending"]["open"]) == 2, j.get("error") or j["account"]["pending"])
PX["NIFTY"] = 25950.0          # call rises 150
a = acc("FO")
check(not a["positions"] or all(p["key"] != "50008C" for p in a["positions"]), "option target hit")
PX["NIFTY"] = 25800.0
st, j = post("/api/paper/order", {"seg": "FO", "strategy": "Short strangle",
                                  "legs": [{"token": "50010C", "side": "SELL", "lots": 1}, {"token": "50006P", "side": "SELL", "lots": 1}]})
check(st == 200, j)
grp = [p for p in j["account"]["positions"] if p.get("strategy")][0]["strategy"]
st, j = post("/api/paper/group-exit", {"seg": "FO", "group": grp, "sl_loss": 3000, "target_profit": 5000})
check(st == 200 and j["pending"][0]["kind"] == "GROUP", j)
PX["NIFTY"] = 25840.0
check(len(acc("FO")["positions"]) == 2, "small move: holds")
PX["NIFTY"] = 26200.0          # call side loses a lot
a = acc("FO")
check(not a["positions"], a["positions"])
check(a["pending"]["recent"][0]["kind"] == "GROUP" and a["pending"]["recent"][0]["status"] == "filled", a["pending"]["recent"][0])
check("stop-loss" in a["orders"][0].get("note", ""), a["orders"][0])
# multi-leg with sl -> refused
st, j = post("/api/paper/order", {"seg": "FO", "legs": [{"token": "50010C", "side": "SELL", "lots": 1}, {"token": "50006P", "side": "SELL", "lots": 1}], "sl": 10})
check(st == 400, j)

# 7. MCX limit sell above market, filled when reached
NOW[0] = dt.datetime(2026, 12, 3, 20, 0)
st, j = post("/api/paper/order", {"seg": "MCX", "type": "LIMIT", "price": 6150, "legs": [{"token": "70001", "side": "SELL", "lots": 1}], "target": 6050})
check(st == 200 and j["pending"]["status"] == "open", j)
PX["CRUDEOIL"] = 6160.0
a = acc("MCX")
p = [x for x in a["positions"] if x["key"] == "70001"]
check(p and p[0]["qty"] == -100 and abs(p[0]["avg"] - 6159.5) < 0.01, p)
check([o["kind"] for o in a["pending"]["open"]] == ["TARGET"], a["pending"])
PX["CRUDEOIL"] = 6040.0
a = acc("MCX")
check(not a["positions"], a["positions"])

# 8. watcher process() directly (background path)
EQ["RELIANCE"] = 1500.0
NOW[0] = dt.datetime(2026, 12, 3, 11, 0)
post("/api/paper/order", {"seg": "EQ", "symbol": "RELIANCE", "side": "SELL", "qty": 3, "product": "MIS", "sl": 1520})
EQ["RELIANCE"] = 1525.0
n = PO.process(U, "EQ")
check(n == 1, n)
check(not [p for p in paper.load(U, "EQ")["positions"].values() if p["symbol"] == "RELIANCE" and p["product"] == "MIS"], "short covered")
print("ALL PASS", ok[0])
