-- Fixes from the overnight independent review.

-- 1. One free trial per person and per card (not per restaurant: deleting and recreating a restaurant
--    doesn't give a new trial). Server only.
alter table public.profiles add column trial_used_at timestamptz;
create table public.trial_cards (
  fingerprint   text primary key check (char_length(fingerprint) between 8 and 64),
  first_used_at timestamptz not null default now()
);
alter table public.trial_cards enable row level security;
revoke all on public.trial_cards from anon, authenticated;
grant all on public.trial_cards to service_role;

-- 9. Beta restaurants are marked by the founder (admin page); the beta discount is applied by the server at checkout,
--    not by a public code anyone could type.
alter table public.organizations add column beta_tester boolean not null default false;
revoke update (beta_tester) on public.organizations from authenticated;

-- 4. Access for each restaurant the signed-in person belongs to, in one call (checked on every request).
create function public.my_org_access()
returns table (org_id uuid, has_access boolean)
language sql stable security definer set search_path = '' as $$
  select m.org_id, public.org_has_access(m.org_id) from public.memberships m where m.user_id = (select auth.uid());
$$;
revoke execute on function public.my_org_access() from public, anon;
grant execute on function public.my_org_access() to authenticated, service_role;

-- 5. Only the owner can add, close or reopen a location (it changes the bill); at most 50 locations.
create function public.guard_locations()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then return new; end if;  -- the server (service role)
  if tg_op = 'INSERT' or new.active is distinct from old.active then
    if not public.has_org_role(new.org_id, array['owner']::public.member_role[]) then
      raise exception 'Only the owner can add, close or reopen a location.' using errcode = '42501';
    end if;
  end if;
  if tg_op = 'INSERT' and (select count(*) from public.locations l where l.org_id = new.org_id) >= 50 then
    raise exception 'Location limit reached. Contact support to add more.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
create trigger locations_guard before insert or update on public.locations for each row execute function public.guard_locations();

-- Worker: restaurants with reading work, each once (a busy restaurant can't hide the others). Server only.
create function public.orgs_with_queued_work()
returns table (org_id uuid) language sql stable security definer set search_path = '' as $$
  select distinct i.org_id from public.invoices i where i.status in ('queued', 'processing')
  union
  select distinct r.org_id from public.recipe_imports r where r.status in ('queued', 'processing');
$$;
revoke execute on function public.orgs_with_queued_work() from public, anon, authenticated;
grant execute on function public.orgs_with_queued_work() to service_role;
