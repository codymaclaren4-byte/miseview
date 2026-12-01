-- Food cost % is food purchases divided by FOOD sales. Bar sales, gift cards, merchandise and service charges
-- must not dilute it. Each menu item says what it counts as; POS items that aren't on the menu can be marked too.

alter table public.menu_items
  add column sales_category text not null default 'food' check (sales_category in ('food', 'alcohol'));

-- POS items that aren't menu dishes: bar drinks not costed in MiseView, or not sales at all (gift cards, merch, tips).
create table public.sales_item_settings (
  org_id      uuid not null references public.organizations (id) on delete cascade,
  item_key    text not null check (char_length(item_key) between 1 and 200),
  category    text not null check (category in ('alcohol', 'not_sales')),
  updated_by  uuid references auth.users (id) on delete set null default auth.uid(),
  updated_at  timestamptz not null default now(),
  primary key (org_id, item_key)
);
alter table public.sales_item_settings enable row level security;
create policy sales_item_settings_all on public.sales_item_settings for all to authenticated
  using (public.can_manage(org_id)) with check (public.can_manage(org_id));
grant select, insert (org_id, item_key, category), update (category), delete on public.sales_item_settings to authenticated;
grant all on public.sales_item_settings to service_role;
create trigger sales_item_settings_audit after insert or update or delete on public.sales_item_settings
  for each row when (auth.uid() is not null) execute function public.audit_row_change();

-- Matching a sold item to the menu after a week froze counts as newer data for that week.
grant update (matched_at) on public.sales_lines to authenticated;

-- Sales per item now also say what they count as: food, alcohol, or not sales.
drop function public.sales_by_item(uuid, date, date, uuid, boolean);
create function public.sales_by_item(p_org uuid, p_from date, p_to date, p_location uuid default null, p_unmatched_only boolean default false)
returns table (menu_item_id uuid, item_key text, item_name text, quantity text, net_sales text, row_count integer, sales_category text)
language sql stable security invoker set search_path = '' as $$
  select s.menu_item_id, s.item_key, min(s.item_name), sum(s.quantity)::text, sum(s.net_sales)::text, count(*)::int,
         coalesce(min(m.sales_category), min(st.category), 'food')
  from public.sales_lines s
  left join public.menu_items m on m.id = s.menu_item_id
  left join public.sales_item_settings st on st.org_id = s.org_id and st.item_key = s.item_key and s.menu_item_id is null
  where s.org_id = p_org
    and (p_from is null or s.sale_date >= p_from) and (p_to is null or s.sale_date <= p_to)
    and (p_location is null or s.location_id = p_location)
    and (not p_unmatched_only or s.menu_item_id is null)
  group by s.menu_item_id, s.item_key
  order by s.item_key, s.menu_item_id;
$$;
revoke execute on function public.sales_by_item(uuid, date, date, uuid, boolean) from public, anon;
grant execute on function public.sales_by_item(uuid, date, date, uuid, boolean) to authenticated, service_role;
