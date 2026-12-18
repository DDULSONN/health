import { createHmac } from "node:crypto";
import { getPaymentConfirmationFailureCode } from "@/lib/payment-confirmation-diagnostics";
import type { SajuInput } from "@/lib/saju/types";
import { buildSajuReport } from "@/lib/saju/report";
import { sajuVisible } from "@/lib/saju/visibility";
import { sajuKeyMatchesEnvironment, sajuReturnOrigin } from "@/lib/saju/payment-guard";
import type { createAdminClient } from "@/lib/supabase/server";
import { createTossPayment, getTossCheckoutOptions, getTossPaymentByOrderId, isTossConfigured } from "@/lib/toss-payments";

type Admin = ReturnType<typeof createAdminClient>;
const amount = 1_000;
const product = "saju_report";
const terminal = new Set(["ABORTED", "EXPIRED", "CANCELED"]);
export const sajuOrderPattern = /^[a-f0-9]{32}$/;

export class SajuCheckoutError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export function sajuSales() {
  if (!sajuVisible) return null;
  const key = process.env.SAJU_FINGERPRINT_KEY?.trim();
  const site = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  if (process.env.SAJU_CHECKOUT_ENABLED !== "true" || !isTossConfigured() || !sajuKeyMatchesEnvironment() ||
      !key || key.length < 32 || !site) return null;
  const origin = sajuReturnOrigin(site);
  return origin ? { key, origin } : null;
}

function unresolved(): never {
  throw new SajuCheckoutError(503, "결제 상태를 확인하지 못했어요. 이미 출금됐다면 다시 결제하지 말고 잠시 후 내 풀이를 확인해 주세요.");
}

function checkout(orderId: string, candidate: unknown) {
  if (typeof candidate !== "string") unresolved();
  const url = new URL(candidate);
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    !(url.hostname === "tosspayments.com" || url.hostname.endsWith(".tosspayments.com"))) unresolved();
  return { orderId, checkoutUrl: url.href, alreadyPaid: false };
}

function paid(orderId: string) {
  return { orderId, checkoutUrl: null, alreadyPaid: true };
}

// Only use provider-fetched evidence, not a browser's cancellation/approval
// callback. Changing a ready order to paid runs the same SQL guard as confirm.
async function recover(admin: Admin, userId: string, orderId: string) {
  const payment = await getTossPaymentByOrderId(orderId).catch(error => {
    if (getPaymentConfirmationFailureCode(error) === "NOT_FOUND_PAYMENT") return null;
    unresolved();
  });
  if (!payment) return null;
  if (payment.orderId !== orderId || payment.totalAmount !== amount) unresolved();
  if (payment.status === "READY" || payment.status === "IN_PROGRESS") return checkout(orderId, payment.checkout?.url);
  const approved = payment.status === "DONE";
  if (approved) {
    if (!payment.paymentKey || !payment.approvedAt || !Number.isFinite(Date.parse(payment.approvedAt))) unresolved();
  } else if (!terminal.has(payment.status ?? "")) unresolved();

  const change = approved
    ? { status: "paid", payment_key: payment.paymentKey, approved_at: payment.approvedAt, raw_response: payment }
    : { status: "canceled" };
  const result = await admin.from("toss_test_payment_orders")
    .update({ ...change, updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("product_type", product).eq("amount", amount)
    .eq("toss_order_id", orderId).eq("status", "ready").select("id").maybeSingle();
  if (result.error || !result.data?.id) unresolved();
  return approved ? paid(orderId) : "closed";
}

export async function createSajuCheckout(admin: Admin, userId: string, input: SajuInput) {
  const sale = sajuSales();
  if (!sale) throw new SajuCheckoutError(503, "현재는 사주 결제를 이용할 수 없어요.");
  const fingerprint = createHmac("sha256", sale.key)
    .update(JSON.stringify([userId, input.date, input.time])).digest("hex");
  const report = buildSajuReport(input);
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await admin.rpc("reserve_saju_order", {
      p_user_id: userId, p_fingerprint: fingerprint, p_report: report,
    });
    if (error || !data) unresolved();
    if (data.status === "limited") throw new SajuCheckoutError(429, "잠시 후 다시 시도해 주세요.");
    const orderId: unknown = data.orderId;
    if (typeof orderId !== "string" || !sajuOrderPattern.test(orderId) || typeof data.reused !== "boolean") unresolved();
    if (data.status === "paid") return paid(orderId);
    if (data.status !== "ready") unresolved();
    if (data.reused) {
      const existing = await recover(admin, userId, orderId);
      if (existing === "closed") continue;
      if (existing) return existing;
    }
    // Two simultaneous requests (including provider NOT_FOUND during creation)
    // share one order ID and one provider idempotency key.
    const payment = await createTossPayment({
      method: "CARD", amount, orderId, orderName: "짐툴 연애·결혼 사주",
      successUrl: sale.origin + "/payments/success?productType=" + product,
      failUrl: sale.origin + "/payments/fail?productType=" + product + "&failedOrderId=" + orderId,
      ...getTossCheckoutOptions(),
    }, { idempotencyKey: "saju:" + orderId }).catch(unresolved);
    return checkout(orderId, payment.checkout?.url);
  }
  unresolved();
}
