from aitrader.parallel import pmap, workers


def _sq(x):
    return x * x


def test_workers_setting(monkeypatch):
    monkeypatch.delenv("AITRADER_WORKERS", raising=False)
    assert workers() == 6
    monkeypatch.setenv("AITRADER_WORKERS", "2")
    assert workers() == 2
    monkeypatch.setenv("AITRADER_WORKERS", "0")
    assert workers() == 1
    monkeypatch.setenv("AITRADER_WORKERS", "x")
    assert workers() == 6
    assert workers(3) == 3


def test_same_result_with_and_without_processes():
    xs = list(range(20))
    assert pmap(_sq, xs, 1) == pmap(_sq, xs, 2) == [x * x for x in xs]
