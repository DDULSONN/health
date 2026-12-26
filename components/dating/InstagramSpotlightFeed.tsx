"use client";

import { useCallback, useId, useMemo, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { nextInstagramSpotlightExpiry, splitInstagramSpotlightRows, type InstagramSpotlightPinFields } from "@/lib/instagram-spotlight-feed";

type OpenCardRow = { id: string; expires_at: string | null } & InstagramSpotlightPinFields;

const noExpiry = () => null;

/** The next deadline is a stable snapshot: grouping never changes between two deadlines. */
function useSpotlightExpiry(items: OpenCardRow[]) {
  const getSnapshot = useCallback(() => nextInstagramSpotlightExpiry(items, Date.now()), [items]);
  const subscribe = useCallback((onChange: () => void) => {
    if (getSnapshot() === null) return () => {};
    let timer: number | undefined;
    const schedule = () => {
      if (timer !== undefined) window.clearTimeout(timer);
      const now = Date.now();
      const next = nextInstagramSpotlightExpiry(items, now);
      timer = next === null ? undefined : window.setTimeout(check, Math.min(next - now, 2_147_483_647));
    };
    const check = () => { onChange(); schedule(); };
    const onVisibility = () => { if (document.visibilityState === "visible") check(); };

    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", check);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", check);
    };
  }, [getSnapshot, items]);
  return useSyncExternalStore(subscribe, getSnapshot, noExpiry);
}

export default function InstagramSpotlightFeed<T extends OpenCardRow>({ items, paidCards, emptyNotice, pagination, renderCard, inlineHint, event, spotlight, offer }: {
  event?: ReactNode;
  spotlight?: ReactNode;
  offer?: ReactNode;
  inlineHint?: ReactElement | null;
  items: T[];
  paidCards: ReactElement | null;
  emptyNotice: ReactElement;
  pagination: ReactElement | null;
  renderCard: (card: T) => ReactNode;
}) {
  const titleId = useId();
  const nextExpiry = useSpotlightExpiry(items);
  const { pinned, regular } = useMemo(
    // All crossed deadlines are before the nearest future one, or have already passed.
    () => splitInstagramSpotlightRows(items, nextExpiry === null ? Number.MAX_SAFE_INTEGER : nextExpiry - 1), [items, nextExpiry],
  );

  return <>
    {paidCards}
    {pinned.length > 0 ? (
      <section aria-labelledby={titleId} className="mb-3 border-b border-neutral-200 pb-3">
        <h3 id={titleId} className="mb-2 text-xs font-bold text-neutral-700">특별 고정</h3>
        <div className="grid grid-cols-2 gap-2.5 md:gap-3">{pinned.map(renderCard)}</div>
      </section>
    ) : null}
    {!paidCards && !pinned.length && !regular.length ? emptyNotice : null}
    <div role={regular.length ? "group" : undefined} aria-label={regular.length ? "일반 오픈카드" : undefined}
      className="grid grid-cols-2 gap-2.5 md:gap-3">
      {regular.slice(0, 2).map(renderCard)}
      {event && <div className="col-span-full min-w-0 empty:hidden [&>*]:mb-0">{event}</div>}
      {regular.slice(2, 4).map(renderCard)}
      {inlineHint}
      {regular.slice(4, 6).map(renderCard)}
      {spotlight && <div className="col-span-full min-w-0 empty:hidden [&>*]:mb-0">{spotlight}</div>}
      {regular.slice(6, 8).map(renderCard)}
      {offer && <div className="col-span-full min-w-0 empty:hidden [&>*]:mb-0">{offer}</div>}
      {regular.slice(8).map(renderCard)}
    </div>
    {pagination}
  </>;
}
