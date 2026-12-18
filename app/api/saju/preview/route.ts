import { NextResponse } from "next/server";

// Older tabs must not be able to request a new reading without checkout.
export function POST() {
  return NextResponse.json({ message: "무료 미리보기가 종료됐어요. 새로고침 후 이용해 주세요." }, {
    status: 410, headers: { "Cache-Control": "private, no-store" },
  });
}
