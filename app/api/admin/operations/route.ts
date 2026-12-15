import { NextResponse } from "next/server";
import { requireAdminRoute } from "@/lib/admin-route";
import type { AdminOperationCounts } from "@/lib/admin-operations";
import { CONTACT_REVIEW_LIMIT, reviewContactPayments } from "@/lib/admin-contact-payment-review";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization" };
const DAY = 86_400_000;
type Admin = Extract<Awaited<ReturnType<typeof requireAdminRoute>>, { ok: true }>["admin"];

type CountResult = PromiseLike<{ count: number | null; error: unknown }>;
async function safeCount(query: CountResult) {
  try {
    const { count, error } = await query;
    return !error && Number.isSafeInteger(count) && count! >= 0 ? count : null;
  } catch {
    return null;
  }
}

async function countPaymentReview(admin: Admin, from: string, now: number) {
  try {
    const { data, error } = await admin.from("toss_test_payment_orders")
      .select("user_id,product_ref_id,match_hint:product_meta->>matchId,toss_order_id,approved_at,amount")
      .eq("product_type", "one_on_one_contact_exchange").eq("status", "paid")
      .gte("approved_at", from).order("approved_at", { ascending: false }).order("id", { ascending: false })
      .limit(CONTACT_REVIEW_LIMIT + 1).abortSignal(AbortSignal.timeout(4_000));
    if (error || !data) return null;
    return (await reviewContactPayments(admin, data, now))?.count ?? null;
  } catch {
    return null;
  }
}

export async function GET() {
  const auth = await requireAdminRoute();
  if (!auth.ok) {
    return NextResponse.json({ error: "관리자 로그인이 필요해요." }, { status: auth.response.status, headers });
  }
  const { admin } = auth;
  const now = Date.now();
  const dayAgo = new Date(now - DAY).toISOString();
  const fortnightAgo = new Date(now - 14 * DAY).toISOString();
  const [paymentReview, agedCheckout, checkoutHelp, vouchers, profileReview, datingReports, support] = await Promise.all([
    countPaymentReview(admin, fortnightAgo, now),
    safeCount(admin.from("toss_test_payment_orders").select("id", { count: "exact", head: true })
      .eq("product_type", "one_on_one_contact_exchange").eq("status", "ready")
      .gte("created_at", fortnightAgo).lt("created_at", dayAgo).abortSignal(AbortSignal.timeout(4_000))),
    safeCount(admin.from("contact_care_checkout_support").select("id", { count: "exact", head: true })
      .is("resolved_at", null).abortSignal(AbortSignal.timeout(4_000))),
    safeCount(admin.from("contact_care_claims").select("id", { count: "exact", head: true })
      .in("status", ["pending", "needs_info"]).abortSignal(AbortSignal.timeout(4_000))),
    safeCount(admin.from("dating_profile_review_jobs").select("card_id", { count: "exact", head: true })
      .eq("resolution", "open").or("state.eq.failed,and(state.eq.complete,result->>suspicionLevel.neq.clear)")
      .abortSignal(AbortSignal.timeout(4_000))),
    safeCount(admin.from("dating_user_reports").select("id", { count: "exact", head: true })
      .eq("status", "open").abortSignal(AbortSignal.timeout(4_000))),
    safeCount(admin.from("support_inquiries").select("id", { count: "exact", head: true })
      .eq("status", "open").abortSignal(AbortSignal.timeout(4_000))),
  ]);
  const counts: AdminOperationCounts = { paymentReview, agedCheckout, checkoutHelp, vouchers, profileReview, datingReports, support };
  return NextResponse.json({ counts, checkedAt: new Date(now).toISOString() }, { headers });
}
