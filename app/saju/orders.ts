import type { SajuEntry, SajuReport } from "@/lib/saju/types";
import type { SajuAIState } from "@/lib/saju/ai-types";

export type History = {
  enabled: boolean;
  browserRestricted?: boolean;
  authenticated: boolean;
  orders: {orderId: string; approvedAt: string}[];
};
export type PaidOrder = { report: SajuReport; ai?: SajuAIState };
export class OrderAccessError extends Error {}
type Payment = { orderId: string; alreadyPaid: boolean; checkoutUrl: string | null };

async function request<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/saju/" + url, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    signal,
  });
  const data = await res.json();
  if (res.status === 401 || res.status === 404) throw new OrderAccessError(data.message || "결제 내역을 다시 확인해 주세요.");
  if (!res.ok) throw new Error(data.message || "정보를 불러오지 못했어요.");
  return data;
}

export const listOrders = (signal: AbortSignal) => request<History>("orders", undefined, signal);
export const readOrder = (id: string, signal: AbortSignal) =>
  request<PaidOrder>("orders?orderId=" + encodeURIComponent(id), undefined, signal);
export const requestInterpretation = (orderId: string, signal: AbortSignal) =>
  request<{ ai: SajuAIState }>("interpretation", { orderId, consent: true }, signal);

export async function pay(input: SajuEntry) {
  const { orderId, alreadyPaid, checkoutUrl } = await request<Payment>("orders", { input });
  if (alreadyPaid) {
    window.location.assign("/saju?orderId=" + encodeURIComponent(orderId));
    return;
  }
  const url = new URL(checkoutUrl ?? "");
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
    !(url.hostname === "tosspayments.com" || url.hostname.endsWith(".tosspayments.com"))) {
    throw new Error("결제창 주소를 확인할 수 없어요.");
  }
  window.location.assign(url.href);
}
