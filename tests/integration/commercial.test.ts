// @vitest-environment node
import { beforeAll, describe, it, expect, vi } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createServerClient } from "@supabase/ssr";
import type { Database, Json } from "@/types/database";
import { quoteInputSchema } from "@/lib/commercial/schemas";
import type { QuoteSnapshot } from "@/lib/commercial/quote";
import { documentLines } from "@/lib/commercial/ticket";
import { prepareBusinessEvent } from "@/lib/commercial/marketing";

// Only the Next request-cookie boundary is substituted. Auth, RLS, RPCs and storage are real.
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    set: (name: string, value: string) => jar.set(name, value),
  }),
}));
import { executeCommand, previewQuote } from "@/lib/commercial/service";
import { requirePermission } from "@/lib/auth/requirePermission";
import { dispatchTestOutbox } from "@/lib/commercial/outbox";
import { quotePdf, quotePng } from "@/lib/commercial/exports";
import { submitLead } from "@/app/actions/submitLead";
import { env } from "@/config/env";
import { listOrders, loadChoices, loadTeam } from "@/lib/commercial/queries";
import Customers from "@/app/panel/clientes/page";
import {
  logout,
  lookupQuoteChoices,
  previewQuote as previewQuoteAction,
  submitCommand,
  switchCompany,
} from "@/app/panel/actions";
import {
  promoteImport,
  stageWorkbook,
} from "@/app/panel/configuracion/importaciones/actions";
import { GET as exportQuoteRoute } from "@/app/panel/cotizaciones/[id]/exportar/[revision]/route";
import { buildXlsx } from "@/tests/helpers/xlsx";

const A = "ce000000-0000-4000-8000-000000000001",
  B = "ce000000-0000-4000-8000-000000000002";
const input = quoteInputSchema.parse({
  volume: 15,
  strength: "200",
  type: "pumped",
});
const run = process.env.CEJ_LOCAL_INTEGRATION === "1";
describe.skipIf(!run)("isolated local Postgres commercial workflow", () => {
  let admin: SupabaseClient<Database>,
    client: SupabaseClient<Database>,
    owner: string,
    customer: string,
    order: string;
  async function login(label = "owner-a") {
    jar.clear();
    const auth = createServerClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
          setAll: (values) => values.forEach((x) => jar.set(x.name, x.value)),
        },
      },
    );
    const { data, error } = await auth.auth.signInWithPassword({
      email: `${label}@cej.invalid`,
      password: process.env.CEJ_TEST_PASSWORD!,
    });
    if (error || !data.session) throw new Error("Synthetic login failed");
    client = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        auth: { persistSession: false },
        global: {
          headers: { Authorization: `Bearer ${data.session.access_token}` },
        },
      },
    );
    return data.user!.id;
  }
  async function row(id = order) {
    const { data, error } = await admin
      .from("orders")
      .select("*")
      .eq("id", id)
      .single();
    expect(error).toBeNull();
    return data!;
  }
  beforeAll(async () => {
    expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe("http://127.0.0.1:55421");
    admin = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } },
    );
    owner = await login();
    await executeCommand({
      kind: "configure",
      profile: {
        name: "CEJ ENSAYO, sin validez comercial",
        tax_id: "AAA010101AAA",
        address: "Domicilio sintético para pruebas locales",
        contact: "Contacto sintético local",
        conditions: "Condiciones exclusivamente sintéticas para ensayo.",
        validity_days: 15,
      },
      verified: true,
      freight_tax: "included",
      freight_vat_rate: 0.08,
    });
    customer = (
      await executeCommand({
        kind: "customer",
        name: `Cliente sintético ${crypto.randomUUID()}`,
        phone: "",
      })
    ).id;
  }, 30000);

  it("persists generic quotes without customers, requests or conversions", async () => {
    const before = await admin
      .from("marketing_outbox")
      .select("id", { count: "exact", head: true })
      .eq("company_id", A);
    const q = await executeCommand({ kind: "quote", input });
    const { data } = await admin
      .from("quotes")
      .select("*")
      .eq("id", q.id)
      .single();
    expect(data).toMatchObject({
      customer_id: null,
      project_id: null,
      lead_id: null,
    });
    const after = await admin
      .from("marketing_outbox")
      .select("id", { count: "exact", head: true })
      .eq("company_id", A);
    expect(after.count).toBe(before.count);
  });
  it("links a real self-service request with its customer and a stable Pixel/CAPI event ID atomically", async () => {
    const hostname = new URL(env.NEXT_PUBLIC_SITE_URL).hostname;
    const binding = await admin
      .from("company_websites")
      .upsert({ hostname, company_id: A, enabled: true });
    expect(binding.error).toBeNull();
    const event = crypto.randomUUID();
    const phone = `656${String(Math.floor(Math.random() * 10000000)).padStart(7, "0")}`;
    const payload = {
      name: "Solicitud pública sintética",
      phone,
      privacy_accepted: true as const,
      quote: { total: 1234 },
      fb_event_id: event,
    };
    const [first, second] = await Promise.all([
      submitLead(payload),
      submitLead(payload),
    ]);
    expect(first.success).toBe(true);
    expect(second.id).toBe(first.id);
    const { data: lead } = await admin
      .from("leads")
      .select("*")
      .eq("id", Number(first.id))
      .single();
    expect(lead).toMatchObject({
      company_id: A,
      phone_norm: `52${phone}`,
      source_channel: "website",
      captured_by: null,
      utm_source: null,
      utm_medium: null,
    });
    expect(lead!.customer_id).toBeTruthy();
    const outbox = await admin
      .from("marketing_outbox")
      .select("*")
      .eq("event_id", event);
    expect(outbox.data).toHaveLength(1);
    expect(outbox.data![0]).toMatchObject({
      event_name: "Lead",
      status: "pending_eligibility",
    });
    const operatorRequest = await executeCommand({
      kind: "request",
      customer_id: customer,
      occurred_at: new Date(Date.now() - 1000).toISOString(),
      source_channel: "chat",
      origin: null,
    });
    const actual = await admin
      .from("leads")
      .select("captured_by,source_channel,customer_source")
      .eq("id", Number(operatorRequest.id))
      .single();
    expect(actual.data).toMatchObject({
      captured_by: owner,
      source_channel: "chat",
      customer_source: null,
    });
    const linked = await executeCommand({
      kind: "quote",
      customer_id: customer,
      lead_id: Number(operatorRequest.id),
      input: { ...input, mode: "formal" },
    });
    const linkedOrder = await executeCommand({
      kind: "order",
      revision_id: linked.revision_id,
      address: "Dirección sintética vinculada",
    });
    const linkedRow = await row(linkedOrder.id);
    expect(linkedRow.lead_id).toBe(Number(operatorRequest.id));
    await expect(
      executeCommand({
        kind: "quote",
        customer_id: lead!.customer_id!,
        lead_id: Number(operatorRequest.id),
        input: { ...input, mode: "formal" },
      }),
    ).rejects.toThrow("request_customer_mismatch");
  });
  it("persists exact formal revisions, approval and all exports; revalidates economic changes", async () => {
    const project = await executeCommand({
      kind: "project",
      customer_id: customer,
      name: "Obra sintética",
      address: "Dirección sintética de ensayo",
      responsible_id: owner,
    });
    const q = await executeCommand({
      kind: "quote",
      customer_id: customer,
      project_id: project.id,
      input: {
        ...input,
        mode: "formal",
        zone: "samalayuca",
        capacity: 5,
        trucks: 5,
        truckReason: "Acceso validado",
        discount: 100,
        reason: "Excepción sintética",
      },
    });
    await expect(
      executeCommand({
        kind: "order",
        revision_id: q.revision_id,
        address: "Dirección sintética de ensayo",
      }),
    ).rejects.toThrow("offer_not_authorized");
    await login("operator-a");
    await expect(
      executeCommand({ kind: "approve", id: q.revision_id, reason: "Ensayo" }),
    ).rejects.toThrow("permission_denied");
    await login();
    await executeCommand({
      kind: "approve",
      id: q.revision_id,
      reason: "Autorización sintética exacta",
    });
    const { data: rev } = await admin
      .from("quote_revisions")
      .select("*")
      .eq("id", q.revision_id!)
      .single();
    const snapshot = rev!.snapshot as unknown as QuoteSnapshot;
    const preview = await previewQuote({
      ...input,
      mode: "formal",
      zone: "samalayuca",
      capacity: 5,
      trucks: 5,
      truckReason: "Acceso validado",
      discount: 100,
      reason: "Excepción sintética",
    });
    expect(preview.subtotal).toBe(snapshot.subtotal);
    expect(preview.vat).toBe(snapshot.vat);
    expect(preview.total).toBe(snapshot.total);
    expect(preview.pending_tax).toBe(snapshot.pending_tax);
    expect(preview.needs_approval).toBe(snapshot.needs_approval);
    expect(snapshot.freight).toMatchObject({
      effective: 5,
      suggested: 4,
      amount: 7500,
    });
    const doc = {
      folio: q.folio!,
      revision: 1,
      snapshot,
      approved: true,
      customer: snapshot.customer,
      project: snapshot.project,
    };
    const text = documentLines(doc).join("\n");
    expect(text).toContain("Tarifa de $1,500.00 por camión");
    expect(text).toContain("5 camiones");
    expect(text).not.toContain("Excepción sintética");
    const pdf = await quotePdf(doc),
      png = await quotePng(doc);
    expect(Buffer.from(pdf).subarray(0, 4).toString()).toBe("%PDF");
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    const created = await Promise.all([
      executeCommand({
        kind: "order",
        revision_id: q.revision_id,
        address: "Dirección sintética de ensayo",
      }),
      executeCommand({
        kind: "order",
        revision_id: q.revision_id,
        address: "Dirección sintética de ensayo",
      }),
    ]);
    expect(created[0].id).toBe(created[1].id);
    order = created[0].id;
    expect((await row()).total_with_vat).toBe(snapshot.total);
    const immutable = await admin
      .from("quote_revisions")
      .update({ snapshot: { total: 1 } })
      .eq("id", q.revision_id!);
    expect(immutable.error?.message).toBe("immutable_fact");
    const q2 = await executeCommand({
      kind: "quote",
      id: q.id,
      expected_version: 1,
      customer_id: customer,
      input: {
        ...input,
        mode: "formal",
        discount: 200,
        reason: "Otra excepción",
      },
    });
    await expect(
      executeCommand({
        kind: "order",
        revision_id: q2.revision_id,
        address: "Dirección sintética de ensayo",
      }),
    ).rejects.toThrow("offer_not_authorized");
    const { data: old } = await admin
      .from("quote_revisions")
      .select("snapshot")
      .eq("id", q.revision_id!)
      .single();
    expect(old!.snapshot).toEqual(rev!.snapshot);
    await expect(
      executeCommand({ kind: "quote", id: q.id, expected_version: 1, input }),
    ).rejects.toThrow("version_conflict");
  }, 30000);
  it("confirms without deposit exactly once and records subsequent payments separately", async () => {
    const v = (await row()).version;
    const confirm = {
      kind: "confirm",
      id: order,
      expected_version: v,
      accepted: true,
      accepted_at: new Date(Date.now() - 1000).toISOString(),
      source_channel: "phone_call",
      origin: null,
    };
    await Promise.all([executeCommand(confirm), executeCommand(confirm)]);
    let o = await row();
    expect(o.order_status).toBe("confirmed");
    expect(
      Number((o.payments_summary_json as { net_paid?: number })?.net_paid ?? 0),
    ).toBe(0);
    const sales = await admin
      .from("sale_facts")
      .select("*")
      .eq("order_id", order);
    expect(sales.data).toHaveLength(1);
    const fact = sales.data![0];
    expect(fact).toMatchObject({
      amount_mxn: o.total_with_vat,
      quote_revision_id: o.quote_revision_id,
    });
    await executeCommand({
      kind: "payment",
      id: order,
      expected_version: o.version,
      amount: 500,
      kind_payment: "anticipo",
      method: "efectivo",
      paid_at: new Date().toISOString(),
      reference: "Ensayo",
    });
    o = await row();
    expect(
      Number((o.payments_summary_json as { net_paid?: number })?.net_paid ?? 0),
    ).toBe(500);
    const out = await admin
      .from("marketing_outbox")
      .select("*")
      .eq("fact_id", fact.id);
    expect(out.data).toHaveLength(1);
    expect(out.data![0].status).toBe("pending_eligibility");
    const count = await admin
      .from("sale_facts")
      .select("id", { count: "exact", head: true })
      .eq("order_id", order);
    expect(count.count).toBe(1);
  });
  it("creates direct orders without fake requests and rejects concurrent stale schedules", async () => {
    const direct = await executeCommand({
      kind: "order",
      customer_id: customer,
      input,
      address: "Obra directa sintética",
    });
    expect(await row(direct.id)).toMatchObject({
      quote_revision_id: null,
      lead_id: null,
    });
    const o = await row();
    const schedule = {
      kind: "schedule",
      id: order,
      expected_version: o.version,
      start: "2026-12-01T10:00:00-07:00",
      end: "2026-12-01T11:00:00-07:00",
      reason: "Horario convenido",
      acknowledge_conflicts: true,
    };
    const results = await Promise.allSettled([
      executeCommand(schedule),
      executeCommand({
        ...schedule,
        start: "2026-12-01T12:00:00-07:00",
        end: "2026-12-01T13:00:00-07:00",
      }),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((x) => x.status === "rejected")).toHaveLength(1);
    expect((await row()).scheduled_window_start).not.toBe(
      (await row()).ordered_at,
    );
    await executeCommand({
      kind: "confirm",
      id: direct.id,
      expected_version: 1,
      accepted: true,
      accepted_at: new Date(Date.now() - 1000).toISOString(),
      source_channel: null,
      origin: null,
    });
    const scheduled = await row();
    await expect(
      executeCommand({
        ...schedule,
        id: direct.id,
        expected_version: 2,
        start: scheduled.scheduled_window_start,
        end: scheduled.scheduled_window_end,
        acknowledge_conflicts: false,
      }),
    ).rejects.toThrow("schedule_overlap");
  });
  it("completes a followup with result and next action without retyping identity", async () => {
    const f = await executeCommand({
      kind: "followup",
      customer_id: customer,
      responsible_id: owner,
      action: "Llamar al cliente sintético",
      due_at: new Date().toISOString(),
    });
    await executeCommand({
      kind: "complete_followup",
      id: f.id,
      expected_version: 1,
      result: "Confirmó interés",
      next_action: "Revisar obra",
      next_due_at: new Date(Date.now() + 86400000).toISOString(),
    });
    const next = await admin
      .from("followups")
      .select("*")
      .eq("previous_id", f.id)
      .single();
    expect(next.data).toMatchObject({
      customer_id: customer,
      responsible_id: owner,
      action: "Revisar obra",
    });
    await expect(
      executeCommand({
        kind: "complete_followup",
        id: f.id,
        expected_version: 1,
        result: "Repetido",
        next_action: "",
      }),
    ).rejects.toThrow("version_conflict");
  });
  it("enforces managed memberships and cross-company isolation even with forged user metadata", async () => {
    await login("owner-b");
    const hidden = await client.from("orders").select("id").eq("id", order);
    expect(hidden.error).toBeNull();
    expect(hidden.data).toEqual([]);
    const cross = await client.rpc("cej_summary", { c: A });
    expect((cross.data as { sales: number }).sales).toBe(0);
    await expect(
      executeCommand({
        kind: "order",
        customer_id: customer,
        input,
        address: "Otra empresa sintética",
      }),
    ).rejects.toThrow();
    const direct = await client
      .from("customers")
      .insert({ company_id: B, display_name: "Forbidden" });
    expect(direct.error).not.toBeNull();
    const forged = await client.rpc("cej_command", {
      c: A,
      actor: owner,
      kind: "customer",
      p: { name: "Forbidden" },
    });
    expect(forged.error).not.toBeNull();
    await login("unassigned");
    await expect(requirePermission("read")).rejects.toThrow(
      "permission_denied",
    );
    await login("viewer-a");
    await expect(
      executeCommand({ kind: "customer", name: "Forbidden", phone: "" }),
    ).rejects.toThrow("permission_denied");
    await login();
    await expect(
      executeCommand({
        kind: "membership",
        user_id: owner,
        role: "viewer",
        active: true,
        reason: "Ensayo último dueño",
      }),
    ).rejects.toThrow("last_owner");
  });
  // T1787: the role a person sends when signing up must never become theirs.
  it("gives a public sign-up with a forged owner role nothing", async () => {
    const visitor = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const email = `forged-${crypto.randomUUID()}@cej.invalid`;
    const password = process.env.CEJ_TEST_PASSWORD!;
    const signed = await visitor.auth.signUp({
      email,
      password,
      options: { data: { role: "owner", full_name: "Forged" } },
    });
    expect(signed.error).toBeNull();
    const id = signed.data.user!.id;
    const profile = await admin
      .from("profiles")
      .select("role")
      .eq("id", id)
      .single();
    expect(profile.data?.role).toBe("guest");
    await admin.auth.admin.updateUserById(id, { email_confirm: true });
    expect(
      (await visitor.auth.signInWithPassword({ email, password })).error,
    ).toBeNull();
    const own = await visitor.from("profiles").select("id");
    expect(own.data).toEqual([{ id }]);
    for (const table of ["customers", "orders", "leads"] as const) {
      const read = await visitor.from(table).select("id").limit(1);
      expect(read.error).toBeNull();
      expect(read.data).toEqual([]);
    }
    await admin.auth.admin.deleteUser(id);
  });
  it("stages and promotes historical values idempotently without pricing or marketing reconstruction", async () => {
    const reference = `SYN-${crypto.randomUUID()}`;
    const hash = crypto.randomUUID();
    const staged = {
      sheet: "Hoja oculta",
      sheet_state: "hidden",
      row_number: 3,
      hidden: true,
      row_hash: hash,
      raw: { A: reference },
      mapped: {
        reference,
        customer: "Cliente histórico sintético",
        phone: null,
        ordered_at: "2024-01-05T10:00:00-07:00",
        volume: 7,
        total: null,
        address: null,
      },
      issues: [],
    };
    const p = JSON.parse(
      JSON.stringify({
        source_name: "synthetic.xlsx",
        file_hash: hash,
        rows: [staged],
      }),
    ) as Json;
    for (let i = 0; i < 2; i++) {
      const result = await admin.rpc("cej_command", {
        c: A,
        actor: owner,
        kind: "stage",
        p,
      });
      expect(result.error).toBeNull();
    }
    const rows = await admin
      .from("import_rows")
      .select("*")
      .eq("row_hash", hash);
    expect(rows.data).toHaveLength(1);
    const r = rows.data![0];
    const first = await admin.rpc("cej_promote_import", {
      c: A,
      actor: owner,
      row_id: r.id,
      expected_hash: hash,
    });
    expect(first.error).toBeNull();
    const second = await admin.rpc("cej_promote_import", {
      c: A,
      actor: owner,
      row_id: r.id,
      expected_hash: hash,
    });
    expect(second.data).toEqual(first.data);
    const historical = await row((first.data as { id: string }).id);
    expect(historical).toMatchObject({
      quantity_m3: 7,
      total_with_vat: null,
      confirmed_at: null,
    });
    const sales = await admin
      .from("sale_facts")
      .select("id")
      .eq("order_id", historical.id);
    expect(sales.data).toHaveLength(0);
    const changed = {
      ...staged,
      row_hash: crypto.randomUUID(),
      mapped: { ...staged.mapped, total: 1 },
    };
    await admin.rpc("cej_command", {
      c: A,
      actor: owner,
      kind: "stage",
      p: JSON.parse(
        JSON.stringify({ ...(p as object), rows: [changed] }),
      ) as Json,
    });
    const newer = await admin
      .from("import_rows")
      .select("id")
      .eq("row_hash", changed.row_hash)
      .single();
    const conflict = await admin.rpc("cej_promote_import", {
      c: A,
      actor: owner,
      row_id: newer.data!.id,
      expected_hash: changed.row_hash,
    });
    // A later file completes the empty total of the same order without creating another one
    expect(conflict.error).toBeNull();
    const updatedHistorical = await row((first.data as { id: string }).id);
    expect(updatedHistorical.total_with_vat).toBe(1);
    expect(updatedHistorical.version).toBe(historical.version + 1);
    expect((conflict.data as { id: string }).id).toBe((first.data as { id: string }).id);
    // The same reference with another total or another customer is a conflict, never an overwrite
    for (const mapped of [
      { ...staged.mapped, total: 2 },
      { ...staged.mapped, total: 1, customer: "Otro Cliente Sintetico" },
    ]) {
      const other = { ...staged, row_hash: crypto.randomUUID(), mapped };
      await admin.rpc("cej_command", {
        c: A,
        actor: owner,
        kind: "stage",
        p: JSON.parse(JSON.stringify({ ...(p as object), rows: [other] })) as Json,
      });
      const otherRow = await admin
        .from("import_rows")
        .select("id")
        .eq("row_hash", other.row_hash)
        .single();
      const clash = await admin.rpc("cej_promote_import", {
        c: A,
        actor: owner,
        row_id: otherRow.data!.id,
        expected_hash: other.row_hash,
      });
      expect(clash.error?.message).toBe("import_conflict");
    }
    expect((await row((first.data as { id: string }).id)).total_with_vat).toBe(1);
  });

  it("handles tolerant promotion idempotency, completing pending fields and protecting manual captures", async () => {
    await login();
    const ref = `TOL-${crypto.randomUUID()}`;
    const hash1 = crypto.randomUUID();
    // 1. Initial stage with missing total and pending issue
    const staged1 = {
      sheet: "Hoja oculta",
      sheet_state: "hidden",
      row_number: 10,
      hidden: true,
      row_hash: hash1,
      raw: { A: ref },
      mapped: {
        reference: ref,
        customer: "Cliente Tolerante Sintetico",
        phone: null,
        ordered_at: "2024-03-01T10:00:00-07:00",
        volume: 6,
        total: null,
        address: "Calle Tolerancia 123",
        issue_codes: ["formula_empty"],
        pending_issues: [
          { code: "formula_empty", message: "La columna E es fórmula sin valor guardado en origen; no se recalcula." },
        ],
      },
      issues: ["La columna E es fórmula sin valor guardado en origen; no se recalcula."],
    };
    const p1 = JSON.parse(
      JSON.stringify({
        source_name: "synthetic.xlsx",
        file_hash: hash1,
        rows: [staged1],
      }),
    ) as Json;

    // Repeat staging twice (idempotent stage)
    await admin.rpc("cej_command", { c: A, actor: owner, kind: "stage", p: p1 });
    await admin.rpc("cej_command", { c: A, actor: owner, kind: "stage", p: p1 });

    const row1 = (
      await admin.from("import_rows").select("*").eq("row_hash", hash1).single()
    ).data!;

    // First promotion promotes despite pending issue
    const promote1 = await admin.rpc("cej_promote_import", {
      c: A,
      actor: owner,
      row_id: row1.id,
      expected_hash: hash1,
    });
    expect(promote1.error).toBeNull();
    const orderId = (promote1.data as { id: string }).id;

    // Repeating promotion returns same order without creating new ones
    const promoteAgain = await admin.rpc("cej_promote_import", {
      c: A,
      actor: owner,
      row_id: row1.id,
      expected_hash: hash1,
    });
    expect(promoteAgain.data).toEqual(promote1.data);

    let savedOrder = await row(orderId);
    expect(savedOrder.total_with_vat).toBeNull();
    expect(savedOrder.quantity_m3).toBe(6);
    expect(savedOrder.pending_issues).toEqual([
      { code: "formula_empty", message: "La columna E es fórmula sin valor guardado en origen; no se recalcula." },
    ]);

    // 2. Loading later a corrected Excel completes pending fields without duplicating
    const hash2 = crypto.randomUUID();
    const stagedCorrected = {
      ...staged1,
      row_hash: hash2,
      mapped: {
        ...staged1.mapped,
        total: 18000,
        issue_codes: [],
        pending_issues: [],
      },
      issues: [],
    };
    const p2 = JSON.parse(
      JSON.stringify({
        source_name: "synthetic.xlsx",
        file_hash: hash2,
        rows: [stagedCorrected],
      }),
    ) as Json;
    await admin.rpc("cej_command", { c: A, actor: owner, kind: "stage", p: p2 });
    const row2 = (
      await admin.from("import_rows").select("*").eq("row_hash", hash2).single()
    ).data!;

    const promoteCorrected = await admin.rpc("cej_promote_import", {
      c: A,
      actor: owner,
      row_id: row2.id,
      expected_hash: hash2,
    });
    expect(promoteCorrected.error).toBeNull();
    expect((promoteCorrected.data as { id: string }).id).toBe(orderId);

    savedOrder = await row(orderId);
    expect(savedOrder.total_with_vat).toBe(18000);
    expect(savedOrder.pending_issues).toEqual([]);
    // Both source rows stay traceable in the import log
    const log = await admin.from("order_import_log").select("import_row_hash").eq("order_id", orderId);
    expect(log.data?.map((l) => l.import_row_hash).sort()).toEqual([hash1, hash2].sort());

    // 3. Does not overwrite a value manually captured or edited by an operator
    // Simulate manual edit on order quantity
    await admin.from("orders").update({ quantity_m3: 15 }).eq("id", orderId);

    const hash3 = crypto.randomUUID();
    const staged3 = {
      ...staged1,
      row_hash: hash3,
      mapped: {
        ...staged1.mapped,
        volume: 99, // file says 99, but manual capture is 15
        total: 18000,
        issue_codes: [],
      },
      issues: [],
    };
    const p3 = JSON.parse(
      JSON.stringify({
        source_name: "synthetic.xlsx",
        file_hash: hash3,
        rows: [staged3],
      }),
    ) as Json;
    await admin.rpc("cej_command", { c: A, actor: owner, kind: "stage", p: p3 });
    const row3 = (
      await admin.from("import_rows").select("*").eq("row_hash", hash3).single()
    ).data!;

    const promote3 = await admin.rpc("cej_promote_import", {
      c: A,
      actor: owner,
      row_id: row3.id,
      expected_hash: hash3,
    });
    expect(promote3.error).toBeNull();
    savedOrder = await row(orderId);
    // Preserves manual 15 m3 instead of overwriting with 99
    expect(savedOrder.quantity_m3).toBe(15);
  });
  it("searches customers beyond the initial choice limit and exposes only company colleagues", async () => {
    await login();
    const token = crypto.randomUUID();
    const names = Array.from({ length: 55 }, (_, i) => ({
      company_id: A,
      display_name: `Lookup ${token} ${String(i).padStart(2, "0")}`,
    }));
    const { error } = await admin.from("customers").insert(names);
    expect(error).toBeNull();
    const initial = await loadChoices({ customerTerm: `Lookup ${token}` });
    expect(initial.customerCount).toBe(55);
    expect(initial.customers).toHaveLength(50);
    const found = await loadChoices({ customerTerm: `Lookup ${token} 54` });
    expect(found.customers).toHaveLength(1);
    const team = await loadTeam();
    expect(team.some((m) => m.label === "owner-a@cej.invalid")).toBe(true);
    expect(team.some((m) => m.label === "owner-b@cej.invalid")).toBe(false);
  });
  it("keeps current and legacy folios separate from phone and name matches", async () => {
    await login();
    const token = crypto.randomUUID();
    const digits = String(Math.floor(Math.random() * 9000000) + 1000000);
    const legacy = `8${digits}`;
    const phone = `656${digits}`;
    const person = await executeCommand({
      kind: "customer",
      name: `Search ${token} ${legacy}`,
      phone,
    });
    const target = await executeCommand({
      kind: "order",
      customer_id: customer,
      input,
      address: "Synthetic search target",
    });
    const distractor = await executeCommand({
      kind: "order",
      customer_id: person.id,
      input,
      address: "Synthetic phone match",
    });
    const folio = `P-${digits}A`;
    const update = await admin
      .from("orders")
      .update({
        folio,
        legacy_folio_raw: legacy,
      })
      .eq("id", target.id);
    expect(update.error).toBeNull();

    for (const q of [folio.toLowerCase(), digits, legacy]) {
      const found = await listOrders({ q });
      expect(found.orders.some((o) => o.id === target.id)).toBe(true);
      expect(found.orders.some((o) => o.id === distractor.id)).toBe(false);
    }
    for (const q of [phone, `+52 (656) ${digits}`, `Search ${token}`]) {
      const found = await listOrders({ q });
      expect(found.orders.some((o) => o.id === distractor.id)).toBe(true);
    }
    const short = await listOrders({ q: phone.slice(0, 6) });
    expect(short.orders.some((o) => o.id === distractor.id)).toBe(false);
    const missing = await listOrders({ q: `P-${phone}` });
    expect(missing.total).toBe(0);
    expect((await listOrders({ q: folio, status: "completed" })).total).toBe(0);
    await login("owner-b");
    expect((await listOrders({ q: folio })).total).toBe(0);
    await login();
  });
  it("finds imported and legacy alphanumeric folios", async () => {
    await login();
    const tag = `Z9${crypto.randomUUID().replace(/-/g, "").slice(0, 6).toUpperCase()}`;
    const order = await executeCommand({
      kind: "order",
      customer_id: customer,
      input,
      address: "Synthetic imported folio",
    });
    const folio = `H-${tag}`;
    const legacy = `2024-${tag}`;
    const update = await admin
      .from("orders")
      .update({ folio, legacy_folio_raw: legacy })
      .eq("id", order.id);
    expect(update.error).toBeNull();
    for (const q of [folio, folio.toLowerCase(), legacy, tag.slice(0, 6)]) {
      const found = await listOrders({ q });
      expect(found.orders.some((o) => o.id === order.id)).toBe(true);
    }
    await login("owner-b");
    expect((await listOrders({ q: folio })).total).toBe(0);
    await login();
  });
  it("filters imported drafts by their workbook status and others by their own", async () => {
    await login();
    const tag = `HS-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const make = async (
      n: number,
      source_status: string | null,
      source: string | null = "synthetic.xlsx",
    ) => {
      const { id } = await executeCommand({
        kind: "order",
        customer_id: customer,
        input,
        address: "Synthetic historical status",
      });
      const { error } = await admin
        .from("orders")
        .update({
          folio: `${tag}-${n}`,
          import_source: source,
          pricing_snapshot_json: { original_values: { source_status } },
        })
        .eq("id", id);
      expect(error).toBeNull();
      return id;
    };
    const finished = await make(1, "Finalizado");
    const cancelled = await make(2, "cancelled");
    const deposit = await make(3, "Pendiente de Anticipo");
    const blank = await make(4, null);
    const captured = await make(5, "Finalizado", null);
    const ids = async (status: string) =>
      (await listOrders({ q: tag, status })).orders.map((o) => o.id).sort();
    expect(await ids("completed")).toEqual([finished]);
    expect(await ids("cancelled")).toEqual([cancelled]);
    expect(await ids("draft")).toEqual([deposit, blank, captured].sort());
    expect((await listOrders({ q: tag })).total).toBe(5);
  });

  it("does not let PostgREST punctuation alter customer or project filter structure", async () => {
    await login();
    const token = crypto.randomUUID();
    const person = await executeCommand({
      kind: "customer",
      name: `Filter ${token}`,
      phone: "",
    });
    const project = await executeCommand({
      kind: "project",
      customer_id: person.id,
      name: `Filter ${token}`,
      address: "Synthetic filter fixture",
      responsible_id: owner,
    });
    const choices = await loadChoices({
      customerTerm: `Filter, (${token}).`,
      projectTerm: `Filter, (${token}).`,
      customerId: person.id,
    });
    expect(choices.customerCount).toBe(1);
    expect(choices.customers.map((c) => c.id)).toEqual([person.id]);
    expect(choices.projectCount).toBe(1);
    expect(choices.projects.map((p) => p.id)).toEqual([project.id]);
    const attack = `${token}),id.not.is.null,or(display_name.ilike.*`;
    const injected = await loadChoices({
      customerTerm: attack,
      projectTerm: attack,
    });
    expect(injected.customerCount).toBe(0);
    expect(injected.projectCount).toBe(0);
    // Run the page's real PostgREST query too; its returned count must stay scoped.
    const page = await Customers({
      searchParams: Promise.resolve({ q: attack }),
    });
    const countElement = page.props.children.find(
      (child: { type?: string }) => child?.type === "p",
    );
    expect(countElement.props.children[0]).toBe("0 clientes");
    // Spaces and signs only are an empty search (the term is trimmed, so the
    // name filter is never sent as ilike.%%).
    const blankChoices = await loadChoices({ customerTerm: " ().  " });
    const allChoices = await loadChoices({});
    expect(blankChoices.customerCount).toBe(allChoices.customerCount);
    expect(blankChoices.customers).toEqual(allChoices.customers);
    const blank = await Customers({
      searchParams: Promise.resolve({ q: " ().  " }),
    });
    const blankCount = blank.props.children.find(
      (child: { type?: string }) => child?.type === "p",
    );
    const none = await Customers({ searchParams: Promise.resolve({}) });
    expect(blankCount.props.children[0]).toBe(
      none.props.children.find(
        (child: { type?: string }) => child?.type === "p",
      ).props.children[0],
    );
    await expect(
      Customers({
        searchParams: Promise.resolve({ q: `Filter, (${token}).` }),
      }),
    ).resolves.toBeTruthy();
  });
  // T1424: «Alamo» must find «Álamo» in orders, customers and obras (and the other way round).
  it("searches customers, obras and orders ignoring accents and case", async () => {
    await login();
    const token = crypto
      .randomUUID()
      .replace(/[^a-f]/g, "")
      .slice(0, 8);
    const person = await executeCommand({
      kind: "customer",
      name: `Constructora Álamo ${token}`,
      phone: "",
    });
    const project = await executeCommand({
      kind: "project",
      customer_id: person.id,
      name: `Torre Álamo ${token}`,
      address: "Synthetic accent fixture",
      responsible_id: owner,
    });
    const placed = await executeCommand({
      kind: "order",
      customer_id: person.id,
      input,
      address: "Synthetic accent order",
    });
    for (const term of [
      `alamo ${token}`,
      `ÁLAMO ${token}`,
      `Alamo  ${token}`,
    ]) {
      const orders = await listOrders({ q: term });
      expect(orders.orders.map((o) => o.id)).toContain(placed.id);
      const choices = await loadChoices({ customerTerm: term });
      expect(choices.customers.map((c) => c.id)).toContain(person.id);
      const obras = await loadChoices({
        customerId: person.id,
        projectTerm: `torre ${term}`,
      });
      expect(obras.projects.map((p) => p.id)).toEqual([project.id]);
      const page = await Customers({
        searchParams: Promise.resolve({ q: term }),
      });
      const countElement = page.props.children.find(
        (child: { type?: string }) => child?.type === "p",
      );
      expect(countElement.props.children[0]).toBe("1 cliente");
    }
    await login("owner-b");
    expect((await listOrders({ q: `alamo ${token}` })).total).toBe(0);
    await login();
  });
  // T1424: «Salir» on the phone must not sign the same user out of the PC.
  it("signs out only the current device", async () => {
    const pc = createClient<Database>(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
    const signed = await pc.auth.signInWithPassword({
      email: "owner-a@cej.invalid",
      password: process.env.CEJ_TEST_PASSWORD!,
    });
    expect(signed.error).toBeNull();
    await login();
    await expect(logout()).rejects.toThrow(/NEXT_REDIRECT/);
    const still = await pc.auth.getUser(signed.data.session!.access_token);
    expect(still.error).toBeNull();
    const refreshed = await pc.auth.refreshSession({
      refresh_token: signed.data.session!.refresh_token,
    });
    expect(refreshed.error).toBeNull();
    await login();
  });
  it("leases test deliveries, retries API failure and never resends accepted facts", async () => {
    const { data: fact } = await admin
      .from("sale_facts")
      .select("*")
      .eq("order_id", order)
      .single();
    const prepared = prepareBusinessEvent({
      companyId: A,
      factId: fact!.id,
      eventId: `sale:${fact!.id}`,
      name: "Purchase",
      occurredAt: fact!.occurred_at,
      imported: false,
      consent: true,
      customerPhone: "6561234567",
      actionSource: "phone_call",
      amount: fact!.amount_mxn,
      currency: "MXN",
    });
    expect(prepared.eligible).toBe(true);
    await admin.from("marketing_destinations").upsert({
      company_id: A,
      dataset_id: "synthetic",
      api_version: "synthetic",
      verified: true,
      enabled: true,
      test_only: true,
    });
    await admin
      .from("marketing_outbox")
      .update({ status: "ready", payload: prepared.payload as Json })
      .eq("fact_id", fact!.id);
    const config = {
      datasetId: "synthetic",
      apiVersion: "synthetic",
      verified: true,
      testOnly: true as const,
      testEventCode: "TEST",
      accessToken: "SYNTHETIC",
    };
    const fail = vi.fn(async () => ({ httpOk: false }));
    const first = await dispatchTestOutbox(admin, A, config, fail);
    expect(first.some((x) => x.status === "retry")).toBe(true);
    await admin
      .from("marketing_outbox")
      .update({ next_attempt_at: new Date().toISOString() })
      .eq("fact_id", fact!.id);
    const accept = vi.fn(async () => ({ httpOk: true, events_received: 1 }));
    const results = await Promise.all([
      dispatchTestOutbox(admin, A, config, accept),
      dispatchTestOutbox(admin, A, config, accept),
    ]);
    expect(results.flat().filter((x) => x.status === "accepted")).toHaveLength(
      1,
    );
    expect(accept).toHaveBeenCalledTimes(1);
    await dispatchTestOutbox(admin, A, config, accept);
    expect(accept).toHaveBeenCalledTimes(1);
  });
  it("executes panel actions, import actions and quote export route end-to-end with permission checks", async () => {
    await login("unassigned");
    const deniedPreview = await previewQuoteAction({
      volume: 10,
      strength: "200",
      type: "pumped",
    });
    expect(deniedPreview.ok).toBe(false);
    await expect(lookupQuoteChoices({})).rejects.toThrow("permission_denied");

    await login("viewer-a");
    const deniedSubmit = await submitCommand({
      kind: "customer",
      name: "Viewer Blocked",
      phone: "",
    });
    expect(deniedSubmit.ok).toBe(false);
    expect(deniedSubmit.message).toBe("Tu rol no permite esta acción.");

    await login();
    const okPreview = await previewQuoteAction({
      volume: 10,
      strength: "200",
      type: "pumped",
    });
    expect(okPreview.ok).toBe(true);
    expect(okPreview.total).toBeGreaterThan(0);

    const token = crypto.randomUUID().slice(0, 8);
    const createdCustomer = await submitCommand({
      kind: "customer",
      name: `Accion Cliente ${token}`,
      phone: "",
    });
    expect(createdCustomer.ok).toBe(true);
    expect(createdCustomer.id).toBeTruthy();

    const choices = await lookupQuoteChoices({
      customerTerm: `Accion Cliente ${token}`,
    });
    expect(choices.customers.some((c) => c.id === createdCustomer.id)).toBe(true);

    const deniedSwitch = new FormData();
    deniedSwitch.set("company_id", B);
    await expect(switchCompany(deniedSwitch)).rejects.toThrow(
      "permission_denied",
    );
    const allowedSwitch = new FormData();
    allowedSwitch.set("company_id", A);
    await expect(switchCompany(allowedSwitch)).rejects.toThrow(/NEXT_REDIRECT/);
    expect(jar.get("cej-company")).toBe(A);

    const ref = `ACT-${token}`;
    const xlsxBytes = buildXlsx([
      {
        name: "Historial",
        rows: [
          ["Referencia", "Cliente", "Volumen", "Fecha"],
          // Promotion requires a date; ISO with offset keeps it unambiguous.
          [ref, `Cliente Import ${token}`, 8, "2026-01-15T10:00:00-07:00"],
        ],
      },
    ]);
    const copy = new Uint8Array(xlsxBytes.byteLength);
    copy.set(xlsxBytes);
    const makeImportForm = () => {
      const form = new FormData();
      form.set(
        "file",
        new File([copy], `import-${token}.xlsx`, {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
      );
      form.set("headerRow", "1");
      form.set("reference", "A");
      form.set("customer", "B");
      form.set("volume", "C");
      form.set("orderedAt", "D");
      return form;
    };

    await login("operator-a");
    await expect(stageWorkbook(makeImportForm())).rejects.toThrow(
      "permission_denied",
    );
    await login();
    const staged = await stageWorkbook(makeImportForm());
    expect(staged.ok).toBe(true);

    const stagedRows = await admin
      .from("import_rows")
      .select("id,row_hash")
      .eq("company_id", A)
      .contains("mapped", { reference: ref });
    expect(stagedRows.data).toHaveLength(1);
    const stagedRow = stagedRows.data![0];

    await login("operator-a");
    await expect(
      promoteImport(stagedRow.id, stagedRow.row_hash),
    ).rejects.toThrow("permission_denied");
    const ordersBefore = await admin
      .from("orders")
      .select("id")
      .eq("company_id", A)
      .eq("legacy_folio_raw", ref);
    expect(ordersBefore.data).toEqual([]);

    await login();
    const promoted = await promoteImport(stagedRow.id, stagedRow.row_hash);
    expect(promoted.ok).toBe(true);

    const createdQuote = await submitCommand({
      kind: "quote",
      input,
    });
    expect(createdQuote.ok).toBe(true);

    await login("unassigned");
    await expect(
      exportQuoteRoute(
        new Request(
          `http://127.0.0.1:3100/panel/cotizaciones/${createdQuote.id}/exportar/${createdQuote.revision_id}`,
        ),
        {
          params: Promise.resolve({
            id: createdQuote.id!,
            revision: createdQuote.revision_id!,
          }),
        },
      ),
    ).rejects.toThrow(/NEXT_REDIRECT/);

    await login();
    await expect(
      exportQuoteRoute(
        new Request(
          `http://127.0.0.1:3100/panel/cotizaciones/${createdQuote.id}/exportar/00000000-0000-4000-8000-000000000000`,
        ),
        {
          params: Promise.resolve({
            id: createdQuote.id!,
            revision: "00000000-0000-4000-8000-000000000000",
          }),
        },
      ),
    ).rejects.toThrow("not_found");

    const exportedPdf = await exportQuoteRoute(
      new Request(
        `http://127.0.0.1:3100/panel/cotizaciones/${createdQuote.id}/exportar/${createdQuote.revision_id}`,
      ),
      {
        params: Promise.resolve({
          id: createdQuote.id!,
          revision: createdQuote.revision_id!,
        }),
      },
    );
    expect(exportedPdf.status).toBe(200);
    expect(exportedPdf.headers.get("Content-Type")).toBe("application/pdf");
    expect(
      Buffer.from(await exportedPdf.arrayBuffer()).subarray(0, 4).toString(),
    ).toBe("%PDF");
  }, 30000);
});
