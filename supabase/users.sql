-- Flowy stage B (user, 9 Dec 2026): each signed-in user's own paper account and holdings. Applied by
-- supabase/apply_auth.py users. Row level security: a user reads and changes only their own rows; nobody else (not the
-- website's public key, not other users) can see them. The scheduled jobs don't read these tables.

-- the paper account: an order ledger. Cash = ₹2,00,000 − buys + sells; positions = buys − sells per stock.
create table if not exists public.paper_orders (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  sym        text not null check (sym ~ '^[A-Z0-9&_-]{1,20}$'),
  side       text not null check (side in ('BUY', 'SELL')),
  qty        integer not null check (qty > 0 and qty <= 1000000),
  price      numeric(14, 2) not null check (price > 0),
  placed_at  timestamptz not null default now()
);
create index if not exists paper_orders_user on public.paper_orders (user_id, placed_at);
alter table public.paper_orders enable row level security;
drop policy if exists "own paper orders: read" on public.paper_orders;
drop policy if exists "own paper orders: add" on public.paper_orders;
drop policy if exists "own paper orders: reset" on public.paper_orders;
create policy "own paper orders: read" on public.paper_orders for select to authenticated using (user_id = auth.uid());
create policy "own paper orders: add" on public.paper_orders for insert to authenticated with check (user_id = auth.uid());
create policy "own paper orders: reset" on public.paper_orders for delete to authenticated using (user_id = auth.uid());

-- no overspending and no selling what isn't held, whoever calls (the website or the API directly)
create or replace function public.paper_order_check() returns trigger language plpgsql as $$
declare
  cash numeric;
  held integer;
begin
  select 200000 - coalesce(sum(case when side = 'BUY' then qty * price else -qty * price end), 0)
    into cash from public.paper_orders where user_id = new.user_id;
  select coalesce(sum(case when side = 'BUY' then qty else -qty end), 0)
    into held from public.paper_orders where user_id = new.user_id and sym = new.sym;
  if new.side = 'BUY' and new.qty * new.price > cash + 0.005 then
    raise exception 'Not enough paper cash: ₹% left', round(cash, 2);
  end if;
  if new.side = 'SELL' and new.qty > held then
    raise exception 'Only % shares of % held', held, new.sym;
  end if;
  new.placed_at := now();                     -- the time is the server's, not the browser's
  return new;
end $$;
drop trigger if exists paper_order_check on public.paper_orders;
create trigger paper_order_check before insert on public.paper_orders for each row execute function public.paper_order_check();

-- holdings the user types in (their real ones, for tracking): one row per stock
create table if not exists public.holdings (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  sym        text not null check (sym ~ '^[A-Z0-9&_-]{1,20}$'),
  qty        numeric(14, 2) not null check (qty > 0),
  avg        numeric(14, 2) not null check (avg > 0),
  buy_date   date,
  created_at timestamptz not null default now(),
  unique (user_id, sym)
);
alter table public.holdings enable row level security;
drop policy if exists "own holdings" on public.holdings;
create policy "own holdings" on public.holdings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- "My bucket" on the RSI 60 page (user, 23 Dec 2026): the stocks the user ticked, the ones they mean to trade
create table if not exists public.rsi60_bucket (
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  sym         text not null check (sym ~ '^[A-Z0-9&_-]{1,20}$'),
  name        text check (length(name) <= 120),
  added_at    timestamptz not null default now(),
  added_price numeric(14, 2) check (added_price > 0),
  note        text check (length(note) <= 200),
  primary key (user_id, sym)
);
alter table public.rsi60_bucket enable row level security;
drop policy if exists "own rsi60 bucket" on public.rsi60_bucket;
create policy "own rsi60 bucket" on public.rsi60_bucket for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.rsi60_bucket to authenticated;
revoke all on public.rsi60_bucket from anon;

grant select, insert, delete on public.paper_orders to authenticated;
grant select, insert, update, delete on public.holdings to authenticated;
revoke all on public.paper_orders, public.holdings from anon;
