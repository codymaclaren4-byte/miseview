-- Which credit line a claim was settled with, so the same credit is never offered for a second claim.
alter table public.supplier_claims add column credit_line_id uuid references public.invoice_lines (id) on delete set null;

drop policy supplier_claims_all on public.supplier_claims;
create policy supplier_claims_all on public.supplier_claims for all to authenticated
  using (public.can_purchase(org_id))
  with check (
    public.can_purchase(org_id)
    and exists (select 1 from public.invoices i where i.id = invoice_id and i.org_id = supplier_claims.org_id)
    and (invoice_line_id is null or exists (
      select 1 from public.invoice_lines l where l.id = invoice_line_id and l.invoice_id = supplier_claims.invoice_id and l.org_id = supplier_claims.org_id))
    and (credit_invoice_id is null or exists (
      select 1 from public.invoices c where c.id = credit_invoice_id and c.org_id = supplier_claims.org_id))
    and (credit_line_id is null or exists (
      select 1 from public.invoice_lines cl where cl.id = credit_line_id and cl.invoice_id = supplier_claims.credit_invoice_id and cl.org_id = supplier_claims.org_id))
  );
