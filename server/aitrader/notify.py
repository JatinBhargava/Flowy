"""Messages to the owner's phone (user, 21 Dec 2026: "telegram or gmail connectivity, send only when change in top 5,
any new or old"). Telegram first; Gmail when Telegram isn't set up; nothing (and no error) when neither is.

    Telegram   TELEGRAM_BOT_TOKEN (from @BotFather) and TELEGRAM_CHAT_ID (the owner's chat with that bot) in .env
    Gmail      GMAIL_USER, GMAIL_APP_PASSWORD (a Google app password, not the account password) and NOTIFY_EMAIL (who
               gets it; GMAIL_USER if empty) in .env; sent over smtp.gmail.com:465

Only the publisher sends (the board every 5 minutes); the cloud job has none of these keys, so it never does.
"""
from __future__ import annotations

import json
import logging
import os
import smtplib
import urllib.parse
import urllib.request
from email.message import EmailMessage

log = logging.getLogger("aitrader.notify")


def channel() -> str | None:
    if os.environ.get("TELEGRAM_BOT_TOKEN") and os.environ.get("TELEGRAM_CHAT_ID"):
        return "telegram"
    if os.environ.get("GMAIL_USER") and os.environ.get("GMAIL_APP_PASSWORD"):
        return "gmail"
    return None


def send(subject: str, text: str) -> bool:
    """Send ``text`` (plain, a few lines) by the configured channel. True if it went."""
    ch = channel()
    try:
        if ch == "telegram":
            body = urllib.parse.urlencode({"chat_id": os.environ["TELEGRAM_CHAT_ID"], "text": f"{subject}\n\n{text}",
                                           "disable_web_page_preview": "true"}).encode()
            url = f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}/sendMessage"
            with urllib.request.urlopen(urllib.request.Request(url, data=body), timeout=10) as r:
                return bool(json.loads(r.read()).get("ok"))
        if ch == "gmail":
            user = os.environ["GMAIL_USER"]
            m = EmailMessage()
            m["From"], m["To"], m["Subject"] = user, os.environ.get("NOTIFY_EMAIL") or user, subject
            m.set_content(text)
            with smtplib.SMTP_SSL("smtp.gmail.com", 465, timeout=15) as s:
                s.login(user, os.environ["GMAIL_APP_PASSWORD"])
                s.send_message(m)
            return True
    except Exception as exc:                                           # noqa: BLE001
        # never the token or password in the log: only the kind of failure
        log.warning("notify: %s message not sent (%s)", ch, type(exc).__name__)
    return False
