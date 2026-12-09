"""Who may use the cloud order service (aitrader/order_service.py): only a signed-in owner, only from Flowy's site."""
from aitrader import order_service as S

CFG = {"supabase": "https://x.supabase.co", "anon": "anon", "owners": {"owner@gmail.com"},
       "origins": {"https://flowy-drab.vercel.app"}}
WHO = {"good": "Owner@Gmail.com", "other": "someone@gmail.com"}


def ask(token):
    return WHO.get(token)


def test_only_the_owner_gets_through():
    S._who.clear()
    site = {"Origin": "https://flowy-drab.vercel.app"}
    assert S.authorise({**site, "Authorization": "Bearer good"}, CFG, ask) == (True, "Owner@Gmail.com")
    assert S.authorise({**site, "Authorization": "Bearer other"}, CFG, ask)[0] is False        # signed in, not the owner
    assert S.authorise({**site, "Authorization": "Bearer forged"}, CFG, ask)[0] is False       # not a real sign-in
    assert S.authorise(site, CFG, ask)[0] is False                                              # no token
    assert S.authorise({"Origin": "https://evil.example", "Authorization": "Bearer good"}, CFG, ask)[0] is False
    assert S.authorise({"Authorization": "Bearer good"}, {**CFG, "owners": set()}, ask)[0] is False   # no owner set: nobody


def test_token_answers_are_cached_briefly():
    S._who.clear()
    calls = []
    S.email_for("t1", CFG, lambda t: calls.append(t) or "owner@gmail.com")
    S.email_for("t1", CFG, lambda t: calls.append(t) or "owner@gmail.com")
    assert calls == ["t1"]
