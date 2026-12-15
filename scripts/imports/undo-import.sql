-- Removes exactly one historical import, or refuses and changes nothing. Run it through
-- `node scripts/import-history.mjs undo`, which checks the target and passes the variables:
--   company, source, file_hash, commit (true/false; false rolls back after reporting).
-- Output is one JSON line of counts; never names, phones or references.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '10s';
set local search_path = public, pg_temp;
-- EXCLUSIVE also blocks the row locks that foreign keys take, so no payment, quote or project can
-- attach itself to these orders or customers while they are being checked and removed.
lock table orders, customers, import_rows, order_import_log, order_payments in exclusive mode;

create temp table undo_rows on commit drop as
  select * from import_rows
   where company_id = :'company'::uuid and source_name = :'source' and file_hash = :'file_hash';
create temp table undo_orders on commit drop as
  select o.*, r.mapped as source_mapped from orders o join undo_rows r on r.order_id = o.id;
create temp table undo_customers on commit drop as
  select c.*, o.id as by_order, o.created_at as order_created_at, o.source_mapped
    from undo_orders o join customers c on c.id = o.customer_id
   where o.pricing_snapshot_json->>'customer_match' in ('new', 'new_ambiguous_name');

do $$
declare
  n bigint;
  fk record;
begin
  if not exists (select 1 from undo_rows) then
    raise exception 'DESHACER RECHAZADO: no hay filas de esta importación.';
  end if;
  select count(*) into n from undo_rows where status = 'promoted' and order_id is null;
  if n > 0 then raise exception 'DESHACER RECHAZADO: % filas promovidas ya no tienen pedido.', n; end if;

  -- An order that existed before and was only completed by the import is not ours to delete.
  select count(*) into n from undo_orders o
   where not exists (select 1 from undo_rows r
     where r.order_id = o.id and r.source_name = o.import_source and r.row_hash = o.import_row_hash);
  if n > 0 then raise exception 'DESHACER RECHAZADO: % pedidos no nacieron en esta importación.', n; end if;

  select count(*) into n from undo_orders o
   where o.version <> 1 or o.updated_at <> o.created_at
      or o.order_status <> 'draft' or o.payment_status <> 'pending' or o.fiscal_status <> 'not_requested'
      or o.payments_summary_json <> '{}'::jsonb or o.balance_amount <> 0
      or o.external_ref is distinct from o.source_mapped->>'reference'
      or o.ordered_at is distinct from (o.source_mapped->>'ordered_at')::timestamptz
      or o.total_with_vat is distinct from round((o.source_mapped->>'total')::numeric, 2)
      or o.quantity_m3 is distinct from round((o.source_mapped->>'volume')::numeric, 2)
      or o.delivery_address_text is distinct from o.source_mapped->>'address'
      or o.scheduled_date is not null or o.scheduled_window_start is not null or o.scheduled_slot_code is not null
      or o.notes is not null or o.project_id is not null or o.quote_revision_id is not null
      or o.lead_id is not null or o.seller_id is not null or o.confirmed_at is not null
      or o.customer_accepted_at is not null or o.customer_id is null;
  if n > 0 then raise exception 'DESHACER RECHAZADO: % pedidos cambiaron después de importarse.', n; end if;

  select count(*) into n from undo_customers c
   where c.created_at <> c.order_created_at or c.updated_at <> c.created_at
      or c.display_name is distinct from c.source_mapped->>'customer'
      or c.primary_phone_norm is distinct from nullif(c.source_mapped->>'phone', '')
      or c.primary_email_norm is not null or c.merged_into_customer_id is not null
      or c.identity_status <> 'unverified';
  if n > 0 then raise exception 'DESHACER RECHAZADO: % clientes cambiaron después de importarse.', n; end if;

  select count(*) into n from order_import_log l join undo_orders o on o.id = l.order_id
   where not exists (select 1 from undo_rows r
     where r.order_id = l.order_id and r.source_name = l.import_source and r.row_hash = l.import_row_hash);
  if n > 0 then raise exception 'DESHACER RECHAZADO: % pedidos recibieron datos de otra importación.', n; end if;

  -- Whatever table points at these orders or customers, known today or not, stops the undo.
  for fk in
    select k.conrelid::regclass as tbl, k.confrelid::regclass as target, a.attname as col
      from pg_constraint k
      cross join lateral unnest(k.conkey, k.confkey) as u(con, conf)
      join pg_attribute f on f.attrelid = k.confrelid and f.attnum = u.conf and f.attname = 'id'
      join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.con
     where k.contype = 'f' and k.confrelid in ('public.orders'::regclass, 'public.customers'::regclass)
     group by 1, 2, 3
  loop
    execute format(
      'select count(*) from %s x where x.%I in (select id from %s) and not %s',
      fk.tbl, fk.col,
      case when fk.target = 'public.orders'::regclass then 'undo_orders' else 'undo_customers' end,
      case fk.tbl
        when 'public.import_rows'::regclass then 'exists (select 1 from undo_rows r where r.id = x.id)'
        when 'public.order_import_log'::regclass then 'true' -- checked above
        when 'public.orders'::regclass then 'exists (select 1 from undo_orders o where o.id = x.id)'
        else 'false'
      end) into n;
    if n > 0 then
      raise exception 'DESHACER RECHAZADO: % registros de % dependen de lo importado.', n, fk.tbl;
    end if;
  end loop;
end $$;

create temp table undo_result (what text, n bigint) on commit drop;
with d as (delete from import_rows where id in (select id from undo_rows) returning 1)
  insert into undo_result select 'filas', count(*) from d;
with d as (delete from order_import_log where order_id in (select id from undo_orders) returning 1)
  insert into undo_result select 'bitacora', count(*) from d;
with d as (delete from orders where id in (select id from undo_orders) returning 1)
  insert into undo_result select 'pedidos', count(*) from d;
with d as (delete from customers where id in (select id from undo_customers) returning 1)
  insert into undo_result select 'clientes', count(*) from d;

select jsonb_build_object(
  'eliminados', (select jsonb_object_agg(what, n) from undo_result),
  'quedan', jsonb_build_object(
    'pedidos', (select count(*) from orders),
    'clientes', (select count(*) from customers),
    'filas', (select count(*) from import_rows)));

\if :commit
  commit;
\else
  rollback;
\endif
