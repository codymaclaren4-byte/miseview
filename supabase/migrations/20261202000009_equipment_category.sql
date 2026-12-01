-- New spending category: equipment & smallwares (pots, pans, utensils, appliances).
-- Like cleaning and packaging, it never counts toward food cost.
alter table public.invoice_lines drop constraint invoice_lines_category_check,
  add constraint invoice_lines_category_check check (category in ('produce', 'meat', 'poultry', 'seafood', 'dairy', 'bakery',
    'dry_goods', 'frozen', 'beverage', 'alcohol', 'packaging', 'supplies', 'equipment', 'other'));
alter table public.ingredients drop constraint ingredients_category_check,
  add constraint ingredients_category_check check (category in ('produce', 'meat', 'poultry', 'seafood', 'dairy', 'bakery',
    'dry_goods', 'frozen', 'beverage', 'alcohol', 'packaging', 'supplies', 'equipment', 'other'));
