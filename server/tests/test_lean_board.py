from aitrader.scanner_server import BOARD_DIV, lean_board


def test_lean_board_keeps_only_the_best_rsidiv_variant():
    data = {"key": "k", "asof": "2026-12-04", "rows": [
        {"sym": "A", "gfs": {"m": 61}, "rsidiv": {BOARD_DIV: {"state": "signal"}, "w3": {"state": "armed"}, "d5t": {}}},
        {"sym": "B", "rsidiv": {"w7": {}}},
        {"sym": "C"},
    ]}
    out = lean_board(data)
    assert out["rsidiv_variant"] == BOARD_DIV == "w5ot"
    assert out["rows"][0]["rsidiv"] == {BOARD_DIV: {"state": "signal"}} and out["rows"][0]["gfs"] == {"m": 61}
    assert out["rows"][1]["rsidiv"] == {} and out["rows"][2]["rsidiv"] == {}
    assert len(data["rows"][0]["rsidiv"]) == 3            # the server's own board is untouched


def test_movers_ranks_gainers_losers_and_breadth():
    from aitrader.scanner_server import movers
    rows = [{"sym": s, "price": 100, "chg": c, "day": "2026-12-04"} for s, c in [("A", 3.1), ("B", -2.0), ("C", 0.0), ("D", 1.2), ("E", -0.4), ("F", None)]]
    m = movers({"ok": True, "rows": rows}, n=2)
    assert (m["up"], m["down"], m["flat"]) == (2, 2, 1)
    assert [g["sym"] for g in m["gainers"]] == ["A", "D"] and [x["sym"] for x in m["losers"]] == ["B", "E"]
