-- Supplier credit recovery: billing problems on approved invoices that the restaurant asks its supplier to credit
-- (price above the last order, line or invoice math that doesn't add up, a duplicate invoice, items short or damaged on
-- delivery). MiseView finds possible problems from approved invoices (deterministic, no AI) and drafts the request; the
-- restaurant sends it itself. A row is saved only when someone acts on a problem: asks for a credit, marks an item short,
-- or says it isn't an error (dismissed, so it isn't suggested again). Never hard-deleted.
create table public.supplier_claims (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid not null references public.organizations (id) on delete cascade,
  invoice_id        uuid not null references public.invoices (id) on delete cascade,
  invoice_line_id   uuid references public.invoice_lines (id) on delete set null,
  -- One row per problem: e.g. 'math:<line id>', 'price:<line id>', 'total:<invoice id>', 'dup:<invoice id>', 'short:<line id>'.
  detection_key     text not null check (char_length(detection_key) between 3 and 120),
  kind              text not null check (kind in ('price_up', 'line_math', 'invoice_math', 'duplicate', 'short', 'damaged')),
  supplier_name     text check (char_length(supplier_name) <= 200),
  -- What the restaurant asks to be credited, worked out by the server from the invoice (or quantity short x unit price).
  amount            numeric(12, 2) not null check (amount > 0 and amount < 1000000),
  quantity          numeric check (quantity > 0 and quantity < 1000000),    -- short or damaged: how many
  detail            text not null check (char_length(detail) <= 600),       -- the evidence, in plain words
  status            text not null default 'open' check (status in ('open', 'requested', 'credited', 'dismissed')),
  requested_at      timestamptz,
  resolved_at       timestamptz,
  credited_amount   numeric(12, 2) check (credited_amount >= 0 and credited_amount < 1000000),
  credit_invoice_id uuid references public.invoices (id) on delete set null,   -- the invoice the credit arrived on
  note              text check (char_length(note) <= 300),
  created_by        uuid references auth.users (id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (org_id, detection_key),
  check (status <> 'credited' or credited_amount is not null),
  check (status not in ('requested', 'credited') or requested_at is not null)
);
create index supplier_claims_org_status on public.supplier_claims (org_id, status);
create index supplier_claims_invoice on public.supplier_claims (invoice_id);
create trigger supplier_claims_updated_at before update on public.supplier_claims for each row execute function public.set_updated_at();
create trigger supplier_claims_audit after insert or update or delete on public.supplier_claims for each row execute function public.audit_row_change();

alter table public.supplier_claims enable row level security;
-- The people who handle invoices (owners, managers, chefs). The invoice, line and credit invoice must belong to the same
-- restaurant (and the line to the invoice).
create policy supplier_claims_all on public.supplier_claims for all to authenticated
  using (public.can_purchase(org_id))
  with check (
    public.can_purchase(org_id)
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.org_id = supplier_claims.org_id)
    and (invoice_line_id is null or exists (
      select 1 from public.invoice_lines l where l.id = invoice_line_id and l.invoice_id = supplier_claims.invoice_id and l.org_id = supplier_claims.org_id))
    and (credit_invoice_id is null or exists (
      select 1 from public.invoices c where c.id = credit_invoice_id and c.org_id = supplier_claims.org_id))
  );
-- No delete privilege: a claim that turns out not to be an error is dismissed (kept, so it isn't suggested again).
grant select, insert, update on public.supplier_claims to authenticated;
grant all on public.supplier_claims to service_role;

-- Where the credit request goes (the rep or the supplier's credit department). Optional; used to address the draft email.
alter table public.suppliers add column claims_email text check (claims_email is null or (char_length(claims_email) <= 254 and claims_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'));
grant update (claims_email) on public.suppliers to authenticated;
