-- Fixes from the 2026-12-01 full review: complete data at any size, AI spending, integrity, roles.

-- ---------------------------------------------------------------------------
-- 1) Sales summed in the database (no 1,000-row cut-off): one row per sold item.
-- ---------------------------------------------------------------------------
create or replace function public.sales_by_item(p_org uuid, p_from date, p_to date, p_location uuid default null, p_unmatched_only boolean default false)
returns table (menu_item_id uuid, item_key text, item_name text, quantity text, net_sales text, row_count integer)
language sql stable security invoker set search_path = '' as $$
  select s.menu_item_id, s.item_key, min(s.item_name), sum(s.quantity)::text, sum(s.net_sales)::text, count(*)::int
  from public.sales_lines s
  where s.org_id = p_org
    and (p_from is null or s.sale_date >= p_from) and (p_to is null or s.sale_date <= p_to)
    and (p_location is null or s.location_id = p_location)
    and (not p_unmatched_only or s.menu_item_id is null)
  group by s.menu_item_id, s.item_key
  order by s.item_key, s.menu_item_id;
$$;
revoke execute on function public.sales_by_item(uuid, date, date, uuid, boolean) from public, anon;
grant execute on function public.sales_by_item(uuid, date, date, uuid, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2) Price changes: compare with the previous *earlier-dated* purchase (two pack sizes on one invoice aren't a change).
-- ---------------------------------------------------------------------------
create or replace function public.price_changes_since(p_org uuid, p_since date)
returns table (ingredient_id uuid, latest text, latest_date date, previous text, previous_date date, supplier_name text)
language sql stable security invoker set search_path = '' as $$
  with p as (
    select l.ingredient_id, l.cost_per_base, i.invoice_date, i.supplier_name, i.approved_at, l.position
    from public.invoice_lines l
    join public.invoices i on i.id = l.invoice_id
    where l.org_id = p_org and i.org_id = p_org and i.status = 'approved' and i.invoice_date is not null
      and l.ingredient_id is not null and l.cost_per_base is not null and l.kind = 'product'
  ),
  latest as (
    select distinct on (ingredient_id) * from p order by ingredient_id, invoice_date desc, approved_at desc nulls last, position desc
  ),
  prev as (
    select distinct on (p.ingredient_id) p.* from p join latest a on a.ingredient_id = p.ingredient_id
    where p.invoice_date < a.invoice_date
    order by p.ingredient_id, p.invoice_date desc, p.approved_at desc nulls last, p.position desc
  )
  select a.ingredient_id, a.cost_per_base::text, a.invoice_date, b.cost_per_base::text, b.invoice_date, a.supplier_name
  from latest a join prev b on b.ingredient_id = a.ingredient_id
  where a.invoice_date >= p_since and a.cost_per_base <> b.cost_per_base;
$$;

-- Price history shows product lines only (a line changed to a credit or fee doesn't count as a price).
create or replace function public.ingredient_price_history(p_ingredient uuid)
returns table (invoice_date date, cost_per_base text, invoice_id uuid, supplier_name text, description text, unit_price text, quantity_unit text)
language sql stable security invoker set search_path = '' as $$
  select i.invoice_date, l.cost_per_base::text, i.id, i.supplier_name, l.description, l.unit_price::text, l.quantity_unit
  from public.invoice_lines l join public.invoices i on i.id = l.invoice_id
  where l.ingredient_id = p_ingredient and l.kind = 'product' and i.status = 'approved' and i.invoice_date is not null and l.cost_per_base is not null
  order by i.invoice_date desc, i.approved_at desc nulls last
  limit 200;
$$;

-- ---------------------------------------------------------------------------
-- 3) Integrity: remembered matches and invoice locations stay inside the organization.
-- ---------------------------------------------------------------------------
drop policy supplier_items_all on public.supplier_items;
create policy supplier_items_all on public.supplier_items for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id) and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = supplier_items.org_id));

drop policy invoices_update on public.invoices;
create policy invoices_update on public.invoices for update to authenticated
  using (public.can_purchase(org_id) and status = 'needs_review')
  with check (public.can_purchase(org_id) and status = 'needs_review'
    and exists (select 1 from public.locations l where l.id = location_id and l.org_id = invoices.org_id));

-- ---------------------------------------------------------------------------
-- 4) Audit log survives deleting an organization (kept for the record; only the server can read it then).
-- ---------------------------------------------------------------------------
alter table public.audit_log drop constraint if exists audit_log_org_id_fkey;

-- Inventory counts are recorded as the person who entered them (not settable).
revoke insert, update on public.inventory_counts from authenticated;
grant insert (org_id, location_id, count_date, food_value, note), update (count_date, food_value, note) on public.inventory_counts to authenticated;

-- ---------------------------------------------------------------------------
-- 5) AI spending: allowance follows the billed quantity (not locations a customer can add), and usage is
--    reserved atomically before each AI call, so parallel requests can't overshoot and failed calls still count.
-- ---------------------------------------------------------------------------
create or replace function public.ai_allowance(p_org uuid, p_feature text)
returns table (used integer, allowed integer)
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum(u.pages)::int from public.ai_usage u
              where u.org_id = p_org and u.feature = p_feature
                and u.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 0),
    coalesce((select (p.entitlements ->> (p_feature || '_pages_per_location_month'))::int * greatest(1, coalesce(s.quantity, 1))
              from public.subscriptions s join public.plans p on p.code = s.plan_code
              where s.org_id = p_org), 0);
$$;

-- Reserve `p_pages` of the monthly allowance. Returns the usage row id, or null when over the allowance.
create or replace function public.ai_reserve(p_org uuid, p_feature text, p_pages integer, p_invoice uuid default null)
returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  v_used integer; v_allowed integer; v_id bigint;
begin
  if p_pages is null or p_pages < 1 then raise exception 'pages must be positive' using errcode = '22023'; end if;
  perform 1 from public.subscriptions where org_id = p_org for update;   -- one reservation at a time per org
  select used, allowed into v_used, v_allowed from public.ai_allowance(p_org, p_feature);
  if v_allowed <= 0 or v_used + p_pages > v_allowed then return null; end if;
  insert into public.ai_usage (org_id, feature, pages, model, invoice_id) values (p_org, p_feature, p_pages, 'reserved', p_invoice)
  returning id into v_id;
  return v_id;
end;
$$;
-- Record what the call actually used on a reservation.
create or replace function public.ai_settle(p_id bigint, p_input bigint, p_output bigint, p_cost numeric, p_model text)
returns void language sql security definer set search_path = '' as $$
  update public.ai_usage set input_tokens = coalesce(p_input, 0), output_tokens = coalesce(p_output, 0),
    cost_usd = coalesce(p_cost, 0), model = coalesce(p_model, model) where id = p_id;
$$;
revoke execute on function public.ai_reserve(uuid, text, integer, uuid), public.ai_settle(bigint, bigint, bigint, numeric, text) from public, anon, authenticated;
grant execute on function public.ai_reserve(uuid, text, integer, uuid), public.ai_settle(bigint, bigint, bigint, numeric, text) to service_role;

-- ---------------------------------------------------------------------------
-- 6) Sales re-matched after a week froze count as newer data; weekly usage can belong to a location.
-- ---------------------------------------------------------------------------
alter table public.sales_lines add column matched_at timestamptz;
alter table public.ongoing_usage add column location_id uuid references public.locations (id) on delete cascade;
update public.ongoing_usage u set location_id = e.location_id from public.equipment e where e.id = u.equipment_id and u.location_id is null;
drop policy ongoing_usage_all on public.ongoing_usage;
create policy ongoing_usage_all on public.ongoing_usage for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id)
    and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = ongoing_usage.org_id)
    and (equipment_id is null or exists (select 1 from public.equipment e where e.id = equipment_id and e.org_id = ongoing_usage.org_id))
    and (location_id is null or exists (select 1 from public.locations l where l.id = location_id and l.org_id = ongoing_usage.org_id)));

-- "This is an invoice": a person can send a wrongly rejected document back to be read anyway.
alter table public.invoices add column user_confirmed boolean not null default false;

-- ---------------------------------------------------------------------------
-- 7) Atomic replace of a fryer's fried items and an equipment's weekly usage (no half-saved state).
-- ---------------------------------------------------------------------------
create or replace function public.replace_equipment_items(p_org uuid, p_equipment uuid, p_items jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare v jsonb;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 100 then raise exception 'Invalid items.' using errcode = '22023'; end if;
  delete from public.equipment_menu_items where equipment_id = p_equipment and org_id = p_org;
  for v in select value from jsonb_array_elements(p_items) loop
    insert into public.equipment_menu_items (org_id, equipment_id, menu_item_id, fried_qty, fried_unit)
    values (p_org, p_equipment, (v ->> 'menu_item_id')::uuid, (v ->> 'fried_qty')::numeric, v ->> 'fried_unit');
  end loop;
end;
$$;
create or replace function public.replace_equipment_usage(p_org uuid, p_equipment uuid, p_location uuid, p_note text, p_items jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare v jsonb;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 30 then raise exception 'Invalid items.' using errcode = '22023'; end if;
  delete from public.ongoing_usage where equipment_id = p_equipment and org_id = p_org;
  for v in select value from jsonb_array_elements(p_items) loop
    insert into public.ongoing_usage (org_id, ingredient_id, quantity, unit, equipment_id, location_id, note)
    values (p_org, (v ->> 'ingredient_id')::uuid, (v ->> 'quantity')::numeric, v ->> 'unit', p_equipment, p_location, left(p_note, 200));
  end loop;
end;
$$;
revoke execute on function public.replace_equipment_items(uuid, uuid, jsonb), public.replace_equipment_usage(uuid, uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.replace_equipment_items(uuid, uuid, jsonb), public.replace_equipment_usage(uuid, uuid, uuid, text, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 8) Deleting menu items, recipes and ingredients: owners and managers only (chefs edit, they don't delete).
--    A menu item's own parts list (plate) can still be removed by whoever saves the menu item.
-- ---------------------------------------------------------------------------
drop policy ingredients_all on public.ingredients;
create policy ingredients_select on public.ingredients for select to authenticated using (public.can_purchase(org_id));
create policy ingredients_insert on public.ingredients for insert to authenticated with check (public.can_purchase(org_id));
create policy ingredients_update on public.ingredients for update to authenticated using (public.can_purchase(org_id)) with check (public.can_purchase(org_id));
create policy ingredients_delete on public.ingredients for delete to authenticated using (public.can_manage(org_id));

drop policy recipes_all on public.recipes;
create policy recipes_select on public.recipes for select to authenticated using (public.can_purchase(org_id));
create policy recipes_insert on public.recipes for insert to authenticated with check (public.can_purchase(org_id));
create policy recipes_update on public.recipes for update to authenticated using (public.can_purchase(org_id)) with check (public.can_purchase(org_id));
create policy recipes_delete on public.recipes for delete to authenticated using (public.can_manage(org_id) or (is_plate and public.can_purchase(org_id)));

drop policy menu_items_all on public.menu_items;
create policy menu_items_select on public.menu_items for select to authenticated using (public.can_purchase(org_id));
create policy menu_items_insert on public.menu_items for insert to authenticated
  with check (public.can_purchase(org_id) and (recipe_id is null or exists (select 1 from public.recipes r where r.id = recipe_id and r.org_id = menu_items.org_id)));
create policy menu_items_update on public.menu_items for update to authenticated using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id) and (recipe_id is null or exists (select 1 from public.recipes r where r.id = recipe_id and r.org_id = menu_items.org_id)));
create policy menu_items_delete on public.menu_items for delete to authenticated using (public.can_manage(org_id));

-- Delete a menu item together with its parts list, atomically.
create or replace function public.delete_menu_item(p_item uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare v_recipe uuid;
begin
  delete from public.menu_items where id = p_item returning recipe_id into v_recipe;
  if not found then raise exception 'Menu item not found.' using errcode = 'P0002'; end if;
  delete from public.recipes where id = v_recipe and is_plate;
end;
$$;
revoke execute on function public.delete_menu_item(uuid) from public, anon;
grant execute on function public.delete_menu_item(uuid) to authenticated;

-- Long menu names: the hidden parts list's key stays within the 160-character limit.
create or replace function public.save_menu_item(p_org uuid, p_item uuid, p_header jsonb, p_lines jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_item uuid := p_item;
  v_old_recipe uuid;
  v_plate uuid;
  v_has_lines boolean := jsonb_typeof(p_lines) = 'array' and jsonb_array_length(p_lines) > 0;
begin
  if v_item is not null then
    select recipe_id into v_old_recipe from public.menu_items where id = v_item and org_id = p_org for update;
    if not found then
      raise exception 'Menu item not found.' using errcode = 'P0002';
    end if;
    select id into v_plate from public.recipes where id = v_old_recipe and is_plate;
  end if;

  if v_has_lines then
    v_plate := public.save_recipe(p_org, v_plate, jsonb_build_object(
      'name', p_header ->> 'name', 'name_key', left('menu:' || (p_header ->> 'name_key'), 160), 'is_prep', false,
      'yield_qty', '1', 'yield_unit', 'portion', 'category', '', 'notes', '', 'status', 'active'), p_lines);
    update public.recipes set is_plate = true where id = v_plate and not is_plate;
  end if;

  if v_item is null then
    insert into public.menu_items (org_id, name, name_key, price, recipe_id, serving_qty, serving_unit, category, active)
    values (p_org, p_header ->> 'name', p_header ->> 'name_key', nullif(p_header ->> 'price', '')::numeric,
            case when v_has_lines then v_plate end, 1, 'portion', nullif(p_header ->> 'category', ''),
            coalesce((p_header ->> 'active')::boolean, true))
    returning id into v_item;
  else
    update public.menu_items set
      name = p_header ->> 'name', name_key = p_header ->> 'name_key', price = nullif(p_header ->> 'price', '')::numeric,
      recipe_id = case when v_has_lines then v_plate else null end, serving_qty = 1, serving_unit = 'portion',
      category = nullif(p_header ->> 'category', ''), active = coalesce((p_header ->> 'active')::boolean, true)
    where id = v_item;
  end if;

  if not v_has_lines and v_plate is not null then
    delete from public.recipes where id = v_plate and is_plate;
  end if;
  return v_item;
end;
$$;
