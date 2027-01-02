import { randomUUID } from "node:crypto";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { canRedeem, metaRegistrationClaim, clearRegistrationGrant } from "@/lib/meta-registration-server";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const headers = { "Cache-Control": "private, no-store", Vary: "Cookie", "Referrer-Policy": "no-referrer" };
  const skip = () => new Response(null, { status: 204, headers });
  try {
    if (!canRedeem(req) || (req.body && !(await req.body.getReader().read()).done)) return skip();
    const { user, authMode } = await getRequestAuthContext(req);
    if (!user || authMode !== "cookie") return skip();
    const args = metaRegistrationClaim(req, user);
    if (!args) return skip();
    const { data, error } = await createAdminClient({ signal: AbortSignal.timeout(3000) })
      .rpc("gym_meta_registration_claim_v1", args);
    if (error || data !== true) return skip();
    // Mint a fresh, unrelated event id. Never forward a database key or the receipt.
    const res = Response.json({ eventId: randomUUID() }, { headers });
    clearRegistrationGrant(res);
    return res;
  } catch { return skip(); }
}
