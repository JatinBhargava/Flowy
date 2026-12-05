from aitrader.scanner_server import BOARD_DIV, lean_board


def test_lean_board_keeps_only_the_best_rsidiv_variant():
    data = {"key": "k", "asof": "2026-12-04", "rows": [
        {"sym": "A", "gfs": {"m": 61}, "rsidiv": {BOARD_DIV: {"state": "signal"}, "w3": {"state": "armed"}, "d5t": {}, "d5ot": {"state": "armed"}}},
        {"sym": "B", "rsidiv": {"w7": {}}},
        {"sym": "C"},
    ]}
    out = lean_board(data)
    assert out["rsidiv_variant"] == BOARD_DIV == "w5ot"
    assert out["rows"][0]["rsidiv"] == {BOARD_DIV: {"state": "signal"}, "d5ot": {"state": "armed"}} and out["rows"][0]["gfs"] == {"m": 61}
    assert out["rows"][1]["rsidiv"] == {} and out["rows"][2]["rsidiv"] == {}
    assert len(data["rows"][0]["rsidiv"]) == 4            # the server's own board is untouched


def test_movers_ranks_gainers_losers_and_breadth():
    from aitrader.scanner_server import movers
    rows = [{"sym": s, "price": 100, "chg": c, "day": "2026-12-04"} for s, c in [("A", 3.1), ("B", -2.0), ("C", 0.0), ("D", 1.2), ("E", -0.4), ("F", None)]]
    m = movers({"ok": True, "rows": rows}, n=2)
    assert (m["up"], m["down"], m["flat"]) == (2, 2, 1)
    assert [g["sym"] for g in m["gainers"]] == ["A", "D"] and [x["sym"] for x in m["losers"]] == ["B", "E"]


def test_trim_detail_keeps_the_last_bars_and_moves_episode_indices():
    from aitrader.scanner_server import trim_detail
    n = 200
    d = {"ok": True, "dates": list(range(n)), "c": list(range(n)), "rsi": list(range(n)),
         "episodes": [{"p1": {"i": 10}, "p2": {"i": 20}, "neck": 1},
                      {"p1": {"i": 150}, "p2": {"i": 170}, "neck": 2, "sig": 180, "trade": {"in": 181, "out": None}}]}
    t = trim_detail(d, n=120)
    assert len(t["c"]) == 120 and t["c"][0] == 80
    assert len(t["episodes"]) == 1
    e = t["episodes"][0]
    assert (e["p1"]["i"], e["p2"]["i"], e["sig"], e["trade"]["in"]) == (70, 90, 100, 101)
