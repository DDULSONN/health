import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { measurementPreference } from "@/lib/adkeke/kit/gymtool-permission.mjs";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  return measurementPreference(req, {
    auth: getRequestAuthContext, createAdmin: createAdminClient,
    enabled: process.env.ADKEKE_OUTCOMES_ENABLED === "1",
  });
}
export const POST = GET;
