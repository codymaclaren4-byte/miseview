-- Errors seen by MiseView (server crashes, failed background jobs), grouped by signature, so the founder hears about
-- problems before customers report them. No customer data: messages are scrubbed before they're stored. Server only.
create table public.app_errors (
  signature       text primary key check (char_length(signature) = 64),
  kind            text not null check (char_length(kind) <= 40),
  route           text check (char_length(route) <= 200),
  message         text not null check (char_length(message) <= 500),
  digest          text check (char_length(digest) <= 100),
  occurrences     integer not null default 1,
  first_seen      timestamptz not null default now(),
  last_seen       timestamptz not null default now(),
  last_alerted_at timestamptz
);
alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;
grant all on public.app_errors to service_role;

-- Record one occurrence; returns true when an alert should go out (new error, or last alert over an hour ago).
create function public.record_app_error(p_signature text, p_kind text, p_route text, p_message text, p_digest text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_alert boolean;
begin
  insert into public.app_errors (signature, kind, route, message, digest)
  values (p_signature, left(p_kind, 40), left(p_route, 200), left(p_message, 500), left(p_digest, 100))
  on conflict (signature) do update set occurrences = public.app_errors.occurrences + 1, last_seen = now(), digest = excluded.digest;
  update public.app_errors set last_alerted_at = now()
  where signature = p_signature and (last_alerted_at is null or last_alerted_at < now() - interval '1 hour')
  returning true into v_alert;
  return coalesce(v_alert, false);
end;
$$;
revoke execute on function public.record_app_error(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_app_error(text, text, text, text, text) to service_role;
