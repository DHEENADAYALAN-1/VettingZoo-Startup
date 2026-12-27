-- Run once in Supabase: Dashboard > SQL Editor > New query > paste > Run.
-- Creates the table that stores candidate profiles. Each recruiter sees only their own.

create table if not exists public.candidates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  file_name text not null default '',
  profile jsonb not null,
  resume_text text not null default '',
  screening jsonb,
  created_at timestamptz not null default now()
);

create index if not exists candidates_user_id_idx on public.candidates (user_id, created_at desc);

alter table public.candidates enable row level security;

drop policy if exists "Recruiters manage their own candidates" on public.candidates;
create policy "Recruiters manage their own candidates" on public.candidates
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on public.candidates from anon;
grant select, insert, update, delete on public.candidates to authenticated;
