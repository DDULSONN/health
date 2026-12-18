"use client";

import Link from "next/link";
import { useState } from "react";
import RunningHeart from "@/components/RunningHeart";
import SajuArt from "@/app/saju/SajuArt";
import { sajuVisible } from "@/lib/saju/visibility";

const dismissKey = "jimtool:romance-hint:v1";

function wasDismissed() {
  try { return window.sessionStorage.getItem(dismissKey) === "1"; }
  catch { return false; }
}

// Mounted only after the feed/session has resolved. One dismissal covers both tabs.
export default function RomanceHint({ kind }: { kind: "quiz" | "saju" }) {
  const [hidden, setHidden] = useState(wasDismissed);
  if (hidden || (kind === "saju" && !sajuVisible)) return null;
  const quiz = kind === "quiz";
  return (
    <aside aria-label="짐툴에서 가볍게 해보기" className={`col-span-full flex items-center rounded-2xl text-left ${quiz ? "bg-[#fff1e9]" : "mt-4 bg-[#edf4ee]"}`}>
      <Link href={quiz ? "/love-test" : "/saju"} prefetch={false}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl py-3 pl-2 focus-visible:outline-2 focus-visible:outline-rose-700 sm:gap-4 sm:pl-4">
        {quiz ? <RunningHeart className="w-1/4 max-w-28 shrink-0" /> :
          <span className="flex w-1/4 max-w-24 shrink-0 justify-center [&>svg]:h-auto [&>svg]:w-3/4"><SajuArt /></span>}
        <span className="break-keep">
          <strong className="block text-sm font-extrabold tracking-tight text-stone-900 sm:text-base">
            {quiz ? "운동은 각자, 연애는 같이?" : "나는 누구와 오래갈까?"}
          </strong>
          <span className={`mt-1 block text-xs font-semibold ${quiz ? "text-[#ac1b38]" : "text-[#26554a]"}`}>
            {quiz ? "연애 성향 테스트 · 12문항" : "연애·결혼 사주 · 1회 1,000원"} <span aria-hidden="true">→</span>
          </span>
        </span>
      </Link>
      <button type="button" aria-label="이번 방문에 안내 숨기기" className="grid size-11 shrink-0 place-items-center rounded-full text-stone-600 hover:bg-black/5" onClick={() => {
        setHidden(true);
        try { window.sessionStorage.setItem(dismissKey, "1"); } catch { /* Storage is optional. */ }
      }}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" fill="none" strokeWidth="1.6" strokeLinecap="round"><path d="m4 4 8 8m0-8-8 8" /></svg>
      </button>
    </aside>
  );
}
