-- Save a recipe and all its lines atomically (either everything is saved or nothing).
-- security invoker: the caller's row-level security applies to every statement.
create or replace function public.save_recipe(p_org uuid, p_recipe uuid, p_header jsonb, p_lines jsonb)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_id uuid := p_recipe;
  v_line jsonb;
  v_pos integer := 0;
begin
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 200 then
    raise exception 'Invalid recipe lines.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into public.recipes (org_id, name, name_key, is_prep, yield_qty, yield_unit, category, notes, status, source, import_id, created_by)
    values (p_org, p_header ->> 'name', p_header ->> 'name_key', coalesce((p_header ->> 'is_prep')::boolean, false),
            (p_header ->> 'yield_qty')::numeric, p_header ->> 'yield_unit', nullif(p_header ->> 'category', ''),
            nullif(p_header ->> 'notes', ''), coalesce(p_header ->> 'status', 'active'), coalesce(p_header ->> 'source', 'manual'),
            nullif(p_header ->> 'import_id', '')::uuid, auth.uid())
    returning id into v_id;
  else
    update public.recipes set
      name = p_header ->> 'name', name_key = p_header ->> 'name_key',
      is_prep = coalesce((p_header ->> 'is_prep')::boolean, false),
      yield_qty = (p_header ->> 'yield_qty')::numeric, yield_unit = p_header ->> 'yield_unit',
      category = nullif(p_header ->> 'category', ''), notes = nullif(p_header ->> 'notes', ''),
      status = coalesce(p_header ->> 'status', 'active')
    where id = v_id and org_id = p_org;
    if not found then
      raise exception 'Recipe not found.' using errcode = 'P0002';
    end if;
    delete from public.recipe_lines where recipe_id = v_id;
  end if;

  for v_line in select value from jsonb_array_elements(p_lines) loop
    insert into public.recipe_lines (org_id, recipe_id, position, ingredient_id, sub_recipe_id, raw_text, quantity, unit, note)
    values (p_org, v_id, v_pos,
            nullif(v_line ->> 'ingredient_id', '')::uuid, nullif(v_line ->> 'sub_recipe_id', '')::uuid,
            nullif(v_line ->> 'raw_text', ''), nullif(v_line ->> 'quantity', '')::numeric,
            nullif(v_line ->> 'unit', ''), nullif(v_line ->> 'note', ''));
    v_pos := v_pos + 1;
  end loop;
  return v_id;
end;
$$;
revoke execute on function public.save_recipe(uuid, uuid, jsonb, jsonb) from public, anon;
grant execute on function public.save_recipe(uuid, uuid, jsonb, jsonb) to authenticated;
