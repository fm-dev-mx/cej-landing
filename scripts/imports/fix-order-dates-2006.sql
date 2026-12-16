-- Two imported orders (workbook references 1134 and 1135) carry 2006-03-21. Their neighbours, 1133
-- and 1136, are from 2026-03-20 and 2026-03-21, so the year was mistyped. Owner's decision, 2026-12-15.
-- pricing_snapshot_json keeps the workbook's date. After this, «import:history undo» refuses to run.
do $$
declare n integer;
begin
  update public.orders set ordered_at=ordered_at+interval '20 years', version=version+1
   where import_source is not null and external_ref in ('1134','1135')
     and ordered_at>='2006-03-20' and ordered_at<'2006-03-23';
  get diagnostics n = row_count;
  if n<>2 then raise exception 'Se esperaban 2 pedidos con fecha de 2006 y hay %. No se cambió nada.', n; end if;
end $$;
