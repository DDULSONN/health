import { preferredFitDistance } from "@/lib/dating-1on1-preferred-fit";
import type { RecommendationCandidate } from "@/lib/dating-1on1-recommendations";

type Card = RecommendationCandidate & { user_id: string };

export function isRecentStarterDate(value: string | null | undefined, nowMs: number) {
  const at = Date.parse(value ?? "");
  return at <= nowMs && at >= nowMs - 7 * 86400000;
}

/** Only the final, hydrated main and extra cards are eligible. Return IDs in
 * delivery order, not slot order: never label someone's response history. */
export function selectOneOnOneStarterIds(
  source: Card,
  visible: readonly Card[],
  nowMs: number,
  activeUsers: ReadonlySet<string>,
  recentResponders: ReadonlySet<string>,
) {
  const rows = visible.map(card => ({
    card,
    distance: preferredFitDistance(source, card),
    active: activeUsers.has(card.user_id),
    responded: recentResponders.has(card.user_id),
    fresh: isRecentStarterDate(card.created_at, nowMs),
  }));
  type Row = typeof rows[number];
  const selected = new Map<string, Row>();
  const available = (row: Row) => !selected.has(row.card.user_id);
  const pick = (row?: Row) => {
    if (row && selected.size < 3 && available(row)) selected.set(row.card.user_id, row);
  };
  // Preserve the existing server ranking on ties. Reserve a distinct new
  // profile when equally suitable active members include established ones.
  pick(rows.filter(row => row.distance != null).sort((a, b) => a.distance! - b.distance!)[0]);
  const active = rows.filter(row => available(row) && row.active);
  pick(active.find(row => row.responded && !row.fresh) ?? active.find(row => row.responded)
    ?? active.find(row => !row.fresh) ?? active[0]);
  pick(rows.find(row => available(row) && row.fresh));
  for (const row of rows) pick(row);
  return rows.filter(row => selected.get(row.card.user_id) === row).map(row => row.card.id);
}
