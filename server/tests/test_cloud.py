import json

from aitrader import cloud


def test_snapshot_key_and_building():
    assert cloud.snapshot_key("POST", "/api/scan") == "POST /api/scan"
    assert cloud.snapshot_key("GET", "/api/top") == "/api/top"
    assert cloud.still_building({"ok": False, "loading": True})
    assert cloud.still_building({"status": "scanning"})
    assert not cloud.still_building({"ok": True, "rows": []})
    assert not cloud.still_building([1, 2])


def test_jobs_never_post_orders():
    for steps in cloud.JOBS.values():
        for method, url, _ in steps:
            assert method in ("GET", "POST", "RUN")
            assert "order" not in url
            if method == "POST":
                assert url == "/api/scan"            # a scan only reads candles


def test_put_small_row_and_big_file(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://x.supabase.co")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "sb_secret_test")
    sent = []
    sb = cloud.Supabase()
    monkeypatch.setattr(sb, "_send", lambda m, path, body, h: sent.append((m, path, body, h)))
    sb.put("/api/top", {"ok": True})
    m, path, body, h = sent[-1]
    assert path.startswith("/rest/v1/snapshots") and "merge-duplicates" in h["Prefer"]
    assert json.loads(body)["data"] == {"ok": True} and json.loads(body)["key"] == "/api/top"
    assert "Authorization" not in sb._headers({})          # new secret keys go in apikey only
    sb.put("/api/board", {"rows": ["x" * 100] * 20_000})
    assert sent[-2][1] == "/storage/v1/object/flowy/api_board.json"
    assert json.loads(sent[-1][2])["data"] == {"$file": "api_board.json"}
