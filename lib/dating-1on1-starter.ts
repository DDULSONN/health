type Candidate = { id?: string; user_id?: string };
type Group = {
  source_card_id?: string;
  starter_candidate_ids?: string[];
  hidden_candidate_ids?: string[];
  recommendations?: Candidate[];
  admin_recommendations?: Candidate[];
};

/** Hints only select from delivered cards. Hides and replacements can make them stale. */
export function getOneOnOneStarterKeys(groups: readonly Group[]): Set<string> {
  const keys = new Set<string>();
  const seen = new Set<string>();
  const seenUsers = new Set<string>();
  for (const group of groups) {
    if (!group.source_card_id) continue;
    const cards = [...(group.recommendations ?? []), ...(group.admin_recommendations ?? [])];
    const hints = new Set(Array.isArray(group.starter_candidate_ids) ? group.starter_candidate_ids : []);
    const hidden = new Set(Array.isArray(group.hidden_candidate_ids) ? group.hidden_candidate_ids : []);
    const preferred = cards.filter(card => card.id && hints.has(card.id));
    for (const card of [...preferred, ...cards]) {
      if (!card.id || seen.has(card.id) || hidden.has(card.id) || (card.user_id && seenUsers.has(card.user_id))) continue;
      keys.add(`${group.source_card_id}:${card.id}`);
      seen.add(card.id);
      if (card.user_id) seenUsers.add(card.user_id);
      if (keys.size === 3) return keys;
    }
  }
  return keys;
}

export function getOneOnOneStarterGroups<T extends Group>(groups: readonly T[]): T[] {
  const keys = getOneOnOneStarterKeys(groups);
  return groups.map(group => {
    const take = (card: Candidate) => keys.delete(`${group.source_card_id}:${card.id}`);
    return { ...group, recommendations: group.recommendations?.filter(take), admin_recommendations: group.admin_recommendations?.filter(take) };
  }).filter(group => (group.recommendations?.length ?? 0) + (group.admin_recommendations?.length ?? 0) > 0);
}
