"use client";

import Link from "next/link";
import LovePassIcon from "@/components/dating/LovePassIcon";
import { OPEN_QUICK_PASS } from "@/lib/dating-open-quick-pass";
import { useHomePassEligibility } from "@/lib/use-home-pass-eligibility";

export default function QuickMatchQuotaOffer({ openPlus }: { openPlus: () => void }) {
  const member = useHomePassEligibility(true);
  const { dailyLikes, durationDays, priceKrw } = OPEN_QUICK_PASS;
  if (member?.pass) {
    return <Link href="/dating/love-pass" prefetch={false} className="inline-flex min-h-11 items-center gap-1 px-2 text-xs font-semibold"><LovePassIcon />패스 이용 중</Link>;
  }
  const eligible = member?.pass === null && member.saleAvailable === true && member.purchaseEligible === true;
  return (
    <div className="w-full">
      {eligible ? (
        <>
          <p className="mb-2 break-keep text-xs leading-5 text-neutral-700">
            짐툴 패스로 횟수 제한 없이 둘러보세요. 좋아요는 하루 {dailyLikes}회까지 보낼 수 있어요.
          </p>
          <Link href="/dating/love-pass" prefetch={false}
            className="flex min-h-11 w-full flex-wrap items-center justify-between gap-1 rounded-lg bg-neutral-950 px-3 text-xs font-semibold text-white hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2">
            <span className="inline-flex items-center gap-1.5"><LovePassIcon />짐툴 패스 보기</span>
            <span>{durationDays}일 · {priceKrw.toLocaleString("ko-KR")}원</span>
          </Link>
        </>
      ) : null}
      <button type="button" onClick={openPlus}
        className="inline-flex min-h-11 items-center rounded-md px-2 text-xs font-medium text-neutral-700 underline underline-offset-4 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2">
        빠른매칭 플러스 보기
      </button>
    </div>
  );
}
