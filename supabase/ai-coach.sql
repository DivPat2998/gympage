-- =====================================================================
-- IRONHOUR · AI coach usage table (run once, after schema.sql)
-- Supabase → SQL Editor → New query → paste → Run. Safe to re-run.
--
-- One row per AI coach reply. The coach-chat Edge Function counts today's
-- rows to enforce the daily message cap. Clients can add rows but never
-- delete or edit them, so they can't reset their own limit.
-- =====================================================================
create table if not exists public.coach_chat_usage (
  id            bigint generated always as identity primary key,
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at    timestamptz not null default now(),
  model         text,
  input_tokens  int,
  output_tokens int
);
create index if not exists coach_chat_usage_user_time on public.coach_chat_usage (user_id, created_at);

alter table public.coach_chat_usage enable row level security;

drop policy if exists "chat usage: read own or coach" on public.coach_chat_usage;
create policy "chat usage: read own or coach" on public.coach_chat_usage
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_coach()));

drop policy if exists "chat usage: insert own" on public.coach_chat_usage;
create policy "chat usage: insert own" on public.coach_chat_usage
  for insert to authenticated
  with check (user_id = (select auth.uid()));

revoke all on public.coach_chat_usage from anon;
grant select, insert on public.coach_chat_usage to authenticated;

-- Handy for the coach: AI messages per client over the last 30 days
--   select p.full_name, p.email, count(*) as messages,
--          sum(u.input_tokens) as input_tokens, sum(u.output_tokens) as output_tokens
--   from public.coach_chat_usage u join public.profiles p on p.id = u.user_id
--   where u.created_at > now() - interval '30 days'
--   group by 1, 2 order by messages desc;
