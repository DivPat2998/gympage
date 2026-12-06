-- =====================================================================
-- IRONHOUR · Supabase schema
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to re-run: it uses IF NOT EXISTS / OR REPLACE / DROP ... IF EXISTS.
-- =====================================================================

-- ---------- Coaches (admin list) -----------------------------------
-- Nobody can add themselves here from the website: there is no INSERT/UPDATE
-- policy, so rows can only be added from the SQL Editor (see README step 6).
create table if not exists public.coaches (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Helper used by the policies below. SECURITY DEFINER so it can read
-- public.coaches regardless of the caller's own RLS view of that table.
create or replace function public.is_coach()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.coaches c where c.user_id = auth.uid());
$$;
revoke all on function public.is_coach() from public, anon;
grant execute on function public.is_coach() to authenticated;

-- ---------- Client profiles ----------------------------------------
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text check (char_length(full_name) <= 80),
  height_cm   numeric(5,1) check (height_cm between 50 and 260),
  weight_kg   numeric(5,1) check (weight_kg between 20 and 350),
  age         int          check (age between 15 and 80),
  sex         text         check (sex in ('m', 'f')),
  diet        text         check (diet in ('veg', 'nonveg')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------- Bodyweight log (one entry per client per day) -----------
create table if not exists public.weight_logs (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  logged_on  date not null default current_date,
  weight_kg  numeric(5,1) not null check (weight_kg between 20 and 350),
  created_at timestamptz not null default now(),
  unique (user_id, logged_on)
);
create index if not exists weight_logs_user_date on public.weight_logs (user_id, logged_on);

-- ---------- Workout log (one row per exercise: HIT = one working set) ---
create table if not exists public.workout_logs (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  logged_on  date not null default current_date,
  session    text not null check (char_length(session) <= 40),
  exercise   text not null check (char_length(exercise) <= 60),
  weight_kg  numeric(6,1) check (weight_kg between 0 and 1000),
  reps       int check (reps between 0 and 500),
  note       text check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists workout_logs_user_date on public.workout_logs (user_id, logged_on);

-- ---------- Create a profile row automatically on sign-up -----------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, left(new.raw_user_meta_data ->> 'full_name', 80))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Keep updated_at current
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ---------- Row Level Security --------------------------------------
alter table public.coaches      enable row level security;
alter table public.profiles     enable row level security;
alter table public.weight_logs  enable row level security;
alter table public.workout_logs enable row level security;

-- Coaches: you can only see whether *you* are a coach. No write policies.
drop policy if exists "coaches: read own row" on public.coaches;
create policy "coaches: read own row" on public.coaches
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Profiles: clients see/edit only their own; coaches can read all.
drop policy if exists "profiles: read own or coach" on public.profiles;
create policy "profiles: read own or coach" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_coach()));

drop policy if exists "profiles: insert own" on public.profiles;
create policy "profiles: insert own" on public.profiles
  for insert to authenticated
  with check (id = (select auth.uid()));

drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Weight logs: clients manage only their own; coaches can read all.
drop policy if exists "weight: read own or coach" on public.weight_logs;
create policy "weight: read own or coach" on public.weight_logs
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_coach()));

drop policy if exists "weight: insert own" on public.weight_logs;
create policy "weight: insert own" on public.weight_logs
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "weight: update own" on public.weight_logs;
create policy "weight: update own" on public.weight_logs
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "weight: delete own" on public.weight_logs;
create policy "weight: delete own" on public.weight_logs
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Workout logs: same rules.
drop policy if exists "workouts: read own or coach" on public.workout_logs;
create policy "workouts: read own or coach" on public.workout_logs
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_coach()));

drop policy if exists "workouts: insert own" on public.workout_logs;
create policy "workouts: insert own" on public.workout_logs
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "workouts: update own" on public.workout_logs;
create policy "workouts: update own" on public.workout_logs
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "workouts: delete own" on public.workout_logs;
create policy "workouts: delete own" on public.workout_logs
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------- Table privileges -----------------------------------------
-- Logged-out visitors (anon) get nothing; RLS above narrows what
-- logged-in users can touch.
revoke all on public.coaches, public.profiles, public.weight_logs, public.workout_logs from anon;
grant select                          on public.coaches      to authenticated;
grant select, insert                  on public.profiles     to authenticated;
grant update (full_name, height_cm, weight_kg, age, sex, diet) on public.profiles to authenticated;
grant select, insert, update, delete  on public.weight_logs  to authenticated;
grant select, insert, update, delete  on public.workout_logs to authenticated;
