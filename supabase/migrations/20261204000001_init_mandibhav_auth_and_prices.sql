-- MandiBhav Authentication & Price Records Schema
-- Safe, idempotent migration for PostgreSQL / Supabase

-- 1. Create role enum
do $$
begin
  if not exists (select 1 from pg_type where typname = 'user_role' and typnamespace = 'public'::regnamespace) then
    create type public.user_role as enum (
      'Farmer',
      'FPO Coordinator',
      'Agri-commodity Trader'
    );
  end if;
end $$;

-- 2. Profiles table (1:1 with auth.users; passwords remain hashed in auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  email text not null,
  mobile_number text not null,
  role public.user_role not null,
  created_at timestamptz not null default now(),
  last_login_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint profiles_full_name_len check (char_length(trim(full_name)) between 2 and 100),
  constraint profiles_email_lowercase check (email = lower(email)),
  constraint profiles_email_format check (email ~* '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$'),
  constraint profiles_mobile_format check (mobile_number ~ '^[6-9][0-9]{9}$'),
  constraint profiles_email_unique unique (email),
  constraint profiles_mobile_unique unique (mobile_number)
);

create index if not exists profiles_role_idx on public.profiles (role);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row
  execute function public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.profiles force row level security;

revoke all on table public.profiles from public, anon, authenticated;
grant select on table public.profiles to authenticated;
grant update (full_name) on table public.profiles to authenticated;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own"
  on public.profiles
  for select
  to authenticated
  using ((select auth.uid()) = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

-- 3. Mandi price records table (supports demo data + authenticated user submissions)
create table if not exists public.mandi_prices (
  id bigint generated always as identity primary key,
  crop text not null,
  mandi text not null,
  state text not null,
  district text not null,
  min_price integer not null,
  max_price integer not null,
  modal_price integer not null,
  reported_date date not null,
  is_demo boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mandi_prices_min_positive check (min_price > 0),
  constraint mandi_prices_max_ge_min check (max_price >= min_price),
  constraint mandi_prices_modal_range check (modal_price between min_price and max_price)
);

create index if not exists mandi_prices_crop_idx on public.mandi_prices (crop);
create index if not exists mandi_prices_state_idx on public.mandi_prices (state);
create index if not exists mandi_prices_created_by_idx on public.mandi_prices (created_by);

drop trigger if exists mandi_prices_set_updated_at on public.mandi_prices;
create trigger mandi_prices_set_updated_at
  before update on public.mandi_prices
  for each row
  execute function public.set_updated_at();

alter table public.mandi_prices enable row level security;
alter table public.mandi_prices force row level security;

revoke all on table public.mandi_prices from public, anon, authenticated;
grant select on table public.mandi_prices to anon, authenticated;
grant insert (crop, mandi, state, district, min_price, max_price, modal_price, reported_date, created_by) on table public.mandi_prices to authenticated;
grant update (crop, mandi, state, district, min_price, max_price, modal_price, reported_date) on table public.mandi_prices to authenticated;
grant delete on table public.mandi_prices to authenticated;

drop policy if exists "mandi_prices_select_demo_or_auth" on public.mandi_prices;
create policy "mandi_prices_select_demo_or_auth"
  on public.mandi_prices
  for select
  to anon, authenticated
  using (is_demo = true or (select auth.uid()) is not null);

drop policy if exists "mandi_prices_insert_own" on public.mandi_prices;
create policy "mandi_prices_insert_own"
  on public.mandi_prices
  for insert
  to authenticated
  with check (is_demo = false and (select auth.uid()) = created_by);

drop policy if exists "mandi_prices_update_own" on public.mandi_prices;
create policy "mandi_prices_update_own"
  on public.mandi_prices
  for update
  to authenticated
  using ((select auth.uid()) = created_by and is_demo = false)
  with check ((select auth.uid()) = created_by and is_demo = false);

drop policy if exists "mandi_prices_delete_own" on public.mandi_prices;
create policy "mandi_prices_delete_own"
  on public.mandi_prices
  for delete
  to authenticated
  using ((select auth.uid()) = created_by and is_demo = false);
