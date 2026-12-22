"""Current price + previous close for the Global Market page (and the Telegram snapshot that reuses it).

Why not just "last daily candle vs the one before": early in a session Yahoo often has no daily candle
for today yet, so that showed yesterday's close as the "price" and yesterday's move as the "change".
For futures (Dow, Nasdaq, gold, crude…) it was worse: their session opens at 6 PM New York time
(3:30 AM IST) and belongs to the NEXT trading day, which daily candles don't line up with.

So:
  * price  = the latest 15-minute candle (live while the market trades);
  * each candle is given its trading day: the exchange's local date, and for futures (=F)
    6 PM New York onwards counts as the next day;
  * previous close = the last close of the trading day before the current one:
      - indices and currencies: that day's official daily close (closing auctions make the last
        15-minute candle differ slightly from the official close);
      - futures: the last 15-minute candle of the previous session.
  * a cash market that has already closed today shows today's official daily close.
Falls back to the old daily-candle method for a symbol with no intraday data.
"""
import datetime as dt
from zoneinfo import ZoneInfo

NY = "America/New_York"
TZ = {
    "^N225": "Asia/Tokyo", "^HSI": "Asia/Hong_Kong", "000001.SS": "Asia/Shanghai", "^KS11": "Asia/Seoul",
    "^TWII": "Asia/Taipei", "^AXJO": "Australia/Sydney", "^BSESN": "Asia/Kolkata", "^NSEI": "Asia/Kolkata",
    "^GDAXI": "Europe/Berlin", "^FTSE": "Europe/London", "^FCHI": "Europe/Paris", "^STOXX50E": "Europe/Berlin",
    "FTSEMIB.MI": "Europe/Rome", "^IBEX": "Europe/Madrid",
    "^DJI": NY, "^GSPC": NY, "^IXIC": NY, "^RUT": NY, "^VIX": NY,
}


def is_future(sym):
    return sym.endswith("=F")


def tz_of(sym):
    if is_future(sym):
        return NY
    if sym.endswith("=X"):
        return "Europe/London"
    return TZ.get(sym, "UTC")


def _utc(ts):
    """A pandas/py timestamp as an aware UTC datetime (naive ones are taken as UTC)."""
    t = ts.to_pydatetime() if hasattr(ts, "to_pydatetime") else ts
    return t.replace(tzinfo=dt.timezone.utc) if t.tzinfo is None else t.astimezone(dt.timezone.utc)


def trading_day(ts, sym):
    local = _utc(ts).astimezone(ZoneInfo(tz_of(sym)))
    if is_future(sym):
        local += dt.timedelta(hours=6)          # 6 PM New York starts the next day's session
    return local.date()


def _series(df, sym):
    """[(timestamp, close)] for one symbol from a (multi-ticker) yfinance frame, NaNs dropped."""
    if df is None:
        return []
    try:
        sub = df[sym]
        out = []
        for ts, c in zip(sub.index, sub["Close"].tolist()):
            if c == c and c is not None:
                out.append((ts, float(c)))
        return out
    except Exception:
        return []


def quote(sym, intraday, daily):
    """(price, prev_close, as_of_utc or None) for one symbol, or (None, None, None)."""
    bars = _series(intraday, sym)
    days = [(ts.date() if hasattr(ts, "date") else ts, c) for ts, c in _series(daily, sym)]
    daily_close = {}
    for d, c in days:
        daily_close[d] = c
    if bars:
        last_ts, price = bars[-1]
        cur = trading_day(last_ts, sym)
        if days and days[-1][0] > cur:          # daily data is newer than intraday: trust daily
            bars = []
        else:
            earlier = [c for ts, c in bars if trading_day(ts, sym) < cur]
            before = [c for d, c in days if d < cur]
            if is_future(sym):
                prev = earlier[-1] if earlier else (before[-1] if before else None)
            else:
                if cur in daily_close:
                    price = daily_close[cur]    # official (and live) daily figure for today
                prev = before[-1] if before else (earlier[-1] if earlier else None)
            if prev is not None:
                return price, prev, _utc(last_ts)
    if days:                                    # old method
        return days[-1][1], (days[-2][1] if len(days) > 1 else days[-1][1]), None
    return None, None, None
