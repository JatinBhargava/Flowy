"""The day caches are shared by threads (the cloud job's follow-up workers): no half-written reads, damaged files healed."""
import threading
import time

import pandas as pd

from aitrader import scanner


def test_fetch_daily_from_many_threads(tmp_path, monkeypatch):
    monkeypatch.setattr(scanner, "CACHE", tmp_path)

    def slow_batch(symbols, period, interval):
        time.sleep(0.02)                                   # a download: other threads would read meanwhile
        return {s: pd.DataFrame({"close": [1.0, 2.0]}, index=pd.to_datetime(["2026-12-08", "2026-12-09"])) for s in symbols}
    monkeypatch.setattr(scanner, "_batch", slow_batch)
    errors, got = [], []

    def worker(i):
        try:
            got.append(scanner.fetch_daily([f"S{i}", f"S{i + 1}"]))
        except Exception as exc:                          # noqa: BLE001
            errors.append(exc)
    threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert errors == [] and all(len(g) == 2 for g in got)
    assert len(scanner.fetch_daily([f"S{i}" for i in range(9)])) == 9        # everything ended up in the cache


def test_damaged_cache_is_rebuilt(tmp_path, monkeypatch):
    monkeypatch.setattr(scanner, "CACHE", tmp_path)
    monkeypatch.setattr(scanner, "_batch", lambda s, period, interval: {x: pd.DataFrame({"close": [1.0]}, index=pd.to_datetime(["2026-12-09"])) for x in s})
    from datetime import datetime
    from aitrader.config import IST
    (tmp_path / f"daily-{datetime.now(IST):%Y%m%d}.pkl").write_bytes(b"\x80\x04truncated")
    assert list(scanner.fetch_daily(["AAA"])) == ["AAA"]
