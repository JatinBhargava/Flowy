"""The clean-up batch: settings kept safe, a preview deletes nothing, a run deletes and is logged."""

from datetime import datetime

from aitrader import cleanup as C
from aitrader.config import IST

NOW = datetime(2026, 12, 24, 16, 50, tzinfo=IST)


def test_settings_are_checked():
    s = C.check({"keep": {"stock_pages": 1, "events": "x", "nope": 5}, "at": "11:00", "scan_times": ["09:30", "bad", "09:30"],
                 "on": {"scans": False}})
    assert s["keep"]["stock_pages"] == 7                                # at least a week
    assert s["keep"]["events"] == 90 and "nope" not in s["keep"]
    assert s["at"] == "16:45"                                           # never in market hours
    assert s["scan_times"] == ["09:30"] and s["on"]["scans"] is False and s["on"]["events"] is True


def test_save_and_read_back(tmp_path):
    f = tmp_path / "cleanup.json"
    C.save_settings({"keep": {"day_history": 100}, "nightly": False, "evil": 1}, f)
    s = C.settings(f)
    assert s["keep"]["day_history"] == 100 and s["nightly"] is False and "evil" not in s


class FakeSb:
    def __init__(self):
        self.removed = []

    def count(self, table, q):
        return {"stock_pages": 12, "events": 0}.get(table)

    def remove(self, table, q):
        self.removed.append(table)


def test_a_preview_deletes_nothing_and_a_run_deletes_and_is_logged(tmp_path, monkeypatch):
    monkeypatch.setattr(C, "LOG", tmp_path / "log.json")
    monkeypatch.chdir(tmp_path)
    (tmp_path / "runs" / "scans").mkdir(parents=True)
    for n in ("scan-20261223-0935.csv", "scan-20261223-1529.csv"):
        (tmp_path / "runs" / "scans" / n).write_text("x")
    sb = FakeSb()
    s = C.check({"on": {k: k in ("stock_pages", "events", "day_history", "scans") for k in C.KINDS}})
    p = C.run(sb, NOW, dry=True, by="preview", s=s)
    assert p["result"] == {"stock_pages": 12, "day_history": "no table yet", "events": 0, "scans": 1}
    assert sb.removed == [] and (tmp_path / "runs" / "scans" / "scan-20261223-0935.csv").exists()
    assert C.history(C.LOG) == []                                       # a preview is not a run
    r = C.run(sb, NOW, by="owner", s=s, only=["stock_pages", "scans"])
    assert r["result"] == {"stock_pages": 12, "scans": 1} and sb.removed == ["stock_pages"]
    assert not (tmp_path / "runs" / "scans" / "scan-20261223-0935.csv").exists()
    assert C.history(C.LOG)[0]["by"] == "owner"
