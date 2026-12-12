-- T1424: operators type «Alamo» for «Álamo». Customer, obra and order searches ignore accents,
-- case and repeated spaces. Read-only: no stored data changes and RLS still applies (invoker).
create function public.cej_search_key(t text) returns text
language sql stable set search_path=public,extensions,pg_temp as $$
  select nullif(lower(extensions.unaccent(regexp_replace(btrim(coalesce(t,'')),'\s+',' ','g'))),'')
$$;
revoke all on function public.cej_search_key(text) from public,anon;
grant execute on function public.cej_search_key(text) to authenticated,service_role;

-- PostgREST computed fields, filterable as display_name_key / name_key.
create function public.display_name_key(public.customers) returns text
language sql stable set search_path=public,pg_temp as $$ select public.cej_search_key($1.display_name) $$;
create function public.name_key(public.projects) returns text
language sql stable set search_path=public,pg_temp as $$ select public.cej_search_key($1.name) $$;
revoke all on function public.display_name_key(public.customers) from public,anon;
revoke all on function public.name_key(public.projects) from public,anon;
grant execute on function public.display_name_key(public.customers) to authenticated,service_role;
grant execute on function public.name_key(public.projects) to authenticated,service_role;

-- Same as 202611190002, except the customer-name branch compares accent-free keys.
create or replace function public.cej_search_orders(c uuid,term text default '',state text default '',page_number integer default 1)
returns jsonb language sql stable security invoker set search_path=public,pg_temp as $$
  with search as (
    select btrim(coalesce(term,'')) as needle,
      public.cej_search_key(term) as name_needle,
      regexp_replace(coalesce(term,''),'\D','','g') as digits
  ), intent as (
    select *, needle ~* '^P-[A-Z0-9]+$' or (
      needle ~ '[0-9]' and needle !~ '\s' and exists (
        select 1 from orders o where o.company_id=c
          and (strpos(lower(o.folio),lower(needle))>0
            or strpos(lower(o.legacy_folio_raw),lower(needle))>0)
      )
    ) as folio_only from search
  ), matched as (
    select o.*,jsonb_build_object('display_name',cu.display_name,'primary_phone_norm',cu.primary_phone_norm) as customers
    from orders o left join customers cu on cu.company_id=o.company_id and cu.id=o.customer_id
    cross join intent s
    where o.company_id=c and (state='' or o.order_status::text=state)
      and (s.needle='' or case when s.folio_only then
        strpos(lower(o.folio),lower(s.needle))>0 or strpos(lower(o.legacy_folio_raw),lower(s.needle))>0
      else
        strpos(public.cej_search_key(cu.display_name),s.name_needle)>0
        or (length(s.digits)>=7 and strpos(cu.primary_phone_norm,s.digits)>0)
      end)
  ), paged as (select * from matched order by ordered_at desc,id limit 20 offset (greatest(1,least(page_number,100000))-1)*20)
  select jsonb_build_object('total',(select count(*) from matched),'orders',coalesce((select jsonb_agg(to_jsonb(paged)) from paged),'[]'::jsonb));
$$;
revoke all on function public.cej_search_orders(uuid,text,text,integer) from public,anon;
grant execute on function public.cej_search_orders(uuid,text,text,integer) to authenticated;
