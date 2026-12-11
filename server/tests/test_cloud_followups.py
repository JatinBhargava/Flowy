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
    a = {"POST /api/scan": {"all": [{"symbol": "M&M"}], "picks": [{"symbol": "M&M"}]},
         "/api/index/intraday": {"orb": [{"symbol": "NIFTY 50"}], "gfs15": []},
         "/api/gfs15/live": {"rows": [{"sym": "TCS"}, {"sym": "NIFTY 50", "is_index": True}]},
         "/api/emascan?" + urlencode(EMA_PRESETS[0]): {"rows": [{"symbol": "INFY"}]}}
    urls = follow_ups("live", a)
    assert urls == ["/api/emascan/chart?sym=M%26M&tf=5",                       # once, though in both lists
                    "/api/index/chart?name=NIFTY+50&tf=5", "/api/index/chart?name=NIFTY+50",
                    "/api/emascan/chart?sym=TCS&tf=15&ma=rma14",
                    "/api/emascan/chart?" + urlencode(EMA_PRESETS[0]) + "&sym=INFY"]
    assert follow_ups("live", {}) == []


def test_results_job_is_separate():
    assert [u for _, u, _ in JOBS["results"]] == ["/api/gfs15/results", "/api/emascan/backtest", "/api/lab/exits",
                                                  "/api/lab/options"]
    assert all(u not in [x for _, x, _ in JOBS["daily"] + JOBS["live"]] for _, u, _ in JOBS["results"])


def test_the_ema_scans_are_off_in_the_live_job():
    from aitrader.cloud import EMA_SCAN
    urls = [u for _, u, _ in JOBS["live"]]
    assert not EMA_SCAN and not any(u.startswith("/api/emascan?") or u == "/api/emascan/journal" for u in urls)
    assert ("RUN", "picks", None) in JOBS["live"]                     # the Watchlist still runs


def test_the_daily_job_reloads_the_final_candles_then_the_rsi_board_before_the_picks():
    steps = [(m, u) for m, u, _ in JOBS["daily"]]
    close, srsi, picks = steps.index(("RUN", "close")), steps.index(("GET", "/api/srsi/live")), steps.index(("RUN", "picks"))
    assert close < srsi < picks                                         # the book settles on the final board
    assert ("GET", "/api/srsi/charts") in steps and ("GET", "/api/movers") in steps
    assert close < steps.index(("GET", "/api/gfs15/live")) < picks               # the Pullback board as well
    assert ("RUN", "close") not in [(m, u) for m, u, _ in JOBS["live"]]  # live runs keep their own refresh


def test_the_live_job_saves_every_breakout_at_any_volume_under_its_own_key():
    from aitrader.cloud import ORB_ANY, snapshot_key
    assert ("POST", "/api/scan", ORB_ANY) in JOBS["live"]
    assert snapshot_key("POST", "/api/scan", ORB_ANY) == "POST /api/scan?min_rvol=0&atr_min=0&atr_max=100"
