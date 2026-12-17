"use client";

import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

type IncomingRequest = {
  id: string;
  counterparty_card?: {
    name?: string | null;
    age?: number | null;
    region?: string | null;
    job?: string | null;
    photo_signed_urls?: string[];
  } | null;
};

function focusSection(section: HTMLElement | null) {
  section?.focus({ preventScroll: true });
  section?.scrollIntoView({ block: "start" });
}

export default function OneOnOneIncomingRequests<T extends IncomingRequest>({
  requests, processingIds = [], renderRequest,
}: {
  requests: readonly T[];
  processingIds?: readonly string[];
  renderRequest: (request: T) => ReactNode;
}) {
  const [expanded, setExpanded] = useState(true);
  const [visibleCount, setVisibleCount] = useState(3);
  const [later, setLater] = useState(() => new Set<string>());
  const [selection, setSelection] = useState<{ id?: string; index: number }>({ id: requests[0]?.id, index: 0 });
  const listId = useId();
  const detailId = useId();
  const activeTile = useRef<HTMLButtonElement>(null);
  const resume = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const followSelection = useRef(false);

  // Keep only IDs in this view. Details and actions always use the latest inbox,
  // including when a response fails or the server reorders pending requests.
  const pending: T[] = [];
  const deferred: T[] = [];
  for (const request of requests) {
    if (later.has(request.id)) deferred.push(request);
    else pending.push(request);
  }
  const ordered = [...pending, ...deferred];
  const current = ordered.find(request => request.id === selection.id) ?? pending.at(selection.index) ?? pending.at(0);
  const index = current ? ordered.indexOf(current) : 0;
  const processing = Boolean(current && processingIds.includes(current.id));
  // Follow a surviving ID through a refresh. If it leaves the list, keep
  // its position for the next pending request, then wrap to the beginning.
  if (selection.id !== current?.id || selection.index !== index) {
    setSelection({ id: current?.id, index });
  }
  // Position the new profile before paint, even when another row of photos
  // opens above it. Passive inbox refreshes must not steal focus.
  useLayoutEffect(() => {
    if (expanded && followSelection.current && !processing) focusSection(detail.current ?? resume.current);
    followSelection.current = expanded && processing;
  }, [expanded, processing, current?.id]);

  if (!requests.length) return null;
  const count = Math.max(visibleCount, Math.ceil((index + 1) / 3) * 3);
  function review(position: number) {
    const target = ordered[position];
    if (!target || processing) return;
    if (target.id === current?.id) return focusSection(detail.current);
    followSelection.current = true;
    setSelection({ id: target.id, index: position });
  }

  function defer(request: T) {
    const next = pending.at(index + 1) ?? pending.find(item => item.id !== request.id);
    followSelection.current = true;
    setLater(previous => new Set(previous).add(request.id));
    setSelection({ id: next?.id, index: 0 });
  }

  return (
    <section aria-label="받은 1:1 매칭 요청" className="mb-3 border-y border-neutral-200 bg-white">
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={listId}
        onClick={() => setExpanded((value) => !value)}
        className="flex min-h-[52px] w-full items-center justify-between gap-3 py-2 text-left"
      >
        <span className="min-w-0 text-sm font-semibold text-neutral-900">
          나에게 온 요청 <span className="text-[#f0003d]">{requests.length}건</span>
          {requests[0].counterparty_card?.name?.trim() ? <span className="mt-0.5 block break-words text-xs font-normal leading-5 text-neutral-600">
            {requests[0].counterparty_card.name.trim()}{requests.length > 1 ? `님 외 ${requests.length - 1}명의 요청이 있어요.` : "님이 요청을 보냈어요."}
          </span> : null}
        </span>
        <span className="shrink-0 text-xs font-medium text-rose-700">{expanded ? "접기" : "프로필 보기"} <span aria-hidden="true">{expanded ? "⌃" : "›"}</span></span>
      </button>
      <div id={listId} hidden={!expanded}>
        {expanded ? (
          <div className="space-y-2 pb-3 pt-1">
            <div className={requests.length === 1 ? "" : "grid grid-cols-3 gap-2"}>
              {ordered.slice(0, count).map((request, position) => {
                const card = request.counterparty_card;
                const photo = Array.isArray(card?.photo_signed_urls) && card.photo_signed_urls.find(Boolean);
                const active = request.id === current?.id;
                const single = requests.length === 1;
                return (
                  <button key={request.id} ref={active ? activeTile : null} type="button" aria-controls={detailId} aria-current={active}
                    disabled={processing} onClick={() => review(position)}
                    className={`min-w-0 scroll-mt-40 overflow-hidden rounded-xl border bg-white text-left focus-visible:outline-2 focus-visible:outline-rose-500 ${single ? "flex w-full items-center gap-2" : "flex flex-col"} ${active ? "border-rose-500 ring-1 ring-rose-500" : "border-neutral-200 hover:border-rose-300"}`}>
                    <span aria-hidden="true" className={`relative flex shrink-0 items-center justify-center bg-neutral-100 text-xs text-neutral-500 ${single ? "h-24 w-24" : "aspect-square max-h-40 w-full"}`}>
                      사진 없음
                      {photo ? (
                        // Signed member photos use the same private URLs as the detail view.
                        // eslint-disable-next-line @next/next/no-img-element
                        <img key={photo} src={photo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                          onError={event => { event.currentTarget.hidden = true; }}
                          className="absolute inset-0 h-full w-full object-cover" />
                      ) : null}
                    </span>
                    <span className="flex w-full min-w-0 flex-1 flex-col break-words px-1.5 py-2 text-xs leading-5 text-neutral-600">
                      <span className="line-clamp-2 text-sm font-semibold text-neutral-900">{card?.name?.trim() || "받은 요청"}</span>
                      <span className="line-clamp-2">{[card?.age ? `${card.age}세` : null, card?.region].filter(Boolean).join(" · ")}</span>
                      <span className="line-clamp-2">{card?.job}</span>
                      <span className="mt-auto font-semibold text-rose-700">{later.has(request.id) ? "다시 보기" : "상세 보기"}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {requests.length > count ? (
              <button type="button" onClick={() => setVisibleCount(count + 3)}
                className="min-h-[44px] w-full rounded-lg border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                받은 요청 더보기 · {requests.length - count}건
              </button>
            ) : null}
            {current && deferred.length > 0 ? (
              <button type="button" disabled={processing} onClick={() => review(pending.length)}
                className="min-h-[44px] w-full rounded-lg bg-neutral-50 text-xs font-medium text-neutral-700 hover:bg-neutral-100 disabled:opacity-50">
                나중에 볼 요청 {deferred.length}건 보기 <span aria-hidden="true">›</span>
              </button>
            ) : null}
            <div id={detailId}>
              {current ? (
                <div key={current.id} ref={detail} tabIndex={-1} role="group" aria-label={`${current.counterparty_card?.name || "받은 요청"} 상세 프로필`}
                  className="scroll-mt-40 rounded-xl focus-visible:outline-2 focus-visible:outline-rose-500">
                  {requests.length > 1 ? (
                    <div className="mb-2 flex items-center justify-between gap-1 rounded-xl bg-neutral-50 text-xs font-semibold text-neutral-800">
                      <button type="button" disabled={processing || index === 0} onClick={() => review(index - 1)}
                        className="min-h-[44px] rounded-xl px-3 hover:bg-neutral-100 disabled:opacity-40">
                        <span aria-hidden="true">‹</span> 이전 요청
                      </button>
                      <span className="tabular-nums text-neutral-500">
                        <span className="sr-only">받은 요청 {requests.length}건 중 {index + 1}번째</span>
                        <span aria-hidden="true"><span className="text-rose-700">{index + 1}</span> / {requests.length}</span>
                      </span>
                      <button type="button" disabled={processing || index === requests.length - 1} onClick={() => review(index + 1)}
                        className="min-h-[44px] rounded-xl px-3 hover:bg-neutral-100 disabled:opacity-40">
                        다음 요청 <span aria-hidden="true">›</span>
                      </button>
                    </div>
                  ) : null}
                  <p className="mb-2 text-xs leading-5 text-neutral-600">수락만으로 연락처가 공개되지는 않아요.</p>
                  {renderRequest(current)}
                  <div className="mt-1 flex items-center justify-between text-xs font-medium text-neutral-700">
                    <button type="button" disabled={processing} onClick={() => focusSection(activeTile.current)}
                      className="min-h-[44px] px-2 disabled:opacity-50">목록으로</button>
                    <button type="button" disabled={processing} onClick={() => defer(current)}
                      className="min-h-[44px] rounded-lg border border-neutral-200 px-4 hover:bg-neutral-50 disabled:opacity-50">나중에</button>
                  </div>
                </div>
              ) : (
                <button ref={resume} type="button" onClick={() => { setLater(new Set()); review(0); }}
                  className="min-h-[44px] w-full scroll-mt-40 rounded-xl bg-rose-50 text-sm font-semibold text-rose-700 hover:bg-rose-100">
                  미룬 요청 {deferred.length}건 다시 보기
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
