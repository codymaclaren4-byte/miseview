-- ai_allowance() reads '<feature>_pages_per_location_month'. The advisor counts one "page" per question.
update public.plans
set entitlements = entitlements || jsonb_build_object('advisor_pages_per_location_month',
  coalesce((entitlements ->> 'advisor_messages_per_location_month')::int, 500))
where not entitlements ? 'advisor_pages_per_location_month';
