import { ensureCronAuthorized } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/server";
import { errorResponse, eventRpc, fail, json } from "@/lib/socks-server";

export async function GET(req: Request) {
  if (!process.env.CRON_SECRET?.trim() || ensureCronAuthorized(req)) return fail(401, "인증이 필요합니다.");
  if (Date.now() < Date.parse("2027-02-01T00:00:00+09:00")) return json({ ok: true, skipped: true });
  try {
    // Cleanup must still run if the banner is disabled or the encryption key is gone.
    await eventRpc(createAdminClient(), null, "cleanup");
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
