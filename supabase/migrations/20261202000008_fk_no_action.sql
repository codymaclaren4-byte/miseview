-- RESTRICT foreign keys are checked immediately, which can block deleting a whole organization
-- (its locations, ingredients and recipes are removed by cascade in the same statement).
-- NO ACTION is checked at the end of the statement: deleting the organization works, while
-- deleting a single in-use location / ingredient / prep recipe directly is still refused.
alter table public.invoices drop constraint invoices_location_id_fkey,
  add constraint invoices_location_id_fkey foreign key (location_id) references public.locations (id) on delete no action;
alter table public.recipe_lines drop constraint recipe_lines_ingredient_id_fkey,
  add constraint recipe_lines_ingredient_id_fkey foreign key (ingredient_id) references public.ingredients (id) on delete no action;
alter table public.recipe_lines drop constraint recipe_lines_sub_recipe_id_fkey,
  add constraint recipe_lines_sub_recipe_id_fkey foreign key (sub_recipe_id) references public.recipes (id) on delete no action;
alter table public.sales_imports drop constraint sales_imports_location_id_fkey,
  add constraint sales_imports_location_id_fkey foreign key (location_id) references public.locations (id) on delete no action;
alter table public.sales_lines drop constraint sales_lines_location_id_fkey,
  add constraint sales_lines_location_id_fkey foreign key (location_id) references public.locations (id) on delete no action;
