-- Apply after 003 with owner approval. No data, role or RLS changes.
begin;
do $$
begin
 if to_regprocedure('public.shipflow_session(uuid,uuid)') is null then
   raise exception 'Apply 003_staff_security.sql first';
 end if;
end $$;
create or replace function shipflow_private.active_session(staff_id uuid,sid uuid) returns boolean
language sql security definer stable set search_path = '' as $$
  select exists (
    select 1 from auth.sessions s
    join auth.users u on u.id=s.user_id
    where s.user_id=staff_id and s.id=sid
      and s.created_at > now() - interval '720 hours'
      and s.created_at <= now()
      and (s.not_after is null or s.not_after>now())
      and u.deleted_at is null and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until<now())
  )
$$;
revoke all on function shipflow_private.active_session(uuid,uuid) from public,anon,authenticated;
grant execute on function shipflow_private.active_session(uuid,uuid) to service_role;
commit;
