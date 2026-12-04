"""Run a function over many stocks: in worker processes, or one after another in this process.

``AITRADER_WORKERS`` sets how many worker processes the heavy jobs use (signal board scan, RSI-Div backtest,
ORB target stats). Default 6. ``1`` (or ``0``) runs them in this process with no extra processes: the same
results, only slower (the board scan goes from about a minute to several), which suits a small server.
"""
from __future__ import annotations

import os
from concurrent.futures import ProcessPoolExecutor
from typing import Callable, Iterable, TypeVar

T = TypeVar("T")
R = TypeVar("R")

DEFAULT = 6


def workers(n: int | None = None) -> int:
    """``n`` if given, else ``AITRADER_WORKERS``, else 6; never below 1."""
    if n is None:
        from .secrets import load_env
        load_env()                                   # the setting may live in .env (real environment variables win)
        try:
            n = int(os.environ.get("AITRADER_WORKERS", DEFAULT))
        except ValueError:
            n = DEFAULT
    return max(1, n)


def pmap(fn: Callable[[T], R], items: Iterable[T], n: int | None = None, chunksize: int = 8) -> list[R]:
    """``list(map(fn, items))``, spread over worker processes when there is more than one."""
    n = workers(n)
    if n == 1:
        return [fn(x) for x in items]
    with ProcessPoolExecutor(n) as ex:
        return list(ex.map(fn, items, chunksize=chunksize))
