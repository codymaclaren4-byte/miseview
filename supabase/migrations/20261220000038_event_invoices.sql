-- Event invoices: private events, catering and buyouts the restaurant bills outside its POS.
-- Owners and managers only (same people who see sales). Totals are worked out by the app's decimal engine
-- (app/src/core/events.ts) and stored as exact numerics; the database never does invoice math itself.
--
-- Sales rule: an invoice counts in sales once it is issued (sent or paid), on its EVENT DATE, at its location, split
-- by line category (food / bar drinks / not sales; the service charge is "not sales"; tax and gratuity never count).
-- It is written into sales_imports/sales_lines as source = 'event' (one import per invoice), so the weekly P&L,
-- Spending, Sales and the recap read it exactly like POS sales. POS syncs and file imports never replace it.
-- Voiding, or moving it back to draft, takes it out. A change landing in a finished (frozen) P&L week is recorded in
-- event_sales_changes so that week shows "newer data" and is only recalculated when someone chooses to.

-- ---------------------------------------------------------------------------
-- Settings per restaurant: invoice number prefix and counter, what's printed at the top/bottom.
-- ---------------------------------------------------------------------------
create table public.event_invoice_settings (
  org_id              uuid primary key references public.organizations (id) on delete cascade,
  prefix              text not null default 'EV-' check (prefix ~ '^[A-Za-z0-9 ._/#-]{0,12}$'),
  next_number         integer not null default 1 check (next_number between 1 and 99999999),
  contact             text check (char_length(contact) <= 200),        -- phone / email printed on the invoice
  payment_note        text check (char_length(payment_note) <= 1000),  -- e.g. "Checks payable to …"
  default_terms_days  integer not null default 14 check (default_terms_days between 0 and 365),
  updated_at          timestamptz not null default now()
);
create trigger event_invoice_settings_updated_at before update on public.event_invoice_settings for each row execute function public.set_updated_at();
create trigger event_invoice_settings_audit after insert or update or delete on public.event_invoice_settings
  for each row when (auth.uid() is not null) execute function public.audit_row_change();
alter table public.event_invoice_settings enable row level security;
revoke all on public.event_invoice_settings from anon, authenticated;
create policy event_invoice_settings_all on public.event_invoice_settings for all to authenticated
  using (public.can_manage(org_id)) with check (public.can_manage(org_id));
grant select, insert (org_id, prefix, contact, payment_note, default_terms_days), update (prefix, contact, payment_note, default_terms_days)
  on public.event_invoice_settings to authenticated;
grant all on public.event_invoice_settings to service_role;

-- ---------------------------------------------------------------------------
-- Invoices
-- ---------------------------------------------------------------------------
create table public.event_invoices (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organizations (id) on delete cascade,
  location_id       uuid not null references public.locations (id) on delete no action,
  invoice_number    text not null check (char_length(btrim(invoice_number)) between 1 and 40),
  status            text not null default 'draft' check (status in ('draft', 'sent', 'paid', 'void')),
  customer_name     text not null check (char_length(btrim(customer_name)) between 1 and 120),
  customer_company  text check (char_length(customer_company) <= 120),
  customer_email    text check (char_length(customer_email) <= 254),
  customer_phone    text check (char_length(customer_phone) <= 40),
  billing_address   text check (char_length(billing_address) <= 400),
  event_name        text not null check (char_length(btrim(event_name)) between 1 and 160),
  event_date        date not null,
  guest_count       integer check (guest_count between 0 and 100000),
  issue_date        date not null,
  due_date          date not null check (due_date >= issue_date),
  discount_kind     text check (discount_kind in ('amount', 'percent')),
  discount_value    numeric(12, 3) check (discount_value >= 0),
  service_pct       numeric(6, 3) check (service_pct between 0 and 100),
  service_taxable   boolean not null default false,
  tax_pct           numeric(6, 3) check (tax_pct between 0 and 100),
  gratuity_kind     text check (gratuity_kind in ('amount', 'percent')),
  gratuity_value    numeric(12, 3) check (gratuity_value >= 0),
  notes             text check (char_length(notes) <= 2000),   -- message to the customer
  terms             text check (char_length(terms) <= 2000),   -- payment terms / cancellation policy
  -- Worked out by the app (core/events.ts) every time the invoice or its lines are saved.
  subtotal          numeric(12, 2) not null default 0,
  discount_amount   numeric(12, 2) not null default 0,
  service_amount    numeric(12, 2) not null default 0,
  tax_amount        numeric(12, 2) not null default 0,
  gratuity_amount   numeric(12, 2) not null default 0,
  total             numeric(12, 2) not null default 0,
  sent_at           timestamptz,
  paid_at           timestamptz,
  voided_at         timestamptz,
  void_reason       text check (char_length(void_reason) <= 300),
  -- Only drafts can be deleted, and only by marking them (kept for history).
  deleted_at        timestamptz check (deleted_at is null or status = 'draft'),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (org_id, invoice_number),
  check (status <> 'void' or (voided_at is not null and void_reason is not null))
);
create index event_invoices_org_date on public.event_invoices (org_id, event_date);
create trigger event_invoices_updated_at before update on public.event_invoices for each row execute function public.set_updated_at();
create trigger event_invoices_audit after insert or update or delete on public.event_invoices for each row execute function public.audit_row_change();

-- A void invoice is final: it can't be edited, un-voided or paid.
create function public.event_invoice_guard() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.status = 'void' then raise exception 'A void invoice can''t be changed.' using errcode = 'P0001'; end if;
  return new;
end;
$$;
revoke execute on function public.event_invoice_guard() from public, anon, authenticated;
create trigger event_invoices_guard before update on public.event_invoices for each row execute function public.event_invoice_guard();

alter table public.event_invoices enable row level security;
revoke all on public.event_invoices from anon, authenticated;
create policy event_invoices_select on public.event_invoices for select to authenticated using (public.can_manage(org_id));
create policy event_invoices_insert on public.event_invoices for insert to authenticated
  with check (public.can_manage(org_id) and exists (select 1 from public.locations l where l.id = location_id and l.org_id = event_invoices.org_id));
create policy event_invoices_update on public.event_invoices for update to authenticated
  using (public.can_manage(org_id))
  with check (public.can_manage(org_id) and exists (select 1 from public.locations l where l.id = location_id and l.org_id = event_invoices.org_id));
grant select, insert, update on public.event_invoices to authenticated;
grant all on public.event_invoices to service_role;

-- ---------------------------------------------------------------------------
-- Lines. Replaced as a set whenever the invoice is saved (the audit log keeps the old ones).
-- ---------------------------------------------------------------------------
create table public.event_invoice_lines (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  invoice_id   uuid not null references public.event_invoices (id) on delete cascade,
  position     integer not null check (position between 0 and 199),
  description  text not null check (char_length(btrim(description)) between 1 and 300),
  quantity     numeric(12, 3) not null check (quantity >= 0),
  unit_price   numeric(12, 2) not null check (unit_price >= 0),
  per_person   boolean not null default false,          -- quantity follows the guest count
  category     text not null default 'food' check (category in ('food', 'alcohol', 'not_sales')),
  taxable      boolean not null default true,
  amount       numeric(12, 2) not null,                 -- quantity × unit price (cents)
  net_amount   numeric(12, 2) not null,                 -- after its share of the discount: what counts in sales
  unique (invoice_id, position)
);
create index event_invoice_lines_invoice on public.event_invoice_lines (invoice_id);
create trigger event_invoice_lines_audit after insert or update or delete on public.event_invoice_lines for each row execute function public.audit_row_change();
alter table public.event_invoice_lines enable row level security;
revoke all on public.event_invoice_lines from anon, authenticated;
create policy event_invoice_lines_select on public.event_invoice_lines for select to authenticated using (public.can_manage(org_id));
-- Writes only on this restaurant's invoices that aren't void.
create policy event_invoice_lines_insert on public.event_invoice_lines for insert to authenticated
  with check (public.can_manage(org_id) and exists (select 1 from public.event_invoices i where i.id = invoice_id and i.org_id = event_invoice_lines.org_id and i.status <> 'void' and i.deleted_at is null));
create policy event_invoice_lines_update on public.event_invoice_lines for update to authenticated
  using (public.can_manage(org_id))
  with check (public.can_manage(org_id) and exists (select 1 from public.event_invoices i where i.id = invoice_id and i.org_id = event_invoice_lines.org_id and i.status <> 'void' and i.deleted_at is null));
create policy event_invoice_lines_delete on public.event_invoice_lines for delete to authenticated
  using (public.can_manage(org_id) and exists (select 1 from public.event_invoices i where i.id = invoice_id and i.org_id = event_invoice_lines.org_id and i.status <> 'void'));
grant select, insert, update, delete on public.event_invoice_lines to authenticated;
grant all on public.event_invoice_lines to service_role;

-- ---------------------------------------------------------------------------
-- Deposits and payments received (recorded by hand; MiseView doesn't take card payments). Removing one only marks it.
-- ---------------------------------------------------------------------------
create table public.event_invoice_payments (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  invoice_id  uuid not null references public.event_invoices (id) on delete cascade,
  kind        text not null default 'payment' check (kind in ('deposit', 'payment')),
  paid_on     date not null,
  amount      numeric(12, 2) not null check (amount > 0),
  method      text not null check (method in ('cash', 'check', 'card', 'transfer', 'other')),
  reference   text check (char_length(reference) <= 120),   -- check number, last 4, transfer reference
  removed_at  timestamptz,
  created_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now()
);
create index event_invoice_payments_invoice on public.event_invoice_payments (invoice_id);
create trigger event_invoice_payments_audit after insert or update or delete on public.event_invoice_payments for each row execute function public.audit_row_change();
alter table public.event_invoice_payments enable row level security;
revoke all on public.event_invoice_payments from anon, authenticated;
create policy event_invoice_payments_select on public.event_invoice_payments for select to authenticated using (public.can_manage(org_id));
create policy event_invoice_payments_insert on public.event_invoice_payments for insert to authenticated
  with check (public.can_manage(org_id) and removed_at is null and exists (select 1 from public.event_invoices i where i.id = invoice_id and i.org_id = event_invoice_payments.org_id and i.status <> 'void' and i.deleted_at is null));
create policy event_invoice_payments_update on public.event_invoice_payments for update to authenticated
  using (public.can_manage(org_id))
  with check (public.can_manage(org_id) and exists (select 1 from public.event_invoices i where i.id = invoice_id and i.org_id = event_invoice_payments.org_id and i.status <> 'void'));
grant select, insert (org_id, invoice_id, kind, paid_on, amount, method, reference, created_by), update (removed_at) on public.event_invoice_payments to authenticated;
grant all on public.event_invoice_payments to service_role;

-- ---------------------------------------------------------------------------
-- When event sales changed for a day (posted, changed, moved or taken out). Lets a frozen P&L week show it has
-- newer data even when an invoice was voided or moved to another week. Written only by post_event_sales.
-- ---------------------------------------------------------------------------
create table public.event_sales_changes (
  id           bigint generated always as identity primary key,
  org_id       uuid not null references public.organizations (id) on delete cascade,
  location_id  uuid not null references public.locations (id) on delete cascade,
  sale_date    date not null,
  changed_at   timestamptz not null default now()
);
create index event_sales_changes_org_date on public.event_sales_changes (org_id, sale_date);
alter table public.event_sales_changes enable row level security;
revoke all on public.event_sales_changes from anon, authenticated;
create policy event_sales_changes_select on public.event_sales_changes for select to authenticated using (public.can_manage(org_id));
grant select on public.event_sales_changes to authenticated;
grant all on public.event_sales_changes to service_role;

-- ---------------------------------------------------------------------------
-- Event sales in the sales tables.
-- ---------------------------------------------------------------------------
alter table public.sales_imports drop constraint sales_imports_source_check,
  add constraint sales_imports_source_check check (source in ('file', 'square', 'toast', 'event'));
alter table public.sales_imports
  add column event_invoice_id uuid unique references public.event_invoices (id) on delete cascade,
  add constraint sales_imports_event_link check ((source = 'event') = (event_invoice_id is not null));
-- A fixed category on the line itself (event lines). Null: from the menu item / POS item setting as before.
alter table public.sales_lines add column category text check (category in ('food', 'alcohol', 'not_sales'));

-- Event sales are removed only by changing the invoice (void / back to draft), never from the Sales page.
drop policy sales_imports_delete on public.sales_imports;
create policy sales_imports_delete on public.sales_imports for delete to authenticated using (public.can_manage(org_id) and source <> 'event');

-- An invoice's sales per category (helper for post_event_sales only).
create function public.event_sales_rows(p_invoice uuid, p_org uuid, p_service numeric)
returns table (category text, net numeric) language sql stable set search_path = '' as $$
  select c.category, sum(c.net) from (
    select l.category, l.net_amount as net from public.event_invoice_lines l where l.invoice_id = p_invoice and l.org_id = p_org
    union all select 'not_sales', p_service
  ) c group by c.category having sum(c.net) <> 0 order by c.category;
$$;
revoke execute on function public.event_sales_rows(uuid, uuid, numeric) from public, anon, authenticated;

-- Write (or take out) an invoice's sales. Called by the app after every change to an invoice.
create function public.post_event_sales(p_invoice uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v public.event_invoices;
  v_import uuid;
  v_rows int;
  v_net numeric;
begin
  select * into v from public.event_invoices where id = p_invoice;
  if not found or not public.can_manage(v.org_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v.org_id::text || ':event:' || p_invoice::text, 0));

  with d as (delete from public.sales_imports where event_invoice_id = p_invoice and org_id = v.org_id returning location_id, period_start)
  insert into public.event_sales_changes (org_id, location_id, sale_date) select v.org_id, d.location_id, d.period_start from d;
  if v.status not in ('sent', 'paid') or v.deleted_at is not null then return 'removed'; end if;

  -- Sales per category: line net amounts (after the discount) plus the service charge as "not sales".
  select count(*), coalesce(sum(r.net), 0) into v_rows, v_net from public.event_sales_rows(p_invoice, v.org_id, v.service_amount) r;
  if v_rows = 0 then return 'none'; end if;

  insert into public.sales_imports (org_id, location_id, source, event_invoice_id, file_name, file_sha256, mapping, period_start, period_end, row_count, net_sales)
  values (v.org_id, v.location_id, 'event', p_invoice, left('Event invoice ' || v.invoice_number, 200),
          encode(extensions.digest(convert_to(p_invoice::text || clock_timestamp()::text, 'UTF8'), 'sha256'), 'hex'),
          '{}'::jsonb, v.event_date, v.event_date, v_rows, v_net)
  returning id into v_import;
  insert into public.sales_lines (org_id, import_id, location_id, sale_date, item_name, item_key, menu_item_id, quantity, net_sales, category)
  select v.org_id, v_import, v.location_id, v.event_date,
         left('Event ' || v.invoice_number || ' · ' || case r.category when 'food' then 'food' when 'alcohol' then 'bar drinks' else 'not sales' end, 200),
         'event:' || p_invoice::text || ':' || r.category, null, 1, r.net, r.category
  from public.event_sales_rows(p_invoice, v.org_id, v.service_amount) r;
  insert into public.event_sales_changes (org_id, location_id, sale_date) values (v.org_id, v.location_id, v.event_date);
  return 'posted';
end;
$$;
revoke execute on function public.post_event_sales(uuid) from public, anon;
grant execute on function public.post_event_sales(uuid) to authenticated;

-- Next invoice number for a restaurant (skips numbers already used, e.g. typed in by hand).
create function public.next_event_invoice_number(p_org uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  s public.event_invoice_settings;
  v_n int;
  v_num text;
begin
  if not public.can_manage(p_org) then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.event_invoice_settings (org_id) values (p_org) on conflict (org_id) do nothing;
  select * into s from public.event_invoice_settings where org_id = p_org for update;
  v_n := s.next_number;
  loop
    v_num := s.prefix || lpad(v_n::text, 4, '0');
    exit when not exists (select 1 from public.event_invoices where org_id = p_org and invoice_number = v_num);
    v_n := v_n + 1;
  end loop;
  update public.event_invoice_settings set next_number = v_n + 1 where org_id = p_org;
  return v_num;
end;
$$;
revoke execute on function public.next_event_invoice_number(uuid) from public, anon;
grant execute on function public.next_event_invoice_number(uuid) to authenticated;

-- POS syncs replace only POS days; they never touch file imports or event sales.
create or replace function public.replace_pos_day(p_org uuid, p_location uuid, p_day date, p_source text, p_sha text,
                                                  p_file_name text, p_net numeric, p_rows jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_import uuid;
  v_old int;
  v_same int;
begin
  if p_source not in ('square', 'toast') then raise exception 'unknown source'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || p_location::text, 0));

  if exists (select 1 from public.sales_imports where org_id = p_org and location_id = p_location and source = 'file'
             and period_start <= p_day and period_end >= p_day) then
    delete from public.sales_imports where org_id = p_org and location_id = p_location and source in ('square', 'toast')
      and period_start <= p_day and period_end >= p_day;
    return 'file';
  end if;

  select count(*), count(*) filter (where file_sha256 = p_sha and source = p_source) into v_old, v_same
  from public.sales_imports where org_id = p_org and location_id = p_location and source in ('square', 'toast')
    and period_start <= p_day and period_end >= p_day;
  if v_old = 1 and v_same = 1 then return 'same'; end if;

  delete from public.sales_imports where org_id = p_org and location_id = p_location and source in ('square', 'toast')
    and period_start <= p_day and period_end >= p_day;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    return case when v_old > 0 then 'cleared' else 'same' end;
  end if;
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

create or replace function public.drop_pos_days(p_org uuid, p_location uuid, p_from date, p_to date)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_org::text || ':' || p_location::text, 0));
  delete from public.sales_imports where org_id = p_org and location_id = p_location and source in ('square', 'toast')
    and period_start <= p_to and period_end >= p_from;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

-- Event lines keep their own category and are never matched to menu items.
create or replace function public.match_sales_to_menu(p_org uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  update public.sales_lines s set menu_item_id = m.id, matched_at = now()
  from public.menu_items m
  where s.org_id = p_org and m.org_id = p_org and s.menu_item_id is null and s.category is null and s.item_key = m.name_key
    and not exists (select 1 from public.sales_item_settings st where st.org_id = p_org and st.item_key = s.item_key);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

create or replace function public.sales_by_item(p_org uuid, p_from date, p_to date, p_location uuid default null, p_unmatched_only boolean default false)
returns table (menu_item_id uuid, item_key text, item_name text, quantity text, net_sales text, row_count integer, sales_category text)
language sql stable security invoker set search_path = '' as $$
  select s.menu_item_id, s.item_key, min(s.item_name), sum(s.quantity)::text, sum(s.net_sales)::text, count(*)::int,
         coalesce(min(s.category), min(m.sales_category), min(st.category), 'food')
  from public.sales_lines s
  left join public.menu_items m on m.id = s.menu_item_id
  left join public.sales_item_settings st on st.org_id = s.org_id and st.item_key = s.item_key and s.menu_item_id is null
  where s.org_id = p_org
    and (p_from is null or s.sale_date >= p_from) and (p_to is null or s.sale_date <= p_to)
    and (p_location is null or s.location_id = p_location)
    and (not p_unmatched_only or (s.menu_item_id is null and s.category is null))
  group by s.menu_item_id, s.item_key
  order by s.item_key, s.menu_item_id;
$$;

create or replace function public.sales_by_month(p_org uuid, p_from date, p_to date)
returns table (month date, food_sales text, alcohol_sales text, not_sales text, line_count integer)
language sql stable security invoker set search_path = '' as $$
  with s as (
    select date_trunc('month', s.sale_date)::date as month, s.net_sales,
           coalesce(s.category, m.sales_category, st.category, 'food') as cat
    from public.sales_lines s
    left join public.menu_items m on m.id = s.menu_item_id
    left join public.sales_item_settings st on st.org_id = s.org_id and st.item_key = s.item_key and s.menu_item_id is null
    where s.org_id = p_org and s.sale_date between p_from and p_to
  )
  select month,
         coalesce(sum(net_sales) filter (where cat = 'food'), 0)::text,
         coalesce(sum(net_sales) filter (where cat = 'alcohol'), 0)::text,
         coalesce(sum(net_sales) filter (where cat = 'not_sales'), 0)::text,
         count(*)::int
  from s group by month order by month;
$$;

-- Replace an invoice's lines in one step (all or nothing). Runs with the caller's own access (row-level security).
create function public.save_event_invoice_lines(p_invoice uuid, p_lines jsonb)
returns integer language plpgsql security invoker set search_path = '' as $$
declare v_org uuid; v_n integer;
begin
  select org_id into v_org from public.event_invoices where id = p_invoice;
  if v_org is null then raise exception 'not found' using errcode = '42501'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 200 then raise exception 'bad lines'; end if;
  delete from public.event_invoice_lines where invoice_id = p_invoice;
  insert into public.event_invoice_lines (org_id, invoice_id, position, description, quantity, unit_price, per_person, category, taxable, amount, net_amount)
  select v_org, p_invoice, r.position, r.description, r.quantity, r.unit_price, r.per_person, r.category, r.taxable, r.amount, r.net_amount
  from jsonb_to_recordset(p_lines) as r(position int, description text, quantity numeric, unit_price numeric, per_person boolean,
                                        category text, taxable boolean, amount numeric, net_amount numeric);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke execute on function public.save_event_invoice_lines(uuid, jsonb) from public, anon;
grant execute on function public.save_event_invoice_lines(uuid, jsonb) to authenticated;
