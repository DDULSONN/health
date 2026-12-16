import { NextResponse } from "next/server";

import { recordEmailMarketingUnsubscribe } from "@/lib/marketing-email";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { createClient, createAdminClient } from "@/lib/supabase/server";

function getClientIp(request: Request) {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    null
  );
}

async function getCurrentUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return user;
}

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const admin = createAdminClient();
  const res = await admin.rpc("get_email_marketing_unsubscribe_status", { p_user_id: user.id });

  if (res.error) {
    console.error("[GET /api/mypage/marketing-consent] failed", res.error);
    return NextResponse.json({ error: "수신 설정을 불러오지 못했습니다." }, { status: 500 });
  }

  const rows = res.data ?? [];
  return NextResponse.json({
    opted_out: rows.length > 0,
    unsubscribed_at: rows[0]?.unsubscribed_at ?? null,
  });
}

export async function POST(request: Request) {
  const originResponse = ensureAllowedMutationOrigin(request);
  if (originResponse) return originResponse;

  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const body = (await request.json().catch(() => ({}))) as { opted_out?: unknown };
  if (typeof body?.opted_out !== "boolean") {
    return NextResponse.json({ error: "변경할 수신 설정을 선택해 주세요." }, { status: 400 });
  }
  const optedOut = body.opted_out;
  const admin = createAdminClient();

  if (!optedOut) {
    const deleteRes = await admin.rpc("clear_email_marketing_unsubscribes", { p_user_id: user.id });

    if (deleteRes.error) {
      console.error("[POST /api/mypage/marketing-consent] opt-in failed", deleteRes.error);
      return NextResponse.json({ error: "수신거부 해제에 실패했습니다." }, { status: 500 });
    }

    return NextResponse.json({ ok: true, opted_out: false });
  }

  try {
    await recordEmailMarketingUnsubscribe(admin, {
      userId: user.id,
      email: user.email ?? null,
      campaignKey: "all",
      source: "mypage",
      reason: "user_requested",
      userAgent: request.headers.get("user-agent"),
      ipAddress: getClientIp(request),
    });
  } catch (error) {
    console.error("[POST /api/mypage/marketing-consent] opt-out failed", error instanceof Error ? error.name : (error as { code?: string })?.code);
    return NextResponse.json({ error: "수신거부 처리에 실패했습니다." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, opted_out: true });
}
