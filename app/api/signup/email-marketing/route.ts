import { NextResponse } from "next/server";
import { prepareMetaRegistration, markMetaRegistrationReady } from "@/lib/meta-registration-server";
import { noteSignupChoice, finishSignupMeasurement } from "@/lib/signup-measurement-server";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { createSignupEmailConsentToken, recordSignupEmailConsent } from "@/lib/signup-email-consent-server";

export async function POST(request: Request) {
  const denied = ensureAllowedMutationOrigin(request);
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ ok: false }, { status: 400 });
  try {
    if (body.action === "prepare") {
      if (typeof body.consented !== "boolean" || !["email", "google", "apple"].includes(body.provider) ||
        (body.provider === "email" && (typeof body.email !== "string" || body.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)))) {
        return NextResponse.json({ ok: false }, { status: 400 });
      }
      const token = createSignupEmailConsentToken({ consented: body.consented, provider: body.provider, email: body.provider === "email" ? body.email : "" });
      const result = NextResponse.json({ ok: true, token }, { headers: { "Cache-Control": "no-store" } });
      try { noteSignupChoice(request, result, token); } catch { /* Optional measurement. */ }
      try { prepareMetaRegistration(request, result, token); } catch { /* Optional, independent consent. */ }
      return result;
    }
    if (body.action !== "record") return NextResponse.json({ ok: false }, { status: 400 });
    const { user, authMode } = await getRequestAuthContext(request);
    if (!user) return NextResponse.json({ ok: false }, { status: 401 });
    try {
      if (authMode === "cookie") finishSignupMeasurement(request, user, body.token);
    } catch { /* This must never affect the existing email preference or signup. */ }
    await recordSignupEmailConsent(createAdminClient(), user, body.token);
    const result = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } });
    try {
      if (authMode === "cookie") markMetaRegistrationReady(request, result, user, body.token);
    } catch { /* Do not interfere with the existing signup response. */ }
    return result;
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
