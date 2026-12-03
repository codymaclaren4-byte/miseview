-- Managers may cancel only the invitations they're allowed to send (chefs and employees); owners may cancel any.
-- Before this, any manager could cancel a pending manager invitation the owner had sent. The role itself can never be
-- changed into a manager or owner invitation by a manager, even on projects whose tables carry Supabase's older default
-- column grants.
drop policy if exists invitations_update on public.invitations;
create policy invitations_update on public.invitations for update to authenticated
  using (
    public.has_org_role(org_id, array['owner']::public.member_role[])
    or (public.has_org_role(org_id, array['manager']::public.member_role[]) and role in ('chef', 'employee'))
  )
  with check (
    accepted_at is null and role <> 'owner'
    and (
      public.has_org_role(org_id, array['owner']::public.member_role[])
      or (public.has_org_role(org_id, array['manager']::public.member_role[]) and role in ('chef', 'employee'))
    )
  );
