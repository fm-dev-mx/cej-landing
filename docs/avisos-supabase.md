# Avisos de seguridad de Supabase (T1787)

Lectura de `cej-landing-db` (Producción) del 2026-12-15, solo lectura. La corrección es la migración `202612150001_security_advisories`. **Falta que Paco (el dueño) la aplique en Producción.**

## Lo más importante: cualquiera podía registrarse como «owner»

**Cerrado el 2026-12-15:** Paco (el dueño) apagó el registro público y Claude comprobó `disable_signup: true`. Seguían las mismas 3 cuentas y ningún perfil con rol distinto de `guest`. La migración quita la causa.

No era un aviso de Supabase; salió al revisar las funciones. Tres cosas juntas abrían la puerta:

1. El registro público estaba abierto, aunque el sitio no tiene página de registro.
2. La función vieja `handle_new_user()` copiaba a `profiles.role` el rol que manda quien se registra.
3. Cuatro políticas viejas daban acceso según ese rol, sin mirar la empresa: leer todos los clientes, todos los pedidos y todos los perfiles, y crear pedidos (esto último ya lo frenaba la falta de permiso de escritura).

El 2026-12-15 había 0 clientes y 0 pedidos, así que lo expuesto eran 2 perfiles con su correo. **La importación histórica llenaría esas tablas: la migración va antes.** Los 10 leads no dependían de ese rol. No se probó el ataque en Producción; la conclusión sale de leer las funciones, las políticas y los ajustes públicos.

## Avisos antes y después

| Aviso de Supabase                               | Antes | Después (esperado) | Qué se hizo                                                           |
| ----------------------------------------------- | ----- | ------------------ | --------------------------------------------------------------------- |
| Función sin `search_path` fijo                  | 7     | 0                  | Se fija en `public, pg_temp`                                          |
| `SECURITY DEFINER` que puede llamar `anon`      | 3     | 0                  | Se quita el permiso; nada público las usa                             |
| `SECURITY DEFINER` que puede llamar quien entró | 4     | 1                  | Queda `cej_role`, a propósito                                         |
| Tabla visible para `anon` en GraphQL            | 6     | 0                  | Se quita el permiso; son tablas viejas que la app no lee              |
| Tabla visible en GraphQL para quien entró       | 37    | 31                 | Quedan las del panel, filtradas por empresa con RLS (reglas por fila) |
| Protección de contraseñas filtradas apagada     | 1     | 1                  | Solo existe en el plan Pro; el proyecto está en el gratuito           |

- **Las 7 sin `search_path`:** `cej_immutable`, `cej_remember_previous_window`, `cej_stamp_history_window`, `prevent_payment_edits`, `recompute_order_payment_summary`, `prevent_order_pricing_edits_non_draft` y `log_order_status_history`.
- **Las 6 tablas:** `assets`, `employees`, `expense_categories`, `payment_methods`, `service_status_legacy_map` y `vendors`.

### Cómo se midió

- **Copia con los objetos viejos:** en una base local desechable, sin datos reales, se recrearon las 4 funciones, 4 políticas y 6 tablas que solo existen en Producción. Dio los mismos números que Supabase (7, 3, 4, 6 y 37) y, con la migración, los de «Después». Aplicarla dos veces no da error.
- **Registro falsificado:** antes, el perfil quedó `owner` y leyó un cliente de otra empresa; después quedó `guest` y leyó 0. El caso con la función vieja se comprobó a mano; la prueba de integración nueva solo cuida que una base limpia no dé rol ni datos a un registro falsificado.
- **Base limpia, desde cero:** 13 migraciones, 17 de 17 pruebas de integración y 9 de 9 de navegador (panel, calculadora pública y acceso).
- **Copia con los objetos viejos, mismas pruebas:** 9 de 9 de navegador y 16 de 17 de integración. La que falla espera el correo en la lista del equipo, y la función vieja (antes y después) pone el nombre.

## Por qué cada función `SECURITY DEFINER` queda así

Una función `SECURITY DEFINER` corre con los permisos de su dueño, no con los de quien la llama.

| Función                                                                           | Quién la usa                                                                            | Decisión                                                                                                   |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `get_auth_role`                                                                   | Solo las 4 políticas viejas; nada en el código ni en otra función o vista de Producción | Se quitan las políticas y se cierra                                                                        |
| `handle_new_user`                                                                 | Dos disparadores de `auth.users` al crear cuenta                                        | Se cierra y todo perfil nuevo queda `guest`. Un disparador no necesita el permiso, así que sigue corriendo |
| `log_order_status_history`                                                        | Un disparador de `orders`                                                               | Se cierra; el historial se sigue escribiendo                                                               |
| `cej_role`                                                                        | Todas las políticas del panel                                                           | Sigue abierta a quien entró: solo contesta el rol de la propia persona                                     |
| `cej_capture_web_request`, `cej_command`, `cej_promote_import` y las demás `cej_` | El servidor, con la llave de servicio                                                   | Ya estaban cerradas; no cambian                                                                            |

Las solicitudes públicas del sitio pasan por el servidor (`cej_capture_web_request`, en `app/actions/submitLead.ts`). Por eso ninguna función necesita estar abierta a `anon`.

La importación histórica dispara `cej_remember_previous_window`, `cej_stamp_history_window`, `recompute_order_payment_summary` y, en Producción, las dos viejas de `orders`. Solo cambia su `search_path`; su lógica es la misma.

## Llave que firma los JWT

El JWT es el pase que recibe quien inicia sesión. La lista pública de llaves (`/auth/v1/.well-known/jwks.json`) está vacía y la llave `anon` es HS256. Es decir, CEJ firma con el secreto compartido antiguo, no con una llave asimétrica como ES256. No es una falla: el servidor valida cada sesión con `auth.getUser()`. Cambiarla es opcional y va aparte.

## Pasos de Paco (el dueño) en Producción

1. ✅ **Cerrar el registro público** (hecho el 2026-12-15). Déjalo apagado al menos hasta aplicar la migración. Las cuentas nuevas se crean en Authentication > Users.
2. **Copiar la migración**, ya unido el PR. No muestra nada; el portapapeles queda con la migración y su registro en la lista de aplicadas, todo en una sola transacción.

   ```powershell
   git -C D:/code/cej-landing fetch origin; $sql = git -C D:/code/cej-landing show origin/main:supabase/migrations/202612150001_security_advisories.sql | Out-String; "begin;`n$sql`ninsert into supabase_migrations.schema_migrations (version, name) values ('202612150001', 'security_advisories');`ncommit;" | Set-Clipboard
   ```

3. **Aplicarla.** En SQL Editor, pega y pulsa **Run**. Sale bien si dice `Success. No rows returned`. Si da error, la transacción no guarda nada: copia el mensaje y no sigas.
4. **Comprobar.** En Advisors > Security pulsa **Refresh**: deben quedar los números de la columna «Después». Luego entra al panel y abre Pedidos y Clientes. `pnpm check:prod-schema` no ve esta migración, porque no crea objetos.
5. **Contraseñas filtradas:** nada por ahora; pide el plan Pro. Si algún día se contrata, se enciende en la configuración de contraseñas de Authentication.

## Cómo deshacer

La migración no cambia datos. Deshaz solo la parte que falle, en SQL Editor:

```sql
-- search_path: repetir por función
alter function public.recompute_order_payment_summary() reset search_path;

-- una tabla vieja que sí hiciera falta, solo lectura y solo para quien entró
grant select on public.payment_methods to authenticated;
```

No regreses las 4 políticas ni el cuerpo viejo de `handle_new_user()`: eso reabre el acceso por rol falsificado. Si a alguien le falta acceso en el panel, se corrige su membresía en `company_memberships`.
