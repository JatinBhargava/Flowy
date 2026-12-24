-- The snapshots table split by how long each answer is needed (user, 24 Dec 2026: "table split"), and the tables of the
-- event-driven design (server/aitrader/events.py). Apply with: python supabase/apply_split.py apply
-- Safe to run again. The server, the website and the app route keys the same way (cloud.py table_for) and fall back to
-- snapshots while a table is missing, so the order of deploying them does not matter.
--
--   snapshots         the live boards and the clock's marks: overwritten in place, never grows        (as before)
--   stock_pages       one stock's page (?sym=): candles, RSI divergence, analysis  -> 30 days without a rebuild
--   day_history       one day's answer (?day= / ?d=): picks, an ORB day, Claude's picks             -> 1 year
--   events            the important events: signals, breakouts, levels, board saves, orders (owner)   -> 90 days
--   alert_deliveries  which alert went to whom, how, when: never twice                               -> 30 days
--   real_orders       the owner's real Groww trades, a row a trade                                    -> kept
-- The nightly clean-up (server/aitrader/cleanup.py) deletes past those ages.

create table if not exists public.stock_pages (
  key text primary key,
  kind text not null,
  sym text,
  data jsonb not null,
  built_at timestamptz not null default now()
);
create index if not exists stock_pages_built on public.stock_pages (built_at);
create index if not exists stock_pages_sym on public.stock_pages (sym);

create table if not exists public.day_history (
  key text primary key,
  kind text not null,
  day date,
  data jsonb not null,
  built_at timestamptz not null default now()
);
create index if not exists day_history_day on public.day_history (day);

create table if not exists public.events (
  id text primary key,
  topic text not null,
  day date not null,
  at timestamptz not null,
  sym text,
  scope text not null default 'public',          -- 'owner': the owner's orders, never shown to anyone else
  data jsonb not null default '{}'::jsonb
);
create index if not exists events_day on public.events (day);
create index if not exists events_topic on public.events (topic, day);

create table if not exists public.alert_deliveries (
  event_id text not null,
  user_id text not null,
  channel text not null,                          -- 'push' or 'telegram'
  sent_at timestamptz not null default now(),
  primary key (event_id, user_id, channel)
);
create index if not exists alert_deliveries_sent on public.alert_deliveries (sent_at);

create table if not exists public.real_orders (
  id text primary key,                            -- the trade's id (manual_trades.py)
  day date not null,
  sym text,
  status text,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists real_orders_day on public.real_orders (day);

-- who reads what: signed-in accounts read pages and history, as snapshots; public events too; deliveries and real
-- orders only the service key (no policy = nobody from the site or the app)
alter table public.stock_pages enable row level security;
alter table public.day_history enable row level security;
alter table public.events enable row level security;
alter table public.alert_deliveries enable row level security;
alter table public.real_orders enable row level security;
drop policy if exists "read stock pages: signed-in accounts" on public.stock_pages;
create policy "read stock pages: signed-in accounts" on public.stock_pages for select to authenticated using (true);
drop policy if exists "read day history: signed-in accounts" on public.day_history;
create policy "read day history: signed-in accounts" on public.day_history for select to authenticated using (true);
drop policy if exists "read public events: signed-in accounts" on public.events;
create policy "read public events: signed-in accounts" on public.events for select to authenticated using (scope = 'public');
grant select on public.stock_pages, public.day_history, public.events to authenticated;

-- the rows already saved move to their table (kept in snapshots until this has run: the readers fall back to it)
insert into public.stock_pages (key, kind, sym, data, built_at)
  select key, split_part(key, '?', 1),
         replace(replace(replace(coalesce(substring(key from '[?&]sym=([^&]+)'), substring(key from '[?&]symbol=([^&]+)')),
                 '%26', '&'), '%20', ' '), '+', ' '), data, built_at
  from public.snapshots
  where key ~ '[?&](sym|symbol)=' and key not like 'clock:%'
on conflict (key) do nothing;

insert into public.day_history (key, kind, day, data, built_at)
  select key, split_part(key, '?', 1), nullif(left(substring(key from '[?&](?:day|d)=([^&]+)'), 10), '')::date, data, built_at
  from public.snapshots
  where key ~ '[?&](day|d)=' and key !~ '[?&](sym|symbol)=' and key not like 'clock:%'
on conflict (key) do nothing;

delete from public.snapshots s where exists (select 1 from public.stock_pages p where p.key = s.key);
delete from public.snapshots s where exists (select 1 from public.day_history h where h.key = s.key);

-- the EMA scan was removed (user, Dec 2026): its charts are dead
delete from public.stock_pages where kind = '/api/emascan/chart';
delete from public.snapshots where key like '/api/emascan/%';
