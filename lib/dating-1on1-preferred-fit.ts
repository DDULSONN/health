import { isCandidateInSourceAgeRange, type RecommendationCandidate } from "@/lib/dating-1on1-recommendations";
import { getRegionDistanceMeta } from "@/lib/region-distance";

type Person = RecommendationCandidate & { user_id: string };
type Exposure = { userId: string; at: number };
const LOCAL_KM = 90;
const WIDENED_KM = 180;
const MIN_MAIN = 5;
const MAX_REPLACEMENTS = 3;
const HISTORY_MS = 30 * 86400000;

export function preferredFitDistance(source: Person, card: Person, allowWider = false) {
  if (!isCandidateInSourceAgeRange(source, card)) return null;
  const km = getRegionDistanceMeta(source.region, card.region).distanceKm;
  return km != null && Number.isFinite(km) && km <= (allowWider ? WIDENED_KM : LOCAL_KM) ? km : null;
}

// Normal repeat tuning needs a mostly seen list. The daily pilot accepts one
// actual view but only swaps a compatible incumbent for an equally close fit.
export function preferredFitDonors<T extends Person>(source: Person, main: T[], seenBefore: ReadonlySet<string>, daily = false) {
  const threshold = Math.ceil(main.length / 2);
  const donors = main.map((card, index) => ({
    card, index, repeat: seenBefore.has(card.user_id), outsideAge: !isCandidateInSourceAgeRange(source, card),
  }));
  const repeating = daily || (main.length >= MIN_MAIN && donors.filter(row => row.repeat).length >= threshold);
  return donors.filter(row => row.outsideAge || (repeating && row.repeat));
}

export function preferredFitOverlay<T extends Person>(source: Person, main: T[], other: Person[], pool: T[],
  evidence: { deliveries: readonly Exposure[]; observations: readonly Exposure[]; pageAt: number; now: number;
    daily?: { at: number; viewed: ReadonlySet<string> } }) {
  const { deliveries, observations, pageAt, now, daily } = evidence;
  if (!Number.isFinite(pageAt) || pageAt > now || now - pageAt > HISTORY_MS) return [];
  const inWindow = ({ at }: Exposure) => Number.isFinite(at) && at >= now - HISTORY_MS && at <= now;
  const prior = daily?.viewed ?? new Set([...deliveries, ...observations].filter(row => inWindow(row) && row.at < pageAt).map(row => row.userId));
  const donors = preferredFitDonors(source, main, prior, !!daily);
  if (!donors.length) return [];
  const occupied = new Set([...main, ...other].map(card => card.user_id));
  // An explicit delivery always rules a person out, including a batch opened
  // on this same generation. A late impression alone has no such provenance:
  // keep only the same bounded ranked choices rather than advancing the page
  // every time one of them is acknowledged.
  const delivered = new Set(deliveries.filter(inWindow).map(row => row.userId));
  const ranked = pool.flatMap(card => {
    const created = Date.parse(card.created_at);
    if (occupied.has(card.user_id) || delivered.has(card.user_id) || prior.has(card.user_id) ||
        !Number.isFinite(created) || created > now) return [];
    const km = preferredFitDistance(source, card, true);
    return km != null ? [{ card, km, created }] : [];
  }).sort((a, b) => a.km - b.km || b.created - a.created || a.card.id.localeCompare(b.card.id));

  const local = ranked.filter(row => row.km <= LOCAL_KM);
  const allowWider = local.length === 0;
  const eligible = allowWider ? ranked : local;
  const drawn = new Set<string>();
  // Fix weaker slots first, preferring to preserve the closest compatible
  // incumbents. Only the promoted candidates are sorted by proximity.
  const slots = donors.map(row => ({ ...row, km: getRegionDistanceMeta(source.region, row.card.region).distanceKm }))
    .filter(row => !allowWider || row.outsideAge || row.km == null || row.km > LOCAL_KM)
    .sort((a, b) => Number(b.outsideAge) - Number(a.outsideAge) ||
      (b.km ?? Infinity) - (a.km ?? Infinity) || a.index - b.index)
    .slice(0, MAX_REPLACEMENTS)
    .sort((a, b) => (daily ? Number(b.outsideAge) - Number(a.outsideAge) : 0) || a.index - b.index);
  const changes: { from: T; to: T }[] = [];
  for (const slot of slots) {
    if (changes.length >= MAX_REPLACEMENTS) break;
    // Newer registrations still use the normal arrival path. Keep the daily
    // draw fixed through acknowledgements and never widen for a daily swap.
    const best = eligible.find(({ card, created, km }) => !drawn.has(card.user_id) &&
      (!daily || slot.outsideAge || (created <= daily.at && slot.km != null && km <= LOCAL_KM && km <= slot.km)));
    if (!best) continue;
    drawn.add(best.card.user_id);
    changes.push({ from: slot.card, to: best.card });
  }
  return changes;
}
