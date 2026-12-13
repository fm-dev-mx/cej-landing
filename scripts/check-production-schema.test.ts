// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isMissing, isSecretKey, planProbes } from "./check-production-schema.mjs";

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

describe("isSecretKey", () => {
  const jwt = (role: string) =>
    `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.sig`;

  it("refuses secret, service_role and unreadable keys", () => {
    expect(isSecretKey("sb_secret_abc")).toBe(true);
    expect(isSecretKey(jwt("service_role"))).toBe(true);
    expect(isSecretKey("eyJnot-a-jwt")).toBe(true);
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
