-- Additive, after 001. Receipt digests share the existing limits expiry index/path.
begin;
create or replace function public.shipflow_webhook(digest_key text,lease integer,operation text) returns text
language plpgsql security invoker set search_path='' as $$
declare
 k text := 'webhook:'||digest_key;
 current_hits int;
begin
 if digest_key !~ '^[0-9a-f]{64}$' or lease<1 then raise exception 'Invalid receipt'; end if;
 if operation='claim' then
  insert into public.limits as l(bucket,hits,expires)
    values(k,lease,now()+interval '90 seconds')
    on conflict(bucket) do update set hits=excluded.hits,expires=excluded.expires
    where l.expires<=now() returning hits into current_hits;
  if found then return 'claimed'; end if;
  select hits into current_hits from public.limits where bucket=k;
  if current_hits=0 then return 'completed'; end if;
  return 'busy';
 end if;
 if operation not in ('complete','release') then raise exception 'Invalid action'; end if;
 update public.limits set hits=0,expires=case when operation='complete' then now()+interval '7 days' else now() end
 where bucket=k and hits=lease;
 if not found then raise exception 'Receipt lease lost'; end if;
 return 'ok';
end $$;
revoke all on function public.shipflow_webhook(text,integer,text) from public,anon,authenticated;
grant execute on function public.shipflow_webhook(text,integer,text) to service_role;
-- Remove exact shop tokens only. Preserve other stores in combined audit events.
-- The service role never receives general UPDATE on audit_logs.
create or replace function shipflow_private.redact_audit_shop(domain_name text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if domain_name is null or domain_name !~ '^[a-z0-9][a-z0-9-]{0,62}[.]myshopify[.]com$'
    then raise exception 'Invalid domain'; end if;
  update public.audit_logs
    set event=regexp_replace(event,'(^|[ ,])'||replace(domain_name,'.','[.]')||'(?=[ ,]|$)','\1[removed shop]','g')
    where domain_name=any(regexp_split_to_array(event,'[ ,]'));
end $$;
create or replace function public.shipflow_redact_audit(domain_name text) returns void
language sql security invoker set search_path='' as $$
  select shipflow_private.redact_audit_shop(domain_name)
$$;
revoke all on function shipflow_private.redact_audit_shop(text),public.shipflow_redact_audit(text)
  from public,anon,authenticated,service_role;
grant execute on function shipflow_private.redact_audit_shop(text),public.shipflow_redact_audit(text)
  to service_role;
notify pgrst,'reload schema';
commit;
