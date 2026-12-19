import { normalizeFailureOrderId } from "@/lib/payment-guidance";
import { recordCheckoutObservation } from "@/lib/growth-analytics";

// This is not an acknowledgement from Toss. Do not include the checkout URL,
// referrer (which may contain paymentKey), contact details or a matching ID.
export async function observeContactCheckout(
  orderId: unknown,
  stage: "redirect_requested" | "page_left" | "auth_return",
) {
  try {
    if (!normalizeFailureOrderId(orderId)) return;
    await fetch("/api/analytics/contact-checkout", {
      method: "POST", credentials: "same-origin", keepalive: true,
      referrerPolicy: "origin", redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, stage }),
      signal: AbortSignal.timeout(5000),
    });
  } catch { /* A failed observation must never block checkout or confirmation. */ }
}

// Scope the pagehide listener to this navigation. An unrelated navigation
// after a blocked redirect must not count as leaving for this order.
export function observeContactRedirect(orderId: unknown) {
  try {
    if (!normalizeFailureOrderId(orderId)) return;
    void observeContactCheckout(orderId, "redirect_requested");
    let left = false;
    const leaving = (event: PageTransitionEvent) => {
      left = true;
      void observeContactCheckout(orderId, "page_left");
      if (event?.persisted) window.addEventListener("pageshow", (ev) => {
        if (ev.persisted) recordCheckoutObservation("back_from_redirect");
      }, { once: true });
    };
    window.addEventListener("pagehide", leaving, { once: true });
    window.setTimeout(() => {
      window.removeEventListener("pagehide", leaving);
      if (!left && document.visibilityState === "visible") recordCheckoutObservation("still_visible_10s");
    }, 10000);
  } catch { /* No browser diagnostics dependency on the purchase path. */ }
}
