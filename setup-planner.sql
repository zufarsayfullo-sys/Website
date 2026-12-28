-- Study planner: run once in the Supabase SQL Editor.
-- Each student can only see and change their own rows.
create table if not exists public.ef_planner_plans (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  plan jsonb not null check (pg_column_size(plan) < 40000),
  updated_at timestamptz not null default now()
);
create table if not exists public.ef_planner_days (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  entry jsonb not null check (pg_column_size(entry) < 40000),
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.ef_planner_plans enable row level security;
alter table public.ef_planner_days enable row level security;
drop policy if exists own_planner on public.ef_planner_plans;
drop policy if exists own_planner on public.ef_planner_days;
create policy own_planner on public.ef_planner_plans for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy own_planner on public.ef_planner_days for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.ef_planner_plans, public.ef_planner_days from anon;
grant select, insert, update, delete on public.ef_planner_plans, public.ef_planner_days to authenticated;
