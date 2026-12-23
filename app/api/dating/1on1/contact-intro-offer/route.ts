import { NextResponse } from "next/server";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { isContactIntroId } from "@/lib/contact-intro-offer";
import { readContactIntroOffer } from "@/lib/contact-intro-offer-server";
import { privateContactEnabled } from "@/lib/dating-private-contact-server";
import { CONTACT_CARE_HREF } from "@/lib/contact-care-notice";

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

// A hint for this viewer, never an authorization to spend or disclose contacts.
// The destination validates the exact match and balance again before use.
async function voucherLink(admin: ReturnType<typeof createAdminClient>, userId: string, matchId: string) {
  const href = CONTACT_CARE_HREF.replace("#contact-care", `&careMatch=${encodeURIComponent(matchId)}#contact-care`);
  try {
    const signal = AbortSignal.timeout(1200);
    const [manual, claim] = await Promise.all([
      admin.from("contact_care_manual_vouchers").select("id").eq("user_id", userId)
        .is("used_at", null).is("revoked_at", null).limit(1).abortSignal(signal),
      admin.from("contact_care_claims").select("id").eq("user_id", userId).eq("status", "approved")
        .is("used_at", null).neq("match_id", matchId).limit(1).abortSignal(signal),
    ]);
    if ([manual, claim].some(result => !result.error && result.data?.length)) return { href, held: true };
    if (!manual.error && !claim.error) return null;
  } catch { /* Optional benefit lookups must not hide the quote or privacy choices. */ }
  return { href, held: false };
}

export async function GET(request: Request) {
  const matchId = new URL(request.url).searchParams.get("matchId");
  if (!isContactIntroId(matchId)) return NextResponse.json({ offer: null }, { status: 400, headers });
  try {
    const { user } = await getRequestAuthContext(request);
    if (!user || user.deleted_at) return NextResponse.json({ offer: null }, { status: 401, headers });
    const admin = createAdminClient();
    const [offer, showPurchaseGuide, voucher] = await Promise.all([
      readContactIntroOffer(admin, user.id, matchId),
      needsPurchaseGuide(admin, user.id),
      voucherLink(admin, user.id, matchId),
    ]);
    return NextResponse.json({ offer, showPurchaseGuide, voucher, instagramContactAvailable: privateContactEnabled() && !offer }, { headers });
  } catch {
    return NextResponse.json({ offer: null }, { status: 503, headers });
  }
}
