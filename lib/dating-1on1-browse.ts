type Card = { id?: string };
type Group = {
  recommendations?: Card[];
  favorite_candidates?: Card[];
  admin_recommendations?: Card[];
  priority_candidate_ids?: string[];
  daily_candidate_ids?: string[];
  starter_candidate_ids?: string[];
};

// Display hints are not eligibility. Only reorder the regular cards delivered by
// this read; never add an ID, move an admin card, or rewrite a refresh ticket.
export function orderBrowseGroup<T extends Group>(group: T): T {
  const ids = group.priority_candidate_ids;
  if (!Array.isArray(ids) || !ids.length || !group.recommendations?.length) return group;
  const rank = new Map(ids.slice(0, 3).map((id, i) => [id, i]));
  const index = (card: Card) => rank.get(card.id ?? "") ?? 3;
  return {
    ...group,
    recommendations: [...group.recommendations].sort((a, b) => index(a) - index(b)),
    ...(group.starter_candidate_ids?.length ? { starter_candidate_ids: ids.slice(0, 3) } : {}),
  };
}

// A one-card swap returns the authoritative deck in storage order. Retain
// surviving slots, filling gaps exclusively with cards from the new read.
export function reconcileBrowseGroup<T extends Group>(group: T, previous?: T): T {
  const old = previous?.recommendations;
  const cards = group.recommendations;
  if (!old?.length || !cards?.length) return orderBrowseGroup(group);
  const remaining = new Map(cards.map(c => [c.id, c]));
  if (remaining.has(undefined) || remaining.size !== cards.length) return orderBrowseGroup(group);
  const slots = old.map(c => {
    const next = remaining.get(c.id);
    remaining.delete(c.id);
    return next;
  });
  const extra = Array.from(remaining.values());
  const ordered = slots.map(c => c ?? extra.shift()).filter((c): c is Card => !!c);
  return { ...group, recommendations: ordered.concat(extra) };
}

export function removeSentCandidate<T extends Group>(groups: T[], id: string): T[] {
  const keep = (card: Card) => card.id !== id;
  return groups.map(group => ({
    ...group,
    recommendations: group.recommendations?.filter(keep),
    admin_recommendations: group.admin_recommendations?.filter(keep),
    favorite_candidates: group.favorite_candidates?.filter(keep),
    starter_candidate_ids: group.starter_candidate_ids?.filter(key => key !== id),
    daily_candidate_ids: group.daily_candidate_ids?.filter(key => key !== id),
    priority_candidate_ids: group.priority_candidate_ids?.filter(key => key !== id),
  }));
}
