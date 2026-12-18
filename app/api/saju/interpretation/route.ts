import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { sajuOrderPattern } from "@/lib/saju/checkout";
import { publicAIState, sajuAIEnabled } from "@/lib/saju/ai-state";
import { generateSajuReading } from "@/lib/saju/interpretation";

export const maxDuration = 40;

function json(status: number, payload: Record<string, unknown>) {
  return NextResponse.json({ ok: status === 200, ...payload }, {
    status, headers: { "Cache-Control": "private, no-store" },
  });
}

function unavailable() {
  return json(503, { message: "AI 풀이를 확인하지 못했어요. 기본 풀이는 그대로 볼 수 있어요." });
}

async function result(data: unknown) {
  if (data && typeof data === "object" && "status" in data && data.status === "missing") {
    return json(404, { message: "결제가 완료된 풀이를 찾을 수 없어요." });
  }
  const ai = await publicAIState(data);
  return ai ? json(200, { ai }) : unavailable();
}

export async function POST(request: Request) {
  const blocked = ensureAllowedMutationOrigin(request);
  if (blocked) return blocked;
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return json(415, { message: "입력 형식을 확인해 주세요." });
  }
  try {
    const text = await request.text();
    let body: { orderId?: unknown; consent?: unknown } | null = null;
    try { if (text.length <= 256) body = JSON.parse(text); } catch { /* invalid request */ }
    if (typeof body?.orderId !== "string" || !sajuOrderPattern.test(body.orderId) ||
        body.consent !== true || Object.keys(body).length !== 2) {
      return json(400, { message: "주문번호와 AI 풀이 동의를 확인해 주세요." });
    }
    const { user } = await getRequestAuthContext(request);
    if (!user) return json(401, { message: "결제한 계정으로 로그인해 주세요." });
    if (!await sajuAIEnabled()) return unavailable();

    const admin = createAdminClient();
    const claim = { p_user_id: user.id, p_order_id: body.orderId, p_token: randomUUID() };
    const start = await admin.rpc("claim_saju_ai", claim);
    if (start.error || !start.data) return unavailable();
    if (start.data.status !== "claimed") return await result(start.data);

    // Only the owner of this claim runs inference. Never respond with the
    // unsaved output: cancellation or deletion may have happened meanwhile.
    const reading = await generateSajuReading(start.data.report).catch(() => null);
    const saved = await admin.rpc("finish_saju_ai", { ...claim, p_reading: reading });
    return saved.error ? unavailable() : await result(saved.data);
  } catch {
    return unavailable();
  }
}
