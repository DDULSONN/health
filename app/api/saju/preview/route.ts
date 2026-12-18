import { NextResponse } from "next/server";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { parseSajuInput } from "@/lib/saju/input";
import { buildSajuPreview } from "@/lib/saju/report";

const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  const blocked = ensureAllowedMutationOrigin(request);
  if (blocked) return blocked;
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || Number(request.headers.get("content-length")) > 512) {
    return NextResponse.json({ message: "입력 형식을 확인해 주세요." }, { status: 400, headers });
  }
  const input = parseSajuInput(await request.json().catch(() => null));
  if (!input) {
    return NextResponse.json({ message: "생년월일과 시간을 확인해 주세요. 음력이라면 윤달 여부도 확인해 주세요." }, { status: 400, headers });
  }
  return NextResponse.json({ preview: buildSajuPreview(input), solarDate: input.date }, { headers });
}
