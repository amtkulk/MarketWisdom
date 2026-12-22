"""Global Market prices: live price from 15-min candles, previous close from the right trading day.
Scenario: 8:00 AM IST Tue 22 Dec 2026 (= 9:30 PM Mon in New York)."""
import sys, datetime as dt
sys.path.insert(0, "/home/claude/marketwisdom/backend")
import pandas as pd
import global_prices as GP

U = dt.timezone.utc
def T(y, mo, d, h, mi): return pd.Timestamp(dt.datetime(y, mo, d, h, mi, tzinfo=U))

def frame(series, daily=False):
    """{sym: [(ts, close)]} -> a yfinance-style multi-ticker frame (union index, NaN gaps)."""
    idx = sorted({ts for rows in series.values() for ts, _ in rows})
    cols = {}
    for sym, rows in series.items():
        m = dict(rows)
        c = [m.get(t, float("nan")) for t in idx]
        for f in ("Open", "High", "Low", "Close"):
            cols[(sym, f)] = c
    return pd.DataFrame(cols, index=pd.Index(idx))

def D(y, mo, d): return pd.Timestamp(dt.datetime(y, mo, d))      # daily candles: naive dates

# Dow futures: Monday's session (Sun 6 PM – Mon 5 PM NY) settled 49,524; the Tuesday session started 6 PM Mon NY
ym = [(T(2026, 12, 18, 21, 45), 49100.0)]                                    # Fri 4:45 PM NY: end of Friday's session
ym += [(T(2026, 12, 21, 21, 45), 49524.0)]                                   # Mon 4:45 PM NY: end of Monday's session
ym += [(T(2026, 12, 21, 23, 0) + dt.timedelta(minutes=15 * i), 49560.0 + 10 * i) for i in range(14)]  # 6 PM–9:15 PM NY
ym_last = ym[-1][1]
# Nikkei: trading now (opened 5:30 AM IST); Monday's official close 50,000
nk = [(T(2026, 12, 21, 6, 15), 49990.0), (T(2026, 12, 22, 0, 0), 50100.0), (T(2026, 12, 22, 2, 15), 50150.0)]
# Dow Jones (cash): closed Monday at 49,400 official; last 15-min candle said 49,380
dj = [(T(2026, 12, 18, 20, 45), 49000.0), (T(2026, 12, 21, 20, 45), 49380.0)]
# USD/INR: trades round the clock
fx = [(T(2026, 12, 21, 12, 0), 90.10), (T(2026, 12, 22, 2, 15), 90.30)]
intra = frame({"YM=F": ym, "^N225": nk, "^DJI": dj, "USDINR=X": fx})

for with_today in (False, True):        # Yahoo's daily candle for the new futures session may or may not exist yet
    dy = {"YM=F": [(D(2026, 12, 17), 48800.0), (D(2026, 12, 18), 49100.0), (D(2026, 12, 21), 49524.0)] + ([(D(2026, 12, 22), ym_last)] if with_today else []),
          "^N225": [(D(2026, 12, 18), 49700.0), (D(2026, 12, 21), 50000.0)],
          "^DJI": [(D(2026, 12, 17), 48900.0), (D(2026, 12, 18), 49010.0), (D(2026, 12, 21), 49400.0)],
          "USDINR=X": [(D(2026, 12, 19), 90.0), (D(2026, 12, 22), 90.30)]}
    daily = frame(dy)
    p, prev, at = GP.quote("YM=F", intra, daily)
    assert (p, prev) == (ym_last, 49524.0), (with_today, p, prev)                 # live price vs Monday's settle
    p, prev, _ = GP.quote("^N225", intra, daily)
    assert (p, prev) == (50150.0, 50000.0), (p, prev)
    p, prev, _ = GP.quote("^DJI", intra, daily)
    assert (p, prev) == (49400.0, 49010.0), (p, prev)                             # official close, Monday's move
    p, prev, _ = GP.quote("USDINR=X", intra, daily)
    assert (p, prev) == (90.30, 90.0), (p, prev)

# trading-day rule for futures: 6 PM New York belongs to the next day, also over the weekend
assert GP.trading_day(T(2026, 12, 21, 23, 0), "YM=F") == dt.date(2026, 12, 22)
assert GP.trading_day(T(2026, 12, 20, 23, 0), "YM=F") == dt.date(2026, 12, 21)    # Sunday 6 PM NY -> Monday
assert GP.trading_day(T(2026, 12, 21, 21, 45), "YM=F") == dt.date(2026, 12, 21)
assert GP.trading_day(T(2026, 12, 21, 23, 0), "^DJI") == dt.date(2026, 12, 21)
# no intraday data at all -> old daily method; nothing at all -> None
p, prev, at = GP.quote("^GSPC", intra, frame({"^GSPC": [(D(2026, 12, 18), 6000.0), (D(2026, 12, 21), 6050.0)]}))
assert (p, prev, at) == (6050.0, 6000.0, None)
assert GP.quote("^XYZ", None, None) == (None, None, None)
# old method's mistake, for the record: without today's daily candle it said 49,524 vs 49,100
print("global prices ALL PASS")
