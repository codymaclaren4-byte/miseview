-- Supplier claims are never hard-deleted (dropped claims become 'dismissed', so the history stays).
-- Projects created with Supabase's older default grants give authenticated every privilege on new tables,
-- and the claims policy covers all commands, so take delete away explicitly. Deleting a whole restaurant still
-- removes its claims (foreign-key cascade; no table privilege is needed for that).
revoke delete, truncate, references, trigger on public.supplier_claims from anon, authenticated;
revoke all on public.supplier_claims from anon;
