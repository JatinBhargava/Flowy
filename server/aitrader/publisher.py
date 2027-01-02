"""The website's data from the order droplet (user, 10 Dec 2026): the cloud job's work, run on the droplet. Paper only.

The scheduled cloud job (a Cloudflare cron starting GitHub Actions, aitrader/cloud.py) starts from scratch every 15
minutes: restore the state, install, load the candles, answer the pages, save, exit. This service runs the same jobs
(cloud.JOBS, cloud.run_job) in one long-running process on the droplet, next to the order service:

    live    every 15 minutes, 60 s after each 15-minute close (09:16, 09:46 … 15:16; user, 11 Dec 2026: was every 5):
            the candles already held are reused, so a run downloads only today's; none starts from 09:24 to 09:35, so
            the real-order plan's 09:31 scan has Groww to itself (the 09:30 run waits for the plan, 09:45 at latest)
    pulse   every 20 s in market hours (then every 2 minutes to 16:00, for the official close), on its own thread: every F&O stock's (and the RSI 60 board's) last price and day high / low in batches
            of 50 (Groww live data: 10 requests, a separate limit from candles), saved as "/api/orb/pulse" (~10 KB),
            together with the newer prices of Groww's streaming feed (live_px.py)
    events  the event bus (events.py; start_events): a candle that closes on Groww's feed builds the RSI 60 and index
            boards at once, a saved board is pushed to the app and the website, a breakout wakes its alerts, and the
            important events go to table events. The timers below stay as the net when an event does not come.
    clean   every weekday after the close (16:45 by default): the clean-up batch (cleanup.py) with the owner's settings
    live    every 2 s in market hours, the prices that changed in the streaming feed on Supabase Realtime (live_px.py):
            the app and the website lay them over the pulse
            The ORB page moves each card's price with it and flags a breakout as it happens, between the runs. The
            prices also go to live_prices. (The EMA page's presets were re-scanned here every 60 s until the page was
            removed, 21 Dec 2026.)
    chain   every 5 s in market hours, NIFTY and BANK NIFTY option premiums near the index (index_chain.py), saved as
            "/api/index/chain" for the website's option planner
    rsi60   every 5 minutes, 50 s after each 5-minute close (09:20 … 15:30, none 09:29–09:34), on its own thread:
            the RSI 60 board, saved as "/api/rsi60/live"; RSI60_LIVE_LAG s after it while Groww's feed is healthy,
            the newest candles then coming from the feed where Yahoo has not got them yet (rsi60_live.fill)
    telegram  (with TELEGRAM_BOT_TOKEN) Mr. Green's bot, on its own thread: links users' Telegram chats
            (aitrader/telegram_bot.py); his top-5 alerts go out from the RSI 60 board (aitrader/notify.py)
    news    (aitrader/news.py) on its own thread: the News page's headlines every 10 minutes, 06:00–23:30 every day,
            and Claude's briefs on weekdays at 08:40 and 16:05, saved as "/api/news"
    world   (aitrader/world.py) on its own thread: GIFT Nifty, India VIX, FII / DII and the world's markets, every 3 to
            15 minutes, saved as "/api/world"
    daily   16:30 (the daily board), as the cloud job
    closed  a weekday with no candles by 09:45 (a holiday): nothing more that day, as the cloud job

After every job the paper state goes to Supabase as the cloud job leaves it, so the cloud job can take over at any time.
A heartbeat (snapshot "clock:publisher", every minute from the pulse thread, so a long run never lets it go stale) tells the Cloudflare clock to start nothing while this runs;
if this stops, the clock starts the cloud job again within 15 minutes (cloudflare/src/index.js).
After the daily job it exits and systemd starts a fresh one: the board build leaves most of a 1 GB droplet held,
and the order service must have room at 09:31. Once a day it also deletes old candle caches (data/scanner keeps a full 20-session copy per day) and scan files.

Needs SUPABASE_URL and SUPABASE_SERVICE_KEY in .env (the write key). Run: python -m aitrader.publisher
"""
from __future__ import annotations

import json
import logging
import threading
import time as _time
from datetime import datetime, time, timedelta
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.publisher")

STATE = Path("runs/publisher.json")
HEARTBEAT_KEY = "clock:publisher"
EVERY_MIN, OFFSET_S = 15, 60                     # a live run 60 s after each 15-minute close
FIRST, LAST = time(9, 15), time(15, 20)          # marks with a live run (09:16 … 15:16)
QUIET = (time(9, 24), time(9, 36))               # no run starts here: the real-order plan scans at 09:31 (a run
                                                 # takes ~2–4 minutes, so one starting at 09:26 would still be fetching; and none
                                                 # until the plan is made, see plan_pending)
DAILY_AT = time(16, 30)
BEAT_S = 60
PULSE_KEY, PULSE_S = "/api/orb/pulse", 20
PULSE_INDEXES = ("NIFTY", "BANKNIFTY")              # Groww's names; the same requests take them
# the RSI 60 board every 5 minutes (user, 18 Dec 2026; was with the 15-minute live run): 50 s after each 5-minute close
# (Yahoo has the candle by then), from the first finished candle to the close; never 09:29–09:34, so the 1-vCPU
# droplet is free for the 09:31 real-order plan. Yahoo only: no Groww request
RSI60_CHARTS = "/api/rsi60/charts"                  # its candles for the R1 / S1 chart, read when a row is opened
RSI60_INDEX = "/api/rsi60/index"                    # the page's Indexes tab: NIFTY 50 / BANK NIFTY (index_rsi.py)
INDEX_EMA = "/api/index/ema"                        # the Index EMA page: EMA 9/21 and RSI crossing together (index_ema.py)
INDEX_MACD = "/api/index/macd"                      # its other rule: MACD 9/21/9 and RSI crossing together (index_macd.py)
RSI60_KEY, RSI60_EVERY, RSI60_LAG = "/api/rsi60/live", 5, 50
RSI60_LIVE_LAG = 8                               # with the feed: seconds after a candle ends, for its last prices to come
RSI60_WAKE = threading.Event()                    # events: candle.closed wakes the board loop (lag 0 for that slot)
_WOKE: dict = {"slot": None}
_PREV_RSI60: dict = {}                            # the last board's rows, for announce.rsi60

RSI60_FROM, RSI60_TO = time(9, 20), time(15, 30)
RSI60_QUIET = (time(9, 29), time(9, 34))
PULSE_FROM, PULSE_TO = time(9, 15), time(16, 0)
# after the 15:30 close the pulse goes on every 2 minutes to 16:00 (user, 16 Dec 2026): NSE's official close is set
# after 15:30 (SOLARINDS 15 Dec: last trade ₹20,020, close ₹20,100) and the night view should end on it
CLOSE_AT, PULSE_LATE_S = time(15, 31), 120
KEEP_CACHE_FILES = 3                             # newest data/scanner day caches kept per kind (each holds 20 sessions)
KEEP_SCAN_DAYS = 30
ORDERS = Path("runs/autotrade")                  # the order service's state and day records (same working directory)
QUIET_NO_PLAN = time(9, 31)                      # with the order plan off nobody needs Groww first: scan at once
PLAN_WAIT_UNTIL = time(9, 45)                    # after the quiet window, wait for the real-order plan until here


def due(now: datetime, st: dict, plan: bool = True) -> tuple[str, str] | None:
    """(job, slot) to run now, or None. st: today's {"day", "done": [slots], "closed"}. Only the latest live slot is
    run: when a run overran, the missed ones are skipped, not queued. ``plan``: the order service makes a 09:31 plan
    today (plan_on); off (user, 23 Dec 2026), the quiet window ends at 09:31, so the 09:30 stocks are there about
    five minutes sooner."""
    if now.weekday() >= 5 or st.get("closed") or QUIET[0] <= now.time() < (QUIET[1] if plan else QUIET_NO_PLAN):
        return None
    done = set(st.get("done") or [])
    t = now.time()
    if t >= DAILY_AT:
        return None if "daily" in done else ("daily", "daily")
    mark = now.replace(second=0, microsecond=0)
    mark -= timedelta(minutes=mark.minute % EVERY_MIN)
    start = mark + timedelta(seconds=OFFSET_S)
    if now < start:                                              # this mark's run isn't due yet: the previous mark's
        mark -= timedelta(minutes=EVERY_MIN)
        start -= timedelta(minutes=EVERY_MIN)
    if not FIRST <= mark.time() <= LAST:
        return None
    slot = mark.strftime("%H:%M")
    return None if slot in done else ("live", slot)


def plan_on(base: Path = ORDERS) -> bool:
    """Whether the order service (shadow or live) makes a 09:31 plan."""
    try:
        st = json.loads((base / "state.json").read_text())
    except (OSError, ValueError):
        return False
    return st.get("mode") in ("shadow", "live") and (str(st.get("strategy") or "").startswith("orb") or st.get("strategy") == "master")


def plan_pending(now: datetime, base: Path = ORDERS) -> bool:
    """True while the order service (shadow or live) has not made today's 09:31 plan yet, from the end of the quiet
    window to PLAN_WAIT_UNTIL: a live run then would scan Groww at the same time as the plan (10 Dec 2026: the plan
    slipped to 09:36 under another scan). Off, or past PLAN_WAIT_UNTIL: never waits."""
    if not QUIET[1] <= now.time() < PLAN_WAIT_UNTIL or not plan_on(base):
        return False
    try:
        rec = json.loads((base / f"{now.date().isoformat()}.json").read_text())
    except (OSError, ValueError):
        return True
    return not rec.get("planned_at")


def load_state(day: str) -> dict:
    try:
        st = json.loads(STATE.read_text())
    except (OSError, ValueError):
        st = {}
    return st if st.get("day") == day else {"day": day, "done": [], "closed": False}


def save_state(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(st))


def housekeep(cache: Path = Path("data/scanner"), scans: Path = Path("runs/scans"), now: datetime | None = None) -> int:
    """Delete candle caches past the newest KEEP_CACHE_FILES of each kind, and scan files older than KEEP_SCAN_DAYS.
    Returns how many files went."""
    import re
    now = now or datetime.now(IST)
    gone = 0
    kinds: dict[str, list[Path]] = {}
    for p in cache.glob("*.pkl"):
        m = re.fullmatch(r"(daily|intra-hist)-(\d{8})(.*)\.pkl", p.name)
        if m:
            kinds.setdefault(m.group(1) + m.group(3), []).append(p)
    for files in kinds.values():
        for p in sorted(files, key=lambda x: x.name)[:-KEEP_CACHE_FILES]:
            p.unlink(missing_ok=True)
            gone += 1
    cut = (now - timedelta(days=KEEP_SCAN_DAYS)).strftime("%Y%m%d")
    for p in scans.glob("scan-*.csv"):
        m = re.match(r"scan-(\d{8})-", p.name)
        if m and m.group(1) < cut:
            p.unlink(missing_ok=True)
            gone += 1
    return gone


def pulse_due(now: datetime, closed: bool = False) -> bool:
    return now.weekday() < 5 and not closed and PULSE_FROM <= now.time() <= PULSE_TO


def pulse_once(g, syms: list[str]) -> dict[str, list[float]]:
    """{sym: [last price, day high, day low]} for every symbol, 50 a request (get_ltp + get_ohlc); the last prices
    (and NIFTY's) also go to live_prices, for the EMA scanner in this process."""
    from . import live_prices
    from .autotrade import _high_low
    out: dict[str, list[float]] = {}
    for i in range(0, len(syms), 50):
        part = syms[i:i + 50]
        names = tuple(f"NSE_{s}" for s in part)
        ltp = g.get_ltp(names, segment=g.SEGMENT_CASH, timeout=10) or {}
        ohlc = g.get_ohlc(names, segment=g.SEGMENT_CASH, timeout=10) or {}
        for s in part:
            px, hl = ltp.get(f"NSE_{s}"), _high_low(ohlc.get(f"NSE_{s}"))
            try:
                px = float(px)
            except (TypeError, ValueError):
                continue
            if px > 0 and hl:
                out[s] = [round(px, 2), round(hl[0], 2), round(hl[1], 2)]
    last = {s: v[0] for s, v in out.items()}
    try:
        n = None if "NIFTY" in last else (g.get_ltp(("NSE_NIFTY",), segment=g.SEGMENT_CASH, timeout=10) or {}).get("NSE_NIFTY")
        if n:
            last["NIFTY"] = float(n)
    except Exception:                                                    # noqa: BLE001
        pass                                                             # the EMA market filter keeps its last NIFTY
    if last:
        live_prices.put(last)
    return out


_SESSION: dict = {}                              # the day's cloud.Session, set by main(): its market holds the candles


def pulse_syms(fno: list[str]) -> list[str]:
    """The pulse's stocks: every F&O stock, plus the RSI 60 board's (user, 21 Dec 2026: "new price in 20 secs in the
    rsi60 board"; its NIFTY 500 shortlist, about 100, many of them F&O already) from the board held in this process, and NIFTY 50 and BANK NIFTY
    for its Index tab (user, 23 Dec 2026)."""
    s = _SESSION.get("s")
    out = getattr(getattr(getattr(s, "market", None), "rsi60", None), "out", None) or {}
    extra = {r["sym"] for r in out.get("rows") or []} - set(fno)
    return list(fno) + sorted(extra) + list(PULSE_INDEXES)


def side_loop(sb, stop: threading.Event) -> None:
    """The heartbeat every BEAT_S and, in market hours, the live-price pulse every PULSE_S: on its own thread, so
    neither waits for a run."""
    from . import orb_alerts
    from .scanner import _groww, universe
    syms: list[str] = []
    last_beat = last_pulse = 0.0
    while not stop.wait(1.0):
        now = datetime.now(IST)
        if _time.time() - last_beat >= BEAT_S:
            beat(sb)
            last_beat = _time.time()
        every = PULSE_S if now.time() <= CLOSE_AT else PULSE_LATE_S
        if _time.time() - last_pulse < every or not pulse_due(now, load_state(now.date().isoformat()).get("closed")):
            continue
        last_pulse = _time.time()
        try:
            syms = syms or universe("fno")
            px = pulse_once(_groww(), pulse_syms(syms))
            if px:
                from .live_px import PX
                PX.pulse(px, now.date())                                 # Groww's day high / low; the feed's newer prices
                px = PX.snapshot() or px
                sb.put(PULSE_KEY, {"day": now.date().isoformat(), "at": now.strftime("%H:%M:%S"), "px": px})
                orb_alerts.after_pulse(px, now)                          # breakouts on the phone; own thread, never raises
        except Exception as exc:                                         # noqa: BLE001
            log.info("pulse skipped: %s", str(exc)[:120])               # a rate limit or a network blip: next one


def rsi60_due(now: datetime, last: str | None, closed: bool = False, lag: float = RSI60_LAG) -> str | None:
    """The 5-minute slot ("HH:MM") the RSI 60 board is due for now, or None (not yet, already done, outside hours);
    ``lag``: seconds after the candle's end (RSI60_LIVE_LAG while Groww's feed is healthy)."""
    if now.weekday() >= 5 or closed:
        return None
    mark = now.replace(second=0, microsecond=0)
    mark -= timedelta(minutes=mark.minute % RSI60_EVERY)
    if (now - mark).total_seconds() < lag:
        return None                                                    # Yahoo (or the feed) may not have the candle yet
    t = mark.time()
    if not RSI60_FROM <= t <= RSI60_TO or RSI60_QUIET[0] <= now.time() < RSI60_QUIET[1]:
        return None
    slot = mark.strftime("%H:%M")
    return None if slot == last else slot


def save_index_rsi(sb, indices) -> None:
    from . import push
    from .index_rsi import board, official_close
    long: dict = {}
    try:
        now = datetime.now(IST)
        data = indices.get()
        long = _long(data, now)
        out = board(data, now, official_close(now), long)
        if out["ok"]:
            try:                                                         # which call / put each signal of today names
                from . import index_options
                from .scanner import _groww
                index_options.attach(out, now, _groww())
            except Exception:                                            # noqa: BLE001 - the board goes out without them
                log.info("index options skipped", exc_info=True)
            sb.put(RSI60_INDEX, out)
            from . import announce, events
            for topic, eid, data in announce.index(out):
                events.post(topic, eid, data)
            push.quietly(push.index_board, out, now)
    except Exception as exc:                                             # noqa: BLE001
        log.info("index RSI skipped: %s", str(exc)[:120])
    save_index_ema(sb, indices, long)
    save_index_macd(sb, indices, long)
    from . import day_levels
    day_levels.save(sb, indices)                                         # the Levels page: the day's range and lines


def _long(data, now) -> dict:
    """The 4-hour and 1-day candles (index_long.py); {} when they fail: the other timeframes go out all the same."""
    try:
        from .index_long import history
        return history(data, now)
    except Exception:                                                    # noqa: BLE001
        log.info("index 4h / 1d skipped", exc_info=True)
        return {}


def save_index_ema(sb, indices, long: dict | None = None) -> None:
    """The website's Index EMA page (index_ema.py), after the index board on the same candles, and its notifications. No event."""
    from . import push
    try:
        from .index_ema import board, with_options
        from .index_rsi import official_close
        now = datetime.now(IST)
        out = board(indices.get(), now, official_close(now), long)
        if not out["ok"]:
            return
        try:                                                             # which call / put each signal of today names
            from .scanner import _groww
            with_options(out, now, _groww())
        except Exception:                                                # noqa: BLE001 - the board goes out without them
            log.info("index EMA options skipped", exc_info=True)
        sb.put(INDEX_EMA, out)
        push.quietly(push.ema_board, out, now)
    except Exception as exc:                                             # noqa: BLE001
        log.info("index EMA skipped: %s", str(exc)[:120])


def save_index_macd(sb, indices, long: dict | None = None) -> None:
    """The MACD + RSI signals (index_macd.py), last, on the same candles, and their notifications. No event."""
    from . import push
    try:
        from .index_ema import with_options
        from .index_macd import board
        from .index_rsi import official_close
        now = datetime.now(IST)
        out = board(indices.get(), now, official_close(now), long)
        if not out["ok"]:
            return
        try:                                                             # which call / put each signal of today names
            from .scanner import _groww
            with_options(out, now, _groww())
        except Exception:                                                # noqa: BLE001 - the board goes out without them
            log.info("index MACD options skipped", exc_info=True)
        from . import index_claude
        index_claude.attach(out)                                         # the readings made so far, on their signals
        sb.put(INDEX_MACD, out)
        index_claude.on_board(sb, INDEX_MACD, out, indices.get(), now)   # the new signals: read in the background, then sent again
        from .agent import index_agent
        from .index_intraday import FUT_UNDERLYING
        index_agent.on_board(out, now, indices.get(), long, lambda name: indices._fut_fetch(FUT_UNDERLYING[name], now.date()))   # Dr. Kungfu Panda's index agent: paper only, never raises
        push.quietly(push.macd_board, out, now)
    except Exception as exc:                                             # noqa: BLE001
        log.info("index MACD skipped: %s", str(exc)[:120])


def rsi60_loop(sb, stop: threading.Event) -> None:
    """The RSI 60 board, rebuilt and saved for the website every 5 minutes in market hours (rsi60_due), on its own
    thread so it never waits for a 15-minute run. A missed slot is skipped, not queued."""
    last: str | None = None
    idx: threading.Thread | None = None
    while not stop.is_set():
        RSI60_WAKE.wait(5.0)                                           # a candle.closed event, or the timer's 5 s
        RSI60_WAKE.clear()
        now = datetime.now(IST)
        from . import rsi60_live
        mark = now.replace(second=0, microsecond=0)
        mark -= timedelta(minutes=mark.minute % RSI60_EVERY)
        woke = _WOKE["slot"] == mark.strftime("%H:%M")                  # its candle has just closed on the feed
        lag = 0 if woke else RSI60_LIVE_LAG if rsi60_live.healthy() else RSI60_LAG
        slot = rsi60_due(now, last, load_state(now.date().isoformat()).get("closed"), lag)
        s = _SESSION.get("s")
        if not slot or s is None:
            continue
        last = slot
        if idx is None or not idx.is_alive():                            # its own thread: a Groww call that hangs must
            idx = threading.Thread(target=save_index_rsi, args=(sb, s.market.indices), daemon=True)   # not hold the board
            idx.start()
        try:
            t0 = _time.time()
            out = s.market.rsi60.refresh()
            if out and out.get("ok"):
                sb.put(RSI60_KEY, out)
                sb.put(RSI60_CHARTS, s.market.rsi60.charts)
                from . import announce, events                           # what changed, as events
                for topic, eid, data in announce.rsi60(out, _PREV_RSI60):
                    events.post(topic, eid, data)
                from . import push                                       # the Panda app's notifications
                threading.Thread(target=push.quietly, args=(push.stocks_board, out, now), daemon=True, name="push").start()
                log.info("RSI 60 (%s): %s pass, saved in %ss", slot, out.get("passing"), round(_time.time() - t0))
        except Exception as exc:                                         # noqa: BLE001
            log.info("RSI 60 (%s) skipped: %s", slot, str(exc)[:120])


def beat(sb, job: str | None = None, failed: int | None = None) -> None:
    from . import events, push
    try:
        sb.put(HEARTBEAT_KEY, {"at": datetime.now(IST).isoformat(timespec="seconds"), "job": job, "failed": failed,
                               **({"events": events.BUS.stats()} if events.BUS else {})})
        sb.put_rows("alert_deliveries", push.take_delivered(), "event_id,user_id,channel", ignore=True)
    except Exception:                                                    # noqa: BLE001
        log.warning("heartbeat not saved", exc_info=True)


def start_events() -> None:
    """The bus (events.py) and the publisher's listeners. Events wake what exists sooner; the timers stay as the net:
        candle.closed     board-now        the RSI 60 and index boards are built now (rsi60_loop), not at their timer
        board.updated     realtime         "board" on Supabase Realtime: the app and the website reload it now
        breakout.started  breakout-alerts  the breakout notifications look now (orb_alerts), not at the next 20 s
        the important     cloud            into table events (supabase/split.sql), 90 days
    A listener that gives up after 3 tries: the owner is told on Telegram, at most every 10 minutes a listener."""
    from . import events, live_px, notify, orb_alerts, ranges
    from .cloud import Supabase
    sb = Supabase()
    b = events.bus("publisher")
    told: dict[str, float] = {}

    def failed(name: str, ev: dict, why: str) -> None:
        if _time.time() - told.get(name, 0.0) > 600:
            told[name] = _time.time()
            notify.owner("Flowy: a part of the server gave up",
                         f"{name} could not handle {ev['id']} after 3 tries ({why}). It is in runs/events/failed-*.jsonl.")

    def board_now(ev: dict) -> None:
        _WOKE["slot"] = (ev.get("data") or {}).get("slot")
        RSI60_WAKE.set()

    def breakout(ev: dict) -> None:
        px = live_px.PX.snapshot()
        if px:
            orb_alerts.after_pulse(px, datetime.now(IST))

    def to_cloud(ev: dict) -> None:
        d = ev.get("data") or {}
        sb.put_rows("events", [{"id": ev["id"], "topic": ev["topic"], "day": ev["at"][:10], "at": ev["at"], "sym": d.get("sym"),
                                "scope": ev.get("scope", "public"), "data": d}], "id", ignore=True)

    b.on_failed = failed
    b.listen("candle.closed", "board-now", board_now)
    b.listen("board.updated", "realtime", lambda ev: sb.broadcast(live_px.CHANNEL, "board", ev["data"]))
    b.listen("breakout.started", "breakout-alerts", breakout)
    b.listen(["signal.on", "signal.off", "level.hit", "breakout.started", "range.formed"], "cloud", to_cloud)
    if ranges.on_saved not in events.SAVED_HOOKS:
        events.SAVED_HOOKS.append(ranges.on_saved)
    from .agent import index_agent, panda_live                         # Dr. Kungfu Panda: decides at each signal, paper +
    panda_live.start(b)                                                # live shadow (never an order), follows each trade
    index_agent.start()                                                # its index agent: MACD + RSI on 5 and 15 minutes, paper only


def main() -> None:
    from .cloud import Session, run_job
    from .secrets import load_env
    import os

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    load_env()
    if not os.environ.get("SUPABASE_URL") or not os.environ.get("SUPABASE_SERVICE_KEY"):
        log.error("SUPABASE_URL and SUPABASE_SERVICE_KEY must be in .env: waiting 10 minutes, then trying again")
        _time.sleep(600)
        return                                                           # systemd starts it again
    s, s_day, last_beat, kept = None, None, 0.0, None
    pulled, waited = False, None
    from .cloud import Supabase
    sb0 = Supabase()
    start_events()                                                     # the bus first: everything below may post
    threading.Thread(target=side_loop, args=(Supabase(), threading.Event()), daemon=True).start()
    threading.Thread(target=rsi60_loop, args=(Supabase(), threading.Event()), daemon=True, name="rsi60").start()
    from . import telegram_bot                                         # Mr. Green's Telegram bot: links users' chats
    telegram_bot.start(Supabase())
    from . import rsi60_live                                           # Groww's streaming feed: the RSI 60 board's newest
    rsi60_live.start()                                                 # candles and every page's live prices
    from . import live_px                                              # those prices on Supabase Realtime, every 2 s
    live_px.start(Supabase(), lambda day: bool(load_state(day).get("closed")))
    from . import index_chain                                          # option premiums for the website's planner, every 5 s
    index_chain.start(Supabase(), lambda day: bool(load_state(day).get("closed")))
    from . import events                                               # after a restart: what was left unfinished
    events.BUS.catch_up()
    cleaned = None
    from . import news                                                 # the News page: feeds every 10 minutes,
    news.start(Supabase())                                             # Claude's morning and evening briefs
    from . import world                                                # global market status: GIFT Nifty, India VIX,
    world.start(Supabase())                                            # FII / DII, the world's markets
    from . import outlook                                              # Claude's view of the next session, twice a day
    outlook.start(Supabase())
    from . import day_levels                                           # the Levels page, before the open and after the close
    from .index_intraday import IndexIntraday
    day_levels.start(Supabase(), IndexIntraday())
    from . import index_delta                                          # futures volume and estimated delta, on rsi60_live's feed
    index_delta.start(Supabase(), IndexIntraday(), lambda day: bool(load_state(day).get("closed")))
    from . import index_chart                                          # the Levels chart: volume by price, open interest by strike
    index_chart.start(Supabase(), IndexIntraday(), lambda day: bool(load_state(day).get("closed")))
    while True:
        now = datetime.now(IST)
        today = now.date().isoformat()
        try:
            if s is None or s_day != today:                             # a fresh session (candles, board) each day
                if s is not None:
                    s.close()
                s, s_day = Session(pull=not pulled), today
                _SESSION["s"] = s
                pulled = True
                log.info("session for %s ready", today)
                # the index board once at each start: after the close nothing else would show a changed rule until morning
                threading.Thread(target=save_index_rsi, args=(sb0, s.market.indices), daemon=True).start()
            if kept != today and now.time() >= time(8, 30):
                log.info("housekeeping: %s old files deleted", housekeep(now=now))
                kept = today
            from . import cleanup                                      # the nightly clean-up, as its settings say
            cs = cleanup.settings()
            if cleaned != today and cs["nightly"] and now.strftime("%H:%M") >= cs["at"] and now.weekday() < 5:
                threading.Thread(target=cleanup.run, args=(Supabase(), now), daemon=True, name="cleanup").start()
                cleaned = today
            st = load_state(today)
            got = due(now, st, plan_on())
            if got and got[0] == "live" and plan_pending(now):
                if waited != today:
                    log.info("waiting for the real-order plan before the first scan after the range")
                    waited = today
                got = None
            if got:
                job, slot = got
                t0 = _time.time()
                log.info("%s (%s) starts", job, slot)
                try:
                    failed, closed = run_job(s, job)
                except Exception:                                        # noqa: BLE001
                    log.exception("%s (%s) failed", job, slot)
                    failed, closed = -1, False
                st = load_state(today)
                st["done"] = sorted(set(st["done"]) | {slot})
                st["closed"] = st.get("closed") or closed
                save_state(st)
                try:
                    s.sb.push_state()                                    # the cloud job can take over from here
                except Exception:                                        # noqa: BLE001
                    log.exception("state not saved to Supabase")
                beat(s.sb, job, failed)
                last_beat = _time.time()
                log.info("%s (%s) done in %ss, %s not saved", job, slot, round(_time.time() - t0), failed)
                if job == "daily":                                       # the board build leaves ~900 MB held on a
                    s.close()                                            # 1 GB droplet: exit, systemd starts a small
                    log.info("exiting after the daily job: a fresh process for tomorrow")   # one (the state is saved)
                    return
                continue
        except Exception:                                                # noqa: BLE001
            log.exception("publisher loop")
        _time.sleep(15)


if __name__ == "__main__":
    main()
    logging.shutdown()
    import os
    os._exit(0)                                   # a leftover worker thread must not keep the old process alive
