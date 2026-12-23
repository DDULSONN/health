"use client";

import Link from "next/link";
import { useContext } from "react";
import CompactPaidOffer from "@/components/dating/CompactPaidOffer";
import { useChristmasActive } from "@/components/dating/ChristmasCard";
import { OpenCardPassContext } from "@/lib/use-home-pass-eligibility";
import { DATING_PAID_FIXED_HOURS } from "@/lib/dating-paid";
import { INSTANT_CARD_PRICE_KRW } from "@/lib/contextual-paid-offers";

export default function InstantOpenCardHint() {
  const member = useContext(OpenCardPassContext);
  const christmasActive = useChristmasActive();
  if (member === null) return null;
  if (member?.pass && member.pass.publicationsRemaining !== 0) {
    if (!member.canPublish || !member.pass.publicationsRemaining || member.ownCard?.status !== "pending") return null;
    return (
      <Link href="/dating/love-pass" prefetch={false}
        className="mt-3 flex min-h-12 flex-wrap items-center justify-between gap-1 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2">
        <span>패스 바로 공개 {member.pass.publicationsRemaining}회 남음</span>
        <span className="font-semibold">패스로 24시간 공개하기 ›</span>
      </Link>
    );
  }
  return (
    <div className="mt-3">
      <CompactPaidOffer title={`결제 후 바로 ${DATING_PAID_FIXED_HOURS}시간 공개`}
        description={christmasActive ? "25일까지 크리스마스 계획을 고르면 카드에 특별 테두리가 생겨요. 무료 대기 순번은 그대로예요."
          : "기존 사진과 소개를 확인하고 별도 카드로 등록해요. 무료 대기 순번은 그대로예요."}
        itemId="paid_card" amount={INSTANT_CARD_PRICE_KRW} placement="open_card_waiting">
        <Link href="/dating/paid?apply=1&source=open_card" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-neutral-950 px-3 text-xs font-semibold text-white hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 sm:w-auto">
          대기 없이 등록 · {INSTANT_CARD_PRICE_KRW.toLocaleString("ko-KR")}원
        </Link>
      </CompactPaidOffer>
    </div>
  );
}
