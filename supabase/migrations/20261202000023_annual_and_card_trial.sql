-- Founder's decisions (2026-12-01): 14-day free trial WITH a card (Stripe Checkout), monthly or annual billing.
-- Annual = 12 × monthly; beta restaurants get $300 off annual with a Stripe promotion code (BETA300).

insert into public.plans (code, name, price_cents_per_location, currency, billing_interval, trial_days, entitlements)
select 'standard_annual', 'MiseView (annual)', price_cents_per_location * 12, currency, 'year', 14, entitlements
from public.plans where code = 'standard'
on conflict (code) do nothing;

-- New restaurants start without access until they start the trial in Stripe Checkout (card required).
-- The founder's existing organizations ('beta' = complimentary) are unchanged.
create or replace function public.create_organization(p_name text, p_location_name text, p_timezone text default 'America/New_York')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  if (select count(*) from public.memberships m where m.user_id = v_uid and m.role = 'owner') >= 5 then
    raise exception 'Organization limit reached. Contact support to add more.' using errcode = 'P0001';
  end if;

  insert into public.organizations (name, timezone, created_by)
  values (btrim(p_name), coalesce(nullif(btrim(p_timezone), ''), 'America/New_York'), v_uid)
  returning id into v_org;

  insert into public.memberships (org_id, user_id, role) values (v_org, v_uid, 'owner');
  insert into public.locations (org_id, name, timezone) values (v_org, btrim(p_location_name), nullif(btrim(p_timezone), ''));
  insert into public.subscriptions (org_id, plan_code, status, quantity) values (v_org, 'standard', 'incomplete', 1);
  return v_org;
end;
$$;
