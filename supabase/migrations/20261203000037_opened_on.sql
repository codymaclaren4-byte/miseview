-- When the restaurant opened. Used by the Spending page's "All time" card: days between opening and the first invoice
-- or sale are estimated (and labeled as estimated) from the restaurant's own average. Optional; null = not set.
-- Owners and managers can change it (organizations_update policy); the server also checks it isn't in the future.
alter table public.organizations
  add column opened_on date check (opened_on >= date '1900-01-01');

grant update (opened_on) on public.organizations to authenticated;
