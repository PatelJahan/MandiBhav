-- Scale MandiBhav for 17,000+ live Agmarknet rows across all produces & states

-- 1. Allow 'Other' category in public.commodities
alter table public.commodities drop constraint if exists commodities_category_check;
alter table public.commodities add constraint commodities_category_check
  check (category in ('Vegetables', 'Fruits', 'Grains', 'Pulses', 'Spices', 'Oilseeds & Cash Crops', 'Other'));

-- 2. Update SELECT RLS policy on mandi_prices so public government Agmarknet rows are readable by guests & authenticated users
drop policy if exists "mandi_prices_select_demo_or_auth" on public.mandi_prices;
create policy "mandi_prices_select_demo_or_auth"
  on public.mandi_prices
  for select
  to anon, authenticated
  using (
    is_demo = true
    or source = 'Agmarknet (data.gov.in)'
    or (select auth.uid()) is not null
  );

-- 3. Composite indexes for fast server-side filtering across 15,000+ rows
create index if not exists mandi_prices_demo_cat_crop_date_idx
  on public.mandi_prices (is_demo, category, crop, reported_date desc);
create index if not exists mandi_prices_demo_state_dist_idx
  on public.mandi_prices (is_demo, state, district);
create index if not exists mandi_prices_crop_modal_idx
  on public.mandi_prices (crop, modal_price desc);

-- 4. SECURITY INVOKER RPC for facets (counts, categories, crops, states, districts)
create or replace function public.get_mandi_facets(
  p_include_demo boolean default false,
  p_category text default 'All',
  p_state text default 'All'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_total_live integer := 0;
  v_total_demo integer := 0;
  v_latest_date date;
  v_categories jsonb := '[]'::jsonb;
  v_crops jsonb := '[]'::jsonb;
  v_states jsonb := '[]'::jsonb;
  v_districts jsonb := '[]'::jsonb;
begin
  select
    count(*) filter (where is_demo = false)::integer,
    count(*) filter (where is_demo = true)::integer,
    max(reported_date) filter (where p_include_demo or is_demo = false)
  into v_total_live, v_total_demo, v_latest_date
  from public.mandi_prices;

  select coalesce(jsonb_agg(row_to_json(t) order by t.cnt desc, t.category asc), '[]'::jsonb)
  into v_categories
  from (
    select category, count(*)::integer as cnt
    from public.mandi_prices
    where (p_include_demo or is_demo = false)
    group by category
  ) t;

  select coalesce(jsonb_agg(row_to_json(t) order by t.cnt desc, t.crop asc), '[]'::jsonb)
  into v_crops
  from (
    select
      m.crop,
      max(m.category) as category,
      coalesce(max(c.emoji), '🌱') as emoji,
      count(*)::integer as cnt
    from public.mandi_prices m
    left join public.commodities c on c.name = m.crop
    where (p_include_demo or m.is_demo = false)
      and (p_category = 'All' or m.category = p_category)
    group by m.crop
  ) t;

  select coalesce(jsonb_agg(s.state order by s.state asc), '[]'::jsonb)
  into v_states
  from (
    select distinct state
    from public.mandi_prices
    where (p_include_demo or is_demo = false)
  ) s;

  select coalesce(jsonb_agg(d.district order by d.district asc), '[]'::jsonb)
  into v_districts
  from (
    select distinct district
    from public.mandi_prices
    where (p_include_demo or is_demo = false)
      and (p_state = 'All' or state = p_state)
  ) d;

  return jsonb_build_object(
    'total_live', v_total_live,
    'total_demo', v_total_demo,
    'latest_date', v_latest_date,
    'categories', v_categories,
    'crops', v_crops,
    'states', v_states,
    'districts', v_districts
  );
end;
$$;

revoke all on function public.get_mandi_facets(boolean, text, text) from public;
grant execute on function public.get_mandi_facets(boolean, text, text) to anon, authenticated;
