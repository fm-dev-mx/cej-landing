# Importar el libro histórico: pasos de Paco (el dueño)

Cada paso lo corre **Paco (el dueño)** en su propia ventana de PowerShell 7, siempre la misma ventana y en este orden. Ningún agente corre estos pasos. Qué se importa y qué números deben salir: sección G de [`cutover-package.md`](cutover-package.md).

| Paso                                         | Estado al 2026-12-15                                 | Quién sigue |
| -------------------------------------------- | ---------------------------------------------------- | ----------- |
| Importar y deshacer, en una base local vacía | Ensayado dos veces (2026-12-14 y 2026-12-15): cuadra | Nadie       |
| Respaldo de Producción (paso 1)              | Pendiente                                            | Paco        |
| Restaurar ese respaldo (paso 1)              | Pendiente; comandos ensayados en local el 2026-12-15 | Paco        |
| Simulación contra Producción (paso 2)        | Pendiente                                            | Paco        |
| Tres aprobaciones (paso 3)                   | Evidencia lista, sin firmar                          | Paco        |
| Importación (paso 4)                         | Pendiente                                            | Paco        |

**Antes del paso 1 debe estar aplicada en Producción la migración 13**, la que prepara la tarea T1787. Sin ella no respaldes ni importes.

La conexión cifrada (SSL) del paso 1 tampoco se ha ensayado contra una base que la exija.

Las contraseñas se escriben cuando el programa las pide, sin verse en pantalla. No las pegues dentro de un comando: quedarían en el historial.

## 1. Respaldo de `cej-landing-db`

El plan gratuito de Supabase no guarda respaldos automáticos. Este archivo es la única forma de volver atrás, y **contiene datos personales**: guárdalo fuera del repo y no lo compartas.

1. En Supabase abre el proyecto `cej-landing-db`, botón **Connect**, opción **Session pooler**. Copia el host y el usuario:

   ```powershell
   $env:PGHOST = Read-Host "Host (termina en pooler.supabase.com)"
   ```

   ```powershell
   $env:PGUSER = Read-Host "Usuario (empieza con postgres.)"
   ```

   ```powershell
   $env:PGPORT = "5432"; $env:PGDATABASE = "postgres"; $env:PGSSLMODE = "require"
   ```

   No te saltes `PGSSLMODE`: desde el 2026-12-15 Producción rechaza toda conexión sin cifrar (SSL). Si un comando falla con un mensaje de `SSL`, repite esa línea en esta misma ventana.

2. Comprueba la versión del servidor. Sale bien si responde `17.6` (leído el 2026-12-15). Si responde 18 o más, no sigas: el `pg_dump` instalado es 17.11 y rechaza servidores más nuevos.

   ```powershell
   psql -W -At -c "show server_version"
   ```

3. Crea la carpeta y el respaldo:

   ```powershell
   $carpeta = "D:\respaldos-cej"; New-Item -ItemType Directory -Force $carpeta | Out-Null; $respaldo = "$carpeta\cej-landing-db_$(Get-Date -Format yyyyMMdd-HHmm).dump"
   ```

   ```powershell
   pg_dump -W -Fc --no-owner --schema=public --schema=auth --schema=supabase_migrations -f $respaldo; "Salida: $LASTEXITCODE"
   ```

   Sale bien si dice `Salida: 0`. Si dice otra cosa, borra ese archivo y no sigas.

4. Comprueba que el archivo se puede leer y anota su huella:

   ```powershell
   (pg_restore --list $respaldo | Select-String "TABLE DATA public").Count; (Get-FileHash $respaldo).Hash
   ```

   El primer número debe ser 36, las tablas que tenía Producción el 2026-12-15. Si entre tanto se aplicó una migración nueva, puede cambiar: compáralo con las tablas que muestre Supabase ese día.

### Probar que el respaldo se restaura

Estos comandos se ensayaron el 2026-12-15 con datos sintéticos: la base restaurada salió idéntica a la original. Falta correrlos con el respaldo real. Restauran en una base desechable de esta computadora, nunca en Producción; necesitan Docker abierto.

```powershell
docker run -d --name cej-prueba-respaldo -e POSTGRES_PASSWORD=local -p 127.0.0.1:56432:5432 public.ecr.aws/supabase/postgres:17.6.1.158
```

Espera un minuto. Después crea la base vacía (la contraseña es `local`):

```powershell
psql -W "host=127.0.0.1 port=56432 user=supabase_admin dbname=postgres sslmode=disable" -c "create database restaurada template template0"
```

```powershell
psql -W "host=127.0.0.1 port=56432 user=supabase_admin dbname=restaurada sslmode=disable" -c 'create schema extensions; create extension "uuid-ossp" schema extensions; create extension pgcrypto schema extensions; create extension unaccent schema extensions; drop schema public'
```

```powershell
pg_restore -W --no-owner --no-privileges --exit-on-error --single-transaction -d "host=127.0.0.1 port=56432 user=supabase_admin dbname=restaurada sslmode=disable" $respaldo; "Salida: $LASTEXITCODE"
```

Sale bien con `Salida: 0`. Comprueba además que los datos llegaron:

```powershell
psql -W -At "host=127.0.0.1 port=56432 user=supabase_admin dbname=restaurada sslmode=disable" -c "select (select count(*) from pg_tables where schemaname='public'), (select count(*) from companies), (select count(*) from company_memberships), (select count(*) from orders)"
```

Sale bien con `36|1|2|0`: tablas, empresas, miembros y pedidos de Producción al 2026-12-15. Si algo falla o no coincide, el punto 4 de la lista sigue en NO-GO: no importes. Al terminar, borra la base de prueba:

```powershell
docker rm -f -v cej-prueba-respaldo
```

## 2. Simulación contra Producción (solo lee)

Desde la carpeta de `cej-landing`, en `main` al día y con `pnpm install` hecho. La clave está en Supabase, **Project Settings**, **API Keys**, clave secreta.

```powershell
$env:CEJ_IMPORT_SUPABASE_URL = Read-Host "Project URL (https://….supabase.co)"
```

```powershell
$env:CEJ_IMPORT_SERVICE_ROLE_KEY = Read-Host "Clave secreta" -MaskInput
```

```powershell
$libro = Read-Host "Ruta completa de Registro CEJ Captura (1).xlsx"
```

Es el archivo del 2026-11-13, de 1,069,602 bytes. Hay otro más viejo con el mismo nombre; si lo eliges, el programa responde `No es el archivo revisado` y no hace nada.

```powershell
pnpm import:history $libro
```

Sale bien si dice `promovibles: 1456`, `orders 0, customers 0` y termina en `no se escribió nada`. Anota el número de **empresa**: lo pide el paso 5. Si aparece `42501`, la clave no tiene permiso de lectura: no sigas.

## 3. Las tres aprobaciones (punto 12)

Son tres permisos separados. Paco contesta cada uno por escrito en la tarea T1920 con la frase de la tabla; un agente la copia a la sección G de `cutover-package.md`.

| Aprobación                         | Evidencia                                                                                                                                                  | ¿Se puede dar ya?                                                                                                      | Frase                                                   |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| Esquema (la estructura de la base) | 12 migraciones aplicadas en Producción (leído el 2026-12-15). Falta la 13, de T1787                                                                        | No: primero se aplica la migración 13 y se repite en local el ensayo de importar y deshacer con ella                   | «Apruebo el esquema de 13 migraciones»                  |
| Publicación de la aplicación       | Commit `037cf59` (PR 61) o uno posterior que solo cambie documentos. La importación no publica nada nuevo                                                  | No: falta anotar el commit y el ID del despliegue activo, que están en Vercel, **Deployments**, el marcado **Current** | «Apruebo la aplicación en (commit), despliegue (ID)»    |
| Importación                        | Ensayo del 2026-12-15: 1,598 filas leídas, 1,456 pedidos, 142 en revisión, 712 clientes, cero diferencias; repetir no duplica y deshacer la quita completa | No: faltan el respaldo restaurado y la simulación del paso 2                                                           | «Apruebo importar f6505f0a con el respaldo del (fecha)» |

Al aprobar la importación, Paco acepta también los límites de la sección G: los 115 servicios cancelados entran como pedidos en borrador, 142 filas quedan en revisión y los pedidos posteriores al archivo no se incluyen.

## 4. Importar

Solo con el respaldo probado y las tres aprobaciones del paso 3 dadas. Si pasaron horas o alguien usó el panel desde el respaldo, haz otro respaldo antes.

```powershell
pnpm import:history $libro --apply --production-host=$(([uri]$env:CEJ_IMPORT_SUPABASE_URL).Host)
```

Pide escribir una frase con el nombre del destino. Sale bien si termina en **CUADRA**. Si se corta a la mitad, repite el mismo comando: continúa donde quedó. Si dice **NO CUADRA**, no uses los pedidos y decide si deshaces.

## 5. Deshacer, si hace falta

Usa las variables `PG…` del paso 1. Sale bien si dice `Importación deshecha.` y los eliminados son 1598 filas, 1456 pedidos y 712 clientes. Se niega si algún pedido cambió o recibió un pago después de importarse. Sin `--apply` hace la prueba completa y la revierte, aunque bloquea esas tablas unos segundos.

```powershell
$empresa = Read-Host "Número de empresa del paso 2"
```

```powershell
pnpm import:history undo --company=$empresa --production-host=$env:PGHOST
```

```powershell
pnpm import:history undo --company=$empresa --production-host=$env:PGHOST --apply
```

## 6. Al terminar

Borra la clave de la ventana y ciérrala:

```powershell
Remove-Item Env:CEJ_IMPORT_SERVICE_ROLE_KEY, Env:CEJ_IMPORT_SUPABASE_URL, Env:PGHOST, Env:PGUSER
```
