-- Case files: one row per signed-in user, in its own schema.
-- The cains schema must also be exposed: supabase/config.jsonc api.schemas locally, Project Settings > Data API > Exposed schemas on the hosted project.
create schema if not exists cains;
grant usage on schema cains to authenticated, service_role;

create table if not exists cains.casefiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- updated_at is set by the database on every change; the app uses it to spot saves from other devices
create or replace function cains.touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.created_at := old.created_at;
  return new;
end;
$$;

drop trigger if exists touch on cains.casefiles;
create trigger touch before update on cains.casefiles
  for each row execute function cains.touch();

alter table cains.casefiles enable row level security;

grant select, insert, update, delete on cains.casefiles to authenticated, service_role;

drop policy if exists "read own" on cains.casefiles;
drop policy if exists "insert own" on cains.casefiles;
drop policy if exists "update own" on cains.casefiles;
drop policy if exists "delete own" on cains.casefiles;
create policy "read own" on cains.casefiles
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "insert own" on cains.casefiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "update own" on cains.casefiles
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "delete own" on cains.casefiles
  for delete to authenticated using ((select auth.uid()) = user_id);
