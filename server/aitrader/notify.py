"""Mr. Green's messages (user, 21 Dec 2026: "telegram or gmail connectivity, send only when change in top 5, any new or
old"; then: anyone on the site can connect their own Telegram). Telegram to every linked chat; Gmail to the owner only,
when Telegram isn't set up; nothing (and no error) when neither is.

    Telegram   TELEGRAM_BOT_TOKEN (from @BotFather) in .env; the chats: everyone who linked theirs from the website
               (aitrader/telegram_bot.py, table telegram_links), plus TELEGRAM_CHAT_ID if set (the owner's, by hand)
    Gmail      GMAIL_USER, GMAIL_APP_PASSWORD (a Google app password, not the account password) and NOTIFY_EMAIL (who
               gets it; GMAIL_USER if empty) in .env; sent over smtp.gmail.com:465

Only the publisher sends (the board every 5 minutes); the cloud job has none of these keys, so it never does.
"""
from __future__ import annotations

import logging
import os
import smtplib
import urllib.error
from email.message import EmailMessage

log = logging.getLogger("aitrader.notify")


def chats() -> list[int]:
    from .telegram_bot import links
    own = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    out = set(links()) if os.environ.get("SUPABASE_SERVICE_KEY") else set()
    if own.lstrip("-").isdigit():
        out.add(int(own))
    return sorted(out)


def channel() -> str | None:
    if os.environ.get("TELEGRAM_BOT_TOKEN"):
        return "telegram"
    if os.environ.get("GMAIL_USER") and os.environ.get("GMAIL_APP_PASSWORD"):
        return "gmail"
    return None


def owner(subject: str, text: str) -> bool:
    """To the owner alone (TELEGRAM_CHAT_ID, else Gmail): the system's own warnings, never to linked users."""
    own = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    try:
        if os.environ.get("TELEGRAM_BOT_TOKEN") and own.lstrip("-").isdigit():
            from .telegram_bot import tg
            return bool(tg("sendMessage", {"chat_id": int(own), "text": f"{subject}\n\n{text}",
                                           "disable_web_page_preview": "true"}).get("ok"))
        if channel() == "gmail":
            return send(subject, text) > 0
    except Exception as exc:                                           # noqa: BLE001
        log.warning("notify: the owner's message not sent (%s)", type(exc).__name__)
    return False


def send(subject: str, text: str) -> int:
    """Send ``text`` (plain, a few lines) by the configured channel. Returns how many went."""
    ch = channel()
    if ch == "telegram":
        from .telegram_bot import tg, unlink
        sent = 0
        for chat in chats():
            try:
                if tg("sendMessage", {"chat_id": chat, "text": f"{subject}\n\n{text}",
                                      "disable_web_page_preview": "true"}).get("ok"):
                    sent += 1
            except urllib.error.HTTPError as exc:
                if exc.code == 403:                                    # the user blocked the bot: stop sending there
                    try:
                        unlink(chat)
                    except Exception:                                  # noqa: BLE001
                        pass
                log.info("notify: a Telegram message not sent (%s)", exc.code)
            except Exception as exc:                                   # noqa: BLE001
                # never the token in the log: only the kind of failure
                log.warning("notify: a Telegram message not sent (%s)", type(exc).__name__)
        return sent
    if ch == "gmail":
        try:
            user = os.environ["GMAIL_USER"]
            m = EmailMessage()
            m["From"], m["To"], m["Subject"] = user, os.environ.get("NOTIFY_EMAIL") or user, subject
            m.set_content(text)
            with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15) as s:
                s.login(user, os.environ["GMAIL_APP_PASSWORD"])
                s.send_message(m)
            return 1
        except Exception as exc:                                       # noqa: BLE001
            log.warning("notify: email not sent (%s)", type(exc).__name__)
    return 0
