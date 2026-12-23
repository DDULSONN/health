"use client";

import Link from "next/link";
import { useContext } from "react";
import { OpenCardPassContext } from "@/lib/use-home-pass-eligibility";
import { createEventWindowHook } from "@/lib/use-event-window";
import {
  CHRISTMAS_END, CHRISTMAS_PLANS, CHRISTMAS_START, isChristmasPlan,
  type ChristmasCardFields, type ChristmasPlan,
} from "@/lib/dating-christmas";

export const useChristmasActive = createEventWindowHook(CHRISTMAS_START, CHRISTMAS_END);

export function useCardPlan(card?: ChristmasCardFields | null) {
  const active = useChristmasActive();
  return active && card?.display_mode === "instant_public" && isChristmasPlan(card.christmas_plan)
    ? card.christmas_plan : null;
}

function Holly() {
  return (
    <svg aria-hidden="true" width="30" height="25" viewBox="0 0 40 32" fill="none" className="shrink-0">
      <path fill="#185943" d="M19 22C9 24 10 17 2 16c5-5 3-8 2-13 7 5 9 1 14 2-1 8 8 9 1 17Z" />
      <path fill="#388161" d="M20 22c-3-7 5-9 5-15 5 3 9 2 13 1-3 4-4 7-2 13-6-2-9 7-16 1Z" />
      <path stroke="#f8dda4" strokeLinecap="round" strokeWidth="1.4" d="m10 10 9 11m12-8-10 9" />
      <circle cx="16" cy="21" r="4.4" fill="#ae2534" />
      <circle cx="24" cy="21.5" r="4.7" fill="#e23d3d" />
      <circle cx="19" cy="26" r="4.7" fill="#ce242b" />
      <path stroke="#ffd5ad" strokeLinecap="round" strokeWidth="1.5" d="m22 20 .8-.6m-5.7 5 .8-.6m-4-4 .8-.6" />
    </svg>
  );
}

export function ChristmasOpenCardPromo({ editId }: { editId?: string }) {
  const active = useChristmasActive();
  const member = useContext(OpenCardPassContext);
  if (!active || (!editId && (!member || (member.pass && member.pass.publicationsRemaining !== 0)))) return null;
  return (
    <Link href={editId ? `/dating/paid?editId=${encodeURIComponent(editId)}` : "/dating/paid?apply=1&source=open_card"}
      prefetch={false} data-christmas-promo
      className="mb-3 flex min-h-12 items-center gap-2 rounded-xl border border-[#e9dabc] bg-[#fffaf0] px-3 py-2 text-[#174c3b] focus-visible:outline-2 focus-visible:outline-offset-2">
      <Holly />
      <span className="min-w-0 flex-1 break-keep">
        <span className="block text-[11px] font-bold text-[#a22a33]">대기 없이 등록 전용 · 12/25까지</span>
        <span className="block text-[13px] font-semibold">크리스마스 계획을 고르면 특별 테두리가 생겨요</span>
      </span>
      <span className="shrink-0 text-xs font-bold">{editId ? "카드 수정" : "등록 보기"} ›</span>
    </Link>
  );
}

export function ChristmasBadge({ plan }: { plan: ChristmasPlan }) {
  const choice = CHRISTMAS_PLANS[plan];
  return (
    <div className="christmas-plan flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 px-1.5 py-2 text-center">
      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#a22a33]">
        <Holly />크리스마스엔
      </span>
      <span className="text-[13px] font-bold leading-5 tracking-tight text-[#124936] [word-break:keep-all]">
        <span aria-hidden="true">{choice.icon}</span> {choice.label}
      </span>
    </div>
  );
}

const choices = [...Object.keys(CHRISTMAS_PLANS) as ChristmasPlan[], null];

export function ChristmasPicker({ value, onChange, disabled }: {
  value: ChristmasPlan | null;
  onChange: (choice: ChristmasPlan | null) => void;
  disabled: boolean;
}) {
  return (
    <fieldset className="min-w-0 rounded-xl border border-[#e8dac2] bg-[#fffaf0] p-3" disabled={disabled}>
      <legend className="sr-only">크리스마스 계획 (선택)</legend>
      <div className="flex flex-wrap items-center gap-1 text-sm font-bold text-[#174c3b]">
        <Holly /> 크리스마스에 뭐 하세요?
        <span className="ml-auto text-xs font-medium text-neutral-500">선택</span>
      </div>
      <p className="mt-1 text-xs leading-5 text-neutral-600 [word-break:keep-all]">
        선택하면 12월 25일까지 회원에게 내 계획과 크리스마스 테두리가 보여요.
      </p>
      <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {choices.map(choice => (
          <label key={choice ?? "off"} className="relative flex cursor-pointer">
            <input type="radio" name="christmas-plan" value={choice ?? ""} checked={value === choice}
              onChange={() => onChange(choice)} className="peer sr-only" />
            <span className="flex min-h-11 w-full items-center justify-center gap-1 rounded-lg border border-[#dfd8ce] bg-white px-1 text-center text-[13px] font-semibold leading-4 tracking-tight text-neutral-700 [word-break:keep-all] peer-checked:border-[#195540] peer-checked:bg-[#195540] peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#aa273a]">
              {choice ? <><span aria-hidden="true">{CHRISTMAS_PLANS[choice].icon}</span>{CHRISTMAS_PLANS[choice].label}</> : "표시 안 함"}
            </span>
          </label>
        ))}
      </div>
      {value ? (
        <div aria-live="polite" className="christmas-frame mt-3 overflow-hidden rounded-xl">
          <ChristmasBadge plan={value} />
        </div>
      ) : null}
    </fieldset>
  );
}
