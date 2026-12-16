// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Company } from "@/lib/commercial/schemas";
import { buildXlsx } from "@/tests/helpers/xlsx";

const COMPANY_A = "ce000000-0000-4000-8000-000000000001";
const USER_ID = "11111111-1111-4111-8111-111111111111";
const ROW_ID = "66666666-6666-4666-8666-666666666666";

interface MembershipRow {
  company_id: string;
  user_id: string;
  role: "owner" | "admin" | "operator" | "viewer";
  active: boolean;
}

const mocks = vi.hoisted(() => {
  const jar = new Map<string, string>();
  const adminRpc = vi.fn();
  const state: {
    user: { id: string } | null;
    memberships: MembershipRow[];
    company: Company;
  } = {
    user: null,
    memberships: [],
    company: {
      id: "ce000000-0000-4000-8000-000000000001",
      name: "CEJ · ensayo A",
      quote_profile: {},
      profile_verified: true,
      freight_tax: "included",
      freight_vat_rate: 0.08,
    },
  };
  return { jar, adminRpc, state };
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

function createQueryBuilder(table: string) {
  const filters: Array<(row: Record<string, unknown>) => boolean> = [];
  const getRows = (): Record<string, unknown>[] => {
    const source =
      table === "company_memberships"
        ? mocks.state.memberships
        : table === "companies"
          ? [mocks.state.company]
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
  createAdminClient: () => ({
    rpc: mocks.adminRpc,
  }),
}));

import { promoteImport, stageWorkbook } from "./actions";

function setRole(role: MembershipRow["role"] | null) {
  mocks.state.user = { id: USER_ID };
  mocks.state.memberships = role
    ? [{ company_id: COMPANY_A, user_id: USER_ID, role, active: true }]
    : [];
}

function makeWorkbookForm(overrides?: {
  filename?: string;
  sheets?: string;
  headerRow?: string;
  reference?: string;
  customer?: string;
}) {
  const bytes = buildXlsx([
    {
      name: "Historial",
      rows: [
        ["Referencia", "Cliente", "Volumen", "Total"],
        ["HIST-001", "Constructora Norte", 10, 25000],
      ],
    },
  ]);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const file = new File([copy], overrides?.filename ?? "historial.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const form = new FormData();
  form.set("file", file);
  form.set("headerRow", overrides?.headerRow ?? "1");
  form.set("reference", overrides?.reference ?? "A");
  form.set("customer", overrides?.customer ?? "B");
  form.set("volume", "C");
  form.set("total", "D");
  if (overrides?.sheets !== undefined) form.set("sheets", overrides.sheets);
  return form;
}

describe("importaciones server actions", () => {
  beforeEach(() => {
    mocks.jar.clear();
    mocks.adminRpc.mockReset();
    setRole("owner");
  });

  describe("stageWorkbook", () => {
    it.each(["operator", "viewer", null] as const)(
      "rejects %s with permission_denied without calling cej_command",
      async (role) => {
        setRole(role);
        await expect(stageWorkbook(makeWorkbookForm())).rejects.toThrow(
          "permission_denied",
        );
        expect(mocks.adminRpc).not.toHaveBeenCalled();
      },
    );

    it("rejects non-xlsx files before inspecting or staging", async () => {
      const form = makeWorkbookForm({ filename: "notas.csv" });
      const result = await stageWorkbook(form);
      expect(result).toEqual({
        ok: false,
        message: "Selecciona el archivo XLSX correcto.",
      });
      expect(mocks.adminRpc).not.toHaveBeenCalled();
    });

    it("reports missing sheets without staging anything", async () => {
      const form = makeWorkbookForm({ sheets: "NoExiste" });
      const result = await stageWorkbook(form);
      expect(result.ok).toBe(false);
      expect(result.message).toContain("El archivo no tiene la hoja: NoExiste");
      expect(mocks.adminRpc).not.toHaveBeenCalled();
    });

    it("inspects a real xlsx workbook and stages rows via cej_command for admin/owner", async () => {
      setRole("admin");
      mocks.adminRpc.mockResolvedValue({ data: { staged: 1 }, error: null });
      const result = await stageWorkbook(makeWorkbookForm());
      expect(result.ok).toBe(true);
      expect(result.message).toContain("Vista previa guardada:");
      expect(result.message).toContain("1 filas examinadas.");
      expect(mocks.adminRpc).toHaveBeenCalledWith(
        "cej_command",
        expect.objectContaining({
          c: COMPANY_A,
          actor: USER_ID,
          kind: "stage",
          p: expect.objectContaining({
            source_name: "historial.xlsx",
            rows: expect.arrayContaining([
              expect.objectContaining({
                sheet: "Historial",
                mapped: expect.objectContaining({
                  reference: "HIST-001",
                  customer: "Constructora Norte",
                }),
              }),
            ]),
          }),
        }),
      );
    });
  });

  describe("promoteImport", () => {
    it.each(["operator", "viewer", null] as const)(
      "does not write when called by %s",
      async (role) => {
        setRole(role);
        await expect(promoteImport(ROW_ID, "hash-1")).rejects.toThrow(
          "permission_denied",
        );
        expect(mocks.adminRpc).not.toHaveBeenCalled();
      },
    );

    it("promotes a staged row via cej_promote_import for an allowed role", async () => {
      setRole("owner");
      mocks.adminRpc.mockResolvedValue({
        data: { id: ROW_ID, folio: "H-0001" },
        error: null,
      });
      const result = await promoteImport(ROW_ID, "hash-1");
      expect(result).toEqual({
        ok: true,
        message:
          "Pedido histórico guardado: H-0001. No se inventaron pagos, entrega ni venta confirmada.",
      });
      expect(mocks.adminRpc).toHaveBeenCalledWith("cej_promote_import", {
        c: COMPANY_A,
        actor: USER_ID,
        row_id: ROW_ID,
        expected_hash: "hash-1",
      });
    });

    it("returns a reconciliation message on import_conflict", async () => {
      mocks.adminRpc.mockResolvedValue({
        data: null,
        error: { message: "import_conflict" },
      });
      const result = await promoteImport(ROW_ID, "hash-1");
      expect(result).toEqual({
        ok: false,
        message:
          "Ya existe esa referencia. La fuente antigua no reemplazó el pedido; concilia ambos registros.",
      });
    });
  });
});
