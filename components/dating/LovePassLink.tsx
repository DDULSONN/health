"use client";

import Link from "next/link";
import LovePassIcon from "@/components/dating/LovePassIcon";
import { useEffect, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";
import { getPassDailyLabel } from "@/lib/contextual-paid-offers";
import { OPEN_QUICK_PASS } from "@/lib/dating-open-quick-pass";
import { useHomePassEligibility } from "@/lib/use-home-pass-eligibility";

const dailyLabel = getPassDailyLabel(OPEN_QUICK_PASS);
const { priceKrw, durationDays } = OPEN_QUICK_PASS;

function HomePassLink() {
  const member = useHomePassEligibility(true);
  if (!member?.saleAvailable || member.pass !== null) return null;
  return (
    <Link href="/dating/love-pass" prefetch={false}
      className="inline-flex min-h-11 items-center gap-1 rounded-lg px-1 text-xs font-semibold text-neutral-800 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
      <LovePassIcon size={20} />
      {member.purchaseEligible ? (
        <span className="flex flex-col leading-4 tracking-tight">
          <span>짐툴 패스{dailyLabel ? <span className="ml-1 text-rose-700">{dailyLabel}</span> : null}</span>
          <span className="text-[11px] font-medium text-neutral-600">{durationDays}일 {priceKrw.toLocaleString("ko-KR")}원</span>
        </span>
      ) : "대기 카드 먼저 보기"}
      <span aria-hidden="true">›</span>
    </Link>
  );
}

export default function LovePassLink({ placement = "inline" }: { placement?: "inline" | "open-card-home" }) {
  return placement === "open-card-home" ? <HomePassLink /> : <InlinePassLink />;
}

function InlinePassLink() {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetchClientJson<{ saleAvailable: boolean }>("/api/dating/love-pass?availability=1", { cache: "no-store", signal: controller.signal })
      .then(({ response, body }) => { if (!controller.signal.aborted && response.ok && body?.saleAvailable === true) setAvailable(true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!available) return null;
  return (
    <Link href="/dating/love-pass" prefetch={false}
      className="inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs font-medium text-neutral-700 underline-offset-4 hover:bg-neutral-50 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900">
      <LovePassIcon size={20} />
      패스 혜택 보기 <span aria-hidden="true">›</span>
    </Link>
  );
}
