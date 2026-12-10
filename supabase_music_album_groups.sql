-- MSMI MUSIC: admin-managed movie/album grouping for GitHub and Supabase songs.
-- Run once in Supabase Dashboard > SQL Editor after supabase_music_management.sql.
-- Each row maps one song path to a movie/album group. Only published rows are visible to users.

create table if not exists public.music_album_groups (
  song_path text primary key,
  movie_title text not null check (char_length(btrim(movie_title)) between 1 and 180),
  album_title text not null default '',
  artist text not null default 'Various Artists',
  artwork_url text,
  published boolean not null default false,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create index if not exists music_album_groups_published_movie_idx
  on public.music_album_groups (published, movie_title);

alter table public.music_album_groups enable row level security;
grant select, insert, update, delete on public.music_album_groups to authenticated;

drop policy if exists "MSMI users can read published album groups" on public.music_album_groups;
create policy "MSMI users can read published album groups"
on public.music_album_groups for select to authenticated
using (published = true or public.msmimusic_is_admin());

drop policy if exists "MSMI admins can insert album groups" on public.music_album_groups;
create policy "MSMI admins can insert album groups"
on public.music_album_groups for insert to authenticated
with check (public.msmimusic_is_admin() and updated_by = auth.uid());

drop policy if exists "MSMI admins can update album groups" on public.music_album_groups;
create policy "MSMI admins can update album groups"
on public.music_album_groups for update to authenticated
using (public.msmimusic_is_admin())
with check (public.msmimusic_is_admin() and updated_by = auth.uid());

drop policy if exists "MSMI admins can delete album groups" on public.music_album_groups;
create policy "MSMI admins can delete album groups"
on public.music_album_groups for delete to authenticated
using (public.msmimusic_is_admin());

create or replace function public.msmimusic_touch_album_group_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists msmimusic_album_groups_touch_updated_at on public.music_album_groups;
create trigger msmimusic_album_groups_touch_updated_at
before update on public.music_album_groups
for each row execute function public.msmimusic_touch_album_group_updated_at();
