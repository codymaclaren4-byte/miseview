-- Latest vs previous purchase price per ingredient, for ingredients whose latest approved
-- purchase is on or after p_since and whose price changed. Prices as exact text.
create or replace function public.price_changes_since(p_org uuid, p_since date)
returns table (ingredient_id uuid, latest text, latest_date date, previous text, previous_date date, supplier_name text)
language sql stable security invoker set search_path = '' as $$
  with p as (
    select l.ingredient_id, l.cost_per_base, i.invoice_date, i.supplier_name,
           row_number() over (partition by l.ingredient_id order by i.invoice_date desc, i.approved_at desc nulls last, l.position desc) as rn
    from public.invoice_lines l
    join public.invoices i on i.id = l.invoice_id
    where l.org_id = p_org and i.org_id = p_org and i.status = 'approved' and i.invoice_date is not null
      and l.ingredient_id is not null and l.cost_per_base is not null and l.kind = 'product'
  )
  select a.ingredient_id, a.cost_per_base::text, a.invoice_date, b.cost_per_base::text, b.invoice_date, a.supplier_name
  from p a
  join p b on b.ingredient_id = a.ingredient_id and b.rn = 2
  where a.rn = 1 and a.invoice_date >= p_since and a.cost_per_base <> b.cost_per_base;
$$;
revoke execute on function public.price_changes_since(uuid, date) from public, anon;
grant execute on function public.price_changes_since(uuid, date) to authenticated, service_role;
