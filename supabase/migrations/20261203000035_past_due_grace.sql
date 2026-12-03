-- A failed payment gives 7 days of access counted from when the payment first failed. Before, the 7 days ran from
-- the end of the billing period, which Stripe has usually already moved forward by then (so a failed card could get
-- weeks, or on the annual plan most of a year, for free). The server records when a subscription became past due.
alter table public.subscriptions add column past_due_since timestamptz;

create or replace function public.org_has_access(p_org uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when s.status in ('beta', 'active') then true
      when s.status = 'trialing' then s.trial_ends_at is null or s.trial_ends_at > now()
      -- Just turned past due and not recorded yet: still on (the next sync records it).
      when s.status = 'past_due' then s.past_due_since is null or s.past_due_since + interval '7 days' > now()
      else false
    end
    from public.subscriptions s where s.org_id = p_org), false);
$$;
