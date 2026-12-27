import { ensureCronAuthorized } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

// Keep expiring existing opt-in records even if new measurement is disabled.
// The database serializes retries and permits a single sweep per Seoul day.
export async function GET(request: Request) {
  const response = (status: number) => Response.json({ ok: status === 200 }, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (!process.env.CRON_SECRET?.trim() || ensureCronAuthorized(request)) return response(401);
  try {
    const { data, error } = await createAdminClient({ signal: AbortSignal.timeout(7000) })
      .rpc("adkeke_maintenance_v1", { action: "daily" });
    if (!error && data?.current === true && data.overdue === 0 && data.invalidConsent === 0)
      return response(200);
  } catch { /* Leave a failure signal for the scheduler without returning DB details. */ }
  return response(503);
}
