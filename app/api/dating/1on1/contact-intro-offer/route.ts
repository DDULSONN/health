import { NextResponse } from "next/server";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { isContactIntroId } from "@/lib/contact-intro-offer";
import { readContactIntroOffer } from "@/lib/contact-intro-offer-server";
import { privateContactEnabled } from "@/lib/dating-private-contact-server";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization" };
// Optional guidance only. Neither the quote nor eligibility depends on this lookup.
async function needsPurchaseGuide(admin: ReturnType<typeof createAdminClient>, userId: string) {
  try {
    const { data, error } = await admin.from("toss_test_payment_orders").select("id")
      .eq("user_id", userId).eq("status", "paid").not("approved_at", "is", null)
      .limit(1).abortSignal(AbortSignal.timeout(900));
    return !error && Array.isArray(data) && data.length === 0;
  } catch { return false; }
}
export async function GET(request: Request) {
  const matchId = new URL(request.url).searchParams.get("matchId");
  if (!isContactIntroId(matchId)) return NextResponse.json({ offer: null }, { status: 400, headers });
  try {
    const { user } = await getRequestAuthContext(request);
    if (!user || user.deleted_at) return NextResponse.json({ offer: null }, { status: 401, headers });
    const admin = createAdminClient();
    const [offer, showPurchaseGuide] = await Promise.all([
      readContactIntroOffer(admin, user.id, matchId),
      needsPurchaseGuide(admin, user.id),
    ]);
    return NextResponse.json({ offer, showPurchaseGuide, instagramContactAvailable: privateContactEnabled() && !offer }, { headers });
  } catch {
    return NextResponse.json({ offer: null }, { status: 503, headers });
  }
}
