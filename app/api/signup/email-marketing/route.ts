import { NextResponse } from "next/server";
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
      return result;
    }
    if (body.action !== "record") return NextResponse.json({ ok: false }, { status: 400 });
    const { user, authMode } = await getRequestAuthContext(request);
    if (!user) return NextResponse.json({ ok: false }, { status: 401 });
    try {
      if (authMode === "cookie") finishSignupMeasurement(request, user, body.token);
    } catch { /* This must never affect the existing email preference or signup. */ }
    await recordSignupEmailConsent(createAdminClient(), user, body.token);
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false }, { status: 503 });
  }
}
