import type { SajuEntry, SajuPreview, SajuReport } from "@/lib/saju/types";

export type History = { enabled: boolean; authenticated: boolean; orders: {orderId: string; approvedAt: string}[] };
export type Preview = { preview: SajuPreview; solarDate: string };
type Payment = { orderId: string; alreadyPaid: boolean; checkoutUrl: string | null };

async function request<T>(url: string, body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/saju/" + url, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
    signal,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.message || "정보를 불러오지 못했어요.");
  return data;
}

export const listOrders = (signal: AbortSignal) => request<History>("orders", undefined, signal);
export const showPreview = (entry: SajuEntry) => request<Preview>("preview", entry);
export const readOrder = (id: string, signal: AbortSignal) =>
  request<{report: SajuReport}>("orders?orderId=" + encodeURIComponent(id), undefined, signal);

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
