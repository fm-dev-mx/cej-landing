// One-off import of the historical CEJ workbook. Nothing is written unless --apply is given, and a
// target that is not this computer also needs the owner, in person, at an interactive terminal.
// Steps and recovery: docs/importacion-historica.md.
//
//   pnpm import:history "C:\path\Registro CEJ Captura (1).xlsx"            (reads the file only)
//   pnpm import:history "<file>" --apply                                  (stages and promotes)
//   pnpm import:history undo [--apply]                                    (removes that import)
//
// Import: CEJ_IMPORT_SUPABASE_URL and CEJ_IMPORT_SERVICE_ROLE_KEY. Undo: psql's own PGHOST, PGPORT,
// PGUSER and PGDATABASE; psql asks for the password. Only real environment variables are read, never a .env file.
// Options: --profile=<json>, --company=<uuid>, --actor=<uuid>, --production-host=<host>.
// Exit codes: 0 done and reconciled, 1 refused or not reconciled, 2 bad usage.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createClient } from "@supabase/supabase-js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Node runs the app's TypeScript as is; only its extensionless imports need help.
registerHooks({
  resolve(specifier, context, next) {
    if (/^(@\/|\.)/.test(specifier) && context.parentURL && !path.extname(specifier)) {
      const url = specifier.startsWith("@/")
        ? pathToFileURL(path.join(here, "..", `${specifier.slice(2)}.ts`))
        : new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(url))) return next(url.href, context);
    }
    return next(specifier, context);
  },
});
const { inspectWorkbook } = await import("../lib/commercial/import.ts");
const {
  confirmationPhrase,
  decimal,
  fileSha256,
  foreignRows,
  profileProblems,
  profileSchema,
  reconcile,
  refusal,
  runImport,
  summarizeSource,
  targetOf,
} = await import("../lib/commercial/historicalImport.ts");

class Stop extends Error {
  constructor(message, code = 1) {
    super(message);
    this.exitCode = code;
  }
}
const say = (line = "") => process.stdout.write(`${line}\n`);
const env = (name) => process.env[name]?.trim() || undefined;

function options() {
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: {
        apply: { type: "boolean", default: false },
        profile: { type: "string", default: path.join(here, "imports/registro-cej-captura-2026-11-13.json") },
        company: { type: "string" },
        actor: { type: "string" },
        "production-host": { type: "string" },
      },
    });
    if (positionals.length !== 1) throw new Error("Indica el archivo .xlsx, o «undo».");
    return { ...values, subject: positionals[0] };
  } catch (error) {
    throw new Stop(error.message, 2);
  }
}

/** Throws unless the write may go ahead; a remote target waits for the owner's typed phrase. */
async function authorize(target, verb, opts) {
  const reason = refusal(target, {
    productionHost: opts["production-host"],
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    agent: Boolean(env("CLAUDECODE") || env("GEMINI_CLI") || env("ANTIGRAVITY_AGENT")),
  });
  if (reason) throw new Stop(reason);
  if (target.local) return;
  const phrase = confirmationPhrase(verb, target);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question(`\nEsto escribe en ${target.host}, que no es esta computadora.\nEscribe exactamente «${phrase}» para continuar: `);
  prompt.close();
  if (answer.trim() !== phrase) throw new Stop("La confirmación no coincide; no se escribió nada.");
}

const unwrap = ({ data, error }, what) => {
  if (error) throw new Stop(`No se pudo ${what} (${error.code || error.message || "sin respuesta"}).`);
  return data;
};
/** PostgREST answers at most 1,000 rows per request. */
async function all(query, what) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = unwrap(await query().order("id").range(from, from + 999), what);
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

async function only(query, given, what, flag) {
  const found = unwrap(await query, `leer ${what}`);
  const list = given ? found.filter((x) => (x.id ?? x.user_id) === given) : found;
  if (list.length !== 1) throw new Stop(`Hay ${list.length} ${what} posibles; indica cuál con ${flag}=<uuid>.`);
  return list[0].id ?? list[0].user_id;
}

async function connect(opts) {
  const url = env("CEJ_IMPORT_SUPABASE_URL");
  const key = env("CEJ_IMPORT_SERVICE_ROLE_KEY");
  if (!url || !key) return undefined;
  let target;
  try {
    target = targetOf(new URL(url).hostname);
  } catch {
    throw new Stop("CEJ_IMPORT_SUPABASE_URL no es una dirección válida.", 2);
  }
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const company = await only(db.from("companies").select("id"), opts.company, "empresas", "--company");
  const actor = await only(
    db.from("company_memberships").select("user_id").eq("company_id", company).eq("active", true).in("role", opts.actor ? ["owner", "admin"] : ["owner"]),
    opts.actor,
    "dueños activos",
    "--actor",
  );
  return { target, db, company, actor };
}

const REFUSALS = new Set(["import_issues", "import_conflict", "version_conflict"]);
const store = ({ db, company, actor }) => ({
  rows: (source) =>
    all(() => db.from("import_rows").select("id,sheet,row_hash,file_hash,status,order_id").eq("company_id", company).eq("source_name", source), "leer el área de revisión"),
  async stage(source, fileHash, rows) {
    const p = { source_name: source, file_hash: fileHash, rows };
    unwrap(await db.rpc("cej_command", { c: company, actor, kind: "stage", p }), "guardar filas en revisión");
  },
  async promote(id, rowHash) {
    // Promoting the same row twice returns the same order, so a lost answer may be asked again.
    for (let attempt = 1; ; attempt++) {
      const { error } = await db.rpc("cej_promote_import", { c: company, actor, row_id: id, expected_hash: rowHash });
      if (!error) return undefined;
      if (REFUSALS.has(error.message)) return error.message;
      if (attempt === 3)
        throw new Stop(`La importación se detuvo (${error.code || "sin respuesta"}). Lo ya promovido queda guardado; repite el mismo comando para continuar.`);
      await new Promise((done) => setTimeout(done, attempt * 1000));
    }
  },
});

const COUNTED = ["orders", "customers", "order_payments", "import_rows"];
async function counts({ db, company }) {
  const out = {};
  for (const table of COUNTED) {
    const { count, error } = await db.from(table).select("id", { count: "exact", head: true }).eq("company_id", company);
    if (error) throw new Stop(`No se pudo contar ${table} (${error.code || "sin respuesta"}).`);
    out[table] = count;
  }
  return out;
}

const list = (codes) => Object.entries(codes).map(([k, n]) => `${k} ${n}`).join(", ") || "ninguno";
const sums = (s) => `${s.orders} pedidos · ${decimal(s.total)} MXN · ${decimal(s.volume)} m³ · ${s.withoutTotal} sin total · ${s.withoutVolume} sin volumen`;

async function reportStored(connection, profile, inspection, source) {
  const rows = await store(connection).rows(profile.sourceName);
  const orders = await all(
    () => connection.db.from("orders").select("id,external_ref,import_row_hash,total_with_vat,quantity_m3,ordered_at").eq("company_id", connection.company).eq("import_source", profile.sourceName),
    "leer los pedidos importados",
  );
  const r = reconcile(inspection, rows, orders);
  say(`\nBASE (${connection.target.host})`);
  say(`Filas guardadas: ${r.staged} · promovidas: ${r.promoted} · en revisión: ${r.inReview}`);
  say(`Vigentes:   ${sums(r.active)}`);
  say(`Cancelados: ${sums(r.cancelled)}`);
  say(`Diferencias origen/pedido: ${list(r.mismatches)} · filas ajenas ${r.unknownRows} · pedidos sin fila ${r.ordersWithoutSourceRow}`);
  return r.matches && r.staged === source.read;
}

async function runImportCommand(opts) {
  const profile = profileSchema.parse(JSON.parse(readFileSync(opts.profile, "utf8")));
  const bytes = new Uint8Array(readFileSync(opts.subject));
  const sha256 = fileSha256(bytes);
  if (sha256 !== profile.sha256)
    throw new Stop(`No es el archivo revisado.\n  esperado ${profile.sha256}\n  recibido ${sha256}`);
  const inspection = await inspectWorkbook(bytes, profile.mapping);
  const source = summarizeSource(inspection);
  say(`ORIGEN\nArchivo SHA-256: ${sha256}\nHuella del importador: ${inspection.file_hash}`);
  say(`Hojas: ${inspection.sheets.map((s) => `${s.name} (${s.state}, ${s.rowCount} filas${s.examined ? ", examinada" : ""})`).join("; ")}`);
  say(`Filas leídas: ${source.read} (${source.hiddenRows} ocultas) · promovibles: ${source.promotable}, de ellas ${source.pending} con pendientes · rechazadas a revisión: ${source.blocked}`);
  say(`Pendientes por código: ${list(source.pendingByCode)}`);
  say(`Rechazadas por código (una fila puede tener varios): ${list(source.blockedByCode)}`);
  say(`Vigentes:   ${sums(source.active)}\nCancelados: ${sums(source.cancelled)}`);
  const problems = profileProblems(profile, bytes, inspection, source);
  if (problems.length) throw new Stop(`El archivo no da lo revisado:\n  ${problems.join("\n  ")}`);

  const connection = await connect(opts);
  if (!connection) {
    if (opts.apply) throw new Stop("Faltan CEJ_IMPORT_SUPABASE_URL y CEJ_IMPORT_SERVICE_ROLE_KEY.", 2);
    return say("\nSimulación sin base de datos: no se escribió nada.");
  }
  say(`\nDESTINO ${connection.target.host} · empresa ${connection.company} (guárdala: «undo» la pide)`);
  const before = await counts(connection);
  say(`Conteos antes: ${list(before)}`);
  const foreign = foreignRows(await store(connection).rows(profile.sourceName), inspection.file_hash);
  if (foreign) throw new Stop(`El destino ya tiene ${foreign} filas de otro archivo con este mismo nombre; no se escribió nada.`);
  if (!opts.apply) {
    if (before.import_rows) await reportStored(connection, profile, inspection, source);
    return say(`\nSimulación contra ${connection.target.host}: solo lecturas, no se escribió nada.`);
  }
  await authorize(connection.target, "IMPORTAR", opts);
  const result = await runImport(store(connection), profile.sourceName, inspection, (done, of) => {
    if (done % 200 === 0 || done === of) say(`  ${done} de ${of}`);
  });
  say(`\nRESULTADO\nFilas nuevas en revisión: ${result.newlyStaged} · promovidas ahora: ${result.promoted} · ya promovidas antes: ${result.already} · rechazadas por la base: ${list(result.refused)}`);
  say(`Conteos después: ${list(await counts(connection))}`);
  if (!(await reportStored(connection, profile, inspection, source)))
    throw new Stop("\nNO CUADRA: revisa las diferencias antes de usar estos pedidos.");
  say("\nCUADRA: cada fila promovible tiene su pedido, con el mismo total, volumen y fecha.");
}

async function undoCommand(opts) {
  const profile = profileSchema.parse(JSON.parse(readFileSync(opts.profile, "utf8")));
  const [host, port, user, database] = ["PGHOST", "PGPORT", "PGUSER", "PGDATABASE"].map(env);
  if (!host || !user || !database || !opts.company)
    throw new Stop("Deshacer necesita PGHOST, PGUSER, PGDATABASE (y PGPORT) en el entorno, y --company=<uuid>.", 2);
  // psql reads these as a whole connection string, which could name a host nobody checked.
  if (/[=\s]|:\/\//.test(database)) throw new Stop("PGDATABASE debe ser solo el nombre de la base.", 2);
  const target = targetOf(host);
  // A dry run also takes locks on the real tables, so it asks for the same permission.
  await authorize(target, "DESHACER", opts);
  // Only the checked host may be reached: these would send psql somewhere else or change the session.
  const childEnv = { ...process.env, PGCLIENTENCODING: "UTF8", ...(target.local ? {} : { PGSSLMODE: "require" }) };
  for (const name of ["PGHOSTADDR", "PGSERVICE", "PGSERVICEFILE", "PGOPTIONS"]) delete childEnv[name];
  const run = spawnSync(
    "psql",
    [
      "-X", "-q", "-A", "-t", "-h", target.host, "-p", port ?? "5432", "-U", user, "-d", database,
      "-v", `company=${opts.company}`, "-v", `source=${profile.sourceName}`, "-v", `file_hash=${profile.fingerprint}`,
      "-v", `commit=${opts.apply}`, "-f", path.join(here, "imports/undo-import.sql"),
    ],
    { stdio: "inherit", env: childEnv },
  );
  if (run.error) throw new Stop(`No se pudo abrir psql (${run.error.code}).`, 2);
  if (run.status !== 0) throw new Stop("No se deshizo nada: la base quedó como estaba.");
  say(opts.apply ? "Importación deshecha." : "Simulación: se comprobó que se puede deshacer y se revirtió; no cambió nada.");
}

try {
  const opts = options();
  if (opts.subject === "undo") await undoCommand(opts);
  else await runImportCommand(opts);
} catch (error) {
  console.error(error instanceof Stop ? error.message : `Error inesperado: ${error.name} ${error.code ?? ""}`);
  process.exitCode = error instanceof Stop ? error.exitCode : 1;
}
