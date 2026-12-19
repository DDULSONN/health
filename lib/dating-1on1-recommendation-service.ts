import {
  DATING_ONE_ON_ONE_MATCH_ACTIVE_PAIR_STATES,
  DATING_ONE_ON_ONE_MATCH_PERMANENT_REJECTION_STATES,
  toDatingOneOnOneAge,
} from "@/lib/dating-1on1";
import {
  dedupeOneOnOneCardsByIdentity,
  getOneOnOnePhoneBlockMapForUsers,
  isOneOnOnePhoneBlockedPair,
  normalizePhoneForOneOnOneBlock,
} from "@/lib/dating-1on1-phone-blocks";
import { getDatingBlockedUserIds } from "@/lib/dating-blocks";
import { previewArea, selectHomePreview, type HomeCandidate } from "@/lib/dating-1on1-home-preview";
import {
  getDatingContactBlockMapForUsers,
  isDatingContactPhoneBlockedPair,
} from "@/lib/dating-contact-blocks";
import {
  getOneOnOneAdminUserBlockPairSetForUsers,
  isOneOnOneAdminUserBlockedPair,
} from "@/lib/dating-1on1-admin-user-blocks";
import {
  getActiveRecommendationRefresh,
  getRecommendationRecoverySeed,
  RECOMMENDATION_REFRESH_HISTORY_MS,
  replayRecommendationRefreshes,
  isRecentlyHandledCandidate,
  sortCandidatesForSource,
  takeBalancedRecommendations,
  takeObservedRecommendations,
  observedCandidateIdsAt,
  hasWiderRecommendationRegion,
  isCandidateInSourceAgeRange,
  isWiderRecommendationRegion,
  includeNewRelevantCandidates,
} from "@/lib/dating-1on1-recommendations";
import type { createAdminClient } from "@/lib/supabase/server";
import { getKstDateString } from "@/lib/weekly";
import {
  ONE_ON_ONE_FREE_EXTRA_CANDIDATES,
  ONE_ON_ONE_FREE_REFRESH_LIMIT,
  ONE_ON_ONE_PLUS_REFRESH_LIMIT,
  getActiveOneOnOnePlusByUserIds,
} from "@/lib/dating-1on1-plus";
import { NextResponse } from "next/server";
import {
  fetchActiveRecommendationRows,
  fetchRecommendationActivity,
  fetchRecommendationAvailabilityDetails,
  fetchRecommendationDetails,
  fetchRecommendationProfiles,
  latestRecommendationActivity,
  type RecommendationCardRow,
} from "@/lib/dating-1on1-recommendation-data";
import { getCurrentOneOnOneCardIds } from "@/lib/dating-1on1-current-cards";
import { DATING_AGE_INELIGIBLE_MESSAGE, parseDatingBirthYear } from "@/lib/dating-age";
import { fetchOneOnOnePairHistory, type OneOnOnePairHistory } from "@/lib/dating-1on1-pair-history";
import { EXPANSION_TABLE, isExpansionEnabled, selectExpansionCandidates, selectWinterExpansionCandidates } from "@/lib/dating-1on1-expansion";
import { createImpressionTicket, readCandidateImpressions } from "@/lib/dating-1on1-impressions";
import { readRefreshCompensation } from "@/lib/dating-1on1-refresh-compensation";
import { readRecommendationPage, recommendationSourceKey } from "@/lib/dating-1on1-recommendation-page-store";
import { nextRecommendationPage, restoreRecommendationPage } from "@/lib/dating-1on1-recommendation-page";
import { inRefreshAgeRange, type CandidateAgeRange } from "@/lib/dating-1on1-candidate-view";
import { readRecommendationHistory } from "@/lib/dating-1on1-recommendation-history";
import { getRegionDistanceMeta } from "@/lib/region-distance";
import { candidateHideUserIdsAt, readCandidateHides } from "@/lib/dating-candidate-hides";
import { getOneOnOneNewCandidateNotice } from "@/lib/dating-1on1-new-candidate-notice";
import { isRecentStarterDate, selectOneOnOneStarterIds } from "@/lib/dating-1on1-starter-server";
import { oneOnOneDisplayHints, sharedWorkoutLabel } from "@/lib/dating-1on1-priority";
import { readDeckInterest } from "@/lib/dating-1on1-recommendation-interest";
import { getOneOnOneCandidateAvailability } from "@/lib/dating-1on1-candidate-availability";
import { partialRecommendationPage, type PartialRefreshChange } from "@/lib/dating-1on1-partial-refresh";
import { preferredFitDistance, preferredFitDonors, preferredFitOverlay } from "@/lib/dating-1on1-preferred-fit";
import { dailyRotationAt, isDailyRotationEnabled } from "@/lib/dating-1on1-daily";
import { rankBalancedSingleCandidateReplacements } from "@/lib/dating-1on1-best-fit";
import {
  applySingleCandidateSwaps, rankUnseenSingleCandidates, readSingleCandidateSwaps, repeatSingleCandidateIds,
  resolvePreviouslyDeliveredUsers, singleCandidateGenerationKey, singleCandidateWidened,
  SINGLE_REFRESH_PHOTO_CHECK_BATCH, SINGLE_REFRESH_VALIDATION_BATCH,
  type SingleCandidateRefreshRequest,
} from "@/lib/dating-1on1-single-refresh";
import { createHash } from "node:crypto";

const RECOMMENDATION_LIMIT = 10;
const FAVORITE_TABLE = "dating_1on1_candidate_favorites";
const RECOMMENDATION_REFRESH_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const ACTIVE_PAIR_STATES = new Set<string>(DATING_ONE_ON_ONE_MATCH_ACTIVE_PAIR_STATES);
const RECYCLABLE_PAIR_STATES = new Set(["source_skipped", "admin_canceled"]);

type RecommendationCard = RecommendationCardRow & {
  age: number | null;
  plus_expires_at?: string | null;
  last_active_at?: string | null;
};
type RefreshEventRow = {
  card_id: string;
  refreshed_at: string;
  quota_refunded_at?: string | null;
};
type FavoriteRow = {
  source_card_id: string;
  candidate_card_id: string;
  created_at: string;
};

function getRefreshAvailability(
  refreshEvents: string[],
  legacyRefreshUsedAt: string | null | undefined,
  refreshLimit: number,
  refundedEvents: string[] = []
) {
  const nowMs = Date.now();
  const windowStartMs = nowMs - RECOMMENDATION_REFRESH_COOLDOWN_MS;
  const refundedTimes = new Set(refundedEvents.map((value) => Date.parse(value)));
  const refreshTimes = refreshEvents
    .map((value) => Date.parse(value))
    .filter((value) => Number.isFinite(value) && value > windowStartMs && !refundedTimes.has(value))
    .sort((a, b) => a - b);

  if (refreshTimes.length === 0 && legacyRefreshUsedAt) {
    const legacyRefreshMs = Date.parse(legacyRefreshUsedAt);
    if (Number.isFinite(legacyRefreshMs) && legacyRefreshMs > windowStartMs && !refundedTimes.has(legacyRefreshMs)) {
      refreshTimes.push(legacyRefreshMs);
    }
  }

  const usedCount = refreshTimes.length;
  const remainingCount = Math.max(refreshLimit - usedCount, 0);
  // After Plus expires, usage can exceed the new limit. Wait until enough
  // charges expire to free a slot, not merely until the oldest charge expires.
  const nextChargeMs = refreshTimes[Math.max(0, usedCount - refreshLimit)];
  const nextRefreshMs = remainingCount === 0 && nextChargeMs != null
    ? nextChargeMs + RECOMMENDATION_REFRESH_COOLDOWN_MS
    : null;
  return {
    refreshUsed: usedCount > 0,
    refreshUsedCount: usedCount,
    refreshRemaining: remainingCount,
    refreshLimit,
    canRefreshNow: remainingCount > 0,
    nextRefreshAt: nextRefreshMs ? new Date(nextRefreshMs).toISOString() : null,
  };
}

function isMissingRefreshEventSchema(error: unknown) {
  const message = String((error as { message?: unknown } | null)?.message ?? error ?? "").toLowerCase();
  return message.includes("dating_1on1_recommendation_refresh_events") || message.includes("schema cache");
}

function isMissingFavoriteSchema(error: unknown) {
  const code = String((error as { code?: unknown } | null)?.code ?? "");
  const message = String((error as { message?: unknown } | null)?.message ?? error ?? "").toLowerCase();
  return code === "42P01" || code === "PGRST205" || message.includes(FAVORITE_TABLE) || message.includes("schema cache");
}

export type RecommendationRefreshPlan = {
  visible_changes?: { fresh: number; rotated: number };
  source_card_id: string;
  expected_refresh_used_at: string | null;
  refresh_at: string;
  changed_candidate_count: number;
  rotated_candidate_count: number;
  refresh_limit: number;
  refresh_used_count: number;
  refresh_remaining: number;
  refresh_bonus_remaining: number;
  next_refresh_at: string | null;
  plus_active: boolean;
  persist_page: boolean;
  single_swap_revision?: { count: number; latestAt: string | null };
  source_profile_key: string;
  main_candidate_ids: string[];
  extra_candidate_ids: string[];
  partial?: {
    expected_main: string[]; expected_extra: string[]; repeats: number; changes: PartialRefreshChange[];
    profiles: Array<{ id: string; user_id: string; sex: string; birth_year: number; region: string; status: string; phone_key: string }>;
  };
  monitor?: {
    before_candidate_ids: string[];
    before_user_ids: string[];
    after_user_ids: string[];
    pool_count: number;
    safe_local_change: boolean;
    widened_count: number;
    age_mismatch_count: number;
  };
};

type RecommendationExpansion = { candidateIds?: readonly string[]; winter?: { sourceCardId?: string; countOnly?: boolean } };

// Only server code may request a plan. Public GET has no seed/preview overrides.
// Both display and consumption use exactly the same safety filters and ranking.
export async function loadOneOnOneRecommendations(admin: ReturnType<typeof createAdminClient>, user: { id: string },
  refreshPlan?: { sourceCardId: string; at: string; partialRepair?: boolean; previewOnly?: boolean; ageRange?: CandidateAgeRange }, expansion?: RecommendationExpansion,
  singleRefresh?: SingleCandidateRefreshRequest, display?: "home" | "spotlight") {
  if ([refreshPlan, expansion, singleRefresh, display].filter(Boolean).length > 1) throw new Error("Conflicting recommendation actions.");
  const nowMs = refreshPlan ? Date.parse(refreshPlan.at) : singleRefresh ? Date.parse(singleRefresh.plannedAt) : Date.now();
  const availabilityOnly = singleRefresh?.mode === "availability";
  const winter = expansion?.winter;
  const isNewExpansion = Boolean(expansion && !expansion.candidateIds);
  const staleSingle = () => NextResponse.json({ code: "SINGLE_REFRESH_STALE", error: "추천 목록이 달라졌어요. 다시 불러와 주세요." }, { status: 409 });
  const unavailableSingle = () => NextResponse.json({ code: "SINGLE_REFRESH_UNAVAILABLE", error: "새 후보를 잠시 확인하지 못했어요." }, { status: 503 });
  const unavailableWinter = () => NextResponse.json({ code: "WINTER_UNAVAILABLE", error: "겨울 후보를 잠시 확인하지 못했어요." }, { status: 503 });
  const unavailableExpansion = () => winter ? unavailableWinter()
    : NextResponse.json({ error: "새 후보 이력을 확인하지 못했어요. 다시 시도해 주세요." }, { status: 503 });
  let ownRows: RecommendationCardRow[];
  let candidateRows: RecommendationCardRow[];
  let profiles: Awaited<ReturnType<typeof fetchRecommendationProfiles>>;
  try {
    ownRows = await fetchActiveRecommendationRows(admin, { userId: user.id });
    // No application means no candidate scans, subscriptions, photos or block lookups.
    if (ownRows.length === 0) return singleRefresh ? staleSingle() : NextResponse.json({ items: [] });
    // Only the newest active application determines the source's gender.
    ownRows = ownRows.slice(0, 1);
    if (singleRefresh && singleRefresh.sourceCardId !== ownRows[0].id) return staleSingle();
    if (winter?.sourceCardId && winter.sourceCardId !== ownRows[0].id) return NextResponse.json({ code: "WINTER_SOURCE_CHANGED" }, { status: 409 });
    if (parseDatingBirthYear(ownRows[0].birth_year, nowMs) == null) {
      return NextResponse.json({ error: DATING_AGE_INELIGIBLE_MESSAGE, code: "DATING_AGE_INELIGIBLE" }, { status: 403 });
    }
    const sexes = [...new Set(ownRows.map((row) => row.sex === "male" ? "female" as const : "male" as const))];
    candidateRows = await fetchActiveRecommendationRows(admin, { sexes, excludeUserId: user.id });
    profiles = await fetchRecommendationProfiles(admin, [user.id, ...candidateRows.map((row) => row.user_id)]);
  } catch (error) {
    console.error("[GET /api/dating/1on1/recommendations/my] cards failed", error);
    return NextResponse.json({ error: "Failed to load eligible cards." }, { status: 500 });
  }
  if (!profiles.has(user.id) || profiles.get(user.id)?.banned) {
    return NextResponse.json({ error: "Account is not eligible for recommendations." }, { status: 403 });
  }
  if ((expansion || singleRefresh) && !profiles.get(user.id)?.phone) {
    return NextResponse.json({ error: "휴대폰 인증 상태를 확인한 뒤 다시 시도해 주세요." }, { status: 403 });
  }
  const normalize = (row: RecommendationCardRow): RecommendationCard => ({
    ...row,
    age: toDatingOneOnOneAge(row.birth_year),
    phone: profiles.get(row.user_id)?.phone ?? row.phone,
    last_active_at: latestRecommendationActivity(nowMs, row.recommendation_refresh_used_at, profiles.get(row.user_id)?.lastActiveAt),
  });
  const mySourceCards = ownRows.map(normalize);
  // Preserve the full eligible opposite-sex pool, with only small ranking fields.
  // Do not arbitrarily drop older profiles to make the query look faster.
  const candidateUniverse = dedupeOneOnOneCardsByIdentity(candidateRows
    .filter((row) => profiles.has(row.user_id) && !profiles.get(row.user_id)?.banned)
    .map(normalize)).filter((row) => parseDatingBirthYear(row.birth_year, nowMs) != null);

  const sourceCardIds = mySourceCards.map((card) => card.id);
  const adminRecommendationDate = getKstDateString();
  const refreshEventsByCardId = new Map<string, string[]>();
  const refundedEventsByCardId = new Map<string, string[]>();

  const [initialRefreshEventsRes, recoveryRes, impressionResult, bonusRemaining, savedPageResult, recentPages, singleSwapRead] = await Promise.all([
    admin.from("dating_1on1_recommendation_refresh_events")
      .select("card_id,refreshed_at,quota_refunded_at")
      .in("card_id", sourceCardIds)
      .gt("refreshed_at", new Date(nowMs - RECOMMENDATION_REFRESH_HISTORY_MS).toISOString())
      .order("refreshed_at", { ascending: true }),
    // Primary-key lookup of at most one server-only, already-applied correction.
    admin.from("dating_1on1_recommendation_recoveries")
      .select("card_id,refreshed_at")
      .eq("user_id", user.id)
      .eq("card_id", sourceCardIds[0])
      .maybeSingle(),
    readCandidateImpressions(admin, user.id, nowMs).catch(() => null),
    // The availability hint is independent of paid/bonus full-page usage.
    (availabilityOnly || winter) ? 0 : readRefreshCompensation(admin, user.id).catch(() => null),
    readRecommendationPage(admin, user.id).catch(() => null),
    readRecommendationHistory(admin, user.id, nowMs).catch(() => null),
    !refreshPlan?.partialRepair && (refreshPlan || profiles.get(user.id)?.phone) ? readSingleCandidateSwaps(admin, user.id) : null,
  ]);
  const singleSwaps = singleSwapRead?.kind === "ready" ? singleSwapRead.rows : null;
  if (singleRefresh && (!singleSwaps || !impressionResult?.available || !Number.isFinite(nowMs))) return unavailableSingle();
  if (isNewExpansion && (!singleSwaps || !impressionResult?.available || !savedPageResult?.available || !recentPages))
    return unavailableExpansion();
  if (refreshPlan && !refreshPlan.partialRepair && (singleSwapRead?.kind === "error" ||
    (singleSwapRead?.kind === "ready" && !savedPageResult?.available))) {
    return NextResponse.json({ error: "최근 후보 교체 기록을 확인하지 못했어요. 새로고침 횟수는 그대로예요." }, { status: 503 });
  }
  if (recentPages === null) {
    return NextResponse.json({ error: "최근 후보 이력을 확인하지 못했어요. 횟수는 사용하지 않았으니 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
  if (!savedPageResult) {
    return NextResponse.json({ error: "현재 후보 명단을 확인하지 못했어요. 횟수는 사용하지 않았으니 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
  if (bonusRemaining === null) {
    return NextResponse.json({ error: "새로고침 이용 횟수를 확인하지 못했어요. 횟수는 사용하지 않았으니 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
  if (!impressionResult && (refreshPlan || expansion)) {
    return NextResponse.json({ error: "확인한 후보 이력을 불러오지 못했어요. 횟수는 사용하지 않았으니 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
  if (refreshPlan?.partialRepair && (!impressionResult?.available || !savedPageResult.page))
    return NextResponse.json({ error: "Partial repair needs a saved page and actual impressions." }, { status: 409 });
  const partialExpansionIds = new Set<string>();
  if (refreshPlan?.partialRepair) {
    // Maintenance is conservative even if the paid expansion feature is OFF.
    const seen = await admin.from(EXPANSION_TABLE).select("candidate_ids").eq("user_id", user.id)
      .gte("day_key", getKstDateString(new Date(nowMs - 30 * 86400000)));
    if (seen.error) return NextResponse.json({ error: "Expansion history unavailable." }, { status: 503 });
    for (const row of seen.data ?? []) for (const id of row.candidate_ids ?? []) partialExpansionIds.add(id);
  }
  const candidateIdsByUser = new Map<string, string[]>();
  for (const card of candidateUniverse) {
    const ids = candidateIdsByUser.get(card.user_id) ?? [];
    ids.push(card.id); candidateIdsByUser.set(card.user_id, ids);
  }
  const observations = (impressionResult?.rows ?? []).flatMap(row =>
    (candidateIdsByUser.get(row.candidate_user_id) ?? []).map(id => ({ id, at: Date.parse(row.first_seen_at) })));
  // A delivery can precede (or never get) a browser acknowledgement. Use the
  // already loaded receipts for ranking only, never as proof of an actual view.
  // Each generation still ignores deliveries at or after its own cutoff.
  const rankingObservations = [...observations];
  for (const page of recentPages ?? []) {
    for (const id of page.ids) rankingObservations.push({ id, at: page.at });
  }
  for (const swap of singleSwaps ?? []) {
    const at = Date.parse(swap.created_at);
    rankingObservations.push({ id: swap.from_candidate_card_id, at });
    for (const id of candidateIdsByUser.get(swap.to_candidate_user_id) ?? []) rankingObservations.push({ id, at });
  }
  // Rolling deployment: before the additive SQL is installed there are no refunds.
  // Only a confirmed missing-column error may fall back; other read failures fail closed.
  const missingRefundColumn = initialRefreshEventsRes.error?.code === "42703" &&
    initialRefreshEventsRes.error.message.includes("quota_refunded_at");
  const refreshEventsRes = missingRefundColumn
    ? await admin.from("dating_1on1_recommendation_refresh_events").select("card_id,refreshed_at")
      .in("card_id", sourceCardIds)
      .gt("refreshed_at", new Date(nowMs - RECOMMENDATION_REFRESH_HISTORY_MS).toISOString())
      .order("refreshed_at", { ascending: true })
    : initialRefreshEventsRes;
  if (recoveryRes.error && !["42P01", "PGRST205"].includes(recoveryRes.error.code)) {
    console.warn("[GET /api/dating/1on1/recommendations/my] optional recovery unavailable", recoveryRes.error);
  }
  if ((refreshPlan || expansion) && recoveryRes.error) {
    return NextResponse.json({ error: "후보 이력을 확인하지 못했습니다. 횟수는 사용하지 않았으니 잠시 후 다시 시도해 주세요." }, { status: 503 });
  }
  if (refreshEventsRes.error && (refreshPlan || expansion || !isMissingRefreshEventSchema(refreshEventsRes.error))) {
    console.error("[GET /api/dating/1on1/recommendations/my] refresh events failed", refreshEventsRes.error);
    return NextResponse.json({ error: "Failed to load recommendation refresh usage." }, { status: 500 });
  }
  for (const row of (refreshEventsRes.data ?? []) as RefreshEventRow[]) {
    const events = refreshEventsByCardId.get(row.card_id) ?? [];
    events.push(row.refreshed_at);
    refreshEventsByCardId.set(row.card_id, events);
    // Preserve the original recommendation seeds; refund only the quota charge.
    if (row.quota_refunded_at) {
      const refunded = refundedEventsByCardId.get(row.card_id) ?? [];
      refunded.push(row.refreshed_at);
      refundedEventsByCardId.set(row.card_id, refunded);
    }
  }

  const favoriteRowsRes = await admin
    .from(FAVORITE_TABLE)
    .select("source_card_id,candidate_card_id,created_at")
    .eq("user_id", user.id)
    .in("source_card_id", sourceCardIds)
    .order("created_at", { ascending: false });
  let favoriteRows: FavoriteRow[] = [];
  if (favoriteRowsRes.error) {
    if (refreshPlan || expansion || singleRefresh) {
      return NextResponse.json({ error: "찜한 후보를 확인하지 못했습니다. 횟수는 사용하지 않았으니 잠시 후 다시 시도해 주세요." }, { status: 503 });
    }
    if (!isMissingFavoriteSchema(favoriteRowsRes.error)) {
      console.error("[GET /api/dating/1on1/recommendations/my] favorites failed", favoriteRowsRes.error);
    }
  } else {
    favoriteRows = (favoriteRowsRes.data ?? []) as FavoriteRow[];
  }

  const allCandidateUserIds = [...new Set([user.id, ...candidateUniverse.map((card) => card.user_id)])];
  const profilePhoneMap = new Map([...profiles].flatMap(([userId, profile]) => profile.phone ? [[userId, profile.phone] as const] : []));
  let plusByUserId: Awaited<ReturnType<typeof getActiveOneOnOnePlusByUserIds>>;
  let activityByUserId: Map<string, string>;
  let recentResponders = new Set<string>();
  const starterActiveUsers = !refreshPlan && !singleRefresh && !expansion && isRecentStarterDate(mySourceCards[0].created_at, nowMs)
    ? new Set<string>() : null;
  let pairRows: OneOnOnePairHistory[];
  let phoneBlockMap: Awaited<ReturnType<typeof getOneOnOnePhoneBlockMapForUsers>>;
  let adminUserBlockPairSet: Awaited<ReturnType<typeof getOneOnOneAdminUserBlockPairSetForUsers>>;
  let contactBlockMap: Awaited<ReturnType<typeof getDatingContactBlockMapForUsers>>;
  let blockedUserIds: Awaited<ReturnType<typeof getDatingBlockedUserIds>>;
  let hiddenCandidates: Awaited<ReturnType<typeof readCandidateHides>>;
  try {
    [
      pairRows,
      phoneBlockMap,
      adminUserBlockPairSet,
      contactBlockMap,
      blockedUserIds,
      plusByUserId,
      activityByUserId,
      hiddenCandidates,
    ] = await Promise.all([
      fetchOneOnOnePairHistory(admin, user.id),
      getOneOnOnePhoneBlockMapForUsers(admin, allCandidateUserIds),
      getOneOnOneAdminUserBlockPairSetForUsers(admin, [user.id]),
      getDatingContactBlockMapForUsers(admin, allCandidateUserIds),
      getDatingBlockedUserIds(admin, user.id),
      getActiveOneOnOnePlusByUserIds(admin, allCandidateUserIds),
      fetchRecommendationActivity(admin, candidateUniverse.map((card) => card.user_id), nowMs, recentResponders).catch((error) => {
        // GET can degrade gracefully, but a quota write needs the full ranking
        // context. Otherwise recovering optional reads could undo the predicted change.
        if (refreshPlan || expansion) throw error;
        // Activity is a ranking hint, not an eligibility check. Keep recommendations
        // available if this optional signal is unavailable; safety queries still fail closed.
        console.warn("[GET /api/dating/1on1/recommendations/my] activity unavailable", error);
        recentResponders = new Set(); // Also discard partial batches still finishing in parallel.
        return new Map<string, string>();
      }),
      readCandidateHides(admin, user.id),
    ]);
  } catch (error) {
    console.error("[GET /api/dating/1on1/recommendations/my] recommendation context failed", error);
    return NextResponse.json({ error: "Failed to load recommendation context." }, { status: 500 });
  }

  for (const card of [...mySourceCards, ...candidateUniverse]) {
    card.plus_expires_at = plusByUserId.get(card.user_id)?.expires_at ?? null;
    card.last_active_at = latestRecommendationActivity(nowMs, card.last_active_at, activityByUserId.get(card.user_id));
    if (starterActiveUsers && isRecentStarterDate(card.last_active_at, nowMs)) starterActiveUsers.add(card.user_id);
  }

  const activeUserIds = new Set<string>();
  const handledUserIds = new Set<string>();
  const lastHandledAtByUserId = new Map<string, number>();
  const permanentlyRejectedUserIds = new Set<string>();
  for (const row of pairRows) {
    const otherUserId = row.source_user_id === user.id ? row.candidate_user_id : row.source_user_id;
    if ((DATING_ONE_ON_ONE_MATCH_PERMANENT_REJECTION_STATES as readonly string[]).includes(row.state)) {
      permanentlyRejectedUserIds.add(otherUserId);
    }
    if (ACTIVE_PAIR_STATES.has(row.state)) {
      activeUserIds.add(otherUserId);
      continue;
    }
    if (RECYCLABLE_PAIR_STATES.has(row.state)) {
      handledUserIds.add(otherUserId);
      const basis = row.updated_at ?? row.created_at;
      const parsed = Date.parse(basis ?? "");
      // Unknown timestamps retain the conservative recent-history treatment.
      const endedAt = Number.isFinite(parsed) ? Math.min(nowMs, parsed) : nowMs;
      lastHandledAtByUserId.set(otherUserId, Math.max(lastHandledAtByUserId.get(otherUserId) ?? 0, endedAt));
    }
  }
  const candidateRevisitTimes = new Map(candidateUniverse.map((card) => [card.id, lastHandledAtByUserId.get(card.user_id)]));
  const hiddenUserIds = new Set(hiddenCandidates.rows.map(row => row.candidate_user_id));
  const notHidden = (card: RecommendationCard) => !hiddenUserIds.has(card.user_id);
  const hiddenCardIds = [...new Set([
    ...hiddenCandidates.rows.flatMap(row => row.candidate_card_id ? [row.candidate_card_id] : []),
    ...candidateUniverse.filter(card => hiddenUserIds.has(card.user_id)).map(card => card.id),
  ])];

  // Treat receipts of recommendations already shown anywhere, not only browser
  // impression acknowledgements, as exposure. Resolve historical cards to stable
  // member IDs so re-registering a photo/profile cannot become a new person.
  const expansionExposedUsers = new Set<string>();
  if (isNewExpansion) {
    if (!hiddenCandidates.available) return unavailableExpansion();
    try {
      const history = await admin.from(EXPANSION_TABLE).select("candidate_ids,day_key").eq("user_id", user.id)
        .gte("day_key", getKstDateString(new Date(nowMs - 30 * 86400000))).lt("day_key", adminRecommendationDate).limit(31);
      if (history.error) return unavailableExpansion();
      const delivered = new Map<string, number>();
      const record = (ids: readonly string[], at: number) => { for (const id of ids) delivered.set(id, at); };
      for (const page of recentPages ?? []) record(page.ids, page.at);
      if (savedPageResult.page) record([...savedPageResult.page.main_candidate_ids, ...savedPageResult.page.extra_candidate_ids],
        Date.parse(savedPageResult.page.refreshed_at));
      for (const row of history.data ?? []) record(row.candidate_ids, Date.parse(`${row.day_key}T00:00:00+09:00`));
      for (const swap of singleSwaps ?? []) {
        record([swap.from_candidate_card_id], Date.parse(swap.created_at));
        expansionExposedUsers.add(swap.to_candidate_user_id);
      }
      const { owners } = await resolvePreviouslyDeliveredUsers(admin, delivered, candidateUniverse);
      for (const userId of owners.values()) expansionExposedUsers.add(userId);
      for (const row of impressionResult?.rows ?? []) expansionExposedUsers.add(row.candidate_user_id);
      for (const userId of handledUserIds) expansionExposedUsers.add(userId);
    } catch {
      return unavailableExpansion();
    }
  }

  const unavailableCardIds = new Set<string>();
  const pageGenerationTimes = new Map<string, number>();
  const singleRefreshGenerations = new Map<string, string>();
  const singleRefreshPools = new Map<string, RecommendationCard[]>();
  const singleRefreshBaseOccupants = new Map<string, RecommendationCard[]>();
  const singleRefreshDonors = new Map<string, Map<string, RecommendationCard>>();
  const preferredFitFallbacks = new Map<string, Map<string, { donor: RecommendationCard; key: string }>>();
  const preferredFitAccounting = new Set<string>();
  const uncertainFitPeople = new Set<string>();
  const visibleMainForRefresh = new Map<string, RecommendationCard[]>();
  const preferredFitHistoryMs = 30 * 86400000;
  const preferredFitObservations = (impressionResult?.rows ?? []).map(row => ({
    userId: row.candidate_user_id, at: Date.parse(row.first_seen_at),
  }));
  let shouldReadPreferredFit = false;
  let preferredFitIncomplete = false;
  let preferredFitPhotoExhausted = false;
  let preferredFitDeliveries: { userId: string; at: number }[] | undefined;
  const preferredFitAvailable = !refreshPlan?.partialRepair && !expansion && impressionResult?.available &&
    savedPageResult.available && recentPages !== undefined && singleSwaps !== null &&
    hiddenCandidates.available && !favoriteRowsRes.error && !recoveryRes.error;
  // Missing receipts can be tolerated by legacy reads, but must never
  // translate into a misleading stock estimate (including a false zero).
  if (refreshPlan?.previewOnly && !preferredFitAvailable) return NextResponse.json({}, { status: 503 });
  let partialResult: ReturnType<typeof partialRecommendationPage> | undefined;
  const buildItems = (simulateRefresh = false) => mySourceCards.map((sourceCard) => {
    const handledPairIds = new Set(candidateUniverse.filter((card) => handledUserIds.has(card.user_id)).map((card) => card.id));
    const sourcePhone = sourceCard.phone ? normalizePhoneForOneOnOneBlock(sourceCard.phone) : "";
    const candidates = candidateUniverse.filter((candidateCard) => {
      if (unavailableCardIds.has(candidateCard.id)) return false;
      if (candidateCard.id === sourceCard.id) return false;
      if (candidateCard.user_id === sourceCard.user_id) return false;
      const candidatePhone = candidateCard.phone
        ? normalizePhoneForOneOnOneBlock(candidateCard.phone)
        : "";
      if (sourcePhone && candidatePhone === sourcePhone) return false;
      if (candidateCard.sex === sourceCard.sex) return false;
      if (blockedUserIds.has(candidateCard.user_id)) return false;
      if (permanentlyRejectedUserIds.has(candidateCard.user_id)) return false;
      if (activeUserIds.has(candidateCard.user_id)) return false;
      if (
        isOneOnOnePhoneBlockedPair({
          sourceUserId: sourceCard.user_id,
          sourcePhone: profilePhoneMap.get(sourceCard.user_id) ?? sourceCard.phone,
          candidateUserId: candidateCard.user_id,
          candidatePhone: profilePhoneMap.get(candidateCard.user_id) ?? candidateCard.phone,
          blockMap: phoneBlockMap,
        })
      ) {
        return false;
      }
      if (
        isDatingContactPhoneBlockedPair({
          sourceUserId: sourceCard.user_id,
          sourcePhone: profilePhoneMap.get(sourceCard.user_id) ?? sourceCard.phone,
          candidateUserId: candidateCard.user_id,
          candidatePhone: profilePhoneMap.get(candidateCard.user_id) ?? candidateCard.phone,
          blockMap: contactBlockMap,
        })
      ) {
        return false;
      }
      if (
        isOneOnOneAdminUserBlockedPair({
          sourceUserId: sourceCard.user_id,
          candidateUserId: candidateCard.user_id,
          pairSet: adminUserBlockPairSet,
        })
      ) {
        return false;
      }
      return (
        candidateCard.status === "submitted" ||
        candidateCard.status === "reviewing" ||
        candidateCard.status === "approved"
      );
    });

    const favoriteIds = new Set(
      favoriteRows.filter((row) => row.source_card_id === sourceCard.id).map((row) => row.candidate_card_id),
    );
    const favoriteCandidates = favoriteRows
      .filter((row) => row.source_card_id === sourceCard.id)
      .flatMap((row) => candidates.find((candidate) => candidate.id === row.candidate_card_id) ?? []);
    const unsavedCandidates = candidates.filter((candidate) => !favoriteIds.has(candidate.id)).map((candidate) => ({
      ...candidate,
      recently_responded: recentResponders.has(candidate.user_id),
      last_handled_at: candidateRevisitTimes.get(candidate.id) != null
        ? new Date(candidateRevisitTimes.get(candidate.id)!).toISOString() : null,
    }));
    const defaultPageAt = Date.parse(`${adminRecommendationDate}T00:00:00+09:00`);
    const activeRefresh = getActiveRecommendationRefresh(sourceCard.recommendation_refresh_used_at, nowMs);
    const refreshSeeds = [...(refreshEventsByCardId.get(sourceCard.id) ?? [])];
    if (
      activeRefresh &&
      !refreshSeeds.some((value) => Math.abs(Date.parse(value) - Date.parse(activeRefresh)) <= 5_000)
    ) {
      // Compatibility for a card refreshed before the event table migration.
      refreshSeeds.push(activeRefresh);
      refreshSeeds.sort((a, b) => Date.parse(a) - Date.parse(b));
    }

    const recoverySeed = getRecommendationRecoverySeed(recoveryRes.error ? null : recoveryRes.data?.refreshed_at, nowMs);
    if (recoverySeed) refreshSeeds.push(recoverySeed);
    const savedPage = savedPageResult.page;
    const savedPageAt = Date.parse(savedPage?.refreshed_at ?? "");
    const recoveryAt = Date.parse(recoveryRes.error ? "" : recoveryRes.data?.refreshed_at ?? "");
    // Quota expires after 24 hours; the last committed candidate page does not.
    // Its source pointer/settings and safety filters, not quota availability,
    // determine whether it can be restored on a later visit.
    const hasSavedPage = savedPage && savedPage.source_card_id === sourceCard.id &&
      Number.isFinite(savedPageAt) && savedPageAt <= nowMs &&
      savedPageAt === Date.parse(sourceCard.recommendation_refresh_used_at ?? "") &&
      savedPage.source_profile_key === recommendationSourceKey(sourceCard) &&
      // A newer operator correction supersedes this receipt even after its
      // bounded historical replay window expires.
      !(Number.isFinite(recoveryAt) && recoveryAt <= nowMs && recoveryAt > savedPageAt);
    if (simulateRefresh && refreshPlan && sourceCard.id === refreshPlan.sourceCardId && !savedPageResult?.available) refreshSeeds.push(refreshPlan.at);
    const hasActiveRefresh = refreshSeeds.some((seed) => getActiveRecommendationRefresh(seed, nowMs));
    // Initial/legacy pages are reconstructed on GET. Removing today's hidden
    // people BEFORE ranking refilled them for free on every reload. Keep their
    // slots in this generation, then filter them from the final response.
    // A subsequent explicit refresh (or normal new daily generation) uses the
    // preferences already in effect at its generation time and can fill again.
    const pageAt = hasSavedPage ? savedPageAt : hasActiveRefresh
      ? Math.max(...refreshSeeds.filter(seed => getActiveRecommendationRefresh(seed, nowMs)).map(Date.parse)) : defaultPageAt;
    if (!simulateRefresh) pageGenerationTimes.set(sourceCard.id, pageAt);
    const hiddenAtGeneration = candidateHideUserIdsAt(hiddenCandidates.rows, pageAt);
    const replayCandidates = unsavedCandidates.filter(card => !hiddenAtGeneration.has(card.user_id));
    const selectionCandidates = unsavedCandidates.filter(notHidden);
    // Reconstruct the daily base as of midnight before adding arrivals. Sorting
    // new cards into that base first could displace a hidden slot and refill it.
    const defaultPool = hasActiveRefresh ? replayCandidates : replayCandidates.filter(card => {
      const created = Date.parse(card.created_at);
      return !Number.isFinite(created) || created <= defaultPageAt;
    });
    const defaultSortedCandidates = sortCandidatesForSource(sourceCard, defaultPool, `${adminRecommendationDate}:default`, nowMs);
    const dailyObservedIds = observedCandidateIdsAt(rankingObservations, defaultPageAt);
    let defaultRecommendations = dailyObservedIds.size ? takeObservedRecommendations(sourceCard, defaultSortedCandidates,
      RECOMMENDATION_LIMIT, dailyObservedIds, new Set(), handledPairIds, nowMs) : takeBalancedRecommendations(
      sourceCard,
      defaultSortedCandidates,
      RECOMMENDATION_LIMIT,
      handledPairIds,
      nowMs
    );
    if (!hasActiveRefresh) {
      // Saved/legacy refresh pages already promote eligible new arrivals. Apply
      // the same bounded priority to daily pages, without a write or quota use.
      // Freeze observations at generation time so acknowledging views cannot
      // reshuffle candidates, and preserve empty slots created by hiding.
      defaultRecommendations = includeNewRelevantCandidates(sourceCard, replayCandidates, defaultRecommendations,
        defaultPageAt, nowMs, RECOMMENDATION_LIMIT, handledPairIds, undefined, dailyObservedIds, true,
        new Set(replayCandidates.filter(card => !notHidden(card)).map(card => card.id)));
    }
    const recentHandledIds = new Set(unsavedCandidates.filter((card) => isRecentlyHandledCandidate(card, nowMs)).map((card) => card.id));
    // Once an exact page and real observations exist, replaying 32 historical
    // pages only to throw them away adds CPU cost and no information.
    const replay = hasSavedPage && observations.length > 0
      ? { recommendations: [] as typeof defaultRecommendations, extraRecommendations: [] as typeof defaultRecommendations,
        shownIds: observedCandidateIdsAt(observations, nowMs) }
      : replayRecommendationRefreshes(sourceCard, replayCandidates,
      defaultRecommendations, hasActiveRefresh ? refreshSeeds : [], handledPairIds, RECOMMENDATION_LIMIT, nowMs,
      { limit: ONE_ON_ONE_FREE_EXTRA_CANDIDATES, excludeIds: recentHandledIds }, rankingObservations);
    let recommendations: RecommendationCard[] = hasActiveRefresh ? replay.recommendations : defaultRecommendations;
    let adminRecommendations: RecommendationCard[] = replay.extraRecommendations;
    const pageContext = { handled: handledPairIds, extraExcluded: recentHandledIds, observations: rankingObservations,
      limit: RECOMMENDATION_LIMIT, extraLimit: ONE_ON_ONE_FREE_EXTRA_CANDIDATES, recentPages: recentPages ?? undefined };
    if (hasSavedPage) {
      // Retain hidden slots only in this already-saved page; final filtering
      // removes them without hiding becoming an implicit charged refresh.
      const savedIds = new Set([...savedPage.main_candidate_ids, ...savedPage.extra_candidate_ids]);
      const restored = restoreRecommendationPage(sourceCard, unsavedCandidates.filter(card => notHidden(card) || savedIds.has(card.id)), savedPage, nowMs, pageContext);
      recommendations = restored.recommendations;
      adminRecommendations = restored.extraRecommendations;
    }
    const canonicalMain = recommendations;
    const generation = !simulateRefresh && singleSwaps
      ? singleCandidateGenerationKey(sourceCard, pageAt, sourceCard.recommendation_refresh_used_at) : null;
    const generationSwaps = generation ? singleSwaps?.filter(row => row.generation_key === generation) ?? [] : [];
    let preferredFitApplied = false;
    if (!simulateRefresh) {
      preferredFitFallbacks.delete(sourceCard.id);
      visibleMainForRefresh.delete(sourceCard.id);
    }
    // A fresh receipt must survive the GET following a manual refresh. The
    // default age overlay cannot tell a deliberately selected age from an
    // outlier. Keep automatic tuning off for the first 30 minutes of a saved
    // page; safety, visibility checks and manual swaps still run as usual.
    const justRefreshed = hasSavedPage && nowMs - pageAt < 30 * 60_000;
    if (!simulateRefresh && !justRefreshed && preferredFitAvailable && !preferredFitPhotoExhausted) {
      // Hold a generation's chosen slots when a member hides a candidate.
      // Candidates hidden before this page formed were never available to it.
      const main = canonicalMain.filter(card => !hiddenAtGeneration.has(card.user_id));
      if (Number.isFinite(pageAt) && pageAt <= nowMs && pageAt >= nowMs - preferredFitHistoryMs && main.length > 0) {
        // A display-only cutoff, never a new page, quota or manual-swap generation.
        // The saved receipt itself is NOT evidence that its occupants were viewed.
        const cutoff = dailyRotationAt(nowMs);
        const daily = hasSavedPage && pageAt < cutoff && isDailyRotationEnabled(user.id) ? {
          at: cutoff,
          viewed: new Set(preferredFitObservations.filter(row =>
            row.at >= nowMs - preferredFitHistoryMs && row.at < cutoff).map(row => row.userId)),
        } : undefined;
        if (preferredFitDeliveries) {
          // Assess repetition on the canonical deck, not on the result of a
          // manual swap. Keep its selected seat and recipient out of the auto
          // changes without remapping the neighboring automatic assignments.
          const protectedDonors = new Set(generationSwaps.map(row => row.from_candidate_card_id));
          const protectedRecipients = new Set(generationSwaps.map(row => row.to_candidate_user_id));
          const changes = preferredFitOverlay(sourceCard, main, [...adminRecommendations, ...favoriteCandidates],
            replayCandidates.filter(card => !handledUserIds.has(card.user_id) && !protectedRecipients.has(card.user_id) &&
              profiles.get(card.user_id)?.phone),
            { deliveries: preferredFitDeliveries, observations: preferredFitObservations, pageAt, now: nowMs, daily })
            .filter(change => !protectedDonors.has(change.from.id) && notHidden(change.from));
          const replacements = new Map(changes.map(change => [change.from.id, change.to]));
          preferredFitFallbacks.set(sourceCard.id, new Map(changes.filter(change => notHidden(change.to)).map(change =>
            [change.to.id, { donor: change.from, key: recommendationSourceKey(change.to) }])));
          for (const change of changes) preferredFitAccounting.add(change.to.user_id);
          recommendations = recommendations.map(card => replacements.get(card.id) ?? card);
          preferredFitApplied = replacements.size > 0;
        } else {
          // First build is a no-I/O probe. Most lists don't need extra history.
          // A stored older page can prove repeat exposure even across revisions.
          const prior = daily?.viewed ?? new Set(preferredFitObservations.filter(row =>
            row.at >= nowMs - preferredFitHistoryMs && row.at < pageAt).map(row => row.userId));
          if (!daily) {
            const earlierCards = new Set(recentPages?.filter(page => page.at < pageAt && page.at >= nowMs - preferredFitHistoryMs)
              .flatMap(page => page.ids) ?? []);
            for (const card of main) if (earlierCards.has(card.id)) prior.add(card.user_id);
          }
          if (preferredFitDonors(sourceCard, main, prior, !!daily).length) {
            shouldReadPreferredFit = true;
            if (refreshPlan) for (const card of selectionCandidates)
              if (!handledUserIds.has(card.user_id) && preferredFitDistance(sourceCard, card, true) != null) uncertainFitPeople.add(card.user_id);
          }
        }
      }
    }
    if (generation && singleSwaps) {
      singleRefreshGenerations.set(sourceCard.id, generation);
      // Overlay manual choices on the same deck the member already saw. The
      // signed generation and all original report/exclusion checks are unchanged.
      const baseMain = recommendations.filter(notHidden);
      if (singleRefresh) singleRefreshBaseOccupants.set(sourceCard.id, [...canonicalMain, ...adminRecommendations, ...favoriteCandidates]);
      recommendations = applySingleCandidateSwaps(sourceCard, baseMain, [...adminRecommendations, ...favoriteCandidates],
        selectionCandidates, singleSwaps, generation);
      const placed = new Set(recommendations.map(card => card.id));
      const baseById = new Map(baseMain.map(card => [card.id, card]));
      const donors = new Map<string, RecommendationCard>();
      for (const swap of generationSwaps) {
        if (!placed.has(swap.to_candidate_card_id)) continue;
        const donor = baseById.get(swap.from_candidate_card_id);
        if (donor && !placed.has(donor.id)) donors.set(swap.to_candidate_card_id, donor);
      }
      singleRefreshDonors.set(sourceCard.id, donors);
      if (singleRefresh) singleRefreshPools.set(sourceCard.id, selectionCandidates.filter(card => !handledUserIds.has(card.user_id)));
    }
    if (!simulateRefresh && preferredFitApplied)
      visibleMainForRefresh.set(sourceCard.id, recommendations.filter(notHidden));
    if (simulateRefresh && refreshPlan && sourceCard.id === refreshPlan.sourceCardId && savedPageResult?.available) {
      const previous = { recommendations: refreshPlan.partialRepair ? recommendations.filter(notHidden)
        : visibleMainForRefresh.get(sourceCard.id) ?? recommendations.filter(notHidden), extraRecommendations: adminRecommendations.filter(notHidden) };
      const partial = refreshPlan.partialRepair ? partialRecommendationPage(sourceCard, selectionCandidates, previous,
        { ...pageContext, observations, expansionIds: partialExpansionIds }, pageAt, nowMs) : undefined;
      if (partial) partialResult = partial;
      const next = partial?.page ?? nextRecommendationPage(sourceCard, selectionCandidates, previous,
        refreshPlan.at, nowMs, { ...pageContext, ageRange: refreshPlan.ageRange }, replay.shownIds);
      recommendations = next.recommendations;
      adminRecommendations = next.extraRecommendations;
    }
    // Extras cannot overlap the current main page. Earlier pages are a soft
    // preference, not a reason to replace compatible local people with remote ones.
    const sourcePlus = plusByUserId.get(sourceCard.user_id) ?? null;
    const refreshLimit = sourcePlus ? ONE_ON_ONE_PLUS_REFRESH_LIMIT : ONE_ON_ONE_FREE_REFRESH_LIMIT;
    const refreshAvailability = getRefreshAvailability(
      refreshEventsByCardId.get(sourceCard.id) ?? [],
      sourceCard.recommendation_refresh_used_at,
      refreshLimit,
      refundedEventsByCardId.get(sourceCard.id) ?? []
    );
    const expansionExclusions = expansion ? new Set([...favoriteIds, ...recommendations.map(card => card.id), ...adminRecommendations.map(card => card.id),
      // A new batch should not recycle a known earlier page. A stored batch is
      // only revalidated, never reranked/refilled as history changes.
      ...(expansion.candidateIds ? [] : observations.length
        ? observedCandidateIdsAt(observations, nowMs) : replay.shownIds)]) : new Set<string>();
    const expansionPool = expansion ? unsavedCandidates.filter(card => notHidden(card) && profiles.get(card.user_id)?.phone) : [];
    const winterRepeated = winter ? getOneOnOneNewCandidateNotice({ source: sourceCard,
      visible: recommendations.filter(notHidden), observations, pageAt, nowMs }) != null : false;
    const expansionCandidates = winter
      ? winterRepeated ? selectWinterExpansionCandidates(sourceCard, expansionPool, expansionExclusions, expansionExposedUsers, nowMs) : []
      : expansion ? selectExpansionCandidates(sourceCard, expansionPool.filter(card => !expansionExposedUsers.has(card.user_id)),
        expansionExclusions, adminRecommendationDate, nowMs, expansion.candidateIds, { allowScarcityFallback: true }) : [];

    return {
      source_card_id: sourceCard.id,
      source_card_status: sourceCard.status,
      refresh_used: refreshAvailability.refreshUsed,
      refresh_used_at: sourceCard.recommendation_refresh_used_at ?? null,
      refresh_used_count: refreshAvailability.refreshUsedCount,
      refresh_remaining: refreshAvailability.refreshRemaining + bonusRemaining,
      refresh_bonus_remaining: bonusRemaining,
      refresh_limit: refreshAvailability.refreshLimit,
      next_refresh_at: bonusRemaining > 0 ? null : refreshAvailability.nextRefreshAt,
      can_refresh: refreshAvailability.canRefreshNow || bonusRemaining > 0,
      recovery_refresh_applied: Boolean(getActiveRecommendationRefresh(recoverySeed, nowMs)),
      candidate_pool_count: candidates.filter(notHidden).length,
      recommendation_availability: getOneOnOneCandidateAvailability({
        eligibleCount: selectionCandidates.length,
        hiddenCount: hiddenUserIds.size,
        excludedByHistoryCount: activeUserIds.size + permanentlyRejectedUserIds.size + blockedUserIds.size,
        favoriteCount: favoriteCandidates.filter(notHidden).length,
      }),
      hides_enabled: hiddenCandidates.available,
      hidden_candidate_ids: hiddenCardIds,
      plus: sourcePlus,
      favorite_candidates: favoriteCandidates.filter(notHidden),
      recommendations: recommendations.filter(notHidden),
      admin_recommendation_date: adminRecommendationDate,
      admin_recommendations: adminRecommendations.filter(notHidden),
      admin_recommendation_limit: ONE_ON_ONE_FREE_EXTRA_CANDIDATES,
      ...(expansion ? { expansion_candidates: expansionCandidates } : {}),
      ...(winter ? { winter_repeated: winterRepeated } : {}),
    };
  });

  try {
    let items = buildItems();
    if (shouldReadPreferredFit && recentPages && singleSwaps) {
      try {
        const learned = new Map<string, number>();
        const remember = (id: string, at: number) => {
          if (Number.isFinite(at) && at >= nowMs - preferredFitHistoryMs && at <= nowMs)
            learned.set(id, Math.min(learned.get(id) ?? Infinity, at));
        };
        for (const page of recentPages) for (const id of page.ids) remember(id, page.at);
        const saved = savedPageResult.page;
        if (saved) for (const id of [...saved.main_candidate_ids, ...saved.extra_candidate_ids]) remember(id, Date.parse(saved.refreshed_at));
        for (const swap of singleSwaps) remember(swap.from_candidate_card_id, Date.parse(swap.created_at));
        const expanded = await admin.from(EXPANSION_TABLE).select("candidate_ids,day_key", { count: "exact" }).eq("user_id", user.id)
          .gte("day_key", getKstDateString(new Date(nowMs - preferredFitHistoryMs))).limit(33);
        if ((expanded.error && !["42P01", "PGRST205"].includes(expanded.error.code)) ||
            (expanded.count ?? expanded.data?.length ?? 0) > 32) throw new Error("Incomplete extra candidate history");
        for (const batch of expanded.data ?? []) for (const id of batch.candidate_ids ?? [])
          // A date-only delivery at the history boundary may be inside the
          // rolling window. Keep it conservatively in the exclusion set.
          remember(id, Math.max(nowMs - preferredFitHistoryMs, Date.parse(`${batch.day_key}T00:00:00+09:00`)));
        const { owners } = await resolvePreviouslyDeliveredUsers(admin, learned, candidateUniverse);
        // A deleted historical card legitimately no longer has an owner row.
        // The resolver throws on read failure; no-row is distinct and durable
        // impression user IDs still carry the candidate's viewed history.
        preferredFitDeliveries = [...owners].map(([id, userId]) => ({ userId, at: learned.get(id)! }));
        for (const swap of singleSwaps) preferredFitDeliveries.push({ userId: swap.to_candidate_user_id, at: Date.parse(swap.created_at) });
        items = buildItems();
      } catch {
        // Read the canonical list as usual. If a previous GET had better
        // evidence and showed an overlay, its possible local recipients cannot
        // cause a charge just because these optional history reads failed.
        preferredFitIncomplete = true;
      }
    }
    if (refreshPlan?.previewOnly && preferredFitIncomplete) return NextResponse.json({}, { status: 503 });
    let plannedItems = refreshPlan ? buildItems(true) : [];
    const checkedCardIds = new Set<string>();
    const winterPhotoChecked = new Set<string>();
    const preferredFitPhotoChecked = new Set<string>();
    const rejectedPreferredFitPhotos = new Set<string>();
    // Validate only the short list we intend to display. Refill removed stale
    // identities from the full ranked pool, not by scanning everyone's phones.
    // Each iteration checks new IDs, so even a dirty legacy pool terminates.
    while (true) {
      if (winter && Date.now() - nowMs > 8_000) return unavailableWinter();
      const pending = [...new Map([
        ...mySourceCards,
        ...[...singleRefreshDonors.values()].flatMap(donors => [...donors.values()]),
        ...[...preferredFitFallbacks.values()].flatMap(replacements => [...replacements.values()].map(value => value.donor)),
        ...[...items, ...plannedItems].flatMap((item) => [...item.favorite_candidates, ...item.recommendations, ...item.admin_recommendations, ...(item.expansion_candidates ?? [])]),
      ].filter((card) => !checkedCardIds.has(card.id)).map((card) => [card.id, card])).values()];
      const photoCheck = winter ? [...mySourceCards, ...items.flatMap(item => item.expansion_candidates ?? [])]
        .filter(card => !winterPhotoChecked.has(card.id)) : [];
      const fitPhotoCheck = items.flatMap(item => item.recommendations.filter(card =>
        preferredFitFallbacks.get(item.source_card_id)?.has(card.id) && !preferredFitPhotoChecked.has(card.id)));
      if (pending.length === 0 && photoCheck.length === 0 && fitPhotoCheck.length === 0) break;
      const [currentIds, lightDetails] = await Promise.all([
        getCurrentOneOnOneCardIds(admin, pending, profiles),
        photoCheck.length || fitPhotoCheck.length ? fetchRecommendationAvailabilityDetails(admin,
          [...photoCheck, ...fitPhotoCheck].map(card => card.id)) : null,
      ]);
      const invalid = pending.filter(card => !currentIds.has(card.id));
      for (const card of photoCheck) {
        winterPhotoChecked.add(card.id);
        const detail = lightDetails?.get(card.id);
        if (!detail || (card.user_id !== user.id && !detail.hasPhoto) ||
            detail.user_id !== card.user_id || recommendationSourceKey(detail) !== recommendationSourceKey(card)) invalid.push(card);
      }
      for (const card of fitPhotoCheck) {
        preferredFitPhotoChecked.add(card.id);
        const detail = lightDetails?.get(card.id);
        if (!detail?.hasPhoto || detail.user_id !== card.user_id || recommendationSourceKey(detail) !== recommendationSourceKey(card)) {
          rejectedPreferredFitPhotos.add(card.id);
          invalid.push(card);
        }
      }
      // Revalidating up to six batches is enough for unexpectedly stale rows;
      // stop the optional overlay rather than scanning the whole pool for photos.
      if (rejectedPreferredFitPhotos.size >= 18) preferredFitPhotoExhausted = true;
      for (const card of pending) checkedCardIds.add(card.id);
      if (invalid.some((card) => card.user_id === user.id)) return singleRefresh ? staleSingle()
        : winter ? unavailableWinter() : NextResponse.json({ items: [] });
      if (invalid.length === 0) break;
      for (const card of invalid) unavailableCardIds.add(card.id);
      items = buildItems();
      plannedItems = refreshPlan ? buildItems(true) : [];
    }
    if (winter?.countOnly) {
      const item = items[0];
      return NextResponse.json({ source_card_id: item?.source_card_id ?? null,
        repeated: item?.winter_repeated === true, count: item?.expansion_candidates?.length ?? 0 });
    }
    // Presentation-only hints for the short list, in parallel with details.
    // Neither a refresh plan nor a quota decision depends on this optional read.
    const deckInterest = refreshPlan || singleRefresh || expansion || !singleSwaps || !hiddenCandidates.available
      ? {} : readDeckInterest(admin, (items[0]?.recommendations ?? []).map(c => c.user_id), nowMs).catch(() => ({}));
    if (display === "home" || display === "spotlight") {
      // No cross-member cache and no writes. Fail closed if we cannot check
      // hides, recent decisions or the current profile. Never hydrate the full
      // list or issue a view receipt just for a thumbnail on the home feed.
      if (!hiddenCandidates.available || favoriteRowsRes.error || recoveryRes.error || !profiles.get(user.id)?.phone ||
          !savedPageResult.available || !singleSwaps) return NextResponse.json({ items: [] });
      const seen = impressionResult?.available ? new Set(impressionResult.rows
        .filter(row => Date.parse(row.first_seen_at) >= nowMs - 30 * 86400000)
        .map(row => row.candidate_user_id)) : null;
      const deck = (items[0]?.recommendations ?? []).filter(card =>
        !handledUserIds.has(card.user_id) && profiles.get(card.user_id)?.phone && notHidden(card));
      const generation = singleRefreshGenerations.get(mySourceCards[0].id);
      const { priority_candidate_ids: first } = oneOnOneDisplayHints(mySourceCards[0], deck, {
        ...await deckInterest,
        nowMs, pageAt: pageGenerationTimes.get(mySourceCards[0].id),
        observations: impressionResult?.available ? preferredFitObservations : null, handled: handledUserIds, recentResponders,
        swappedIn: new Set(singleSwaps.filter(row => row.generation_key === generation).map(row => row.to_candidate_card_id)),
      });
      const rank = new Map(first.map((id, index) => [id, index]));
      deck.sort((a, b) => (rank.get(a.id) ?? first.length) - (rank.get(b.id) ?? first.length));
      if (display === "spotlight") {
        // A full, actionable card, not an open-card thumbnail. Keep the main
        // deck's protected seats. A swipe is never a redraw or a selection.
        const source = mySourceCards[0];
        const last = Date.parse(profiles.get(user.id)?.lastActiveAt ?? "");
        const shortlist = deck.slice(0, 10);
        const profilesById = await fetchRecommendationDetails(admin, shortlist.map(card => card.id));
        const displayed = new Set<string>();
        const slides = shortlist.flatMap(card => {
          const current = profilesById.get(card.id);
          if (!current || current.age == null || current.user_id !== card.user_id ||
              recommendationSourceKey(current) !== recommendationSourceKey(card) || displayed.has(current.user_id)) return [];
          const photos = current.photo_signed_urls.filter(url => url.startsWith("/i/signed/dating-1on1-photos/")).slice(0, 2);
          if (!photos.length) return [];
          displayed.add(current.user_id);
          return [{
            id: current.id, sourceId: source.id, name: current.name || "추천 후보", age: current.age,
            region: previewArea(current.region), job: current.job ?? "", intro: current.intro_text ?? "", photos,
            shared: sharedWorkoutLabel(source, current), unseen: !!seen && !seen.has(current.user_id),
            widened: isWiderRecommendationRegion(source, current) ||
              (singleCandidateWidened(source, current) && (preferredFitFallbacks.get(source.id)?.has(card.id) === true ||
                singleSwaps.some(row => row.generation_key === generation && row.to_candidate_card_id === card.id))),
          }];
        });
        return NextResponse.json({
          items: slides,
          returning: Number.isFinite(last) && last > 0 && last <= nowMs - 7 * 86400000,
          ticket: slides.length && seen ? createImpressionTicket(user.id, source.id, slides.map(card => card.id), nowMs) : null,
        });
      }
      const picks = selectHomePreview(deck, seen, nowMs);
      const details = await fetchRecommendationDetails(admin, picks.map(({ card }) => card.id));
      const preview = picks.flatMap(({ card, unseen, registeredToday }): HomeCandidate[] => {
        const current = details.get(card.id);
        const photo = current?.photo_signed_urls[0];
        if (!current || current.age == null || current.user_id !== card.user_id || recommendationSourceKey(current) !== recommendationSourceKey(card) ||
            !photo?.startsWith("/i/signed/dating-1on1-photos/")) return [];
        return [{ id: current.id, age: current.age, area: previewArea(current.region), photo, unseen, registeredToday }];
      });
      return NextResponse.json({ items: preview });
    }
    const details = await fetchRecommendationDetails(admin, availabilityOnly ? [] : winter
      ? items.flatMap(item => (item.expansion_candidates ?? []).map(card => card.id)) : [
      ...[...singleRefreshDonors.values()].flatMap(donors => [...donors.values()].map(card => card.id)),
      ...[...preferredFitFallbacks.values()].flatMap(replacements => [...replacements.values()].map(value => value.donor.id)),
      ...[...items, ...plannedItems].flatMap((item) =>
        [...item.favorite_candidates, ...item.recommendations, ...item.admin_recommendations, ...(item.expansion_candidates ?? [])].map(card => card.id)),
    ]);
    const hydrate = (cards: RecommendationCard[]) => cards.flatMap((card) => {
      const detail = details.get(card.id);
      // Status is rechecked by the detail query; also drop identities/sex changed mid-request.
      return detail && detail.user_id === card.user_id && detail.sex === card.sex ? [detail] : [];
    });
    const hydrateCurrentMain = (cards: RecommendationCard[], sourceCardId: string) => {
      const donors = singleRefreshDonors.get(sourceCardId);
      const preferredFit = preferredFitFallbacks.get(sourceCardId);
      if (!donors?.size && !preferredFit?.size) return hydrate(cards);
      return cards.flatMap(card => {
        const current = hydrate([card]);
        const preferred = preferredFit?.get(card.id);
        if (preferred && (!current[0]?.photo_signed_urls.length || recommendationSourceKey(current[0]) !== preferred.key))
          return !unavailableCardIds.has(preferred.donor.id) ? hydrate([preferred.donor]) : [];
        const donor = donors?.get(card.id);
        if (!donor || current[0]?.photo_signed_urls.length) return current;
        return !unavailableCardIds.has(donor.id) ? hydrate([donor]) : [];
      });
    };
    if (singleRefresh) {
      const { sourceCardId, generationKey, plannedAt } = singleRefresh;
      const item = items.find(row => row.source_card_id === sourceCardId);
      const source = mySourceCards.find(card => card.id === sourceCardId);
      const pageAt = pageGenerationTimes.get(sourceCardId);
      if (!item || !source || pageAt == null || !singleSwaps || singleRefreshGenerations.get(sourceCardId) !== generationKey) return staleSingle();
      const main = availabilityOnly ? item.recommendations : hydrateCurrentMain(item.recommendations, sourceCardId);
      const donorIds = repeatSingleCandidateIds(main, impressionResult?.rows ?? [], singleSwaps, generationKey, pageAt, nowMs);
      const available = (found: boolean, refreshList = false) => NextResponse.json({
        available: found, generation_key: generationKey, ...(refreshList ? { refresh_list: true } : {}),
      });
      const previousDeckIds = singleRefresh.mode === "availability" ? singleRefresh.previousCandidateCardIds ?? [] : [];
      if (singleRefresh.mode === "replace" && !donorIds.includes(singleRefresh.fromCandidateCardId)) return staleSingle();
      if (availabilityOnly && !donorIds.length && !previousDeckIds.length) return available(false);
      if (!hiddenCandidates.available || favoriteRowsRes.error || recoveryRes.error) return unavailableSingle();
      const canContinue = () => !singleRefresh.signal?.aborted && Date.now() - nowMs < 10_000;
      if (!canContinue()) return unavailableSingle();
      const deliveredCards = new Map<string, number>();
      const registerDelivery = (id: string, at: number) => {
        // A historical receipt with an unavailable timestamp still proves a
        // prior delivery and must never count as a genuinely new profile.
        deliveredCards.set(id, Math.max(deliveredCards.get(id) ?? 0, Number.isFinite(at) ? at : 0));
      };
      for (const page of recentPages ?? []) for (const id of page.ids) registerDelivery(id, page.at);
      const expansions = await admin.from(EXPANSION_TABLE).select("candidate_ids,day_key").eq("user_id", user.id)
        .gte("day_key", getKstDateString(new Date(nowMs - 30 * 86400000)));
      if (expansions.error && !["42P01", "PGRST205"].includes(expansions.error.code)) return unavailableSingle();
      const currentExpansionCardIds = new Set<string>();
      for (const row of expansions.data ?? []) for (const id of row.candidate_ids ?? []) {
        registerDelivery(id, Date.parse(`${row.day_key}T00:00:00+09:00`));
        if (row.day_key === adminRecommendationDate) currentExpansionCardIds.add(id);
      }
      const alreadyDelivered = new Set(deliveredCards.keys());
      const onPreviousDeck = new Set(previousDeckIds);
      const pool = singleRefreshPools.get(sourceCardId) ?? [];
      for (const id of onPreviousDeck) registerDelivery(id, pageAt);
      const swapsInGeneration = singleSwaps.filter(row => row.generation_key === generationKey);
      for (const swap of swapsInGeneration) registerDelivery(swap.from_candidate_card_id, Date.parse(swap.created_at));
      const { lastExposedAt, owners } = await resolvePreviouslyDeliveredUsers(admin, deliveredCards, candidateUniverse);
      const observed = impressionResult?.rows ?? [];
      for (const row of observed) {
        const seenAt = Date.parse(row.first_seen_at);
        lastExposedAt.set(row.candidate_user_id,
          Math.max(lastExposedAt.get(row.candidate_user_id) ?? 0, Number.isFinite(seenAt) ? seenAt : 0));
      }
      for (const row of singleSwaps) lastExposedAt.set(row.to_candidate_user_id,
        Math.max(lastExposedAt.get(row.to_candidate_user_id) ?? 0, Date.parse(row.created_at)));
      const pastMembers = new Set(lastExposedAt.keys());
      const ageRange = singleRefresh.mode === "replace" ? singleRefresh.ageRange : undefined;
      const eligible = pool.filter(card => normalizePhoneForOneOnOneBlock(card.phone ?? "") &&
        (!ageRange || inRefreshAgeRange(card.age, ageRange)));
      // The canonical daily list can quietly gain a relevant new registration.
      // Offer a read of that list if it wasn't already on this member's signed
      // screen rather than telling them to replace a stale card.
      if (availabilityOnly && onPreviousDeck.size) {
        const currentlyShown = new Set(main.map(card => card.id));
        const promoted = rankUnseenSingleCandidates(source, eligible.filter(card =>
          currentlyShown.has(card.id) && !onPreviousDeck.has(card.id)), observed, alreadyDelivered, pastMembers);
        if (promoted.length) {
          if (!canContinue()) return unavailableSingle();
          const read = await fetchRecommendationAvailabilityDetails(admin, promoted.map(card => card.id));
          if (!canContinue()) return unavailableSingle();
          if (promoted.some(card => {
            const current = read.get(card.id);
            return current?.hasPhoto && current.user_id === card.user_id &&
              recommendationSourceKey(current) === recommendationSourceKey(card);
          })) return available(true, true);
        }
      }
      if (availabilityOnly && (!donorIds.length || singleSwaps.filter(row =>
        Date.parse(row.created_at) > nowMs - 24 * 60 * 60 * 1000).length >= 10)) return available(false);
      const excludedUsers = new Set([
        ...[...item.recommendations, ...item.admin_recommendations, ...item.favorite_candidates].map(card => card.user_id),
        ...(singleRefreshBaseOccupants.get(sourceCardId) ?? []).map(card => card.user_id),
      ]);
      for (const id of currentExpansionCardIds) {
        const owner = owners.get(id);
        if (owner) excludedUsers.add(owner);
      }
      for (const swap of swapsInGeneration) {
        excludedUsers.add(swap.to_candidate_user_id);
        const donorUserId = owners.get(swap.from_candidate_card_id);
        if (donorUserId) excludedUsers.add(donorUserId);
      }
      const choices = rankBalancedSingleCandidateReplacements(source, eligible, excludedUsers, pastMembers, lastExposedAt, nowMs);
      if (availabilityOnly && !choices.some(card => !pastMembers.has(card.user_id))) return available(false);
      const noAlternative = () => NextResponse.json({ code: "NO_UNSEEN_CANDIDATE",
        error: "지금 보여드릴 다른 후보가 없어 현재 후보는 그대로예요." }, { status: 409 });
      const persisted = savedPageResult.page;
      const generationAt = persisted?.source_card_id === sourceCardId && Date.parse(persisted.refreshed_at) === pageAt &&
        persisted.source_profile_key === recommendationSourceKey(source) ? persisted.refreshed_at : new Date(pageAt).toISOString();
      let resolvedConflicts = 0;
      let seenFallbackRpcMissing = false;
      for (let i = 0; i < choices.length; i += SINGLE_REFRESH_PHOTO_CHECK_BATCH) {
        if (!canContinue()) return unavailableSingle();
        // Do not stop after the first 48 records or hydrate profiles that have
        // no usable photos. Validate the ranking in small, deadline-bound
        // batches, then fetch details only for identities that could be shown.
        const slice = choices.slice(i, i + SINGLE_REFRESH_PHOTO_CHECK_BATCH);
        const lightDetails = await fetchRecommendationAvailabilityDetails(admin, slice.map(card => card.id));
        if (!canContinue()) return unavailableSingle();
        const withPhoto = slice.filter(card => {
          const light = lightDetails.get(card.id);
          return light?.hasPhoto && light.user_id === card.user_id &&
            recommendationSourceKey(light) === recommendationSourceKey(card);
        });
        for (let j = 0; j < withPhoto.length; j += SINGLE_REFRESH_VALIDATION_BATCH) {
          if (!canContinue()) return unavailableSingle();
          const batch = withPhoto.slice(j, j + SINGLE_REFRESH_VALIDATION_BATCH);
          const current = await getCurrentOneOnOneCardIds(admin, batch, profiles);
          const valid = batch.filter(card => current.has(card.id));
          if (!valid.length) continue;
          if (!canContinue()) return unavailableSingle();
          const choiceDetails = await fetchRecommendationDetails(admin, valid.map(card => card.id));
          for (const replacement of valid) {
            const detail = choiceDetails.get(replacement.id);
            if (!detail || detail.user_id !== replacement.user_id || !detail.photo_signed_urls.length ||
              recommendationSourceKey(detail) !== recommendationSourceKey(replacement)) continue;
            if (!canContinue()) return unavailableSingle();
            const seenFallback = pastMembers.has(replacement.user_id);
            // Test the same displayability as the POST without returning any
            // profile data or writing a swap. Do not promise a new candidate
            // when the button would pick a better-fitting revisit first.
            if (singleRefresh.mode === "availability") return available(!seenFallback);
            if (seenFallback && seenFallbackRpcMissing) continue;
            const result = await admin.rpc(seenFallback
              ? "commit_dating_1on1_single_candidate_fallback_swap" : "commit_dating_1on1_single_candidate_swap", {
                p_user_id: user.id,
                p_source_card_id: sourceCardId,
                p_generation_key: generationKey,
                p_generation_at: generationAt,
                p_expected_refresh_at: source.recommendation_refresh_used_at ?? null,
                p_from_candidate_card_id: singleRefresh.fromCandidateCardId,
                p_to_candidate_card_id: replacement.id,
                p_planned_at: plannedAt,
                p_source_profile_key: recommendationSourceKey(source),
                p_to_profile_key: recommendationSourceKey(replacement),
                ...(seenFallback ? { p_expected_swap_count: singleSwaps.length,
                  p_expected_swap_latest_at: singleSwapRead?.kind === "ready" ? singleSwapRead.latestAt : null } : {}),
              });
            // An old schema has no repeat fallback. No write occurred; use
            // only the original unseen-only RPC for later fresh alternatives.
            if (seenFallback && result.error && ["PGRST202", "42883"].includes(result.error.code)) {
              seenFallbackRpcMissing = true;
              continue;
            }
            if (result.error || typeof result.data?.ok !== "boolean") return unavailableSingle();
            if (result.data.ok) return NextResponse.json({ ok: true, changed: true,
              ...(seenFallback ? { replacement_kind: "seen_fallback" } : {}) });
            if (result.data.code === "swap_limit") return NextResponse.json({ code: "SINGLE_REFRESH_LIMIT",
              error: "최근 24시간 동안 한 명씩 바꾸기를 모두 사용했어요. 전체 새로고침 횟수는 그대로예요." }, { status: 409 });
            // An explicit replacement-only rejection guarantees no row was
            // written. Never try another candidate on a lost RPC response.
            if (!["already_seen", "candidate_unavailable", "candidate_excluded"].includes(result.data.code) ||
              ++resolvedConflicts >= 3) return staleSingle();
          }
        }
      }
      return canContinue() ? availabilityOnly ? available(false) : noAlternative() : unavailableSingle();
    }
    if (expansion) {
      const item = items[0];
      const selected = item?.expansion_candidates ?? [];
      const candidates = winter ? selected.flatMap(card => {
        const detail = details.get(card.id);
        return detail?.user_id === card.user_id && detail.photo_signed_urls.length &&
          recommendationSourceKey(detail) === recommendationSourceKey(card) ? [detail] : [];
      }) : hydrate(selected);
      return NextResponse.json({ source_card_id: item?.source_card_id ?? null, candidates,
        ...(winter ? { repeated: item?.winter_repeated === true } : {}),
        impression_ticket: impressionResult?.available && item ? createImpressionTicket(user.id, item.source_card_id, candidates.map(card => card.id), nowMs) : null });
    }
    if (refreshPlan) {
      const before = items.find((item) => item.source_card_id === refreshPlan.sourceCardId);
      const after = plannedItems.find((item) => item.source_card_id === refreshPlan.sourceCardId);
      if (!before || !after) return NextResponse.json({ error: "현재 사용 중인 1:1 프로필을 다시 확인해 주세요." }, { status: 409 });
      // Compare people across main + extras, not positions. Moving the same person
      // between the two sections is NOT a new candidate and must not consume quota.
      const beforeCards = [...hydrateCurrentMain(before.recommendations, before.source_card_id), ...hydrate(before.admin_recommendations)];
      const oldIds = new Set(beforeCards.map((card) => card.user_id));
      const visibleBeforeIds = new Set(oldIds);
      for (const card of preferredFitDeliveries ?? []) oldIds.add(card.userId);
      for (const userId of preferredFitAccounting) oldIds.add(userId);
      if (preferredFitIncomplete) for (const userId of uncertainFitPeople) oldIds.add(userId);
      // A successful one-slot swap is a delivery receipt even if the browser
      // did not stay long enough to acknowledge an impression.
      for (const swap of singleSwaps ?? []) oldIds.add(swap.to_candidate_user_id);
      // A different page is not necessarily a new person. Members with exhausted
      // local pools were paying to alternate between already-viewed pages.
      // Use the same 30-day history as ranking, at the planned generation cutoff.
      for (const row of impressionResult?.rows ?? []) {
        const seenAt = Date.parse(row.first_seen_at);
        if (seenAt < nowMs && seenAt >= nowMs - 30 * 86400000) oldIds.add(row.candidate_user_id);
      }
      // A committed page is also a delivery receipt. A missed/delayed browser
      // impression must not charge again when a previously assigned person returns.
      const priorPageIds = new Set((recentPages ?? []).filter(page =>
        page.at < nowMs && page.at >= nowMs - 30 * 86400000).flatMap(page => page.ids));
      for (const card of candidateUniverse) if (priorPageIds.has(card.id)) oldIds.add(card.user_id);
      if (isExpansionEnabled(user.id)) {
        const seen = await admin.from(EXPANSION_TABLE).select("candidate_ids")
          .eq("user_id", user.id).gte("day_key", getKstDateString(new Date(nowMs - RECOMMENDATION_REFRESH_HISTORY_MS)));
        if (seen.error && !["42P01", "PGRST205"].includes(seen.error.code)) {
          return NextResponse.json({ error: "추가 후보 이력을 확인하지 못했어요. 새로고침 횟수는 사용하지 않았어요." }, { status: 503 });
        }
        const seenIds = new Set((seen.data ?? []).flatMap(row => Array.isArray(row.candidate_ids) ? row.candidate_ids as string[] : []));
        // Moving an already revealed expansion candidate into the main page is
        // not a new person and must not consume a paid refresh allowance alone.
        for (const card of candidateUniverse) if (seenIds.has(card.id)) oldIds.add(card.user_id);
      }
      const newIds = new Set(hydrate([...after.recommendations, ...after.admin_recommendations]).map((card) => card.user_id));
      const source = mySourceCards.find(card => card.id === before.source_card_id)!;
      const afterCards = hydrate([...after.recommendations, ...after.admin_recommendations]);
      const range = refreshPlan.ageRange;
      const visibleIds = range ? new Set(afterCards.filter(c => inRefreshAgeRange(c.age, range)).map(c => c.user_id)) : null;
      // Monitoring is server-only. A background recovery must not widen a
      // member's region just to manufacture a different page.
      const localAgeMatch = (card: (typeof afterCards)[number]) => {
        const km = getRegionDistanceMeta(source.region, card.region).distanceKm;
        return isCandidateInSourceAgeRange(source, card) && km != null && km <= 90;
      };
      const plan: RecommendationRefreshPlan = {
        ...(visibleIds ? { visible_changes: {
          fresh: [...visibleIds].filter(id => !oldIds.has(id)).length,
          rotated: [...visibleIds].filter(id => !visibleBeforeIds.has(id)).length,
        } } : {}),
        source_card_id: before.source_card_id, expected_refresh_used_at: before.refresh_used_at,
        refresh_at: refreshPlan.at,
        changed_candidate_count: [...newIds].filter((id) => !oldIds.has(id)).length,
        rotated_candidate_count: [...newIds].filter((id) => !visibleBeforeIds.has(id)).length,
        refresh_limit: before.refresh_limit, refresh_used_count: before.refresh_used_count,
        refresh_remaining: before.refresh_remaining, refresh_bonus_remaining: before.refresh_bonus_remaining,
        next_refresh_at: before.next_refresh_at,
        plus_active: Boolean(before.plus),
        persist_page: savedPageResult?.available === true,
        ...(singleSwapRead?.kind === "ready" ? { single_swap_revision: {
          count: singleSwapRead.rows.length, latestAt: singleSwapRead.latestAt,
        } } : {}),
        source_profile_key: recommendationSourceKey(mySourceCards.find(card => card.id === before.source_card_id)!),
        main_candidate_ids: hydrate(after.recommendations).map(card => card.id),
        extra_candidate_ids: hydrate(after.admin_recommendations).map(card => card.id),
        monitor: {
          before_candidate_ids: beforeCards.map(card => card.id),
          before_user_ids: [...visibleBeforeIds], after_user_ids: [...newIds],
          pool_count: Math.max(0, before.candidate_pool_count - before.favorite_candidates.length),
          widened_count: afterCards.filter(card => isWiderRecommendationRegion(source, card)).length,
          age_mismatch_count: afterCards.filter(card => !isCandidateInSourceAgeRange(source, card)).length,
          safe_local_change: afterCards.length >= beforeCards.length
            && afterCards.some(card => !visibleBeforeIds.has(card.user_id))
            && afterCards.filter(card => !visibleBeforeIds.has(card.user_id)).every(localAgeMatch)
            && afterCards.filter(card => isCandidateInSourceAgeRange(source, card)).length
              >= beforeCards.filter(card => isCandidateInSourceAgeRange(source, card)).length,
        },
      };
      if (refreshPlan.partialRepair) {
        const saved = savedPageResult.page!;
        const same = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);
        // Do not fill hidden slots, persist unreviewed GET promotions, or shrink a
        // page when a profile changes mid-read. Let the next explicit refresh act.
        if (!same(saved.main_candidate_ids, hydrate(before.recommendations).map(c => c.id))
          || !same(saved.extra_candidate_ids, hydrate(before.admin_recommendations).map(c => c.id))
          || Date.parse(saved.refreshed_at) !== Date.parse(before.refresh_used_at ?? "")
          || !same(saved.extra_candidate_ids, plan.extra_candidate_ids)
          || plan.main_candidate_ids.length !== saved.main_candidate_ids.length
          || partialResult?.changes.length !== plan.changed_candidate_count
          || plan.changed_candidate_count !== plan.rotated_candidate_count)
          return NextResponse.json({ error: "Current page changed; no partial repair." }, { status: 409 });
        const profileIds = new Set([source.id, ...saved.main_candidate_ids, ...saved.extra_candidate_ids, ...plan.main_candidate_ids]);
        plan.partial = { expected_main: saved.main_candidate_ids, expected_extra: saved.extra_candidate_ids,
          repeats: partialResult?.repeats ?? 0, changes: partialResult?.changes ?? [],
          profiles: [source, ...candidateUniverse].filter(c => profileIds.has(c.id))
            .map(({ id, user_id, sex, birth_year, region, status, phone }) => ({ id, user_id, sex, birth_year, region, status,
              phone_key: createHash("md5").update((phone ?? "").replace(/\D/g, "").slice(-10)).digest("hex") })) };
      }
      return NextResponse.json({ plan });
    }
    const interest = await deckInterest;
    return NextResponse.json({ items: items.map((item) => {
      const source = mySourceCards.find(card => card.id === item.source_card_id);
      const generationKey = singleRefreshGenerations.get(item.source_card_id);
      const swappedIn = new Set(singleSwaps?.filter(row => row.generation_key === generationKey).map(row => row.to_candidate_card_id));
      const preferredFit = preferredFitFallbacks.get(item.source_card_id);
      const widenedPreferredFit = (card: Pick<RecommendationCard, "id" | "region">) =>
        source ? preferredFit?.has(card.id) === true && singleCandidateWidened(source, card) : false;
      // Add presentation metadata only after the final status/identity check.
      // No extra queries or client-side region database, and no exact locations.
      const withRegionNotice = (cards: ReturnType<typeof hydrate>) => cards.map(card => ({
        ...card, shared_fit_label: source ? sharedWorkoutLabel(source, card) : undefined,
        recommendation_region_widened: source
          ? isWiderRecommendationRegion(source, card) || widenedPreferredFit(card) ||
            (swappedIn.has(card.id) && singleCandidateWidened(source, card)) : false,
        }));
      const recommendations = withRegionNotice(hydrateCurrentMain(item.recommendations, item.source_card_id));
      const adminRecommendations = withRegionNotice(hydrate(item.admin_recommendations));
      const visibleCandidates = [...recommendations, ...adminRecommendations];
      // The private summary is used for display ranking only. Do not change the
      // stored order, send activity fields, or promote a stale detail fallback.
      const signals = new Map(item.recommendations.map(card => [card.id, card]));
      const hints = source && hiddenCandidates.available && !favoriteRowsRes.error && !recoveryRes.error && singleSwaps &&
        recommendations.every(card => signals.get(card.id)?.user_id === card.user_id)
        ? oneOnOneDisplayHints(source, recommendations.map(card => ({
          ...signals.get(card.id)!, age: card.age, region: card.region, workout_frequency: card.workout_frequency,
        })), {
          ...interest, nowMs, pageAt: pageGenerationTimes.get(item.source_card_id), handled: handledUserIds, swappedIn, recentResponders,
          observations: impressionResult?.available ? preferredFitObservations : null,
        }) : {};
      const newcomerNotice = source && impressionResult?.available ? getOneOnOneNewCandidateNotice({
        source, visible: recommendations, observations, pages: recentPages ?? undefined,
        pageAt: pageGenerationTimes.get(item.source_card_id) ?? NaN, nowMs,
      }) : null;
      const hasPreviouslyViewedPreferredFit = newcomerNotice?.state === "updated" && recommendations.slice(0, 2).some(card =>
        preferredFit?.has(card.id) && preferredFitObservations.some(row => row.userId === card.user_id && row.at <= nowMs));
      const singleCandidateIds = generationKey && singleSwaps && impressionResult?.available && hiddenCandidates.available && !favoriteRowsRes.error && !recoveryRes.error
        ? repeatSingleCandidateIds(recommendations, impressionResult.rows, singleSwaps, generationKey,
          pageGenerationTimes.get(item.source_card_id) ?? NaN, nowMs) : [];
      return {
        ...item,
        favorite_candidates: hydrate(item.favorite_candidates),
        ...hints,
        recommendations,
        admin_recommendations: adminRecommendations,
        ...(starterActiveUsers && source ? { starter_candidate_ids: selectOneOnOneStarterIds(
          source, visibleCandidates, nowMs, starterActiveUsers, recentResponders,
        ) } : {}),
        // Compute after final status/identity checks so removed cards cannot trigger the notice.
        recommendation_region_widened: source ? hasWiderRecommendationRegion(source, visibleCandidates) ||
          visibleCandidates.some(widenedPreferredFit) : false,
        new_candidate_notice: hasPreviouslyViewedPreferredFit ? null : newcomerNotice,
        impression_ticket: impressionResult?.available ? createImpressionTicket(user.id, item.source_card_id,
          visibleCandidates.map(card => card.id), nowMs) : null,
        ...(singleCandidateIds.length ? { single_refresh_generation: generationKey, single_refresh_candidate_ids: singleCandidateIds } : {}),
      };
    }) });
  } catch (error) {
    console.error("[GET /api/dating/1on1/recommendations/my] details failed", error);
    if (singleRefresh) return unavailableSingle();
    return NextResponse.json({ error: "Failed to load recommendation details." }, { status: 500 });
  }
}
