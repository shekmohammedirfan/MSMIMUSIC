-- MSMI MUSIC account approval policies.
-- Run once in Supabase Dashboard > SQL Editor.
-- Required columns: public.profiles.id (uuid), role, status.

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
grant select, update on table public.profiles to authenticated;

drop policy if exists "MSMI admins can view all profiles" on public.profiles;
create policy "MSMI admins can view all profiles"
on public.profiles
for select
to authenticated
using (public.msmimusic_is_admin());

drop policy if exists "MSMI admins can update account approvals" on public.profiles;
create policy "MSMI admins can update account approvals"
on public.profiles
for update
to authenticated
using (public.msmimusic_is_admin())
with check (public.msmimusic_is_admin());
