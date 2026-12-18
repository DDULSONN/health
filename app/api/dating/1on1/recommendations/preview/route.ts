import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { DATING_ONE_ON_ONE_ACTIVE_STATUSES } from "@/lib/dating-1on1";
import { loadOneOnOneRecommendations } from "@/lib/dating-1on1-recommendation-service";
import { canShowOpenCardOneOnOneEntryAccount } from "@/lib/dating-open-card-one-on-one-entry";
import { checkRouteRateLimit, extractClientIp } from "@/lib/request-rate-limit";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization, X-Jimtul-Viewer" };
const empty = (status: number) => NextResponse.json({ items: [] }, { status, headers });

// Status is a navigation hint only. Never restore a profile or expose review tags.
async function readProfileState(db: ReturnType<typeof createAdminClient>, viewer: string) {
  const { data: cards, error } = await db.from("dating_1on1_cards")
    .select("status,admin_tags").eq("user_id", viewer)
    .not("admin_tags", "cs", "{one_on_one_user_removed}")
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(21);
  if (error || !Array.isArray(cards)) return null;
  if (!cards.length) return "missing";
  if (cards.some(card => DATING_ONE_ON_ONE_ACTIVE_STATUSES.some(status => status === card.status))) return "active";
  // Match the 20-card management screen. A truncated history could conceal an active card.
  const latest = cards[0];
  if (cards.length > 20 || latest.status !== "rejected" || !Array.isArray(latest.admin_tags) ||
      latest.admin_tags.includes("one_on_one_user_removed")) return null;
  return latest.admin_tags.includes("one_on_one_user_deleted") ? "archived" : "held";
}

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
    const spotlight = new URL(request.url).searchParams.get("spotlight");
    if (spotlight === "status") {
      const profileState = await readProfileState(db, user.id);
      return profileState ? NextResponse.json({ items: [], profileState }, { headers }) : empty(503);
    }
    if (spotlight === "1") {
      const [response, hasSentRequest] = await Promise.all([
        loadOneOnOneRecommendations(db, user, undefined, undefined, undefined, "spotlight"),
        import("@/lib/dating-1on1-participation-server")
          .then(({ hasSentOneOnOneRequest }) => hasSentOneOnOneRequest(db, user.id))
          .catch(() => null),
      ]);
      if (!response.ok) return empty(response.status);
      const body = await response.json();
      if (!Array.isArray(body?.items)) return empty(503);
      return NextResponse.json({
        items: body.items, returning: body.returning === true,
        ticket: typeof body.ticket === "string" ? body.ticket : null, hasSentRequest,
      }, { headers });
    }
    const response = await loadOneOnOneRecommendations(db, user, undefined, undefined, undefined, "home");
    if (!response.ok) return empty(response.status);
    return new NextResponse(response.body, { headers: { ...headers, "Content-Type": "application/json" } });
  } catch {
    return empty(503);
  }
}
