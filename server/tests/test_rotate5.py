from aitrader import rotate5 as R


def _bars(path, start="09:15", v=1000):
    h, m = map(int, start.split(":"))
    out = []
    for k, (o, hi, lo, c) in enumerate(path):
        t = h * 60 + m + 5 * k
        out.append({"t": f"{t // 60:02d}:{t % 60:02d}", "o": o, "h": hi, "l": lo, "c": c, "v": v})
    return out


RANGE = [(100, 101, 99, 100)] * 3                                    # 09:15–09:25: range 99–101


def _row(sym, rvol, price=100.0, broke=False):
    return {"symbol": sym, "rvol": rvol, "price": price, "or_high": 101.0, "or_low": 99.0, "atr_rs": 4.0, "atr_pct": 4.0,
            "broke": broke, "or_color": "green"}


def test_weak_loser_swapped_for_a_strong_waiting_stock_winner_kept():
    # A: long from 09:30, then drifts down to -0.6R by 09:45 (weak); B: long, +1.5R by 09:45 (kept); C, D, E: no break
    a = RANGE + [(101, 101.3, 100.9, 101.0), (101.0, 101.0, 100.0, 100.0), (100.0, 100.0, 99.8, 99.9)] + [(99.9, 100.2, 99.7, 100.0)] * 20
    b = RANGE + [(101, 102, 100.9, 101.9), (101.9, 104.3, 101.8, 104.2), (104.2, 104.4, 104.0, 104.3)] + [(104.3, 104.5, 104.1, 104.3)] * 20
    flat = RANGE + [(100, 100.5, 99.5, 100)] * 23
    near = RANGE + [(100.5, 100.9, 100.4, 100.8)] * 3 + [(100.8, 101.2, 100.7, 101.1)] + [(101.1, 101.6, 101.0, 101.5)] * 19
    bars = {"A": _bars(a), "B": _bars(b), "C": _bars(flat), "D": _bars(flat), "E": _bars(flat), "N": _bars(near)}
    checks = {"09:30": [_row("A", 9), _row("B", 8), _row("C", 7), _row("D", 6), _row("E", 5)],
              "09:45": [_row("A", 6, 100.0, True), _row("B", 6, 104.3, True), _row("C", 3), _row("D", 3), _row("E", 3),
                        _row("N", 8, 100.8)]}
    sim = R.simulate(checks, lambda s: bars[s], 200_000, "15:15", final=True)
    assert sim["swaps"] == [{"at": "09:45", "out": "A", "out_score": sim["swaps"][0]["out_score"], "in": "N",
                             "in_score": sim["swaps"][0]["in_score"]}]
    t = {x["sym"]: x for x in sim["trades"]}
    assert t["A"]["why"] == "swapped out" and t["A"]["out_at"] == "09:45" and t["A"]["net"] < 0
    assert t["B"]["since"] == "09:30" and "B" not in [s["out"] for s in sim["swaps"]]        # in profit ≥ 1R: kept
    assert t["N"]["since"] == "09:45" and t["N"]["in_at"] == "09:45" and t["N"]["side"] == "LONG"
    assert all(b["symbol"] != "N" for b in sim["bench"])


def test_no_chasing_and_at_most_three_swaps():
    flat = _bars(RANGE + [(100, 100.5, 99.5, 100)] * 30)
    broken = _bars(RANGE + [(101, 103, 100.9, 102.9)] * 30)
    bars = {s: flat for s in "ABCDE"} | {"X": broken} | {f"W{k}": flat for k in range(9)}
    checks = {"09:30": [_row(s, 3) for s in "ABCDE"]}
    for k, T in enumerate(R.CHECKS[1:]):
        checks[T] = [_row(s, 2.1) for s in "ABCDE"] + [_row("X", 10, 102.9, True), _row(f"W{k}", 8, 100.9)]
    sim = R.simulate(checks, lambda s: bars[s], 200_000, "15:15", final=True)
    assert len(sim["swaps"]) == R.MAX_SWAPS and "X" not in [s["in"] for s in sim["swaps"]]   # a broken stock is never chased
    assert len({s["in"] for s in sim["swaps"]}) == R.MAX_SWAPS
