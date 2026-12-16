# Importar el libro histórico: pasos de Paco (el dueño)

Cada paso lo corre **Paco (el dueño)** en su propia ventana de PowerShell 7, siempre la misma ventana y en este orden. Ningún agente corre estos pasos. Qué se importa y qué números deben salir: sección G de [`cutover-package.md`](cutover-package.md).

| Paso                                                                         | Estado al 2026-12-15                                      | Quién sigue |
| ---------------------------------------------------------------------------- | --------------------------------------------------------- | ----------- |
| Importar y deshacer, en una base local vacía                                 | Ensayado dos veces (2026-12-14 y 2026-12-15): cuadra      | Nadie       |
| Migración 13, respaldo, restauración, simulación, aprobaciones e importación | Hecho por Paco; el respaldo se hizo y se restauró a mano  | Nadie       |
| Respaldo nuevo, ya con los pedidos (paso 1)                                  | Pendiente; el del 2026-12-15 es anterior a la importación | Paco        |

**La importación ya está hecha: no la repitas.** Los pasos 2 a 6 quedan como registro y para deshacerla. El paso 1 sirve para cualquier respaldo futuro.

El comando del paso 1 (`pnpm backup:verify`) se ensayó el 2026-12-15 en bases locales con datos inventados: con 1,400 pedidos dijo `SIRVE`, y con un respaldo que no se podía restaurar dijo `NO SIRVE`. Falta probarlo con la contraseña escrita a mano y con una base que exija conexión cifrada (SSL).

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

2. Abre Docker Desktop. Después, desde la carpeta de `cej-landing`, en `main` al día y con `pnpm install` hecho, corre:

   ```powershell
   pnpm backup:verify --production-host=$env:PGHOST
   ```

   Pide la contraseña de la base, la que se fijó en Supabase. Este comando solo lee Producción. Hace el respaldo, lo restaura en una base desechable de esta computadora, compara las dos bases tabla por tabla y borra la desechable.

3. Sale bien si al final aparece una línea que empieza con **`SIRVE`**. Guarda el archivo y el `SHA-256` (la huella del archivo) que aparecen arriba, y revisa los conteos. Después de la importación del 2026-12-15 Producción tenía 36 tablas, 13 migraciones, 1 empresa, 2 miembros, 712 clientes y 1,456 pedidos; si ya hay trabajo nuevo, los números suben.

   - Si aparece `OJO: faltan migraciones`, no importes: aplica primero las que nombra.
   - Si dice **`NO SIRVE`**, el punto 4 de la lista sigue en NO-GO: no importes. Un archivo que termina en `.sin-verificar.dump` no cuenta como respaldo.
   - Si después de `SIRVE` sale `OJO: no se pudo borrar la base de prueba`, el respaldo es bueno, pero corre el comando que muestra: esa base tiene datos personales.

El archivo queda en `D:\respaldos-cej`; para usar otra carpeta, agrega `--out=<carpeta>`. No acepta una carpeta dentro de un repositorio de Git.

La comparación no cubre los permisos (`GRANT`), el siguiente número de las secuencias, los comentarios, las vistas materializadas ni la restauración en un proyecto de Supabase: eso se decide si algún día hay que volver atrás (sección D de [`cutover-package.md`](cutover-package.md)).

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
