import type { TossConfirmPaymentResponse } from "@/lib/toss-payments";

// Vercel preview builds also use NODE_ENV=production.
const production = () => process.env.VERCEL_ENV
  ? process.env.VERCEL_ENV === "production"
  : process.env.NODE_ENV === "production";

export function sajuKeyMatchesEnvironment() {
  // Keep the same key precedence as toss-payments, but never fall back to
  // TOSS_TEST_SECRET_KEY on the live site, even when the sale switch is on.
  const key = process.env.TOSS_SECRET_KEY;
  return production()
    ? /^live_sk_\S+$/.test(key ?? "")
    : /^test_sk_\S+$/.test(key ?? process.env.TOSS_TEST_SECRET_KEY ?? "");
}

export function sajuReturnOrigin(site: string): string | null {
  try {
    const { origin, protocol } = new URL(site);
    if (protocol !== "https:" || (site !== origin && site !== origin + "/")) return null;
    if (production() && origin !== "https://helchang.com") return null;
    return origin;
  } catch { return null; }
}

type RefundOrder = {
  toss_order_id: string;
  payment_key: string | null;
  amount: number;
  raw_response: Record<string, unknown> | null;
};

// A full cancellation removes the private reading in the same DB transaction.
// Never infer that state from the admin's request or an incomplete response.
export function confirmedSajuRefundTotal(
  order: RefundOrder,
  payment: TossConfirmPaymentResponse & { balanceAmount?: number },
): number | null {
  if (!payment || !order.payment_key || payment.paymentKey !== order.payment_key ||
      payment.orderId !== order.toss_order_id || payment.totalAmount !== order.amount ||
      !Array.isArray(payment.cancels) || !payment.cancels.length) return null;
  let total = 0;
  const seen = new Set<string>();
  for (const item of payment.cancels) {
    const value = item?.cancelAmount;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) return null;
    if ("cancelStatus" in item && item.cancelStatus !== "DONE") return null;
    if (item.transactionKey) {
      if (seen.has(item.transactionKey)) return null;
      seen.add(item.transactionKey);
    }
    total += value;
  }
  if (total > order.amount || (payment.balanceAmount !== undefined && payment.balanceAmount !== order.amount - total)) return null;
  if (payment.status !== (total === order.amount ? "CANCELED" : "PARTIAL_CANCELED")) return null;
  const prior = order.raw_response?.admin_refund;
  if (prior && typeof prior === "object" && "canceledTotal" in prior) {
    // A replayed idempotency response is not a new partial refund.
    if (typeof prior.canceledTotal !== "number" || total <= prior.canceledTotal) return null;
  }
  return total;
}
