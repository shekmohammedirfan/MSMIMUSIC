-- MSMIMUSIC: admin-managed common registration code.
-- Run this once in Supabase Dashboard > SQL Editor.
-- Existing username/password logins are unchanged.
-- New users must pass this code before submitting a registration request.
-- New registrations still start as pending and require admin approval.

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create or replace function public.msmimusic_is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, extensions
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

create table if not exists public.msmi_app_settings (
  id smallint primary key default 1 check (id = 1),
  registration_code_hash text,
  updated_at timestamptz not null default now()
);

alter table public.msmi_app_settings enable row level security;

-- No direct table access. The RPC functions below are the only interface.
revoke all on table public.msmi_app_settings from public, anon, authenticated;

insert into public.msmi_app_settings (id, registration_code_hash)
values (1, null)
on conflict (id) do nothing;

create or replace function public.msmimusic_validate_registration_code(
  p_code text
)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  saved_hash text;
  supplied_hash text;
begin
  if p_code is null then
    return false;
  end if;

  if char_length(btrim(p_code)) < 8 or char_length(btrim(p_code)) > 128 then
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

  return saved_hash = supplied_hash;
end;
$$;

revoke all on function public.msmimusic_validate_registration_code(text) from public;
grant execute on function public.msmimusic_validate_registration_code(text) to anon, authenticated;

create or replace function public.msmimusic_set_registration_code(
  p_code text
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public, extensions
as $$
declare
  normalized_code text;
  new_hash text;
begin
  if not public.msmimusic_is_admin() then
    raise exception 'Admin permission required';
  end if;

  normalized_code := btrim(coalesce(p_code, ''));

  -- An empty value disables code-based new registrations.
  if normalized_code = '' then
    insert into public.msmi_app_settings (id, registration_code_hash, updated_at)
    values (1, null, now())
    on conflict (id) do update
      set registration_code_hash = null,
          updated_at = now();
    return true;
  end if;

  if char_length(normalized_code) < 8 or char_length(normalized_code) > 128 then
    raise exception 'The common registration code must be 8 to 128 characters';
  end if;

  new_hash := encode(
    digest(convert_to(normalized_code, 'UTF8'), 'sha256'),
    'hex'
  );

  insert into public.msmi_app_settings (id, registration_code_hash, updated_at)
  values (1, new_hash, now())
  on conflict (id) do update
    set registration_code_hash = excluded.registration_code_hash,
        updated_at = now();

  return true;
end;
$$;

revoke all on function public.msmimusic_set_registration_code(text) from public;
grant execute on function public.msmimusic_set_registration_code(text) to authenticated;

create or replace function public.msmimusic_get_registration_code_status()
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if not public.msmimusic_is_admin() then
    raise exception 'Admin permission required';
  end if;

  return coalesce(
    (select registration_code_hash is not null
       from public.msmi_app_settings
      where id = 1),
    false
  );
end;
$$;

revoke all on function public.msmimusic_get_registration_code_status() from public;
grant execute on function public.msmimusic_get_registration_code_status() to authenticated;
