"use client";

import Link from "next/link";
import { useSyncExternalStore } from "react";
import { SocksArt } from "./SocksArt";
import { SOCKS_TOTAL } from "@/lib/socks-event";

const opens = Date.parse("2026-12-25T00:00:00+09:00");
const closes = Date.parse("2027-01-01T00:00:00+09:00");
const results = Date.parse("2027-01-02T00:00:00+09:00");
const ends = Date.parse("2027-01-10T00:00:00+09:00");

function period() {
  const now = Date.now();
  if (now >= opens && now < closes) return "open";
  if (now >= results && now < ends) return "results";
  return null;
}

function subscribe(update: () => void) {
  const timers = [opens, closes, results, ends]
    .map(at => at - Date.now()).filter(ms => ms > 0 && ms < 2_147_483_647)
    .map(ms => window.setTimeout(update, ms));
  window.addEventListener("pageshow", update);
  return () => {
    timers.forEach(id => window.clearTimeout(id));
    window.removeEventListener("pageshow", update);
  };
}

export function SocksBanner({ member = false }: { member?: boolean }) {
  const phase = useSyncExternalStore(subscribe, period, () => null);
  if (!phase || (phase === "results" && !member)) return null;
  return (
    <Link href="/events/socks" prefetch={false}
      className="mb-3 flex items-center gap-3 rounded-2xl border border-[#d1e5d9] bg-[#f1f8f3] px-3.5 py-2.5 text-[#154536] hover:border-[#558470] focus-visible:outline-2">
      <SocksArt className="w-14 shrink-0 rounded-xl bg-[#174c40] p-1" />
      <span className="min-w-0 flex-1 break-keep">
        <span className="block text-xs font-semibold text-[#9a2938]">
          {phase === "open" ? "연말 선물 · 12.31까지 조건 충족 시 자동 응모" : "당첨자 배송지 입력 · 1.9까지"}
        </span>
        <strong className="mt-0.5 block text-[15px] leading-5">
          {phase === "open" ? `최대 ${SOCKS_TOTAL}분께 스포츠 양말을 드려요` : "양말 이벤트 결과 확인하기"}
        </strong>
      </span>
      <span aria-hidden="true" className="text-xl">→</span>
    </Link>
  );
}
