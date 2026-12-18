"use client";

import { useRef, useState, type PointerEvent } from "react";
import CandidateImpression from "@/components/dating/CandidateImpression";
import OneOnOnePhotoPreview from "@/components/dating/OneOnOnePhotoPreview";
import OneOnOneCandidateRegionNotice from "@/components/dating/OneOnOneCandidateRegionNotice";

export type SpotlightItem = {
  id: string;
  sourceId: string;
  name: string;
  age: number | null;
  region: string;
  job: string;
  intro: string;
  photos: string[];
  shared?: string;
  unseen: boolean;
  widened?: boolean;
  ticket?: string | null;
};

type Props = {
  items: SpotlightItem[];
  title: string;
  subtitle?: string;
  busy: boolean;
  onRequest: (item: SpotlightItem, onSent: () => void) => void;
  onShowAll: (item: SpotlightItem) => void;
  onShowProfile?: (item: SpotlightItem) => void;
  onDismiss?: () => void;
  initialSelection?: string | null;
  onSelectionChange?: (key: string | null) => void;
};

const keyOf = (item: SpotlightItem) => `${item.sourceId}:${item.id}`;

function Arrow({ back = false }: { back?: boolean }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={back ? "rotate-180" : undefined}>
    <path d="m9 5 7 7-7 7" />
  </svg>;
}

function SpotlightPhoto({ item }: { item: SpotlightItem }) {
  const [photo, setPhoto] = useState(0);
  const [loaded, setLoaded] = useState<string | null>(null);
  const src = item.photos[photo];
  if (!src) return (
    <div className="absolute inset-0 grid place-content-center bg-neutral-100 text-sm text-neutral-600">
      사진을 불러오지 못했어요
    </div>
  );
  return (
    <CandidateImpression className="absolute inset-0" ticket={loaded === src ? item.ticket : null} candidateId={item.id}>
      <OneOnOnePhotoPreview src={src} alt={`${item.name} 후보 사진`}
        className="absolute inset-0 block h-full w-full focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-white">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img key={src} src={src} alt="" draggable={false} referrerPolicy="no-referrer" decoding="async"
          className="h-full w-full object-cover object-[50%_35%]"
          onLoad={event => { if (event.currentTarget.naturalWidth > 0) setLoaded(src); }}
          onError={() => { setLoaded(null); setPhoto(photo + 1); }} />
      </OneOnOnePhotoPreview>
    </CandidateImpression>
  );
}

export default function OneOnOneSpotlightDeck({
  items, title, subtitle, busy, onRequest, onShowAll, onShowProfile = onShowAll, onDismiss,
  initialSelection = null, onSelectionChange,
}: Props) {
  const [selection, setSelection] = useState<string | null>(initialSelection);
  const gesture = useRef<{ id: number; x: number; y: number; key: string } | null>(null);
  const dragged = useRef(false);
  const lastSentAt = useRef(0);
  const index = Math.max(0, items.findIndex(candidate => keyOf(candidate) === selection));
  const item = items[index];
  if (!item) return null;

  const key = keyOf(item);
  const multiple = items.length > 1;
  const next = items[(index + 1) % items.length];
  function select(value: string | null) {
    setSelection(value);
    onSelectionChange?.(value);
  }
  function move(step: number) {
    if (!busy && multiple) select(keyOf(items[(index + step + items.length) % items.length]));
  }

  function swipe(event: PointerEvent<HTMLDivElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) dragged.current = true;
    if (event.type !== "pointerup") return;
    gesture.current = null;
    if (start.key === key && Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1);
  }

  function request() {
    // The server lock protects the current card. Don't send to its successor
    // if the second tap of a double tap lands after a fast successful POST.
    if (busy || Date.now() - lastSentAt.current < 500) return;
    onRequest(item, () => {
      lastSentAt.current = Date.now();
      select(multiple ? keyOf(next) : null);
    });
  }

  return (
    <section data-spotlight-deck aria-label={title} aria-roledescription="추천 카드"
      className="mb-4 min-w-0 rounded-3xl border border-neutral-200 bg-white p-3 text-neutral-950 shadow-sm sm:p-4"
      onKeyDown={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented ||
          (event.target as HTMLElement).closest("dialog")) return;
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
        event.preventDefault();
        move(event.key === "ArrowLeft" ? -1 : 1);
      }}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="break-keep text-lg font-bold leading-6 tracking-tight">{title}</h2>
          {subtitle ? <p className="mt-1 break-keep text-xs leading-5 text-neutral-600">{subtitle}</p> : null}
        </div>
        {onDismiss ? (
          <button type="button" disabled={busy} onClick={onDismiss}
            className="min-h-11 shrink-0 rounded-lg px-1 text-xs font-medium text-neutral-600 hover:bg-neutral-50">
            다음에 볼게요
          </button>
        ) : null}
      </div>
      <article>
        <div data-spotlight-card className="grid min-w-0 gap-3 sm:grid-cols-2 sm:items-stretch sm:gap-5">
          <div className="relative isolate min-h-48 overflow-hidden rounded-2xl bg-neutral-100 sm:min-h-72">
            <div data-spotlight-photo
              className="h-[clamp(12rem,36svh,22rem)] touch-pan-y touch-pinch-zoom select-none sm:h-full"
              onPointerDown={event => {
                if (!event.isPrimary || event.button !== 0 || (event.target as HTMLElement).closest("dialog")) {
                  gesture.current = null;
                  return;
                }
                dragged.current = false;
                gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, key };
              }}
              onPointerMove={swipe} onPointerUp={swipe} onPointerCancel={() => { gesture.current = null; }}
              onClickCapture={event => {
                if (!dragged.current || !event.detail || (event.target as HTMLElement).closest("dialog")) return;
                event.preventDefault();
                event.stopPropagation();
              }}>
              <SpotlightPhoto key={key} item={item} />
            </div>
            <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-end gap-2 p-3">
              {item.unseen ? <span className="mr-auto rounded-full bg-white px-2.5 py-1 text-xs font-bold text-rose-700">새 추천</span> : null}
              <span className="rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold tabular-nums text-white">
                {index + 1} / {items.length}
              </span>
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-linear-to-t from-black/80 via-black/45 to-transparent px-4 pb-3 pt-12 text-white">
              <p className="flex items-baseline gap-2" aria-live="polite" aria-atomic="true">
                <span className="sr-only">{items.length}명 중 {index + 1}번째, </span>
                <strong className="truncate text-2xl tracking-tight">{item.name}</strong>
                {item.age ? <span className="shrink-0 text-base font-medium">{item.age}세</span> : null}
              </p>
              <p className="mt-0.5 truncate text-sm">{[item.region, item.job].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          <div className="flex min-w-0 flex-col sm:justify-center sm:py-3">
            {item.shared ? <p className="mb-1.5 text-sm font-semibold text-rose-700">{item.shared}</p> : null}
            {item.intro ? <p className="line-clamp-2 break-words text-sm leading-6 text-neutral-700 sm:line-clamp-4">{item.intro}</p> : null}
            <OneOnOneCandidateRegionNotice widened={item.widened} />
            <div className="mb-1 flex items-center justify-between gap-1">
              <button type="button" onClick={() => onShowProfile(item)} disabled={busy}
                className="inline-flex min-h-11 items-center rounded-lg text-sm font-semibold">
                프로필 보기<Arrow />
              </button>
              <button type="button" onClick={() => onShowAll(item)} disabled={busy}
                className="min-h-11 rounded-lg text-xs font-medium text-neutral-600 underline underline-offset-4">
                전체 후보 보기
              </button>
            </div>
            <div className="flex gap-1.5 text-sm font-semibold">
              {multiple ? <>
                <button type="button" disabled={busy} aria-label="이전 후보" onClick={() => move(-1)}
                  className="grid size-11 shrink-0 place-items-center rounded-xl border border-neutral-200 hover:bg-neutral-50">
                  <Arrow back />
                </button>
                <button type="button" disabled={busy} onClick={() => move(1)}
                  className="min-h-11 flex-1 whitespace-nowrap rounded-xl border border-neutral-200 px-2 hover:bg-neutral-50">
                  다음 후보
                </button>
              </> : null}
              <button type="button" onClick={request} disabled={busy}
                className="inline-flex min-h-11 flex-[1.5] items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#e0003b] px-2 font-bold text-white hover:bg-[#c70036] disabled:opacity-60">
                <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 21 3.6 12.6C-2 7 5.9-.5 11.4 5L12 5.6l.6-.6C18.1-.5 26 7 20.4 12.6Z" />
                </svg>
                {busy ? "처리 중" : "매칭 요청"}
              </button>
            </div>
            <p className="mt-2 text-center text-xs leading-5 text-neutral-500">요청은 무료예요. 연락처 교환은 별도예요.</p>
          </div>
        </div>
      </article>
    </section>
  );
}
