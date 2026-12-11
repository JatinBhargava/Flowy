"""The website looks saved answers up by the exact address a page asks for (production/src/lib/cloud.ts snapshotKey)."""
from urllib.parse import urlencode

from aitrader.cloud import EMA_PRESETS, JOBS, follow_ups, qs


def test_qs_matches_the_browser():
    # what new URL(...).searchParams.toString() gives for the same values
    assert qs({"sym": "M&M", "tf": 5}) == "sym=M%26M&tf=5"
    assert qs({"name": "NIFTY 50"}) == "name=NIFTY+50"
    assert qs({"sym": "BAJAJ-AUTO", "t": "d"}) == "sym=BAJAJ-AUTO&t=d"
    for p in EMA_PRESETS:                                    # the saved EMA answers use urlencode: same text
        assert urlencode(p) == qs(p)


def test_live_follow_ups_cover_what_a_click_opens():
    a = {"POST /api/scan": {"all": [{"symbol": "M&M"}], "picks": [{"symbol": "M&M"}]},   # no ORB chart files any more
         "/api/index/intraday": {"orb": [{"symbol": "NIFTY 50"}], "gfs15": []},
         "/api/gfs15/live": {"rows": [{"sym": "TCS"}, {"sym": "NIFTY 50", "is_index": True}]},
         "/api/emascan?" + urlencode(EMA_PRESETS[0]): {"rows": [{"symbol": "INFY"}]}}
    urls = follow_ups("live", a)
    assert urls == ["/api/index/chart?name=NIFTY+50&tf=5", "/api/index/chart?name=NIFTY+50",
                    "/api/emascan/chart?sym=TCS&tf=15&ma=rma14",
                    "/api/emascan/chart?" + urlencode(EMA_PRESETS[0]) + "&sym=INFY"]
    assert follow_ups("live", {}) == []


def test_results_job_is_separate():
    assert [u for _, u, _ in JOBS["results"]] == ["/api/gfs15/results", "/api/emascan/backtest", "/api/lab/exits",
                                                  "/api/lab/options"]
    assert all(u not in [x for _, x, _ in JOBS["daily"] + JOBS["live"]] for _, u, _ in JOBS["results"])


def test_the_ema_scans_follow_their_switch_in_the_live_job():
    from aitrader.cloud import EMA_SCAN
    urls = [u for _, u, _ in JOBS["live"]]
    ema = [u for u in urls if u.startswith("/api/emascan?") or u == "/api/emascan/journal"]
    assert len(ema) == (len(EMA_PRESETS) + 1 if EMA_SCAN else 0)
    assert ("RUN", "picks", None) in JOBS["live"]                     # the Watchlist runs either way


def test_the_daily_job_reloads_the_final_candles_then_the_rsi_board_before_the_picks():
    steps = [(m, u) for m, u, _ in JOBS["daily"]]
    close, srsi, picks = steps.index(("RUN", "close")), steps.index(("GET", "/api/srsi/live")), steps.index(("RUN", "picks"))
    assert close < srsi < picks                                         # the book settles on the final board
    assert ("GET", "/api/srsi/charts") in steps and ("GET", "/api/movers") in steps
    assert close < steps.index(("GET", "/api/gfs15/live")) < picks               # the Pullback board as well
    assert ("RUN", "close") not in [(m, u) for m, u, _ in JOBS["live"]]  # live runs keep their own refresh


def test_the_live_job_saves_one_scan_of_every_stock_under_its_own_key():
    from aitrader.cloud import ORB_ANY, snapshot_key
    assert [b for m, u, b in JOBS["live"] if u == "/api/scan"] == [ORB_ANY]     # the page filters it itself
    assert snapshot_key("POST", "/api/scan", ORB_ANY) == "POST /api/scan?min_rvol=0&atr_min=0&atr_max=100"


def test_the_daily_job_archives_the_days_scan_and_keeps_60_trading_days():
    import aitrader.cloud as C
    steps = [(m, u) for m, u, _ in JOBS["daily"]]
    assert steps.index(("RUN", "close")) < steps.index(("RUN", "archive")) < steps.index(("RUN", "picks"))

    class SB:
        def __init__(self):
            self.saved, self.gone = {}, []
            self.old = [C.ARCHIVE_PREFIX + d for d in ("2026-08-01", "2026-09-17", "2026-09-18", "2026-12-10")]

        def put(self, k, v):
            self.saved[k] = v

        def keys(self, prefix):
            return [k for k in self.old + list(self.saved) if k.startswith(prefix)]

        def delete(self, k):
            self.gone.append(k)

    scan = {"picks": [], "info": {"day": "2026-12-11", "with_data": 218}}
    orig = C._ask
    C._ask = lambda port, method, url, body, timeout: (200, scan)
    try:
        sb = SB()
        assert C.archive_day(sb, 0, 5) == "2026-12-11"
    finally:
        C._ask = orig
    assert sb.saved[C.ARCHIVE_PREFIX + "2026-12-11"] is scan and sb.saved["POST /api/scan?min_rvol=0&atr_min=0&atr_max=100"] is scan
    assert sb.gone == [C.ARCHIVE_PREFIX + "2026-08-01", C.ARCHIVE_PREFIX + "2026-09-17"]   # 84 calendar days back: 2026-09-18
