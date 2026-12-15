import type { SupabaseClient } from "@supabase/supabase-js";

const DAY = 86_400_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const CONTACT_REVIEW_LIMIT = 400;

type PaidOrder = {
  product_ref_id: string | null;
  match_hint: unknown;
  user_id: string;
  toss_order_id: string;
  approved_at: string;
  amount: number;
};

export type ContactPaymentReviewRow = {
  orderNumber: string;
  approvedAt: string;
  amount: number;
  reason: "closed" | "pending";
};

// Only the admin payment center receives the list. Operations exposes the
// distinct matching count, never order numbers, identities or contact details.
export async function reviewContactPayments(admin: SupabaseClient, paidOrders: PaidOrder[], now: number) {
  try {
    if (paidOrders.length > CONTACT_REVIEW_LIMIT) return null;
    const orders = new Map<string, PaidOrder[]>();
    for (const row of paidOrders) {
      const at = Date.parse(row.approved_at);
      if (!Number.isFinite(at) || at < now - 14 * DAY || at > now) continue;
      const hint = typeof row.match_hint === "string" && UUID.test(row.match_hint) ? row.match_hint.toLowerCase() : null;
      const ref = row.product_ref_id && UUID.test(row.product_ref_id) ? row.product_ref_id.toLowerCase() : null;
      const id = ref ?? hint;
      if (!id || (ref && hint && ref !== hint) || !UUID.test(row.user_id)) continue;
      const rows = orders.get(id) ?? [];
      rows.push(row);
      orders.set(id, rows);
    }
    if (!orders.size && paidOrders.length) return null;
    const ids = [...orders.keys()];
    const groups = Array.from({ length: Math.ceil(ids.length / 50) }, (_, i) => ids.slice(i * 50, i * 50 + 50));
    const matches = await Promise.all(groups.map(group => admin.from("dating_1on1_match_proposals")
      .select("id,source_user_id,candidate_user_id,state,contact_exchange_status,contact_exchange_paid_at,contact_exchange_approved_at")
      .in("id", group).abortSignal(AbortSignal.timeout(4_000))));
    if (matches.some(result => result.error || !result.data)) return null;

    const items: ContactPaymentReviewRow[] = [];
    let count = 0;
    for (const match of matches.flatMap(result => result.data ?? [])) {
      // A normal cancellation after delivery retains its exchange stamps.
      // Missing fields are not proof of a missing exchange.
      const closed = match.state === "admin_canceled" && match.contact_exchange_status === "canceled" &&
        match.contact_exchange_paid_at === null && match.contact_exchange_approved_at === null;
      const pending = ["candidate_accepted", "mutual_accepted"].includes(match.state) &&
        ["none", "awaiting_applicant_payment", "payment_pending_admin"].includes(match.contact_exchange_status);
      if (!closed && !pending) continue;
      const relevant = (orders.get(match.id) ?? []).filter(row =>
        (row.user_id === match.source_user_id || row.user_id === match.candidate_user_id) &&
        (closed || Date.parse(row.approved_at) >= now - 7 * DAY));
      if (!relevant.length) continue;
      count++;
      for (const row of relevant) {
        items.push({ orderNumber: row.toss_order_id, approvedAt: row.approved_at, amount: row.amount, reason: closed ? "closed" : "pending" });
      }
    }
    items.sort((a, b) => Date.parse(b.approvedAt) - Date.parse(a.approvedAt));
    return { count, items };
  } catch {
    return null;
  }
}
