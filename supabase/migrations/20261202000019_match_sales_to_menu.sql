-- After menu items are added (e.g. automatically from the POS): link past unmatched sales with exactly the same name.
create function public.match_sales_to_menu(p_org uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  update public.sales_lines s set menu_item_id = m.id, matched_at = now()
  from public.menu_items m
  where s.org_id = p_org and m.org_id = p_org and s.menu_item_id is null and s.item_key = m.name_key;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.match_sales_to_menu(uuid) from public, anon, authenticated;
grant execute on function public.match_sales_to_menu(uuid) to service_role;
