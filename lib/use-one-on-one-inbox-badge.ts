"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";
import { isIncomingOneOnOneRequest } from "@/lib/dating-1on1-action-copy";

type Match = Parameters<typeof isIncomingOneOnOneRequest>[0] & { counterparty_card?: unknown };
type Entry = { hasIncoming: boolean; incomingCount: number | null };
type Badge = number | "dot";

// Only the mounted dating page publishes its viewer-scoped summary. No user IDs,
// profiles, persistence, or separate request from the global navigation.
const listeners = new Set<() => void>();
let current: { badge: Badge } | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function snapshot() { return current?.badge ?? 0; }
function emptySnapshot() { return 0; }

export function useOneOnOneInboxBadge(matches: readonly Match[] | undefined, entry: Entry | null) {
  const badge: Badge = matches
    ? matches.filter(match => match.counterparty_card && isIncomingOneOnOneRequest(match)).length
    : entry?.hasIncoming ? entry.incomingCount || "dot" : 0;

  // Clear a previous account's badge before the browser paints the next view.
  useLayoutEffect(() => {
    const source = { badge };
    current = source;
    for (const listener of listeners) listener();
    return () => {
      if (current !== source) return;
      current = null;
      for (const listener of listeners) listener();
    };
  }, [badge]);
}

export function useOneOnOneInboxCount() {
  return useSyncExternalStore(subscribe, snapshot, emptySnapshot);
}
