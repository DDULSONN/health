import { NextResponse } from "next/server";
import { requireAdminRoute } from "@/lib/admin-route";

const reply = (body: unknown, status = 200) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});
export async function GET(request: Request) {
  try {
    const guard = await requireAdminRoute();
    if (!guard.ok) return guard.response;
    const days = new URL(request.url).searchParams.get("days") ?? "7";
    if (!["1", "7", "30"].includes(days)) return reply({ error: "기간 오류" }, 400);
    const { data, error } = await guard.admin.rpc("admin_friend_style_summary", { p_days: Number(days) });
    if (!error && typeof data?.visitors === "number") return reply(data);
  } catch { /* Avoid returning errors from the database to clients. */ }
  return reply({ error: "친구 테스트 통계를 불러오지 못했어요." }, 503);
}
