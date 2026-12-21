"""Mr. Green's Telegram bot: links a signed-in user's Telegram chat (user, 21 Dec 2026: anyone on the site can connect
their own Telegram). Runs in the droplet's publisher only (one listener: Telegram allows one getUpdates at a time).

    LINK     the website makes a one-time code for the user (supabase/telegram.sql: telegram_codes, their own row) and
             opens t.me/<bot>?start=<code>; Telegram sends the bot "/start <code>". A code under CODE_TTL old links that
             chat to the code's user in telegram_links (one chat a user, one user a chat; a newer link replaces an older
             one) and is deleted. Anything else gets a short how-to; the bot reads nothing but these commands.
    STOP     "/stop": that chat's link is removed. The website's Disconnect removes it too.
    SEND     links() lists the linked chats for aitrader/notify.py; a chat that blocked the bot is unlinked.
    BOT      its @username is saved as the snapshot "/api/telegram/bot", for the website's Connect button.

Needs TELEGRAM_BOT_TOKEN, SUPABASE_URL and SUPABASE_SERVICE_KEY in .env. The token is never logged.
"""
from __future__ import annotations

import json
import logging
import os
import re
import threading
import time as _time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

log = logging.getLogger("aitrader.telegram")

CODE_TTL = timedelta(minutes=15)
POLL_S = 25                         # long poll: Telegram holds the request up to this long
OFFSET = Path("runs/telegram_offset.json")
BOT_KEY = "/api/telegram/bot"
CODE_RE = re.compile(r"^/start\s+([A-Za-z0-9]{16,40})\s*$")
_LINKS: dict = {"t": 0.0, "v": []}

HOWTO = ("This is Mr. Green from Flowy. To get his top-5 alerts here, open Flowy, tap the account icon (bottom left) and "
         "choose Connect Telegram. Send /stop to stop them.")


def token() -> str:
    return os.environ.get("TELEGRAM_BOT_TOKEN", "")


def tg(method: str, params: dict | None = None, timeout: float = 15) -> dict:
    """One Bot API call. Raises urllib.error.HTTPError on a refusal (403: the user blocked the bot)."""
    body = urllib.parse.urlencode(params or {}).encode()
    req = urllib.request.Request(f"https://api.telegram.org/bot{token()}/{method}", data=body)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


# ---------------------------------------------------------------- the database (service key)

def _db(method: str, path: str, body=None, prefer: str = "return=representation"):
    url, key = os.environ["SUPABASE_URL"].rstrip("/"), os.environ["SUPABASE_SERVICE_KEY"]
    h = {"apikey": key, "Content-Type": "application/json", "Prefer": prefer}
    if key.startswith("eyJ"):
        h["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(f"{url}/rest/v1/{path}", method=method, headers=h,
                                 data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(req, timeout=15) as r:
        raw = r.read()
    return json.loads(raw) if raw else None


def link(code: str, chat_id: int, name: str, now: datetime | None = None) -> bool:
    """Link ``chat_id`` to the user behind ``code`` if the code is fresh; the code is used up either way."""
    now = now or datetime.now(timezone.utc)
    q = urllib.parse.quote(code)
    rows = _db("GET", f"telegram_codes?code=eq.{q}&select=user_id,created_at") or []
    if not rows:
        return False
    _db("DELETE", f"telegram_codes?code=eq.{q}", prefer="return=minimal")
    made = datetime.fromisoformat(rows[0]["created_at"].replace("Z", "+00:00"))
    if now - made > CODE_TTL:
        return False
    _db("DELETE", f"telegram_links?chat_id=eq.{int(chat_id)}", prefer="return=minimal")      # one user a chat
    _db("POST", "telegram_links?on_conflict=user_id",
        {"user_id": rows[0]["user_id"], "chat_id": int(chat_id), "name": name[:80], "linked_at": now.isoformat()},
        prefer="resolution=merge-duplicates,return=minimal")
    _LINKS["t"] = 0.0
    return True


def unlink(chat_id: int) -> None:
    _db("DELETE", f"telegram_links?chat_id=eq.{int(chat_id)}", prefer="return=minimal")
    _LINKS["t"] = 0.0


def links(max_age: float = 60.0) -> list[int]:
    """Every linked chat (kept a minute)."""
    if _time.time() - _LINKS["t"] > max_age:
        try:
            _LINKS.update(v=[int(r["chat_id"]) for r in _db("GET", "telegram_links?select=chat_id") or []], t=_time.time())
        except Exception as exc:                                       # noqa: BLE001
            log.warning("telegram: links not read (%s)", type(exc).__name__)
    return list(_LINKS["v"])


# ---------------------------------------------------------------- the listener

def handle(msg: dict) -> str | None:
    """The reply to one incoming message (None: no reply)."""
    chat = (msg.get("chat") or {}).get("id")
    text = (msg.get("text") or "").strip()
    if chat is None or (msg.get("chat") or {}).get("type") != "private":
        return None
    who = " ".join(x for x in ((msg.get("from") or {}).get("first_name"), (msg.get("from") or {}).get("username")) if x)
    m = CODE_RE.match(text)
    if m:
        if link(m.group(1), chat, who):
            return ("Connected. Mr. Green will message you here when his top 5 on the RSI 60 board changes (a stock in "
                    "or out), in market hours. Send /stop to stop.")
        return "That link has expired or was already used. Open Flowy and choose Connect Telegram again."
    if text.startswith("/stop"):
        unlink(chat)
        return "Stopped: no more alerts here. Connect again from Flowy any time."
    return HOWTO


def _offset() -> int:
    try:
        return int(json.loads(OFFSET.read_text())["offset"])
    except Exception:                                                  # noqa: BLE001
        return 0


def loop(sb, stop: threading.Event) -> None:
    """Long-poll the bot's messages until ``stop``; save the bot's @username for the website first."""
    try:
        me = tg("getMe").get("result") or {}
        if me.get("username"):
            sb.put(BOT_KEY, {"username": me["username"]})
    except Exception as exc:                                           # noqa: BLE001
        log.warning("telegram: bot not reachable (%s)", type(exc).__name__)
    off = _offset()
    while not stop.is_set():
        try:
            got = tg("getUpdates", {"offset": off, "timeout": POLL_S, "allowed_updates": '["message"]'}, timeout=POLL_S + 10)
            for u in got.get("result") or []:
                off = max(off, int(u["update_id"]) + 1)
                msg = u.get("message")
                if not msg:
                    continue
                try:
                    reply = handle(msg)
                    if reply:
                        tg("sendMessage", {"chat_id": msg["chat"]["id"], "text": reply})
                except Exception as exc:                               # noqa: BLE001
                    log.warning("telegram: a message not handled (%s)", type(exc).__name__)
            OFFSET.parent.mkdir(parents=True, exist_ok=True)
            OFFSET.write_text(json.dumps({"offset": off}))
        except Exception as exc:                                       # noqa: BLE001
            log.info("telegram: poll failed (%s), again in 10 s", type(exc).__name__)
            stop.wait(10)


def start(sb) -> None:
    """Start the listener (the publisher calls this once) if the bot token and the database key are set."""
    if token() and os.environ.get("SUPABASE_URL") and os.environ.get("SUPABASE_SERVICE_KEY"):
        threading.Thread(target=loop, args=(sb, threading.Event()), daemon=True, name="telegram").start()
        log.info("telegram: listening for links")
