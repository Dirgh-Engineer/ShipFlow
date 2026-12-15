-- Run after 001. Does not schedule a job or execute cleanup at install time.
begin;
create or replace function public.expire_shipflow_records() returns void
language plpgsql security invoker set search_path = '' as $$
declare
  tenant record;
  recent jsonb;
  reviews jsonb;
  events jsonb;
  retired jsonb;
  bucket record;
begin
  delete from public.limits where expires < now()-interval '1 day';
  delete from public.audit_logs where recorded < now()-interval '180 days';
  for tenant in select id,state,revision from public.organizations loop
    -- Keep the duplicate check independently of identifiable export history.
    -- Byte-for-byte equivalent to marker() in lib/privacy.ts.
    retired := coalesce(tenant.state->'retired','{}'::jsonb);
    if exists (
      select 1 from jsonb_array_elements(tenant.state->'history') b
      where b->>'time' is null or b->>'shop' is null or jsonb_typeof(b->'orders') is distinct from 'array'
      or exists(select 1 from jsonb_array_elements(b->'orders') o where nullif(o->>'id','') is null)
    ) then raise exception 'Invalid export metadata. Cleanup rolled back.'; end if;
    for bucket in
      select b->>'shop' as shop, array_agg(distinct encode(sha256(convert_to(
        tenant.id::text || '|' || (b->>'shop') || '|' || (o->>'id'), 'UTF8')), 'hex')) as hashes
      from jsonb_array_elements(tenant.state->'history') b
      cross join lateral jsonb_array_elements(b->'orders') o
      where (b->>'time')::timestamptz < now()-interval '90 days'
      group by b->>'shop'
    loop
      retired := jsonb_set(retired,array[bucket.shop],(
        select jsonb_agg(distinct h order by h) from (
          select jsonb_array_elements_text(retired->bucket.shop) as h
          union all select unnest(bucket.hashes) as h
        ) merged
      ));
    end loop;
    select coalesce(jsonb_agg(b.value order by b.ordinality),'[]'::jsonb) into recent
    from jsonb_array_elements(tenant.state->'history') with ordinality b
    where (b.value->>'time')::timestamptz >= now()-interval '90 days';
    select coalesce(jsonb_agg(a.value order by a.ordinality),'[]'::jsonb) into events
    from jsonb_array_elements_text(tenant.state->'audit') with ordinality a
    where split_part(a.value,' ',1)::timestamptz >= now()-interval '180 days';
    select coalesce(jsonb_object_agg(g.key,(
        select coalesce(jsonb_object_agg(r.key,r.value),'{}'::jsonb)
        from jsonb_each(g.value) r
        where (r.value->>'time')::timestamptz >= now()-interval '30 days'
      )),'{}'::jsonb) into reviews
      from jsonb_each(coalesce(tenant.state->'reviews','{}'::jsonb)) g;
    if recent is distinct from tenant.state->'history' or events is distinct from tenant.state->'audit'
      or reviews is distinct from coalesce(tenant.state->'reviews','{}'::jsonb) then
      update public.organizations set revision=revision+1,
        state=jsonb_set(jsonb_set(jsonb_set(jsonb_set(state,'{history}',recent),'{audit}',events),'{retired}',retired),'{reviews}',reviews)
        where id=tenant.id and revision=tenant.revision;
      -- A concurrent writer won the revision check. Retry on the next run.
    end if;
  end loop;
end $$;
comment on function public.expire_shipflow_records() is 'ShipFlow retention v3 with scoped duplicate fingerprints and review expiry';
revoke all on function public.expire_shipflow_records() from public,anon,authenticated,service_role;
commit;
