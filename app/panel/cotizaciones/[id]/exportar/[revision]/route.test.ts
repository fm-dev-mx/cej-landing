// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSnapshot } from "@/lib/commercial/quote";
import { quoteInputSchema, type Company } from "@/lib/commercial/schemas";

const COMPANY_A = "ce000000-0000-4000-8000-000000000001";
const COMPANY_B = "ce000000-0000-4000-8000-000000000002";
const B_QUOTE_ID = "55555555-5555-4555-8555-555555555555";
const B_REVISION_ID = "66666666-6666-4666-8666-666666666666";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const QUOTE_ID = "77777777-7777-4777-8777-777777777777";
const REVISION_ID = "88888888-8888-4888-8888-888888888888";
const MISSING_REVISION_ID = "99999999-9999-4999-8999-999999999999";

interface MembershipRow {
  company_id: string;
  user_id: string;
  role: "owner" | "admin" | "operator" | "viewer";
  active: boolean;
}

const companyA: Company = {
  id: COMPANY_A,
  name: "CEJ · ensayo A",
  quote_profile: {
    name: "CEJ ENSAYO",
    tax_id: "AAA010101AAA",
    address: "Domicilio sintético local",
    contact: "Contacto sintético",
    conditions: "Condiciones sintéticas de prueba",
    validity_days: 15,
  },
  profile_verified: true,
  freight_tax: "included",
  freight_vat_rate: 0.08,
};

const snapshot = createSnapshot(
  quoteInputSchema.parse({
    volume: 10,
    strength: "200",
    type: "pumped",
  }),
  companyA,
  new Date("2026-12-15T18:00:00Z"),
);

const mocks = vi.hoisted(() => {
  const jar = new Map<string, string>();
  const redirect = vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  });
  const state: {
    user: { id: string } | null;
    memberships: MembershipRow[];
    quotes: Record<string, unknown>[];
    revisions: Record<string, unknown>[];
    approvals: Record<string, unknown>[];
  } = {
    user: null,
    memberships: [],
    quotes: [],
    revisions: [],
    approvals: [],
  };
  return { jar, redirect, state };
});

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mocks.jar.has(name) ? { name, value: mocks.jar.get(name) } : undefined,
    getAll: () => Array.from(mocks.jar, ([name, value]) => ({ name, value })),
    set: (name: string, value: string) => mocks.jar.set(name, value),
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

function createQueryBuilder(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  const getRows = (): Record<string, unknown>[] => {
    const source =
      table === "company_memberships"
        ? mocks.state.memberships
        : table === "companies"
          ? [companyA]
          : table === "quotes"
            ? mocks.state.quotes
            : table === "quote_revisions"
              ? mocks.state.revisions
              : table === "quote_approvals"
                ? mocks.state.approvals
                : [];
    let rows = source.map((item) => ({ ...item })) as Record<string, unknown>[];
    for (const fn of filters) rows = rows.filter(fn);
    return rows;
  };
  const builder = {
    select() {
      return builder;
    },
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return builder;
    },
    order() {
      return builder;
    },
    async single() {
      const rows = getRows();
      if (rows.length !== 1) return { data: null, error: { message: "not_found" } };
      return { data: rows[0], error: null };
    },
    async maybeSingle() {
      const rows = getRows();
      return { data: rows[0] ?? null, error: null };
    },
    then<
      TResult1 = { data: Record<string, unknown>[]; error: null },
      TResult2 = never,
    >(
      onfulfilled?:
        | ((value: {
            data: Record<string, unknown>[];
            error: null;
          }) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return Promise.resolve({ data: getRows(), error: null }).then(
        onfulfilled,
        onrejected,
      );
    },
  };
  return builder;
}

vi.mock("@/lib/supabase/server", () => ({
  panelConfigured: () => true,
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: mocks.state.user },
        error: null,
      }),
    },
    from: (table: string) => createQueryBuilder(table),
  }),
  createAdminClient: () => {
    throw new Error("admin client should not be called by export route");
  },
}));

import { loadQuoteDocument } from "@/lib/commercial/queries";
import { GET } from "./route";

describe("quote export route GET /panel/cotizaciones/[id]/exportar/[revision]", () => {
  beforeEach(() => {
    mocks.jar.clear();
    mocks.redirect.mockClear();
    mocks.state.user = { id: USER_ID };
    mocks.state.memberships = [
      { company_id: COMPANY_A, user_id: USER_ID, role: "viewer", active: true },
    ];
    mocks.state.quotes = [
      {
        id: QUOTE_ID,
        company_id: COMPANY_A,
        folio: "COT-A-0001",
        current_revision: 1,
        customers: {
          display_name: "Constructora Norte",
          primary_phone_norm: "526561234567",
        },
        projects: { name: "Bodega Norte" },
      },
    ];
    mocks.state.revisions = [
      {
        id: REVISION_ID,
        quote_id: QUOTE_ID,
        company_id: COMPANY_A,
        revision: 1,
        snapshot,
        customer_id: null,
        project_id: null,
        lead_id: null,
      },
    ];
    mocks.state.approvals = [];
    // Company B twins reuse company A's ids (synthetic on purpose), so dropping any
    // company_id filter in the loader changes what it reads.
    mocks.state.quotes.unshift({
      ...mocks.state.quotes[0],
      company_id: COMPANY_B,
      folio: "COT-B-0001",
    });
    mocks.state.revisions.unshift({
      ...mocks.state.revisions[0],
      company_id: COMPANY_B,
    });
    mocks.state.approvals = [{ revision_id: REVISION_ID, company_id: COMPANY_B }];
  });

  it("ignores another company's approval of the same revision", async () => {
    const doc = await loadQuoteDocument(QUOTE_ID, REVISION_ID);
    expect(doc.folio).toBe("COT-A-0001");
    expect(doc.approved).toBe(false);
  });

  it("rejects with not_found for a quote of another company", async () => {
    mocks.state.quotes.push({
      ...mocks.state.quotes[0],
      id: B_QUOTE_ID,
    });
    mocks.state.revisions.push({
      ...mocks.state.revisions[0],
      id: B_REVISION_ID,
      quote_id: B_QUOTE_ID,
    });
    await expect(
      GET(
        new Request(
          `https://example.test/panel/cotizaciones/${B_QUOTE_ID}/exportar/${B_REVISION_ID}`,
        ),
        {
          params: Promise.resolve({ id: B_QUOTE_ID, revision: B_REVISION_ID }),
        },
      ),
    ).rejects.toThrow("not_found");
  });

  it("redirects unauthenticated requests to /login", async () => {
    mocks.state.user = null;
    await expect(
      GET(
        new Request(
          `https://example.test/panel/cotizaciones/${QUOTE_ID}/exportar/${REVISION_ID}`,
        ),
        { params: Promise.resolve({ id: QUOTE_ID, revision: REVISION_ID }) },
      ),
    ).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("redirects users without company permission to /login?access=1", async () => {
    mocks.state.memberships = [];
    await expect(
      GET(
        new Request(
          `https://example.test/panel/cotizaciones/${QUOTE_ID}/exportar/${REVISION_ID}`,
        ),
        { params: Promise.resolve({ id: QUOTE_ID, revision: REVISION_ID }) },
      ),
    ).rejects.toThrow("NEXT_REDIRECT:/login?access=1");
  });

  it("rejects with not_found when the revision does not exist", async () => {
    await expect(
      GET(
        new Request(
          `https://example.test/panel/cotizaciones/${QUOTE_ID}/exportar/${MISSING_REVISION_ID}`,
        ),
        {
          params: Promise.resolve({
            id: QUOTE_ID,
            revision: MISSING_REVISION_ID,
          }),
        },
      ),
    ).rejects.toThrow("not_found");
  });

  it("returns a private PDF attachment by default and PNG when format=png", async () => {
    const pdfRes = await GET(
      new Request(
        `https://example.test/panel/cotizaciones/${QUOTE_ID}/exportar/${REVISION_ID}`,
      ),
      { params: Promise.resolve({ id: QUOTE_ID, revision: REVISION_ID }) },
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("Content-Type")).toBe("application/pdf");
    expect(pdfRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="COT-A-0001-r1.pdf"',
    );
    expect(pdfRes.headers.get("Cache-Control")).toBe("private, no-store");
    const pdfBytes = Buffer.from(await pdfRes.arrayBuffer());
    expect(pdfBytes.subarray(0, 4).toString()).toBe("%PDF");

    const pngRes = await GET(
      new Request(
        `https://example.test/panel/cotizaciones/${QUOTE_ID}/exportar/${REVISION_ID}?format=png`,
      ),
      { params: Promise.resolve({ id: QUOTE_ID, revision: REVISION_ID }) },
    );
    expect(pngRes.status).toBe(200);
    expect(pngRes.headers.get("Content-Type")).toBe("image/png");
    expect(pngRes.headers.get("Content-Disposition")).toBe(
      'attachment; filename="COT-A-0001-r1.png"',
    );
    expect(pngRes.headers.get("Cache-Control")).toBe("private, no-store");
    const pngBytes = Buffer.from(await pngRes.arrayBuffer());
    expect(pngBytes.subarray(1, 4).toString()).toBe("PNG");
  }, 30000);
});
