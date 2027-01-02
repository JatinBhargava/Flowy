-- Undo supabase/auth.sql: back to the open site (anyone with the link can read), e.g. if sign-in breaks.
drop function if exists public.auth_required();
drop policy if exists "read snapshots: invited accounts" on public.snapshots;
drop policy if exists "read snapshots: signed-in accounts" on public.snapshots;
drop policy if exists "read clock mark" on public.snapshots;
drop policy if exists "read snapshots" on public.snapshots;
create policy "read snapshots" on public.snapshots for select to anon, authenticated using (true);
update storage.buckets set public = true where id = 'flowy';
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('drop policy if exists "invited accounts only" on public.%I', t);
  end loop;
end $$;
drop policy if exists "flowy: invited accounts only" on storage.objects;
-- public.allowed_users and is_allowed() stay, so locking again keeps the invite list
