-- Flowy (AITrader) on Supabase: run once in the project's SQL editor.
-- The scheduled jobs (GitHub Actions, using the secret service key) write the latest result of each job here;
-- the website (using the public anon key) can only read. Paper only: nothing here can place an order.

-- one row per job result, replaced on every run: "orb", "gfs15", "indices", "picks", "board", "emascan:<setup>" ...
create table if not exists public.snapshots (
  key       text primary key,
  data      jsonb not null,
  built_at  timestamptz not null default now()
);

alter table public.snapshots enable row level security;

drop policy if exists "read snapshots" on public.snapshots;
create policy "read snapshots" on public.snapshots
  for select to anon, authenticated
  using (true);
-- no insert / update / delete policy: only the service key (which bypasses row level security) can write.

-- large outputs (the daily board, about 14 MB) go to a public storage bucket instead of a table row
insert into storage.buckets (id, name, public)
values ('flowy', 'flowy', true)
on conflict (id) do nothing;

-- private: the jobs' paper journals and picks history between runs (service key only; no policy = no public access)
insert into storage.buckets (id, name, public)
values ('state', 'state', false)
on conflict (id) do nothing;
