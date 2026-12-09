-- Flowy: lock the website's data to invited Google accounts (user, 9 Dec 2026). Applied by supabase/apply_auth.py lock.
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

-- snapshots: invited, signed-in accounts only; the Cloudflare clock (public key) still reads its one "closed today" mark
drop policy if exists "read snapshots" on public.snapshots;
drop policy if exists "read snapshots: invited accounts" on public.snapshots;
drop policy if exists "read clock mark" on public.snapshots;
create policy "read snapshots: invited accounts" on public.snapshots for select to authenticated using (public.is_allowed());
create policy "read clock mark" on public.snapshots for select to anon using (key = 'clock:closed');

-- large answers in the "flowy" bucket: private, invited accounts only
update storage.buckets set public = false where id = 'flowy';
drop policy if exists "flowy: invited accounts read" on storage.objects;
create policy "flowy: invited accounts read" on storage.objects for select to authenticated
  using (bucket_id = 'flowy' and public.is_allowed());
