"""What a new board means, as events (events.py): a stock that starts or stops passing, a level reached, an index cross.
Pure functions: a board in, (topic, id, data) out. The ids come from the board itself (the stock, the day, the signal's
own time), so the same signal seen again after a restart is the same id, and the bus ignores it.
"""
from __future__ import annotations


def rsi60(out: dict, prev: dict[str, dict]) -> list[tuple[str, str, dict]]:
    """The RSI 60 board (rsi60.build, the 5-minute RSI > 60 rule) against the last one (``prev``: sym → row, updated
    here). signal.on / signal.off / level.hit."""
    day = str(out.get("session") or "")[:10]
    evs: list[tuple[str, str, dict]] = []
    seen = set()
    for r in out.get("rows") or []:
        sym, was = r.get("sym"), prev.get(r.get("sym")) or {}
        if not sym:
            continue
        seen.add(sym)
        since = r.get("since")
        if r.get("all") and since and (not was.get("all") or was.get("since") != since):
            evs.append(("signal.on", f"signal:rsi60:{sym}:{day}:{since}",
                        {"sym": sym, "board": "rsi60", "since": since, "entry": r.get("entry"), "sl": r.get("sl"), "target": r.get("target")}))
        if was.get("all") and not r.get("all"):
            evs.append(("signal.off", f"signal-off:rsi60:{sym}:{day}:{was.get('since')}", {"sym": sym, "board": "rsi60", "since": was.get("since")}))
        if r.get("hit") and r.get("hit") != was.get("hit") and since:
            evs.append(("level.hit", f"hit:rsi60:{sym}:{day}:{since}:{r['hit']}",
                        {"sym": sym, "board": "rsi60", "what": r["hit"], "at": r.get("hit_at"), "since": since}))
        prev[sym] = {"all": bool(r.get("all")), "since": since, "hit": r.get("hit")}
    for sym in [s for s in prev if s not in seen]:                  # off the shortlist: forgotten, not "off"
        prev.pop(sym)
    return evs


def index(out: dict) -> list[tuple[str, str, dict]]:
    """The index board (index_rsi.board): today's crosses on each index and part, and their levels reached."""
    evs: list[tuple[str, str, dict]] = []
    for r in out.get("rows") or []:
        name = r.get("name")
        for tf, f in (r.get("tf") or {}).items():
            for s in f.get("signals") or []:
                if not s.get("today") or s.get("state", "confirmed") != "confirmed":   # one that waits has no levels yet
                    continue
                key = f"{name}:{tf}:{s.get('day')}:{s.get('at')}:{s.get('side')}"
                data = {"sym": name, "board": "index", "tf": tf, "side": s.get("side"), "at": s.get("at"), "price": s.get("price"),
                        "sl": s.get("sl"), "target": s.get("target")}
                evs.append(("signal.on", f"signal:index:{key}", data))
                if s.get("hit"):
                    evs.append(("level.hit", f"hit:index:{key}:{s['hit']}", {**data, "what": s["hit"], "hit_at": s.get("hit_at")}))
    return evs
