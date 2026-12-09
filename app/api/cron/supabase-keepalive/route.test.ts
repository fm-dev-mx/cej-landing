// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const select = vi.fn();
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  panelConfigured: () => true,
  createAdminClient: () => ({ from: () => ({ select }) }),
}));

import { GET } from "./route";

const call = (auth?: string) =>
  GET(
    new Request("https://example.test/api/cron/supabase-keepalive", {
      headers: auth ? { authorization: auth } : {},
    }),
  );

describe("supabase keepalive cron", () => {
  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "s3cret");
    select.mockReset().mockResolvedValue({ error: null });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("fails closed when CRON_SECRET is missing", async () => {
    vi.stubEnv("CRON_SECRET", "");
    const res = await call("Bearer ");
    expect(res.status).toBe(503);
    expect(select).not.toHaveBeenCalled();
  });

  it("rejects a missing or wrong bearer token", async () => {
    expect((await call()).status).toBe(401);
    expect((await call("Bearer nope")).status).toBe(401);
    expect(select).not.toHaveBeenCalled();
  });

  it("runs one head-only read with the right token", async () => {
    const res = await call("Bearer s3cret");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(select).toHaveBeenCalledWith("id", { count: "exact", head: true });
  });

  it("reports a failed query as 502", async () => {
    select.mockResolvedValue({ error: { code: "PGRST000" } });
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call("Bearer s3cret")).status).toBe(502);
  });
});
