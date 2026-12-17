import type { ReactNode } from "react";

import LovePassIcon from "@/components/dating/LovePassIcon";

export function PassTicket({ title, active, children }: { title: string; active: boolean; children: ReactNode }) {
  return (
    <div className="relative flex min-h-32 isolate overflow-hidden rounded-[22px] bg-[#202026] text-white">
      <div className="flex min-w-0 flex-1 flex-col justify-center px-4 py-5 min-[360px]:px-5 sm:px-6">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-[#ffb2c2]">
          {active ? <span className="size-1.5 rounded-full bg-[#ff7794]" /> : null}
          {active ? "이용 중" : "오픈카드 · 빠른매칭"}
        </span>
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
