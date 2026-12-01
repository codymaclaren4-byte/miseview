-- Costing: ingredients (with price history from approved invoices), recipes and sub-recipes,
-- menu items, ongoing usage, sales imports from any POS, frozen weekly P&L snapshots,
-- AI recipe imports and the advisor's message log.
-- Access: purchasing roles (owner/manager/chef) work with ingredients, recipes and menu;
-- sales, P&L and advisor are owner/manager only.

alter table public.organizations
  add column week_starts_on smallint not null default 1 check (week_starts_on between 0 and 6);

create or replace function public.can_manage(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.has_org_role(p_org, array['owner', 'manager']::public.member_role[]);
$$;
revoke execute on function public.can_manage(uuid) from public, anon;
grant execute on function public.can_manage(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Ingredients and price history
-- ---------------------------------------------------------------------------
create table public.ingredients (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organizations (id) on delete cascade,
  name              text not null check (char_length(btrim(name)) between 1 and 120),
  name_key          text not null check (char_length(name_key) between 1 and 120),
  category          text not null default 'other' check (category in ('produce', 'meat', 'poultry', 'seafood', 'dairy', 'bakery', 'dry_goods', 'frozen', 'beverage', 'alcohol', 'packaging', 'supplies', 'other')),
  dimension         text not null check (dimension in ('mass', 'volume', 'count')),
  density_g_per_ml  numeric(12, 6) check (density_g_per_ml > 0),
  yield_pct         numeric(5, 2) not null default 100 check (yield_pct > 0 and yield_pct <= 100),
  not_food          boolean not null default false,
  archived          boolean not null default false,
  notes             text check (char_length(notes) <= 500),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (org_id, name_key)
);
create trigger ingredients_updated_at before update on public.ingredients for each row execute function public.set_updated_at();

-- Invoice line -> ingredient link, and the price per base unit (g / ml / ea) computed by the app's engine.
alter table public.invoice_lines
  add column ingredient_id uuid references public.ingredients (id) on delete set null,
  add column cost_per_base numeric(18, 8) check (cost_per_base >= 0),
  add column match_source text check (match_source in ('remembered', 'user'));
create index invoice_lines_ingredient_idx on public.invoice_lines (ingredient_id) where ingredient_id is not null;

-- Remembered matches: the same supplier item maps to the same ingredient next time.
create table public.supplier_items (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  item_key       text not null check (char_length(item_key) between 1 and 400),
  ingredient_id  uuid not null references public.ingredients (id) on delete cascade,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  unique (org_id, item_key)
);

-- Price of each ingredient as of a date: the most recent approved, dated purchase on or before it.
-- security invoker (RLS applies); price returned as text (exact).
create or replace function public.ingredient_prices_as_of(p_org uuid, p_date date)
returns table (ingredient_id uuid, cost_per_base text, invoice_date date, invoice_id uuid, supplier_name text)
language sql stable security invoker set search_path = '' as $$
  select distinct on (l.ingredient_id)
         l.ingredient_id, l.cost_per_base::text, i.invoice_date, i.id, i.supplier_name
  from public.invoice_lines l
  join public.invoices i on i.id = l.invoice_id
  where l.org_id = p_org and i.org_id = p_org
    and i.status = 'approved' and i.invoice_date is not null and i.invoice_date <= p_date
    and l.ingredient_id is not null and l.cost_per_base is not null and l.kind = 'product'
  order by l.ingredient_id, i.invoice_date desc, i.approved_at desc nulls last, l.position desc;
$$;

-- Full purchase history for one ingredient (for its price chart / table).
create or replace function public.ingredient_price_history(p_ingredient uuid)
returns table (invoice_date date, cost_per_base text, invoice_id uuid, supplier_name text, description text, unit_price text, quantity_unit text)
language sql stable security invoker set search_path = '' as $$
  select i.invoice_date, l.cost_per_base::text, i.id, i.supplier_name, l.description, l.unit_price::text, l.quantity_unit
  from public.invoice_lines l join public.invoices i on i.id = l.invoice_id
  where l.ingredient_id = p_ingredient and i.status = 'approved' and i.invoice_date is not null and l.cost_per_base is not null
  order by i.invoice_date desc, i.approved_at desc nulls last
  limit 200;
$$;

-- ---------------------------------------------------------------------------
-- Recipes
-- ---------------------------------------------------------------------------
create table public.recipes (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 160),
  name_key    text not null check (char_length(name_key) between 1 and 160),
  is_prep     boolean not null default false,
  yield_qty   numeric(12, 4) not null default 1 check (yield_qty > 0),
  yield_unit  text not null default 'portion' check (yield_unit in ('portion', 'g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen')),
  category    text check (char_length(category) <= 60),
  notes       text check (char_length(notes) <= 4000),
  status      text not null default 'active' check (status in ('draft', 'active')),
  source      text not null default 'manual' check (source in ('manual', 'import')),
  import_id   uuid,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, name_key)
);
create trigger recipes_updated_at before update on public.recipes for each row execute function public.set_updated_at();

create table public.recipe_lines (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  recipe_id      uuid not null references public.recipes (id) on delete cascade,
  position       integer not null check (position >= 0),
  ingredient_id  uuid references public.ingredients (id) on delete restrict,
  sub_recipe_id  uuid references public.recipes (id) on delete restrict,
  raw_text       text check (char_length(raw_text) <= 300),
  quantity       numeric(12, 4) check (quantity > 0),
  unit           text check (unit in ('portion', 'g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen')),
  note           text check (char_length(note) <= 200),
  check (ingredient_id is null or sub_recipe_id is null),
  check (sub_recipe_id is null or sub_recipe_id <> recipe_id)
);
create index recipe_lines_recipe_idx on public.recipe_lines (recipe_id, position);

-- ---------------------------------------------------------------------------
-- Menu
-- ---------------------------------------------------------------------------
create table public.menu_items (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  name           text not null check (char_length(btrim(name)) between 1 and 160),
  name_key       text not null check (char_length(name_key) between 1 and 160),
  price          numeric(10, 2) check (price >= 0),
  recipe_id      uuid references public.recipes (id) on delete set null,
  serving_qty    numeric(12, 4) not null default 1 check (serving_qty > 0),
  serving_unit   text not null default 'portion' check (serving_unit in ('portion', 'g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen')),
  category       text check (char_length(category) <= 60),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (org_id, name_key)
);
create trigger menu_items_updated_at before update on public.menu_items for each row execute function public.set_updated_at();

-- POS item names that map to a menu item (learned during sales import).
create table public.menu_item_aliases (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  alias_key     text not null check (char_length(alias_key) between 1 and 200),
  menu_item_id  uuid not null references public.menu_items (id) on delete cascade,
  unique (org_id, alias_key)
);

-- Things used up that aren't in any recipe (fryer oil, gloves, to-go boxes), per week.
create table public.ongoing_usage (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  ingredient_id  uuid not null references public.ingredients (id) on delete cascade,
  quantity       numeric(12, 4) not null check (quantity > 0),
  unit           text not null check (unit in ('g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen')),
  note           text check (char_length(note) <= 200),
  active         boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create trigger ongoing_usage_updated_at before update on public.ongoing_usage for each row execute function public.set_updated_at();

-- Items purchased on purpose without a recipe (e.g. resold drinks) or not food: no more questions.
create table public.ingredient_answers (
  ingredient_id  uuid primary key references public.ingredients (id) on delete cascade,
  org_id         uuid not null references public.organizations (id) on delete cascade,
  answer         text not null check (answer in ('ongoing', 'not_food', 'resold', 'ignore')),
  answered_by    uuid references auth.users (id) on delete set null,
  answered_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Sales imports (any POS export)
-- ---------------------------------------------------------------------------
create table public.sales_imports (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  location_id   uuid not null references public.locations (id) on delete restrict,
  file_name     text not null check (char_length(file_name) <= 200),
  file_sha256   text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  mapping       jsonb not null default '{}'::jsonb,
  period_start  date not null,
  period_end    date not null check (period_end >= period_start),
  row_count     integer not null check (row_count >= 0),
  net_sales     numeric(14, 2) not null,
  created_by    uuid references auth.users (id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (org_id, file_sha256)
);

create table public.sales_lines (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  import_id     uuid not null references public.sales_imports (id) on delete cascade,
  location_id   uuid not null references public.locations (id) on delete restrict,
  sale_date     date not null,
  item_name     text not null check (char_length(item_name) <= 200),
  item_key      text not null check (char_length(item_key) <= 200),
  menu_item_id  uuid references public.menu_items (id) on delete set null,
  quantity      numeric(12, 3) not null,
  net_sales     numeric(14, 2) not null
);
create index sales_lines_org_date_idx on public.sales_lines (org_id, sale_date);
create index sales_lines_import_idx on public.sales_lines (import_id);

-- ---------------------------------------------------------------------------
-- Weekly P&L snapshots. A week is frozen once it has ended: later price or recipe
-- changes never rewrite it. Owners can explicitly recalculate a frozen week (audited).
-- ---------------------------------------------------------------------------
create table public.pnl_weeks (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  location_key  text not null check (location_key = 'all' or location_key ~ '^[0-9a-f-]{36}$'),
  week_start    date not null,
  data          jsonb not null,
  frozen_at     timestamptz not null default now(),
  frozen_by     uuid references auth.users (id) on delete set null,
  unique (org_id, location_key, week_start)
);
create trigger pnl_weeks_audit after insert or update or delete on public.pnl_weeks
  for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- AI recipe imports (files in private storage bucket 'imports': <org>/<import>/<n>.<ext>)
-- ---------------------------------------------------------------------------
create table public.recipe_imports (
  id                     uuid primary key default gen_random_uuid(),
  org_id                 uuid not null references public.organizations (id) on delete cascade,
  status                 text not null default 'uploading' check (status in ('uploading', 'queued', 'processing', 'done', 'failed')),
  file_name              text check (char_length(file_name) <= 200),
  content_type           text check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  page_count             integer check (page_count between 0 and 100),
  recipe_count           integer,
  error                  text check (char_length(error) <= 500),
  attempts               integer not null default 0,
  next_attempt_at        timestamptz,
  processing_started_at  timestamptz,
  batch_id               uuid,
  created_by             uuid references auth.users (id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now()
);
create trigger recipe_imports_updated_at before update on public.recipe_imports for each row execute function public.set_updated_at();
alter table public.recipes add constraint recipes_import_fk foreign key (import_id) references public.recipe_imports (id) on delete set null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('imports', 'imports', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create or replace function public.import_object_access(p_name text, p_for_upload boolean)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_org uuid; v_imp uuid;
begin
  if array_length(v_parts, 1) <> 3 or v_parts[3] !~ '^0\.(jpg|jpeg|png|webp|pdf)$' then return false; end if;
  begin v_org := v_parts[1]::uuid; v_imp := v_parts[2]::uuid; exception when others then return false; end;
  if not public.can_purchase(v_org) then return false; end if;
  return exists (select 1 from public.recipe_imports r where r.id = v_imp and r.org_id = v_org
    and (not p_for_upload or (r.status = 'uploading' and r.created_by = (select auth.uid()))));
end;
$$;
revoke execute on function public.import_object_access(text, boolean) from public, anon;
grant execute on function public.import_object_access(text, boolean) to authenticated;
create policy imports_bucket_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'imports' and public.import_object_access(name, true));
create policy imports_bucket_select on storage.objects for select to authenticated
  using (bucket_id = 'imports' and public.import_object_access(name, false));

-- ---------------------------------------------------------------------------
-- Advisor conversation log
-- ---------------------------------------------------------------------------
create table public.advisor_messages (
  id          bigint generated always as identity primary key,
  org_id      uuid not null references public.organizations (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null check (role in ('user', 'assistant')),
  content     text not null check (char_length(content) <= 20000),
  created_at  timestamptz not null default now()
);
create index advisor_messages_user_idx on public.advisor_messages (org_id, user_id, created_at);

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.ingredients        enable row level security;
alter table public.supplier_items     enable row level security;
alter table public.recipes            enable row level security;
alter table public.recipe_lines       enable row level security;
alter table public.menu_items         enable row level security;
alter table public.menu_item_aliases  enable row level security;
alter table public.ongoing_usage      enable row level security;
alter table public.ingredient_answers enable row level security;
alter table public.sales_imports      enable row level security;
alter table public.sales_lines        enable row level security;
alter table public.pnl_weeks          enable row level security;
alter table public.recipe_imports     enable row level security;
alter table public.advisor_messages   enable row level security;

-- Purchasing roles: full access to the kitchen data of their org.
create policy ingredients_all on public.ingredients for all to authenticated using (public.can_purchase(org_id)) with check (public.can_purchase(org_id));
create policy supplier_items_all on public.supplier_items for all to authenticated using (public.can_purchase(org_id)) with check (public.can_purchase(org_id));
create policy recipes_all on public.recipes for all to authenticated using (public.can_purchase(org_id)) with check (public.can_purchase(org_id));
create policy recipe_lines_all on public.recipe_lines for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id)
    and exists (select 1 from public.recipes r where r.id = recipe_id and r.org_id = recipe_lines.org_id)
    and (ingredient_id is null or exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = recipe_lines.org_id))
    and (sub_recipe_id is null or exists (select 1 from public.recipes r where r.id = sub_recipe_id and r.org_id = recipe_lines.org_id)));
create policy menu_items_all on public.menu_items for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id) and (recipe_id is null or exists (select 1 from public.recipes r where r.id = recipe_id and r.org_id = menu_items.org_id)));
create policy menu_item_aliases_all on public.menu_item_aliases for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id) and exists (select 1 from public.menu_items m where m.id = menu_item_id and m.org_id = menu_item_aliases.org_id));
create policy ongoing_usage_all on public.ongoing_usage for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id) and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = ongoing_usage.org_id));
create policy ingredient_answers_all on public.ingredient_answers for all to authenticated
  using (public.can_purchase(org_id))
  with check (public.can_purchase(org_id) and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = ingredient_answers.org_id));
create policy recipe_imports_select on public.recipe_imports for select to authenticated using (public.can_purchase(org_id));
create policy recipe_imports_insert on public.recipe_imports for insert to authenticated
  with check (public.can_purchase(org_id) and created_by = (select auth.uid()) and status = 'uploading');

-- Owners/managers: sales and P&L.
create policy sales_imports_select on public.sales_imports for select to authenticated using (public.can_manage(org_id));
create policy sales_imports_delete on public.sales_imports for delete to authenticated using (public.can_manage(org_id));
create policy sales_lines_select on public.sales_lines for select to authenticated using (public.can_manage(org_id));
create policy sales_lines_update on public.sales_lines for update to authenticated
  using (public.can_manage(org_id))
  with check (public.can_manage(org_id) and (menu_item_id is null or exists (select 1 from public.menu_items m where m.id = menu_item_id and m.org_id = sales_lines.org_id)));
create policy pnl_weeks_select on public.pnl_weeks for select to authenticated using (public.can_manage(org_id));

-- Advisor: owners/managers read their own conversation.
create policy advisor_messages_select on public.advisor_messages for select to authenticated
  using (public.can_manage(org_id) and user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- Privileges (explicit; nothing by default)
-- ---------------------------------------------------------------------------
revoke all on public.ingredients, public.supplier_items, public.recipes, public.recipe_lines, public.menu_items,
  public.menu_item_aliases, public.ongoing_usage, public.ingredient_answers, public.sales_imports, public.sales_lines,
  public.pnl_weeks, public.recipe_imports, public.advisor_messages from anon, authenticated;

grant select, insert, update, delete on public.ingredients, public.supplier_items, public.recipes, public.recipe_lines,
  public.menu_items, public.menu_item_aliases, public.ongoing_usage, public.ingredient_answers to authenticated;
grant select, insert (org_id, file_name, content_type, created_by, status, batch_id) on public.recipe_imports to authenticated;
grant select, delete on public.sales_imports to authenticated;
grant select, update (menu_item_id) on public.sales_lines to authenticated;
grant select on public.pnl_weeks, public.advisor_messages to authenticated;
-- Line -> ingredient matching is done by the server (approved invoice lines are otherwise locked).
grant update (week_starts_on) on public.organizations to authenticated;

revoke execute on function public.ingredient_prices_as_of(uuid, date) from public, anon;
grant execute on function public.ingredient_prices_as_of(uuid, date) to authenticated;
revoke execute on function public.ingredient_price_history(uuid) from public, anon;
grant execute on function public.ingredient_price_history(uuid) to authenticated;
