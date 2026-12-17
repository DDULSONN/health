import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { normalizeFailureOrderId } from "@/lib/payment-guidance";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";

const empty = (status = 204) => new Response(null, { status, headers: { "Cache-Control": "private, no-store" } });

export async function POST(request: Request) {
  const denied = ensureAllowedMutationOrigin(request);
  if (denied) return denied;
  try {
    if (Number(request.headers.get("content-length")) > 256) return empty(400);
    const raw = await request.text();
    if (raw.length > 256) return empty(400);
    const body = JSON.parse(raw) as { stage?: unknown; orderId?: unknown } | null;
    const orderId = normalizeFailureOrderId(body?.orderId);
    const stage = body?.stage;
    if (!orderId || (stage !== "redirect_requested" && stage !== "page_left" && stage !== "auth_return")) {
      return empty(400);
    }
    const { user } = await getRequestAuthContext(request);
    if (!user) return empty();
    const admin = createAdminClient();
    const order = await admin.from("toss_test_payment_orders").select("id")
      .eq("user_id", user.id).eq("product_type", "one_on_one_contact_exchange")
      .eq("toss_order_id", orderId)
      .gte("created_at", new Date(Date.now() - 7 * 86400000).toISOString())
      .abortSignal(AbortSignal.timeout(3000)).maybeSingle();
    if (order.error) return empty(503);
    if (!order.data) return empty();
    // Ignore duplicate callbacks and reloads. This route cannot approve, cancel
    // or change an order, and its observations never unlock contact info.
    const saved = await admin.from("contact_checkout_events")
      .upsert({ order_id: order.data.id, stage }, { onConflict: "order_id,stage", ignoreDuplicates: true })
      .abortSignal(AbortSignal.timeout(3000));
    return empty(saved.error ? 503 : 204);
  } catch (error) {
    return empty(error instanceof SyntaxError ? 400 : 503);
  }
}
