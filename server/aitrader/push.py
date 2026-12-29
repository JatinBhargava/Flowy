"""Notifications on the phone, from the Panda app (user, 23 Dec 2026: index signals, own orders, and "in momentum also
giving option to opt-in for notification on current filter applied"). Every kind is off until its user turns it on.

    WHO      each user's choice is kept with their account (Supabase Auth user_metadata "push", written by the app):
             {"devices": [{"t": FCM token, "lang": "en" | "hi" | "hinglish"}], "index": ["15", ...] timeframes or null,
              "ema": the same for the EMA + RSI signals, "macdrsi": for the MACD + RSI signals,
              "stocks": {"r5": "60" | "55" | "50", "min": 1.5, "unit": "pct" | "rs"} or null, "orders": true | false,
              "orb": {"range": "09:30" | "09:45", "volume": 0 | 2 | 3 | 5, "sides": "mixed" | "long" | "short", "max_stop": 0-3,
              "trend": true | false} or null}
    INDEX    a cross that has just finished, at the user's own limits (user_metadata "index_rsi"); publisher
    EMA      an EMA + RSI signal that has just been confirmed (index_ema.py; user, 27 Dec 2026: "also add notification for
             ema+rsi"); publisher
    MACD     a MACD + RSI signal whose candle has just finished (index_macd.py; 29 Dec 2026); publisher
    STOCKS   a stock that newly passes the user's filter on the RSI 60 board, once a stock a day; publisher
    BREAKOUTS a stock that leaves its range while it passes the user's Breakouts filter: orb_alerts.py; publisher
    ORDERS   the owner's own trades (aitrader/manual_trades.py): filled, closed, failed, without a stop loss. Only to a
             sign-in in OWNER_EMAILS, whatever the account says; order service
    SEND     Firebase Cloud Messaging. Its key file (FCM_KEY_FILE, default ~/.flowy/fcm.json) is on the droplet only;
             without it nothing is sent and nothing fails. openssl signs the login, so no package is needed.

Notifications never place, change or cancel an order, and a failure here never reaches the code that calls it. Tokens and
keys are never logged.
"""
from __future__ import annotations

import base64
import json
import logging
import os
import subprocess
import tempfile
import threading
import time as _time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

from .config import IST

log = logging.getLogger("aitrader.push")

STATE = Path("runs/push_state.json")
FRESH_MIN = 12                          # an index candle that finished longer ago is old news (a restart, a late board)
STOCK_FRESH_MIN = 20
OPEN, SHUT = "09:15", "15:35"
TFS = ("5", "15", "30", "240", "1440")   # the index timeframes, in minutes
MAX_DEVICES = 5
SCOPE = "https://www.googleapis.com/auth/firebase.messaging"

_lock = threading.Lock()
_access: dict = {"until": 0.0, "v": ""}
_people: dict = {"t": 0.0, "v": []}
_dead: set[str] = set()                 # tokens Google says are gone (app removed): not tried again

TEXT = {
    "buy": {"en": "Buy signal", "hi": "खरीद का सिग्नल", "hinglish": "Buy signal"},
    "sell": {"en": "Sell signal", "hi": "बिक्री का सिग्नल", "hinglish": "Sell signal"},
    "stock1": {"en": "New signal", "hi": "नया सिग्नल", "hinglish": "Naya signal"},
    "stocks": {"en": "{n} new signals", "hi": "{n} नए सिग्नल", "hinglish": "{n} naye signal"},
    "orb_buy": {"en": "Buy breakout", "hi": "खरीद का ब्रेकआउट", "hinglish": "Buy breakout"},
    "orb_sell": {"en": "Sell breakout", "hi": "बिक्री का ब्रेकआउट", "hinglish": "Sell breakout"},
    "hours": {"en": "{n} hr", "hi": "{n} घंटे", "hinglish": "{n} ghante"},
    "day": {"en": "1 day", "hi": "1 दिन", "hinglish": "1 din"},
    "mins": {"en": "{n} min", "hi": "{n} min", "hinglish": "{n} min"},
    "orbs": {"en": "{n} new breakouts", "hi": "{n} नए ब्रेकआउट", "hinglish": "{n} naye breakout"},
    "entry": {"en": "Entry", "hi": "एंट्री", "hinglish": "Entry"},
    "option": {"en": "Option: buy {o}", "hi": "ऑप्शन: {o} खरीदें", "hinglish": "Option: {o} kharido"},
    "sl": {"en": "Stop loss", "hi": "स्टॉप लॉस", "hinglish": "Stop loss"},
    "target": {"en": "Target", "hi": "टारगेट", "hinglish": "Target"},
    "confirmed": {"en": "Confirmed on the {c} candle", "hi": "{c} की कैंडल पर पक्का हुआ", "hinglish": "{c} ki candle par confirm hua"},
    "filled": {"en": "Bought", "hi": "खरीदा गया", "hinglish": "Khareeda gaya"},
    "hit_target": {"en": "Target hit", "hi": "टारगेट पूरा", "hinglish": "Target hit"},
    "hit_sl": {"en": "Stop loss hit", "hi": "स्टॉप लॉस लगा", "hinglish": "Stop loss laga"},
    "closed": {"en": "Sold", "hi": "बेचा गया", "hinglish": "Becha gaya"},
    "failed": {"en": "Order did not go through", "hi": "ऑर्डर पूरा नहीं हुआ", "hinglish": "Order poora nahi hua"},
    "bare": {"en": "No stop loss! Check Groww now", "hi": "स्टॉप लॉस नहीं है! अभी Groww देखें",
             "hinglish": "Stop loss nahi hai! Abhi Groww dekhein"},
}


def say(key: str, lang: str, **kw) -> str:
    t = TEXT[key]
    return t.get(lang, t["en"]).format(**kw)


# ---------------------------------------------------------------- Google

def key_file() -> Path:
    return Path(os.environ.get("FCM_KEY_FILE") or Path.home() / ".flowy/fcm.json")


def ready() -> bool:
    return key_file().is_file() and bool(os.environ.get("SUPABASE_SERVICE_KEY"))


def _b64(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def signed(key: dict, now: float) -> str:
    """The signed login (RS256). The private key goes to openssl through its input, never to a file or an argument."""
    head = _b64(json.dumps({"alg": "RS256", "typ": "JWT"}).encode())
    body = _b64(json.dumps({"iss": key["client_email"], "scope": SCOPE, "aud": key["token_uri"],
                            "iat": int(now), "exp": int(now) + 3600}).encode())
    with tempfile.NamedTemporaryFile() as f:
        f.write(f"{head}.{body}".encode())
        f.flush()
        sig = subprocess.run(["openssl", "dgst", "-sha256", "-sign", "/dev/stdin", f.name], input=key["private_key"].encode(),
                             capture_output=True, check=True, timeout=10).stdout
    return f"{head}.{body}.{_b64(sig)}"


def access(key: dict) -> str:
    now = _time.time()
    if now > _access["until"]:
        body = urllib.parse.urlencode({"grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                                       "assertion": signed(key, now)}).encode()
        with urllib.request.urlopen(urllib.request.Request(key["token_uri"], data=body), timeout=15) as r:
            got = json.loads(r.read())
        _access.update(v=got["access_token"], until=now + int(got.get("expires_in", 3600)) - 300)
    return _access["v"]


def post(token: str, title: str, body: str, channel: str, path: str, tag: str) -> bool:
    """One notification to one phone. ``path``: the page a tap opens. A later one with the same tag replaces it."""
    key = json.loads(key_file().read_text())
    msg = {"message": {"token": token, "notification": {"title": title, "body": body}, "data": {"path": path},
                       "android": {"priority": "high", "ttl": "900s",
                                   "notification": {"channel_id": channel, "tag": tag, "visibility": "PRIVATE"}}}}
    req = urllib.request.Request(f"https://fcm.googleapis.com/v1/projects/{key['project_id']}/messages:send",
                                 data=json.dumps(msg).encode(),
                                 headers={"Authorization": f"Bearer {access(key)}", "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15):
            return True
    except urllib.error.HTTPError as exc:
        if exc.code == 404:                                            # the app was removed from that phone
            _dead.add(token)
        elif exc.code == 401:
            _access["until"] = 0.0
        log.info("push: one not sent (%s)", exc.code)
    except Exception as exc:                                           # noqa: BLE001
        log.info("push: one not sent (%s)", type(exc).__name__)
    return False


# ---------------------------------------------------------------- who wants what

def clean(user: dict) -> dict | None:
    """What one account asked for, checked: the account's own fields can hold anything. None: nothing to send."""
    meta = user.get("user_metadata") or {}
    p = meta.get("push")
    if not isinstance(p, dict):
        return None
    devices = [{"t": d["t"], "lang": d.get("lang") if d.get("lang") in ("en", "hi", "hinglish") else "en"}
               for d in (p.get("devices") if isinstance(p.get("devices"), list) else [])
               if isinstance(d, dict) and isinstance(d.get("t"), str) and 20 < len(d["t"]) < 500][-MAX_DEVICES:]
    if not devices:
        return None
    tfs = lambda k: [t for t in p[k] if t in TFS] if isinstance(p.get(k), list) else []  # noqa: E731
    s, stocks = p.get("stocks"), None
    if isinstance(s, dict) and s.get("r5") in ("60", "55", "50"):
        least = s.get("min")
        stocks = {"r5": s["r5"], "unit": "rs" if s.get("unit") == "rs" else "pct",
                  "min": float(least) if isinstance(least, (int, float)) and not isinstance(least, bool) and least > 0 else 0.0}
    o, orb = p.get("orb"), None
    if isinstance(o, dict) and o.get("range") in ("09:30", "09:45"):
        pick = lambda k, known, other: o[k] if type(o.get(k)) in (int, str) and o[k] in known else other  # noqa: E731
        orb = {"range": o["range"], "volume": pick("volume", (0, 2, 3, 5), 2), "sides": pick("sides", ("mixed", "long", "short"), "mixed"),
               "max_stop": pick("max_stop", (0, 1, 2, 3), 0), "trend": o.get("trend") is True}
    lv = meta.get("index_rsi")
    lv = lv if isinstance(lv, dict) else {}
    num = lambda k: float(lv[k]) if isinstance(lv.get(k), (int, float)) and not isinstance(lv.get(k), bool) else None  # noqa: E731
    return {"id": str(user.get("id")), "email": (user.get("email") or "").lower(), "devices": devices,
            "index": tfs("index"), "ema": tfs("ema"), "macdrsi": tfs("macdrsi"), "macd": lv.get("macd") is True,
            "low": num("low"), "high": num("high"), "stocks": stocks, "orb": orb, "orders": p.get("orders") is True}


def people(max_age: float = 60.0) -> list[dict]:
    """Everyone with a phone to notify (kept a minute)."""
    if _time.time() - _people["t"] > max_age:
        url, key = os.environ["SUPABASE_URL"].rstrip("/"), os.environ["SUPABASE_SERVICE_KEY"]
        h = {"apikey": key, **({"Authorization": f"Bearer {key}"} if key.startswith("eyJ") else {})}
        out, page = [], 1
        while True:
            req = urllib.request.Request(f"{url}/auth/v1/admin/users?page={page}&per_page=200", headers=h)
            with urllib.request.urlopen(req, timeout=15) as r:
                got = json.loads(r.read()).get("users") or []
            out += [c for u in got if (c := clean(u))]
            if len(got) < 200:
                break
            page += 1
        _people.update(v=out, t=_time.time())
    return list(_people["v"])


_DELIVERED: list[dict] = []          # what went to whom, for table alert_deliveries (the publisher sends them on)
_dlock = threading.Lock()


def _tell(who: dict, make, channel: str, path: str, tag: str) -> int:
    """``make(lang)`` → (title, text), to each of the user's phones. What went is noted for alert_deliveries."""
    n = sum(post(d["t"], *make(d["lang"]), channel, path, tag) for d in who["devices"] if d["t"] not in _dead)
    if n:
        with _dlock:
            _DELIVERED.append({"event_id": f"{channel}:{tag}", "user_id": who.get("id"), "channel": "push",
                               "sent_at": datetime.now(IST).isoformat(timespec="seconds")})
    return n


def take_delivered() -> list[dict]:
    """The deliveries noted since the last call (the publisher writes them to alert_deliveries)."""
    with _dlock:
        out = _DELIVERED[:]
        _DELIVERED.clear()
    return out


def _load() -> dict:
    try:
        return json.loads(STATE.read_text())
    except (OSError, ValueError):
        return {}


def _save(st: dict) -> None:
    STATE.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE.with_suffix(".tmp")
    tmp.write_text(json.dumps(st))
    tmp.replace(STATE)


def _ago(now: datetime, at: str) -> float:
    """Minutes since "HH:MM" today."""
    h, m = at.split(":")[:2]
    return (now.hour - int(h)) * 60 + now.minute - int(m)


def _market(now: datetime) -> bool:
    return now.weekday() < 5 and OPEN <= now.strftime("%H:%M") <= SHUT


# ---------------------------------------------------------------- index signals

def index_new(board: dict, who: dict, now: datetime) -> list[dict]:
    """The crosses that have just finished on the timeframes this user follows, at their own limits; with MACD on, once it agrees
    (index_rsi.agree())."""
    low = who["low"] if who["low"] is not None else board["low"]
    high = who["high"] if who["high"] is not None else board["high"]
    out = []
    for row in board.get("rows") or []:
        for tf in who["index"]:
            f = row["tf"].get(tf) or {}
            macd = who["macd"] and "macd" in f
            for c in (f.get("macd" if macd else "crosses") or [])[:3]:
                _, side, day, at, price, level, sl, target = c[:8]
                state, sday, sat = c[18:21] or ("confirmed", day, at)         # one that waits or was cancelled is not told
                if state == "confirmed" and sday == now.date().isoformat() and 0 <= _ago(now, sat) <= FRESH_MIN and (level < low if side == "buy" else level > high):
                    opt = (f.get("options") or {}).get(f"{at}:{side}")                                      # index_options.py
                    out.append({"name": row["name"], "tf": tf, "side": side, "at": at, "price": price, "sl": sl, "target": target,
                                "option": opt, "macd": macd, "day": day, **({} if macd else {"state_at": sat, "state_day": sday})})
    return out


def frame_name(tf: str, lang: str) -> str:
    return say("day", lang) if tf == "1440" else say("hours", lang, n=int(tf) // 60) if int(tf) >= 60 else say("mins", lang, n=tf)


def index_text(x: dict, lang: str) -> tuple[str, str]:
    parts = [f"{say('entry', lang)} {x['price']:,.2f}"]
    if x["sl"] is not None and x["target"] is not None:
        parts += [f"{say('sl', lang)} {x['sl']:,.2f}", f"{say('target', lang)} {x['target']:,.2f}"]
    from .index_options import label
    o = label(x.get("option"))
    return (f"{x['name']} · {say(x['side'], lang)}{' · RSI limits + MACD' if x.get('macd') else ''} · {frame_name(x['tf'], lang)}",
            " · ".join(parts) + f" · {x['at']}" + (f"\n{say('option', lang, o=o)}" if o else ""))


def _confirmed(text: str, x: dict, lang: str) -> str:
    """With the candle that confirmed it, when that was a later one than its cross."""
    late = x.get("state_at") and (x["state_at"], x["state_day"]) != (x["at"], x["day"])
    return f"{text}\n{say('confirmed', lang, c=_candle(x['state_at'], x['tf'], x['state_day']))}" if late else text


def limits_text(x: dict, lang: str) -> tuple[str, str]:
    head, text = index_text(x, lang)
    return head, _confirmed(text, x, lang)


def _signals(board: dict, now: datetime, kind: str, find, text, path, tag) -> int:
    """``find``'s signals of ``board`` to everyone who wants them, each once. ``kind``: what they are noted under in STATE."""
    now = now.replace(tzinfo=None)
    if not ready() or not board.get("ok") or not _market(now):
        return 0
    n = 0
    with _lock:
        st, today = _load(), now.date().isoformat()
        sent = st.get(kind) if (st.get(kind) or {}).get("day") == today else {"day": today, "keys": []}
        for who in people():
            for x in find(board, who, now):
                k = f"{who['id']}|{x['name']}|{x['tf']}|{x['side']}|{x['at']}"
                if k not in sent["keys"]:
                    sent["keys"].append(k)                             # noted first: rather one missed than one sent twice
                    st[kind] = sent
                    _save(st)
                    n += _tell(who, lambda lang, x=x: text(x, lang), "index", path(x), tag(x))
    return n


def index_board(board: dict, now: datetime) -> int:
    return _signals(board, now, "index", index_new, limits_text, lambda x: "/indexes", lambda x: f"{x['name']}-{x['tf']}")


# ---------------------------------------------------------------- EMA + RSI signals on the indexes

def ema_new(board: dict, who: dict, now: datetime) -> list[dict]:
    """The EMA + RSI signals (index_ema.board) just confirmed on the timeframes this user follows. One that waits is not told,
    nor one that is cancelled: only then are there an entry, an SL and a target."""
    return [{"name": row["name"], "tf": tf, **{k: s.get(k) for k in ("side", "at", "price", "sl", "target", "option", "state_at", "day", "state_day")}}
            for row in board.get("rows") or [] for tf in who["ema"] for s in (row["tf"].get(tf) or {}).get("signals") or []
            if s["state"] == "confirmed" and s["state_day"] == now.date().isoformat() and 0 <= _ago(now, s["state_at"]) <= FRESH_MIN]


def _candle(at: str, tf: str, day: str) -> str:
    """"09:30" on 5 minutes: "09:25–09:30", as the pages show it; on 4 hours and 1 day with its date, as it can be an earlier one."""
    d = f"{int(day[8:])} {datetime.fromisoformat(day):%b}"
    if tf == "1440":
        return d
    if tf == "240":
        return f"{d} {'09:15–13:15' if at == '13:15' else '13:15–15:30'}"
    h, m = map(int, at.split(":"))
    start = h * 60 + m - int(tf)
    return f"{start // 60:02d}:{start % 60:02d}–{at}"


def ema_text(x: dict, lang: str) -> tuple[str, str]:
    _, text = index_text({**x, "at": _candle(x["at"], x["tf"], x["day"])}, lang)
    return (f"{x['name']} · {say(x['side'], lang)} · EMA + RSI · {frame_name(x['tf'], lang)}",
            f"{text}\n{say('confirmed', lang, c=_candle(x['state_at'], x['tf'], x['state_day']))}")


def ema_board(board: dict, now: datetime) -> int:
    return _signals(board, now, "ema", ema_new, ema_text, lambda x: f"/indexes?rule=ema&tf={x['tf']}", lambda x: f"ema-{x['name']}-{x['tf']}")


# ---------------------------------------------------------------- MACD + RSI signals on the indexes

def macd_new(board: dict, who: dict, now: datetime) -> list[dict]:
    """The MACD + RSI signals (index_macd.board) just confirmed on the timeframes this user follows, as ema_new()."""
    return [{"name": row["name"], "tf": tf, **{k: s.get(k) for k in ("side", "at", "price", "sl", "target", "option", "state_at", "day", "state_day")}}
            for row in board.get("rows") or [] for tf in who["macdrsi"] for s in (row["tf"].get(tf) or {}).get("signals") or []
            if s["state"] == "confirmed" and s["state_day"] == now.date().isoformat() and 0 <= _ago(now, s["state_at"]) <= FRESH_MIN]


def macd_text(x: dict, lang: str) -> tuple[str, str]:
    _, text = index_text({**x, "at": _candle(x["at"], x["tf"], x["day"])}, lang)
    return f"{x['name']} · {say(x['side'], lang)} · MACD + RSI · {frame_name(x['tf'], lang)}", _confirmed(text, x, lang)


def macd_board(board: dict, now: datetime) -> int:
    return _signals(board, now, "macdrsi", macd_new, macd_text, lambda x: f"/indexes?rule=macd&tf={x['tf']}", lambda x: f"macd-{x['name']}-{x['tf']}")


# ---------------------------------------------------------------- stocks on the user's filter

def stocks_now(board: dict, f: dict) -> list[dict]:
    """The board's stocks that pass at the filter's level with at least its potential, as the app's Signals list shows."""
    out = []
    for x in board.get("rows") or []:
        if f["r5"] != "60":
            alt = x.get(f"r5_{f['r5']}")
            if not alt:
                continue
            x = {"sym": x["sym"], **alt}
        e, t = x.get("entry"), x.get("target")
        if not x.get("all"):
            continue
        if f["min"] > 0 and (not e or t is None or (t - e if f["unit"] == "rs" else 100 * (t - e) / e) < f["min"]):
            continue
        out.append(x)
    return out


def stocks_step(st: dict, who: dict, board: dict, now: datetime) -> list[dict]:
    """The stocks to tell this user about; ``st`` keeps what they were told today. A filter seen for the first time only
    takes note of what is there already: the user has just looked at it."""
    f, today = who["stocks"], now.date().isoformat()
    name = f"{f['r5']}|{f['min']}|{f['unit']}"
    got = stocks_now(board, f)
    held = st.get(who["id"])
    if not held or held["filter"] != name:
        st[who["id"]] = {"filter": name, "day": today, "syms": [x["sym"] for x in got]}
        return []
    if held["day"] != today:
        held.update(day=today, syms=[])
    new = [x for x in got if x["sym"] not in held["syms"]]
    held["syms"] += [x["sym"] for x in new]
    return [x for x in new if not x.get("hit") and x.get("since") and 0 <= _ago(now, x["since"]) <= STOCK_FRESH_MIN]


def stocks_text(new: list[dict], lang: str) -> tuple[str, str]:
    x = new[0]
    if len(new) > 1:
        return say("stocks", lang, n=len(new)), ", ".join(y["sym"] for y in new[:8]) + (" …" if len(new) > 8 else "")
    parts = [f"{say(k, lang)} {x[k]:,.2f}" for k in ("entry", "sl", "target") if x.get(k) is not None]
    return f"{x['sym']} · {say('stock1', lang)}", " · ".join(parts)


def stocks_board(board: dict, now: datetime) -> int:
    now = now.replace(tzinfo=None)
    if not ready() or not board.get("ok") or board.get("session") != now.date().isoformat() or not _market(now):
        return 0
    n = 0
    with _lock:
        st = _load()
        told = st.setdefault("stocks", {})
        want = [w for w in people() if w["stocks"]]
        for gone in set(told) - {w["id"] for w in want}:               # turned off: turned on again, it starts fresh
            del told[gone]
        todo = [(w, new) for w in want if (new := stocks_step(told, w, board, now))]
        _save(st)
        for w, new in todo:
            n += _tell(w, lambda lang, new=new: stocks_text(new, lang), "stocks", "/rsi", f"stocks-{now:%H%M}")
    return n


# ---------------------------------------------------------------- the owner's orders

def order_state(t: dict) -> tuple:
    return t.get("status"), bool(t.get("unprotected"))


def order_text(t: dict, was: tuple, lang: str) -> tuple[str, str] | None:
    """What to say after a check changed a trade, or None when it needs no message (nothing new, or a cancelled entry)."""
    status, bare = order_state(t)
    if status == "open" and bare and not was[1]:
        return f"{t['sym']} · {say('bare', lang)}", f"{t.get('filled')} × {t.get('fill', 0):,.2f}"
    if status == was[0]:
        return None
    if status == "open":
        return (f"{t['sym']} · {say('filled', lang)}",
                f"{t['filled']} × {t['fill']:,.2f} · {say('sl', lang)} {t['sl_now']:,.2f} · {say('target', lang)} {t['target']:,.2f}")
    if status == "closed":
        k = {"target": "hit_target", "SL": "hit_sl"}.get(t.get("why"), "closed")
        return f"{t['sym']} · {say(k, lang)}", f"{t['exit']:,.2f} · {'+' if t['pnl'] >= 0 else '−'}₹{abs(t['pnl']):,.0f}"
    if status == "failed":
        return f"{t['sym']} · {say('failed', lang)}", str(t.get("why") or "")
    return None


def _orders(changed: list[tuple[dict, tuple]]) -> None:
    try:
        owners = {e.strip().lower() for e in os.environ.get("OWNER_EMAILS", "").split(",") if e.strip()}
        for who in people():
            if who["orders"] and who["email"] in owners:
                for t, was in changed:
                    _tell(who, lambda lang, t=t, was=was: order_text(t, was, lang), "orders", "/", f"order-{t['id']}")
    except Exception as exc:                                           # noqa: BLE001
        log.info("push: orders not sent (%s)", type(exc).__name__)


def orders(before: dict[str, tuple], trades: list[dict]) -> None:
    """After a check of the owner's trades: what changed, sent on its own thread, so the check never waits for it."""
    try:
        changed = [(dict(t), before[t["id"]]) for t in trades
                   if t["id"] in before and order_state(t) != before[t["id"]] and order_text(t, before[t["id"]], "en")]
        if changed and ready():
            threading.Thread(target=_orders, args=(changed,), daemon=True, name="push-orders").start()
    except Exception as exc:                                           # noqa: BLE001
        log.info("push: orders skipped (%s)", type(exc).__name__)


def quietly(what, *args) -> None:
    """For the publisher: a failure is a log line, nothing more."""
    try:
        n = what(*args)
        if n:
            log.info("push: %s sent (%s)", n, what.__name__)
    except Exception as exc:                                           # noqa: BLE001
        log.info("push: %s skipped (%s)", what.__name__, type(exc).__name__)
