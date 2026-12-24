"""The table split (supabase/split.sql) with the Supabase Management API (SUPABASE_ACCESS_TOKEN), as apply_auth.py.

    python supabase/apply_split.py           rows in each table (read only)
    python supabase/apply_split.py apply     create the tables, move the saved rows, delete the dead EMA scan rows
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from apply_auth import sql  # noqa: E402

TABLES = ("snapshots", "stock_pages", "day_history", "events", "alert_deliveries", "real_orders")


def status() -> None:
    for t in TABLES:
        try:
            n = sql(f"select count(*) as n from public.{t}")[0]["n"]
        except Exception as exc:                                 # noqa: BLE001 - not made yet
            n = f"(missing: {str(exc)[:60]})"
        print(f"{t:18s} {n}")


if __name__ == "__main__":
    if (sys.argv[1] if len(sys.argv) > 1 else "status") == "apply":
        sql((Path(__file__).parent / "split.sql").read_text())
        print("split applied")
    status()
