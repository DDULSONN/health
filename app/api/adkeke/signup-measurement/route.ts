import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { handleSignupMeasurement } from "@/lib/signup-measurement";

export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  return handleSignupMeasurement(req, {
    enabled: process.env.VERCEL_ENV === "production",
    getSession: getRequestAuthContext,
    async decide(member, decision) {
      const admin = createAdminClient({ signal: AbortSignal.timeout(3000) });
      const { data, error } = await admin.rpc("gym_signup_measure_pref_v1", { member, decision });
      if (error) throw Error("unavailable");
      return data;
    },
  });
}
export const POST = GET;
