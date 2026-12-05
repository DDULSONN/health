// Feed rows keep their original ordering/identity. Only the two pin fields
// describe a separate placement; they never extend a card's own visibility.
export const INSTAGRAM_SPOTLIGHT_HEAD_LIMIT = 3;
const SPOTLIGHT_DURATION_MS = 48 * 60 * 60 * 1000;

export type InstagramSpotlightPinFields = {
  instagram_spotlight_until?: string;
  instagram_spotlight_only?: boolean;
};

type SpotlightCard = { id: string; expires_at?: string | null } & InstagramSpotlightPinFields;
export type InstagramSpotlightPlacement = { card_id: string; published_at: string };

export function attachInstagramSpotlightPins<T extends SpotlightCard>(
  regular: T[],
  eligible: T[],
  placements: InstagramSpotlightPlacement[],
  nowMs: number,
  limit = INSTAGRAM_SPOTLIGHT_HEAD_LIMIT
): Array<T & InstagramSpotlightPinFields> {
  const byId = new Map(eligible.map((card) => [card.id, card]));
  const regularIds = new Set(regular.map((card) => card.id));
  const pins = new Map<string, string>();
  const extra: Array<T & InstagramSpotlightPinFields> = [];
  for (const { card_id, published_at } of placements) {
    if (pins.size >= limit) break;
    const card = byId.get(card_id);
    if (!card || pins.has(card_id)) continue;
    const published = Date.parse(published_at);
    const until = Math.min(published + SPOTLIGHT_DURATION_MS, Date.parse(card.expires_at ?? ""));
    if (!Number.isFinite(until) || until <= nowMs || published > nowMs) continue;
    const end = new Date(until).toISOString();
    pins.set(card_id, end);
    if (!regularIds.has(card_id)) {
      extra.push({ ...card, instagram_spotlight_until: end, instagram_spotlight_only: true });
    }
  }
  if (!pins.size) return regular;
  return [
    ...regular.map((card) => pins.has(card.id)
      ? { ...(byId.get(card.id) ?? card), instagram_spotlight_until: pins.get(card.id) }
      : card),
    ...extra,
  ];
}

export function splitInstagramSpotlightRows<T extends SpotlightCard>(items: T[], nowMs: number) {
  const pinned: T[] = [];
  const regular: T[] = [];
  for (const card of items) {
    if (card.instagram_spotlight_until) {
      const cardEnds = Date.parse(card.expires_at ?? "");
      if (Number.isFinite(cardEnds) && cardEnds <= nowMs) continue;
      if (Date.parse(card.instagram_spotlight_until) > nowMs) {
        pinned.push(card);
        continue;
      }
    }
    if (!card.instagram_spotlight_only) regular.push(card);
  }
  return { pinned, regular };
}

export function nextInstagramSpotlightExpiry(items: SpotlightCard[], nowMs: number): number | null {
  let next = Infinity;
  for (const card of items) {
    if (!card.instagram_spotlight_until) continue;
    for (const endsAt of [card.instagram_spotlight_until, card.expires_at]) {
      const end = Date.parse(endsAt ?? "");
      if (end > nowMs && end < next) next = end;
    }
  }
  return Number.isFinite(next) ? next : null;
}

// A status-only read must not rewrite a regular page or its cursor. Drop
// pin-only cards; otherwise return the existing card to its ordinary slot.
export function reconcileInstagramSpotlightPins<T extends SpotlightCard>(
  items: T[], checkedIds: readonly string[], activeIds: readonly string[]
): T[] {
  const checked = new Set(checkedIds);
  const active = new Set(activeIds);
  let changed = false;
  const next = items.flatMap((card) => {
    if (!card.instagram_spotlight_until || !checked.has(card.id) || active.has(card.id)) return [card];
    changed = true;
    if (card.instagram_spotlight_only) return [];
    const ordinary = { ...card };
    delete ordinary.instagram_spotlight_until;
    delete ordinary.instagram_spotlight_only;
    return [ordinary];
  });
  return changed ? next : items;
}

export function ordinaryOpenCardSnapshot<T extends SpotlightCard>(items: T[], nowMs: number): T[] {
  const ordinary = items.filter((card) => {
    if (card.instagram_spotlight_only) return false;
    const end = Date.parse(card.expires_at ?? "");
    return !Number.isFinite(end) || end > nowMs;
  });
  return ordinary.map((card) => {
    if (!card.instagram_spotlight_until) return card;
    const snapshot = { ...card };
    delete snapshot.instagram_spotlight_until;
    delete snapshot.instagram_spotlight_only;
    return snapshot;
  });
}

export function appendDistinctOpenCards<T extends SpotlightCard>(current: T[], page: T[]): T[] {
  const pagedIds = new Set(page.map((card) => card.id));
  const extraPins = new Map(current.filter((card) => card.instagram_spotlight_only && pagedIds.has(card.id)).map((card) => [card.id, card]));
  const next = current.filter((card) => !extraPins.has(card.id));
  const seen = new Set(next.map((card) => card.id));
  for (const card of page) {
    if (seen.has(card.id)) continue;
    seen.add(card.id);
    const pin = extraPins.get(card.id);
    next.push(pin ? { ...card, instagram_spotlight_until: pin.instagram_spotlight_until, instagram_spotlight_only: false } : card);
  }
  return next;
}
