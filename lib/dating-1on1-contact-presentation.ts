import { canOfferOneOnOneContact, oneOnOneNextStep } from "@/lib/dating-1on1-match-navigation";

// Presentation only: never expires/cancels a match or changes exchange eligibility.
export type ContactPresentationMatch = {
  id: string;
  role?: string;
  state?: string;
  action_required?: boolean;
  contact_exchange_status?: string;
  source_final_responded_at?: string | null;
  candidate_responded_at?: string | null;
  created_at?: string | null;
  contact_nudge?: {
    available?: boolean;
    received_from_other?: { created_at?: string | null; reply?: { preset_key?: string } | null } | null;
    replies_available?: boolean;
    sent_by_me?: { reply?: { created_at?: string | null; preset_key?: string } | null } | null;
  } | null;
};

const OLDER_UNEXCHANGED_MS = 7 * 24 * 60 * 60 * 1000;
export const ONE_ON_ONE_NEXT_STEPS_PREVIEW_COUNT = 3;

export function hasOneOnOneDecliningReply(match: ContactPresentationMatch) {
  return match.contact_nudge?.sent_by_me?.reply?.preset_key === "not_right_now"
    || match.contact_nudge?.received_from_other?.reply?.preset_key === "not_right_now";
}

export function canFeatureOneOnOneExchange(match: ContactPresentationMatch) {
  return canOfferOneOnOneContact(match) && !hasOneOnOneDecliningReply(match);
}

export function prioritizeFeaturedContact<T extends ContactPresentationMatch>(current: T[], feature?: (match: T) => boolean) {
  const featured = feature ? current.find(feature) : undefined;
  return { featured, ordered: featured ? [featured, ...current.filter(match => match.id !== featured.id)] : current };
}

function timestamp(value: string | null | undefined): number | null {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

function mutualAcceptedTime(match: ContactPresentationMatch): number | null {
  return match.state === "mutual_accepted"
    ? timestamp(match.source_final_responded_at) ?? timestamp(match.candidate_responded_at)
    : null;
}

export function contactPresentation(match: ContactPresentationMatch): {
  time: number | null;
  received: "greeting" | "reply" | null;
} {
  const base = mutualAcceptedTime(match) ?? timestamp(match.created_at);
  const nudge = match.contact_nudge;
  if (!canOfferOneOnOneContact(match) || !nudge?.available) return { time: base, received: null };

  // A read receipt or my own reply isn't a new message from the other person.
  const greeting = timestamp(nudge.received_from_other?.created_at);
  const reply = nudge.replies_available ? timestamp(nudge.sent_by_me?.reply?.created_at) : null;
  const latest = reply !== null && (greeting === null || reply >= greeting) ? reply : greeting;
  if (latest === null) return { time: base, received: null };

  // Keep a decline readable without promoting an exchange after either person paused.
  return {
    time: base === null ? latest : Math.max(base, latest),
    received: hasOneOnOneDecliningReply(match) ? null : latest === reply ? "reply" : "greeting",
  };
}

export function contactPresentationTime(match: ContactPresentationMatch): number | null {
  return contactPresentation(match).time;
}

function contactPriority(match: ContactPresentationMatch, hasReceivedActivity: boolean) {
  if (hasReceivedActivity) return 4;
  if (canOfferOneOnOneContact(match)) return hasOneOnOneDecliningReply(match) ? 2 : 3;
  if (match.action_required || oneOnOneNextStep(match) || match.state === "candidate_accepted" || match.state === "mutual_accepted") return 1;
  return 0;
}

export function groupContactPresentation<T extends ContactPresentationMatch>(
  matches: readonly T[],
  now: number,
): { current: T[]; older: T[] } {
  const ordered = matches.map((match, index) => {
    const { time, received } = contactPresentation(match);
    return { match, index, time, priority: contactPriority(match, received !== null) };
  }).sort((a, b) => b.priority - a.priority || (b.time ?? 0) - (a.time ?? 0) || a.index - b.index);
  const current: T[] = [], older: T[] = [];
  for (const { match, time } of ordered) {
    // Unknown dates, approved exchanges and pending reviews must stay reachable normally.
    const fold = canOfferOneOnOneContact(match) && mutualAcceptedTime(match) !== null
      && time !== null && Number.isFinite(now)
      && now - time >= OLDER_UNEXCHANGED_MS;
    (fold ? older : current).push(match);
  }
  return { current, older };
}
