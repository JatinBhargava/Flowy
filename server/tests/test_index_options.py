"""index_options: which call or put an index signal names."""

from datetime import date, datetime

from aitrader import index_options as O
from aitrader.config import IST

ROWS = [["NIFTY", "2026-12-24", 25300.0, "CE", "NIFTY2612425300CE", 65], ["NIFTY", "2026-12-29", 25300.0, "CE", "NIFTY26DEC25300CE", 65],
        ["NIFTY", "2026-12-29", 25350.0, "CE", "NIFTY26DEC25350CE", 65], ["NIFTY", "2026-12-29", 25350.0, "PE", "NIFTY26DEC25350PE", 65],
        ["NIFTY", "2027-01-05", 25350.0, "PE", "NIFTY2710525350PE", 65], ["BANKNIFTY", "2026-12-29", 62900.0, "PE", "BANKNIFTY26DEC62900PE", 30],
        ["BANKNIFTY", "2026-12-29", 63000.0, "PE", "BANKNIFTY26DEC63000PE", 30]]


def test_buy_a_call_sell_a_put_at_the_money_nearest_expiry():
    o = O.pick("NIFTY 50", "buy", 25338.0, date(2026, 12, 23), ROWS)
    assert (o["kind"], o["strike"], o["expiry"], o["lot"]) == ("CE", 25300.0, "2026-12-24", 65)   # the only strike that expiry lists
    o = O.pick("NIFTY 50", "buy", 25338.0, date(2026, 12, 22), [r for r in ROWS if r[1] != "2026-12-24"])
    assert (o["kind"], o["strike"], o["expiry"]) == ("CE", 25350.0, "2026-12-29")
    o = O.pick("BANK NIFTY", "sell", 62939.35, date(2026, 12, 24), ROWS)
    assert (o["kind"], o["strike"], o["symbol"], o["lot"]) == ("PE", 62900.0, "BANKNIFTY26DEC62900PE", 30)
    assert O.label(o) == "BANKNIFTY 62900 PE · 29 Dec"


def test_on_its_own_expiry_day_the_next_expiry():
    o = O.pick("NIFTY 50", "buy", 25300.0, date(2026, 12, 24), ROWS)
    assert o["expiry"] == "2026-12-29"                                          # 24 Dec expires today: skipped


def test_no_option_for_an_unknown_index_or_without_a_list():
    assert O.pick("NIFTY FIN", "buy", 100, date(2026, 12, 24), ROWS) is None
    assert O.pick("NIFTY 50", "buy", 25300, date(2026, 12, 24), []) is None


class G:
    SEGMENT_FNO = "FNO"

    def __init__(self):
        self.asked = []

    def get_ltp(self, names, segment, timeout):
        self.asked.append(names)
        return {n: 112.5 for n in names}


def test_attach_keeps_the_premium_seen_first_and_updates_now(tmp_path):
    (tmp_path / "index_options-20261224.json").write_text(__import__("json").dumps(ROWS))
    board = {"rows": [{"name": "NIFTY 50", "tf": {"5": {"signals": [
        {"side": "sell", "day": "2026-12-24", "at": "13:30", "price": 25340.0, "today": True},
        {"side": "buy", "day": "2026-12-23", "at": "14:00", "price": 25000.0, "today": False}],
        "crosses": [[3, "sell", "2026-12-24", "13:30", 25340.0, 63.3, None, None],
                    [40, "buy", "2026-12-23", "14:00", 25000.0, 25.0, None, None]]}}}]}
    g = G()
    assert O.attach(board, datetime(2026, 12, 24, 13, 31, tzinfo=IST), g, tmp_path) == 1
    s = board["rows"][0]["tf"]["5"]["signals"]
    assert s[0]["option"]["kind"] == "PE" and s[0]["option"]["premium"] == 112.5 and s[0]["option"]["premium_at"] == "13:31"
    assert "option" not in s[1]                                                  # yesterday's: none
    assert list(board["rows"][0]["tf"]["5"]["options"]) == ["13:30:sell"]        # every cross of today, for own limits
    s[0].pop("option")
    g.get_ltp = lambda names, segment, timeout: {n: 140.0 for n in names}
    O.attach(board, datetime(2026, 12, 24, 13, 40, tzinfo=IST), g, tmp_path)
    o = board["rows"][0]["tf"]["5"]["signals"][0]["option"]
    assert o["premium"] == 112.5 and o["now"] == 140.0 and o["now_at"] == "13:40"
