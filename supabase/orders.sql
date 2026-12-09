-- Flowy: the paper books' order book (user, 9 Dec 2026). Applied by supabase/apply_auth.py orders.
-- Each entry and exit the ORB · RVOL ≥ 2 paper book takes, written by the scheduled jobs (service key) on every run, so
-- the day's entries show from the morning on, not only after the close. Paper only: nothing here places an order.
-- One row per (book, day, stock, ENTRY / EXIT); a run replaces a row's values with the latest, seen_at stays the time
-- a run first saw it.

create table if not exists public.paper_book_orders (
  id        bigint generated always as identity primary key,
  book      text not null,                                      -- intraday5 BOOKS key: "orb2"
  day       date not null,
  sym       text not null,
  kind      text not null check (kind in ('ENTRY', 'EXIT')),
  side      text not null check (side in ('BUY', 'SELL')),      -- this order's side
  trade     text not null check (trade in ('LONG', 'SHORT')),   -- the trade it belongs to
  at        time not null,                                      -- the 5-minute candle it filled in (IST); 15:14 = square-off
  price     numeric(14, 2) not null,                            -- with 0.05% slippage, as booked
  qty       integer not null,
  stop      numeric(14, 2),
  target    numeric(14, 2),
  rvol      numeric(8, 1),
  reason    text,                                               -- exit: stopped / locked 2.5R / squared off 15:14
  r         numeric(8, 2),                                      -- exit: the trade's R, gross, charges and net ₹
  gross     numeric(14, 2),
  charges   numeric(14, 2),
  net       numeric(14, 2),
  seen_at   timestamptz not null default now(),                 -- when a run first saw it
  unique (book, day, sym, kind)
);
create index if not exists paper_book_orders_day on public.paper_book_orders (book, day, at);

alter table public.paper_book_orders enable row level security;
drop policy if exists "read paper book orders" on public.paper_book_orders;
create policy "read paper book orders" on public.paper_book_orders for select to authenticated using (true);
-- no insert / update / delete policy: only the service key (the scheduled jobs) writes.
grant select on public.paper_book_orders to authenticated;
revoke all on public.paper_book_orders from anon;
