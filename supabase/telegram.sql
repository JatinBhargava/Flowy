-- Flowy: Mr. Green's alerts on Telegram for any signed-in user (user, 21 Dec 2026). Applied by
-- supabase/apply_auth.py telegram. A user makes a one-time code on the website, opens the bot with it, and the bot (the
-- droplet's publisher, with the service key) links that Telegram chat to the user. Row level security: a user sees and
-- removes only their own code and link; nobody but the bot can create a link, so nobody can attach someone else's chat.

-- one-time codes: a signed-in user creates one for themselves; the bot accepts it for 15 minutes, then deletes it
create table if not exists public.telegram_codes (
  code        text primary key check (code ~ '^[A-Za-z0-9]{16,40}$'),
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  created_at  timestamptz not null default now()
);
alter table public.telegram_codes enable row level security;
drop policy if exists "own telegram codes: add" on public.telegram_codes;
drop policy if exists "own telegram codes: read" on public.telegram_codes;
drop policy if exists "own telegram codes: remove" on public.telegram_codes;
create policy "own telegram codes: add" on public.telegram_codes for insert to authenticated with check (user_id = auth.uid());
create policy "own telegram codes: read" on public.telegram_codes for select to authenticated using (user_id = auth.uid());
create policy "own telegram codes: remove" on public.telegram_codes for delete to authenticated using (user_id = auth.uid());
grant select, insert, delete on public.telegram_codes to authenticated;
revoke all on public.telegram_codes from anon;

-- linked chats: one per user, one user per chat; written only by the bot (service key: no insert / update policy)
create table if not exists public.telegram_links (
  user_id    uuid primary key references auth.users on delete cascade,
  chat_id    bigint not null unique,
  name       text,                                                -- the Telegram name, to show "connected as …"
  linked_at  timestamptz not null default now()
);
alter table public.telegram_links enable row level security;
drop policy if exists "own telegram link: read" on public.telegram_links;
drop policy if exists "own telegram link: remove" on public.telegram_links;
create policy "own telegram link: read" on public.telegram_links for select to authenticated using (user_id = auth.uid());
create policy "own telegram link: remove" on public.telegram_links for delete to authenticated using (user_id = auth.uid());
grant select, delete on public.telegram_links to authenticated;
revoke all on public.telegram_links from anon;
