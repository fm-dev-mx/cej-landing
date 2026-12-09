import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.restoreAllMocks();
});

const lead = {
  name: "Juan Pérez",
  phone: "6561234567",
  quote: {},
  privacy_accepted: true as const,
};

describe("submitLead honeypot", () => {
  async function load() {
    const from = vi.fn();
    const rpc = vi.fn();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key");
    vi.doMock("@supabase/supabase-js", () => ({
      createClient: () => ({ from, rpc }),
    }));
    const { submitLead } = await import("@/app/actions/submitLead");
    return { submitLead, from, rpc };
  }

  it("silently succeeds without touching Supabase when website is filled", async () => {
    const { submitLead, from, rpc } = await load();
    const result = await submitLead({ ...lead, website: "http://spam.test" });
    expect(result).toEqual({ success: true });
    expect(from).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("proceeds to persistence when website is empty", async () => {
    const { submitLead, from } = await load();
    from.mockImplementation(() => {
      throw new Error("reached");
    });
    const result = await submitLead({ ...lead, website: "" });
    expect(from).toHaveBeenCalled();
    expect(result.success).toBe(false);
  });
});

describe("config/env fail-closed", () => {
  it("throws in production when variables are invalid", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not-a-url");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(import("@/config/env")).rejects.toThrow(
      /Invalid environment variables/,
    );
  });

  it("throws in production when Supabase variables are missing", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    vi.stubGlobal("window", undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(import("@/config/env")).rejects.toThrow(
      /Missing required environment variables/,
    );
  });

  it("does not throw outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "not-a-url");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(import("@/config/env")).resolves.toBeDefined();
  });
});

describe("next.config headers", () => {
  it("serves security headers on every path", async () => {
    const { default: config } = await import("../next.config");
    const rules = await config.headers!();
    expect(rules[0].source).toBe("/:path*");
    const keys = rules[0].headers.map((h) => h.key);
    expect(keys).toEqual(
      expect.arrayContaining([
        "X-Content-Type-Options",
        "X-Frame-Options",
        "Referrer-Policy",
        "Permissions-Policy",
        "Strict-Transport-Security",
        "Content-Security-Policy-Report-Only",
      ]),
    );
    const csp = rules[0].headers.find((h) => h.key === "Content-Security-Policy-Report-Only")?.value;
    expect(csp).toContain(
      "frame-src 'self' https://www.google.com https://www.facebook.com",
    );
  });
});
