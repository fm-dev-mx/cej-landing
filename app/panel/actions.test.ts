// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Company } from "@/lib/commercial/schemas";

const COMPANY_A = "ce000000-0000-4000-8000-000000000001";
const COMPANY_B = "ce000000-0000-4000-8000-000000000002";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const CUSTOMER_ID = "22222222-2222-4222-8222-222222222222";
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const ORDER_ID = "44444444-4444-4444-8444-444444444444";
const CONFLICT_ORDER_ID = "55555555-5555-4555-8555-555555555555";

interface MembershipRow {
  company_id: string;
  user_id: string;
  role: "owner" | "admin" | "operator" | "viewer";
  active: boolean;
}

interface CustomerRow {
  id: string;
  company_id: string;
  display_name: string;
  primary_phone_norm: string | null;
}

interface ProjectRow {
  id: string;
  company_id: string;
  customer_id: string;
  name: string;
  address: string;
}

interface OrderRow {
  id: string;
  company_id: string;
  folio: string;
  order_status: string;
  scheduled_window_start: string | null;
  scheduled_window_end: string | null;
}

const mocks = vi.hoisted(() => {
  const jar = new Map<string, string>();
  const revalidatePath = vi.fn();
  const redirect = vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  });
  const adminRpc = vi.fn();
  const state: {
    user: { id: string } | null;
    memberships: MembershipRow[];
    companies: Record<string, Company>;
    customers: CustomerRow[];
    projects: ProjectRow[];
    orders: OrderRow[];
  } = {
    user: null,
    memberships: [],
    companies: {},
    customers: [],
    projects: [],
    orders: [],
  };
  return { jar, revalidatePath, redirect, adminRpc, state };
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
vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
}));
vi.mock("next/navigation", () => ({
  redirect: mocks.redirect,
}));

function createQueryBuilder(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  let limitCount: number | null = null;
  let wantCount = false;

  const getRows = (): Record<string, unknown>[] => {
    const source =
      table === "company_memberships"
        ? mocks.state.memberships
        : table === "companies"
          ? Object.values(mocks.state.companies)
          : table === "customers"
            ? mocks.state.customers
            : table === "projects"
              ? mocks.state.projects
              : table === "orders"
                ? mocks.state.orders
                : [];
    let rows = source.map((item) => ({ ...item })) as Record<string, unknown>[];
    for (const fn of filters) rows = rows.filter(fn);
    return rows;
  };

  const execute = () => {
    const matched = getRows();
    const data = limitCount === null ? matched : matched.slice(0, limitCount);
    return {
      data,
      error: null,
      count: wantCount ? matched.length : null,
    };
  };

  const builder = {
    select(_columns?: string, options?: { count?: string }) {
      if (options?.count === "exact") wantCount = true;
      return builder;
    },
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return builder;
    },
    neq(column: string, value: unknown) {
      filters.push((row) => row[column] !== value);
      return builder;
    },
    lt(column: string, value: string) {
      filters.push((row) => {
        const current = row[column];
        return typeof current === "string" && current < value;
      });
      return builder;
    },
    gt(column: string, value: string) {
      filters.push((row) => {
        const current = row[column];
        return typeof current === "string" && current > value;
      });
      return builder;
    },
    or(expr: string) {
      const match = expr.match(/ilike\.%([^%]+)%/);
      if (match) {
        const needle = match[1].toLowerCase();
        filters.push((row) =>
          Object.values(row).some(
            (v) => typeof v === "string" && v.toLowerCase().includes(needle),
          ),
        );
      }
      return builder;
    },
    order() {
      return builder;
    },
    limit(n: number) {
      limitCount = n;
      return builder;
    },
    async single() {
      const rows = getRows();
      if (rows.length !== 1) {
        return { data: null, error: { message: "not_found" } };
      }
      return { data: rows[0], error: null };
    },
    async maybeSingle() {
      const rows = getRows();
      return { data: rows[0] ?? null, error: null };
    },
    then<TResult1 = ReturnType<typeof execute>, TResult2 = never>(
      onfulfilled?:
        | ((value: ReturnType<typeof execute>) => TResult1 | PromiseLike<TResult1>)
        | null,
      onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
    ) {
      return Promise.resolve(execute()).then(onfulfilled, onrejected);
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
  createAdminClient: () => ({
    rpc: mocks.adminRpc,
  }),
}));

import {
  lookupQuoteChoices,
  previewQuote,
  submitCommand,
  switchCompany,
} from "./actions";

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

const companyB: Company = {
  id: COMPANY_B,
  name: "Empresa sintética B",
  quote_profile: {},
  profile_verified: false,
  freight_tax: null,
  freight_vat_rate: null,
};

function setRole(role: MembershipRow["role"] | null) {
  mocks.state.user = { id: USER_ID };
  mocks.state.memberships = role
    ? [{ company_id: COMPANY_A, user_id: USER_ID, role, active: true }]
    : [];
}

describe("panel server actions", () => {
  beforeEach(() => {
    mocks.jar.clear();
    mocks.revalidatePath.mockReset();
    mocks.redirect.mockClear();
    mocks.adminRpc.mockReset();
    mocks.state.user = { id: USER_ID };
    mocks.state.companies = { [COMPANY_A]: companyA, [COMPANY_B]: companyB };
    mocks.state.memberships = [
      { company_id: COMPANY_A, user_id: USER_ID, role: "owner", active: true },
    ];
    mocks.state.customers = [
      {
        id: CUSTOMER_ID,
        company_id: COMPANY_A,
        display_name: "Constructora Norte",
        primary_phone_norm: "526561234567",
      },
      // Company B rows match the same searches: only the company_id filters hide them.
      {
        id: "66666666-6666-4666-8666-666666666666",
        company_id: COMPANY_B,
        display_name: "Constructora Norte B",
        primary_phone_norm: "526561234568",
      },
    ];
    mocks.state.projects = [
      {
        id: PROJECT_ID,
        company_id: COMPANY_A,
        customer_id: CUSTOMER_ID,
        name: "Bodega Norte",
        address: "Av. Industrial 100",
      },
      {
        id: "77777777-7777-4777-8777-777777777777",
        company_id: COMPANY_B,
        customer_id: CUSTOMER_ID,
        name: "Bodega Norte B",
        address: "Av. Industrial 200",
      },
    ];
    mocks.state.orders = [
      {
        id: ORDER_ID,
        company_id: COMPANY_A,
        folio: "P-0001",
        order_status: "confirmed",
        scheduled_window_start: null,
        scheduled_window_end: null,
      },
      {
        id: CONFLICT_ORDER_ID,
        company_id: COMPANY_A,
        folio: "P-0002",
        order_status: "scheduled",
        scheduled_window_start: "2026-12-20T10:00:00-07:00",
        scheduled_window_end: "2026-12-20T12:00:00-07:00",
      },
      {
        id: "88888888-8888-4888-8888-888888888888",
        company_id: COMPANY_B,
        folio: "P-B-0001",
        order_status: "scheduled",
        scheduled_window_start: "2026-12-20T10:00:00-07:00",
        scheduled_window_end: "2026-12-20T12:00:00-07:00",
      },
    ];
  });

  describe("previewQuote", () => {
    it("returns an error when the user lacks read permission", async () => {
      setRole(null);
      const result = await previewQuote({
        volume: 10,
        strength: "200",
        type: "pumped",
      });
      expect(result).toEqual({ ok: false, message: "permission_denied" });
    });

    it("rejects invalid payloads before touching Supabase", async () => {
      expect(await previewQuote(null)).toEqual({
        ok: false,
        message: "Datos de cotización inválidos.",
      });
      expect(await previewQuote({ volume: 0, strength: "200", type: "direct" })).toEqual({
        ok: false,
        missing: "el volumen solicitado",
      });
      expect(
        await previewQuote({
          volume: 10,
          zone: "samalayuca",
          capacity: 0,
          strength: "200",
          type: "direct",
        }),
      ).toEqual({
        ok: false,
        missing: "la capacidad de transporte",
      });
    });

    it("computes a real quote preview for an authorized user", async () => {
      setRole("viewer");
      const result = await previewQuote({
        volume: 15,
        strength: "200",
        type: "pumped",
        zone: "local",
      });
      expect(result.ok).toBe(true);
      expect(result.subtotal).toBeGreaterThan(0);
      expect(result.vat).toBeGreaterThan(0);
      expect(result.total).toBeCloseTo((result.subtotal ?? 0) + (result.vat ?? 0), 2);
      expect(result.pending_tax).toBe(false);
      expect(result.needs_approval).toBe(false);
    });
  });

  describe("lookupQuoteChoices", () => {
    it("throws permission_denied for users without an active membership", async () => {
      setRole(null);
      await expect(lookupQuoteChoices({})).rejects.toThrow("permission_denied");
    });

    it("throws permission_denied when the only membership is inactive", async () => {
      mocks.state.memberships = [
        { company_id: COMPANY_A, user_id: USER_ID, role: "owner", active: false },
      ];
      await expect(lookupQuoteChoices({})).rejects.toThrow("permission_denied");
    });

    it("rejects malformed UUID filters via Zod", async () => {
      await expect(
        lookupQuoteChoices({ customerId: "not-a-uuid" }),
      ).rejects.toThrow();
    });

    it("returns scoped customers and projects for an authorized member", async () => {
      setRole("operator");
      const result = await lookupQuoteChoices({
        customerTerm: "Norte",
        customerId: CUSTOMER_ID,
        projectTerm: "Bodega",
      });
      expect(result.customerCount).toBe(1);
      expect(result.customers).toEqual([
        expect.objectContaining({
          id: CUSTOMER_ID,
          display_name: "Constructora Norte",
        }),
      ]);
      expect(result.projectCount).toBe(1);
      expect(result.projects).toEqual([
        expect.objectContaining({
          id: PROJECT_ID,
          name: "Bodega Norte",
        }),
      ]);
    });
  });

  describe("submitCommand", () => {
    it("denies write commands for viewer without calling cej_command or revalidating", async () => {
      setRole("viewer");
      const result = await submitCommand({
        kind: "customer",
        name: "Cliente Bloqueado",
        phone: "6561234567",
      });
      expect(result).toEqual({
        ok: false,
        code: undefined,
        message: "Tu rol no permite esta acción.",
      });
      expect(mocks.adminRpc).not.toHaveBeenCalled();
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("denies approve commands for operator without calling cej_command", async () => {
      setRole("operator");
      const result = await submitCommand({
        kind: "approve",
        id: PROJECT_ID,
        reason: "Intento sin permiso",
      });
      expect(result.ok).toBe(false);
      expect(result.message).toBe("Tu rol no permite esta acción.");
      expect(mocks.adminRpc).not.toHaveBeenCalled();
    });

    it("returns field errors on Zod validation failure", async () => {
      const result = await submitCommand({
        kind: "customer",
        name: "A",
        phone: "6561234567",
      });
      expect(result.ok).toBe(false);
      expect(result.message).toBe("Revisa los campos indicados.");
      expect(result.fields?.name).toBe("Indica el nombre.");
      expect(mocks.adminRpc).not.toHaveBeenCalled();
    });

    it("executes cej_command and revalidates /panel on happy path", async () => {
      setRole("operator");
      mocks.adminRpc.mockResolvedValue({
        data: { id: CUSTOMER_ID, folio: "CLI-0001" },
        error: null,
      });
      const result = await submitCommand({
        kind: "customer",
        name: "Cliente Nuevo",
        phone: "6561234567",
      });
      expect(result).toEqual({
        ok: true,
        id: CUSTOMER_ID,
        folio: "CLI-0001",
        message: "Guardado: CLI-0001",
      });
      expect(mocks.adminRpc).toHaveBeenCalledWith(
        "cej_command",
        expect.objectContaining({
          c: COMPANY_A,
          actor: USER_ID,
          kind: "customer",
          p: { name: "Cliente Nuevo", phone: "526561234567" },
        }),
      );
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/panel", "layout");
    });

    it("loads overlapping orders when cej_command rejects with schedule_overlap", async () => {
      mocks.adminRpc.mockResolvedValue({
        data: null,
        error: { message: "schedule_overlap" },
      });
      const result = await submitCommand({
        kind: "schedule",
        id: ORDER_ID,
        expected_version: 1,
        start: "2026-12-20T10:30:00-07:00",
        end: "2026-12-20T11:30:00-07:00",
        reason: "",
        acknowledge_conflicts: false,
      });
      expect(result).toMatchObject({
        ok: false,
        code: "schedule_overlap",
        conflicts: [
          {
            id: CONFLICT_ORDER_ID,
            folio: "P-0002",
            start: "2026-12-20T10:00:00-07:00",
            end: "2026-12-20T12:00:00-07:00",
          },
        ],
      });
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });
  });

  describe("switchCompany", () => {
    it("redirects to /login when unauthenticated", async () => {
      mocks.state.user = null;
      const form = new FormData();
      form.set("company_id", COMPANY_B);
      await expect(switchCompany(form)).rejects.toThrow("NEXT_REDIRECT:/login");
      expect(mocks.jar.has("cej-company")).toBe(false);
    });

    it("throws permission_denied when the user is not an active member of the target company", async () => {
      const form = new FormData();
      form.set("company_id", COMPANY_B);
      await expect(switchCompany(form)).rejects.toThrow("permission_denied");
      expect(mocks.jar.has("cej-company")).toBe(false);
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("throws permission_denied when the target membership is inactive", async () => {
      mocks.state.memberships.push({
        company_id: COMPANY_B,
        user_id: USER_ID,
        role: "owner",
        active: false,
      });
      const form = new FormData();
      form.set("company_id", COMPANY_B);
      await expect(switchCompany(form)).rejects.toThrow("permission_denied");
      expect(mocks.jar.has("cej-company")).toBe(false);
      expect(mocks.revalidatePath).not.toHaveBeenCalled();
    });

    it("sets the cej-company cookie, revalidates and redirects to /panel when allowed", async () => {
      mocks.state.memberships.push({
        company_id: COMPANY_B,
        user_id: USER_ID,
        role: "operator",
        active: true,
      });
      const form = new FormData();
      form.set("company_id", COMPANY_B);
      await expect(switchCompany(form)).rejects.toThrow("NEXT_REDIRECT:/panel");
      expect(mocks.jar.get("cej-company")).toBe(COMPANY_B);
      expect(mocks.revalidatePath).toHaveBeenCalledWith("/panel", "layout");
    });
  });
});
