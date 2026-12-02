-- Which subscription first used a card for a free trial (a later trial with the same card is ended at once).
alter table public.trial_cards add column subscription_id text check (char_length(subscription_id) <= 255);
