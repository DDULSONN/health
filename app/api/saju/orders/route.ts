import { NextResponse } from "next/server";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { publicAIState } from "@/lib/saju/ai-state";
import { createSajuCheckout, SajuCheckoutError, sajuOrderPattern, sajuSales } from "@/lib/saju/checkout";
import { parseSajuInput } from "@/lib/saju/input";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";

function json(status: number, payload: Record<string, unknown>) {
  return NextResponse.json({ ok: status === 200, ...payload }, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
}

function unavailable() {
  return json(503, { message: "사주 주문을 확인하지 못했어요. 잠시 후 다시 확인해 주세요." });
}

// This web checkout is not a store SKU. Match the app's package and common
// embedded browsers as a presentation guard; authentication still runs on
// every request. Existing purchases stay readable regardless of sales channel.
function webSalesStatus(request: Request, authMode: string) {
  if (!sajuSales()) return { enabled: false };
  const ua = request.headers.get("user-agent") ?? "";
  const packageName = request.headers.get("x-requested-with") ?? "";
  const platform = request.headers.get("x-app-platform") ?? "";
  const embedded = /somefit|gymtools?app|helchangapp|android.*;\s*wv\b/i.test(ua) ||
    (/iphone|ipad|ipod/i.test(ua) && /applewebkit/i.test(ua) && !/safari/i.test(ua));
  const enabled = authMode !== "bearer" && !embedded &&
    !/^com\.gymtools\.somefit\b/i.test(packageName) && !/^(ios|android)$/i.test(platform);
  return enabled ? { enabled } : { enabled, browserRestricted: true };
}

export async function GET(request: Request) {
  const orderId = new URL(request.url).searchParams.get("orderId");
  if (orderId !== null && !sajuOrderPattern.test(orderId)) return json(400, { message: "주문번호를 확인해 주세요." });
  // Previously paid orders remain visible even if all sales settings were removed.
  try {
    const { user, authMode } = await getRequestAuthContext(request);
    const sales = webSalesStatus(request, authMode);
    if (!user) return orderId
      ? json(401, { message: "결제한 계정으로 로그인해 주세요." })
      : json(200, { ...sales, authenticated: false, orders: [] });
    const { data, error } = await createAdminClient().rpc("read_saju_orders", {
      p_user_id: user.id, p_order_id: orderId,
    });
    if (error?.code === "PGRST202" && !sales.enabled && !orderId) {
      return json(200, { enabled: false, authenticated: true, orders: [] });
    }
    if (error || !Array.isArray(data)) return unavailable();
    if (orderId) {
      const order = data[0];
      if (order?.orderId !== orderId || !order.report) return json(404, { message: "결제가 완료된 풀이를 찾을 수 없어요." });
      return json(200, { orderId, report: order.report, ai: await publicAIState(order.ai) });
    }
    const orders = data.map(({ orderId, approvedAt }) => ({ orderId, approvedAt }));
    return json(200, { ...sales, authenticated: true, orders });
  } catch { return unavailable(); }
}

export async function POST(request: Request) {
  const blocked = ensureAllowedMutationOrigin(request);
  if (blocked) return blocked;
  try {
    const { user, authMode } = await getRequestAuthContext(request);
    if (!user) return json(401, { message: "로그인 후 결제할 수 있어요." });
    const sales = webSalesStatus(request, authMode);
    if (!sales.enabled) return json(503, {
      message: sales.browserRestricted ? "이 화면에서는 사주 결제를 지원하지 않아요." : "현재는 사주 결제를 이용할 수 없어요.",
    });
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return json(415, { message: "입력 형식을 확인해 주세요." });
    }
    const text = await request.text();
    let body: { input?: unknown } | null = null;
    try { if (text.length <= 1024) body = JSON.parse(text); } catch { /* invalid input */ }
    const input = parseSajuInput(body?.input);
    if (!input) return json(400, { message: "생년월일과 시간을 확인해 주세요. 음력이라면 윤달 여부도 확인해 주세요." });
    return json(200, await createSajuCheckout(createAdminClient(), user.id, input));
  } catch (error) {
    if (error instanceof SajuCheckoutError) return json(error.status, { message: error.message });
    return unavailable();
  }
}
