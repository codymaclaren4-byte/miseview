-- MiseView foundation: tenancy, roles, audit log, configurable plans.
-- Every tenant table carries org_id and is protected by row-level security.
-- Writes that must be atomic or privileged go through SECURITY DEFINER functions
-- with an explicit empty search_path.

-- ---------------------------------------------------------------------------
-- Types and shared helpers
-- ---------------------------------------------------------------------------
create type public.member_role as enum ('owner', 'manager', 'chef', 'employee');

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text check (char_length(full_name) <= 120),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table public.organizations (
  id                    uuid primary key default gen_random_uuid(),
  name                  text not null check (char_length(btrim(name)) between 1 and 120),
  currency              char(3) not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  timezone              text not null default 'America/New_York' check (char_length(timezone) <= 64),
  target_food_cost_pct  numeric(5, 2) not null default 30
                        check (target_food_cost_pct > 0 and target_food_cost_pct < 100),
  created_by            uuid references auth.users (id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

create table public.locations (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references public.organizations (id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 1 and 120),
  address     text check (char_length(address) <= 300),
  timezone    text check (char_length(timezone) <= 64),
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index locations_org_id_idx on public.locations (org_id);

create table public.memberships (
  org_id      uuid not null references public.organizations (id) on delete cascade,
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        public.member_role not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index memberships_user_id_idx on public.memberships (user_id);

create table public.invitations (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references public.organizations (id) on delete cascade,
  email        text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(email) <= 254),
  role         public.member_role not null check (role <> 'owner'),
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  invited_by   uuid references auth.users (id) on delete set null,
  expires_at   timestamptz not null default now() + interval '7 days',
  accepted_at  timestamptz,
  accepted_by  uuid references auth.users (id) on delete set null,
  revoked_at   timestamptz,
  created_at   timestamptz not null default now()
);
create index invitations_org_id_idx on public.invitations (org_id);

create table public.audit_log (
  id           bigint generated always as identity primary key,
  org_id       uuid references public.organizations (id) on delete cascade,
  actor_id     uuid,
  action       text not null,
  entity_type  text not null,
  entity_id    text,
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);
create index audit_log_org_created_idx on public.audit_log (org_id, created_at desc);

-- Pricing lives here, not in code. One plan today: $179 per location per month.
create table public.plans (
  code                      text primary key check (code ~ '^[a-z0-9_]{2,40}$'),
  name                      text not null,
  price_cents_per_location  integer not null check (price_cents_per_location >= 0),
  currency                  char(3) not null default 'USD',
  billing_interval          text not null default 'month' check (billing_interval in ('month', 'year')),
  trial_days                integer not null default 0 check (trial_days >= 0),
  stripe_price_id           text,
  entitlements              jsonb not null default '{}'::jsonb,
  active                    boolean not null default true,
  created_at                timestamptz not null default now()
);

insert into public.plans (code, name, price_cents_per_location, currency, billing_interval, entitlements)
values ('standard', 'MiseView', 17900, 'USD', 'month',
        '{"invoice_pages_per_location_month": 600, "recipe_pages_per_location_month": 300, "advisor_messages_per_location_month": 500}'::jsonb);

-- Written only by the server (Stripe webhooks / beta provisioning).
create table public.subscriptions (
  org_id                  uuid primary key references public.organizations (id) on delete cascade,
  plan_code               text not null references public.plans (code),
  status                  text not null default 'beta'
                          check (status in ('beta', 'trialing', 'active', 'past_due', 'canceled', 'unpaid', 'incomplete')),
  stripe_customer_id      text unique,
  stripe_subscription_id  text unique,
  quantity                integer check (quantity >= 0),
  current_period_end      timestamptz,
  cancel_at               timestamptz,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create trigger profiles_updated_at      before update on public.profiles      for each row execute function public.set_updated_at();
create trigger organizations_updated_at before update on public.organizations for each row execute function public.set_updated_at();
create trigger locations_updated_at     before update on public.locations     for each row execute function public.set_updated_at();
create trigger memberships_updated_at   before update on public.memberships   for each row execute function public.set_updated_at();
create trigger subscriptions_updated_at before update on public.subscriptions for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Authorization helpers (SECURITY DEFINER so policies on memberships don't recurse)
-- ---------------------------------------------------------------------------
create or replace function public.has_org_role(p_org uuid, p_roles public.member_role[] default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    where m.org_id = p_org
      and m.user_id = (select auth.uid())
      and (p_roles is null or m.role = any (p_roles))
  );
$$;

create or replace function public.shares_org_with(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships mine
    join public.memberships theirs on theirs.org_id = mine.org_id
    where mine.user_id = (select auth.uid()) and theirs.user_id = p_user
  );
$$;

-- ---------------------------------------------------------------------------
-- Audit trigger
-- ---------------------------------------------------------------------------
create or replace function public.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row   jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_old   jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else null end;
  v_org   uuid  := coalesce((v_row ->> 'org_id')::uuid, case when tg_table_name = 'organizations' then (v_row ->> 'id')::uuid end);
begin
  -- Never copy secrets into the audit trail.
  v_row := v_row - 'token_hash';
  v_old := v_old - 'token_hash';
  -- When a whole organization is deleted, its cascaded rows are logged without an org.
  if v_org is not null and not exists (select 1 from public.organizations o where o.id = v_org) then
    v_org := null;
  end if;
  insert into public.audit_log (org_id, actor_id, action, entity_type, entity_id, details)
  values (
    v_org,
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(v_row ->> 'id', v_row ->> 'user_id'),
    jsonb_build_object('new', case when tg_op = 'DELETE' then null else v_row end, 'old', v_old)
  );
  return null;
end;
$$;

create trigger organizations_audit after insert or update or delete on public.organizations for each row execute function public.audit_row_change();
create trigger locations_audit     after insert or update or delete on public.locations     for each row execute function public.audit_row_change();
create trigger memberships_audit   after insert or update or delete on public.memberships   for each row execute function public.audit_row_change();
create trigger invitations_audit   after insert or update or delete on public.invitations   for each row execute function public.audit_row_change();
create trigger subscriptions_audit after insert or update            on public.subscriptions for each row execute function public.audit_row_change();

-- ---------------------------------------------------------------------------
-- Guard: an organization always keeps at least one owner
-- ---------------------------------------------------------------------------
create or replace function public.protect_last_owner()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    -- Allow cascades when the whole organization is being deleted.
    if not exists (select 1 from public.organizations o where o.id = old.org_id) then
      return case when tg_op = 'DELETE' then old else new end;
    end if;
    if not exists (
      select 1 from public.memberships m
      where m.org_id = old.org_id and m.role = 'owner' and m.user_id <> old.user_id
    ) then
      raise exception 'An organization must keep at least one owner.' using errcode = 'P0001';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger memberships_protect_last_owner
  before update or delete on public.memberships
  for each row execute function public.protect_last_owner();

-- ---------------------------------------------------------------------------
-- New user -> profile
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, left(nullif(btrim(new.raw_user_meta_data ->> 'full_name'), ''), 120))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- RPC: create an organization with its first location (caller becomes owner)
-- ---------------------------------------------------------------------------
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
  insert into public.subscriptions (org_id, plan_code, status, quantity) values (v_org, 'standard', 'beta', 1);
  return v_org;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPC: accept an invitation (token is the raw secret from the email link)
-- ---------------------------------------------------------------------------
create or replace function public.accept_invitation(p_token text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid    uuid := auth.uid();
  v_email  text;
  v_inv    public.invitations%rowtype;
begin
  if v_uid is null then
    raise exception 'Not signed in.' using errcode = '42501';
  end if;
  select lower(u.email) into v_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'Verify your email address before accepting an invitation.' using errcode = 'P0001';
  end if;

  select * into v_inv
  from public.invitations i
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex')
  for update;

  if not found or v_inv.revoked_at is not null or v_inv.accepted_at is not null or v_inv.expires_at < now() then
    raise exception 'This invitation is invalid or has expired.' using errcode = 'P0001';
  end if;
  if v_inv.email <> v_email then
    raise exception 'This invitation was sent to a different email address.' using errcode = 'P0001';
  end if;

  insert into public.memberships (org_id, user_id, role)
  values (v_inv.org_id, v_uid, v_inv.role)
  on conflict (org_id, user_id) do nothing;

  update public.invitations
  set accepted_at = now(), accepted_by = v_uid
  where id = v_inv.id;

  return v_inv.org_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.organizations enable row level security;
alter table public.locations     enable row level security;
alter table public.memberships   enable row level security;
alter table public.invitations   enable row level security;
alter table public.audit_log     enable row level security;
alter table public.plans         enable row level security;
alter table public.subscriptions enable row level security;

-- profiles
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.shares_org_with(id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- organizations (insert only via create_organization)
create policy organizations_select on public.organizations for select to authenticated
  using (public.has_org_role(id));
create policy organizations_update on public.organizations for update to authenticated
  using (public.has_org_role(id, array['owner', 'manager']::public.member_role[]))
  with check (public.has_org_role(id, array['owner', 'manager']::public.member_role[]));
create policy organizations_delete on public.organizations for delete to authenticated
  using (public.has_org_role(id, array['owner']::public.member_role[]));

-- locations
create policy locations_select on public.locations for select to authenticated
  using (public.has_org_role(org_id));
create policy locations_insert on public.locations for insert to authenticated
  with check (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]));
create policy locations_update on public.locations for update to authenticated
  using (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]))
  with check (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]));
create policy locations_delete on public.locations for delete to authenticated
  using (public.has_org_role(org_id, array['owner']::public.member_role[]));

-- memberships (insert only via RPCs; owners manage roles; anyone may leave)
create policy memberships_select on public.memberships for select to authenticated
  using (public.has_org_role(org_id));
create policy memberships_update on public.memberships for update to authenticated
  using (public.has_org_role(org_id, array['owner']::public.member_role[]))
  with check (public.has_org_role(org_id, array['owner']::public.member_role[]));
create policy memberships_delete on public.memberships for delete to authenticated
  using (user_id = (select auth.uid()) or public.has_org_role(org_id, array['owner']::public.member_role[]));

-- invitations: owners invite anyone (except owner); managers invite chefs and employees
create policy invitations_select on public.invitations for select to authenticated
  using (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]));
create policy invitations_insert on public.invitations for insert to authenticated
  with check (
    invited_by = (select auth.uid())
    and accepted_at is null and revoked_at is null
    and expires_at <= now() + interval '14 days'
    and (
      public.has_org_role(org_id, array['owner']::public.member_role[])
      or (public.has_org_role(org_id, array['manager']::public.member_role[]) and role in ('chef', 'employee'))
    )
  );
create policy invitations_update on public.invitations for update to authenticated
  using (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]))
  with check (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]) and accepted_at is null);

-- audit log: read-only for owners and managers; rows are written by triggers
create policy audit_log_select on public.audit_log for select to authenticated
  using (org_id is not null and public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]));

-- plans: readable by signed-in users
create policy plans_select on public.plans for select to authenticated using (active);

-- subscriptions: owners and managers can read; only the server writes
create policy subscriptions_select on public.subscriptions for select to authenticated
  using (public.has_org_role(org_id, array['owner', 'manager']::public.member_role[]));

-- ---------------------------------------------------------------------------
-- Privileges: anonymous visitors get nothing; column-level limits for updates
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on public.profiles, public.organizations, public.locations, public.memberships,
              public.invitations, public.audit_log, public.plans, public.subscriptions from authenticated;

grant select, update (full_name) on public.profiles to authenticated;
grant select, delete, update (name, currency, timezone, target_food_cost_pct) on public.organizations to authenticated;
grant select, insert (org_id, name, address, timezone, active), update (name, address, timezone, active), delete on public.locations to authenticated;
grant select, update (role), delete on public.memberships to authenticated;
grant select, insert (org_id, email, role, token_hash, invited_by, expires_at), update (revoked_at) on public.invitations to authenticated;
grant select on public.audit_log, public.plans, public.subscriptions to authenticated;

revoke execute on function public.create_organization(text, text, text) from public, anon;
revoke execute on function public.accept_invitation(text) from public, anon;
grant execute on function public.create_organization(text, text, text) to authenticated;
grant execute on function public.accept_invitation(text) to authenticated;

revoke execute on function public.has_org_role(uuid, public.member_role[]) from public, anon;
revoke execute on function public.shares_org_with(uuid) from public, anon;
grant execute on function public.has_org_role(uuid, public.member_role[]) to authenticated;
grant execute on function public.shares_org_with(uuid) to authenticated;

-- Trigger functions are never called directly.
revoke execute on function public.audit_row_change() from public, anon, authenticated;
revoke execute on function public.protect_last_owner() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
