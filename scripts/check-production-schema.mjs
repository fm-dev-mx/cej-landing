// Checks, read-only and with the public (publishable) key only, that every migration in
// supabase/migrations has reached a deployed database: each table, view or function a migration
// creates must be visible through the REST API. A missing object answers 404 (or 42703 for a
// computed field); an existing one answers anything else, usually «permission denied» for anon.
// Only GET requests are sent: PostgREST runs them in a read-only transaction.
// Not seen: what runs inside `do $$ … $$`, views removed by a `cascade`, and whether a function
// dropped and re-created with the same arguments is the old one or the new one.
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
const ALTER = new RegExp(
  String.raw`\balter\s+(table|view|materialized\s+view|function)\s+(?:if\s+exists\s+)?(?:only\s+)?${NAME}([\s\S]*)`,
  "i",
);
const ADD_COLUMN = /^add\s+(?!(?:constraint|primary|foreign|unique|check|exclude)\b)(?:column\s+)?(?:if\s+not\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/i;
const DROP_COLUMN = /^drop\s+(?!constraint\b)(?:column\s+)?(?:if\s+exists\s+)?"?([a-z_][a-z0-9_]*)"?/i;
const RENAME_TO = /^rename\s+to\s+"?([a-z_][a-z0-9_]*)"?/i;
const RENAME_COLUMN = /^rename\s+(?!constraint\b)(?:column\s+)?"?([a-z_][a-z0-9_]*)"?\s+to\s+"?([a-z_][a-z0-9_]*)"?/i;
const SET_SCHEMA = /^set\s+schema\s+"?([a-z_][a-z0-9_]*)"?/i;
const DROP = /^\s*drop\s+(table|view|function|materialized\s+view)\s+(?:if\s+exists\s+)?([\s\S]*)/i;
const OBJECT_NAME = new RegExp(`^${NAME}`, "i");

/**
 * The SQL without what only looks like a statement: comments are removed, and string literals and
 * dollar-quoted bodies are emptied. Quoted identifiers stay.
 */
export function stripSql(sql) {
  let out = "";
  let i = 0;
  const skipTo = (end, from) => {
    const at = sql.indexOf(end, from);
    return at === -1 ? sql.length : at + end.length;
  };
  while (i < sql.length) {
    const rest = sql.slice(i, i + 2);
    const tag = sql[i] === "$" && !/[a-z0-9_$]/i.test(sql[i - 1] ?? "") ? /^\$(?:[a-z_]\w*)?\$/i.exec(sql.slice(i))?.[0] : undefined;
    if (rest === "--") {
      const at = sql.indexOf("\n", i);
      i = at === -1 ? sql.length : at;
    } else if (rest === "/*") {
      // Postgres block comments nest.
      let depth = 0;
      do {
        const pair = sql.slice(i, i + 2);
        if (pair === "/*") depth++;
        if (pair === "*/") depth--;
        i += pair === "/*" || pair === "*/" ? 2 : 1;
      } while (depth > 0 && i < sql.length);
      out += " ";
    } else if (sql[i] === "'") {
      const escapes = /(^|[^a-z0-9_])e$/i.test(sql.slice(Math.max(0, i - 2), i));
      // A doubled quote reads as two adjacent literals, which strips the same.
      for (i++; i < sql.length && sql[i] !== "'"; i++) if (escapes && sql[i] === "\\") i++;
      i++;
      out += "''";
    } else if (sql[i] === '"') {
      const end = skipTo('"', i + 1);
      out += sql.slice(i, end);
      i = end;
    } else if (tag) {
      i = skipTo(tag, i + tag.length);
      out += "''";
    } else out += sql[i++];
  }
  return out;
}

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
    if (ch === "(" || ch === "[") depth++;
    if (ch === ")" || ch === "]") depth--;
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

/** One parameter as `{ name?, type, out }`; a single word is an unnamed parameter of that type. */
function parseParam(raw) {
  const all = raw
    .replace(/\s+default\s+[\s\S]*$/i, "")
    .replace(/\s*=\s*[\s\S]*$/, "")
    .trim()
    .split(/\s+/);
  // The mode may come before or after the name. OUT parameters are results, not arguments.
  const out = all.slice(0, 2).some((w) => w.toLowerCase() === "out");
  const words = all.filter((w) => !MODES.has(w.toLowerCase()));
  if (words.length === 1 || TYPE_WORDS.test(words[0]))
    return { type: words.join(" "), out };
  return { name: words[0].replace(/"/g, ""), type: words.slice(1).join(" "), out };
}

/** The arguments a caller passes, from the text between the parentheses. */
const inputParams = (inside) => splitParams(inside).map(parseParam).filter((p) => !p.out);
const signature = (name, params) => `fn:${name.toLowerCase()}(${params.map((p) => p.type.toLowerCase()).join(",")})`;

/**
 * The REST probe that shows a created function exists, or undefined when the API cannot see it
 * (trigger functions, unnamed scalar parameters).
 */
function functionProbe(name, params, returns) {
  if (/^(trigger|event_trigger)$/i.test(returns)) return undefined;
  if (params.length === 1 && !params[0].name) {
    const table = /^(?:public\.)?"?([a-z_][a-z0-9_]*)"?$/i.exec(params[0].type);
    // A function of one table row is a PostgREST computed field of that table.
    if (table && !TYPE_WORDS.test(table[1])) return computedProbe(table[1], name);
    return undefined;
  }
  if (params.some((p) => !p.name)) return undefined;
  const query = params.map((p) => `${encodeURIComponent(p.name)}=0`).join("&");
  return { kind: "function", path: `rpc/${name}${query ? `?${query}` : ""}`, label: `${name}()` };
}

const computedProbe = (table, name) => ({ kind: "computed", table, name, path: `${table}?select=${name}&limit=0`, label: `${table}.${name}` });
const relationProbe = (kind, name) => ({ kind, path: `${name}?limit=0`, label: name });
const columnProbe = (table, column) => ({ kind: "column", path: `${table}?select=${column}&limit=0`, label: `${table}.${column}` });

/**
 * For each migration file (sorted by name), the objects it creates and the probe that shows each
 * one exists. The migrations are replayed in order, so what a later one drops is not expected, and
 * what it re-creates or renames is credited to it.
 * @param {{ file: string, sql: string }[]} files
 */
export function planProbes(files) {
  const sorted = [...files].sort((a, b) => a.file.localeCompare(b.file));
  const live = new Map(); // key -> { at: index of the credited migration, probe?, label }
  /** @type {{ file: string, version: string, probes: { kind: string, path: string, label: string, key: string }[], unverifiable: string[] }[]} */
  const plans = sorted.map(({ file }) => ({ file, version: file.split("_")[0], probes: [], unverifiable: [] }));

  sorted.forEach(({ sql }, at) => {
    const dropped = new Map(); // dropped by this file: a re-create in the same file proves nothing new
    const add = (key, probe, label) => {
      if (live.has(key)) return; // a replace of an earlier object proves nothing new
      const old = dropped.get(key);
      // The key holds argument types only: renamed parameters are a new probe.
      live.set(key, old && old.probe?.path === probe?.path ? old : { at, probe, label });
    };
    const remove = (match) => {
      for (const [key, entry] of live)
        if (match(key, entry)) {
          dropped.set(key, entry);
          live.delete(key);
        }
    };
    const columnsOf = (table) => (key, entry) =>
      key.startsWith(`col:${table}.`) || entry.probe?.table?.toLowerCase() === table;

    const renameRelation = (from, to, kind) => {
      const moved = [...live].filter(([key, entry]) => key === `rel:${from}` || columnsOf(from)(key, entry));
      for (const [key, entry] of moved) {
        live.delete(key);
        if (key.startsWith("col:")) {
          const column = key.slice(`col:${from}.`.length);
          add(`col:${to}.${column}`, columnProbe(to, column));
        } else if (key.startsWith("fn:")) {
          live.set(key, { at, probe: computedProbe(to, entry.probe.name) });
        }
      }
      add(`rel:${to}`, relationProbe(kind, to));
    };

    const alter = (kind, name, rest) => {
      const schema = SET_SCHEMA.exec(rest)?.[1];
      // Only `public` is exposed: an object moved away can no longer be asked for.
      if (schema && schema.toLowerCase() !== "public") {
        remove((key, entry) =>
          kind === "function" ? key.startsWith(`fn:${name}(`) : key === `rel:${name}` || columnsOf(name)(key, entry),
        );
        return;
      }
      if (kind === "function") {
        const open = rest.indexOf("(");
        const inside = open === -1 ? undefined : balanced(rest, open);
        const after = inside === undefined ? rest : rest.slice(open + inside.length + 2);
        const to = RENAME_TO.exec(after.trim())?.[1];
        if (!to) return;
        const wanted = inside === undefined ? undefined : signature(name, inputParams(inside));
        const matches = [...live].filter(([key]) => (wanted && live.has(wanted) ? key === wanted : key.startsWith(`fn:${name}(`)));
        for (const [key, entry] of matches) {
          live.delete(key);
          const probe = entry.probe?.kind === "computed"
            ? computedProbe(entry.probe.table, to)
            : entry.probe && { ...entry.probe, path: entry.probe.path.replace(/^rpc\/[^?]+/, `rpc/${to}`), label: `${to}()` };
          add(key.replace(`fn:${name}(`, `fn:${to.toLowerCase()}(`), probe, `${to}()`);
        }
        return;
      }
      for (const action of splitParams(rest)) {
        let m;
        if ((m = RENAME_TO.exec(action))) renameRelation(name, m[1].toLowerCase(), kind === "table" ? "table" : "view");
        else if ((m = RENAME_COLUMN.exec(action))) {
          const column = m[2].toLowerCase();
          live.delete(`col:${name}.${m[1].toLowerCase()}`);
          add(`col:${name}.${column}`, columnProbe(name, column));
        } else if ((m = ADD_COLUMN.exec(action))) add(`col:${name}.${m[1].toLowerCase()}`, columnProbe(name, m[1]));
        else if ((m = DROP_COLUMN.exec(action))) {
          const key = `col:${name}.${m[1].toLowerCase()}`;
          remove((k) => k === key);
        }
      }
    };

    const drop = (kind, list) => {
      for (const item of splitParams(list)) {
        const found = OBJECT_NAME.exec(item);
        if (!found) continue;
        const name = found[1].toLowerCase();
        if (kind !== "function") {
          remove((key, entry) => key === `rel:${name}` || columnsOf(name)(key, entry));
          continue;
        }
        const open = item.indexOf("(");
        const inside = open === -1 ? undefined : balanced(item, open);
        const wanted = inside === undefined ? undefined : signature(name, inputParams(inside));
        // Without an exact signature, forget every overload: better unchecked than falsely missing.
        const exact = wanted !== undefined && live.has(wanted);
        remove((key) => (exact ? key === wanted : key.startsWith(`fn:${name}(`)));
      }
    };

    for (const statement of stripSql(sql).split(";")) {
      for (const m of statement.matchAll(CREATE_RELATION))
        add(`rel:${m[2].toLowerCase()}`, relationProbe(m[1].toLowerCase(), m[2]));
      for (const m of statement.matchAll(CREATE_FUNCTION)) {
        const open = m.index + m[0].length - 1;
        const inside = balanced(statement, open);
        if (inside === undefined) continue;
        const params = inputParams(inside);
        const after = statement.slice(open + inside.length + 2);
        const returns = /^\s*returns\s+(?:setof\s+)?([a-z_.]+)/i.exec(after)?.[1] ?? "";
        add(signature(m[1], params), functionProbe(m[1], params, returns), `${m[1]}()`);
      }
      const altered = ALTER.exec(statement);
      if (altered) alter(altered[1].toLowerCase(), altered[2].toLowerCase(), altered[3].trim());
      const removed = DROP.exec(statement);
      if (removed) drop(removed[1].toLowerCase(), removed[2].trim());
    }
  });

  for (const [key, { at, probe, label }] of live) {
    if (probe) plans[at].probes.push({ ...probe, key });
    else plans[at].unverifiable.push(label);
  }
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

/** True unless the key is provably public: an `sb_publishable_` key or a legacy anon JWT. */
/** Whether an answer says nothing about the object: the API or the database could not look. */
export function isUnanswered(status, body) {
  const code = body && typeof body === "object" && typeof body.code === "string" ? body.code : undefined;
  if (status === 429 || status === 540) return true; // rate limit, paused project
  if (code === undefined) return status >= 400 && status !== 404;
  // PostgREST connection and JWT errors; database connection, resource and shutdown errors.
  return /^(PGRST[03]|08|53|57|58)/.test(code);
}

export function isSecretKey(raw) {
  const key = raw.trim();
  if (key.startsWith("sb_publishable_")) return false;
  if (!key.startsWith("eyJ")) return true;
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
  const key = argument("key", "PROD_SUPABASE_PUBLISHABLE_KEY")?.trim();
  if (!url || !key || !/^https:\/\//.test(url)) {
    console.error(
      "Uso: pnpm check:prod-schema --url=https://<ref>.supabase.co --key=<llave publicable>\n" +
        "(o PROD_SUPABASE_URL y PROD_SUPABASE_PUBLISHABLE_KEY). Solo la llave publicable, nunca la service role.",
    );
    process.exit(2);
  }
  if (isSecretKey(key)) {
    console.error("Esa llave no es publicable (sb_publishable_… o anon): no se envía.");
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
      } catch {
        // The error text can quote the header, and with it the key.
        console.error(`No se pudo llegar a la API de ${new URL(url).host}: revisa la dirección, la llave y la red.`);
        process.exit(2);
      }
      const body = await res.json().catch(() => undefined);
      if (isUnanswered(res.status, body)) {
        console.error(`La API no pudo contestar por ${probe.label} (HTTP ${res.status} ${body?.code ?? "sin código"}): no se sabe si existe.`);
        process.exit(2);
      }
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
