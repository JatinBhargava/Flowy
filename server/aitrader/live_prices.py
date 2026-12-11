"""The latest live prices in this process (user, 11 Dec 2026): the publisher's 20-second pulse puts them here, and
anything else in the same process that needs a last traded price (the EMA scanner) reads them instead of asking
Groww again. Empty or older than ``max_age`` seconds: None, and the reader falls back to its own request."""
from __future__ import annotations

import threading
import time

_LOCK = threading.Lock()
_LATEST: dict = {"t": 0.0, "px": {}}


def put(px: dict[str, float]) -> None:
    with _LOCK:
        _LATEST["t"], _LATEST["px"] = time.time(), dict(px)


def get(max_age: float = 45.0) -> dict[str, float] | None:
    with _LOCK:
        if not _LATEST["px"] or time.time() - _LATEST["t"] > max_age:
            return None
        return dict(_LATEST["px"])
