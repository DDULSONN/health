"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { buildOneOnOneRefreshConfirmation, getOneOnOneRefreshCopy, ONE_ON_ONE_REFRESH_POLICY_COPY, ONE_ON_ONE_WIDER_REGION_COPY, ONE_ON_ONE_UNUSED_REFRESH_COPY, shouldShowOneOnOneRefreshReminder, type OneOnOneRefreshUsage } from "@/lib/dating-1on1-refresh-copy";
import DatingPlusOffers from "@/components/dating/DatingPlusOffers";
import RefreshCandidateEstimate from "./RefreshCandidateEstimate";
import type { CandidateAgeRange } from "@/lib/dating-1on1-candidate-view";
import { getOneOnOneNewCandidateCopy, shouldOfferOneOnOnePlus } from "@/lib/dating-1on1-refresh-copy";

export type OneOnOneRefreshNotice = { sourceCardId: string; kind: "success" | "error"; message: string };
type Confirmation = { message: string; resolve: (confirmed: boolean) => void };

// The dialog only collects consent. The existing parent handler remains responsible for consumption.
export function useOneOnOneRefreshConfirmation() {
  const [request, setRequest] = useState<Confirmation | null>(null);
  const pending = useRef<Confirmation | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const settle = useCallback((current: Confirmation, confirmed: boolean) => {
    if (pending.current !== current) return;
    pending.current = null;
    setRequest(null);
    current.resolve(confirmed);
  }, []);
  const confirmOneOnOneRefresh = useCallback((usage?: OneOnOneRefreshUsage | null, filtered = false) => {
    if (pending.current) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      const message = buildOneOnOneRefreshConfirmation(usage);
      const next = { message: filtered ? message + "\n설정한 나이대에 새 후보가 없으면 횟수는 그대로예요." : message, resolve };
      pending.current = next;
      setRequest(next);
    });
  }, []);
  useEffect(() => () => {
    pending.current?.resolve(false);
    pending.current = null;
  }, []);
  useEffect(() => {
    if (!request) return;
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    cancelButton.current?.focus();
    return () => element.close();
  }, [request]);

  const refreshConfirmationDialog = request ? (
    <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={descriptionId}
      onCancel={event => { event.preventDefault(); settle(request, false); }}
      onClose={() => settle(request, false)}
      className="m-auto max-h-[80svh] w-[calc(100%_-_2rem)] max-w-sm overflow-y-auto rounded-2xl border border-neutral-200 bg-white p-5 text-neutral-900 shadow-xl backdrop:bg-black/40">
      <h2 id={titleId} className="text-base font-bold">후보를 새로고침할까요?</h2>
      <p id={descriptionId} className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-neutral-600">{request.message.split("\n").slice(2).join("\n")}</p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button ref={cancelButton} type="button" onClick={() => settle(request, false)} className="min-h-[44px] rounded-xl border border-neutral-200 bg-white px-3 text-sm font-medium text-neutral-700">취소</button>
        <button type="button" onClick={() => settle(request, true)} className="min-h-[44px] rounded-xl bg-[#c60035] px-3 text-sm font-semibold text-white hover:bg-[#a9002d]">새 후보 찾기</button>
      </div>
    </dialog>
  ) : null;
  return { confirmOneOnOneRefresh, refreshConfirmationDialog };
}

export default function OneOnOneRefreshControl({ usage, busy, blocked = false, notice, onRequest, onCheckUsage, plusOffer, range, resetAge }: {
  range?: CandidateAgeRange;
  resetAge?: () => void;
  usage?: OneOnOneRefreshUsage | null;
  busy: boolean;
  blocked?: boolean;
  notice?: OneOnOneRefreshNotice | null;
  onRequest: () => void;
  onCheckUsage?: () => void;
  plusOffer?: { cardId: string; active: boolean };
}) {
  const [offerOpen, setOfferOpen] = useState(false);
  const copy = getOneOnOneRefreshCopy(usage);
  const newCandidateCopy = getOneOnOneNewCandidateCopy(usage);
  const ready = usage?.can_refresh === true;
  const remaining = copy.reportedRemaining;
  const buttonDisabled = !ready || busy || blocked;
  return <div className="mt-3 space-y-2">
    {!buttonDisabled && usage?.source_card_id && !notice && <RefreshCandidateEstimate
      key={JSON.stringify([usage.source_card_id, range, usage.refresh_used_at])}
      source={usage.source_card_id} range={range} resetAge={resetAge} />}
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <button type="button" aria-label={busy ? "새로고침 중..." : copy.button}
        disabled={buttonDisabled} onClick={onRequest}
        className={`inline-flex min-h-[44px] max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-xl px-3.5 py-2 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:cursor-not-allowed ${buttonDisabled
          ? "bg-neutral-100 text-neutral-600"
          : "bg-[#c60035] text-white hover:bg-[#a9002d]"}`}>
        <span aria-hidden="true" className="text-base leading-none">↻</span>
        <span>{busy ? "새로고침 중..." : copy.label}</span>
        {!busy && remaining !== null ? <span aria-hidden="true"
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${buttonDisabled ? "bg-white text-neutral-600" : "bg-white/15 text-white"}`}>{remaining}회 남음</span> : null}
      </button>
      {!ready && remaining === 0 && onCheckUsage ? (
        <button type="button" disabled={busy} onClick={onCheckUsage}
          className="min-h-[44px] text-xs text-neutral-500 underline decoration-neutral-300 underline-offset-4 disabled:opacity-50">
          횟수 다시 확인
        </button>
      ) : null}
    </div>
    {!busy && notice?.kind !== "error" && newCandidateCopy ? (
      <p data-testid="new-candidate-notice" className="rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-600">{newCandidateCopy}</p>
    ) : null}
    {!busy && !blocked && !notice && shouldShowOneOnOneRefreshReminder(usage) ? (
      <p className="rounded-lg border border-rose-100 bg-rose-50/40 px-3 py-2 text-xs leading-5 text-neutral-700">{ONE_ON_ONE_UNUSED_REFRESH_COPY}</p>
    ) : null}
    {typeof usage?.refresh_bonus_remaining === "number" && usage.refresh_bonus_remaining > 0 && (
      <p className="text-xs leading-5 text-neutral-600">보상 새로고침 {usage.refresh_bonus_remaining}회 포함 · 사용 전까지 유지</p>
    )}
    {copy.next && <p className="text-xs leading-5 text-neutral-600">{copy.next}</p>}
    {plusOffer?.cardId && !busy && shouldOfferOneOnOnePlus(usage, plusOffer.active) ? (
      <div className="rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2">
        <button type="button" aria-expanded={offerOpen} onClick={() => setOfferOpen((open) => !open)}
          className="flex min-h-[44px] w-full items-center justify-between gap-2 text-left text-xs text-neutral-700">
          <span>플러스는 최근 24시간 2회 · 7일 9,900원</span><span className="shrink-0 font-semibold">{offerOpen ? "닫기" : "혜택 보기"}</span>
        </button>
        {offerOpen ? <div className="pb-1 pt-2">
          <p className="mb-2 text-[11px] leading-5 text-neutral-500">기본 1회에 1회가 더해져 최대 2회예요. 사용한 횟수는 유지되며, 새 후보가 부족할 수 있어요.</p>
          <DatingPlusOffers mode="one_on_one" placement="one_on_one_refresh_limit" oneOnOneCardId={plusOffer.cardId} />
        </div> : null}
      </div>
    ) : null}
    {!newCandidateCopy && usage?.recommendation_region_widened === true && (
      <p className="text-xs leading-5 text-neutral-500">{ONE_ON_ONE_WIDER_REGION_COPY}</p>
    )}
    <details className="text-xs leading-5 text-neutral-500">
      <summary className="w-fit cursor-pointer py-1 underline decoration-neutral-300 underline-offset-4">새로고침 이용 안내</summary>
      <p className="mt-1">{copy.summary} {ONE_ON_ONE_REFRESH_POLICY_COPY}</p>
    </details>
    {busy ? <p role="status" className="text-xs leading-5 text-neutral-600">새 후보와 남은 횟수를 확인하고 있어요.</p> : notice ? (
      <p role={notice.kind === "error" ? "alert" : "status"} className={`whitespace-pre-wrap break-words rounded-xl border px-3 py-2 text-xs leading-5 ${notice.kind === "error" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-neutral-200 bg-neutral-50 text-neutral-700"}`}>{notice.message}</p>
    ) : null}
  </div>;
}
