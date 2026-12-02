-- Record when each person agreed to the Terms of Service / Privacy Policy, and which version (written by the server).
alter table public.profiles
  add column terms_accepted_at timestamptz,
  add column terms_version     text check (char_length(terms_version) <= 40);
-- Consent to automatic renewal given on the Billing page before starting a subscription (server-written).
alter table public.subscriptions
  add column renewal_consent_at timestamptz;
