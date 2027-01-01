"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ONE_ON_ONE_HOME_HREF } from "@/lib/dating-navigation";

const start = Date.parse("2027-01-01T00:00:00+09:00");
const end = Date.parse("2027-01-08T00:00:00+09:00");
const seenKey = "jimtool:recap:2026";
const poster = "/landing/match-recap-2026.webp";
const count = <>2026년 매칭 <strong className="text-[#bd2842]">20,047건</strong></>;

function inSeason() {
  const now = Date.now();
  return now >= start && now < end;
}

function subscribe(update: () => void) {
  const timers = [start, end].map(t => t - Date.now())
    .filter(delay => delay > 0 && delay <= 2_147_483_647)
    .map(delay => window.setTimeout(update, delay));
  window.addEventListener("pageshow", update);
  document.addEventListener("visibilitychange", update);
  return () => {
    timers.forEach(timer => window.clearTimeout(timer));
    window.removeEventListener("pageshow", update);
    document.removeEventListener("visibilitychange", update);
  };
}

function Milestone() {
  return <p className="mb-5 text-center text-sm font-medium tracking-tight text-[#4e5766]">2026년 짐툴 매칭 <strong className="text-[#bd2842]">2만 건 돌파</strong></p>;
}

export function MatchRecap({ landing = false }: { landing?: boolean }) {
  const active = useSyncExternalStore(subscribe, inSeason, () => false);
  if (!active) return landing ? <Milestone /> : null;
  return <RecapNotice landing={landing} />;
}

type Visit = "new" | "seen" | "hidden";
let fallback: Visit = "new";

function visit(): Visit {
  try {
    const value = localStorage.getItem(seenKey);
    return value === "seen" || value === "hidden" ? value : "new";
  } catch { return fallback; }
}

function remember(value: Visit) {
  fallback = value;
  try { localStorage.setItem(seenKey, value); } catch { /* Storage may be disabled. */ }
}

function RecapNotice({ landing }: { landing: boolean }) {
  const [status, setStatus] = useState(visit);
  const [open, setOpen] = useState(false);
  const banner = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === seenKey) setStatus(visit()); };
    const onRestore = (e: PageTransitionEvent) => { if (e.persisted) setStatus(visit()); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onRestore);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onRestore);
    };
  }, []);

  useEffect(() => {
    if (status !== "new" || !banner.current) return;
    // Don't count a greeting below the fold as read.
    if (!("IntersectionObserver" in window)) {
      remember("seen");
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        if (visit() === "new") remember("seen");
        observer.disconnect();
      }
    });
    observer.observe(banner.current);
    return () => observer.disconnect();
  }, [status]);

  if (status === "hidden") return landing ? <Milestone /> : null;
  return (
    <div className={landing ? "mb-6" : "mb-3"}>
      <div className="flex items-center rounded-xl border border-[#ebdfcf] bg-[#fff7e9] text-[#1c273e]">
        <button ref={banner} type="button" className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xl py-2 pl-3 text-left tracking-tight hover:bg-[#faeedc] focus-visible:outline-2"
          onClick={() => {
            remember("seen");
            setStatus("seen");
            if (typeof HTMLDialogElement === "undefined" || typeof HTMLDialogElement.prototype.showModal !== "function") {
              window.open(poster, "_blank", "noopener,noreferrer");
              return;
            }
            setOpen(true);
          }}>
          <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="hidden shrink-0 min-[370px]:block">
            <path d="M9 7H3c0 7 3 10 8 10m12-10h6c0 7-3 10-8 10M16 20v6m-6 1h12" stroke="#24324a" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M8 5h16v5c0 7-4 11-8 11s-8-4-8-11Z" fill="#ffca66" stroke="#24324a" strokeWidth="2" strokeLinejoin="round" />
            <path d="M16 16c-7-5-2-9 0-6 2-3 7 1 0 6Z" fill="#bf2743"/>
          </svg>
          <span className="flex-1 break-keep text-[13px] font-semibold sm:text-sm">
            {count}
            {status === "new" && <span className="block text-xs font-normal leading-5 text-[#65564b] sm:ml-2 sm:inline">함께해 주셔서 고맙습니다.</span>}
          </span>
          <span className="shrink-0 text-xs font-semibold text-[#934020]">결산 보기 <span aria-hidden="true">›</span></span>
        </button>
        <button type="button" title="다시 보지 않기" aria-label="새해 인사 다시 보지 않기"
          className="min-h-11 min-w-11 cursor-pointer rounded-xl text-lg text-[#756352] hover:text-black focus-visible:outline-2"
          onClick={() => { remember("hidden"); setStatus("hidden"); }}>×</button>
      </div>
      {open && <RecapLetter onClose={() => {
        setOpen(false);
        requestAnimationFrame(() => banner.current?.focus({ preventScroll: true }));
      }} />}
    </div>
  );
}

function RecapLetter({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const previous = document.body.style.overflow;
    element.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      element.close();
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <dialog ref={dialog} aria-labelledby={title} onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}
      className="fixed inset-0 m-auto max-h-[88dvh] w-[calc(100%-1.5rem)] max-w-[26rem] overflow-auto overscroll-contain rounded-2xl bg-[#fffcf5] p-0 text-[#1c273e] shadow-xl backdrop:bg-black/45 sm:max-w-[42rem]">
      <div className="px-4 pb-4 sm:px-6 sm:pb-6">
        <div className="sticky top-0 flex items-center justify-between bg-[#fffcf5] py-1">
          <h2 id={title} className="text-base font-bold">짐툴의 2026년 매칭 결산</h2>
          <button type="button" onClick={onClose} className="min-h-11 min-w-11 cursor-pointer rounded-lg text-sm font-medium">닫기</button>
        </div>
        <div className="grid items-center gap-4 sm:grid-cols-2 sm:gap-6">
          <Image src={poster} alt="2026년 매칭 20,047건: 오픈카드 9,447건, 빠른매칭 6,474건, 1:1 매칭 4,126건"
            width={1080} height={1350} unoptimized className="mx-auto h-auto w-full max-w-[14rem] rounded-lg sm:max-w-none" />
          <div className="space-y-3 break-keep text-sm leading-relaxed tracking-tight">
            <p>안녕하세요, 일반사람입니다.</p>
            <p>12월 30일까지 19,990건이었는데, 한 해의 마지막 날 57건이 더해져 <strong>매칭 2만 건</strong>을 넘겼어요.</p>
            <p>짐툴을 운영하면서 가장 기쁜 순간은 두 분이 잘 만나고 계시다는 소식을 들을 때예요. 먼저 용기 내주셔서 고맙습니다.</p>
            <p>올해는 회원 관리와 매칭을 더 세심하게 챙기겠습니다. 새해 복 많이 받으세요!</p>
            <p className="text-right font-semibold">일반사람 드림</p>
          </div>
        </div>
        <p className="my-4 break-keep text-center text-xs leading-5 text-[#645e56]">세 서비스에서 서로 수락한 건수를 합산했어요. 실제 커플 수와는 달라요.</p>
        <Link href={ONE_ON_ONE_HOME_HREF} prefetch={false} onClick={onClose}
          className="flex min-h-12 items-center justify-center rounded-xl bg-[#bd2842] text-sm font-bold text-white hover:bg-[#a41e35]">
          2027년 첫 인연 찾기
        </Link>
      </div>
    </dialog>
  );
}
