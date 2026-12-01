-- Billing with Stripe: 14-day free trial (no card), then $179/location/month via Stripe Checkout.
-- Existing 'beta' organizations stay free. Subscriptions are written only by the server (webhooks / checkout return).

update public.plans set trial_days = 14 where code = 'standard';

alter table public.subscriptions
  add column trial_ends_at        timestamptz,
  add column cancel_at_period_end boolean not null default false,
  add column last_payment_error   text check (char_length(last_payment_error) <= 300);
alter table public.subscriptions drop constraint subscriptions_status_check,
  add constraint subscriptions_status_check
  check (status in ('beta', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete', 'incomplete_expired', 'paused'));

-- Stripe webhook events already handled (Stripe may deliver one more than once). Server only.
create table public.stripe_events (
  id          text primary key check (char_length(id) <= 255),
  type        text not null,
  received_at timestamptz not null default now()
);
alter table public.stripe_events enable row level security;
revoke all on public.stripe_events from anon, authenticated;
grant all on public.stripe_events to service_role;

-- Can this organization use MiseView right now?
-- beta (free) and active: yes. trialing: until the trial ends. past_due: 7-day grace after the period ended.
create function public.org_has_access(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when s.status in ('beta', 'active') then true
      when s.status = 'trialing' then s.trial_ends_at is null or s.trial_ends_at > now()
      when s.status = 'past_due' then s.current_period_end is null or s.current_period_end + interval '7 days' > now()
      else false
    end
    from public.subscriptions s where s.org_id = p_org), false);
$$;
revoke execute on function public.org_has_access(uuid) from public, anon;
grant execute on function public.org_has_access(uuid) to authenticated, service_role;

-- AI reading only while the organization has access (a cancelled or expired account can't run up AI costs).
create or replace function public.ai_allowance(p_org uuid, p_feature text)
returns table (used integer, allowed integer)
language sql stable security definer set search_path = '' as $$
  select
    coalesce((select sum(u.pages)::int from public.ai_usage u
              where u.org_id = p_org and u.feature = p_feature
                and u.created_at >= date_trunc('month', now() at time zone 'utc') at time zone 'utc'), 0),
    case when public.org_has_access(p_org) then
      coalesce((select (p.entitlements ->> (p_feature || '_pages_per_location_month'))::int * greatest(1, coalesce(s.quantity, 1))
                from public.subscriptions s join public.plans p on p.code = s.plan_code
                where s.org_id = p_org), 0)
    else 0 end;
$$;

-- New restaurants start a free trial (no card). The founder's existing beta organizations are unchanged.
create or replace function public.create_organization(p_name text, p_location_name text, p_timezone text default 'America/New_York')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_org uuid;
  v_trial integer;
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
  select trial_days into v_trial from public.plans where code = 'standard';
  insert into public.subscriptions (org_id, plan_code, status, quantity, trial_ends_at)
  values (v_org, 'standard', 'trialing', 1, now() + make_interval(days => coalesce(v_trial, 14)));
  return v_org;
end;
$$;
