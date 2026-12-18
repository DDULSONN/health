"use client";

import { useEffect, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";
import type { HomeCandidate } from "@/lib/dating-1on1-home-preview";
import { normalizeOneOnOneMatchId } from "@/lib/dating-1on1-match-navigation";

function validCard(value: unknown): value is HomeCandidate {
  const card = value as Partial<HomeCandidate> | null;
  return !!normalizeOneOnOneMatchId(card?.id) && typeof card?.area === "string" &&
    Number.isInteger(card.age) && typeof card.photo === "string" &&
    card.photo.startsWith("/i/signed/dating-1on1-photos/") &&
    typeof card.unseen === "boolean" && typeof card.registeredToday === "boolean";
}

export default function OneOnOneHomePreview({ viewer, onOpen, children }: {
  viewer: string | null;
  onOpen: (id: string | null) => void;
  children?: React.ReactNode;
}) {
  const [cards, setCards] = useState<HomeCandidate[]>([]);
  useEffect(() => {
    if (!viewer) return;
    let active = true;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    const read = () => {
      window.clearTimeout(timer);
      controller?.abort();
      setCards([]);
      if (!active || document.visibilityState === "hidden") return;
      controller = new AbortController();
      const { signal } = controller;
      void fetchClientJson<{ items?: unknown }>("/api/dating/1on1/recommendations/preview", {
        cache: "no-store", headers: { "X-Jimtul-Viewer": viewer }, signal,
      }, 12000).then(({ response, body }) => {
        if (!active || signal.aborted || !response.ok || !Array.isArray(body?.items)) return;
        setCards(body.items.filter(validCard).slice(0, 3));
      }).catch(() => { /* The open-card feed works independently. */ });
      // No minute polling. Re-evaluate only the relevant Korean time boundaries.
      const now = Date.now();
      const hour = 3_600_000;
      const today = (now + 9 * hour) % (24 * hour);
      const next = [7, 19, 21, 24].find(h => h * hour > today) ?? 24;
      timer = window.setTimeout(read, next * hour - today + 1000);
    };
    const schedule = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === "hidden") read();
      else timer = window.setTimeout(read, 250);
    };
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      active = false;
      window.clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [viewer]);

  if (!viewer || !cards.length) return children ?? null;
  const unseen = cards.filter(card => card.unseen).length;
  return (
    <section aria-label="오늘의 1:1 추천" className="mb-3 rounded-2xl border border-neutral-200 bg-white px-3 pb-3 text-neutral-950">
      <div className="flex min-h-11 items-center justify-between gap-1">
        <h2 className="text-sm font-bold tracking-tight">오늘의 1:1 추천</h2>
        <button type="button" onClick={() => onOpen(null)}
          className="min-h-11 rounded-lg px-1 text-xs font-semibold text-neutral-600 focus-visible:outline-rose-600">
          1:1 보기 <span aria-hidden="true">›</span>
        </button>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {cards.map(card => (
          <button key={card.id} type="button" onClick={() => onOpen(card.id)}
            aria-label={`${card.age}세 ${card.area} 1:1 프로필 보기`}
            className="group flex min-w-0 flex-col rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 sm:flex-row sm:items-center sm:gap-2.5">
            <span className="relative block h-24 w-full shrink-0 overflow-hidden rounded-xl bg-neutral-100 sm:h-20 sm:w-[72px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={card.photo} alt="" decoding="async" loading="lazy" referrerPolicy="no-referrer"
                className="h-full w-full object-cover object-[50%_35%] motion-safe:transition-transform group-hover:scale-105"
                onError={() => setCards(current => current.filter(item => item.id !== card.id))} />
              {card.registeredToday ? (
                <span className="absolute bottom-1.5 left-1.5 rounded-md bg-black/65 px-1.5 py-0.5 text-[10px] font-medium text-white">오늘 등록</span>
              ) : null}
            </span>
            <span className="mt-1.5 flex min-w-0 flex-wrap items-baseline gap-x-1 text-xs sm:mt-0 sm:flex-col sm:gap-y-0.5">
              <span className="shrink-0 font-semibold sm:text-sm">{card.age}세</span>
              <span className="break-keep text-neutral-600">{card.area}</span>
            </span>
          </button>
        ))}
      </div>
      {unseen > 0 ? <p className="mt-2 text-xs text-neutral-600">최근 30일 동안 안 본 후보가 <span className="font-semibold text-rose-700">{unseen}명</span> 있어요.</p> : null}
    </section>
  );
}
