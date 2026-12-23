"""Angel One live price stream: packet parsing, angel.quotes() using the stream with REST fallback,
and a full connection to a fake Angel WebSocket server (headers, subscribe, heartbeat, binary ticks)."""
import sys, os, types, struct, time, json, threading, asyncio, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
os.makedirs("/home/claude/mwtest/runs/angelws", exist_ok=True); os.chdir("/home/claude/mwtest/runs/angelws")
os.environ.update(MW_NO_POLLERS="1", ANGEL_API_KEY="k", ANGEL_CLIENT_CODE="C123", ANGEL_PIN="1", ANGEL_TOTP_SECRET="JBSWY3DPEHPK3PXP")
for name in ("yfinance", "google.genai", "pymongo", "mplfinance"):
    sys.modules.setdefault(name, types.ModuleType(name))
import database; database.init_db()
import angel, angel_ws as W

def packet(ex, token, ltp, o=None, h=None, l=None, close=None, vol=0, oi=0, bid=None, ask=None, mode=3):
    """A snap-quote packet laid out like Angel's (prices in paise, little-endian)."""
    b = bytearray(379 if mode == 3 else (123 if mode == 2 else 51))
    b[0], b[1] = mode, ex
    tb = token.encode(); b[2:2 + len(tb)] = tb
    struct.pack_into("<q", b, 27, 77)
    struct.pack_into("<q", b, 35, int(dt.datetime(2026, 12, 24, 5, 0, tzinfo=dt.timezone.utc).timestamp() * 1000))
    struct.pack_into("<q", b, 43, round(ltp * 100))
    if mode >= 2:
        struct.pack_into("<q", b, 67, vol)
        for off, v in ((91, o), (99, h), (107, l), (115, close)):
            struct.pack_into("<q", b, off, round((v or 0) * 100))
    if mode == 3:
        struct.pack_into("<q", b, 131, oi)
        if bid:
            struct.pack_into("<H", b, 147, 1); struct.pack_into("<q", b, 147 + 10, round(bid * 100))
        if ask:
            struct.pack_into("<H", b, 167, 0); struct.pack_into("<q", b, 167 + 10, round(ask * 100))
        struct.pack_into("<q", b, 347, round(ltp * 1.2 * 100)); struct.pack_into("<q", b, 355, round(ltp * 0.8 * 100))
    return bytes(b)

# 1) parsing
k, q = W.parse(packet(2, "43210", 112.35, 98.0, 120.5, 95.1, 101.0, vol=125000, oi=4567800, bid=112.3, ask=112.4))
assert k == ("NFO", "43210") and q["ltp"] == 112.35 and q["open"] == 98.0 and q["high"] == 120.5 and q["low"] == 95.1
assert q["close"] == 101.0 and q["chg"] == 11.35 and q["chg_pct"] == 11.24 and q["volume"] == 125000 and q["oi"] == 4567800
assert q["bid"] == 112.3 and q["ask"] == 112.4 and q["time"] == "24-Dec-2026 10:30:00" and q["src"] == "stream"
k, q = W.parse(packet(1, "99926000", 25512.35, mode=1))
assert k == ("NSE", "99926000") and q["ltp"] == 25512.35 and q["close"] is None
assert W.parse(b"\x03\x09" + b"\x00" * 60) is None and W.parse(b"xx") is None

# 2) angel.quotes(): stream first, REST for the rest; nothing from the stream when it isn't live
calls = []
def fake_call(path, body):
    calls.append(body)
    return {"fetched": [{"exchange": ex, "symbolToken": t, "tradingSymbol": "SYM" + t, "ltp": 50.0, "close": 49.0}
                        for ex, ts in body["exchangeTokens"].items() for t in ts]}
angel._call = fake_call
W._st["started"] = True
W._st.update(connected=True, last_msg=time.time())
W._subscribed.add(("NFO", "43210")); W._ticks[("NFO", "43210")] = (time.time(), W.parse(packet(2, "43210", 112.35, close=101.0))[1])
got = angel.quotes([("NFO", "43210"), ("NSE", "2885")], max_age=0)
assert got[("NFO", "43210")]["ltp"] == 112.35 and got[("NSE", "2885")]["ltp"] == 50.0
assert calls and calls[-1]["exchangeTokens"] == {"NSE": ["2885"]}, calls          # only the missing one went to REST
assert ("NSE", "2885") in W._want                                                    # …and was noted for the stream
W._st["last_msg"] = time.time() - 60                                                 # stream silent: everything via REST
calls.clear()
got = angel.quotes([("NFO", "43210")], max_age=0)
assert got[("NFO", "43210")]["ltp"] == 50.0 and calls
W._st.update(connected=False); W._subscribed.clear(); W._ticks.clear(); W._want.clear()

# 3) a real connection to a fake Angel server
try:
    import websockets
    from websockets.asyncio.server import serve
except Exception:
    websockets = None
if websockets is None:
    print("(websockets not installed: skipping the live-connection part)")
else:
    seen = {"headers": None, "subs": [], "pings": 0}
    async def handler(ws):
        seen["headers"] = dict(ws.request.headers)
        async for msg in ws:
            if msg == "ping":
                seen["pings"] += 1; await ws.send("pong"); continue
            m = json.loads(msg)
            seen["subs"].append(m)
            for tl in m["params"]["tokenList"]:
                for t in tl["tokens"]:
                    await ws.send(packet(tl["exchangeType"], t, 25512.35 if t == "99926000" else 101.5, 25400, 25550, 25380, 25465.2, oi=0))
    loop = asyncio.new_event_loop()
    port = {}
    async def main():
        async with serve(handler, "127.0.0.1", 0) as srv:
            port["p"] = srv.sockets[0].getsockname()[1]
            await asyncio.Future()
    threading.Thread(target=lambda: loop.run_until_complete(main()), daemon=True).start()
    for _ in range(50):
        if port.get("p"): break
        time.sleep(0.1)
    W.URL = "ws://127.0.0.1:%d" % port["p"]
    angel.login = lambda force=False: "JWT123"
    angel.feed_token = lambda: "FEED9"
    W.window = lambda n=None: True
    W.enabled = lambda: True
    W._st["started"] = True
    W.want([("NSE", "99926000"), ("NFO", "43210"), ("XXX", "1")])                 # unknown exchange ignored
    t = threading.Thread(target=W._connect_once, daemon=True); t.start()
    for _ in range(60):
        if W._ticks.get(("NFO", "43210")) and W._ticks.get(("NSE", "99926000")): break
        time.sleep(0.1)
    h = {k.lower(): v for k, v in (seen["headers"] or {}).items()}
    assert h.get("authorization") == "Bearer JWT123" and h.get("x-api-key") == "k" and h.get("x-client-code") == "C123" and h.get("x-feed-token") == "FEED9", h
    sub = seen["subs"][0]
    assert sub["action"] == 1 and sub["params"]["mode"] == 3
    toks = {(x["exchangeType"], tuple(x["tokens"])) for s in seen["subs"] for x in s["params"]["tokenList"]}
    assert (1, ("99926000",)) in toks and (2, ("43210",)) in toks, toks
    assert W.live() and W.status()["instruments"] == 2
    calls.clear()
    got = angel.quotes([("NSE", "99926000")], max_age=0)
    assert got[("NSE", "99926000")]["ltp"] == 25512.35 and got[("NSE", "99926000")]["close"] == 25465.2 and not calls
    # a new instrument asked for while connected is subscribed straight away
    angel.quotes([("NFO", "55555")], max_age=0)
    for _ in range(40):
        if W._ticks.get(("NFO", "55555")): break
        time.sleep(0.1)
    assert ("NFO", "55555") in W._subscribed and W._ticks.get(("NFO", "55555"))
    # nobody asked about it for 30 min -> dropped
    W._want[("NFO", "55555")] = time.time() - 31 * 60
    W._prune()
    assert ("NFO", "55555") not in W._subscribed and ("NFO", "55555") not in W._ticks
    unsub = [s for s in seen["subs"] if s["action"] == 0]
    for _ in range(20):
        unsub = [s for s in seen["subs"] if s["action"] == 0]
        if unsub: break
        time.sleep(0.1)
    assert unsub and unsub[0]["params"]["tokenList"][0]["tokens"] == ["55555"]
    W._send("ping"); time.sleep(0.3)
    assert seen["pings"] >= 1
    W._st["ws"].close(); t.join(5)
    assert not W._st["connected"] and not W.live()

# 4) quiet hours for heavy jobs
import jobs
assert jobs.market_busy(dt.datetime(2026, 12, 24, 11, 0)) and not jobs.market_busy(dt.datetime(2026, 12, 24, 16, 0))
assert not jobs.market_busy(dt.datetime(2026, 12, 25, 11, 0))        # Christmas holiday
assert not jobs.market_busy(dt.datetime(2026, 12, 26, 11, 0))        # Saturday
import sd2
sd2.get_backtest = lambda: {"summary": {}}
jobs.market_busy = lambda n=None: True
started = []
sd2.backtest = lambda: started.append(1)
assert sd2.run_backtest_bg() is False and not started                 # existing backtest, market hours: waits
assert sd2.run_backtest_bg(force=True) is True
time.sleep(0.2); assert started
print("angel ws ALL PASS")
