import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { loadOneOnOneRecommendations } from "@/lib/dating-1on1-recommendation-service";
import { canShowOpenCardOneOnOneEntryAccount } from "@/lib/dating-open-card-one-on-one-entry";
import { checkRouteRateLimit, extractClientIp } from "@/lib/request-rate-limit";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization, X-Jimtul-Viewer" };
const empty = (status: number) => NextResponse.json({ items: [] }, { status, headers });

export async function GET(request: Request) {
  try {
    const { user } = await getRequestAuthContext(request);
    if (!user) return empty(401);
    if (request.headers.get("X-Jimtul-Viewer") !== user.id) return empty(409);
    if (!canShowOpenCardOneOnOneEntryAccount(user, Date.now())) return empty(403);
    const adultConfirmation = user.user_metadata?.dating_adult_confirmed_at;
    if (typeof adultConfirmation !== "string" || !adultConfirmation.trim()) return empty(403);
    const limit = await checkRouteRateLimit({
      requestId: randomUUID(), scope: "one-on-one-home-preview", userId: user.id,
      ip: extractClientIp(request), userLimitPerMin: 6, ipLimitPerMin: 6,
    });
    if (!limit.allowed) return empty(429);
    const db = createAdminClient();
    const { data, error } = await db.from("profiles").select("phone_verified,is_banned")
      .eq("user_id", user.id).maybeSingle();
    if (error) return empty(503);
    if (data?.phone_verified !== true || data.is_banned !== false) return empty(403);
    const response = await loadOneOnOneRecommendations(db, user, undefined, undefined, undefined, "home");
    if (!response.ok) return empty(response.status);
    return new NextResponse(response.body, { headers: { ...headers, "Content-Type": "application/json" } });
  } catch {
    return empty(503);
  }
}
