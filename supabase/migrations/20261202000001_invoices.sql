-- Invoices: uploaded files (private storage), AI extraction results, review and approval.
-- AI output is stored as extracted (status needs_review) and never treated as verified
-- until a person approves it. Financial data is visible to owners, managers and chefs only.

create type public.invoice_status as enum
  ('uploading', 'queued', 'processing', 'needs_review', 'approved', 'failed', 'rejected');

-- Roles allowed to see and work with purchasing data.
create or replace function public.can_purchase(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_org_role(p_org, array['owner', 'manager', 'chef']::public.member_role[]);
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.suppliers (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 160),
  name_key    text not null check (char_length(name_key) between 1 and 160),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (org_id, name_key)
);

create table public.invoices (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations (id) on delete cascade,
  location_id     uuid not null references public.locations (id) on delete restrict,
  supplier_id     uuid references public.suppliers (id) on delete set null,
  status          public.invoice_status not null default 'uploading',
  supplier_name   text check (char_length(supplier_name) <= 160),
  invoice_number  text check (char_length(invoice_number) <= 80),
  invoice_date    date,
  due_date        date,
  currency        char(3) check (currency ~ '^[A-Z]{3}$'),
  subtotal        numeric(14, 2),
  tax             numeric(14, 2),
  total           numeric(14, 2),
  page_count      integer check (page_count between 0 and 100),
  flags           text[] not null default '{}',
  duplicate_of    uuid references public.invoices (id) on delete set null,
  extraction      jsonb,
  model           text,
  error           text check (char_length(error) <= 500),
  uploaded_by     uuid references auth.users (id) on delete set null,
  reviewed_by     uuid references auth.users (id) on delete set null,
  approved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index invoices_org_created_idx on public.invoices (org_id, created_at desc);
create index invoices_org_number_idx on public.invoices (org_id, supplier_id, invoice_number);

create table public.invoice_files (
  id            uuid primary key default gen_random_uuid(),
  org_id        uuid not null references public.organizations (id) on delete cascade,
  invoice_id    uuid not null references public.invoices (id) on delete cascade,
  storage_path  text not null unique,
  content_type  text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  bytes         integer not null check (bytes > 0 and bytes <= 10485760),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  position      integer not null check (position between 0 and 49),
  pages         integer not null default 1 check (pages between 1 and 100),
  created_at    timestamptz not null default now()
);
create index invoice_files_invoice_idx on public.invoice_files (invoice_id);
create index invoice_files_org_sha_idx on public.invoice_files (org_id, sha256);

create table public.invoice_lines (
  id              uuid primary key default gen_random_uuid(),
  org_id          uuid not null references public.organizations (id) on delete cascade,
  invoice_id      uuid not null references public.invoices (id) on delete cascade,
  position        integer not null check (position >= 0),
  kind            text not null check (kind in ('product', 'fee', 'credit', 'tax', 'other')),
  description     text not null check (char_length(description) <= 300),
  item_code       text check (char_length(item_code) <= 60),
  quantity        numeric(14, 4),
  quantity_unit   text check (char_length(quantity_unit) <= 30),
  unit_price      numeric(14, 4),
  line_total      numeric(14, 2),
  pack_text       text check (char_length(pack_text) <= 60),
  pack_count      numeric(12, 4) check (pack_count > 0),
  pack_size       numeric(12, 4) check (pack_size > 0),
  pack_unit       text check (char_length(pack_unit) <= 12),
  catch_weight    boolean not null default false,
  confidence      text not null default 'medium' check (confidence in ('high', 'medium', 'low')),
  flags           text[] not null default '{}',
  edited          boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index invoice_lines_invoice_idx on public.invoice_lines (invoice_id, position);

-- AI usage per organization, for quotas and cost tracking.
create table public.ai_usage (
  id             bigint generated always as identity primary key,
  org_id         uuid not null references public.organizations (id) on delete cascade,
  feature        text not null check (feature in ('invoice', 'recipe', 'advisor')),
  pages          integer not null default 0,
  input_tokens   bigint not null default 0,
  output_tokens  bigint not null default 0,
  cost_usd       numeric(12, 6) not null default 0,
  model          text,
  invoice_id     uuid references public.invoices (id) on delete set null,
  created_at     timestamptz not null default now()
);
create index ai_usage_org_created_idx on public.ai_usage (org_id, feature, created_at);

create trigger suppliers_updated_at     before update on public.suppliers     for each row execute function public.set_updated_at();
create trigger invoices_updated_at      before update on public.invoices      for each row execute function public.set_updated_at();
create trigger invoice_lines_updated_at before update on public.invoice_lines for each row execute function public.set_updated_at();
create trigger invoices_audit after insert or update of status or delete on public.invoices
  for each row execute function public.audit_row_change();

-- Edits by people mark the line as edited (server writes use the service role and set it explicitly).
create or replace function public.mark_line_edited()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    new.edited := true;
  end if;
  return new;
end;
$$;
create trigger invoice_lines_mark_edited before update on public.invoice_lines
  for each row execute function public.mark_line_edited();

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

-- Approve a reviewed invoice. Lines/header must already be correct.
create or replace function public.approve_invoice(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if not found or not public.can_purchase(v_inv.org_id) then
    raise exception 'Invoice not found.' using errcode = 'P0002';
  end if;
  if v_inv.status <> 'needs_review' then
    raise exception 'Only invoices waiting for review can be approved.' using errcode = 'P0001';
  end if;
  update public.invoices
  set status = 'approved', reviewed_by = auth.uid(), approved_at = now()
  where id = p_invoice;
end;
$$;

-- Usage this calendar month (UTC) and the allowance from the plan (per active location).
create or replace function public.ai_allowance(p_org uuid, p_feature text)
returns table (used integer, allowed integer)
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce((select sum(u.pages)::int from public.ai_usage u
              where u.org_id = p_org and u.feature = p_feature
                and u.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 0),
    coalesce((select (p.entitlements ->> (p_feature || '_pages_per_location_month'))::int
              from public.subscriptions s join public.plans p on p.code = s.plan_code
              where s.org_id = p_org), 0)
      * greatest(1, (select count(*)::int from public.locations l where l.org_id = p_org and l.active));
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.suppliers     enable row level security;
alter table public.invoices      enable row level security;
alter table public.invoice_files enable row level security;
alter table public.invoice_lines enable row level security;
alter table public.ai_usage      enable row level security;

create policy suppliers_select on public.suppliers for select to authenticated using (public.can_purchase(org_id));
create policy suppliers_update on public.suppliers for update to authenticated
  using (public.can_purchase(org_id)) with check (public.can_purchase(org_id));

create policy invoices_select on public.invoices for select to authenticated using (public.can_purchase(org_id));
-- New invoices start empty in 'uploading'; the server fills everything else.
create policy invoices_insert on public.invoices for insert to authenticated
  with check (
    public.can_purchase(org_id)
    and uploaded_by = (select auth.uid())
    and status = 'uploading'
    and exists (select 1 from public.locations l where l.id = location_id and l.org_id = invoices.org_id)
  );
-- Header corrections only while the invoice is under review.
create policy invoices_update on public.invoices for update to authenticated
  using (public.can_purchase(org_id) and status = 'needs_review')
  with check (public.can_purchase(org_id) and status = 'needs_review');
create policy invoices_delete on public.invoices for delete to authenticated
  using (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]));

create policy invoice_files_select on public.invoice_files for select to authenticated using (public.can_purchase(org_id));

create policy invoice_lines_select on public.invoice_lines for select to authenticated using (public.can_purchase(org_id));
create policy invoice_lines_update on public.invoice_lines for update to authenticated
  using (public.can_purchase(org_id)
         and exists (select 1 from public.invoices i where i.id = invoice_id and i.status = 'needs_review'))
  with check (public.can_purchase(org_id)
         and exists (select 1 from public.invoices i where i.id = invoice_id and i.status = 'needs_review'));

create policy ai_usage_select on public.ai_usage for select to authenticated
  using (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]));

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------
revoke all on public.suppliers, public.invoices, public.invoice_files, public.invoice_lines, public.ai_usage from anon, authenticated;
grant select, update (name) on public.suppliers to authenticated;
grant select, insert (org_id, location_id, uploaded_by, status), delete,
      update (location_id, supplier_name, invoice_number, invoice_date, due_date, currency, subtotal, tax, total)
  on public.invoices to authenticated;
grant select on public.invoice_files, public.ai_usage to authenticated;
grant select, update (kind, description, item_code, quantity, quantity_unit, unit_price, line_total,
                      pack_text, pack_count, pack_size, pack_unit, catch_weight)
  on public.invoice_lines to authenticated;

revoke execute on function public.can_purchase(uuid) from public, anon;
grant execute on function public.can_purchase(uuid) to authenticated;
revoke execute on function public.approve_invoice(uuid) from public, anon;
grant execute on function public.approve_invoice(uuid) to authenticated;
revoke execute on function public.ai_allowance(uuid, text) from public, anon, authenticated;
grant execute on function public.ai_allowance(uuid, text) to service_role;
revoke execute on function public.mark_line_edited() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Private storage for invoice files: invoices/<org_id>/<invoice_id>/<n>.<ext>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

-- True when the object path belongs to an invoice the caller may upload to / read.
create or replace function public.invoice_object_access(p_name text, p_for_upload boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_parts text[] := string_to_array(p_name, '/');
  v_org uuid;
  v_inv uuid;
begin
  if array_length(v_parts, 1) <> 3 or v_parts[3] !~ '^[0-9]{1,2}\.(jpg|jpeg|png|webp|pdf)$' then
    return false;
  end if;
  begin
    v_org := v_parts[1]::uuid;
    v_inv := v_parts[2]::uuid;
  exception when others then
    return false;
  end;
  if not public.can_purchase(v_org) then
    return false;
  end if;
  return exists (
    select 1 from public.invoices i
    where i.id = v_inv and i.org_id = v_org
      and (not p_for_upload or (i.status = 'uploading' and i.uploaded_by = (select auth.uid())))
  );
end;
$$;
revoke execute on function public.invoice_object_access(text, boolean) from public, anon;
grant execute on function public.invoice_object_access(text, boolean) to authenticated;

create policy invoices_bucket_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'invoices' and public.invoice_object_access(name, true));
create policy invoices_bucket_select on storage.objects for select to authenticated
  using (bucket_id = 'invoices' and public.invoice_object_access(name, false));
