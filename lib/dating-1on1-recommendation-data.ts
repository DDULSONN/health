import {
  DATING_ONE_ON_ONE_ACTIVE_STATUSES,
  type DatingOneOnOneCardDetail,
  normalizeDatingOneOnOnePhotoPath,
  toDatingOneOnOneCardDetail,
} from "@/lib/dating-1on1";
import { normalizeDatingContactPhone } from "@/lib/dating-contact-blocks";
import { parseDatingBirthYear } from "@/lib/dating-age";
import type { createAdminClient } from "@/lib/supabase/server";
import { assertSafeObjectPath } from "@/lib/images";

type AdminClient = ReturnType<typeof createAdminClient>;
const BATCH_SIZE = 500;
const USER_BATCH_SIZE = 200;
const SUMMARY_FIELDS = "id,user_id,sex,birth_year,region,status,created_at,recommendation_refresh_used_at,phone";
const DETAIL_FIELDS = "id,user_id,sex,name,birth_year,height_cm,job,region,intro_text,strengths_text,preferred_partner_text,smoking,workout_frequency,status,created_at,recommendation_refresh_used_at,photo_paths";

export type RecommendationCardRow = {
  id: string;
  user_id: string;
  sex: "male" | "female";
  birth_year: number;
  region: string;
  status: "submitted" | "reviewing" | "approved" | "rejected";
  created_at: string;
  recommendation_refresh_used_at?: string | null;
  priority_boost_expires_at?: string | null;
  workout_frequency?: DatingOneOnOneCardDetail["workout_frequency"];
  phone: string | null;
};

export async function fetchActiveRecommendationRows(
  admin: AdminClient,
  scope: { userId: string } | { sexes: Array<"male" | "female">; excludeUserId: string }
) {
  if ("sexes" in scope && scope.sexes.length === 0) return [];
  const rows: RecommendationCardRow[] = [];
  // Compare the viewer's selection with the final public details, never
  // load lifestyle fields for the entire candidate pool.
  const fields = "userId" in scope ? `${SUMMARY_FIELDS},workout_frequency` : SUMMARY_FIELDS;
  let hasBoostColumn = true;
  for (let from = 0; ; from += BATCH_SIZE) {
    const read = (includeBoost: boolean) => {
      let query = admin.from("dating_1on1_cards")
        .select(includeBoost ? `${fields},priority_boost_expires_at` : fields)
        .in("status", [...DATING_ONE_ON_ONE_ACTIVE_STATUSES]);
      query = "userId" in scope
        ? query.eq("user_id", scope.userId)
        : query.in("sex", scope.sexes).neq("user_id", scope.excludeUserId);
      return query.order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(from, from + BATCH_SIZE - 1);
    };
    let result = await read(hasBoostColumn);
    if (hasBoostColumn && result.error && ["42703", "PGRST204"].includes(result.error.code) &&
      result.error.message.includes("priority_boost_expires_at")) {
      hasBoostColumn = false;
      result = await read(false);
    }
    if (result.error) throw result.error;
    const batch = (result.data ?? []) as unknown as RecommendationCardRow[];
    rows.push(...batch);
    if (batch.length < BATCH_SIZE) return rows;
  }
}

export async function fetchRecommendationProfiles(admin: AdminClient, userIds: string[]) {
  const uniqueIds = [...new Set(userIds)];
  const profiles = new Map<string, { phone: string | null; banned: boolean; lastActiveAt?: string | null }>();
  let hasActivityColumn = true;
  for (let start = 0; start < uniqueIds.length; start += USER_BATCH_SIZE) {
    const read = () => admin.from("profiles")
      .select(`user_id,phone_e164,is_banned${hasActivityColumn ? ",last_meaningful_activity_at" : ""}`)
      .in("user_id", uniqueIds.slice(start, start + USER_BATCH_SIZE));
    let result = await read();
    if (hasActivityColumn && result.error && ["42703", "PGRST204"].includes(result.error.code)
      && result.error.message.includes("last_meaningful_activity_at")) {
      hasActivityColumn = false;
      result = await read();
    }
    const { data, error } = result;
    // Eligibility checks fail closed. Do not treat a failed ban lookup as safe.
    if (error) throw error;
    const rows = (data ?? []) as unknown as Array<{
      user_id: string; phone_e164: string | null; is_banned: boolean | null; last_meaningful_activity_at?: string | null;
    }>;
    for (const row of rows) {
      profiles.set(row.user_id, {
        phone: normalizeDatingContactPhone(String(row.phone_e164 ?? "")) || null,
        banned: row.is_banned === true,
        lastActiveAt: typeof row.last_meaningful_activity_at === "string" ? row.last_meaningful_activity_at : null,
      });
    }
  }
  return profiles;
}

// Activity is a ranking hint only. Invalid/future timestamps must not outrank real actions.
export function latestRecommendationActivity(nowMs: number, ...values: (string | null | undefined)[]) {
  return values.filter((value): value is string => typeof value === "string"
    && Number.isFinite(Date.parse(value)) && Date.parse(value) <= nowMs)
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
}

export async function fetchRecommendationDetails(admin: AdminClient, cardIds: string[]) {
  const uniqueIds = [...new Set(cardIds)];
  const details = new Map<string, ReturnType<typeof toDatingOneOnOneCardDetail>>();
  for (let start = 0; start < uniqueIds.length; start += USER_BATCH_SIZE) {
    const { data, error } = await admin.from("dating_1on1_cards").select(DETAIL_FIELDS)
      .in("id", uniqueIds.slice(start, start + USER_BATCH_SIZE))
      .in("status", [...DATING_ONE_ON_ONE_ACTIVE_STATUSES]);
    if (error) throw error;
    for (const row of data ?? []) {
      // Generate image URLs only for the cards that will actually be returned.
      if (parseDatingBirthYear(row.birth_year) == null) continue;
      details.set(row.id, toDatingOneOnOneCardDetail(row));
    }
  }
  return details;
}

// Boolean stock checks do not need names, bios, contact fields, or image URLs.
export async function fetchRecommendationAvailabilityDetails(admin: AdminClient, cardIds: string[]) {
  const ids = [...new Set(cardIds)];
  const details = new Map<string, { user_id: string; sex: string; birth_year: number; region: string; hasPhoto: boolean }>();
  for (let start = 0; start < ids.length; start += USER_BATCH_SIZE) {
    const { data, error } = await admin.from("dating_1on1_cards")
      .select("id,user_id,sex,birth_year,region,photo_paths")
      .in("id", ids.slice(start, start + USER_BATCH_SIZE))
      .in("status", [...DATING_ONE_ON_ONE_ACTIVE_STATUSES]);
    if (error) throw error;
    for (const row of data ?? []) {
      if (parseDatingBirthYear(row.birth_year) == null) continue;
      const hasPhoto = Array.isArray(row.photo_paths) && row.photo_paths.some((raw: unknown) => {
        try { return Boolean(assertSafeObjectPath(normalizeDatingOneOnOnePhotoPath(raw))); }
        catch { return false; }
      });
      details.set(row.id, { user_id: row.user_id, sex: row.sex, birth_year: row.birth_year, region: row.region, hasPhoto });
    }
  }
  return details;
}

export async function fetchRecommendationActivity(
  admin: AdminClient, userIds: string[], nowMs = Date.now(), recentResponders?: Set<string>,
) {
  const uniqueIds = [...new Set(userIds)];
  const sinceMs = nowMs - 7 * 86400000;
  const since = new Date(sinceMs).toISOString();
  const activity = new Map<string, string>();
  // Do not count receiving an unsolicited proposal or admin updated_at as activity.
  // These timestamps record the participant who actually selected/responded.
  const readActions = async (
    chunk: string[],
    userColumn: "source_user_id" | "candidate_user_id",
    timeColumn: "source_selected_at" | "candidate_responded_at"
  ) => {
    let remainingIds = chunk;
    while (remainingIds.length > 0) {
      const { data, error } = await admin.from("dating_1on1_match_proposals")
        .select(`id,${userColumn},${timeColumn}`).in(userColumn, remainingIds).gte(timeColumn, since)
        .lte(timeColumn, new Date(nowMs).toISOString())
        .order(timeColumn, { ascending: false }).order("id", { ascending: false })
        .range(0, BATCH_SIZE - 1);
      if (error) throw error;
      const rows = (data ?? []) as unknown as Array<Record<string, string>>;
      for (const row of rows) {
        const userId = row[userColumn];
        const value = row[timeColumn];
        const timestamp = Date.parse(value);
        if (!userId || !Number.isFinite(timestamp) || timestamp < sinceMs || timestamp > nowMs) continue;
        // One actual reply in the existing seven-day window is enough. Never
        // score acceptance, number of requests, or how often a member replies.
        if (timeColumn === "candidate_responded_at") recentResponders?.add(userId);
        if (timestamp > Date.parse(activity.get(userId) ?? "1970-01-01")) activity.set(userId, value);
      }
      if (rows.length < BATCH_SIZE) return;
      // One recent action is sufficient for activity ranking. Once a member is
      // found, exclude them from the next batch instead of reading their entire
      // activity history (one busy member may have thousands of proposals).
      const foundIds = new Set(rows.map((row) => row[userColumn]));
      const nextIds = remainingIds.filter((id) => !foundIds.has(id));
      if (nextIds.length === remainingIds.length) throw new Error("Activity query made no progress.");
      remainingIds = nextIds;
    }
  };
  for (let start = 0; start < uniqueIds.length; start += USER_BATCH_SIZE) {
    const chunk = uniqueIds.slice(start, start + USER_BATCH_SIZE);
    await Promise.all([
      readActions(chunk, "source_user_id", "source_selected_at"),
      readActions(chunk, "candidate_user_id", "candidate_responded_at"),
    ]);
  }
  return activity;
}
