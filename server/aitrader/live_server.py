"""Tiny local web server for the live board: http://127.0.0.1:8765 (this machine only)."""
from __future__ import annotations

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from .web import render


def find_live_file(runs_root: Path, run_dir: Path | None) -> Path | None:
    if run_dir:
        f = run_dir / "live.json"
        return f if f.exists() else None
    best, best_key = None, None
    for f in runs_root.glob("*/live.json"):
        try:
            d = json.loads(f.read_text())
        except (OSError, ValueError):
            continue
        # running sessions first (live / replaying / waiting for the open), then the most recently started
        key = (d.get("status") in ("live", "simulating", "market closed", "starting"), d.get("started", ""))
        if best_key is None or key > best_key:
            best, best_key = f, key
    return best


def make_handler(runs_root: Path, run_dir: Path | None):
    class Handler(BaseHTTPRequestHandler):
        def _send(self, code: int, body: bytes, ctype: str) -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):  # noqa: N802
            path = urlparse(self.path).path
            if path in ("/", "/index.html"):
                return self._send(200, render("live.html").encode(), "text/html; charset=utf-8")
            if path == "/live.json":
                f = find_live_file(runs_root, run_dir)
                if f is None:
                    return self._send(200, b'{"none": true}', "application/json")
                try:
                    data = json.loads(f.read_text())
                except (OSError, ValueError):          # mid-write: tell the page to keep its last frame
                    return self._send(503, b"{}", "application/json")
                data["folder"] = f.parent.name
                return self._send(200, json.dumps(data).encode(), "application/json")
            self._send(404, b"not found", "text/plain")

        def log_message(self, *args):  # keep the terminal quiet
            pass
    return Handler


def serve(runs_root: str = "runs", run_dir: str | None = None, port: int = 8765, open_browser: bool = True) -> None:
    import webbrowser
    srv = ThreadingHTTPServer(("127.0.0.1", port),
                              make_handler(Path(runs_root), Path(run_dir) if run_dir else None))
    url = f"http://127.0.0.1:{port}/"
    print(f"Live board: {url}  (Ctrl+C to stop; trading is not affected)")
    if open_browser:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
