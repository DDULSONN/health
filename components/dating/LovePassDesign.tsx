import type { ReactNode } from "react";

import LovePassIcon from "@/components/dating/LovePassIcon";
import { APPLY_CREDIT_PACK, comparePassProducts, INSTANT_CARD_PRICE_KRW, QUICK_PLUS } from "@/lib/contextual-paid-offers";
import { OPEN_QUICK_PASS } from "@/lib/dating-open-quick-pass";
import { DATING_PAID_FIXED_HOURS } from "@/lib/dating-paid";

const comparison = comparePassProducts(OPEN_QUICK_PASS);
const won = (amount: number) => `${amount.toLocaleString("ko-KR")}원`;

export function PassTicket({ title, active, children }: { title: string; active: boolean; children: ReactNode }) {
  return (
    <div className={`relative flex isolate overflow-hidden rounded-[22px] bg-[#202026] text-white ${active ? "min-h-32" : "min-h-26 min-[360px]:min-h-32"}`}>
      <div className="flex min-w-0 flex-1 flex-col justify-center px-4 py-2.5 min-[360px]:px-5 min-[360px]:py-4 sm:px-6">
        {active ? <span className="flex items-center gap-1.5 text-xs font-semibold text-[#ffb2c2]">
          <span className="size-1.5 rounded-full bg-[#ff7794]" /> 이용 중
        </span> : null}
        <h1 className="mb-1.5 mt-1 text-[23px] font-extrabold leading-8 tracking-[-0.045em] min-[360px]:text-[26px]">{title}</h1>
        <div className="break-keep text-[13px] leading-5 tracking-tight text-zinc-200">{children}</div>
      </div>
      <div className="relative flex w-[31%] shrink-0 items-center justify-center border-l border-dashed border-white/25 px-1" aria-hidden="true">
        <span className="absolute -left-2 -top-2 size-4 rounded-full bg-white" />
        <LovePassIcon size="ticket" />
        <span className="absolute -bottom-2 -left-2 size-4 rounded-full bg-white" />
      </div>
    </div>
  );
}

export const nextArrow = (
  <svg aria-hidden="true" className="shrink-0 text-neutral-500" width="16" height="16" viewBox="0 0 20 20" fill="none">
    <path d="m7 4.5 5.5 5.5L7 15.5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

export function PassPriceComparison() {
  if (!comparison) return null;
  const { packs, creditsKrw, cardsKrw, totalKrw, differenceKrw, percent } = comparison;
  const { durationDays, extraApplications, instantPublishes, instantCooldownDays, dailyLikes } = OPEN_QUICK_PASS;
  const items = [
    [`지원권 ${extraApplications}장`, creditsKrw, `${APPLY_CREDIT_PACK.size}장 ${won(APPLY_CREDIT_PACK.priceKrw)} × ${packs}묶음`, `패스 지원권은 ${durationDays}일 안에 사용해요.`],
    [`대기 없이 등록 ${instantPublishes}회`, cardsKrw, `별도 카드 ${DATING_PAID_FIXED_HOURS}시간 · ${won(INSTANT_CARD_PRICE_KRW)} × ${instantPublishes}회`, `패스는 기존 대기 카드를 ${instantCooldownDays}일에 한 번, 24시간 공개해요.`],
    [`빠른매칭 플러스 ${QUICK_PLUS.durationDays}일`, QUICK_PLUS.priceKrw, `단품은 하루 ${QUICK_PLUS.dailyLimit}회 보기`, `패스는 무제한 보기와 하루 좋아요 ${dailyLikes}회를 제공해요.`],
  ] as const;
  return (
    <details className="group mt-2 rounded-xl bg-rose-50 tracking-tight">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-1 rounded-xl px-3 py-2 focus-visible:outline-2 focus-visible:outline-rose-700 min-[360px]:px-4 [&::-webkit-details-marker]:hidden">
        <span className="flex flex-col break-keep">
          <span className="text-xs leading-5 text-zinc-700">유사 상품 3종 합계 {won(totalKrw)}</span>
          <span className="text-sm font-bold leading-5 text-rose-800">
            패스와 {won(differenceKrw)} 차이{percent > 0 && percent < 100 ? ` (약 ${percent}%)` : ""}
          </span>
        </span>
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-rose-900">
          비교 기준 <span className="rotate-90 group-open:-rotate-90">{nextArrow}</span>
        </span>
      </summary>
      <div className="mx-3 border-t border-rose-200/70 pb-3 text-xs leading-5 text-zinc-700 min-[360px]:mx-4">
        <dl className="divide-y divide-rose-200/60">
          {items.map(([name, amount, basis, terms]) => (
            <div key={name} className="grid grid-cols-[1fr_auto] gap-x-1 break-keep py-2">
              <dt className="text-[13px] font-semibold text-zinc-950">{name}</dt>
              <dd className="font-semibold tabular-nums text-zinc-950">{won(amount)}</dd>
              <dd className="col-span-2">{basis}</dd>
              <dd className="col-span-2">{terms}</dd>
            </div>
          ))}
        </dl>
        <p className="break-keep border-t border-rose-200/70 pt-2">대기 카드 먼저 보기는 패스 전용이라 합계에서 제외했어요.</p>
      </div>
    </details>
  );
}

const symbols = {
  nearby: (
    <>
      <path d="M24 12c0 6-7 12-9 14-2-2-9-8-9-14a9 9 0 1 1 18 0Z" fill="#ffe4eb" />
      <circle cx="15" cy="12" r="3.6" fill="#f74870" stroke="none" />
      <path d="M8 26.5H4m22 0h-4" />
    </>
  ),
  apply: (
    <>
      <g transform="rotate(-12 15 15)">
        <path d="M5 6h20a2 2 0 0 1 2 2v4a3 3 0 0 0 0 6v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a3 3 0 0 0 0-6V8a2 2 0 0 1 2-2Z" fill="#fff" />
        <path d="m8 15 3 3 5-6" stroke="#f12b56" strokeWidth="2.4" />
        <path d="M21 9v1m0 4v2m0 4v1" />
      </g>
    </>
  ),
  publish: (
    <>
      <rect x="4" y="7" width="17" height="20" rx="4" fill="#fff" />
      <path d="M12.5 22V13m-4 4 4-4 4 4" stroke="#f12b56" strokeWidth="2.4" />
      <path d="M23 1q0 6 6 6-6 0-6 6 0-6-6-6 6 0 6-6Z" stroke="#f12b56" fill="#f12b56" />
    </>
  ),
  quick: (
    <>
      <path d="M15 25C11 22 3 16 3 10a6.5 6.5 0 0 1 12-3 6.5 6.5 0 0 1 12 3c0 6-8 12-12 15Z" fill="#ffe4eb" />
      <path d="m17 8-7 8h4l-1 6 7-9h-4Z" stroke="none" fill="#f12b56" />
    </>
  ),
};

export function BenefitIcon({ name }: { name: keyof typeof symbols }) {
  return (
    <svg aria-hidden="true" width="28" height="28" viewBox="0 0 30 30" stroke="#26232c" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none" className="shrink-0">
      {symbols[name]}
    </svg>
  );
}
