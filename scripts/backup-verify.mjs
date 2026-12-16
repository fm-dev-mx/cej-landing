// Backs up the CEJ database and proves the backup: restores it into a disposable local Postgres,
// compares every table and the schema with the source, and answers «SIRVE» or «NO SIRVE».
// The source is only read. Steps for the owner: docs/importacion-historica.md.
//
//   pnpm backup:verify --production-host=<PGHOST>      [--out=<folder>]
//
// Reads PGHOST, PGPORT, PGUSER and PGDATABASE from the real environment, never a .env file, and asks
// for the password without showing it (PGPASSWORD is used when set). Needs Docker and pg_dump 17+.
// The output has counts only: no names, phones or row contents.
// Exit codes: 0 the backup works, 1 refused or it does not, 2 bad usage or a missing tool,
// 3 the backup works but the disposable database, with personal data, could not be removed.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { refusal, targetOf } from "../lib/commercial/targetGuard.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const IMAGE = "public.ecr.aws/supabase/postgres:17.6.1.158"; // Production's version
const SCHEMAS = ["public", "auth", "supabase_migrations"];
const MARK = "--listo--";

export class Stop extends Error {
  constructor(message, code = 1) {
    super(message);
    this.exitCode = code;
  }
}
const say = (line = "") => process.stdout.write(`${line}\n`);

const inSchemas = SCHEMAS.map((s) => `'${s}'`).join(",");
/** One `#label|count|checksum` line over the single text column `d` of `query`. */
const catalog = (label, query) =>
  `select '#${label}', count(*), coalesce(md5(string_agg(md5(d), '' order by md5(d) collate "C")), '-') from (${query}) x;`;
/** One `name|rows|checksum` line per table, then one line per kind of schema object. */
const FINGERPRINT = [
  `select format('select %L, count(*), coalesce(md5(string_agg(md5(t::text), '''' order by md5(t::text) collate "C")), ''-'') from %I.%I t;', schemaname || '.' || tablename, schemaname, tablename)`,
  `  from pg_tables where schemaname in (${inSchemas}) order by schemaname, tablename \\gexec`,
  catalog(
    "columnas",
    `select r.oid::regclass::text || ' ' || concat_ws(' ', quote_ident(a.attname), format_type(a.atttypid, a.atttypmod), a.attnotnull::text, 'identidad=' || a.attidentity::text, 'generada=' || a.attgenerated::text, pg_get_expr(v.adbin, v.adrelid)) as d from pg_attribute a join pg_class r on r.oid = a.attrelid join pg_namespace n on n.oid = r.relnamespace left join pg_attrdef v on v.adrelid = a.attrelid and v.adnum = a.attnum where a.attnum > 0 and not a.attisdropped and r.relkind in ('r','p') and n.nspname in (${inSchemas})`,
  ),
  catalog(
    "listas de valores (enum)",
    `select e.enumtypid::regtype::text || ' ' || row_number() over (partition by e.enumtypid order by e.enumsortorder) || ' ' || e.enumlabel as d from pg_enum e join pg_type t on t.oid = e.enumtypid join pg_namespace n on n.oid = t.typnamespace where n.nspname in (${inSchemas})`,
  ),
  catalog(
    "funciones",
    `select pg_get_functiondef(p.oid) as d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where p.prokind in ('f','p') and n.nspname in (${inSchemas})`,
  ),
  catalog(
    "políticas",
    `select p::text as d from pg_policies p where schemaname in (${inSchemas})`,
  ),
  catalog(
    "índices",
    `select indexdef as d from pg_indexes where schemaname in (${inSchemas})`,
  ),
  catalog(
    "restricciones",
    `select conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(c.oid) as d from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname in (${inSchemas})`,
  ),
  catalog(
    "disparadores",
    `select pg_get_triggerdef(t.oid) || t.tgenabled::text as d from pg_trigger t join pg_class r on r.oid = t.tgrelid join pg_namespace n on n.oid = r.relnamespace where not t.tgisinternal and n.nspname in (${inSchemas})`,
  ),
  catalog(
    "vistas",
    `select schemaname || '.' || viewname || definition as d from pg_views where schemaname in (${inSchemas})`,
  ),
  catalog(
    "tablas con RLS",
    `select n.nspname || '.' || r.relname as d from pg_class r join pg_namespace n on n.oid = r.relnamespace where r.relrowsecurity and n.nspname in (${inSchemas})`,
  ),
  `\\echo ${MARK}`,
].join("\n");
// Row text depends on these settings, so both databases use the same. Without row_security = off a
// filtered table would look short instead of failing.
const SETTINGS = [
  "set search_path = pg_catalog;",
  "set timezone = 'UTC';",
  "set datestyle = 'ISO, YMD';",
  "set intervalstyle = 'postgres';",
  "set extra_float_digits = 1;",
  "set bytea_output = 'hex';",
  "set row_security = off;",
  "set statement_timeout = 0;",
].join("\n");

/** Map of `name` → { count, sum } from the lines FINGERPRINT prints. */
export function parseFingerprint(lines) {
  const out = new Map();
  for (const line of lines) {
    const parts = /^(.+)\|(\d+)\|([0-9a-f]{32}|-)$/.exec(line);
    if (!parts)
      throw new Stop(
        "La base contestó algo que no se esperaba al contar las tablas.",
      );
    out.set(parts[1], { count: Number(parts[2]), sum: parts[3] });
  }
  return out;
}

/** Every difference between the source and the restored database, in words; empty when they match. */
export function differences(source, restored) {
  const out = [];
  if (![...source.keys()].some((name) => name.startsWith("public.")))
    out.push("el origen no tiene tablas en public");
  for (const name of new Set([...source.keys(), ...restored.keys()])) {
    const [a, b] = [source.get(name), restored.get(name)];
    const label = name.replace(/^#/, "");
    if (!a) out.push(`${label}: sobra en lo restaurado`);
    else if (!b) out.push(`${label}: falta en lo restaurado`);
    else if (a.count !== b.count)
      out.push(
        `${label}: ${a.count} en el origen, ${b.count} en lo restaurado`,
      );
    else if (a.sum !== b.sum)
      out.push(`${label}: ${a.count} en ambas, pero el contenido no es igual`);
  }
  return out;
}

/** Connection settings of the source, or a Stop that says what is missing. */
export function sourceOf(env) {
  const [host, port, user, database] = [
    "PGHOST",
    "PGPORT",
    "PGUSER",
    "PGDATABASE",
  ].map((name) => env[name]?.trim());
  if (!host || !user || !database)
    throw new Stop("Faltan PGHOST, PGUSER o PGDATABASE en esta ventana.", 2);
  // psql and pg_dump read these as a whole connection string or a list of hosts nobody checked.
  if (/[=\s]|:\/\//.test(database))
    throw new Stop("PGDATABASE debe ser solo el nombre de la base.", 2);
  if (/[,/\\\s]/.test(host))
    throw new Stop(
      "PGHOST debe ser un solo host, sin dirección web ni comas.",
      2,
    );
  return { target: targetOf(host), port: port || "5432", user, database };
}

/** Only the checked host may be reached: the dropped variables could send psql somewhere else. */
export function pgEnv(env, { host, port, user, database, password, sslmode }) {
  const out = Object.fromEntries(
    Object.entries(env).filter(([name]) => !/^PG/i.test(name)),
  );
  return {
    ...out,
    PGHOST: host,
    PGPORT: String(port),
    PGUSER: user,
    PGDATABASE: database,
    PGPASSWORD: password,
    PGSSLMODE: sslmode,
    PGCLIENTENCODING: "UTF8",
    PGCONNECT_TIMEOUT: "15",
  };
}

/** The Git repository `folder` is in, if any: a backup holds personal data and must not land there. */
export function repositoryAbove(folder) {
  let at = path.resolve(folder);
  while (!existsSync(at) && path.dirname(at) !== at) at = path.dirname(at);
  if (!existsSync(at))
    throw new Stop(
      `No existe la unidad de ${folder}. Elige otra carpeta con --out.`,
      2,
    );
  for (at = realpathSync(at); ; at = path.dirname(at)) {
    if (existsSync(path.join(at, ".git"))) return at;
    if (path.dirname(at) === at) return undefined;
  }
}

/** Error text without the lines where Postgres quotes row contents. */
export const withoutRows = (text) =>
  text
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.trim() &&
        !/^\s*(DETAIL|CONTEXT|DETALLE|CONTEXTO|STATEMENT|Command was)\b/i.test(
          line,
        ),
    )
    .slice(0, 8)
    .join("\n");

const running = new Set();
function start(command, args, env, stdio) {
  const child = spawn(command, args, { env, stdio, windowsHide: true });
  running.add(child);
  child.once("close", () => running.delete(child));
  child.once("error", () => running.delete(child));
  return child;
}

/** Runs a tool to the end; its output is returned, not printed. */
function run(command, args, { env = process.env, showProgress = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = start(command, args, env, [
      "ignore",
      "pipe",
      showProgress ? "inherit" : "pipe",
    ]);
    let out = "";
    let err = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr?.on("data", (chunk) => (err += chunk));
    child.on("error", (error) =>
      reject(new Stop(`No se pudo abrir ${command} (${error.code}).`, 2)),
    );
    child.on("close", (code) =>
      resolve({ ok: code === 0, out: out.trim(), err: withoutRows(err) }),
    );
  });
}

/** A psql session that stays open, so the count and the backup see the same instant. */
function session(env) {
  const child = start(
    "psql",
    ["-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1"],
    env,
    ["pipe", "pipe", "pipe"],
  );
  let err = "";
  let lines = [];
  let waiting;
  let closed = false;
  const fail = () => {
    closed = true;
    waiting?.reject(
      new Stop(`La base no contestó:\n${withoutRows(err) || "psql se cerró"}`),
    );
  };
  child.stdin.on("error", () => {}); // psql already left; "close" reports why
  child.stderr.on("data", (chunk) => (err += chunk));
  child.on("error", fail);
  child.on("close", fail);
  createInterface({ input: child.stdout }).on("line", (line) => {
    if (line !== MARK) return void lines.push(line);
    waiting?.resolve(lines);
    waiting = undefined;
    lines = [];
  });
  return {
    ask: (sql) =>
      new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        if (closed) fail();
        else child.stdin.write(`${sql}\n`);
      }),
    close: () => child.stdin.end(),
  };
}

function askPassword(user, host) {
  return new Promise((resolve, reject) => {
    process.stdout.write(
      `Contraseña de ${user} en ${host} (no se ve al escribir): `,
    );
    const input = process.stdin;
    let typed = "";
    const finish = (then, value) => {
      input.off("data", onData);
      input.setRawMode(false);
      input.pause();
      say();
      then(value);
    };
    const onData = (text) => {
      for (const key of text) {
        if (key === "\r" || key === "\n") return finish(resolve, typed);
        if (key === "\u0003")
          return finish(
            reject,
            new Stop("Cancelado; no se creó ningún respaldo."),
          );
        if (key === "\b" || key === "\u007f") typed = typed.slice(0, -1);
        else if (key >= " ") typed += key;
      }
    };
    input.setEncoding("utf8");
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}

const sha256Of = (file) =>
  new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    createReadStream(file)
      .on("data", (chunk) => hash.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(hash.digest("hex").toUpperCase()));
  });
const major = (text) => Number(/\d+/.exec(text)?.[0]);

/** Major version of pg_dump, once every tool answers. */
async function checkTools() {
  for (const tool of ["psql", "pg_restore"])
    if (!(await run(tool, ["--version"])).ok)
      throw new Stop(`No funciona ${tool}.`, 2);
  if (!(await run("docker", ["info", "--format", "{{.ServerVersion}}"])).ok)
    throw new Stop("Docker no está abierto: ábrelo y repite el comando.", 2);
  return major((await run("pg_dump", ["--version"])).out);
}

/** Starts container `name` and returns the settings of an empty database ready for the restore. */
async function disposable(name) {
  const password = randomBytes(18).toString("hex");
  const started = await run(
    "docker",
    [
      "run",
      "-d",
      "--name",
      name,
      "-e",
      "POSTGRES_PASSWORD",
      "-p",
      "127.0.0.1::5432",
      IMAGE,
    ],
    {
      env: { ...process.env, POSTGRES_PASSWORD: password },
      showProgress: true,
    },
  );
  if (!started.ok) throw new Stop("Docker no pudo crear la base de prueba.");
  const port = /:(\d+)\s*$/m.exec(
    (await run("docker", ["port", name, "5432/tcp"])).out,
  )?.[1];
  if (!port) throw new Stop("Docker no dio un puerto a la base de prueba.");
  const env = (database) =>
    pgEnv(process.env, {
      host: "127.0.0.1",
      port,
      user: "supabase_admin",
      database,
      password,
      sslmode: "disable",
    });
  const deadline = Date.now() + 180_000;
  while (
    !(
      await run("psql", ["-X", "-At", "-c", "select 1"], {
        env: env("postgres"),
      })
    ).ok
  ) {
    if (Date.now() > deadline)
      throw new Stop("La base de prueba no arrancó en 3 minutos.");
    await new Promise((done) => setTimeout(done, 2000));
  }
  const prepare = async (database, sql) => {
    const { ok, err } = await run(
      "psql",
      ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql],
      { env: env(database) },
    );
    if (!ok) throw new Stop(`No se pudo preparar la base de prueba:\n${err}`);
  };
  await prepare("postgres", "create database restaurada template template0");
  await prepare(
    "restaurada",
    'create schema extensions; create extension "uuid-ossp" schema extensions; create extension pgcrypto schema extensions; create extension unaccent schema extensions; drop schema public',
  );
  return env("restaurada");
}

function options() {
  try {
    return parseArgs({
      options: {
        "production-host": { type: "string" },
        out: { type: "string", default: "D:\\respaldos-cej" },
      },
    }).values;
  } catch (error) {
    throw new Stop(error.message, 2);
  }
}

async function main() {
  const opts = options();
  const { target, port, user, database } = sourceOf(process.env);
  const reason = refusal(target, {
    productionHost: opts["production-host"],
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    agent: Boolean(
      process.env.CLAUDECODE ||
      process.env.GEMINI_CLI ||
      process.env.ANTIGRAVITY_AGENT,
    ),
  });
  if (reason) throw new Stop(reason);
  if (repositoryAbove(opts.out))
    throw new Stop(
      `${opts.out} está dentro de un repositorio de Git y el respaldo tiene datos personales. Elige otra carpeta con --out.`,
      2,
    );
  const dumpMajor = await checkTools();
  let password = process.env.PGPASSWORD;
  if (!password) {
    if (!process.stdin.isTTY)
      throw new Stop("Falta la contraseña: usa una terminal interactiva.", 2);
    password = await askPassword(user, target.host);
  }
  const env = pgEnv(process.env, {
    host: target.host,
    port,
    user,
    database,
    password,
    sslmode: target.local ? "prefer" : "require",
  });

  const now = new Date();
  const stamp = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, "")
    .replace("T", "-");
  const final = path.resolve(opts.out, `cej-landing-db_${stamp}.dump`);
  const pending = final.replace(/\.dump$/, ".sin-verificar.dump");
  const container = `cej-prueba-respaldo-${stamp}-${randomBytes(3).toString("hex")}`;
  let containerTried = false;
  let dumped = false;
  let stopping = false;
  const leftover = `OJO: no se pudo borrar la base de prueba, que tiene datos personales. Corre: docker rm -f -v ${container}`;
  /**
   * Removes only this run's container; -v also removes its volume, where the restored data lives.
   * False when the container is still there.
   */
  const cleanUp = async () => {
    if (!containerTried) return true;
    containerTried = false;
    const { ok } = await run("docker", ["rm", "-f", "-v", container]);
    say(ok ? "Base de prueba borrada." : leftover);
    return ok;
  };
  const killRunning = async () => {
    const closing = [...running].map(
      (child) => new Promise((done) => child.once("close", done)),
    );
    for (const child of running) child.kill();
    await Promise.all(closing);
    if (!dumped) rmSync(pending, { force: true });
  };
  const interrupt = async () => {
    if (stopping) return;
    stopping = true;
    await killRunning();
    await cleanUp();
    say("Interrumpido: no hay un respaldo comprobado.");
    process.exit(1);
  };
  process.on("SIGINT", interrupt).on("SIGTERM", interrupt);

  try {
    say(`\n1/4 Leyendo ${target.host} (solo lectura)…`);
    const source = session(env);
    const [version] = await source.ask(
      `${SETTINGS}\nselect current_setting('server_version');\n\\echo ${MARK}`,
    );
    if (major(version) > Math.min(dumpMajor, major(IMAGE.split(":")[1])))
      throw new Stop(
        `el servidor es Postgres ${version}, más nuevo que las herramientas de este comando.`,
      );
    const [snapshot] = await source.ask(
      [
        "begin isolation level repeatable read read only;",
        "set local idle_in_transaction_session_timeout = 0;",
        "select pg_export_snapshot();",
        `\\echo ${MARK}`,
      ].join("\n"),
    );
    const before = parseFingerprint(await source.ask(FINGERPRINT));
    const applied = await source.ask(
      `select version from supabase_migrations.schema_migrations order by 1;\n\\echo ${MARK}`,
    );

    say("2/4 Creando el respaldo…");
    mkdirSync(opts.out, { recursive: true });
    const schemas = SCHEMAS.map((s) => `--schema=${s}`);
    const dump = await run(
      "pg_dump",
      [
        "-w",
        "-Fc",
        "--no-owner",
        `--snapshot=${snapshot}`,
        ...schemas,
        "-f",
        pending,
      ],
      { env },
    );
    source.close();
    if (!dump.ok)
      throw new Stop(
        `pg_dump falló y se borró el archivo incompleto.\n${dump.err}`,
      );
    dumped = true;

    say("3/4 Restaurándolo en una base desechable de esta computadora…");
    containerTried = true;
    const restoredEnv = await disposable(container);
    const restore = await run(
      "pg_restore",
      [
        "-w",
        "--no-owner",
        "--no-privileges",
        "--exit-on-error",
        "--single-transaction",
        "-d",
        "restaurada",
        pending,
      ],
      { env: restoredEnv },
    );
    if (!restore.ok)
      throw new Stop(`el respaldo no se pudo restaurar.\n${restore.err}`);

    say("4/4 Comparando las dos bases…");
    const copy = session(restoredEnv);
    const after = parseFingerprint(
      await copy.ask(`${SETTINGS}\n${FINGERPRINT}`),
    );
    copy.close();
    const problems = differences(before, after);
    if (problems.length)
      throw new Stop(
        `lo restaurado no es igual al origen.\n  ${problems.slice(0, 20).join("\n  ")}`,
      );
    const cleaned = await cleanUp();
    renameSync(pending, final);

    const tables = [...before.keys()].filter((name) =>
      name.startsWith("public."),
    );
    const rows = (name) => before.get(`public.${name}`)?.count ?? "sin tabla";
    say(
      `\nTablas en public: ${tables.length} · migraciones aplicadas: ${applied.length}, la última ${applied.at(-1)}`,
    );
    say(
      `Empresas ${rows("companies")} · miembros ${rows("company_memberships")} · clientes ${rows("customers")} · pedidos ${rows("orders")}`,
    );
    const missing = readdirSync(path.join(here, "../supabase/migrations"))
      .map((file) => /^(\d+)_.*\.sql$/.exec(file)?.[1])
      .filter((id) => id && !applied.includes(id));
    if (missing.length)
      say(
        `OJO: faltan migraciones de este repositorio por aplicar: ${missing.join(", ")}. No importes todavía.`,
      );
    say(
      `Archivo: ${final} (${statSync(final).size} bytes)\nSHA-256: ${await sha256Of(final)}`,
    );
    say(
      "\nSIRVE: el respaldo se restauró y todas las tablas salieron idénticas al origen.",
    );
    if (!cleaned) {
      // Repeated last, where it is read: the backup is good, but personal data is still running.
      say(leftover);
      process.exitCode = 3;
    }
  } catch (error) {
    if (stopping) return new Promise(() => {}); // interrupt() finishes and exits
    await killRunning();
    await cleanUp();
    if (existsSync(pending))
      say(`El archivo quedó como ${pending}. No cuentes con él.`);
    throw error instanceof Stop
      ? new Stop(`\nNO SIRVE: ${error.message}`, error.exitCode)
      : error;
  }
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  try {
    await main();
  } catch (error) {
    console.error(
      error instanceof Stop
        ? error.message
        : `Error inesperado: ${error.name} ${error.code ?? ""}`,
    );
    process.exitCode = error instanceof Stop ? error.exitCode : 1;
  }
