"""Turn Google sign-in on and lock / unlock the website's data, with the Supabase Management API (SUPABASE_ACCESS_TOKEN).

    python3 supabase/apply_auth.py google   # Google provider on (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET), site + return URLs
    python3 supabase/apply_auth.py allow    # put FLOWY_ALLOWED_EMAILS (comma-separated) on the invite list (adds; never removes)
    python3 supabase/apply_auth.py lock     # supabase/auth.sql: data readable only by invited, signed-in accounts
    python3 supabase/apply_auth.py users    # supabase/users.sql: each user's own paper account and holdings
    python3 supabase/apply_auth.py orders   # supabase/orders.sql: the paper books' order book (paper_book_orders)
    python3 supabase/apply_auth.py telegram # supabase/telegram.sql: Mr. Green's Telegram alerts (codes and linked chats)
    python3 supabase/apply_auth.py unlock   # supabase/unlock.sql: back to the open site
    python3 supabase/apply_auth.py status   # what is on (no secrets printed)

Everything is read from server/.env; nothing secret is printed or written anywhere else.
"""
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITES = ["https://flowy-drab.vercel.app", "https://flowy-jatin-second.vercel.app", "http://localhost:5173", "http://127.0.0.1:5176"]


def env() -> dict:
    out = {}
    for line in (ROOT / "server" / ".env").read_text().splitlines():
        line = line.strip()
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip().strip('"').strip("'")
    return out


E = env()
REF = E["SUPABASE_URL"].split("//")[1].split(".")[0]


def api(method: str, path: str, body=None):
    req = urllib.request.Request(f"https://api.supabase.com/v1/projects/{REF}{path}", method=method,
                                 data=None if body is None else json.dumps(body).encode(),
                                 headers={"Authorization": f"Bearer {E['SUPABASE_ACCESS_TOKEN']}", "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        raw = r.read()
        return json.loads(raw) if raw else None


def sql(q: str):
    return api("POST", "/database/query", {"query": q})


def esc(s: str) -> str:
    return s.replace("'", "''")


if __name__ == "__main__":
    what = sys.argv[1] if len(sys.argv) > 1 else "status"
    if what == "google":
        assert E.get("GOOGLE_CLIENT_ID") and E.get("GOOGLE_CLIENT_SECRET"), "add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to server/.env"
        api("PATCH", "/config/auth", {"external_google_enabled": True, "external_google_client_id": E["GOOGLE_CLIENT_ID"],
                                      "external_google_secret": E["GOOGLE_CLIENT_SECRET"], "site_url": SITES[0],
                                      "uri_allow_list": ",".join(f"{s}/**" for s in SITES)})
        print("Google sign-in on; return addresses:", ", ".join(SITES))
    elif what == "allow":
        emails = [e.strip().lower() for e in E.get("FLOWY_ALLOWED_EMAILS", "").split(",") if e.strip()]
        assert emails, "add FLOWY_ALLOWED_EMAILS=a@gmail.com,b@gmail.com to server/.env"
        sql("create table if not exists public.allowed_users (email text primary key);"
            "alter table public.allowed_users enable row level security;"
            "insert into public.allowed_users (email) values " + ",".join(f"('{esc(e)}')" for e in emails) +
            " on conflict (email) do nothing;")
        n = sql("select count(*) as n from public.allowed_users;")
        print(f"{len(emails)} email(s) put on the invite list; {n[0]['n']} on it in all")
    elif what == "lock":
        sql((ROOT / "supabase" / "auth.sql").read_text())
        print("locked: the site's data now needs Google sign-in with an account on the invite list (the home page stays public)")
    elif what == "users":
        sql((ROOT / "supabase" / "users.sql").read_text())
        print("per-user paper accounts and holdings: tables and rules in place")
    elif what == "orders":
        sql((ROOT / "supabase" / "orders.sql").read_text())
        print("paper book order book: table paper_book_orders and its read rule in place")
    elif what == "telegram":
        sql((ROOT / "supabase" / "telegram.sql").read_text())
        print("Telegram alerts: tables telegram_codes and telegram_links and their rules in place")
    elif what == "unlock":
        sql((ROOT / "supabase" / "unlock.sql").read_text())
        print("unlocked: the site is open again (invite list kept)")
    else:
        c = api("GET", "/config/auth")
        locked = sql("select exists (select 1 from pg_proc where proname = 'auth_required') as on;")[0]["on"]
        n = sql("select count(*) as n from information_schema.tables where table_name = 'allowed_users';")[0]["n"]
        invited = sql("select count(*) as n from public.allowed_users;")[0]["n"] if n else 0
        print("google:", c.get("external_google_enabled"), "| locked:", locked, "| invited accounts:", invited)
