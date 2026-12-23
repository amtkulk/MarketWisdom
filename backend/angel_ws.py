"""Angel One live price stream (SmartAPI WebSocket 2.0).

Instead of asking Angel's quote API again and again for the same instruments, one connection
streams every change for the instruments the site is using (Nifty, Bank Nifty, VIX, the SD2 legs,
paper-trading positions, sector indices …). angel.quotes() answers from this stream when it can
and only falls back to the REST API for anything the stream doesn't have yet.

  * runs 9:00 AM – 3:45 PM on trading days; disconnected otherwise
  * subscribes automatically to whatever angel.quotes() is asked for (up to 1,000 instruments);
    instruments nobody asked about for 30 minutes are dropped
  * "Snap quote" mode: price, open/high/low, previous close, volume, open interest, best bid/ask
  * if the stream drops it reconnects (5 s, 10 s … 2 min); meanwhile everything uses the REST API
  * switch off with the setting ANGEL_WS=0

Protocol (from Angel's own SmartApi/smartWebSocketV2.py): wss://smartapisocket.angelone.in/smart-stream,
headers Authorization "Bearer <jwt>", x-api-key, x-client-code, x-feed-token; subscribe
{"correlationID", "action": 1, "params": {"mode": 3, "tokenList": [{"exchangeType", "tokens"}]}};
little-endian binary packets, prices in paise; text "ping" every ~25 s is answered with "pong".
"""
import datetime as dt
import json
import os
import struct
import threading
import time

URL = "wss://smartapisocket.angelone.in/smart-stream"
EXCH = {"NSE": 1, "NFO": 2, "BSE": 3, "BFO": 4, "MCX": 5}
EXCH_BACK = {v: k for k, v in EXCH.items()}
MODE = 3                       # snap quote
MAX_TOKENS = 1000
IDLE_DROP = 30 * 60            # unsubscribe what nobody asked about for 30 min
FRESH = 15                     # the stream counts as live if a message arrived in the last 15 s

_ticks = {}                    # (exch, token) -> (time, quote)
_want = {}                     # (exch, token) -> last asked
_subscribed = set()
_lock = threading.Lock()
_st = {"started": False, "ws": None, "connected": False, "last_msg": 0.0, "since": None, "error": None,
       "msgs": 0, "reconnects": 0, "jwt_retry": 0.0}


def enabled():
    import angel
    return os.environ.get("ANGEL_WS", "1") != "0" and angel.configured()


def now_ist():
    return dt.datetime.utcnow() + dt.timedelta(hours=5, minutes=30)


def window(n=None):
    """9:00 AM – 3:45 PM on NSE trading days."""
    n = n or now_ist()
    try:
        import daytrader_core as core
        trading = core.trading_day(n.date())[0]
    except Exception:
        trading = n.weekday() < 5
    return trading and dt.time(9, 0) <= n.time() <= dt.time(15, 45)


def live():
    return _st["connected"] and time.time() - _st["last_msg"] < FRESH


# ── packets ────────────────────────────────────────────────────────────────

def _q(b, a, z, fmt="q"):
    return struct.unpack("<" + fmt, b[a:z])[0]


def parse(b):
    """((exch, token), quote) from one binary packet, or None. Quote has the same keys as angel._norm_quote."""
    if len(b) < 51:
        return None
    mode, ex = b[0], b[1]
    exch = EXCH_BACK.get(ex)
    if not exch:
        return None
    token = b[2:27].split(b"\x00", 1)[0].decode("ascii", "ignore")
    div = 100.0
    ltp = _q(b, 43, 51) / div
    q = {"ltp": ltp, "open": None, "high": None, "low": None, "close": None, "chg": None, "chg_pct": None,
         "oi": None, "volume": None, "bid": None, "ask": None, "upper": None, "lower": None, "symbol": None,
         "time": None, "src": "stream"}
    ts = _q(b, 35, 43)
    if ts:
        q["time"] = (dt.datetime.utcfromtimestamp(ts / 1000) + dt.timedelta(hours=5, minutes=30)).strftime("%d-%b-%Y %H:%M:%S")
    if mode in (2, 3) and len(b) >= 123:
        q["volume"] = float(_q(b, 67, 75))
        q["open"], q["high"], q["low"] = _q(b, 91, 99) / div, _q(b, 99, 107) / div, _q(b, 107, 115) / div
        q["close"] = _q(b, 115, 123) / div
        if q["close"]:
            q["chg"] = round(ltp - q["close"], 2)
            q["chg_pct"] = round((ltp / q["close"] - 1) * 100, 2)
    if mode == 3 and len(b) >= 347:
        q["oi"] = float(_q(b, 131, 139))
        buys, sells = [], []
        for i in range(10):                                    # best 5 each side, 20 bytes per entry
            o = 147 + i * 20
            flag, price = _q(b, o, o + 2, "H"), _q(b, o + 10, o + 18) / div
            if price > 0:
                (buys if flag == 1 else sells).append(price)
        q["bid"] = max(buys) if buys else None
        q["ask"] = min(sells) if sells else None
        if len(b) >= 363:
            q["upper"], q["lower"] = _q(b, 347, 355) / div or None, _q(b, 355, 363) / div or None
    return (exch, token), q


# ── what angel.quotes() uses ───────────────────────────────────────────────

def want(keys):
    """Note interest in these instruments (subscribes them if the stream is up)."""
    if not _st["started"]:
        return
    now = time.time()
    new = []
    with _lock:
        for k in keys:
            k = (k[0], str(k[1]))
            if k[0] not in EXCH:
                continue
            if k not in _want and k not in _subscribed:
                new.append(k)
            _want[k] = now
    if new and _st["connected"]:
        _subscribe(new)


def get(keys):
    """{key: quote} for instruments the live stream has a price for (empty unless the stream is live)."""
    if not live():
        return {}
    out = {}
    with _lock:
        for k in keys:
            kk = (k[0], str(k[1]))
            t = _ticks.get(kk)
            if t and kk in _subscribed:
                out[k] = t[1]
    return out


# ── connection ─────────────────────────────────────────────────────────────

def _send(obj):
    ws = _st["ws"]
    if ws:
        try:
            ws.send(obj if isinstance(obj, str) else json.dumps(obj))
            return True
        except Exception as e:
            _st["error"] = "send: %s" % str(e)[:120]
    return False


def _subscribe(keys, action=1):
    by = {}
    with _lock:
        if action == 1:
            room = MAX_TOKENS - len(_subscribed)
            keys = [k for k in keys if k not in _subscribed][:max(0, room)]
        for k in keys:
            by.setdefault(EXCH[k[0]], []).append(k[1])
    if not by:
        return
    for i, (ex, toks) in enumerate(by.items()):
        for j in range(0, len(toks), 200):
            ok = _send({"correlationID": "mw%d%d" % (action, int(time.time()) % 100000), "action": action,
                        "params": {"mode": MODE, "tokenList": [{"exchangeType": ex, "tokens": toks[j:j + 200]}]}})
            if ok:
                with _lock:
                    for t in toks[j:j + 200]:
                        k = (EXCH_BACK[ex], t)
                        (_subscribed.add if action == 1 else _subscribed.discard)(k)
                        if action == 0:
                            _ticks.pop(k, None)


def _prune():
    cut = time.time() - IDLE_DROP
    with _lock:
        old = [k for k in _subscribed if _want.get(k, 0) < cut]
        for k in old:
            _want.pop(k, None)
    if old:
        _subscribe(old, action=0)


def _on_open(ws):
    _st.update(connected=True, since=now_ist().strftime("%H:%M:%S"), error=None, last_msg=time.time())
    with _lock:
        _subscribed.clear()
        _ticks.clear()                             # only prices from this connection count
        keys = sorted(_want, key=lambda k: -_want[k])[:MAX_TOKENS]
    if keys:
        _subscribe(keys)


def _on_message(ws, msg):
    _st["last_msg"] = time.time()
    if isinstance(msg, (bytes, bytearray)):
        try:
            r = parse(bytes(msg))
        except Exception:
            r = None
        if r:
            k, q = r
            with _lock:
                _ticks[k] = (time.time(), q)
            _st["msgs"] += 1
    # text: "pong" or a JSON error message
    elif msg and msg != "pong":
        _st["error"] = str(msg)[:160]


def _on_error(ws, err):
    _st["error"] = str(err)[:160]


def _on_close(ws, code=None, reason=None):
    _st["connected"] = False


def _connect_once():
    import angel
    import websocket                             # websocket-client
    jwt = angel.login()
    feed = angel.feed_token()
    if not feed:
        raise RuntimeError("no feed token from Angel One login")
    headers = {"Authorization": "Bearer " + jwt, "x-api-key": os.environ.get("ANGEL_API_KEY", ""),
               "x-client-code": os.environ.get("ANGEL_CLIENT_CODE", ""), "x-feed-token": feed}
    ws = websocket.WebSocketApp(URL, header=headers, on_open=_on_open, on_message=_on_message,
                                on_error=_on_error, on_close=_on_close)
    _st["ws"] = ws

    def beat():                                   # Angel's heartbeat: text "ping", answered with "pong"
        while _st["ws"] is ws:
            time.sleep(25)
            if _st["connected"]:
                _send("ping")
            if not window():
                try:
                    ws.close()
                except Exception:
                    pass
                return
    threading.Thread(target=beat, daemon=True, name="angel-ws-beat").start()
    ws.run_forever(ping_interval=30, ping_timeout=10)
    _st.update(ws=None, connected=False)


def _report():
    try:
        import jobs
        jobs.beat("angel_ws", live(), "%d instruments streaming · %d updates since %s" % (len(_subscribed), _st["msgs"], _st["since"])
                  if live() else "not streaming: %s" % (_st["error"] or "connecting"))
    except Exception:
        pass


def _run():
    delay = 5
    last_report = 0.0
    while True:
        try:
            if not enabled() or not window():
                if _st["ws"]:
                    try:
                        _st["ws"].close()
                    except Exception:
                        pass
                time.sleep(60)
                continue
            t0 = time.time()
            _connect_once()
            _st["reconnects"] += 1
            if time.time() - t0 > 120:
                delay = 5                             # it ran for a while: reconnect quickly
            if "401" in str(_st["error"] or "") or "Unauthorized" in str(_st["error"] or ""):
                if time.time() - _st["jwt_retry"] > 600:
                    _st["jwt_retry"] = time.time()
                    import angel
                    angel.login(force=True)
        except Exception as e:
            _st["error"] = str(e)[:160]
            print(f"[Angel WS] {e}")
        if window() and enabled():
            time.sleep(delay)
            delay = min(120, delay * 2)
        if time.time() - last_report > 60:
            last_report = time.time()
            _report()


def _housekeeping():
    while True:
        time.sleep(60)
        try:
            if _st["connected"]:
                _prune()
                _report()
        except Exception as e:
            print(f"[Angel WS] prune: {e}")


def status():
    return {"enabled": os.environ.get("ANGEL_WS", "1") != "0", "connected": _st["connected"], "live": live(),
            "since": _st["since"], "instruments": len(_subscribed), "updates": _st["msgs"], "error": _st["error"]}


def ensure_started():
    if _st["started"] or os.environ.get("MW_NO_POLLERS"):
        return
    try:
        import websocket                      # noqa: F401
    except ImportError:
        print("[Angel WS] websocket-client is not installed; using the quote API only")
        return
    _st["started"] = True
    threading.Thread(target=_run, daemon=True, name="angel-ws").start()
    threading.Thread(target=_housekeeping, daemon=True, name="angel-ws-prune").start()
