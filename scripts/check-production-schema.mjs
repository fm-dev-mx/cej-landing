// Checks, read-only and with the public (publishable) key only, that every migration in
// supabase/migrations has reached a deployed database: each table, view or function a migration
// creates must be visible through the REST API. A missing object answers 404 (or 42703 for a
// computed field); an existing one answers anything else, usually «permission denied» for anon.
// Only GET requests are sent: PostgREST runs them in a read-only transaction.
//
//   pnpm check:prod-schema --url=https://<ref>.supabase.co --key=sb_publishable_…
//   (or PROD_SUPABASE_URL / PROD_SUPABASE_PUBLISHABLE_KEY in the environment)
//
// Exit codes: 0 all applied, 1 something is missing, 2 bad usage or unreachable API.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The name must end the identifier: `public.%I` (dynamic SQL) is not a table called «public».
const NAME = String.raw`(?:public\.)?"?([a-z_][a-z0-9_]*)"?(?=[\s(;,]|$)`;
const CREATE_RELATION = new RegExp(
  String.raw`\bcreate\s+(?:or\s+replace\s+)?(?:materialized\s+)?(table|view)\s+(?:if\s+not\s+exists\s+)?${NAME}`,
  "gi",
);
const CREATE_FUNCTION = new RegExp(
  String.raw`\bcreate\s+(?:or\s+replace\s+)?function\s+${NAME}\s*\(`,
  "gi",
);
const ALTER_TABLE = new RegExp(
  String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}([^;]*)`,
  "gi",
);
const ADD_COLUMN = /\badd\s+column\s+(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/gi;
const DROP = new RegExp(
  String.raw`\bdrop\s+(table|view|function|materialized\s+view)\s+(?:if\s+exists\s+)?${NAME}`,
  "gi",
);

/** Text between the parenthesis at `open` and its match, or undefined when unbalanced. */
function balanced(sql, open) {
  let depth = 0;
  for (let i = open; i < sql.length; i++) {
    if (sql[i] === "(") depth++;
    else if (sql[i] === ")" && --depth === 0) return sql.slice(open + 1, i);
  }
  return undefined;
}

/** Splits a parameter list on top-level commas. */
function splitParams(list) {
  const out = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

const MODES = new Set(["in", "out", "inout", "variadic"]);
const TYPE_WORDS =
  /^(text|uuid|integer|int|bigint|smallint|numeric|boolean|bool|jsonb|json|date|timestamptz|timestamp|real|double|character|varchar)$/i;

/** One parameter as `{ name?, type }`; a single word is an unnamed parameter of that type. */
function parseParam(raw) {
  const words = raw
    .replace(/\s+default\s+[\s\S]*$/i, "")
    .replace(/\s*=\s*[\s\S]*$/, "")
    .trim()
    .split(/\s+/)
    .filter((w) => !MODES.has(w.toLowerCase()));
  if (words.length === 1 || TYPE_WORDS.test(words[0]))
    return { type: words.join(" ") };
  return { name: words[0].replace(/"/g, ""), type: words.slice(1).join(" ") };
}

/**
 * The REST probe that shows a created function exists, or undefined when the API cannot see it
 * (trigger functions, unnamed scalar parameters).
 */
function functionProbe(name, params, returns) {
  if (/^(trigger|event_trigger)$/i.test(returns)) return undefined;
  if (params.length === 1 && !params[0].name) {
    const table = /^(?:public\.)?"?([a-z_][a-z0-9_]*)"?$/i.exec(params[0].type);
    // A function of one table row is a PostgREST computed field of that table.
    if (table && !TYPE_WORDS.test(table[1]))
      return { kind: "computed", path: `${table[1]}?select=${name}&limit=0`, label: `${table[1]}.${name}` };
    return undefined;
  }
  if (params.some((p) => !p.name)) return undefined;
  const query = params.map((p) => `${encodeURIComponent(p.name)}=0`).join("&");
  return { kind: "function", path: `rpc/${name}${query ? `?${query}` : ""}`, label: `${name}()` };
}

/**
 * For each migration file (sorted by name), the objects it creates for the first time and the
 * probe that shows each one exists. Objects dropped by a later migration are not expected.
 * @param {{ file: string, sql: string }[]} files
 */
export function planProbes(files) {
  const sorted = [...files].sort((a, b) => a.file.localeCompare(b.file));
  const seen = new Set();
  const plans = sorted.map(({ file, sql }) => {
    const clean = sql.replace(/--[^\n]*/g, "");
    const version = file.split("_")[0];
    const probes = [];
    const unverifiable = [];
    const found = [];
    for (const m of clean.matchAll(CREATE_RELATION))
      found.push({ at: m.index, key: `rel:${m[2].toLowerCase()}`, probe: { kind: m[1].toLowerCase(), path: `${m[2]}?limit=0`, label: m[2] } });
    for (const m of clean.matchAll(ALTER_TABLE))
      for (const c of m[2].matchAll(ADD_COLUMN))
        found.push({
          at: m.index + c.index,
          key: `col:${m[1].toLowerCase()}.${c[1].toLowerCase()}`,
          probe: { kind: "column", path: `${m[1]}?select=${c[1]}&limit=0`, label: `${m[1]}.${c[1]}` },
        });
    for (const m of clean.matchAll(CREATE_FUNCTION)) {
      const open = m.index + m[0].length - 1;
      const inside = balanced(clean, open);
      if (inside === undefined) continue;
      const params = splitParams(inside).map(parseParam);
      const after = clean.slice(open + inside.length + 2);
      const returns = /^\s*returns\s+(?:setof\s+)?([a-z_.]+)/i.exec(after)?.[1] ?? "";
      const key = `fn:${m[1].toLowerCase()}(${params.map((p) => p.type.toLowerCase()).join(",")})`;
      const probe = functionProbe(m[1], params, returns);
      found.push({ at: m.index, key, probe, label: `${m[1]}()` });
    }
    found.sort((a, b) => a.at - b.at);
    for (const f of found) {
      if (seen.has(f.key)) continue; // a replace of an earlier object proves nothing new
      seen.add(f.key);
      if (f.probe) probes.push({ ...f.probe, key: f.key });
      else unverifiable.push(f.label);
    }
    const drops = [...clean.matchAll(DROP)].map((m) => ({
      kind: m[1].toLowerCase().includes("view") || m[1].toLowerCase() === "table" ? "rel" : "fn",
      name: m[2].toLowerCase(),
    }));
    return { file, version, probes, unverifiable, drops };
  });
  // Drop expectations removed by a later migration.
  plans.forEach((plan, i) => {
    const later = plans.slice(i + 1).flatMap((p) => p.drops);
    plan.probes = plan.probes.filter(
      (probe) => !later.some((d) => probe.key === `rel:${d.name}` || probe.key.startsWith(`fn:${d.name}(`)),
    );
  });
  for (const plan of plans) delete plan.drops;
  return plans;
}

/** Whether a REST answer shows the probed object is missing. */
export function isMissing(status, body) {
  const code = body && typeof body === "object" ? body.code : undefined;
  if (code === "PGRST202" || code === "PGRST205" || code === "42883") return true;
  if (code === "42703") return true; // computed field (column) not found
  if (code === "42P01") return true;
  return status === 404 && code === undefined;
}

/** True for keys that must never leave the server: new `sb_secret_` keys and legacy service_role JWTs. */
export function isSecretKey(key) {
  if (key.startsWith("sb_secret_")) return true;
  if (!key.startsWith("eyJ")) return false;
  try {
    const claims = JSON.parse(Buffer.from(key.split(".")[1] ?? "", "base64url").toString());
    return claims.role !== "anon";
  } catch {
    return true; // an unreadable JWT is not provably public
  }
}

function argument(name, envName) {
  const flag = process.argv.find((a) => a.startsWith(`--${name}=`));
  return flag ? flag.slice(name.length + 3) : process.env[envName];
}

const say = (line) => process.stdout.write(`${line}\n`);

async function main() {
  const url = argument("url", "PROD_SUPABASE_URL");
  const key = argument("key", "PROD_SUPABASE_PUBLISHABLE_KEY");
  if (!url || !key || !/^https:\/\//.test(url)) {
    console.error(
      "Uso: pnpm check:prod-schema --url=https://<ref>.supabase.co --key=<llave publicable>\n" +
        "(o PROD_SUPABASE_URL y PROD_SUPABASE_PUBLISHABLE_KEY). Solo la llave publicable, nunca la service role.",
    );
    process.exit(2);
  }
  if (isSecretKey(key)) {
    console.error("Esa es una llave secreta (service_role o sb_secret_): usa la publicable.");
    process.exit(2);
  }
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "supabase", "migrations");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((file) => ({ file, sql: readFileSync(path.join(dir, file), "utf8") }));
  const base = `${url.replace(/\/+$/, "")}/rest/v1/`;
  let missing = 0;
  for (const plan of planProbes(files)) {
    const absent = [];
    for (const probe of plan.probes) {
      let res;
      try {
        res = await fetch(base + probe.path, { method: "GET", headers: { apikey: key } });
      } catch (error) {
        console.error(`No se pudo llegar a la API: ${error.message}`);
        process.exit(2);
      }
      if (res.status === 401 && !(await res.clone().json().catch(() => ({}))).code) {
        console.error("La API rechazó la llave (401 sin código): revisa la llave publicable.");
        process.exit(2);
      }
      const body = await res.json().catch(() => undefined);
      if (isMissing(res.status, body)) absent.push(probe.label);
    }
    const name = plan.file.replace(/\.sql$/, "");
    if (absent.length) {
      missing++;
      say(`FALTA     ${name}: no existe ${absent.join(", ")}`);
    } else if (plan.probes.length)
      say(`aplicada  ${name} (${plan.probes.length} objetos nuevos presentes; políticas, permisos e índices no se ven)`);
    else say(`sin dato  ${name}: no crea tablas ni funciones visibles por la API`);
  }
  if (missing) {
    say(`\n${missing} migración(es) sin aplicar en ${new URL(url).host}.`);
    process.exit(1);
  }
  say(`\nTodas las migraciones comprobables están aplicadas en ${new URL(url).host}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
