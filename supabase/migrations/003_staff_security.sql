-- Independent of retention 002. Review after 001 and verify backup first.
-- No deletion or hosted session mutation. Install as postgres in SQL Editor.
begin;
create or replace function shipflow_private.active_session(staff_id uuid,sid uuid) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    join auth.users u on u.id=s.user_id
    where s.user_id=staff_id and s.id=sid and s.created_at>now()-interval '8 hours'
      and (s.not_after is null or s.not_after>now())
      and u.deleted_at is null and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<now())
  )
$$;
create or replace function public.shipflow_session(staff_id uuid,sid uuid) returns boolean
language sql security invoker stable set search_path = '' as $$
  select shipflow_private.active_session(staff_id,sid)
$$;
create or replace function public.shipflow_burst(bucket_key text) returns boolean
language sql security invoker set search_path = '' as $$
  insert into public.limits as l(bucket,hits,expires)
  values ('shipflow:'||bucket_key,1,now()+interval '1 minute')
  on conflict(bucket) do update set
    hits=case when l.expires<=now() then 1 else l.hits+1 end,
    expires=case when l.expires<=now() then now()+interval '1 minute' else l.expires end
  returning hits<=8
$$;
revoke all on function shipflow_private.active_session(uuid,uuid),public.shipflow_session(uuid,uuid),public.shipflow_burst(text) from public,anon,authenticated,service_role;
grant execute on function shipflow_private.active_session(uuid,uuid),public.shipflow_session(uuid,uuid),public.shipflow_burst(text) to service_role;

-- Preserve own_membership and require AAL2 in addition to it for client reads.
do $$
begin
 if not exists (select 1 from pg_policies where schemaname='public' and tablename='memberships' and policyname='shipflow_membership_mfa') then
   create policy shipflow_membership_mfa on public.memberships as restrictive
   for select to authenticated using ((select auth.jwt()->>'aal')='aal2');
 end if;
end $$;
notify pgrst,'reload schema';
commit;
