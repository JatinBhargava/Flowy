-- Undo supabase/auth.sql: back to the open site (anyone with the link can read), e.g. if sign-in breaks.
drop function if exists public.auth_required();
drop policy if exists "read snapshots: invited accounts" on public.snapshots;
drop policy if exists "read snapshots: signed-in accounts" on public.snapshots;
drop policy if exists "read clock mark" on public.snapshots;
drop policy if exists "read snapshots" on public.snapshots;
create policy "read snapshots" on public.snapshots for select to anon, authenticated using (true);
update storage.buckets set public = true where id = 'flowy';
-- public.allowed_users and is_allowed() stay, so locking again keeps the invite list
