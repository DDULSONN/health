import type { DatingOneOnOneCardDetail } from "@/lib/dating-1on1";
import { preferredFitDistance } from "@/lib/dating-1on1-preferred-fit";
import { isCandidateInSourceAgeRange, isRecentRecommendationProfile, type RecommendationCandidate } from "@/lib/dating-1on1-recommendations";

type Workout = { workout_frequency?: DatingOneOnOneCardDetail["workout_frequency"] };
type Person = RecommendationCandidate & Workout & { user_id: string };
const DAY = 86_400_000;
const KST = 9 * 3_600_000;
const SLOTS = 3;

// Both profiles must explicitly select the same public category. Don't infer
// shared interests from free text, smoking, location or private activity.
export function sharedWorkoutLabel(source: Workout, candidate: Workout) {
  if (source.workout_frequency !== candidate.workout_frequency) return undefined;
  switch (source.workout_frequency) {
    case "1_2": return "둘 다 주 1~2회 운동해요";
    case "3_4": return "둘 다 주 3~4회 운동해요";
    case "5_plus": return "둘 다 주 5회 이상 운동해요";
  }
}

// Presentation only. The canonical deck, signed receipt and refresh plan stay
// in delivery order. Never return the private signals that determine rank.
export function oneOnOneDisplayHints(source: Person, deck: readonly Person[], context: {
  nowMs: number;
  pageAt?: number;
  observations: readonly { userId: string; at: number }[] | null;
  handled: ReadonlySet<string>;
  swappedIn: ReadonlySet<string>;
  recentResponders?: ReadonlySet<string>;
  recentViewers?: ReadonlySet<string>;
  busyInboxes?: ReadonlySet<string>;
}) {
  const { nowMs, observations, handled, swappedIn } = context;
  const midnight = Math.floor((nowMs + KST) / DAY) * DAY - KST;
  const prior = new Set<string>();
  const today = new Set<string>();
  for (const { userId, at } of observations ?? []) {
    if (!Number.isFinite(at) || at > nowMs) prior.add(userId);
    else if (at >= midnight) today.add(userId);
    else if (at >= midnight - 30 * DAY) prior.add(userId);
  }

  const unique = new Set<string>();
  const rows = deck.flatMap((card, index) => {
    if (unique.has(card.user_id)) return [];
    unique.add(card.user_id);
    const km = isCandidateInSourceAgeRange(card, source) ? preferredFitDistance(source, card, true) : null;
    const last = Date.parse(card.last_active_at ?? "");
    const viewed = context.recentViewers?.has(card.user_id) === true;
    const busy = context.busyInboxes?.has(card.user_id) === true;
    const active = viewed || (last <= nowMs && last >= nowMs - 7 * DAY);
    const recent = last <= nowMs && last >= nowMs - DAY;
    const fresh = isRecentRecommendationProfile(card, nowMs);
    const handledBefore = handled.has(card.user_id);
    const unseen = observations != null && !handledBefore && !prior.has(card.user_id);
    const swapped = swappedIn.has(card.id);
    // Existing newcomer notices refer to the first two arrivals on this
    // page. Keep those seats even when older cards have newer activity.
    const created = Date.parse(card.created_at);
    const arrived = index < 2 && created <= nowMs && created > (context.pageAt ?? nowMs);
    const fixed = swapped || arrived || [card.priority_boost_expires_at, card.plus_expires_at]
      .some(expires => Date.parse(expires ?? "") > nowMs);
    const tier = km == null || handledBefore ? 2 : km <= 90 ? 0 : 1;
    return [{ card, km, active, recent, fresh, unseen, swapped, fixed, tier, viewed, busy,
      shared: !!sharedWorkoutLabel(source, card) }];
  });
  // Do not move a paid placement or manual swap, including one after the
  // preview. Only pull a later card forward if it won't cross that seat.
  const boundary = rows.findIndex((row, index) => index >= SLOTS && row.fixed);
  const pool = rows.slice(0, boundary < 0 ? undefined : boundary).filter(row => !row.fixed);
  const picked = rows.slice(0, SLOTS).map((seat, slot) => {
    if (seat.fixed) return seat;
    // Two active fits and one discovery slot. Real browsing outranks generic
    // site visits, never a better fit tier or a comparable unseen person.
    // Avoid saturated inboxes only when both candidates are similarly close
    // and active. Incoming volume alone is never evidence of activity.
    const discovery = slot === 2;
    pool.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.tier === 2 || a.km == null || b.km == null) return 0;
      return Number(b.unseen) - Number(a.unseen) ||
        (discovery ? Number(b.fresh) - Number(a.fresh) : 0) ||
        Number(b.viewed) - Number(a.viewed) ||
        Number(b.active) - Number(a.active) ||
        (slot === 1 && context.recentResponders && a.active && b.active
          ? Number(context.recentResponders.has(b.card.user_id)) - Number(context.recentResponders.has(a.card.user_id)) : 0) ||
        Number(b.recent) - Number(a.recent) ||
        Math.floor(a.km / 20) - Math.floor(b.km / 20) ||
        (a.active && b.active ? Number(a.busy) - Number(b.busy) : 0) ||
        Number(b.shared) - Number(a.shared) || a.km - b.km;
    });
    return pool.shift()!;
  });
  const selected = new Set(picked);
  const ordered = [...picked, ...rows.filter(row => !selected.has(row))];
  // Choose the first three as of KST midnight *before* removing today's
  // views. Acknowledging a view must not keep unlocking a fourth, fifth, ... .
  const daily = ordered.filter(row => row.unseen && !row.swapped).slice(0, SLOTS)
    .filter(row => !today.has(row.card.user_id)).map(row => row.card.id);
  return {
    priority_candidate_ids: picked.map(row => row.card.id),
    ...(observations != null ? { daily_candidate_ids: daily } : {}),
  };
}
