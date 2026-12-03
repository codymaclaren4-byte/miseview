-- Stock-out entries are only ever hidden (deleted_at), never erased, so a frozen week can always tell it has newer
-- data. Projects with default table grants would let signed-in users delete rows, so make it explicit: no delete
-- privilege, and the row policy covers reading, adding and changing only.
revoke delete on public.stock_out from authenticated, anon;
drop policy stock_out_all on public.stock_out;
create policy stock_out_select on public.stock_out for select to authenticated using (public.can_purchase(org_id));
create policy stock_out_insert on public.stock_out for insert to authenticated with check (
  public.can_purchase(org_id)
  and exists (select 1 from public.locations l where l.id = location_id and l.org_id = stock_out.org_id)
  and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = stock_out.org_id)
);
create policy stock_out_update on public.stock_out for update to authenticated using (public.can_purchase(org_id)) with check (
  public.can_purchase(org_id)
  and exists (select 1 from public.locations l where l.id = location_id and l.org_id = stock_out.org_id)
  and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = stock_out.org_id)
);
