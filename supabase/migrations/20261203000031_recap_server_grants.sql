-- The Monday recap email job runs on the server (service role) and costs dishes at a week's prices, so it needs the
-- price lookup the signed-in app already uses. It always passes an org id it looked up itself.
grant execute on function public.ingredient_prices_as_of(uuid, date) to service_role;
