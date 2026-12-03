-- Stock going out: product the restaurant bought but didn't use in its own dishes, e.g. 2 cases of chicken sold to a
-- food truck every week, or moved to another kitchen. Each entry is valued at what the restaurant paid for that item
-- (its latest approved purchase on or before the date) and taken out of food purchases in the weekly P&L, Spending and
-- the weekly recap, so food cost isn't skewed. It never changes ingredient prices.
create table public.stock_out (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  location_id    uuid not null references public.locations (id) on delete no action,
  ingredient_id  uuid not null references public.ingredients (id) on delete no action,
  out_date       date not null,
  quantity       numeric not null check (quantity > 0 and quantity < 1000000),
  unit           text not null check (unit in ('pack', 'g', 'kg', 'oz', 'lb', 'ml', 'l', 'tsp', 'tbsp', 'fl oz', 'cup', 'pt', 'qt', 'gal', 'ea', 'dozen')),
  -- As-purchased amount in the ingredient's base unit (g / ml / each), worked out by the server when saved.
  base_qty       numeric not null check (base_qty > 0 and base_qty < 1000000000),
  pack_text      text check (char_length(pack_text) <= 60),
  reason         text not null default 'sold' check (reason in ('sold', 'moved', 'other')),
  note           text check (char_length(note) <= 200),
  -- What the buyer paid you (for your records; never counted as food sales).
  received       numeric(12, 2) check (received >= 0),
  -- Only when there is no invoice price for this item: the value the person typed in.
  entered_value  numeric(12, 2) check (entered_value >= 0),
  -- Removing an entry only marks it (kept for history, and so a frozen week can show it has newer data).
  deleted_at     timestamptz,
  created_by     uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index stock_out_org_date on public.stock_out (org_id, out_date);
create index stock_out_ingredient on public.stock_out (ingredient_id);
create trigger stock_out_updated_at before update on public.stock_out for each row execute function public.set_updated_at();
create trigger stock_out_audit after insert or update or delete on public.stock_out for each row execute function public.audit_row_change();

alter table public.stock_out enable row level security;
-- Same people who handle invoices (owners, managers, chefs); the location and item must belong to the same restaurant.
create policy stock_out_all on public.stock_out for all to authenticated
  using (public.can_purchase(org_id))
  with check (
    public.can_purchase(org_id)
    and exists (select 1 from public.locations l where l.id = location_id and l.org_id = stock_out.org_id)
    and exists (select 1 from public.ingredients i where i.id = ingredient_id and i.org_id = stock_out.org_id)
  );
grant select, insert, update on public.stock_out to authenticated;
grant all on public.stock_out to service_role;

-- Entries in a date range with their value: the typed-in value, or base amount x the price per base unit from the
-- latest approved purchase on or before the entry's date (same rule as ingredient_prices_as_of). Null when there's
-- no price yet: shown as "no price yet" and not subtracted (never guessed).
create function public.stock_out_valued(p_org uuid, p_from date, p_to date)
returns table (
  id uuid, out_date date, location_id uuid, ingredient_id uuid, ingredient_name text, category text, not_food boolean,
  quantity text, unit text, base_qty text, pack_text text, reason text, note text, received text,
  value text, value_source text, price_date date, created_at timestamptz, updated_at timestamptz
)
language sql stable security invoker set search_path = '' as $$
  select s.id, s.out_date, s.location_id, s.ingredient_id, i.name, i.category, i.not_food,
         s.quantity::text, s.unit, s.base_qty::text, s.pack_text, s.reason, s.note, s.received::text,
         coalesce(s.entered_value, round(s.base_qty * p.cost_per_base, 2))::text,
         case when s.entered_value is not null then 'entered' when p.cost_per_base is not null then 'invoice' end,
         case when s.entered_value is null then p.invoice_date end,
         s.created_at, s.updated_at
  from public.stock_out s
  join public.ingredients i on i.id = s.ingredient_id
  left join lateral (
    select l.cost_per_base, inv.invoice_date
    from public.invoice_lines l
    join public.invoices inv on inv.id = l.invoice_id
    where l.org_id = p_org and inv.org_id = p_org and l.ingredient_id = s.ingredient_id
      and inv.status = 'approved' and inv.invoice_date is not null and inv.invoice_date <= s.out_date
      and l.cost_per_base is not null and l.kind = 'product'
    order by inv.invoice_date desc, inv.approved_at desc nulls last, l.position desc
    limit 1
  ) p on true
  where s.org_id = p_org and i.org_id = p_org and s.deleted_at is null and s.out_date between p_from and p_to
  order by s.out_date, s.id;
$$;
revoke execute on function public.stock_out_valued(uuid, date, date) from public, anon;
grant execute on function public.stock_out_valued(uuid, date, date) to authenticated, service_role;
