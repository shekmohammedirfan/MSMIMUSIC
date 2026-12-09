-- MSMI MUSIC: instant registration-code activation, admin song uploads and playlist deletion.
-- Run once in Supabase Dashboard > SQL Editor after supabase_registration_code.sql
-- This migration does not expose service-role keys or GitHub write tokens.

create extension if not exists pgcrypto with schema extensions;

-- A valid shared registration code grants immediate access to the new account.
-- This is called only after Supabase Auth has created a signed-in user session.
create or replace function public.msmimusic_activate_registration_code(p_code text)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  saved_hash text;
  supplied_hash text;
  current_status text;
  current_role text;
begin
  if auth.uid() is null then
    raise exception 'Sign in is required';
  end if;

  if p_code is null or char_length(btrim(p_code)) < 8 or char_length(btrim(p_code)) > 128 then
    return false;
  end if;

  select registration_code_hash
    into saved_hash
  from public.msmi_app_settings
  where id = 1;

  if saved_hash is null then
    return false;
  end if;

  supplied_hash := encode(
    digest(convert_to(btrim(p_code), 'UTF8'), 'sha256'),
    'hex'
  );

  if saved_hash <> supplied_hash then
    return false;
  end if;

  select status, role
    into current_status, current_role
  from public.profiles
  where id = auth.uid()
  for update;

  if not found then
    raise exception 'User profile was not created';
  end if;

  if current_role = 'admin' or current_status = 'approved' then
    return true;
  end if;

  if current_status <> 'pending' then
    raise exception 'This account is not eligible for automatic activation';
  end if;

  update public.profiles
     set status = 'approved'
   where id = auth.uid();

  return true;
end;
$$;

revoke all on function public.msmimusic_activate_registration_code(text) from public, anon;
grant execute on function public.msmimusic_activate_registration_code(text) to authenticated;

-- Admin-managed uploads live in Supabase Storage, not in the public GitHub repo.
create table if not exists public.music_uploaded_songs (
  id uuid primary key default gen_random_uuid(),
  storage_path text not null unique,
  artwork_path text,
  title text not null,
  artist text not null default 'Unknown Artist',
  album text not null default 'MSMI Uploads',
  mime_type text not null default 'audio/mpeg',
  file_size bigint not null default 0 check (file_size >= 0),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now()
);

alter table public.music_uploaded_songs enable row level security;
grant select, insert, delete on public.music_uploaded_songs to authenticated;

drop policy if exists "MSMI signed-in users can read uploaded songs" on public.music_uploaded_songs;
create policy "MSMI signed-in users can read uploaded songs"
on public.music_uploaded_songs for select to authenticated
using (true);

drop policy if exists "MSMI admins can add uploaded songs" on public.music_uploaded_songs;
create policy "MSMI admins can add uploaded songs"
on public.music_uploaded_songs for insert to authenticated
with check (public.msmimusic_is_admin() and created_by = auth.uid());

drop policy if exists "MSMI admins can delete uploaded songs" on public.music_uploaded_songs;
create policy "MSMI admins can delete uploaded songs"
on public.music_uploaded_songs for delete to authenticated
using (public.msmimusic_is_admin());

-- Public read URLs are used for streaming. Only approved admins can write/delete objects.
insert into storage.buckets (id, name, public, file_size_limit)
values ('msmi-music', 'msmi-music', true, 262144000)
on conflict (id) do update
set public = true,
    file_size_limit = 262144000;

drop policy if exists "MSMI admins upload music objects" on storage.objects;
create policy "MSMI admins upload music objects"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'msmi-music'
  and public.msmimusic_is_admin()
);

drop policy if exists "MSMI admins delete music objects" on storage.objects;
create policy "MSMI admins delete music objects"
on storage.objects for delete to authenticated
using (
  bucket_id = 'msmi-music'
  and public.msmimusic_is_admin()
);

-- Admins can browse all shared playlists and moderate any playlist.
grant select on public.music_playlists to authenticated;
drop policy if exists "MSMI admins can view all playlists" on public.music_playlists;
create policy "MSMI admins can view all playlists"
on public.music_playlists for select to authenticated
using (public.msmimusic_is_admin());

-- Owners can delete their playlists; admins can moderate any playlist.
grant delete on public.music_playlists to authenticated;
grant delete on public.music_playlist_songs to authenticated;

drop policy if exists "MSMI owners and admins can delete playlists" on public.music_playlists;
create policy "MSMI owners and admins can delete playlists"
on public.music_playlists for delete to authenticated
using (
  user_id = auth.uid()
  or public.msmimusic_is_admin()
);

drop policy if exists "MSMI owners and admins can delete playlist songs" on public.music_playlist_songs;
create policy "MSMI owners and admins can delete playlist songs"
on public.music_playlist_songs for delete to authenticated
using (
  exists (
    select 1
    from public.music_playlists p
    where p.id = playlist_id
      and (p.user_id = auth.uid() or public.msmimusic_is_admin())
  )
);
