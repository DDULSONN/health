import { NextResponse } from "next/server";
import { getCityViewTargetSex, normalizeDatingCityViewSex } from "@/lib/dating-city-view";
import { getCityViewPurchasePreview } from "@/lib/dating-purchase-fulfillment";
import { PROVINCE_ORDER } from "@/lib/region-city";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";

function reply(status: number, body: Record<string, unknown>) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

// An estimate only: no card IDs, access grants or payment orders leave this route.
export async function GET(req: Request) {
  const { user } = await getRequestAuthContext(req);
  if (!user) return reply(401, { ok: false });
  const params = new URL(req.url).searchParams;
  const province = PROVINCE_ORDER.find((name) => name === params.get("province"));
  const requestedSex = normalizeDatingCityViewSex(params.get("targetSex"));
  if (!province || !requestedSex) return reply(400, { ok: false });

  try {
    const admin = createAdminClient();
    const targetSex = await getCityViewTargetSex(admin, user.id, requestedSex);
    if (targetSex !== requestedSex) return reply(409, { ok: false });
    const { newCount, localCount } = await getCityViewPurchasePreview(admin, user.id, province, targetSex);
    return reply(200, { ok: true, province, targetSex, newCount, localCount });
  } catch {
    return reply(503, { ok: false });
  }
}
