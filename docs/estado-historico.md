# Estado de los pedidos históricos

Los 1,456 pedidos importados del libro se guardan como borrador, porque el libro no trae tipo de servicio ni producto y la base los pide para cualquier otro estado. Paco (el dueño) decidió el 2026-12-15 no tocar esos pedidos y mostrar en el panel el estado que da el libro.

| Estado en el libro                             | Pedidos | Etiqueta en el panel                                 | Filtro     |
| ---------------------------------------------- | ------- | ---------------------------------------------------- | ---------- |
| Finalizado                                     | 1,314   | Finalizado · histórico                               | Entregados |
| Cancelado                                      | 115     | Cancelado · histórico                                | Cancelados |
| Confirmado, Pendiente de Anticipo o sin estado | 27      | el texto del libro o «Sin estado», con «· histórico» | Borrador   |

- La etiqueta sale de `orderStateText` (`lib/schemas/internal/order-status.ts`) y el filtro, de `cej_order_state` (migración `202612160001_historical_order_state`). Si cambia una, cambia la otra.
- Un pedido que ya no está en borrador muestra su propio estado.
- «Entregados» de la página Hoy sigue contando solo entregas hechas en el sistema.
- «Cancelar pedido» ya no sale en los históricos: la base rechazaba esa acción.

## Dos fechas de 2006

Los pedidos 1134 y 1135 dicen 2006-03-21. El 1133 es del 2026-03-20 y el 1136 del 2026-03-21, así que el año está mal escrito. `scripts/imports/fix-order-dates-2006.sql` los pasa a 2026-03-21; el dato del libro queda en `pricing_snapshot_json`.

**Después de corregirlas, `import:history undo` se niega a correr.** Paco (el dueño) lo aceptó el 2026-12-15. Para volver a antes de la importación queda el respaldo de ese día.

## Pasos de Paco (el dueño) en Producción

1. **Unir el PR.** Las etiquetas cambian al publicarse; los filtros, después del paso 3.
2. **Copiar el cambio.** No muestra nada; el portapapeles queda con la migración, su registro y las dos fechas, todo en una sola transacción.

   ```powershell
   git -C D:/code/cej-landing fetch origin; $m = git -C D:/code/cej-landing show origin/main:supabase/migrations/202612160001_historical_order_state.sql | Out-String; $f = git -C D:/code/cej-landing show origin/main:scripts/imports/fix-order-dates-2006.sql | Out-String; "begin;`n$m`ninsert into supabase_migrations.schema_migrations (version, name) values ('202612160001', 'historical_order_state');`n$f`ncommit;" | Set-Clipboard
   ```

3. **Aplicarlo.** En SQL Editor, pega y pulsa **Run**. Sale bien si dice `Success. No rows returned`. Si da error, no se guarda nada: copia el mensaje y no sigas.
4. **Comprobar.** En Pedidos, «Entregados» muestra 1,314 y «Cancelados», 115.

## Cómo deshacer

Para los filtros, corre de nuevo `202612120001_accent_insensitive_search` desde su línea `create or replace function public.cej_search_orders` y luego `drop function public.cej_order_state(public.order_status_enum,text,jsonb);`. Para las fechas, resta 20 años a `ordered_at` en esos dos pedidos; eso no devuelve el uso de `undo`.
