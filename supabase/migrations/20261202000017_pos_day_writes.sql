-- POS day writes are all-or-nothing, and "an uploaded file wins" is enforced in the database.
-- A per-location advisory lock serializes POS day writes against file imports for the same location.

alter table public.pos_connections add column resync_from date; -- re-pull from here on the next sync (e.g. a file was deleted)

-- Replace one POS day at one location. Returns 'file' (a file covers the day: POS rows removed), 'same' (unchanged),
-- 'changed' (written) or 'cleared' (no sales that day: POS rows removed). Called by the server (service role) only.
create function public.replace_pos_day(p_org uuid, p_location uuid, p_day date, p_source text, p_sha text,
                                       p_file_name text, p_net numeric, p_rows jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_import uuid;
  v_old int;
  v_same int;
begin
  if p_source not in ('square') then raise exception 'unknown source'; end if;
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
  -- Same content saved earlier under another day/location can't exist (the sha includes both), but a stale row with
  -- this sha (e.g. from an interrupted run) is removed by the delete above.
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
revoke execute on function public.replace_pos_day(uuid, uuid, date, text, text, text, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.replace_pos_day(uuid, uuid, date, text, text, text, numeric, jsonb) to service_role;

-- After a file import is saved: remove POS days it covers, under the same lock (closes the race with a running sync).
create function public.drop_pos_days(p_org uuid, p_location uuid, p_from date, p_to date)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || p_location::text, 0));
  delete from public.sales_imports where org_id = p_org and location_id = p_location and source <> 'file'
    and period_start <= p_to and period_end >= p_from;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.drop_pos_days(uuid, uuid, date, date) from public, anon, authenticated;
grant execute on function public.drop_pos_days(uuid, uuid, date, date) to service_role;
