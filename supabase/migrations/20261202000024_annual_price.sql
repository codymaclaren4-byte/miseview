-- Founder (2026-12-01): annual = 12 × monthly minus $200 per location = $1,948 per location per year.
-- Beta restaurants: code BETA300 takes a further $100 per restaurant per year, every year ($1,848 for one location).
update public.plans
set price_cents_per_location = (select price_cents_per_location * 12 - 20000 from public.plans where code = 'standard'),
    stripe_price_id = null   -- the app creates the new Stripe price (same lookup key) and retires the old one
where code = 'standard_annual';
