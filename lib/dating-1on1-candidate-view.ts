import { getRegionDistanceMeta } from "@/lib/region-distance";

export type CandidateViewOptions = { minAge: string; maxAge: string; nearbyFirst: boolean };
export const DEFAULT_CANDIDATE_VIEW: CandidateViewOptions = { minAge: "", maxAge: "", nearbyFirst: false };

export function readCandidateViewRange(options: CandidateViewOptions) {
  const read = (input: string) => {
    if (!input) return null;
    if (!/^\d{2,3}$/.test(input)) return NaN;
    const years = Number(input);
    return years >= 19 && years <= 120 ? years : NaN;
  };
  const min = read(options.minAge);
  const max = read(options.maxAge);
  const valid = !Number.isNaN(min) && !Number.isNaN(max) && (min === null || max === null || min <= max);
  return { min, max, valid };
}

export type CandidateAgeRange = { min: number | null; max: number | null };

// Absent on older clients. Invalid filters must never silently become a paid, unrestricted refresh.
export function parseRefreshAgeRange(value: unknown): CandidateAgeRange | null | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { min, max } = value as Record<string, unknown>;
  const age = (n: unknown): n is number | null => n === null ||
    (typeof n === "number" && Number.isInteger(n) && n >= 19 && n <= 120);
  if (!age(min) || !age(max) || (min === null && max === null) ||
      (min !== null && max !== null && min > max)) return null;
  return { min, max };
}

export function inRefreshAgeRange(age: number | null, range: CandidateAgeRange) {
  return typeof age === "number" && Number.isFinite(age) &&
    (range.min === null || age >= range.min) && (range.max === null || age <= range.max);
}

// Changing the view alone never loads records, changes eligibility or consumes quota.
export function selectCandidateView<T extends { region?: string | null }>(
  candidates: T[], sourceRegion: string | null, options: CandidateViewOptions, ageOf: (candidate: T) => number | null,
) {
  const { min, max, valid } = readCandidateViewRange(options);
  const filtered = valid && (min !== null || max !== null)
    ? candidates.filter(candidate => inRefreshAgeRange(ageOf(candidate), { min, max })) : candidates;
  if (!options.nearbyFirst || !sourceRegion || filtered.length < 2) return filtered;
  return filtered.map((card, index) => {
    const meta = getRegionDistanceMeta(sourceRegion, card.region ?? null);
    return { card, index, distance: meta.sameRegion ? 0 : meta.distanceKm ?? Infinity };
  }).sort((a, b) => (a.distance === b.distance ? a.index - b.index : a.distance - b.distance)).map(row => row.card);
}
