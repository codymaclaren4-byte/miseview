-- The server (service_role: webhooks, provisioning, admin jobs) needs explicit
-- table privileges. Newer Supabase projects do not grant them by default.
-- service_role bypasses RLS; it is only ever used from server code.
grant usage on schema public to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
