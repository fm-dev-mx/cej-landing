// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  differences,
  parseFingerprint,
  pgEnv,
  repositoryAbove,
  sourceOf,
  withoutRows,
} from "./backup-verify.mjs";

const sum = (letter: string) => letter.repeat(32);
const base = [
  `public.orders|2|${sum("a")}`,
  "public.customers|0|-",
  `#funciones|5|${sum("b")}`,
];
const compare = (restored: string[]) =>
  differences(parseFingerprint(base), parseFingerprint(restored));

describe("differences", () => {
  it("accepts only an identical restore", () =>
    expect(compare(base)).toEqual([]));

  it("reports a missing row, and changed content when the count is the same", () =>
    expect(
      compare([
        `public.orders|1|${sum("c")}`,
        base[1],
        `#funciones|5|${sum("d")}`,
      ]),
    ).toEqual([
      "public.orders: 2 en el origen, 1 en lo restaurado",
      "funciones: 5 en ambas, pero el contenido no es igual",
    ]));

  it("reports a table that is on one side only", () =>
    expect(compare([base[0], base[2], "public.extra|0|-"])).toEqual([
      "public.customers: falta en lo restaurado",
      "public.extra: sobra en lo restaurado",
    ]));

  it("never approves an empty source", () =>
    expect(differences(new Map(), new Map())).toEqual([
      "el origen no tiene tablas en public",
    ]));

  it("stops on a line it cannot read instead of skipping it", () =>
    expect(() => parseFingerprint(["ERROR: algo"])).toThrow(/no se esperaba/));
});

describe("sourceOf", () => {
  const env = {
    PGHOST: "x.pooler.supabase.com",
    PGUSER: "postgres.ref",
    PGDATABASE: "postgres",
  };

  it("reads the target", () =>
    expect(sourceOf(env)).toMatchObject({
      target: { host: "x.pooler.supabase.com", local: false },
      port: "5432",
    }));

  it.each([
    { ...env, PGHOST: "" },
    { ...env, PGHOST: "127.0.0.1,x.supabase.co" },
    { ...env, PGHOST: "https://x.supabase.co" },
    { ...env, PGDATABASE: "host=otro dbname=postgres" },
    { ...env, PGDATABASE: "postgres://otro/postgres" },
  ])("refuses %o", (bad) => expect(() => sourceOf(bad)).toThrow(/PG/));
});

it("drops every inherited variable that could send psql to another host", () =>
  expect(
    pgEnv(
      {
        PATH: "p",
        PGHOSTADDR: "1.2.3.4",
        PGSERVICE: "otro",
        PGOPTIONS: "-c x=y",
        pgsslmode: "disable",
      },
      {
        host: "h",
        port: 1,
        user: "u",
        database: "d",
        password: "s",
        sslmode: "require",
      },
    ),
  ).toEqual({
    PATH: "p",
    PGHOST: "h",
    PGPORT: "1",
    PGUSER: "u",
    PGDATABASE: "d",
    PGPASSWORD: "s",
    PGSSLMODE: "require",
    PGCLIENTENCODING: "UTF8",
    PGCONNECT_TIMEOUT: "15",
  }));

it("finds the repository above a folder that does not exist yet", () => {
  const root = mkdtempSync(path.join(tmpdir(), "cej-respaldo-"));
  try {
    expect(repositoryAbove(path.join(root, "a", "b"))).toBeUndefined();
    mkdirSync(path.join(root, ".git"));
    expect(repositoryAbove(path.join(root, "a", "b"))).toBeTruthy();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("keeps row contents out of the error text", () =>
  expect(
    withoutRows(
      "error: COPY failed\nDETAIL:  Key (phone)=(656) exists.\nCONTEXT:  COPY customers, line 1: Ana\n",
    ),
  ).toBe("error: COPY failed"));
