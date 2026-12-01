-- 1) Menu items built from parts ("plates").
--    Each menu item can own a hidden recipe (is_plate) holding its parts list: ingredients and prep recipes
--    with amounts (1 brioche bun, 5 oz chicken, 1 oz burger sauce). Costing, the weekly P&L and frozen
--    history all keep using the same recipe engine.
-- 2) Attached costs (marinade, breading, brine): "1 batch of Chicken marinade per 40 lb of chicken breast".
--    Every recipe or plate that uses the ingredient carries its share of the batch cost automatically.
-- 3) What a prep recipe batch is enough for, as read from an imported recipe ("enough for 40 lb chicken").
--    Stored as a hint only; nothing is charged until a person attaches it to an ingredient.

alter table public.recipes
  add column is_plate     boolean not null default false,
  add column covers_qty   numeric(12, 4) check (covers_qty > 0),
  add column covers_unit  text check (covers_unit in ('g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen')),
  add column covers_note  text check (char_length(covers_note) <= 200),
  add constraint recipes_plate_not_prep check (not (is_plate and is_prep));
create index recipes_plate_idx on public.recipes (org_id) where is_plate;

-- A plate is only ever used by its own menu item: it can't be put inside another recipe.
create or replace function public.recipe_lines_no_plate_sub()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.sub_recipe_id is not null and exists (select 1 from public.recipes r where r.id = new.sub_recipe_id and r.is_plate) then
    raise exception 'A menu item''s parts list can''t be used inside a recipe.' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger recipe_lines_no_plate_sub before insert or update on public.recipe_lines
  for each row execute function public.recipe_lines_no_plate_sub();
revoke execute on function public.recipe_lines_no_plate_sub() from public, anon, authenticated;

-- Attached costs.
create table public.ingredient_addons (
  id               uuid primary key default gen_random_uuid(),
  org_id           uuid not null references public.organizations (id) on delete cascade,
  ingredient_id    uuid not null references public.ingredients (id) on delete cascade,   -- e.g. chicken breast
  addon_recipe_id  uuid not null references public.recipes (id) on delete cascade,       -- e.g. chicken marinade
  batches          numeric(12, 4) not null default 1 check (batches > 0),                -- batches of the recipe ...
  covers_qty       numeric(12, 4) not null check (covers_qty > 0),                        -- ... per this much ingredient
  covers_unit      text not null check (covers_unit in ('g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen')),
  source           text not null default 'user' check (source in ('user', 'import')),
  created_by       uuid references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (ingredient_id, addon_recipe_id)
);
create trigger ingredient_addons_updated_at before update on public.ingredient_addons for each row execute function public.set_updated_at();
create index ingredient_addons_org_idx on public.ingredient_addons (org_id);

alter table public.ingredient_addons enable row level security;
create policy ingredient_addons_all on public.ingredient_addons for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id)
    and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = ingredient_addons.org_id)
    and exists (select 1 from public.recipes r where r.id = addon_recipe_id and r.org_id = ingredient_addons.org_id and not r.is_plate));
grant select, insert, update, delete on public.ingredient_addons to authenticated;
grant all on public.ingredient_addons to service_role;
create trigger ingredient_addons_audit after insert or update or delete on public.ingredient_addons
  for each row when (auth.uid() is not null) execute function public.audit_row_change();

-- Save a menu item and its parts list atomically. security invoker: the caller's row-level security applies.
-- p_header: name, name_key, price, category, active. p_lines: same shape as save_recipe.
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
      'name', p_header ->> 'name', 'name_key', 'menu:' || (p_header ->> 'name_key'), 'is_prep', false,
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

  -- Parts list emptied: its hidden plate recipe is no longer needed.
  if not v_has_lines and v_plate is not null then
    delete from public.recipes where id = v_plate and is_plate;
  end if;
  return v_item;
end;
$$;
revoke execute on function public.save_menu_item(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_menu_item(uuid, uuid, jsonb, jsonb) to authenticated;
