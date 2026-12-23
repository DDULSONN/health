import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CONTACT_CARE_UUID } from "@/lib/contact-care";
import { LEGACY_ONE_ON_ONE_CONTACT_PRICE_KRW, ONE_ON_ONE_CONTACT_PRICE_KRW } from "@/lib/dating-contact-price";
import { getTossPaymentByOrderId } from "@/lib/toss-payments";

export type CareCheckoutStatus = "cleared" | "in_progress" | "unverified";

export function describeCareCheckout(checkoutStatus: CareCheckoutStatus, supportEligible = false) {
  return { checkoutCleared: checkoutStatus === "cleared", checkoutStatus, supportEligible };
}

// Called after CARE_CHECKOUT, or by a participant with an unused voucher asking
// to recheck that checkout. A status check never invokes the redemption RPC.
// Never infer expiry from elapsed time, cancel a provider payment, or grant a
// voucher here. The unchanged RPC rechecks every condition under its row locks.
export async function reconcileExpiredCareCheckout(
  admin: SupabaseClient, matchId: string, participants: string[], viewer: string, switchToken?: string,
) {
  if (!CONTACT_CARE_UUID.test(matchId) || participants.length !== 2 || !participants.includes(viewer) ||
    new Set(participants).size !== 2 || participants.some(id => !CONTACT_CARE_UUID.test(id))) return describeCareCheckout("unverified");
  const history = await admin.from("toss_test_payment_orders")
    .select("id,user_id,toss_order_id,amount,status,payment_key,approved_at,canceled_at,cancel_amount,product_meta")
    .eq("product_type", "one_on_one_contact_exchange").eq("product_ref_id", matchId)
    .or("status.eq.ready,status.eq.paid,payment_key.not.is.null,approved_at.not.is.null")
    .order("created_at", { ascending: false }).limit(9);
  if (history.error) {
    console.error("[contact-care-checkout] history unavailable", history.error.code ?? "unknown");
    return describeCareCheckout("unverified");
  }
  const rows = history.data ?? [];
  if (!rows.length) return describeCareCheckout("cleared");
  const unverified = describeCareCheckout("unverified", true);
  // Bound provider traffic. Paid/refunded/ambiguous histories need manual review.
  if (rows.length > 8 || rows.some(row => row.status !== "ready" || row.payment_key != null ||
    row.approved_at != null || row.canceled_at != null || (row.cancel_amount != null && row.cancel_amount !== 0) ||
    !participants.includes(row.user_id) || !CONTACT_CARE_UUID.test(row.id) ||
    typeof row.toss_order_id !== "string" || !/^[a-zA-Z0-9_-]{6,64}$/.test(row.toss_order_id) ||
    !Number.isSafeInteger(row.amount) || row.amount <= 0)) return unverified;

  let payments;
  try {
    payments = await Promise.all(rows.map(row => getTossPaymentByOrderId(row.toss_order_id)));
  } catch {
    // Includes timeout, 404, credentials and provider outages. None prove expiry.
    return unverified;
  }
  if (payments.some((payment, i) => !payment || payment.orderId !== rows[i].toss_order_id ||
    payment.totalAmount !== rows[i].amount ||
    !["EXPIRED", "ABORTED", "READY", "IN_PROGRESS", "WAITING_FOR_DEPOSIT"].includes(payment.status ?? "") ||
    payment.approvedAt != null || (payment.cancels != null &&
      (!Array.isArray(payment.cancels) || payment.cancels.length > 0)))) return unverified;
  const active = rows.filter((_, i) => !["EXPIRED", "ABORTED"].includes(payments[i].status ?? ""));
  const own = active[0];
  if (own) {
    const pending = describeCareCheckout("in_progress", true);
    // Never retire another payer's window, authenticated payments, a private
    // contact choice, discounted reservations, or an order claimed by confirm.
    const meta = own.product_meta;
    if (active.length !== 1 || own.user_id !== viewer || payments[rows.indexOf(own)].status !== "READY" ||
      ![ONE_ON_ONE_CONTACT_PRICE_KRW, LEGACY_ONE_ON_ONE_CONTACT_PRICE_KRW].includes(own.amount) ||
      meta?.matchId !== matchId || meta.payerContact != null || meta.contactIntroOfferId != null ||
      meta.contactConfirmStartedAt != null) return pending;
    // Bind a second explicit confirmation to this exact checkout, without
    // returning any internal or provider order identifiers to the panel.
    const token = createHash("sha256").update([viewer, matchId, own.id, own.toss_order_id, own.amount].join(":")).digest("hex");
    if (switchToken !== token) return { ...pending, switchToken: token };
  }

  // Clear terminal rows first. A failed terminal comparison must not abandon
  // the user's live window. The voucher RPC checks for new rows under lock.
  for (const row of own ? [...rows.filter(r => r !== own), own] : rows) {
    // Compare-and-set: never overwrite an approval or a concurrent state change.
    // This only retires a local checkout; it is NOT a payment cancellation/refund.
    let update = admin.from("toss_test_payment_orders")
      .update({ status: "canceled", updated_at: new Date().toISOString() })
      .eq("id", row.id).eq("toss_order_id", row.toss_order_id).eq("user_id", row.user_id)
      .eq("product_type", "one_on_one_contact_exchange").eq("product_ref_id", matchId)
      .eq("amount", row.amount).eq("status", "ready").is("payment_key", null)
      .is("approved_at", null).is("canceled_at", null)
      .or("cancel_amount.is.null,cancel_amount.eq.0");
    if (row === own) {
      update = update.is("product_meta->>contactConfirmStartedAt", null)
        .is("product_meta->>payerContact", null).is("product_meta->>contactIntroOfferId", null)
        .eq("product_meta->>matchId", matchId);
    }
    const retired = await update.select("id").maybeSingle();
    if (retired.error) console.error("[contact-care-checkout] status update unavailable", retired.error.code ?? "unknown");
    if (retired.error || !retired.data) return unverified;
  }
  return describeCareCheckout("cleared");
}
