-- Review fixes for POS sync + automatic menu items.

-- POS menu items MiseView has already seen: only items never seen before are added automatically, so an item
-- someone deleted (merchandise, a modifier) doesn't come back the next day. Server (service role) only.
create table public.pos_menu_seen (
  org_id    uuid not null references public.organizations (id) on delete cascade,
  provider  text not null check (provider in ('square', 'toast')),
  item_key  text not null check (char_length(item_key) between 1 and 200),
  first_seen_at timestamptz not null default now(),
  primary key (org_id, provider, item_key)
);
alter table public.pos_menu_seen enable row level security;
revoke all on public.pos_menu_seen from anon, authenticated;
grant all on public.pos_menu_seen to service_role;

-- One POS per location at a time: a day written by the current POS replaces any other POS's synced day there
-- (e.g. after moving a location from Square to Toast), so the two are never counted together.
create or replace function public.replace_pos_day(p_org uuid, p_location uuid, p_day date, p_source text, p_sha text,
                                                  p_file_name text, p_net numeric, p_rows jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_import uuid;
  v_old int;
  v_same int;
begin
  if p_source not in ('square', 'toast') then raise exception 'unknown source'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || p_location::text, 0));

  if exists (select 1 from public.sales_imports where org_id = p_org and location_id = p_location and source = 'file'
             and period_start <= p_day and period_end >= p_day) then
    delete from public.sales_imports where org_id = p_org and location_id = p_location and source <> 'file'
      and period_start <= p_day and period_end >= p_day;
    return 'file';
  end if;

  select count(*), count(*) filter (where file_sha256 = p_sha and source = p_source) into v_old, v_same
  from public.sales_imports where org_id = p_org and location_id = p_location and source <> 'file'
    and period_start <= p_day and period_end >= p_day;
  if v_old = 1 and v_same = 1 then return 'same'; end if;

  delete from public.sales_imports where org_id = p_org and location_id = p_location and source <> 'file'
    and period_start <= p_day and period_end >= p_day;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    return case when v_old > 0 then 'cleared' else 'same' end;
  end if;
  insert into public.sales_imports (org_id, location_id, source, file_name, file_sha256, mapping, period_start, period_end, row_count, net_sales)
  values (p_org, p_location, p_source, left(p_file_name, 200), p_sha, '{}'::jsonb, p_day, p_day, jsonb_array_length(p_rows), p_net)
  returning id into v_import;
  insert into public.sales_lines (org_id, import_id, location_id, sale_date, item_name, item_key, menu_item_id, quantity, net_sales)
  select p_org, v_import, p_location, p_day, r.item_name, r.item_key,
         (select m.id from public.menu_items m where m.id = r.menu_item_id and m.org_id = p_org), r.quantity, r.net_sales
  from jsonb_to_recordset(p_rows) as r(item_name text, item_key text, menu_item_id uuid, quantity numeric, net_sales numeric);
  return 'changed';
end;
$$;

-- Matching sales to newly added menu items never overrides a "bar drink" / "not food sales" mark.
create or replace function public.match_sales_to_menu(p_org uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  update public.sales_lines s set menu_item_id = m.id, matched_at = now()
  from public.menu_items m
  where s.org_id = p_org and m.org_id = p_org and s.menu_item_id is null and s.item_key = m.name_key
    and not exists (select 1 from public.sales_item_settings st where st.org_id = p_org and st.item_key = s.item_key);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
