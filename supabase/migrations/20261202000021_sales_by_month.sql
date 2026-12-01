-- Monthly sales split the same way as the weekly P&L: food, bar drinks, and not sales (gift cards, merchandise).
-- Months with no imported sales return no row (shown as "no sales imported", never as $0).
create function public.sales_by_month(p_org uuid, p_from date, p_to date)
returns table (month date, food_sales text, alcohol_sales text, not_sales text, line_count integer)
language sql stable security invoker set search_path = '' as $$
  with s as (
    select date_trunc('month', s.sale_date)::date as month, s.net_sales,
           coalesce(m.sales_category, st.category, 'food') as cat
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
revoke execute on function public.sales_by_month(uuid, date, date) from public, anon;
grant execute on function public.sales_by_month(uuid, date, date) to authenticated, service_role;
