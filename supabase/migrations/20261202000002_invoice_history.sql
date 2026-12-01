-- Invoice history: line categories, a reading queue with retries, manual line edits,
-- reopening approved invoices, and a spending summary computed in Postgres (exact numeric).

-- Spending categories (kind = product/credit lines). Fees and tax are categorized by kind.
alter table public.invoice_lines
  add column category text not null default 'other'
  check (category in ('produce', 'meat', 'poultry', 'seafood', 'dairy', 'bakery', 'dry_goods', 'frozen',
                      'beverage', 'alcohol', 'packaging', 'supplies', 'other'));

-- Reading queue: retries with back-off when the AI service is busy.
alter table public.invoices
  add column attempts integer not null default 0 check (attempts between 0 and 20),
  add column next_attempt_at timestamptz,
  add column processing_started_at timestamptz,
  add column batch_id uuid;
create index invoices_queue_idx on public.invoices (status, next_attempt_at) where status in ('queued', 'processing');
create index invoices_org_date_idx on public.invoices (org_id, invoice_date desc);
create index invoices_batch_idx on public.invoices (batch_id) where batch_id is not null;

-- People may set the batch id when starting an upload.
grant insert (batch_id) on public.invoices to authenticated;
grant update (category) on public.invoice_lines to authenticated;

-- Manual line add/delete while an invoice is under review.
grant insert (org_id, invoice_id, position, kind, description, item_code, quantity, quantity_unit, unit_price,
              line_total, pack_text, pack_count, pack_size, pack_unit, catch_weight, category)
  on public.invoice_lines to authenticated;
grant delete on public.invoice_lines to authenticated;

create policy invoice_lines_insert on public.invoice_lines for insert to authenticated
  with check (public.can_purchase(org_id)
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.org_id = invoice_lines.org_id and i.status = 'needs_review'));
create policy invoice_lines_delete on public.invoice_lines for delete to authenticated
  using (public.can_purchase(org_id)
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.status = 'needs_review'));

-- Lines added by people are marked as edited.
create or replace function public.mark_line_added()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    new.edited := true;
    new.confidence := 'high';
  end if;
  return new;
end;
$$;
create trigger invoice_lines_mark_added before insert on public.invoice_lines
  for each row execute function public.mark_line_added();
revoke execute on function public.mark_line_added() from public, anon, authenticated;

-- Line changes on an invoice are recorded in the audit log.
-- Only changes made by people (not the server's extraction writes) are logged.
create trigger invoice_lines_audit after insert or update or delete on public.invoice_lines
  for each row when (auth.uid() is not null) execute function public.audit_row_change();

-- Reopen an approved invoice for correction (owners and managers). Logged by the status audit trigger.
create or replace function public.reopen_invoice(p_invoice uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices%rowtype;
begin
  select * into v_inv from public.invoices where id = p_invoice for update;
  if not found or not public.has_org_role(v_inv.org_id, array['owner', 'manager']::public.member_role[]) then
    raise exception 'Invoice not found.' using errcode = 'P0002';
  end if;
  if v_inv.status <> 'approved' then
    raise exception 'Only approved invoices can be reopened.' using errcode = 'P0001';
  end if;
  update public.invoices set status = 'needs_review', approved_at = null, reviewed_by = null where id = p_invoice;
end;
$$;
revoke execute on function public.reopen_invoice(uuid) from public, anon;
grant execute on function public.reopen_invoice(uuid) to authenticated;

-- Spending summary per month, computed from approved invoices with an invoice date.
-- security invoker: row-level security of the caller applies. Amounts returned as text (exact).
create or replace function public.spending_by_month(p_org uuid, p_from date, p_to date)
returns table (month date, group_kind text, group_key text, group_label text, amount text, invoice_count integer)
language sql
stable
security invoker
set search_path = ''
as $$
  -- What was billed: the invoice total (or, if no total was printed, the sum of its lines).
  with inv as (
    select i.id, date_trunc('month', i.invoice_date)::date as month,
           coalesce(s.name, i.supplier_name, 'Unknown supplier') as supplier_label,
           coalesce(i.supplier_id::text, 'name:' || lower(coalesce(i.supplier_name, ''))) as supplier_key,
           coalesce(i.total, (select coalesce(sum(l.line_total), 0) from public.invoice_lines l where l.invoice_id = i.id)) as billed,
           (select coalesce(sum(l.line_total), 0) from public.invoice_lines l where l.invoice_id = i.id) as itemized
    from public.invoices i
    left join public.suppliers s on s.id = i.supplier_id
    where i.org_id = p_org and i.status = 'approved' and i.invoice_date between p_from and p_to
  ),
  cat as (
    select inv.month, inv.id,
           case when l.kind in ('product', 'credit') then l.category else l.kind end as category,
           coalesce(l.line_total, 0) as amount
    from inv join public.invoice_lines l on l.invoice_id = inv.id
    union all
    -- Tax printed only in the footer, and any difference between lines and total, stays visible.
    select inv.month, inv.id, 'unitemized', inv.billed - inv.itemized from inv where inv.billed <> inv.itemized
  )
  select month, 'total', 'total', 'Total', sum(billed)::text, count(*)::int from inv group by month
  union all
  select month, 'supplier', supplier_key, min(supplier_label), sum(billed)::text, count(*)::int from inv group by month, supplier_key
  union all
  select month, 'category', category, category, sum(amount)::text, count(distinct id)::int from cat group by month, category
  order by 1, 2;
$$;
revoke execute on function public.spending_by_month(uuid, date, date) from public, anon;
grant execute on function public.spending_by_month(uuid, date, date) to authenticated;

-- Invoices that are not yet counted in spending (so totals are never silently incomplete).
create or replace function public.spending_exclusions(p_org uuid)
returns table (reason text, invoice_count integer, amount text)
language sql
stable
security invoker
set search_path = ''
as $$
  select 'needs_review', count(*)::int, coalesce(sum(total), 0)::text from public.invoices
    where org_id = p_org and status in ('needs_review', 'queued', 'processing')
  union all
  select 'undated', count(*)::int, coalesce(sum(total), 0)::text from public.invoices
    where org_id = p_org and status = 'approved' and invoice_date is null
  union all
  select 'failed', count(*)::int, '0' from public.invoices
    where org_id = p_org and status = 'failed';
$$;
revoke execute on function public.spending_exclusions(uuid) from public, anon;
grant execute on function public.spending_exclusions(uuid) to authenticated;
