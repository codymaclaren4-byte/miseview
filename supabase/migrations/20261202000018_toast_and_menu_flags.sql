-- Toast connections (restaurant's own Standard API access credentials) and menu items added from the POS.

alter table public.pos_connections drop constraint pos_connections_provider_check,
  add constraint pos_connections_provider_check check (provider in ('square', 'toast'));
-- Which reading of Toast's selection price matched the checks' own totals (chosen from the data, re-checked every sync).
alter table public.pos_connections add column price_mode text check (price_mode in ('line', 'line+mods', 'unit', 'unit+mods'));
alter table public.sales_imports drop constraint sales_imports_source_check,
  add constraint sales_imports_source_check check (source in ('file', 'square', 'toast'));

-- Menu items the POS sync added on its own: they start incomplete (no parts yet) and are flagged in the app.
alter table public.menu_items
  add column source text check (source in ('square', 'toast', 'file')),
  add column auto_added_at timestamptz;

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
    delete from public.sales_imports where org_id = p_org and location_id = p_location and source = p_source
      and period_start <= p_day and period_end >= p_day;
    return 'file';
  end if;

  select count(*), count(*) filter (where file_sha256 = p_sha) into v_old, v_same
  from public.sales_imports where org_id = p_org and location_id = p_location and source = p_source
    and period_start <= p_day and period_end >= p_day;
  if v_old = 1 and v_same = 1 then return 'same'; end if;

  delete from public.sales_imports where org_id = p_org and location_id = p_location and source = p_source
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
