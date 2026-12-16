// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isMissing, isSecretKey, isUnanswered, planProbes, stripSql } from "./check-production-schema.mjs";

const dir = path.resolve(__dirname, "..", "supabase", "migrations");
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .map((file) => ({ file, sql: readFileSync(path.join(dir, file), "utf8") }));
const plans = planProbes(files);
const plan = (version: string) => plans.find((p) => p.version === version)!;
const labels = (version: string) => plan(version).probes.map((p) => p.label);

describe("planProbes over the real migrations", () => {
  it("plans one entry per migration file", () => {
    expect(plans.map((p) => p.file)).toEqual(files.map((f) => f.file).sort());
  });

  // The 2026-12-12 incident: PR 54 merged but its migration never reached production.
  it("proves the accent-insensitive search migration by its new objects only", () => {
    expect(labels("202612120001")).toEqual([
      "cej_search_key()",
      "customers.display_name_key",
      "projects.name_key",
    ]);
    expect(plan("202612120001").probes.map((p) => p.path)).toEqual([
      "rpc/cej_search_key?t=0",
      "customers?select=display_name_key&limit=0",
      "projects?select=name_key&limit=0",
    ]);
  });

  it("credits a replaced function to the migration that first created it", () => {
    expect(labels("202611140005")).toContain("cej_search_orders()");
    expect(labels("202611190001")).toEqual([]);
    expect(plan("202611140005").probes.find((p) => p.label === "cej_search_orders()")!.path).toBe(
      "rpc/cej_search_orders?c=0&term=0&state=0&page_number=0",
    );
  });

  it("checks columns added to existing tables", () => {
    expect(labels("202611240001")).toContain("order_status_history.from_window_start");
  });

  it("checks tables and views, and leaves out trigger functions the API cannot see", () => {
    expect(labels("202611140001")).toContain("customers");
    expect(labels("202611140005")).toContain("followup_queue");
    expect(plan("202611140001").unverifiable).toContain("set_updated_at()");
    expect(labels("202611140001")).not.toContain("set_updated_at()");
  });

  // Migrations that only rewrite a function body leave nothing new for the API to see. They are
  // listed here on purpose: a new one fails this test until someone accepts it is unchecked.
  it("leaves only the known body-only migrations without a probe", () => {
    expect(plans.filter((p) => p.probes.length === 0).map((p) => p.version)).toEqual([
      "202611190001",
      "202611190002",
      "202612150001",
    ]);
  });
});

describe("planProbes on synthetic SQL", () => {
  it("ignores comments and objects dropped by a later migration", () => {
    const result = planProbes([
      { file: "1_a.sql", sql: "-- create table public.ghost (\ncreate table public.kept (id int);\ncreate table public.gone (id int);" },
      { file: "2_b.sql", sql: "drop table if exists public.gone;" },
    ]);
    expect(result[0].probes.map((p) => p.label)).toEqual(["kept"]);
    expect(result[1].probes).toEqual([]);
  });

  it("skips table names built by dynamic SQL", () => {
    const [only] = planProbes([
      { file: "1_a.sql", sql: "execute format('alter table public.%I add column company_id uuid',t);" },
    ]);
    expect(only.probes).toEqual([]);
  });

  it("marks unnamed scalar parameters as unverifiable", () => {
    const [only] = planProbes([
      { file: "1_a.sql", sql: "create function public.f(text) returns text language sql as $$ select $1 $$;" },
    ]);
    expect(only.probes).toEqual([]);
    expect(only.unverifiable).toEqual(["f()"]);
  });
});

// One synthetic migration per string, in order; returns what each one is asked to prove.
const replay = (...sql: string[]) => planProbes(sql.map((s, i) => ({ file: `${i + 1}_m.sql`, sql: s })));
const expected = (...sql: string[]) => replay(...sql).map((p) => p.probes.map((probe) => probe.label));

describe("comments, strings and dollar-quoted bodies", () => {
  it("ignores statements written inside block comments, nested too", () => {
    expect(expected("/* create table public.a (id int); /* nested */ create table public.b (id int); */ create table public.c (id int);")).toEqual([["c"]]);
  });

  it("ignores statements written inside dollar-quoted bodies and strings", () => {
    const sql = `
      create function public.f(t text) returns text language plpgsql as $body$
        begin execute 'x'; create table public.inside (id int); return $$a$$; end
      $body$;
      comment on table public.real is 'create table public.quoted (id int); -- /*';
      create table public.real (id int);`;
    expect(expected(sql)).toEqual([["f()", "real"]]);
  });

  it("does not let a comment marker inside a literal hide what follows", () => {
    expect(stripSql("select '/*', E'it\\'s --'; create table t (id int);")).toBe("select '', E''; create table t (id int);");
  });

  it("keeps positional parameters and quoted identifiers", () => {
    expect(stripSql(`select $1, $2 from "a--b";`)).toBe(`select $1, $2 from "a--b";`);
  });
});

describe("objects dropped and re-created", () => {
  it("probes them in the later migration that brings them back", () => {
    expect(
      expected(
        "create table public.t (id int); create function public.f(a int) returns int language sql as $$ select a $$;",
        "drop table public.t; drop function public.f(int);",
        "create table public.t (id int); create function public.f(a int) returns int language sql as $$ select a $$;",
      ),
    ).toEqual([[], [], ["t", "f()"]]);
  });

  it("leaves the credit where it was when one migration drops and re-creates them", () => {
    expect(
      expected("create view public.v as select 1;", "drop view if exists public.v; create view public.v as select 2;"),
    ).toEqual([["v"], []]);
  });

  it("asks with the new parameter names after a drop and re-create", () => {
    const result = replay(
      "create function f(a int) returns int language sql as $$1$$;",
      "drop function f(int); create function f(b int) returns int language sql as $$1$$;",
    );
    expect(result.map((p) => p.probes.map((probe) => probe.path))).toEqual([[], ["rpc/f?b=0"]]);
  });

  it("does not read a publication change as a dropped table", () => {
    expect(expected("create table t (id int);", "alter publication p drop table t;")).toEqual([["t"], []]);
  });

  it("forgets what moves to another schema", () => {
    expect(expected("create table t (id int);", "alter table public.t set schema private;")).toEqual([[], []]);
  });

  it("probes a column added without COLUMN, and a function with an array default", () => {
    expect(
      expected(
        "alter table t add a int, add constraint c check (a > 0);",
        "create function f(x int[] default array[1,2]) returns int language sql as $$1$$;",
      ),
    ).toEqual([["t.a"], ["f()"]]);
  });

  it("drops every table of a list, and only the overload that was named", () => {
    expect(
      expected(
        "create table a (id int); create table b (id int); create function f(x int) returns int language sql as $$1$$; create function f(y text) returns int language sql as $$1$$;",
        "drop table if exists a, public.b cascade; drop function f(int);",
      ),
    ).toEqual([["f()"], []]);
  });
});

describe("DROP COLUMN and RENAME", () => {
  it("does not expect a dropped column, but keeps it for a dropped constraint", () => {
    expect(
      expected(
        "alter table t add column a int, add column b numeric(12,2), add column c int;",
        "alter table t drop column if exists a, drop b, drop constraint c;",
      ),
    ).toEqual([["t.c"], []]);
  });

  it("probes a renamed column under its new name", () => {
    expect(expected("alter table t add column a int;", "alter table public.t rename column a to b;")).toEqual([[], ["t.b"]]);
    expect(expected("create table t (old int);", "alter table t rename old to new;")).toEqual([["t"], ["t.new"]]);
  });

  it("moves a renamed table, its columns and computed fields to the new name", () => {
    const result = replay(
      "create table t (id int); alter table t add column a int; create function public.k(public.t) returns text language sql as $$1$$;",
      "alter table if exists public.t rename to u;",
    );
    expect(result[0].probes).toEqual([]);
    expect(result[1].probes.map((p) => p.path).sort()).toEqual(["u?limit=0", "u?select=a&limit=0", "u?select=k&limit=0"]);
  });

  it("probes a renamed function under its new name", () => {
    const result = replay(
      "create function public.f(a int) returns int language sql as $$ select a $$;",
      "alter function public.f(int) rename to g;",
    );
    expect(result.map((p) => p.probes.map((probe) => probe.path))).toEqual([[], ["rpc/g?a=0"]]);
  });
});

describe("OUT parameters", () => {
  it("asks only for the arguments a caller passes", () => {
    const [only] = replay(
      "create function public.f(a int, out total int, b out text, inout c int) language sql as $$ select 1 $$;",
    );
    expect(only.probes.map((p) => p.path)).toEqual(["rpc/f?a=0&c=0"]);
  });

  it("matches a drop that leaves the OUT parameter out", () => {
    expect(
      expected(
        "create function f(a int, out x int) language sql as $$1$$; create function f(a text) returns int language sql as $$1$$;",
        "drop function f(int);",
      ),
    ).toEqual([["f()"], []]);
  });
});

describe("isSecretKey", () => {
  const jwt = (role: string) =>
    `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.sig`;

  it("refuses secret, service_role and unreadable keys", () => {
    expect(isSecretKey("sb_secret_abc")).toBe(true);
    expect(isSecretKey(jwt("service_role"))).toBe(true);
    expect(isSecretKey("eyJnot-a-jwt")).toBe(true);
  });

  it("sees through surrounding whitespace", () => {
    expect(isSecretKey("  sb_secret_abc\n")).toBe(true);
    expect(isSecretKey(`\t${jwt("service_role")}`)).toBe(true);
    expect(isSecretKey(" sb_publishable_abc ")).toBe(false);
  });

  it("refuses anything else that is not provably public", () => {
    expect(isSecretKey("sbp_abc")).toBe(true);
    expect(isSecretKey('"sb_secret_abc"')).toBe(true);
  });

  it("accepts publishable and anon keys", () => {
    expect(isSecretKey("sb_publishable_abc")).toBe(false);
    expect(isSecretKey(jwt("anon"))).toBe(false);
  });
});

describe("isMissing on answers seen from production", () => {
  it("reads 404s and unknown columns as missing", () => {
    expect(isMissing(404, { code: "PGRST202" })).toBe(true);
    expect(isMissing(404, { code: "PGRST205" })).toBe(true);
    expect(isMissing(400, { code: "42703" })).toBe(true);
  });

  it("reads permission and argument errors as present", () => {
    expect(isMissing(401, { code: "42501" })).toBe(false);
    expect(isMissing(400, { code: "22P02" })).toBe(false);
    expect(isMissing(200, [])).toBe(false);
  });
});

describe("isUnanswered", () => {
  it("does not count an outage, a limit or a rejected key as an answer", () => {
    expect(isUnanswered(503, { code: "PGRST002" })).toBe(true);
    expect(isUnanswered(401, { code: "PGRST301" })).toBe(true);
    expect(isUnanswered(401, undefined)).toBe(true);
    expect(isUnanswered(429, {})).toBe(true);
    expect(isUnanswered(540, undefined)).toBe(true);
    expect(isUnanswered(500, { code: "57014" })).toBe(true);
  });

  it("counts permission, argument and missing answers", () => {
    expect(isUnanswered(200, [])).toBe(false);
    expect(isUnanswered(401, { code: "42501" })).toBe(false);
    expect(isUnanswered(400, { code: "22P02" })).toBe(false);
    expect(isUnanswered(404, { code: "PGRST202" })).toBe(false);
    expect(isUnanswered(404, undefined)).toBe(false);
  });
});
