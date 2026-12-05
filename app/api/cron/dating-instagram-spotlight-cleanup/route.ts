import { ensureCronAuthorized } from "@/lib/cron-auth";
import { createAdminClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const authError = ensureCronAuthorized(request);
  if (authError) return authError;

  try {
    const { data, error } = await createAdminClient().rpc("purge_dating_instagram_spotlight");
    if (error?.code === "PGRST202" || error?.code === "42883") {
      // The feature is intentionally safe to deploy before the separate SQL.
      if (process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED !== "1") {
        return Response.json({ ok: true, skipped: true });
      }
    }
    if (!error) return Response.json({ ok: true, processed: data });
    console.error("[instagram-spotlight cleanup] database error", error.code);
  } catch {
    console.error("[instagram-spotlight cleanup] unexpected failure");
  }
  return Response.json({ ok: false }, { status: 500 });
}
