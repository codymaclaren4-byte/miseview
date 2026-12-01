-- 1) Weight of one piece: lets recipes count pieces ("2 onions") while suppliers sell by weight (50 lb bag), and back.
alter table public.ingredients
  add column each_weight_g numeric(12, 4) check (each_weight_g > 0);

-- 2) Inventory counts: the value of food on hand at the end of a day (usually the last day of the week).
--    With a count at the end of the previous week and one at the end of this week, actual food cost becomes
--    (opening inventory + food purchases - closing inventory) / sales, instead of purchases / sales.
create table public.inventory_counts (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  location_id  uuid not null references public.locations (id) on delete cascade,
  count_date   date not null,
  food_value   numeric(12, 2) not null check (food_value >= 0),
  note         text check (char_length(note) <= 200),
  counted_by   uuid references auth.users (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (location_id, count_date)
);
create trigger inventory_counts_updated_at before update on public.inventory_counts for each row execute function public.set_updated_at();
alter table public.inventory_counts enable row level security;
-- Counts feed the P&L: owners and managers only.
create policy inventory_counts_all on public.inventory_counts for all to authenticated
  using (public.can_manage(org_id))
  with check (public.can_manage(org_id) and exists (select 1 from public.locations l where l.id = location_id and l.org_id = inventory_counts.org_id));
grant select, insert, update, delete on public.inventory_counts to authenticated;
grant all on public.inventory_counts to service_role;
create trigger inventory_counts_audit after insert or update or delete on public.inventory_counts
  for each row when (auth.uid() is not null) execute function public.audit_row_change();
