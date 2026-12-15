# Importar el libro histórico: pasos de Paco (el dueño)

Cada paso lo corre **Paco (el dueño)** en su propia ventana de PowerShell 7, siempre la misma ventana y en este orden. Ningún agente corre estos pasos. Qué se importa y qué números deben salir: sección G de [`cutover-package.md`](cutover-package.md).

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

2. Comprueba la versión del servidor. Sigue solo si empieza con **17** o menos: el `pg_dump` instalado es 17.11 y rechaza servidores más nuevos.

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

   El primer número debe ser 36, las tablas que tenía Producción el 2026-12-09.

### Probar que el respaldo se restaura

**Estos comandos no se han ensayado.** El ensayo local cubrió la creación del respaldo, no la restauración. Restauran en una base desechable de esta computadora, nunca en Producción; necesitan Docker abierto.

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

Sale bien con `Salida: 0`. Si falla, el punto 4 de la lista sigue en NO-GO: no importes. Al terminar, borra la base de prueba:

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

```powershell
pnpm import:history $libro
```

Sale bien si dice `promovibles: 1456`, `orders 0, customers 0` y termina en `no se escribió nada`. Anota el número de **empresa**: lo pide el paso 4. Si aparece `42501`, la clave no tiene permiso de lectura: no sigas.

## 3. Importar

Solo con el respaldo probado y las tres autorizaciones del punto 12 dadas.

```powershell
pnpm import:history $libro --apply --production-host=$(([uri]$env:CEJ_IMPORT_SUPABASE_URL).Host)
```

Pide escribir una frase con el nombre del destino. Sale bien si termina en **CUADRA**. Si se corta a la mitad, repite el mismo comando: continúa donde quedó. Si dice **NO CUADRA**, no uses los pedidos y decide si deshaces.

## 4. Deshacer, si hace falta

Usa las variables `PG…` del paso 1. Se niega si algún pedido cambió o recibió un pago después de importarse. Sin `--apply` hace la prueba completa y la revierte, aunque bloquea esas tablas unos segundos.

```powershell
$empresa = Read-Host "Número de empresa del paso 2"
```

```powershell
pnpm import:history undo --company=$empresa --production-host=$env:PGHOST
```

```powershell
pnpm import:history undo --company=$empresa --production-host=$env:PGHOST --apply
```

## 5. Al terminar

Borra la clave de la ventana y ciérrala:

```powershell
Remove-Item Env:CEJ_IMPORT_SERVICE_ROLE_KEY, Env:CEJ_IMPORT_SUPABASE_URL, Env:PGHOST, Env:PGUSER
```
