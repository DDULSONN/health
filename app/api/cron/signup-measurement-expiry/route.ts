import { ensureCronAuthorized } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const reply = (status: number) => Response.json({ ok: status === 200 }, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
  if (process.env.VERCEL_ENV !== "production" || !process.env.CRON_SECRET?.trim() || ensureCronAuthorized(request)) return reply(401);
  try {
    const { data, error } = await createAdminClient({ signal: AbortSignal.timeout(5000) })
      .rpc("gym_signup_measure_expire_v1");
    if (!error && data === true) return reply(200);
  } catch { /* Return only a health signal. */ }
  return reply(503);
}
