-- Persistent rate limits and a daily spending cap for the public invoice scanner
-- on the marketing site. Only the server (service role) can call these functions.
-- Visitors are identified by a salted hash of their IP address; raw IPs are never stored.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.scanner_quota (
  bucket      text primary key,
  hits        integer not null default 0,
  expires_at  timestamptz not null
);
create index scanner_quota_expires_idx on private.scanner_quota (expires_at);

create table private.scanner_spend (
  day            date primary key,
  scans          integer not null default 0,
  input_tokens   bigint not null default 0,
  output_tokens  bigint not null default 0,
  cost_usd       numeric(12, 6) not null default 0
);

-- Returns 'ok' or the name of the limit that was hit:
-- 'disabled', 'global_budget', 'global_scans', 'client_hour', 'client_day'.
create or replace function public.scanner_take_quota(
  p_client            text,
  p_hour_limit        integer,
  p_day_limit         integer,
  p_global_day_scans  integer,
  p_daily_budget_usd  numeric
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now    timestamptz := now();
  v_day    date := (v_now at time zone 'utc')::date;
  v_hour   integer;
  v_daily  integer;
  v_spend  private.scanner_spend%rowtype;
begin
  if p_client is null or p_client !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid client id';
  end if;
  if p_daily_budget_usd is null or p_daily_budget_usd <= 0 or p_global_day_scans is null or p_global_day_scans <= 0 then
    return 'disabled';
  end if;

  insert into private.scanner_spend (day) values (v_day) on conflict (day) do nothing;
  select * into v_spend from private.scanner_spend where day = v_day for update;

  if v_spend.cost_usd >= p_daily_budget_usd then
    return 'global_budget';
  end if;
  if v_spend.scans >= p_global_day_scans then
    return 'global_scans';
  end if;

  insert into private.scanner_quota (bucket, hits, expires_at)
  values ('h:' || p_client || ':' || to_char(v_now at time zone 'utc', 'YYYYMMDDHH24'), 1, v_now + interval '2 hours')
  on conflict (bucket) do update set hits = private.scanner_quota.hits + 1
  returning hits into v_hour;

  insert into private.scanner_quota (bucket, hits, expires_at)
  values ('d:' || p_client || ':' || to_char(v_now at time zone 'utc', 'YYYYMMDD'), 1, v_now + interval '2 days')
  on conflict (bucket) do update set hits = private.scanner_quota.hits + 1
  returning hits into v_daily;

  -- Occasional cleanup of expired buckets.
  if random() < 0.02 then
    delete from private.scanner_quota where expires_at < v_now;
  end if;

  if v_hour > p_hour_limit then
    return 'client_hour';
  end if;
  if v_daily > p_day_limit then
    return 'client_day';
  end if;

  update private.scanner_spend set scans = scans + 1 where day = v_day;
  return 'ok';
end;
$$;

-- Records the actual token usage and cost of a completed scan.
create or replace function public.scanner_record_usage(p_input_tokens bigint, p_output_tokens bigint, p_cost_usd numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_day date := (now() at time zone 'utc')::date;
begin
  insert into private.scanner_spend (day, input_tokens, output_tokens, cost_usd)
  values (v_day, greatest(p_input_tokens, 0), greatest(p_output_tokens, 0), greatest(p_cost_usd, 0))
  on conflict (day) do update set
    input_tokens  = private.scanner_spend.input_tokens  + excluded.input_tokens,
    output_tokens = private.scanner_spend.output_tokens + excluded.output_tokens,
    cost_usd      = private.scanner_spend.cost_usd      + excluded.cost_usd;
end;
$$;

revoke execute on function public.scanner_take_quota(text, integer, integer, integer, numeric) from public, anon, authenticated;
revoke execute on function public.scanner_record_usage(bigint, bigint, numeric) from public, anon, authenticated;
grant usage on schema private to service_role;
grant all on all tables in schema private to service_role;
grant execute on function public.scanner_take_quota(text, integer, integer, integer, numeric) to service_role;
grant execute on function public.scanner_record_usage(bigint, bigint, numeric) to service_role;
