-- The server (service_role) saves imported recipe drafts with the same atomic function people use.
grant execute on function public.save_recipe(uuid, uuid, jsonb, jsonb) to service_role;
