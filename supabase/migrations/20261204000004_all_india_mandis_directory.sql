-- Expand public.mandi_directory for all 4,050+ Indian Agmarknet mandis across 36 States & UTs

alter table public.mandi_directory
  add column if not exists mandi_name_hi text not null default '',
  add column if not exists source text not null default 'Agmarknet';

create index if not exists mandi_directory_region_idx
  on public.mandi_directory (region);
create index if not exists mandi_directory_state_dist_idx
  on public.mandi_directory (state, district);
create index if not exists mandi_directory_name_idx
  on public.mandi_directory (mandi_name);

create or replace function public.get_directory_facets(
  p_region text default 'All',
  p_state text default 'All'
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_total_mandis integer := 0;
  v_total_states integer := 0;
  v_total_districts integer := 0;
  v_regions jsonb := '[]'::jsonb;
  v_states jsonb := '[]'::jsonb;
  v_districts jsonb := '[]'::jsonb;
begin
  select
    count(*)::integer,
    count(distinct state)::integer,
    count(distinct (state || '|' || district))::integer
  into v_total_mandis, v_total_states, v_total_districts
  from public.mandi_directory;

  select coalesce(jsonb_agg(row_to_json(t) order by t.cnt desc, t.region asc), '[]'::jsonb)
  into v_regions
  from (
    select region, count(*)::integer as cnt
    from public.mandi_directory
    group by region
  ) t;

  select coalesce(jsonb_agg(row_to_json(t) order by t.state asc), '[]'::jsonb)
  into v_states
  from (
    select state, count(*)::integer as cnt
    from public.mandi_directory
    where (p_region = 'All' or region = p_region)
    group by state
  ) t;

  select coalesce(jsonb_agg(d.district order by d.district asc), '[]'::jsonb)
  into v_districts
  from (
    select distinct district
    from public.mandi_directory
    where (p_region = 'All' or region = p_region)
      and (p_state = 'All' or state = p_state)
  ) d;

  return jsonb_build_object(
    'total_mandis', v_total_mandis,
    'total_states', v_total_states,
    'total_districts', v_total_districts,
    'regions', v_regions,
    'states', v_states,
    'districts', v_districts
  );
end;
$$;

revoke all on function public.get_directory_facets(text, text) from public;
grant execute on function public.get_directory_facets(text, text) to anon, authenticated;
