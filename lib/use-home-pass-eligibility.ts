"use client";

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";

type MemberPass = {
  loggedIn: boolean;
  verified: boolean;
  saleAvailable: boolean;
  purchaseEligible: boolean;
  pass: { publicationsRemaining?: number } | null;
  canPublish?: boolean;
  ownCard?: { id: string; status?: "pending" | "public" } | null;
};

// undefined = outside the open-card page; null = do not advertise until verified.
export const OpenCardPassContext = createContext<MemberPass | null | undefined>(undefined);

// Only run for a relevant offer. A sale flag by itself says nothing about
// the signed-in member's existing benefits or eligibility.
export function useHomePassEligibility(enabled: boolean, viewerId?: string | null) {
  const shared = useContext(OpenCardPassContext);
  const shouldFetch = enabled && shared === undefined;
  // Callers are keyed by viewer. Turning an offer off and back on also needs a
  // new read, even for the same viewer; never display the previous result.
  const request = useMemo(() => ({ enabled: shouldFetch, viewerId }), [shouldFetch, viewerId]);
  const [result, setResult] = useState<{ request: typeof request; status: MemberPass } | null>(null);
  useEffect(() => {
    if (!request.enabled) return;
    const controller = new AbortController();
    const invalidate = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // The home page reloads restored sessions. Suppress old offers meanwhile.
      controller.abort();
      setResult(null);
    };
    window.addEventListener("pagehide", invalidate);
    void fetchClientJson<MemberPass>("/api/dating/love-pass", { cache: "no-store", signal: controller.signal })
      .then(({ response, body }) => {
        if (!controller.signal.aborted && response.ok && body?.loggedIn === true && body.verified === true) {
          setResult({ request, status: body });
        }
      }).catch(() => { /* No offer when a member's benefits are unknown. */ });
    return () => {
      window.removeEventListener("pagehide", invalidate);
      controller.abort();
    };
  }, [request]);
  if (!enabled) return null;
  if (shared !== undefined) return shared;
  return result?.request === request ? result.status : null;
}
