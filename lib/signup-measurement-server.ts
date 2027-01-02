import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { User } from "@supabase/supabase-js";
import { readSignupEmailConsentToken } from "@/lib/signup-email-consent-server";
import { createAdminClient } from "@/lib/supabase/server";

const cookieName = "__Host-gym-signup-v1";
const day = 86400000;
function signingKey(req: Request) {
  if (process.env.VERCEL_ENV !== "production" || req.method !== "POST" ||
      req.url !== "https://helchang.com/api/signup/email-marketing" ||
      req.headers.get("origin") !== "https://helchang.com" ||
      req.headers.has("authorization") ||
      (req.headers.has("sec-fetch-site") && req.headers.get("sec-fetch-site") !== "same-origin")) return null;
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return secret && secret.length >= 32 ? secret : null;
}
function stamp(secret: string, attempt: string, token: string) {
  return createHmac("sha256",secret).update("gym-signup-measure-v1|" + attempt + "|" + token).digest("hex");
}

// Bind the opt-in to the exact existing signup attempt, without interpreting email marketing permission.
// Do not add anything to the callback URL, provider parameters, account metadata or browser storage.
export function noteSignupChoice(req: Request, res: Response, token: string) {
  try {
    const key = signingKey(req);
    if (!key) return;
    const opted = req.headers.get("x-gym-signup-measurement") === "signup-v1";
    if (!opted && !req.headers.get("cookie")?.includes(cookieName+"=")) return;
    const id = randomUUID();
    const value = opted ? id+"."+stamp(key,id,token) : "";
    res.headers.append("Set-Cookie",cookieName+"="+value+"; Path=/; HttpOnly; SameSite=Lax; Max-Age="+(opted?86400:0)+"; Secure");
  } catch { /* Missing cookie or configuration loses measurement only. */ }
}

export function finishSignupMeasurement(req: Request, user: User, token: unknown) {
  try {
    const key = signingKey(req);
    if (!key || !user.email_confirmed_at || !user.id || typeof token !== "string" || token.length > 2048) return;
    const candidates = (req.headers.get("cookie") || "").split(";").map(s => s.trim())
      .filter(s => s.startsWith(cookieName+"="));
    if (candidates.length !== 1) return;
    const pair = candidates[0].slice(cookieName.length+1).match(/^([0-9a-f-]{36})\.([0-9a-f]{64})$/);
    if (!pair || !timingSafeEqual(Buffer.from(pair[2]),Buffer.from(stamp(key,pair[1],token)))) return;
    const prior = readSignupEmailConsentToken(token,user);
    if (!prior || !Number.isSafeInteger(prior.issuedAt)) return;
    const created = Date.parse(user.created_at), verified = Date.parse(user.email_confirmed_at);
    const now = Date.now();
    if (![created,verified].every(Number.isFinite) || created < prior.issuedAt || verified < created ||
        verified > now || now-prior.issuedAt >= day) return;
    const member=user.id, receipt=pair[1], issued_ms=prior.issuedAt;
    // Schedule only after the normal HTTP response. No await, alert, redirect or retry inside signup.
    after(async () => {
      try {
        const admin = createAdminClient({signal:AbortSignal.timeout(3000)});
        const { error } = await admin.rpc("gym_signup_measure_claim_v1", { member, receipt, issued_ms });
        if (error) console.warn("[signup-measurement] optional record unavailable");
      } catch { console.warn("[signup-measurement] optional record skipped"); }
    });
  } catch { /* e.g. no post-response context, no receipt, or unavailable auth metadata */ }
}
