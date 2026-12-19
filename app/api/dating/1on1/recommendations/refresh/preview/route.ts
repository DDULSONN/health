import { NextResponse } from "next/server";
import { parseRefreshAgeRange } from "@/lib/dating-1on1-candidate-view";
import { loadOneOnOneRecommendations, type RecommendationRefreshPlan } from "@/lib/dating-1on1-recommendation-service";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { checkRouteRateLimit, extractClientIp } from "@/lib/request-rate-limit";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization" };
const unavailable = (status: number) => NextResponse.json({}, { status, headers });
const cardIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Reuse the actual refresh planner. No page writes, refresh attempts, client
// seeds, photos or candidate identities. The real POST always plans again.
export async function POST(req: Request) {
  const originError = ensureAllowedMutationOrigin(req);
  if (originError) return originError;
  try {
    const { user } = await getRequestAuthContext(req);
    if (!user) return unavailable(401);
    const body = await req.json().catch(() => null);
    const sourceCardId = body?.source_card_id;
    const ageRange = parseRefreshAgeRange(body?.age_range);
    if (typeof sourceCardId !== "string" || !cardIdPattern.test(sourceCardId) || ageRange === null) return unavailable(400);
    const limit = await checkRouteRateLimit({
      requestId: crypto.randomUUID(), scope: "dating-one-on-one-refresh-preview",
      userId: user.id, ip: extractClientIp(req), userLimitPerMin: 5, ipLimitPerMin: 35,
    });
    if (!limit.allowed) return unavailable(429);
    const response = await loadOneOnOneRecommendations(createAdminClient(), user, {
      sourceCardId, at: new Date().toISOString(), previewOnly: true, ...(ageRange ? { ageRange } : {}),
    });
    if (!response.ok) return unavailable(response.status);
    const { plan } = await response.json() as { plan?: RecommendationRefreshPlan };
    if (!plan || plan.source_card_id !== sourceCardId || !(plan.refresh_remaining > 0)) return unavailable(409);
    const fresh = ageRange ? plan.visible_changes?.fresh : plan.changed_candidate_count;
    const rotated = ageRange ? plan.visible_changes?.rotated : plan.rotated_candidate_count;
    if (fresh == null || rotated == null || !Number.isSafeInteger(fresh) || !Number.isSafeInteger(rotated) ||
        fresh < 0 || rotated < fresh) return unavailable(503);
    // A filtered refresh cannot rotate if it would charge for unseen cards
    // outside the filter. The write endpoint rejects that combination too.
    return NextResponse.json({ source_card_id: sourceCardId, fresh_count: fresh,
      rotated_count: plan.changed_candidate_count > 0 && fresh === 0 ? 0 : rotated }, { headers });
  } catch {
    return unavailable(503);
  }
}
