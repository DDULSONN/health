import "server-only";
import { createHash } from "node:crypto";
import { after } from "next/server";
import type { createAdminClient } from "@/lib/supabase/server";
import { createGymtoolBridge } from "./kit/gymtool-bridge.mjs";

type Admin = ReturnType<typeof createAdminClient>;
type Event = "application" | "checkout";
const origin = "https://helchang.com";
const prefix = "__Host-gymtool-acq=";

// This is a lookup, never an opt-in. Missing consent, expired evidence, an
// inaccessible view or an ambiguous result all prevent the association.
async function permitted(admin: Admin, ticket: string, user: string, signal: AbortSignal) {
  const { data, error } = await admin
    .from("adkeke_active_measurement_consent_v1")
    .select("allowed")
    .eq("ticket", ticket)
    .eq("visitor", user)
    .abortSignal(signal)
    .maybeSingle();
  if (error || data?.allowed !== true || signal.aborted) throw Error("measurement-disabled");
  return true;
}

export function queueAdKekeOutcome(
  req: Request, admin: Admin, userId: string, authMode: string,
  event: Event, serverId: string | null | undefined,
): void {
  try {
    if (process.env.ADKEKE_OUTCOMES_ENABLED !== "1" || authMode !== "cookie" || !serverId ||
        req.method !== "POST" || req.headers.has("authorization") ||
        req.headers.get("origin") !== origin || new URL(req.url).origin !== origin) return;
    const values = (req.headers.get("cookie") ?? "").split(";")
      .map((value) => value.trim()).filter((value) => value.startsWith(prefix));
    if (values.length !== 1 || !/^[a-f0-9]{64}$/.test(values[0].slice(prefix.length))) return;
    const ticket = createHash("sha256").update(values[0].slice(prefix.length)).digest("hex");
    // Never retain the incoming body, login cookies, query, referrer or payment response.
    const isolated = new Request(origin + "/", {
      method: "POST", headers: { origin, cookie: values[0] },
    });
    after(async () => {
      try {
        const bridge = createGymtoolBridge({
          admin, timeoutMs: 1200,
          getRequestAuthContext: async () => ({ user: { id: userId }, authMode: "cookie" }),
          consent: (_: Request, signal: AbortSignal) => permitted(admin, ticket, userId, signal),
          verify: undefined, claim: undefined, verifyOther: undefined, loadConfirmations: undefined,
        });
        await bridge[event](isolated, serverId);
      } catch {
        // Never retry a completed business action or log its identifiers.
      }
    });
  } catch {
    // A disabled or unavailable after() queue must leave the original response alone.
  }
}
