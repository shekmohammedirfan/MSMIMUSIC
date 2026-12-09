-- MSMI MUSIC: account approvals, user management, song request notes and feedback.
-- Run once in Supabase Dashboard > SQL Editor.
-- This migration is self-contained and preserves existing data.

create or replace function public.msmimusic_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.role = 'admin'
      and p.status = 'approved'
  );
$$;

revoke all on function public.msmimusic_is_admin() from public;
grant execute on function public.msmimusic_is_admin() to authenticated;

alter table public.profiles enable row level security;
grant select, update on public.profiles to authenticated;

drop policy if exists "MSMI admins can view all profiles" on public.profiles;
create policy "MSMI admins can view all profiles"
on public.profiles for select to authenticated
using (public.msmimusic_is_admin());

drop policy if exists "MSMI admins can update account approvals" on public.profiles;
create policy "MSMI admins can update account approvals"
on public.profiles for update to authenticated
using (public.msmimusic_is_admin())
with check (public.msmimusic_is_admin());

-- Expand any existing status check to support the admin "blocked" state.
-- Existing pending/approved/rejected profile statuses remain valid.
do $
declare
  status_check record;
begin
  for status_check in
    select conname
    from pg_constraint
    where conrelid = 'public.profiles'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format(
      'alter table public.profiles drop constraint %I',
      status_check.conname
    );
  end loop;
end;
$;

alter table public.profiles
  add constraint profiles_status_check
  check (status in ('pending', 'approved', 'rejected', 'blocked'));

alter table public.music_song_requests
  add column if not exists message text not null default '';

drop policy if exists "MSMI admins can read all song requests" on public.music_song_requests;
create policy "MSMI admins can read all song requests"
on public.music_song_requests for select to authenticated
using (public.msmimusic_is_admin());

create table if not exists public.music_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  category text not null default 'general',
  rating smallint not null default 5 check (rating between 1 and 5),
  subject text not null default '',
  message text not null,
  status text not null default 'new',
  admin_reply text not null default '',
  created_at timestamptz not null default now()
);

alter table public.music_feedback enable row level security;
grant select, insert, update on public.music_feedback to authenticated;

drop policy if exists "MSMI users can submit own feedback" on public.music_feedback;
create policy "MSMI users can submit own feedback"
on public.music_feedback for insert to authenticated
with check (user_id = auth.uid());

drop policy if exists "MSMI users can read own feedback" on public.music_feedback;
create policy "MSMI users can read own feedback"
on public.music_feedback for select to authenticated
using (user_id = auth.uid());

drop policy if exists "MSMI admins can read all feedback" on public.music_feedback;
create policy "MSMI admins can read all feedback"
on public.music_feedback for select to authenticated
using (public.msmimusic_is_admin());

drop policy if exists "MSMI admins can update feedback" on public.music_feedback;
create policy "MSMI admins can update feedback"
on public.music_feedback for update to authenticated
using (public.msmimusic_is_admin())
with check (public.msmimusic_is_admin());

-- Admin-only RPC. It prevents self-blocking and protects all admin accounts.
create or replace function public.msmimusic_set_account_status(
  p_user_id uuid,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  target_role text;
begin
  if not public.msmimusic_is_admin() then
    raise exception 'Admin permission required';
  end if;

  if p_user_id is null or p_user_id = auth.uid() then
    raise exception 'You cannot change your own account status';
  end if;

  if p_status not in ('approved', 'blocked') then
    raise exception 'Status must be approved or blocked';
  end if;

  select role into target_role
  from public.profiles
  where id = p_user_id;

  if not found then
    return false;
  end if;

  if target_role = 'admin' then
    raise exception 'Admin accounts are protected';
  end if;

  update public.profiles
  set status = p_status
  where id = p_user_id
    and role <> 'admin';

  return found;
end;
$$;

revoke all on function public.msmimusic_set_account_status(uuid, text) from public;
grant execute on function public.msmimusic_set_account_status(uuid, text) to authenticated;
