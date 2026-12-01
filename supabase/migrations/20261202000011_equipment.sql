-- Equipment: fryers (oil changes and what's fried in them) and other equipment that uses up food
-- (griddle butter, grill oil, soda syrup...). Fryer oil cost per order is calculated by the app's engine
-- from oil changes, oil bought and fried items sold; nothing here is a guess.

create table public.equipment (
  id                 uuid primary key default gen_random_uuid(),
  org_id             uuid not null references public.organizations (id) on delete cascade,
  location_id        uuid not null references public.locations (id) on delete cascade,
  kind               text not null check (kind in ('fryer', 'griddle', 'grill', 'smoker', 'soda', 'oven', 'other')),
  name               text not null check (char_length(btrim(name)) between 1 and 80),
  active             boolean not null default true,
  -- Fryers only:
  capacity_qty       numeric(10, 3) check (capacity_qty > 0),
  capacity_unit      text check (capacity_unit in ('g', 'kg', 'oz', 'lb', 'ml', 'l', 'qt', 'gal')),
  oil_ingredient_id  uuid references public.ingredients (id) on delete set null,
  oil_type           text check (oil_type in ('canola', 'soybean', 'peanut', 'vegetable', 'sunflower', 'rice_bran', 'cottonseed', 'shortening', 'tallow', 'other')),
  oil_density        numeric(6, 4) check (oil_density > 0 and oil_density < 2),   -- g per ml, from the oil type
  tracking           text check (tracking in ('schedule', 'log')),
  change_every_days  numeric(6, 2) check (change_every_days > 0 and change_every_days <= 365),
  notes              text check (char_length(notes) <= 300),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create trigger equipment_updated_at before update on public.equipment for each row execute function public.set_updated_at();
create index equipment_org_idx on public.equipment (org_id);

-- What is fried in each fryer, and how much (by weight) one order puts in the oil.
create table public.equipment_menu_items (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  equipment_id  uuid not null references public.equipment (id) on delete cascade,
  menu_item_id  uuid not null references public.menu_items (id) on delete cascade,
  fried_qty     numeric(10, 3) not null check (fried_qty > 0),
  fried_unit    text not null check (fried_unit in ('g', 'kg', 'oz', 'lb')),
  unique (equipment_id, menu_item_id)
);

-- Oil changes logged by staff ("Oil changed" button).
create table public.oil_changes (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  equipment_id  uuid not null references public.equipment (id) on delete cascade,
  changed_at    timestamptz not null default now() check (changed_at <= now() + interval '1 day'),
  logged_by     uuid references auth.users (id) on delete set null default auth.uid(),
  note          text check (char_length(note) <= 200),
  created_at    timestamptz not null default now()
);
create index oil_changes_equipment_idx on public.oil_changes (equipment_id, changed_at desc);

-- Regular use by other equipment (e.g. 2 lb butter a week on the flat-top) reuses weekly usage.
alter table public.ongoing_usage add column equipment_id uuid references public.equipment (id) on delete cascade;

alter table public.equipment            enable row level security;
alter table public.equipment_menu_items enable row level security;
alter table public.oil_changes          enable row level security;

-- Everyone in the restaurant sees the equipment list (cooks need the "Oil changed" button);
-- only purchasing roles (owner, manager, chef) set it up.
create policy equipment_select on public.equipment for select to authenticated using (public.has_org_role(org_id));
create policy equipment_write on public.equipment for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id)
    and exists (select 1 from public.locations l where l.id = location_id and l.org_id = equipment.org_id)
    and (oil_ingredient_id is null or exists (select 1 from public.ingredients i where i.id = oil_ingredient_id and i.org_id = equipment.org_id)));

create policy equipment_menu_items_all on public.equipment_menu_items for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id)
    and exists (select 1 from public.equipment e where e.id = equipment_id and e.org_id = equipment_menu_items.org_id)
    and exists (select 1 from public.menu_items m where m.id = menu_item_id and m.org_id = equipment_menu_items.org_id));

-- Anyone with a login in the restaurant can log an oil change (as themselves); purchasing roles can remove mistakes.
create policy oil_changes_select on public.oil_changes for select to authenticated using (public.has_org_role(org_id));
create policy oil_changes_insert on public.oil_changes for insert to authenticated
  with check (public.has_org_role(org_id) and logged_by = (select auth.uid())
    and exists (select 1 from public.equipment e where e.id = equipment_id and e.org_id = oil_changes.org_id and e.kind = 'fryer'));
create policy oil_changes_delete on public.oil_changes for delete to authenticated using (public.can_purchase(org_id));

-- ongoing_usage: an equipment link must stay inside the org.
drop policy ongoing_usage_all on public.ongoing_usage;
create policy ongoing_usage_all on public.ongoing_usage for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id)
    and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = ongoing_usage.org_id)
    and (equipment_id is null or exists (select 1 from public.equipment e where e.id = equipment_id and e.org_id = ongoing_usage.org_id)));

grant select, insert, update, delete on public.equipment, public.equipment_menu_items to authenticated;
grant select, insert (org_id, equipment_id, changed_at, note), delete on public.oil_changes to authenticated;
grant all on public.equipment, public.equipment_menu_items, public.oil_changes to service_role;

create trigger equipment_audit after insert or update or delete on public.equipment
  for each row when (auth.uid() is not null) execute function public.audit_row_change();
create trigger oil_changes_audit after insert or delete on public.oil_changes
  for each row when (auth.uid() is not null) execute function public.audit_row_change();
