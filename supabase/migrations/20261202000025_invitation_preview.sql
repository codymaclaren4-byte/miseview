-- What an invitation link is for (shown on the /invite page before signing in). The token is a 32-byte secret,
-- so whoever holds the link may see the restaurant name, role and invited email.
create function public.invitation_preview(p_token text)
returns table (org_name text, role public.member_role, email text, state text)
language sql stable security definer set search_path = '' as $$
  select o.name, i.role, i.email,
         case when i.revoked_at is not null then 'revoked' when i.accepted_at is not null then 'used'
              when i.expires_at < now() then 'expired' else 'valid' end
  from public.invitations i join public.organizations o on o.id = i.org_id
  where i.token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;
revoke execute on function public.invitation_preview(text) from public;
grant execute on function public.invitation_preview(text) to anon, authenticated, service_role;
