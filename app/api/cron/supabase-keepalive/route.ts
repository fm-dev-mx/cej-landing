import { timingSafeEqual } from "node:crypto";
import { createAdminClient, panelConfigured } from "@/lib/supabase/server";

export const runtime = "nodejs";

// The free Supabase plan pauses a project after a week without activity, and a paused
// project silently drops web leads. A Vercel Schedule calls this route daily (vercel.json)
// with `Authorization: Bearer <CRON_SECRET>`; it runs one cheap read to keep it awake.
function authorized(header: string | null): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !header) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(header);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(request: Request) {
  const noStore = { "Cache-Control": "no-store" };
  if (!process.env.CRON_SECRET)
    return Response.json({ ok: false, error: "cron_not_configured" }, { status: 503, headers: noStore });
  if (!authorized(request.headers.get("authorization")))
    return Response.json({ ok: false }, { status: 401, headers: noStore });
  if (!panelConfigured())
    return Response.json({ ok: false, error: "supabase_not_configured" }, { status: 503, headers: noStore });
  const { error } = await createAdminClient()
    .from("leads")
    .select("id", { count: "exact", head: true });
  if (error) {
    console.error("supabase-keepalive: query failed", error.code);
    return Response.json({ ok: false, error: "query_failed" }, { status: 502, headers: noStore });
  }
  return Response.json({ ok: true }, { headers: noStore });
}
