import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from types import SimpleNamespace

from aitrader import analyze as A


class _Ticker:
    def __init__(self, sym):
        time.sleep(0.001)
        self.calendar = {"Earnings Date": [date(2026, 12, 30)], "Ex-Dividend Date": date(2026, 11, 20)}


def _setup(tmp_path, monkeypatch):
    monkeypatch.setattr(A, "EXTRA", tmp_path)
    monkeypatch.setitem(sys.modules, "yfinance", SimpleNamespace(Ticker=_Ticker))


def test_events_recovers_from_a_damaged_file(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    (tmp_path / "events.json").write_text('{"_day": "2026-12-15", "X": {}}026-11-20"}}')   # as found on the droplet
    assert A._events("TCS") == {"earnings": "2026-12-30", "exdiv": "2026-11-20"}
    assert "TCS" in json.loads((tmp_path / "events.json").read_text())


def test_events_from_many_threads_keep_every_stock(tmp_path, monkeypatch):
    _setup(tmp_path, monkeypatch)
    syms = [f"S{k}" for k in range(200)]
    with ThreadPoolExecutor(8) as ex:
        list(ex.map(A._events, syms))
    assert set(json.loads((tmp_path / "events.json").read_text())) == {"_day", *syms}
    monkeypatch.setattr(_Ticker, "__init__", None)                     # cached now: Yahoo isn't asked again
    assert A._events("S7")["earnings"] == "2026-12-30"
