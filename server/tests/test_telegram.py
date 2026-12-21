import urllib.error
from datetime import datetime, timedelta, timezone

from aitrader import notify as N
from aitrader import telegram_bot as T

NOW = datetime(2026, 12, 22, 4, 0, tzinfo=timezone.utc)


class FakeDB:
    """telegram_codes and telegram_links as two dicts, answering the PostgREST paths telegram_bot uses."""

    def __init__(self):
        self.codes = {"ABCDEFGHJK12345678": {"user_id": "u1", "created_at": (NOW - timedelta(minutes=3)).isoformat()},
                      "OLDOLDOLDOLDOLDOLD": {"user_id": "u2", "created_at": (NOW - timedelta(minutes=30)).isoformat()}}
        self.links = {"u9": {"chat_id": 555}}

    def __call__(self, method, path, body=None, prefer=""):
        if path.startswith("telegram_codes?code=eq."):
            code = path.split("eq.")[1].split("&")[0]
            if method == "GET":
                return [self.codes[code]] if code in self.codes else []
            self.codes.pop(code, None)
            return None
        if path.startswith("telegram_links?chat_id=eq."):
            chat = int(path.split("eq.")[1])
            self.links = {u: v for u, v in self.links.items() if v["chat_id"] != chat}
            return None
        if path.startswith("telegram_links?on_conflict"):
            self.links[body["user_id"]] = {"chat_id": body["chat_id"]}
            return None
        if path.startswith("telegram_links?select"):
            return [{"chat_id": v["chat_id"]} for v in self.links.values()]
        raise AssertionError(path)


def _msg(text, chat=777, kind="private"):
    return {"chat": {"id": chat, "type": kind}, "from": {"first_name": "Jo"}, "text": text}


def test_a_fresh_code_links_the_chat_once(monkeypatch):
    db = FakeDB()
    monkeypatch.setattr(T, "_db", db)
    monkeypatch.setattr(T, "datetime", type("D", (), {"now": staticmethod(lambda tz=None: NOW),
                                                     "fromisoformat": staticmethod(datetime.fromisoformat)}))
    assert T.handle(_msg("/start ABCDEFGHJK12345678")).startswith("Connected")
    assert db.links["u1"] == {"chat_id": 777} and "ABCDEFGHJK12345678" not in db.codes      # used up
    assert "expired" in T.handle(_msg("/start ABCDEFGHJK12345678"))                          # not twice
    assert "expired" in T.handle(_msg("/start OLDOLDOLDOLDOLDOLD"))                          # 30 minutes: too old
    assert "u2" not in db.links and "OLDOLDOLDOLDOLDOLD" not in db.codes
    assert T.handle(_msg("hello")) == T.HOWTO
    assert T.handle(_msg("/start ABCDEFGHJK12345678", kind="group")) is None                 # private chats only
    T.handle(_msg("/stop"))
    assert "u1" not in db.links


def test_send_goes_to_every_linked_chat_and_drops_a_blocked_one(monkeypatch):
    db = FakeDB()
    db.links["u1"] = {"chat_id": 777}
    monkeypatch.setattr(T, "_db", db)
    monkeypatch.setattr(T, "_LINKS", {"t": 0.0, "v": []})
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "x")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "x")
    monkeypatch.setenv("TELEGRAM_CHAT_ID", "123")
    got = []

    def tg(method, params=None, timeout=15):
        if params["chat_id"] == 555:
            raise urllib.error.HTTPError("u", 403, "blocked", {}, None)
        got.append(params["chat_id"])
        return {"ok": True}
    monkeypatch.setattr(T, "tg", tg)
    assert N.send("Mr. Green 09:25: first top 5", "…") == 2
    assert sorted(got) == [123, 777] and "u9" not in db.links                              # 555 blocked: unlinked


def test_no_channel_sends_nothing(monkeypatch):
    for k in ("TELEGRAM_BOT_TOKEN", "GMAIL_USER", "GMAIL_APP_PASSWORD"):
        monkeypatch.delenv(k, raising=False)
    assert N.channel() is None and N.send("x", "y") == 0
