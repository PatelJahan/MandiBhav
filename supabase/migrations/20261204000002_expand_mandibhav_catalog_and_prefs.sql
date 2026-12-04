-- Expand MandiBhav schema with categories, varieties, directory, favourites, preferences, and sync logs

-- 1. Expand public.mandi_prices
alter table public.mandi_prices
  add column if not exists category text not null default 'Vegetables',
  add column if not exists variety text not null default 'FAQ',
  add column if not exists grade text not null default 'FAQ',
  add column if not exists source text not null default 'Community Submission',
  add column if not exists fetched_at timestamptz,
  add column if not exists external_key text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'mandi_prices_external_key_unique'
      and conrelid = 'public.mandi_prices'::regclass
  ) then
    alter table public.mandi_prices
      add constraint mandi_prices_external_key_unique unique (external_key);
  end if;
end $$;

create index if not exists mandi_prices_category_idx on public.mandi_prices (category);
create index if not exists mandi_prices_district_idx on public.mandi_prices (district);
create index if not exists mandi_prices_reported_date_idx on public.mandi_prices (reported_date desc);
create index if not exists mandi_prices_source_idx on public.mandi_prices (source);

-- Update existing demo rows with accurate category & source
update public.mandi_prices
set
  category = case
    when crop in ('Tomato', 'Onion', 'Potato') then 'Vegetables'
    when crop in ('Wheat') then 'Grains'
    else category
  end,
  source = 'Demonstration Data'
where is_demo = true;

-- Refresh column grants for mandi_prices
grant insert (crop, category, mandi, state, district, variety, grade, min_price, max_price, modal_price, reported_date, source, created_by)
  on table public.mandi_prices to authenticated;
grant update (crop, category, mandi, state, district, variety, grade, min_price, max_price, modal_price, reported_date)
  on table public.mandi_prices to authenticated;

-- 2. Commodities catalog (vegetables, fruits, grains, pulses, spices, oilseeds)
create table if not exists public.commodities (
  id bigint generated always as identity primary key,
  name text not null unique,
  category text not null check (category in ('Vegetables', 'Fruits', 'Grains', 'Pulses', 'Spices', 'Oilseeds & Cash Crops')),
  emoji text not null default '🌱',
  unit text not null default 'INR/quintal'
);

alter table public.commodities enable row level security;
alter table public.commodities force row level security;
revoke all on table public.commodities from public, anon, authenticated;
grant select on table public.commodities to anon, authenticated;

drop policy if exists "commodities_select_all" on public.commodities;
create policy "commodities_select_all"
  on public.commodities
  for select
  to anon, authenticated
  using (true);

insert into public.commodities (name, category, emoji) values
  ('Tomato', 'Vegetables', '🍅'),
  ('Onion', 'Vegetables', '🧅'),
  ('Potato', 'Vegetables', '🥔'),
  ('Brinjal', 'Vegetables', '🍆'),
  ('Cabbage', 'Vegetables', '🥬'),
  ('Cauliflower', 'Vegetables', '🥦'),
  ('Bhindi(Ladies Finger)', 'Vegetables', '🫑'),
  ('Green Chilli', 'Vegetables', '🌶️'),
  ('Carrot', 'Vegetables', '🥕'),
  ('Peas Wet', 'Vegetables', '🫛'),
  ('Bottle gourd', 'Vegetables', '🥒'),
  ('Cucumber(Kheera)', 'Vegetables', '🥒'),
  ('Apple', 'Fruits', '🍎'),
  ('Banana', 'Fruits', '🍌'),
  ('Mango', 'Fruits', '🥭'),
  ('Pomegranate', 'Fruits', '🍇'),
  ('Orange', 'Fruits', '🍊'),
  ('Papaya', 'Fruits', '🍈'),
  ('Grapes', 'Fruits', '🍇'),
  ('Water Melon', 'Fruits', '🍉'),
  ('Wheat', 'Grains', '🌾'),
  ('Paddy(Dhan)(Common)', 'Grains', '🌾'),
  ('Rice', 'Grains', '🍚'),
  ('Maize', 'Grains', '🌽'),
  ('Bajra(Pearl Millet/Cumbu)', 'Grains', '🌾'),
  ('Jowar(Sorghum)', 'Grains', '🌾'),
  ('Ragi (Finger Millet)', 'Grains', '🌾'),
  ('Barley (Jau)', 'Grains', '🌾'),
  ('Bengal Gram(Gram)(Whole)', 'Pulses', '🫘'),
  ('Arhar (Tur/Red Gram)(Whole)', 'Pulses', '🫘'),
  ('Green Gram(Moong)(Whole)', 'Pulses', '🫘'),
  ('Black Gram (Urd Beans)(Whole)', 'Pulses', '🫘'),
  ('Lentil (Masur)(Whole)', 'Pulses', '🫘'),
  ('Kabuli Chana(Chickpeas-White)', 'Pulses', '🫘'),
  ('Turmeric', 'Spices', '🟡'),
  ('Dry Chillies', 'Spices', '🌶️'),
  ('Garlic', 'Spices', '🧄'),
  ('Ginger(Green)', 'Spices', '🫚'),
  ('Coriander(Leaves)', 'Spices', '🌿'),
  ('Cumin Seed(Jeera)', 'Spices', '🌿'),
  ('Black Pepper', 'Spices', '⚫'),
  ('Soyabean', 'Oilseeds & Cash Crops', '🌱'),
  ('Mustard', 'Oilseeds & Cash Crops', '🌼'),
  ('Groundnut', 'Oilseeds & Cash Crops', '🥜'),
  ('Cotton', 'Oilseeds & Cash Crops', '☁️'),
  ('Sugarcane', 'Oilseeds & Cash Crops', '🎋')
on conflict (name) do update set
  category = excluded.category,
  emoji = excluded.emoji;

-- 3. Major Indian mandis directory
create table if not exists public.mandi_directory (
  id bigint generated always as identity primary key,
  mandi_name text not null,
  district text not null,
  state text not null,
  region text not null,
  unique (mandi_name, state)
);

create index if not exists mandi_directory_state_idx on public.mandi_directory (state);

alter table public.mandi_directory enable row level security;
alter table public.mandi_directory force row level security;
revoke all on table public.mandi_directory from public, anon, authenticated;
grant select on table public.mandi_directory to anon, authenticated;

drop policy if exists "mandi_directory_select_all" on public.mandi_directory;
create policy "mandi_directory_select_all"
  on public.mandi_directory
  for select
  to anon, authenticated
  using (true);

insert into public.mandi_directory (mandi_name, district, state, region) values
  ('Azadpur Mandi', 'North Delhi', 'NCT of Delhi', 'North'),
  ('Okhla Mandi', 'South Delhi', 'NCT of Delhi', 'North'),
  ('Lasalgaon APMC', 'Nashik', 'Maharashtra', 'West'),
  ('Vashi (Mumbai) APMC', 'Thane', 'Maharashtra', 'West'),
  ('Pune (Gultekdi) APMC', 'Pune', 'Maharashtra', 'West'),
  ('Nashik APMC', 'Nashik', 'Maharashtra', 'West'),
  ('Nagpur APMC', 'Nagpur', 'Maharashtra', 'West'),
  ('Solapur APMC', 'Solapur', 'Maharashtra', 'West'),
  ('Kolar APMC', 'Kolar', 'Karnataka', 'South'),
  ('Bengaluru (Yeshwanthpur) APMC', 'Bengaluru', 'Karnataka', 'South'),
  ('Hubballi APMC', 'Dharwad', 'Karnataka', 'South'),
  ('Mysuru APMC', 'Mysuru', 'Karnataka', 'South'),
  ('Bidar APMC', 'Bidar', 'Karnataka', 'South'),
  ('Belagavi APMC', 'Belagavi', 'Karnataka', 'South'),
  ('Koyambedu Market', 'Chennai', 'Tamil Nadu', 'South'),
  ('Hosur APMC', 'Krishnagiri', 'Tamil Nadu', 'South'),
  ('Oddanchatram Market', 'Dindigul', 'Tamil Nadu', 'South'),
  ('Erode Turmeric Market', 'Erode', 'Tamil Nadu', 'South'),
  ('Ooty Uzhavar Sandhai', 'Nilgiris', 'Tamil Nadu', 'South'),
  ('Madanapalle Market', 'Annamayya', 'Andhra Pradesh', 'South'),
  ('Guntur Mirchi Yard', 'Guntur', 'Andhra Pradesh', 'South'),
  ('Kurnool Market', 'Kurnool', 'Andhra Pradesh', 'South'),
  ('Bowenpally Market', 'Hyderabad', 'Telangana', 'South'),
  ('Nizamabad Market', 'Nizamabad', 'Telangana', 'South'),
  ('Warangal Enam Market', 'Warangal', 'Telangana', 'South'),
  ('Unjha APMC', 'Mehsana', 'Gujarat', 'West'),
  ('Gondal APMC', 'Rajkot', 'Gujarat', 'West'),
  ('Rajkot APMC', 'Rajkot', 'Gujarat', 'West'),
  ('Surat APMC', 'Surat', 'Gujarat', 'West'),
  ('Ahmedabad (Naroda) APMC', 'Ahmedabad', 'Gujarat', 'West'),
  ('Indore Krishi Upaj Mandi', 'Indore', 'Madhya Pradesh', 'Central'),
  ('Neemuch Mandi', 'Neemuch', 'Madhya Pradesh', 'Central'),
  ('Bhopal Karond Mandi', 'Bhopal', 'Madhya Pradesh', 'Central'),
  ('Ujjain Mandi', 'Ujjain', 'Madhya Pradesh', 'Central'),
  ('Harsood APMC', 'Khandwa', 'Madhya Pradesh', 'Central'),
  ('Kota Bhama Shah Mandi', 'Kota', 'Rajasthan', 'North'),
  ('Jaipur (Muhana) Mandi', 'Jaipur', 'Rajasthan', 'North'),
  ('Jodhpur Krishi Mandi', 'Jodhpur', 'Rajasthan', 'North'),
  ('Agra Mandi', 'Agra', 'Uttar Pradesh', 'North'),
  ('Lucknow (Naveen) Mandi', 'Lucknow', 'Uttar Pradesh', 'North'),
  ('Kanpur (Chakeri) Mandi', 'Kanpur Nagar', 'Uttar Pradesh', 'North'),
  ('Varanasi (Paharia) Mandi', 'Varanasi', 'Uttar Pradesh', 'North'),
  ('Khanna Grain Market', 'Ludhiana', 'Punjab', 'North'),
  ('Amritsar (Bhagtanwala) Mandi', 'Amritsar', 'Punjab', 'North'),
  ('Karnal Anaj Mandi', 'Karnal', 'Haryana', 'North'),
  ('Hisar Mandi', 'Hisar', 'Haryana', 'North'),
  ('Patna (Bazar Samiti) Mandi', 'Patna', 'Bihar', 'East'),
  ('Siliguri Regulated Market', 'Darjeeling', 'West Bengal', 'East'),
  ('Burdwan Krishi Mandi', 'Purba Bardhaman', 'West Bengal', 'East'),
  ('Raipur Krishi Upaj Mandi', 'Raipur', 'Chhattisgarh', 'Central'),
  ('Bhubaneswar (Aiginia) Mandi', 'Khordha', 'Odisha', 'East'),
  ('Ernakulam Market', 'Ernakulam', 'Kerala', 'South'),
  ('Pamposh / Guwahati Fancy Bazar', 'Kamrup Metro', 'Assam', 'Northeast')
on conflict (mandi_name, state) do nothing;

-- 4. User favourites (saved crops & mandis)
create table if not exists public.user_favorites (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_type text not null check (item_type in ('crop', 'mandi')),
  crop text not null default '',
  mandi text not null default '',
  state text not null default '',
  created_at timestamptz not null default now()
);

create unique index if not exists user_favorites_unique_idx
  on public.user_favorites (user_id, item_type, crop, mandi);
create index if not exists user_favorites_user_idx on public.user_favorites (user_id);

alter table public.user_favorites enable row level security;
alter table public.user_favorites force row level security;
revoke all on table public.user_favorites from public, anon, authenticated;
grant select, insert, delete on table public.user_favorites to authenticated;

drop policy if exists "user_favorites_select_own" on public.user_favorites;
create policy "user_favorites_select_own"
  on public.user_favorites
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_favorites_insert_own" on public.user_favorites;
create policy "user_favorites_insert_own"
  on public.user_favorites
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_favorites_delete_own" on public.user_favorites;
create policy "user_favorites_delete_own"
  on public.user_favorites
  for delete
  to authenticated
  using ((select auth.uid()) = user_id);

-- 5. User preferences (persisted filter/sort defaults)
create table if not exists public.user_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  preferred_state text not null default 'All',
  preferred_category text not null default 'All',
  preferred_crop text not null default '',
  preferred_sort text not null default 'mo-d',
  updated_at timestamptz not null default now()
);

drop trigger if exists user_preferences_set_updated_at on public.user_preferences;
create trigger user_preferences_set_updated_at
  before update on public.user_preferences
  for each row
  execute function public.set_updated_at();

alter table public.user_preferences enable row level security;
alter table public.user_preferences force row level security;
revoke all on table public.user_preferences from public, anon, authenticated;
grant select, insert, update on table public.user_preferences to authenticated;

drop policy if exists "user_preferences_select_own" on public.user_preferences;
create policy "user_preferences_select_own"
  on public.user_preferences
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "user_preferences_insert_own" on public.user_preferences;
create policy "user_preferences_insert_own"
  on public.user_preferences
  for insert
  to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "user_preferences_update_own" on public.user_preferences;
create policy "user_preferences_update_own"
  on public.user_preferences
  for update
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

-- 6. Sync logs for live Agmarknet data tracking
create table if not exists public.sync_logs (
  id bigint generated always as identity primary key,
  source text not null,
  status text not null,
  records_synced integer not null default 0,
  api_updated_at text,
  message text,
  created_at timestamptz not null default now()
);

alter table public.sync_logs enable row level security;
alter table public.sync_logs force row level security;
revoke all on table public.sync_logs from public, anon, authenticated;
grant select on table public.sync_logs to anon, authenticated;

drop policy if exists "sync_logs_select_all" on public.sync_logs;
create policy "sync_logs_select_all"
  on public.sync_logs
  for select
  to anon, authenticated
  using (true);
