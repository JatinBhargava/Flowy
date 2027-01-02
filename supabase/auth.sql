-- Flowy: the website's data for invited Google accounts only. Applied by supabase/apply_auth.py lock.
-- Only an account on public.allowed_users reads or writes anything (user, 2 Jan 2027: "only allowed people to login"; from
-- 9 Dec 2026 to then any Google account could); signed-out visitors see only the public home page. The last part does it.
-- The scheduled jobs write with the service key, which bypasses row level security: they are not affected.

-- who may read: one row per invited email (managed with apply_auth.py allow)
create table if not exists public.allowed_users (email text primary key);
alter table public.allowed_users enable row level security;        -- no policy: nobody reads or edits it from the site

create or replace function public.is_allowed() returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.allowed_users where lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
$$;
-- the website asks this first: present = sign-in required (supabase/unlock.sql drops it)
create or replace function public.auth_required() returns boolean language sql stable as $$ select true $$;
grant execute on function public.is_allowed() to anon, authenticated;
grant execute on function public.auth_required() to anon, authenticated;

-- snapshots: any signed-in account; the Cloudflare clock (public key) still reads its two marks: "closed today" and the
-- droplet publisher's heartbeat (a time, the last job and its failure count: nothing else)
drop policy if exists "read snapshots" on public.snapshots;
drop policy if exists "read snapshots: invited accounts" on public.snapshots;
drop policy if exists "read snapshots: signed-in accounts" on public.snapshots;
drop policy if exists "read clock mark" on public.snapshots;
create policy "read snapshots: signed-in accounts" on public.snapshots for select to authenticated using (true);
create policy "read clock mark" on public.snapshots for select to anon using (key in ('clock:closed', 'clock:publisher'));

-- large answers in the "flowy" bucket: private, any signed-in account
update storage.buckets set public = false where id = 'flowy';
drop policy if exists "flowy: invited accounts read" on storage.objects;
drop policy if exists "flowy: signed-in accounts read" on storage.objects;
create policy "flowy: signed-in accounts read" on storage.objects for select to authenticated using (bucket_id = 'flowy');

-- the invite list, on top of every rule above and in the other files: a RESTRICTIVE policy must pass as well as one of them.
-- Run "lock" again after a new table is made. The jobs' service key and the clock's public key are not affected
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' and tablename <> 'allowed_users' loop
    execute format('drop policy if exists "invited accounts only" on public.%I', t);
    execute format('create policy "invited accounts only" on public.%I as restrictive for all to authenticated using ((select public.is_allowed())) with check ((select public.is_allowed()))', t);
  end loop;
end $$;
drop policy if exists "flowy: invited accounts only" on storage.objects;
create policy "flowy: invited accounts only" on storage.objects as restrictive for all to authenticated
  using ((select public.is_allowed())) with check ((select public.is_allowed()));
