import {
  buildDatingCardPreviewUrl,
  buildPublicLiteImageUrl,
  buildSignedImageUrl,
  extractStorageObjectPathFromBuckets,
} from "@/lib/images";
import { isDatingCardBlurPath } from "@/lib/dating-card-photo-visibility";
import { getKstDayRangeUtc } from "@/lib/dating-open";
import { getDatingBlockedUserIds } from "@/lib/dating-blocks";
import { filterDatingCardsByContactBlocks } from "@/lib/dating-contact-blocks";
import { createAdminClient } from "@/lib/supabase/server";
import { appendEmailUnsubscribeFooter, fetchMarketingUnsubscribedUserIds, isEmailMarketingAddressUnsubscribed } from "@/lib/marketing-email";
import { OPEN_QUICK_PASS } from "@/lib/dating-open-quick-pass";

export const SWIPE_BASE_DAILY_LIMIT = 5;
export const SWIPE_PREMIUM_DAILY_LIMIT = 30;
export const SWIPE_PREMIUM_PRICE_KRW = 30000;
export const SWIPE_PREMIUM_DURATION_DAYS = 30;
export const SWIPE_PREMIUM_EXPOSURE_RANK_MULTIPLIER = 0.35;
export const SWIPE_DAILY_LIMIT = SWIPE_BASE_DAILY_LIMIT;
export const SWIPE_LIKE_EXPIRY_HOURS = 30;
export const SWIPE_LIKE_EXPIRY_ROLLOUT_AT_ISO = "2026-04-16T13:14:34.410Z";
export const LOVE_PASS_SWIPE_LIKE_LIMIT = OPEN_QUICK_PASS.dailyLikes;
const SWIPE_QUERY_ID_BATCH_SIZE = 300;

export function getSwipeLikeExpiryCutoffIso(now = new Date()) {
  return new Date(now.getTime() - SWIPE_LIKE_EXPIRY_HOURS * 60 * 60 * 1000).toISOString();
}

export function isSwipeLikeExpiryEligible(createdAtIso: string) {
  const createdAtMs = new Date(createdAtIso).getTime();
  const rolloutAtMs = new Date(SWIPE_LIKE_EXPIRY_ROLLOUT_AT_ISO).getTime();
  return Number.isFinite(createdAtMs) && Number.isFinite(rolloutAtMs) && createdAtMs >= rolloutAtMs;
}

export function getSwipeLikeExpiresAtIso(createdAtIso: string) {
  if (!isSwipeLikeExpiryEligible(createdAtIso)) return null;
  const createdAtMs = new Date(createdAtIso).getTime();
  if (!Number.isFinite(createdAtMs)) return null;
  return new Date(createdAtMs + SWIPE_LIKE_EXPIRY_HOURS * 60 * 60 * 1000).toISOString();
}

type AdminClient = ReturnType<typeof createAdminClient>;

type DatingCardRow = {
  id: string;
  owner_user_id: string;
  sex: "male" | "female";
  display_nickname: string | null;
  age: number | null;
  region: string | null;
  height_cm: number | null;
  job: string | null;
  training_years: number | null;
  ideal_type?: string | null;
  strengths_text?: string | null;
  total_3lift?: number | null;
  is_3lift_verified?: boolean | null;
  photo_visibility?: "blur" | "public" | null;
  photo_paths?: string[] | null;
  blur_paths?: string[] | null;
  blur_thumb_path?: string | null;
  members_only?: boolean | null;
  instagram_id?: string | null;
  status: string;
  expires_at?: string | null;
  created_at: string;
};

type ProfileSwipeVisibilityRow = {
  user_id: string;
  swipe_profile_visible: boolean | null;
  is_banned?: boolean | null;
};

type SwipeSubscriptionRow = {
  id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  amount: number | null;
  daily_limit: number | null;
  duration_days: number | null;
  requested_at: string | null;
  approved_at: string | null;
  expires_at: string | null;
};

export type SwipeLimitInfo = {
  limit: number;
  baseLimit: number;
  premiumLimit: number;
  premiumPriceKrw: number;
  premiumDurationDays: number;
  activeSubscription: {
    id: string;
    approvedAt: string | null;
    expiresAt: string | null;
  } | null;
  pendingSubscription: {
    id: string;
    requestedAt: string | null;
  } | null;
};

function isMissingRelationError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = String((error as { message?: unknown }).message ?? "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    message.includes("does not exist") ||
    message.includes("relation") ||
    message.includes("could not find the table")
  );
}

function isMissingLovePassRpc(error: unknown, functionName: string): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: string; message?: string };
  return (code === "PGRST202" || code === "42883") && String(message ?? "").includes(functionName);
}

export async function getLovePassSwipeStatus(adminClient: AdminClient, userId: string): Promise<{ remaining: number } | null> {
  const functionName = "get_dating_love_pass_swipe_status";
  const { data, error } = await adminClient.rpc(functionName, { p_user_id: userId });
  if (error) {
    if (isMissingLovePassRpc(error, functionName)) return null;
    throw error;
  }
  if (data === null) return null;
  const remaining = data?.remaining;
  if (!Number.isInteger(remaining) || remaining < 0 || remaining > LOVE_PASS_SWIPE_LIKE_LIMIT) {
    throw new Error("Invalid Love Pass swipe status");
  }
  return { remaining };
}

export type SwipeCandidate = {
  user_id: string;
  card_id: string;
  sex: "male" | "female";
  display_nickname: string;
  age: number | null;
  region: string | null;
  height_cm: number | null;
  job: string | null;
  training_years: number | null;
  ideal_type: string | null;
  strengths_text: string | null;
  total_3lift: number | null;
  is_3lift_verified: boolean;
  photo_visibility: "blur" | "public";
  image_url: string | null;
  source_status: string;
  created_at: string;
};

function normalizePhotoPath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return extractStorageObjectPathFromBuckets(trimmed, ["dating-card-photos", "dating-photos", "dating-card-lite"]) ?? trimmed;
}

function toBlurWebpPath(path: string): string {
  return path.includes("/blur/") ? path.replace(/\.[^.\/]+$/, ".webp") : path;
}

type SwipePreviewRow = Pick<DatingCardRow, "owner_user_id" | "expires_at" | "photo_visibility" | "photo_paths" | "blur_paths" | "blur_thumb_path" | "members_only"> & { status?: string };

export function pickPreviewImage(row: SwipePreviewRow, hasSwipeConnection = false): string | null {
  const visibility = row.photo_visibility === "public" ? "public" : "blur";
  const isCurrentlyPublic = row.status === "public" && Date.parse(row.expires_at ?? "") > Date.now();
  if (visibility === "public" && (isCurrentlyPublic || hasSwipeConnection)) {
    const rawPath = Array.isArray(row.photo_paths)
      ? row.photo_paths.map((item) => normalizePhotoPath(item)).find((item) => item.length > 0) ?? ""
      : "";
    if (rawPath) {
      return buildDatingCardPreviewUrl(rawPath) || null;
    }
  }

  const blurPath = Array.isArray(row.blur_paths)
    ? row.blur_paths.map((item) => normalizePhotoPath(item)).find((item) => isDatingCardBlurPath(item, row.owner_user_id)) ?? ""
    : "";
  if (blurPath) {
    if (row.members_only === true) return buildSignedImageUrl("dating-card-photos", blurPath) || null;
    const blurWebp = toBlurWebpPath(blurPath);
    return (
      buildPublicLiteImageUrl("dating-card-lite", blurWebp) ||
      buildSignedImageUrl("dating-card-lite", blurWebp) ||
      buildSignedImageUrl("dating-card-photos", blurPath) ||
      null
    );
  }

  const blurThumb = normalizePhotoPath(row.blur_thumb_path ?? "");
  if (isDatingCardBlurPath(blurThumb, row.owner_user_id)) {
    if (row.members_only === true) return buildSignedImageUrl("dating-card-photos", blurThumb) || null;
    const blurWebp = toBlurWebpPath(blurThumb);
    return (
      buildPublicLiteImageUrl("dating-card-lite", blurWebp) ||
      buildSignedImageUrl("dating-card-lite", blurWebp) ||
      buildSignedImageUrl("dating-card-photos", blurThumb) ||
      null
    );
  }

  return null;
}

export function getSwipeDayRangeUtc(now = new Date()) {
  return getKstDayRangeUtc(now);
}

function getSwipeDayKeyKst(now = new Date()): string {
  const kstMillis = now.getTime() + 9 * 60 * 60 * 1000;
  return new Date(kstMillis).toISOString().slice(0, 10);
}

function getDeterministicCandidateRank(actorUserId: string, dayKey: string, ownerId: string, cardId: string): number {
  const source = `${actorUserId}|${dayKey}|${ownerId}|${cardId}`;
  let hash = 2166136261;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function getSwipeCandidateRank(actorUserId: string, dayKey: string, ownerId: string, cardId: string, premiumExposure: boolean): number {
  const baseRank = getDeterministicCandidateRank(actorUserId, dayKey, ownerId, cardId);
  return premiumExposure ? Math.floor(baseRank * SWIPE_PREMIUM_EXPOSURE_RANK_MULTIPLIER) : baseRank;
}

async function getActiveSwipePremiumUserIds(adminClient: AdminClient, userIds: string[], now = new Date()): Promise<Set<string>> {
  const uniqueUserIds = [...new Set(userIds.filter((id) => id.trim().length > 0))];
  if (uniqueUserIds.length === 0) return new Set();

  const activeUserIds = new Set<string>();
  for (let start = 0; start < uniqueUserIds.length; start += SWIPE_QUERY_ID_BATCH_SIZE) {
    const chunk = uniqueUserIds.slice(start, start + SWIPE_QUERY_ID_BATCH_SIZE);
    const lovePassFunction = "get_dating_love_pass_swipe_users";
    const [res, lovePassRes] = await Promise.all([
      adminClient
        .from("dating_swipe_subscription_requests")
        .select("user_id")
        .in("user_id", chunk)
        .eq("status", "approved")
        .gt("expires_at", now.toISOString())
        .limit(Math.max(chunk.length * 5, 500)),
      adminClient.rpc(lovePassFunction, { p_user_ids: chunk }),
    ]);

    if (res.error && !isMissingRelationError(res.error)) throw res.error;
    if (lovePassRes.error && !isMissingLovePassRpc(lovePassRes.error, lovePassFunction)) {
      // Ranking is optional; a new entitlement-read fault must not hide ordinary candidates.
      console.warn("[dating-swipe] Love Pass ranking unavailable", lovePassRes.error.code);
    }

    for (const row of [...(res.data ?? []), ...(lovePassRes.error || !Array.isArray(lovePassRes.data) ? [] : lovePassRes.data)]) {
      const userId = String((row as { user_id?: unknown }).user_id ?? "").trim();
      if (userId) activeUserIds.add(userId);
    }
  }

  return activeUserIds;
}

export async function getSwipeDailyUsage(adminClient: AdminClient, actorUserId: string): Promise<number> {
  const { startUtcIso, endUtcIso } = getSwipeDayRangeUtc();
  const res = await adminClient
    .from("dating_card_swipes")
    .select("id", { count: "exact", head: true })
    .eq("actor_user_id", actorUserId)
    .gte("created_at", startUtcIso)
    .lt("created_at", endUtcIso);

  if (res.error) {
    throw res.error;
  }
  return Math.max(0, Number(res.count ?? 0));
}

export async function getSwipeLimitInfo(
  adminClient: AdminClient,
  userId: string,
  now = new Date()
): Promise<SwipeLimitInfo> {
  const fallback: SwipeLimitInfo = {
    limit: SWIPE_BASE_DAILY_LIMIT,
    baseLimit: SWIPE_BASE_DAILY_LIMIT,
    premiumLimit: SWIPE_PREMIUM_DAILY_LIMIT,
    premiumPriceKrw: SWIPE_PREMIUM_PRICE_KRW,
    premiumDurationDays: SWIPE_PREMIUM_DURATION_DAYS,
    activeSubscription: null,
    pendingSubscription: null,
  };

  const res = await adminClient
    .from("dating_swipe_subscription_requests")
    .select("id,status,amount,daily_limit,duration_days,requested_at,approved_at,expires_at")
    .eq("user_id", userId)
    .in("status", ["pending", "approved"])
    .order("created_at", { ascending: false })
    .limit(20);

  if (res.error) {
    if (isMissingRelationError(res.error)) {
      return fallback;
    }
    throw res.error;
  }

  const rows = (res.data ?? []) as SwipeSubscriptionRow[];
  const nowMs = now.getTime();
  const staleApprovedIds = rows
    .filter((row) => row.status === "approved" && row.expires_at)
    .filter((row) => {
      const expiresAt = new Date(String(row.expires_at)).getTime();
      return Number.isFinite(expiresAt) && expiresAt <= nowMs;
    })
    .map((row) => row.id);

  if (staleApprovedIds.length > 0) {
    const expireRes = await adminClient
      .from("dating_swipe_subscription_requests")
      .update({
        status: "expired",
        reviewed_at: now.toISOString(),
        updated_at: now.toISOString(),
      })
      .in("id", staleApprovedIds);

    if (expireRes.error && !isMissingRelationError(expireRes.error)) {
      console.error("[dating-swipe] expire stale subscriptions failed", expireRes.error);
    }
  }

  const activeSubscription =
    rows.find((row) => {
      if (row.status !== "approved" || !row.expires_at) return false;
      const expiresAt = new Date(String(row.expires_at)).getTime();
      return Number.isFinite(expiresAt) && expiresAt > nowMs;
    }) ?? null;

  const pendingSubscription = rows.find((row) => row.status === "pending") ?? null;

  return {
    limit:
      activeSubscription && Number.isFinite(Number(activeSubscription.daily_limit))
        ? Math.max(SWIPE_BASE_DAILY_LIMIT, Number(activeSubscription.daily_limit))
        : SWIPE_BASE_DAILY_LIMIT,
    baseLimit: SWIPE_BASE_DAILY_LIMIT,
    premiumLimit: SWIPE_PREMIUM_DAILY_LIMIT,
    premiumPriceKrw: SWIPE_PREMIUM_PRICE_KRW,
    premiumDurationDays: SWIPE_PREMIUM_DURATION_DAYS,
    activeSubscription: activeSubscription
      ? {
          id: activeSubscription.id,
          approvedAt: activeSubscription.approved_at ?? null,
          expiresAt: activeSubscription.expires_at ?? null,
        }
      : null,
    pendingSubscription: pendingSubscription
      ? {
          id: pendingSubscription.id,
          requestedAt: pendingSubscription.requested_at ?? null,
        }
      : null,
  };
}

export async function getLatestSwipeCardForUser(
  adminClient: AdminClient,
  userId: string,
  options?: { lovePass?: boolean }
): Promise<(DatingCardRow & { instagram_id: string }) | null> {
  let query = adminClient
    .from("dating_cards")
    .select(
      "id, owner_user_id, sex, display_nickname, age, region, height_cm, job, training_years, ideal_type, strengths_text, total_3lift, is_3lift_verified, photo_visibility, photo_paths, blur_paths, blur_thumb_path, instagram_id, status, expires_at, created_at"
    )
    .eq("owner_user_id", userId);
  if (options?.lovePass) query = query.in("status", ["pending", "public", "expired"]).gte("age", 19).lte("age", 99);
  const res = await query.order("created_at", { ascending: false }).limit(30);

  if (res.error) {
    throw res.error;
  }

  for (const row of (res.data ?? []) as DatingCardRow[]) {
    const instagramId = String(row.instagram_id ?? "").trim();
    if (!instagramId) continue;
    return {
      ...row,
      instagram_id: instagramId,
    };
  }

  return null;
}

export async function getSwipeCandidate(
  adminClient: AdminClient,
  actorUserId: string,
  sex: "male" | "female",
  options?: {
    recycleSeenCandidates?: boolean;
    lovePass?: boolean;
  }
): Promise<SwipeCandidate | null> {
  const recycleSeenCandidates = options?.recycleSeenCandidates === true;
  const [swipesRes, matchesRes, blockedUserIds] = await Promise.all([
    adminClient
      .from("dating_card_swipes")
      .select("target_user_id,action,created_at")
      .eq("actor_user_id", actorUserId)
      .order("created_at", { ascending: false })
      .limit(5000),
    adminClient
      .from("dating_card_swipe_matches")
      .select("user_a_id,user_b_id")
      .or(`user_a_id.eq.${actorUserId},user_b_id.eq.${actorUserId}`)
      .order("created_at", { ascending: false })
      .limit(5000),
    getDatingBlockedUserIds(adminClient, actorUserId),
  ]);

  if (swipesRes.error) throw swipesRes.error;
  if (matchesRes.error) throw matchesRes.error;

  const excludedUserIds = new Set<string>();
  const { startUtcIso } = getSwipeDayRangeUtc();
  const todayStartMs = new Date(startUtcIso).getTime();
  const expiredLikeCutoffMs = Date.now() - SWIPE_LIKE_EXPIRY_HOURS * 60 * 60 * 1000;
  for (const row of swipesRes.data ?? []) {
    const userId = String(row.target_user_id ?? "").trim();
    if (!userId) continue;
    if (!recycleSeenCandidates) {
      excludedUserIds.add(userId);
      continue;
    }

    const action = String(row.action ?? "");
    const createdAt = String(row.created_at ?? "");
    const createdAtMs = new Date(createdAt).getTime();
    const isPassFromPreviousDay =
      action === "pass" &&
      Number.isFinite(createdAtMs) &&
      Number.isFinite(todayStartMs) &&
      createdAtMs < todayStartMs;
    const isExpiredLike =
      action === "like" &&
      isSwipeLikeExpiryEligible(createdAt) &&
      Number.isFinite(createdAtMs) &&
      createdAtMs <= expiredLikeCutoffMs;

    if (!isPassFromPreviousDay && !isExpiredLike) {
      excludedUserIds.add(userId);
    }
  }
  for (const row of matchesRes.data ?? []) {
    const a = String(row.user_a_id ?? "");
    const b = String(row.user_b_id ?? "");
    if (a === actorUserId && b) excludedUserIds.add(b);
    if (b === actorUserId && a) excludedUserIds.add(a);
  }

  const seenOwners = new Set<string>();
  const dayKey = getSwipeDayKeyKst();
  const pageSize = 1000;
  const maxPages = 5;

  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    let query = adminClient
      .from("dating_cards")
      .select(
        "id, owner_user_id, sex, display_nickname, age, region, height_cm, job, training_years, ideal_type, strengths_text, total_3lift, is_3lift_verified, photo_visibility, photo_paths, blur_paths, blur_thumb_path, instagram_id, status, expires_at, created_at, members_only"
      )
      .eq("sex", sex);
    if (options?.lovePass) query = query.in("status", ["pending", "public", "expired"]).gte("age", 19).lte("age", 99);
    const cardsRes = await query.order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + pageSize - 1);
    if (cardsRes.error) throw cardsRes.error;

    const pageCards = (cardsRes.data ?? []) as DatingCardRow[];
    if (pageCards.length === 0) break;

    const ownerIds = Array.from(
      new Set(
        pageCards
          .map((row) => String(row.owner_user_id ?? "").trim())
          .filter((value) => value.length > 0)
      )
    );
    const visibilityByUserId = new Map<string, boolean>();
    const premiumExposureUserIds = await getActiveSwipePremiumUserIds(adminClient, ownerIds);
    if (ownerIds.length > 0) {
      for (let start = 0; start < ownerIds.length; start += SWIPE_QUERY_ID_BATCH_SIZE) {
        const chunk = ownerIds.slice(start, start + SWIPE_QUERY_ID_BATCH_SIZE);
        const profiles = adminClient.from("profiles");
        const profilesRes = await (options?.lovePass
          ? profiles.select("user_id, swipe_profile_visible, is_banned")
          : profiles.select("user_id, swipe_profile_visible")).in("user_id", chunk);

        if (profilesRes.error?.message?.includes("swipe_profile_visible")) {
          break;
        }
        if (profilesRes.error) {
          throw profilesRes.error;
        }

        for (const row of (profilesRes.data ?? []) as ProfileSwipeVisibilityRow[]) {
          const userId = String(row.user_id ?? "").trim();
          if (!userId) continue;
          visibilityByUserId.set(userId, row.swipe_profile_visible !== false && (!options?.lovePass || row.is_banned !== true));
        }
      }
    }

    const candidates: Array<{ rank: number; candidate: SwipeCandidate }> = [];
    const contactVisibleCards = await filterDatingCardsByContactBlocks(adminClient, actorUserId, pageCards);

    for (const row of contactVisibleCards) {
      const ownerId = String(row.owner_user_id ?? "").trim();
      if (!ownerId || ownerId === actorUserId) continue;
      if (seenOwners.has(ownerId)) continue;
      if (excludedUserIds.has(ownerId)) continue;
      if (blockedUserIds.has(ownerId)) continue;
      if (options?.lovePass ? visibilityByUserId.get(ownerId) !== true : visibilityByUserId.get(ownerId) === false) continue;
      if (!String(row.instagram_id ?? "").trim()) continue;
      seenOwners.add(ownerId);

      candidates.push({
        rank: getSwipeCandidateRank(actorUserId, dayKey, ownerId, row.id, premiumExposureUserIds.has(ownerId)),
        candidate: {
          user_id: ownerId,
          card_id: row.id,
          sex: row.sex,
          display_nickname: String(row.display_nickname ?? "익명").trim() || "익명",
          age: row.age ?? null,
          region: row.region ?? null,
          height_cm: row.height_cm ?? null,
          job: row.job ?? null,
          training_years: row.training_years ?? null,
          ideal_type: row.ideal_type ?? null,
          strengths_text: row.strengths_text ?? null,
          total_3lift: row.total_3lift ?? null,
          is_3lift_verified: row.is_3lift_verified === true,
          photo_visibility: row.photo_visibility === "public" ? "public" : "blur",
          image_url: pickPreviewImage(row),
          source_status: row.status,
          created_at: row.created_at,
        },
      });
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        if (a.rank !== b.rank) return a.rank - b.rank;
        return b.candidate.created_at.localeCompare(a.candidate.created_at);
      });
      return candidates[0]?.candidate ?? null;
    }

    if (pageCards.length < pageSize) break;
  }

  return null;
}

export async function getGuestSwipePreviewCandidate(
  adminClient: AdminClient,
  sex: "male" | "female"
): Promise<SwipeCandidate | null> {
  const cardsRes = await adminClient
    .from("dating_cards")
    .select(
      "id, owner_user_id, sex, display_nickname, age, region, height_cm, job, training_years, ideal_type, strengths_text, total_3lift, is_3lift_verified, photo_visibility, photo_paths, blur_paths, blur_thumb_path, instagram_id, status, expires_at, created_at"
    )
    .eq("sex", sex)
    .eq("members_only", false)
    .order("created_at", { ascending: false })
    .limit(120);

  if (cardsRes.error) throw cardsRes.error;

  const rows = (cardsRes.data ?? []) as DatingCardRow[];
  const ownerIds = Array.from(
    new Set(rows.map((row) => String(row.owner_user_id ?? "").trim()).filter((value) => value.length > 0))
  );
  const visibilityByUserId = new Map<string, boolean>();
  const premiumExposureUserIds = await getActiveSwipePremiumUserIds(adminClient, ownerIds);

  if (ownerIds.length > 0) {
    const profilesRes = await adminClient
      .from("profiles")
      .select("user_id, swipe_profile_visible")
      .in("user_id", ownerIds);

    if (profilesRes.error && !profilesRes.error.message?.includes("swipe_profile_visible")) {
      throw profilesRes.error;
    }

    const profileRows =
      profilesRes.error && profilesRes.error.message?.includes("swipe_profile_visible")
        ? []
        : ((profilesRes.data ?? []) as ProfileSwipeVisibilityRow[]);

    for (const row of profileRows) {
      const userId = String(row.user_id ?? "").trim();
      if (!userId) continue;
      visibilityByUserId.set(userId, row.swipe_profile_visible !== false);
    }
  }

  const seenOwners = new Set<string>();
  const dayKey = getSwipeDayKeyKst();
  const candidates: Array<{ rank: number; candidate: SwipeCandidate }> = [];

  for (const row of rows) {
    const ownerId = String(row.owner_user_id ?? "").trim();
    if (!ownerId || seenOwners.has(ownerId)) continue;
    if (visibilityByUserId.get(ownerId) === false) continue;
    if (!String(row.instagram_id ?? "").trim()) continue;
    seenOwners.add(ownerId);

    candidates.push({
      rank: getSwipeCandidateRank("guest-preview", dayKey, ownerId, row.id, premiumExposureUserIds.has(ownerId)),
      candidate: {
        user_id: ownerId,
        card_id: row.id,
        sex: row.sex,
        display_nickname: String(row.display_nickname ?? "회원").trim() || "회원",
        age: row.age ?? null,
        region: row.region ?? null,
        height_cm: row.height_cm ?? null,
        job: row.job ?? null,
        training_years: row.training_years ?? null,
        ideal_type: row.ideal_type ?? null,
        strengths_text: row.strengths_text ?? null,
        total_3lift: row.total_3lift ?? null,
        is_3lift_verified: row.is_3lift_verified === true,
        photo_visibility: row.photo_visibility === "public" ? "public" : "blur",
        image_url: pickPreviewImage(row),
        source_status: row.status,
        created_at: row.created_at,
      },
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return b.candidate.created_at.localeCompare(a.candidate.created_at);
  });

  return candidates[0]?.candidate ?? null;
}

export async function sendDatingEmailNotification(
  adminClient: AdminClient,
  userId: string,
  subject: string,
  text: string,
  beforeSend?: () => Promise<boolean>,
  idempotencyKey?: string,
  signal?: AbortSignal,
): Promise<boolean> {
  const userRes = await adminClient.auth.admin.getUserById(userId).catch(() => null);
  const to = userRes?.data?.user?.email?.trim();
  const recipient = userRes?.data?.user as { deleted_at?: string | null; banned_until?: string | null } | undefined;
  if (userRes?.error || !to || recipient?.deleted_at || Date.parse(recipient?.banned_until ?? "") > Date.now()) return false;

  const unsubscribed = await fetchMarketingUnsubscribedUserIds(adminClient, [userId], "dating_notifications").catch(
    (error) => {
      console.error("[dating-email] unsubscribe check failed", error);
      return new Set<string>([userId]);
    }
  );
  if (unsubscribed.has(userId)) return false;

  const textWithFooter = appendEmailUnsubscribeFooter({
    body: text,
    userId,
    email: to,
    campaignKey: "dating_notifications",
    label: "오픈카드·1:1 소개팅 알림 메일을 더 이상 받고 싶지 않다면 아래 링크에서 수신거부할 수 있습니다.",
  });

  return (await sendDatingEmailToAddressDetailed(to, subject, textWithFooter, {
    beforeSend, idempotencyKey, signal,
    unsubscribe: { admin: adminClient, campaignKey: "dating_notifications" },
  })).ok;
}

export type DatingEmailSendResult = {
  ok: boolean;
  status?: number;
  error?: string;
  retryable?: boolean;
};

type DatingEmailSendOptions = {
  idempotencyKey?: string;
  beforeSend?: () => Promise<boolean>;
  signal?: AbortSignal;
  unsubscribe?: { admin: AdminClient; campaignKey: string };
};

export async function sendDatingEmailToAddress(
  to: string,
  subject: string,
  text: string
): Promise<boolean> {
  const result = await sendDatingEmailToAddressDetailed(to, subject, text);
  return result.ok;
}

export async function sendDatingEmailToAddressDetailed(
  to: string,
  subject: string,
  text: string,
  options: DatingEmailSendOptions = {}
): Promise<DatingEmailSendResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.NOTIFY_FROM_EMAIL?.trim();
  const recipient = String(to ?? "").trim();
  if (!apiKey || !from || !recipient) {
    return { ok: false, error: "EMAIL_CONFIG_MISSING", retryable: false };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    return { ok: false, error: "INVALID_EMAIL", retryable: false };
  }

  const normalizedSubject = sanitizeOutgoingEmailCopy(subject, "GymTools 알림이 도착했어요");
  const normalizedText = sanitizeOutgoingEmailCopy(
    text,
    "새 알림이 도착했어요.\n사이트 마이페이지에서 자세한 내용을 확인해 주세요."
  );

  const htmlBody = normalizedText
    .split("\n")
    .map((line) => {
      const escaped = line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      if (/^https:\/\/helchang\.com\/mypage\?section=matching#(?:open|paid)-card-(?:received|applied)$/.test(line)) {
        return `<a href="${escaped}" style="display:inline-block;margin:12px 0;padding:12px 20px;background:#111;color:#fff;border-radius:10px;text-decoration:none;font-weight:600">지원 내역 확인</a>`;
      }
      if (line === "https://helchang.com/community/dating/cards?tab=one_on_one&focus=incoming#one-on-one-incoming") {
        return `<a href="${escaped}" style="display:inline-block;margin:12px 0;padding:12px 20px;background:#111;color:#fff;border-radius:10px;text-decoration:none;font-weight:600">받은 요청 확인</a>`;
      }
      if (/^https:\/\/helchang\.com\/api\/email\/unsubscribe\?[^\s"<>]+$/.test(line)) {
        return `<a href="${escaped}" style="color:#525252">알림 수신거부</a>`;
      }
      return /^https:\/\/helchang\.com\/community\/dating\/cards\?tab=one_on_one&matchId=[0-9a-f-]{36}#selected-one-on-one-match$/i.test(line)
        ? `<a href="${escaped}" style="display:inline-block;margin:12px 0;padding:12px 20px;background:#111;color:#fff;border-radius:10px;text-decoration:none;font-weight:600">매칭 상태 확인</a>` : escaped;
    })
    .join("<br />");

  const html = [
    "<!doctype html>",
    '<html lang="ko">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta http-equiv="Content-Type" content="text/html; charset=utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    "</head>",
    '<body style="margin:0;padding:24px;background:#fff;color:#111827;overflow-wrap:anywhere;font:16px/1.7 -apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;">',
    htmlBody,
    "</body>",
    "</html>",
  ].join("");

  const payload = {
    from,
    to: [recipient],
    subject: normalizedSubject,
    text: normalizedText,
    html,
  };

  const maxAttempts = 3;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (options.beforeSend && !await options.beforeSend().catch(() => false))
      return { ok: false, error: "MATCH_NO_LONGER_CURRENT", retryable: false };
    if (options.unsubscribe) {
      try {
        if (await isEmailMarketingAddressUnsubscribed(options.unsubscribe.admin, recipient, options.unsubscribe.campaignKey)) {
          return { ok: false, error: "EMAIL_UNSUBSCRIBED", retryable: false };
        }
      } catch (error) {
        console.error("[dating-email] address unsubscribe check failed", error instanceof Error ? error.name : (error as { code?: string })?.code);
        return { ok: false, error: "EMAIL_UNSUBSCRIBE_CHECK_FAILED", retryable: true };
      }
    }
    let res: Response | null = null;
    try {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      };
      const idempotencyKey = normalizeIdempotencyKey(options.idempotencyKey);
      if (idempotencyKey) {
        headers["Idempotency-Key"] = idempotencyKey;
      }

      res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        ...(options.signal ? { signal: options.signal } : {}),
      });
    } catch {
      if (attempt < maxAttempts) {
        await delay(350 * attempt);
        continue;
      }
      return { ok: false, error: "NETWORK_ERROR", retryable: true };
    }

    if (res.ok) {
      return { ok: true, status: res.status };
    }

    const errorText = (await res.text().catch(() => "")).trim();
    const retryable = res.status === 408 || res.status === 409 || res.status === 425 || res.status === 429 || res.status >= 500;

    if (retryable && attempt < maxAttempts) {
      await delay(500 * attempt);
      continue;
    }

    return {
      ok: false,
      status: res.status,
      error: errorText || `RESEND_${res.status}`,
      retryable,
    };
  }

  return { ok: false, error: "UNKNOWN_SEND_FAILURE", retryable: false };
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeIdempotencyKey(value: string | undefined) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  return encodeURIComponent(raw)
    .replace(/%/g, "")
    .replace(/[^A-Za-z0-9._:-]/g, "-")
    .slice(0, 256);
}

const MOJIBAKE_MARKERS = [
  "\uFFFD",
  "筌",
  "癰",
  "燁",
  "諭",
  "紐",
  "類",
  "源",
  "袁",
  "甕",
  "野",
  "뵠",
  "뜚",
  "륁",
  "쎈탞",
  "寃곗",
  "留덉씠",
  "ㅽ뵂",
  "踰덊샇",
  "援먰솚",
];

function looksLikeBrokenKoreanCopy(value: string) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return false;
  if (MOJIBAKE_MARKERS.some((marker) => trimmed.includes(marker))) return true;

  const questionMarks = trimmed.match(/\?/g)?.length ?? 0;
  const koreanChars = trimmed.match(/[가-힣]/g)?.length ?? 0;
  return questionMarks >= 8 && koreanChars < 5;
}

function sanitizeOutgoingEmailCopy(value: string, fallback: string) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return fallback;
  if (looksLikeBrokenKoreanCopy(trimmed)) {
    console.error("[dating-email] suspicious mojibake detected, using fallback copy", {
      sample: trimmed.slice(0, 80),
    });
    return fallback;
  }
  return trimmed;
}
