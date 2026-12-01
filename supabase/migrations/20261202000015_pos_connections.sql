-- POS connections (Square first): sales arrive automatically instead of by CSV export.
-- Tokens live in pos_tokens, encrypted by the server (AES-256-GCM) and readable only by the service role.

create table public.pos_connections (
  id             uuid primary key default gen_random_uuid(),
  org_id         uuid not null references public.organizations (id) on delete cascade,
  provider       text not null check (provider in ('square')),
  merchant_id    text not null check (char_length(merchant_id) between 1 and 200),
  merchant_name  text check (char_length(merchant_name) <= 200),
  status         text not null default 'active' check (status in ('active', 'needs_reconnect')),
  last_sync_at   timestamptz,
  sync_started_at timestamptz,          -- one sync at a time per connection
  synced_through date,
  last_error     text check (char_length(last_error) <= 500),
  connected_by   uuid references auth.users (id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (org_id, provider)
);

-- Which POS location feeds which MiseView location.
create table public.pos_location_links (
  connection_id          uuid not null references public.pos_connections (id) on delete cascade,
  org_id                 uuid not null references public.organizations (id) on delete cascade,
  location_id            uuid not null references public.locations (id) on delete cascade,
  external_location_id   text not null check (char_length(external_location_id) between 1 and 200),
  external_location_name text check (char_length(external_location_name) <= 200),
  created_at             timestamptz not null default now(),
  primary key (connection_id, external_location_id),
  unique (location_id)
);

create table public.pos_tokens (
  connection_id     uuid primary key references public.pos_connections (id) on delete cascade,
  access_token_enc  text not null,
  refresh_token_enc text not null,
  expires_at        timestamptz,
  updated_at        timestamptz not null default now()
);

-- "Tell us you want Toast/Clover/...": counts demand; no credentials are collected.
create table public.integration_requests (
  org_id       uuid not null references public.organizations (id) on delete cascade,
  provider     text not null check (provider in ('toast', 'clover', 'lightspeed', 'spoton', 'revel', 'touchbistro', 'heartland', 'other')),
  requested_by uuid references auth.users (id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  primary key (org_id, provider)
);

-- Sales rows from a POS sync are kept apart from uploaded files (a file for the same day wins).
alter table public.sales_imports add column source text not null default 'file' check (source in ('file', 'square'));
create index sales_imports_org_loc_period_idx on public.sales_imports (org_id, location_id, period_start);

alter table public.pos_connections enable row level security;
alter table public.pos_location_links enable row level security;
alter table public.pos_tokens enable row level security;
alter table public.integration_requests enable row level security;

-- Owners/managers can see their connections; all writes go through the server after a role check.
create policy pos_connections_select on public.pos_connections for select to authenticated using (public.can_manage(org_id));
create policy pos_location_links_select on public.pos_location_links for select to authenticated using (public.can_manage(org_id));
create policy integration_requests_select on public.integration_requests for select to authenticated using (public.can_manage(org_id));
create policy integration_requests_insert on public.integration_requests for insert to authenticated with check (public.can_manage(org_id));
-- pos_tokens: no policies at all. Never readable from the browser.

revoke all on public.pos_connections, public.pos_location_links, public.pos_tokens, public.integration_requests from anon, authenticated;
grant select on public.pos_connections, public.pos_location_links to authenticated;
grant select, insert (org_id, provider) on public.integration_requests to authenticated;
grant all on public.pos_connections, public.pos_location_links, public.pos_tokens, public.integration_requests to service_role;

create trigger pos_connections_audit after insert or update or delete on public.pos_connections
  for each row when (auth.uid() is not null) execute function public.audit_row_change();
