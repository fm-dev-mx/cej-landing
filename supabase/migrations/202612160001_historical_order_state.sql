-- Imported historical orders stay 'draft' because the workbook has no service type or product,
-- which valid_operational_state requires. The panel filters them by the status the workbook gives.
-- Once someone moves the order, its own status wins. Changes no data.
-- Keep in step with orderStateText in lib/schemas/internal/order-status.ts.
create function public.cej_order_state(status public.order_status_enum, source text, snapshot jsonb)
returns text language sql immutable security invoker set search_path=public,pg_temp as $$
  select case when status='draft' and source is not null then
    case btrim(snapshot->'original_values'->>'source_status')
      when 'Finalizado' then 'completed'
      when 'cancelled' then 'cancelled'
      else 'draft' end
  else status::text end;
$$;
revoke all on function public.cej_order_state(public.order_status_enum,text,jsonb) from public,anon;
grant execute on function public.cej_order_state(public.order_status_enum,text,jsonb) to authenticated;

-- Same as 202612120001, except the state filter uses cej_order_state.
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
    where o.company_id=c and (state='' or public.cej_order_state(o.order_status,o.import_source,o.pricing_snapshot_json)=state)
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
