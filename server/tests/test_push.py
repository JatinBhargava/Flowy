import json
import subprocess
from datetime import datetime

import pytest

from aitrader import manual_trades as M
from aitrader import push as P

NOW = datetime(2026, 12, 23, 10, 20)
TOK = "t" * 40


def user(uid="u1", email="a@x", **push):
    return {"id": uid, "email": email, "user_metadata": {"push": {"devices": [{"t": TOK, "lang": "en"}], **push}}}


@pytest.fixture
def phone(monkeypatch, tmp_path):
    """Everyone is ``users``; what would go out is collected instead of sent."""
    sent, users = [], []
    monkeypatch.setattr(P, "STATE", tmp_path / "push.json")
    monkeypatch.setattr(P, "ready", lambda: True)
    monkeypatch.setattr(P, "people", lambda: [c for u in users if (c := P.clean(u))])
    monkeypatch.setattr(P, "post", lambda token, title, body, channel, path, tag: sent.append((title, body, channel, path)) or True)
    monkeypatch.setattr(P, "_dead", set())
    return users, sent


def index(at="10:15", level=25.0, side="buy", day="2026-12-23"):
    c = [0, side, day, at, 25000.0, level, 24900.0, 25200.0, None, None, None, 1, 2, 3]
    return {"ok": True, "low": 30.0, "high": 60.0, "rows": [{"name": "NIFTY 50", "tf": {"15": {"crosses": [c]}, "5": {"crosses": []}}}]}


def test_nothing_unless_asked(phone):
    users, sent = phone
    users += [user(), {"id": "u2", "email": "b@x", "user_metadata": {}}, {"id": "u3", "user_metadata": {"push": "x"}}]
    assert P.index_board(index(), NOW) == 0 and P.stocks_board(board(row("A")), NOW) == 0 and sent == []


def test_index_once_and_only_fresh(phone):
    users, sent = phone
    users.append(user(index=["15"]))
    assert P.index_board(index(), NOW) == 1
    assert P.index_board(index(), NOW) == 0                            # the next board has the same cross
    assert sent[0][0] == "NIFTY 50 · Buy signal · 15 min" and "Stop loss 24,900.00 · Target 25,200.00" in sent[0][1]
    assert P.index_board(index(at="09:45"), NOW) == 0                  # old by now
    assert P.index_board(index(day="2026-12-22"), NOW) == 0
    assert P.index_board(index(at="17:55"), datetime(2026, 12, 23, 18, 0)) == 0


def test_index_uses_the_users_limits_and_timeframes(phone):
    users, sent = phone
    u = user(index=["15"])
    u["user_metadata"]["index_rsi"] = {"low": 20, "high": 70}
    users += [u, user("u2", index=["5"])]
    assert P.index_board(index(level=25.0), NOW) == 0
    assert P.index_board(index(level=65.0, side="sell"), NOW) == 0
    assert P.index_board(index(level=71.0, side="sell"), NOW) == 1


def test_index_with_macd_is_told_once_macd_agrees(phone):
    users, sent = phone
    on, off = user(index=["15"]), user("u2", index=["15"])
    on["user_metadata"]["index_rsi"] = {"low": 30, "high": 60, "macd": True}
    users += [on, off]
    b = index(at="10:00")                                              # the RSI's cross; MACD agreed a candle later
    f = b["rows"][0]["tf"]["15"]
    f["macd"] = []
    assert P.index_board(b, datetime(2026, 12, 23, 10, 5)) == 1 and "MACD" not in sent[0][0]      # only who has it off
    f["macd"] = [[0, "buy", "2026-12-23", "10:15", 25010.0, 25.0, 24900.0, 25230.0, None, None, None, 1, 2, 3, None, None, "2026-12-23", "10:00"]]
    assert P.index_board(b, NOW) == 1
    assert sent[1][0] == "NIFTY 50 · Buy signal · RSI limits + MACD · 15 min" and "25,010.00" in sent[1][1] and "10:15" in sent[1][1]
    assert P.index_board(b, NOW) == 0


def test_index_limits_are_told_when_confirmed_not_while_they_wait(phone):
    users, sent = phone
    users.append(user(index=["15"]))
    def board(state, state_at):
        b = index(at="09:45")
        b["rows"][0]["tf"]["15"]["crosses"][0] += [None, None, None, None, state, "2026-12-23", state_at, None, 2.4]
        return b
    assert P.index_board(board("waiting", "10:15"), NOW) == P.index_board(board("cancelled", "10:15"), NOW) == 0
    assert P.index_board(board("confirmed", "10:15"), NOW) == 1 and P.index_board(board("confirmed", "10:15"), NOW) == 0
    assert sent[0][1].endswith("Confirmed on the 10:00–10:15 candle")


def ema(at="10:15", tf="15", side="buy", day="2026-12-23", state="confirmed", state_at=None, **kw):
    s = {"side": side, "day": day, "at": at, "today": True, "price": 25000.0, "sl": 24900.0, "target": 25200.0,
         "state": state, "state_at": state_at or at, "state_day": "2026-12-23", **kw}
    return {"ok": True, "rows": [{"name": "NIFTY 50", "tf": {tf: {"signals": [s]}}}]}


def test_ema_only_to_who_asked_once_and_fresh(phone):
    users, sent = phone
    users += [user(index=["5", "15", "30"]), user("u2", ema=["5"])]     # the RSI switch, and another timeframe
    assert P.ema_board(ema(), NOW) == 0
    users.append(user("u3", ema=["15"]))
    assert P.ema_board(ema(), NOW) == 1 and P.ema_board(ema(), NOW) == 0
    title, body, channel, path = sent[0]
    assert title == "NIFTY 50 · Buy signal · EMA + RSI · 15 min" and (channel, path) == ("index", "/indexes?rule=ema&tf=15")
    assert body == "Entry 25,000.00 · Stop loss 24,900.00 · Target 25,200.00 · 10:00–10:15\nConfirmed on the 10:00–10:15 candle"
    assert P.ema_board(ema(at="09:45"), NOW) == 0 and P.ema_board(ema(day="2026-12-22"), NOW) == 0
    assert P.ema_board(ema(at="17:55"), datetime(2026, 12, 23, 18, 0)) == 0


def test_ema_is_told_when_confirmed_not_while_it_waits(phone):
    users, sent = phone
    users.append(user(index=["15"], ema=["15", "x", 5]))
    assert P.index_board(index(), NOW) == 1 and P.ema_board(ema(state="waiting"), NOW) == 0 and P.ema_board(ema(state="cancelled"), NOW) == 0
    assert P.ema_board(ema(at="09:30", state_at="10:15"), NOW) == 1    # the signal is old, its confirmation is not
    assert "09:15–09:30" in sent[-1][1] and "Confirmed on the 10:00–10:15 candle" in sent[-1][1]
    assert P.ema_board(ema(sl=None, target=None), NOW) == 1 and "Stop loss" not in sent[-1][1]


def test_ema_reads_the_real_board(phone):
    from aitrader import index_ema as E
    from tests.test_index_ema import _walk
    users, sent = phone
    users.append(user(ema=["5", "15", "30"]))
    d, told = _walk(4), 0
    for m in range(9 * 60 + 20, 15 * 60 + 35, 5):
        now = datetime(2026, 12, 23, m // 60, m % 60, 20)
        told += P.ema_board(E.board({"NIFTY 50": d}, now), now)
    last = E.board({"NIFTY 50": d}, datetime(2026, 12, 23, 15, 31))["rows"][0]["tf"]
    assert told == len(sent) == sum(s["today"] and s["state"] == "confirmed" for f in last.values() for s in f["signals"]) > 0


def test_macd_rsi_reads_the_real_board_and_only_for_who_asked(phone):
    from aitrader import index_macd as M
    from tests.test_index_ema import _walk
    users, sent = phone
    users.append(user(macdrsi=["5", "15", "30", "x"]))
    d, told = _walk(4), 0
    for m in range(9 * 60 + 20, 15 * 60 + 35, 5):
        now = datetime(2026, 12, 23, m // 60, m % 60, 20)
        b = M.board({"NIFTY 50": d}, now)
        told += P.macd_board(b, now)
        assert P.macd_board(b, now) == 0                               # each once
    last = M.board({"NIFTY 50": d}, datetime(2026, 12, 23, 15, 31))["rows"][0]["tf"]
    assert told == len(sent) == sum(s["today"] and s["state"] == "confirmed" for f in last.values() for s in f["signals"]) > 0
    assert all("· MACD + RSI ·" in t[0] and "Entry" in t[1] for t in sent)
    users[:] = [user(index=["5"], ema=["5"])]
    b = M.board({"NIFTY 50": d}, datetime(2026, 12, 23, 15, 31))
    assert P.macd_board(b, datetime(2026, 12, 23, 15, 31)) == 0


def row(sym, target=102.0, since="10:15", **kw):
    return {"sym": sym, "all": True, "entry": 100.0, "sl": 99.0, "target": target, "since": since, "hit": None, **kw}


def board(*rows, session="2026-12-23"):
    return {"ok": True, "session": session, "rows": list(rows)}


def test_stocks_first_look_is_silent_then_each_new_one_once(phone):
    users, sent = phone
    users.append(user(stocks={"r5": "60", "min": 1.5, "unit": "pct"}))
    assert P.stocks_board(board(row("A")), NOW) == 0                   # there already when it was turned on
    b = board(row("A"), row("B"), row("C", target=101.0))              # C: 1 %, under the filter
    assert P.stocks_board(b, NOW) == 1 and sent[0][0] == "B · New signal"
    assert P.stocks_board(b, NOW) == 0
    assert P.stocks_board(board(row("A")), NOW) == 0 and P.stocks_board(b, NOW) == 0   # B gone and back: once a day


def test_stocks_several_make_one_message_and_a_new_day_starts_over(phone):
    users, sent = phone
    users.append(user(stocks={"r5": "60", "min": 0, "unit": "pct"}))
    P.stocks_board(board(row("A")), NOW)
    assert P.stocks_board(board(row("A"), row("B"), row("C")), NOW) == 1
    assert sent[0][:2] == ("2 new signals", "B, C")
    day2 = datetime(2026, 12, 24, 9, 21)
    assert P.stocks_board(board(row("A", since="09:20"), session="2026-12-24"), day2) == 1


def test_stocks_filter_level_unit_and_change(phone):
    users, sent = phone
    f = {"r5": "55", "min": 3, "unit": "rs"}
    users.append(user(stocks=f))
    P.stocks_board(board(), NOW)
    only60 = row("A", target=110.0)
    at55 = {**row("B", target=100.5), "all": False, "r5_55": {k: v for k, v in row("B", target=104.0).items() if k != "sym"}}
    assert P.stocks_board(board(only60, at55), NOW) == 1 and sent[0][0].startswith("B")
    f["min"] = 1                                                       # another filter: starts silent again
    assert P.stocks_board(board(at55), NOW) == 0


def test_stocks_not_old_not_finished_not_yesterdays_board(phone):
    users, sent = phone
    users.append(user(stocks={"r5": "60", "min": 0, "unit": "pct"}))
    P.stocks_board(board(), NOW)
    assert P.stocks_board(board(row("A", since="09:30"), row("B", hit="target")), NOW) == 0
    assert P.stocks_board(board(row("C"), session="2026-12-22"), NOW) == 0


def test_one_bad_account_does_not_stop_the_others():
    for bad in ({"devices": "x"}, {"devices": [None, {"t": 5}]}, {"devices": [{"t": TOK}], "index": 3, "stocks": {"r5": "60", "min": "a"}, "orders": "yes"}):
        got = P.clean({"id": "u", "email": None, "user_metadata": {"push": bad, "index_rsi": [1]}})
        assert got is None or (got["index"] == [] and got["orders"] is False and got["stocks"]["min"] == 0)


def trade(**kw):
    return {"id": "M01", "sym": "TCS", "status": "waiting", "filled": 10, "fill": 100.0, "sl_now": 99.0, "target": 102.0, **kw}


def test_orders_go_to_the_owner_only(phone, monkeypatch):
    users, sent = phone
    monkeypatch.setenv("OWNER_EMAILS", "own@x")
    users += [user("u1", "own@x", orders=True), user("u2", "other@x", orders=True)]
    P._orders([(trade(status="open"), ("waiting", False)), (trade(status="closed", why="target", exit=102.0, pnl=20.0), ("open", False)),
               (trade(status="closed", why="SL", exit=99.0, pnl=-10.0), ("open", False)), (trade(status="open", unprotected=True), ("open", False))])
    assert [s[0] for s in sent] == ["TCS · Bought", "TCS · Target hit", "TCS · Stop loss hit", "TCS · No stop loss! Check Groww now"]
    assert sent[1][1] == "102.00 · +₹20" and sent[2][1] == "99.00 · −₹10"


def test_orders_only_when_something_changed(monkeypatch):
    monkeypatch.setattr(P, "ready", lambda: True)
    monkeypatch.setattr(P, "_orders", lambda ch: (_ for _ in ()).throw(AssertionError("sent")))
    P.orders({"M01": ("waiting", False)}, [trade()])
    P.orders({"M01": ("waiting", False)}, [trade(status="cancelled")])  # by the owner's own tap


def test_a_failure_never_reaches_the_order_code(monkeypatch):
    monkeypatch.setattr(P, "order_text", lambda *a: 1 / 0)
    P.orders({"M01": ("waiting", False)}, [trade(status="open")])
    monkeypatch.setattr(P, "people", lambda: 1 / 0)
    P._orders([])
    P.quietly(P.index_board, None, NOW)
    assert M.push is P


def test_login_is_signed_and_checks_out(tmp_path):
    pem = subprocess.run(["openssl", "genrsa", "2048"], capture_output=True, check=True).stdout
    (tmp_path / "k.pem").write_bytes(pem)
    subprocess.run(["openssl", "rsa", "-in", tmp_path / "k.pem", "-pubout", "-out", tmp_path / "p.pem"], check=True, capture_output=True)
    head, body, sig = P.signed({"client_email": "a@b", "token_uri": "https://t", "private_key": pem.decode()}, 1000).split(".")
    pad = lambda s: P.base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))  # noqa: E731
    assert json.loads(pad(body))["exp"] == 4600
    (tmp_path / "s").write_bytes(pad(sig))
    (tmp_path / "m").write_text(f"{head}.{body}")
    ok = subprocess.run(["openssl", "dgst", "-sha256", "-verify", tmp_path / "p.pem", "-signature", tmp_path / "s", tmp_path / "m"], capture_output=True)
    assert ok.returncode == 0
