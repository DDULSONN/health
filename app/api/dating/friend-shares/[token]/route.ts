import { randomUUID } from "node:crypto";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { checkRouteRateLimit, extractClientIp } from "@/lib/request-rate-limit";
import { friendFailure, friendJson, readFriendLink, projectFriendItem, friendRequestProfile, FRIEND_PROMPTS } from "@/lib/friend-recommendation-server";
import { FRIEND_UUID } from "@/lib/friend-recommendation";
import { DATING_ONE_ON_ONE_MATCH_ACTIVE_PAIR_STATES } from "@/lib/dating-1on1";

async function activeOneOnOneRequestPeers(admin: ReturnType<typeof createAdminClient>, viewer: string, peers: string[]) {
  const active = new Set<string>();
  if (!FRIEND_UUID.test(viewer)) return active;
  const unique = [...new Set(peers)].filter(peer => peer !== viewer && FRIEND_UUID.test(peer)).slice(0, 3);
  await Promise.all(unique.map(async peer => {
    try {
      // Only existence matters. Query one exact pair, including old card
      // revisions and both roles. Duplicates cannot crowd out another peer.
      const { data, error } = await admin.from("dating_1on1_match_proposals").select("id")
        .or(`and(source_user_id.eq.${viewer},candidate_user_id.eq.${peer}),and(source_user_id.eq.${peer},candidate_user_id.eq.${viewer})`)
        .in("state", [...DATING_ONE_ON_ONE_MATCH_ACTIVE_PAIR_STATES]).limit(1);
      if (!error && data?.length) active.add(peer);
    } catch {
      // Optional display hint only. The existing request endpoint still
      // rechecks the active pair and never depends on this lookup.
    }
  }));
  return active;
}

export async function GET(req: Request, context: { params: Promise<{ token: string }> }) {
  try {
    const { token } = await context.params;
    const { user } = await getRequestAuthContext(req);
    const rate = await checkRouteRateLimit({ requestId: randomUUID(), scope: "friend-read", userId: user?.id ?? null, ip: extractClientIp(req), userLimitPerMin: 30, ipLimitPerMin: 30 });
    if (!rate.allowed) return friendJson({ error: "잠시 후 다시 확인해 주세요." }, 429);
    const admin = createAdminClient();
    const result = await readFriendLink(admin, token, user?.id ?? null);
    const peers = result.detailed ? result.items.flatMap(({ item, card }) =>
      item.kind === "one_on_one" ? [card.user_id] : []) : [];
    const [profile, activePeers] = user && peers.length ? await Promise.all([
      friendRequestProfile(admin, user.id),
      activeOneOnOneRequestPeers(admin, user.id, peers),
    ]) : [undefined, new Set<string>()] as const;
    const oneOnOneProfile = profile === undefined ? undefined : profile ? "ready" : "needed";
    return friendJson({ prompt: FRIEND_PROMPTS[result.link.prompt], expiresAt: result.link.expires_at,
      access: result.detailed ? "member" : result.viewer ? "verify" : "guest",
      ...(oneOnOneProfile ? { oneOnOneProfile } : {}),
      items: result.items.map(({ item, card }) => ({
        ...projectFriendItem(token, item, card, result.detailed),
        ...(item.kind === "one_on_one" && activePeers.has(card.user_id) ? { hasActiveOneOnOneRequest: true } : {}),
      })) });
  } catch (error) { return friendFailure(error); }
}
