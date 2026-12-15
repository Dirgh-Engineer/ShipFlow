-- ShipFlow 001 | Run once as postgres in the SQL Editor of a new project.
-- Keep public in Data API exposed schemas. Never expose shipflow_private.
-- All objects and grants are installed atomically. No Auth signup trigger.
begin;
set local search_path = pg_catalog, public;

create schema shipflow_private;
revoke all on schema shipflow_private from public, anon, authenticated, service_role;
grant usage on schema shipflow_private to service_role;
grant usage on schema public to authenticated, service_role;

create type public.employee_role as enum
  ('Owner','Administrator','Shipping employee','Viewer');
revoke all on type public.employee_role from public, anon, authenticated, service_role;
grant usage on type public.employee_role to authenticated, service_role;

-- The owner ID is also the organization ID. Only the trusted server may
-- read state, which includes encrypted Shopify credentials.
create table public.organizations (
  id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null default 0 check (revision >= 0),
  state jsonb not null check (
    jsonb_typeof(state) = 'object' and
    state ?& array['members','identities','stores','history','audit','senders','packages','templates'] and
    jsonb_typeof(state->'members') = 'object' and
    jsonb_typeof(state->'identities') = 'object' and
    jsonb_typeof(state->'stores') = 'object' and
    jsonb_typeof(state->'history') = 'array' and
    jsonb_typeof(state->'audit') = 'array'
  )
);
create table public.memberships (
  org uuid not null references public.organizations(id) on delete cascade,
  email text not null check (email = lower(email)),
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.employee_role not null,
  primary key (org,user_id),
  unique (org,email),
  check ((role = 'Owner') = (org = user_id))
);
create index memberships_user on public.memberships(user_id);
create table public.connected_stores (
  shop text primary key check (shop = lower(shop)),
  org uuid not null references public.organizations(id) on delete cascade,
  ciphertext text not null check (length(ciphertext) > 0)
);
create index connected_stores_org on public.connected_stores(org);
create table public.export_batches (
  id uuid primary key,
  org uuid not null references public.organizations(id) on delete cascade,
  shop text not null, employee text not null, generated timestamptz not null,
  template text not null, result text not null,
  unique (org,id)
);
create index export_batches_shop on public.export_batches(shop,org);
create table public.exported_orders (
  org uuid not null, batch uuid not null, order_id text not null, order_number text not null,
  primary key (batch,order_id),
  foreign key (org,batch) references public.export_batches(org,id) on delete cascade
);
create table public.audit_logs (
  org uuid not null references public.organizations(id) on delete cascade,
  recorded timestamptz not null default now(), event text not null
);
create index audit_logs_org on public.audit_logs(org);
create table public.privacy_requests (
  id bigint generated always as identity primary key,
  shop text not null, topic text not null, received timestamptz not null default now(),
  payload text not null
);
create table public.limits (
  bucket text primary key, hits integer not null, expires timestamptz not null
);

-- Run with the migration owner's privileges only on this table. Never grant
-- the API roles direct read privileges on the Supabase Auth schema.
create function shipflow_private.project_state() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  b jsonb;
  latest text;
begin
  if tg_op = 'UPDATE' then
    if new.id <> old.id or new.revision <> old.revision + 1 then
      raise exception 'Invalid workspace revision or owner change';
    end if;
  end if;

  delete from public.memberships where org = new.id;
  insert into public.memberships(org,email,user_id,role)
  select new.id, m.key, u.id, m.value::public.employee_role
  from jsonb_each_text(new.state->'members') as m
  join auth.users as u on u.id = (new.state->'identities'->>m.key)::uuid
    and lower(u.email) = m.key and u.email_confirmed_at is not null
    and u.deleted_at is null;
  if not exists (select 1 from public.memberships
                 where org = new.id and user_id = new.id and role = 'Owner') then
    raise exception 'A verified workspace owner is required';
  end if;

  delete from public.connected_stores where org = new.id;
  insert into public.connected_stores(shop,org,ciphertext)
  select key,new.id,value from jsonb_each_text(new.state->'stores');

  delete from public.export_batches where org = new.id;
  for b in select value from jsonb_array_elements(new.state->'history') loop
    insert into public.export_batches(id,org,shop,employee,generated,template,result)
    values ((b->>'id')::uuid,new.id,b->>'shop',b->>'by',
            (b->>'time')::timestamptz,b->>'template',b->>'result');
    insert into public.exported_orders(org,batch,order_id,order_number)
    select new.id,(b->>'id')::uuid,value->>'id',value->>'number'
    from jsonb_array_elements(b->'orders');
  end loop;

  latest := new.state->'audit'->>0;
  if latest is not null and (tg_op = 'INSERT' or latest is distinct from old.state->'audit'->>0)
     and not coalesce(old.state->'audit' ? latest,false) then
    insert into public.audit_logs(org,event) values (new.id,latest);
  end if;
  return new;
end $$;
revoke all on function shipflow_private.project_state()
  from public, anon, authenticated, service_role;
create trigger project after insert or update on public.organizations
  for each row execute function shipflow_private.project_state();

-- These projections are for privileged SQL reporting only.
create view public.sender_profiles with (security_invoker=true) as
  select id org,jsonb_array_elements(state->'senders') profile from public.organizations;
create view public.package_profiles with (security_invoker=true) as
  select id org,jsonb_array_elements(state->'packages') profile from public.organizations;
create view public.excel_templates with (security_invoker=true) as
  select id org,t.value,t.ordinality template_id from public.organizations
  cross join lateral jsonb_array_elements(state->'templates') with ordinality t;
create view public.template_mappings with (security_invoker=true) as
  select org,template_id,jsonb_array_elements_text(value->'map') field from public.excel_templates;

-- Deny by default even if project-wide automatic grants are later changed.
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.connected_stores enable row level security;
alter table public.export_batches enable row level security;
alter table public.exported_orders enable row level security;
alter table public.audit_logs enable row level security;
alter table public.privacy_requests enable row level security;
alter table public.limits enable row level security;
revoke all on table public.organizations, public.memberships, public.connected_stores,
  public.export_batches, public.exported_orders, public.audit_logs, public.privacy_requests,
  public.limits, public.sender_profiles, public.package_profiles, public.excel_templates,
  public.template_mappings from public, anon, authenticated, service_role;
revoke all on sequence public.privacy_requests_id_seq from public, anon, authenticated, service_role;

-- The only client policy. No direct write policies or token policies.
grant select on public.memberships to authenticated;
create policy own_membership on public.memberships for select to authenticated
  using (user_id = (select auth.uid()));

-- service_role bypasses RLS. The backend verifies the user's identity, tenant
-- and role before issuing workspace requests. Triggers write the projections.
grant select, insert, update on public.organizations to service_role;
grant select on public.memberships to service_role;
grant select (org,shop) on public.connected_stores, public.export_batches to service_role;
grant insert, delete on public.privacy_requests to service_role;
grant select (shop) on public.privacy_requests to service_role;
grant usage on sequence public.privacy_requests_id_seq to service_role;
grant delete on public.audit_logs to service_role;
grant select (event) on public.audit_logs to service_role;
grant select, insert, update on public.limits to service_role;

create function public.take_request(k text) returns boolean
language sql security invoker set search_path = '' as $$
  insert into public.limits as l(bucket,hits,expires)
  values (k,1,now()+interval '1 minute')
  on conflict(bucket) do update set
    hits = case when l.expires < now() then 1 else l.hits+1 end,
    expires = case when l.expires < now() then now()+interval '1 minute' else l.expires end
  returning hits <= 60
$$;

create function shipflow_private.lookup_employee(address text) returns uuid
language sql stable security definer set search_path = '' as $$
  select u.id from auth.users u where lower(u.email)=lower(address)
    and u.email_confirmed_at is not null and u.deleted_at is null limit 1
$$;
create function public.verified_employee(address text) returns uuid
language sql stable security invoker set search_path = '' as $$
  select shipflow_private.lookup_employee(address)
$$;
revoke all on function public.take_request(text), public.verified_employee(text),
  shipflow_private.lookup_employee(text) from public, anon, authenticated, service_role;
grant execute on function public.take_request(text), public.verified_employee(text),
  shipflow_private.lookup_employee(text) to service_role;

-- Schedule using Supabase Cron as postgres. No Data API caller needs this.
create function public.expire_shipflow_records() returns void
language plpgsql security invoker set search_path = '' as $$
begin
  delete from public.limits where expires < now()-interval '1 day';
  delete from public.audit_logs where recorded < now()-interval '180 days';
  update public.organizations o set revision=revision+1,
    state=jsonb_set(state,'{history}',coalesce((
      select jsonb_agg(b.value order by b.ordinality)
      from jsonb_array_elements(o.state->'history') with ordinality b
      where (b.value->>'time')::timestamptz >= now()-interval '90 days'
    ),'[]'::jsonb))
  where exists(select 1 from public.export_batches where org=o.id
               and generated < now()-interval '90 days');
end $$;
revoke all on function public.expire_shipflow_records()
  from public, anon, authenticated, service_role;

notify pgrst, 'reload schema';
commit;

