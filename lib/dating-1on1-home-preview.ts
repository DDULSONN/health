// The home rail is a projection of the current main deck, never a second draw.
// Do not pass member IDs, bios, contact details, or impression tickets to it.
export type HomeCandidate = {
  id: string;
  age: number;
  area: string;
  photo: string;
  unseen: boolean;
  registeredToday: boolean;
};

type Card = { id: string; user_id: string; created_at: string };
const DAY = 86_400_000;
const KST = 9 * 3_600_000;

export function selectHomePreview<T extends Card>(
  deck: readonly T[], seen: ReadonlySet<string> | null, now: number,
) {
  const midnight = Math.floor((now + KST) / DAY) * DAY - KST;
  const evening = now - midnight >= 19 * 3_600_000 && now - midnight < 21 * 3_600_000;
  const unique = new Set<string>();
  const cards = deck.flatMap(card => {
    if (unique.has(card.user_id)) return [];
    unique.add(card.user_id);
    const unseen = !!seen && !seen.has(card.user_id);
    const created = Date.parse(card.created_at);
    const registeredToday = unseen && created >= midnight && created <= now;
    return [{ card, unseen, registeredToday }];
  });
  // Stable ties retain the age/distance order from the regular recommendation.
  return cards.sort((a, b) =>
    (evening ? Number(b.registeredToday) - Number(a.registeredToday) : 0) ||
    Number(b.unseen) - Number(a.unseen)).slice(0, 3);
}

export function previewArea(region: string) {
  // Region is free text on older profiles: omit workplace/notes and numbers.
  return region.split(/[,(·/]/)[0].trim().split(/\s+/).slice(0, 2)
    .filter(part => /^[가-힣]{2,8}$/.test(part)).join(" ");
}
