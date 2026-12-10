-- Flowy: the website's data for signed-in Google accounts only (user, 9 Dec 2026). Applied by supabase/apply_auth.py lock.
-- Any Google account may sign in and read the shared market data (scans, boards, picks, charts); signed-out visitors
-- see only the public home page. public.allowed_users is kept for owner-only features (is_allowed()).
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
