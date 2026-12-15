-- After 003 and 005. Membership reads go through ShipFlow's authorized server only.
-- No account, password, factor, session or organization records are modified.
begin;
do $$
begin
  if to_regprocedure('public.shipflow_session(uuid,uuid)') is null
    or to_regprocedure('public.shipflow_burst(text)') is null
    or not coalesce(pg_get_functiondef(to_regprocedure('shipflow_private.active_session(uuid,uuid)')) like '%720 hours%',false)
    then raise exception 'Apply approved staff and session migrations first'; end if;
end $$;
alter table public.memberships enable row level security;
revoke select on public.memberships from public, anon, authenticated;
grant select on public.memberships to service_role;
drop policy if exists shipflow_membership_mfa on public.memberships;
notify pgrst, 'reload schema';
commit;
