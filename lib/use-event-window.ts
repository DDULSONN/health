"use client";

import { useSyncExternalStore } from "react";

// One timer per event, even if many cards are rendered in the same tab.
export function createEventWindowHook(start: number, end: number) {
  const listeners = new Set<() => void>();
  let timer: number | undefined;
  function tick() {
    window.clearTimeout(timer);
    const now = Date.now();
    if (now < end) {
      const next = now < start ? start : end;
      timer = window.setTimeout(tick, Math.min(next - now, 2_147_483_647));
    }
    listeners.forEach(notify => notify());
  }
  function subscribe(notify: () => void) {
    if (Date.now() >= end) return () => {};
    listeners.add(notify);
    if (listeners.size === 1) {
      tick();
      window.addEventListener("pageshow", tick);
      document.addEventListener("visibilitychange", tick);
    }
    return () => {
      listeners.delete(notify);
      if (!listeners.size) {
        window.clearTimeout(timer);
        window.removeEventListener("pageshow", tick);
        document.removeEventListener("visibilitychange", tick);
      }
    };
  }
  const snapshot = () => {
    const now = Date.now();
    return start <= now && now < end;
  };
  const serverSnapshot = () => false;
  return function useEventWindow() {
    return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  };
}
