"""Reads API keys from the project's .env file (or real environment variables)."""
from __future__ import annotations

import os
from pathlib import Path


def load_env(path: str | Path = ".env") -> None:
    """KEY=value lines → os.environ. Real environment variables win; blank values are ignored."""
    p = Path(path)
    if not p.exists():
        return
    for line in p.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key, val = key.strip(), val.strip().strip('"').strip("'")
        if val and key not in os.environ:
            os.environ[key] = val


def require(*names: str) -> dict[str, str]:
    load_env()
    missing = [n for n in names if not os.environ.get(n)]
    if missing:
        raise SystemExit(f"Missing {', '.join(missing)} — add them to the .env file in the project folder.")
    return {n: os.environ[n] for n in names}
