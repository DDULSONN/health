import type { createAdminClient } from "@/lib/supabase/server";
import { IMPRESSION_TABLE } from "@/lib/dating-1on1-impressions";

type Admin = ReturnType<typeof createAdminClient>;
const DAY = 86_400_000;
const LIMIT = 500;

// Two optional, bounded reads for the final main deck only. No viewed
// counterpart, response, timestamp or request count leaves this function.
// Ignore a truncated sample rather than assuming a missing person was idle.
export async function readDeckInterest(admin: Admin, ids: readonly string[], now: number) {
  const owners = new Set(ids);
  if (!owners.size || owners.size > 10) return {};
  const until = new Date(now).toISOString();
  const signal = AbortSignal.timeout(1200);
  const viewers = async () => {
    const recent = new Set<string>();
    // A single frequent user can fill a result page. Only look up users
    // not found yet, once more at most, and discard incomplete hints.
    for (let attempt = 0; attempt < 2; attempt++) {
      const pending = [...owners].filter(id => !recent.has(id));
      const { data, error } = await admin.from(IMPRESSION_TABLE).select("viewer_user_id")
        .in("viewer_user_id", pending).gte("first_seen_at", new Date(now - 7 * DAY).toISOString())
        .lte("first_seen_at", until).limit(LIMIT).abortSignal(signal);
      if (error || !data) return undefined;
      for (const row of data) if (owners.has(row.viewer_user_id)) recent.add(row.viewer_user_id);
      if (data.length < LIMIT || recent.size === owners.size) return recent;
    }
    return undefined;
  };
  const busy = async () => {
    const { data, error } = await admin.from("dating_1on1_match_proposals").select("candidate_user_id")
      .in("candidate_user_id", [...owners]).gte("source_selected_at", new Date(now - DAY).toISOString())
      .lte("source_selected_at", until).limit(LIMIT).abortSignal(signal);
    if (error || !data || data.length >= LIMIT) return undefined;
    const counts = new Map<string, number>();
    for (const row of data) {
      const id = row.candidate_user_id;
      if (owners.has(id)) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return new Set([...counts].filter(([, n]) => n >= 5).map(([id]) => id));
  };
  const [recentViewers, busyInboxes] = await Promise.all([
    viewers().catch(() => undefined), busy().catch(() => undefined),
  ]);
  return { recentViewers, busyInboxes };
}
