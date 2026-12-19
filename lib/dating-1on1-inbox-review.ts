import { getRegionDistanceMeta } from "@/lib/region-distance";

type Row = {
  id: string;
  source_selected_at?: string | null;
  created_at?: string | null;
  counterparty_card?: { region?: string | null } | null;
};

const LIMIT = 120;
const key = (viewer: string) => `jimtul:inbox-review:v1:${viewer}`;
const validId = (value: unknown): value is string => typeof value === "string" && /^[\w-]{1,80}$/.test(value);

// Tab-local navigation hints only. No names, photos, full requests, or decisions.
// A stored ID cannot create an inbox item; each row comes from the latest read.
export function readInboxReview(viewer?: string | null) {
  const read = (value: unknown) => new Set<string>(Array.isArray(value)
    ? value.slice(-LIMIT).filter(validId) : []);
  try {
    if (viewer) {
      const record = JSON.parse(sessionStorage.getItem(key(viewer)) ?? "null");
      return { seen: read(record?.seen), later: read(record?.later) };
    }
  } catch { /* Private browsing and blocked storage are fine. */ }
  return { seen: new Set<string>(), later: new Set<string>() };
}

export function saveInboxReview(viewer: string | null | undefined, seen: ReadonlySet<string>, later: ReadonlySet<string>) {
  if (!viewer) return;
  const ids = (items: ReadonlySet<string>) => Array.from(items).filter(validId).slice(-LIMIT);
  try {
    sessionStorage.setItem(key(viewer), JSON.stringify({ seen: ids(seen), later: ids(later) }));
  } catch { /* Review still works in memory. */ }
}

// Keep a stable order while someone is reading. Newly seen rows move behind
// unreviewed ones on the next visit, never in the middle of a decision.
export function prepareInbox<T extends Row>(
  requests: readonly T[], seenOnEntry: ReadonlySet<string>, sourceRegion?: string | null,
) {
  const distances = new Set<number>();
  const rows = requests.map(request => {
    const region = request.counterparty_card?.region;
    const distance = sourceRegion && region ? getRegionDistanceMeta(sourceRegion, region).distanceKm : null;
    if (distance != null) distances.add(distance);
    const sent = Date.parse(request.source_selected_at || request.created_at || "");
    return { request, distance: distance ?? Infinity, seen: seenOnEntry.has(request.id),
      sent: Number.isFinite(sent) ? sent : 0 };
  });
  const compare = (a: typeof rows[number], b: typeof rows[number]) => Number(a.seen) - Number(b.seen) || b.sent - a.sent;
  const byReview = rows.sort(compare).map(row => row.request);
  const byDistance = distances.size > 1
    ? rows.sort((a, b) => a.distance === b.distance ? compare(a, b) : a.distance - b.distance).map(row => row.request)
    : null;
  return { byReview, byDistance };
}
