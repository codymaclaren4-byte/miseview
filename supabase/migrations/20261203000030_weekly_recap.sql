-- Weekly recap: for each restaurant and finished week, a stored summary of where food-cost money went (shown on the
-- Overview and emailed to owners and managers on Monday morning). Stored once, like a frozen P&L week, so the page and
-- the email always say the same thing. Written only by the server; readable by the restaurant's owners and managers.
create table public.weekly_recaps (
  org_id      uuid not null references public.organizations (id) on delete cascade,
  week_start  date not null,
  data        jsonb not null,
  created_at  timestamptz not null default now(),
  primary key (org_id, week_start)
);
alter table public.weekly_recaps enable row level security;
create policy weekly_recaps_select on public.weekly_recaps for select to authenticated using (public.can_manage(org_id));
grant select on public.weekly_recaps to authenticated;
grant all on public.weekly_recaps to service_role;

-- One row per person per restaurant per week once that recap email is claimed for sending (the primary key stops
-- a second copy if two runs overlap). Server only: no policies, so signed-in users can't read or write it.
create table public.recap_emails (
  org_id      uuid not null references public.organizations (id) on delete cascade,
  week_start  date not null,
  user_id     uuid not null references auth.users (id) on delete cascade,
  sent_at     timestamptz not null default now(),
  primary key (org_id, week_start, user_id)
);
alter table public.recap_emails enable row level security;
grant all on public.recap_emails to service_role;

-- Each person can turn the Monday email off (Account page or the link in the email).
alter table public.profiles add column weekly_recap_email boolean not null default true;
grant update (weekly_recap_email) on public.profiles to authenticated;
