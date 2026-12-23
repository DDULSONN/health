"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import PaymentCardNotice from "@/components/PaymentCardNotice";
import OneOnOneContactNudge, { ReceivedContactNudge, SentContactNudgeReply } from "@/components/dating/OneOnOneContactNudge";
import type { OneOnOneContactNudgePresetKey, OneOnOneContactNudgeSummary } from "@/lib/dating-1on1-contact-nudge";
import { ONE_ON_ONE_CONTACT_PRICE_KRW } from "@/lib/dating-contact-price";
import { isContactIntroOffer, type ContactIntroOffer } from "@/lib/contact-intro-offer";
import { useContactPaymentTracking } from "@/lib/use-contact-payment-tracking";
import ContactCarePanel from "@/components/dating/ContactCarePanel";
import { normalizeContactInstagram, type PayerContactChoice } from "@/lib/dating-private-contact";

type Props = {
  matchId: string;
  name?: string | null;
  included: boolean;
  processing: boolean;
  nudge?: OneOnOneContactNudgeSummary | null;
  nudgeProcessing: boolean;
  onExchange: (matchId: string, offerId?: string, payerContact?: PayerContactChoice) => void;
  onNudge: (matchId: string, preset: OneOnOneContactNudgePresetKey) => void;
  help?: ReactNode;
  compact?: boolean;
};

type OfferCheck = {
  matchId: string;
  status: "checking" | "ready" | "error";
  guide?: boolean;
  voucher?: { href: string; held: boolean };
};

export default function OneOnOneContactOffer({ matchId, name, included, processing, nudge, nudgeProcessing, onExchange, onNudge, help }: Props) {
  const priceDescriptionId = useId();
  const paidOptionsId = useId();
  const [paidOptionsFor, setPaidOptionsFor] = useState<string | null>(null);
  const [offer, setOffer] = useState<ContactIntroOffer | null>(null);
  const [offerCheck, setOfferCheck] = useState<OfferCheck>({ matchId, status: "checking" });
  const [offerRetry, setOfferRetry] = useState(0);
  const [instagramAvailable, setInstagramAvailable] = useState(false);
  const [shareInstagram, setShareInstagram] = useState(false);
  const [instagram, setInstagram] = useState("");
  const [contactError, setContactError] = useState("");
  const [pausedGreeting, setPausedGreeting] = useState<string | null>(null);
  const instagramId = useId();
  // A delayed benefit/quote must not reset an explicit privacy choice.
  useEffect(() => { setShareInstagram(false); setInstagram(""); setContactError(""); setInstagramAvailable(false); }, [matchId]);
  useEffect(() => {
    if (included) return;
    let disposed = false;
    let controller: AbortController | null = null;
    const load = async () => {
      controller?.abort();
      const request = new AbortController(); controller = request;
      let timedOut = false;
      setOfferCheck({ matchId, status: "checking" });
      const timeout = window.setTimeout(() => { timedOut = true; request.abort(); }, 4500);
      try {
        const res = await fetch(`/api/dating/1on1/contact-intro-offer?matchId=${encodeURIComponent(matchId)}`, {
          cache: "no-store", credentials: "same-origin", signal: request.signal,
        });
        const body = await res.json();
        if (disposed || request.signal.aborted) return;
        setOffer(res.ok && isContactIntroOffer(body.offer) && body.offer.matchId === matchId ? body.offer : null);
        setInstagramAvailable(res.ok && body.instagramContactAvailable === true);
        const href = body.voucher?.href;
        const voucher = res.ok && typeof href === "string" && href.startsWith("/mypage?") &&
          href.endsWith(`&careMatch=${encodeURIComponent(matchId)}#contact-care`)
          ? { href, held: body.voucher.held === true } : undefined;
        setOfferCheck({ matchId, status: res.ok ? "ready" : "error", guide: res.ok && body.showPurchaseGuide === true, voucher });
      } catch {
        if (disposed || controller !== request || (request.signal.aborted && !timedOut)) return;
        if (!request.signal.aborted) setOffer(null);
        setOfferCheck({ matchId, status: "error" });
      }
      finally { window.clearTimeout(timeout); }
    };
    void load();
    window.addEventListener("focus", load);
    return () => { disposed = true; controller?.abort(); window.removeEventListener("focus", load); };
  }, [matchId, included, offerRetry]);
  // A stale quote is still submitted by ID: the server rejects it instead of
  // silently charging 20,000. No member information is cached across accounts.
  const discount = !included && offer?.matchId === matchId ? offer : null;
  const amount = discount?.amount ?? ONE_ON_ONE_CONTACT_PRICE_KRW;
  const checkStatus = offerCheck.matchId === matchId ? offerCheck.status : "checking";
  const voucher = !included && checkStatus === "ready" ? offerCheck.voucher : undefined;
  const voucherFirst = Boolean(voucher?.held && !shareInstagram && !processing);
  const firstPurchase = !included && !voucher && checkStatus === "ready" && offerCheck.guide === true;
  const showInstagramChoice = !included && instagramAvailable && !discount;
  const { buttonRef, trackClick } = useContactPaymentTracking(matchId, amount, !included && !processing);
  // A read receipt or my own positive reply is not interest from the other person.
  const greeting = nudge?.available ? nudge.received_from_other : null;
  const greetingKey = greeting?.id ? `${matchId}:${greeting.id}` : null;
  const theirReply = nudge?.available && nudge.replies_available !== false ? nudge.sent_by_me?.reply?.preset_key : null;
  const paused = nudge?.sent_by_me?.reply?.preset_key === "not_right_now" || greeting?.reply?.preset_key === "not_right_now"
    || (greetingKey !== null && pausedGreeting === greetingKey);
  const interested = !paused && (theirReply === "happy_to_talk" || theirReply === "available_this_week");
  const greetFirst = !greeting && !theirReply;
  const greetingControl = !paused || nudge?.sent_by_me ? (
    <OneOnOneContactNudge matchId={matchId} nudge={nudge} hideReceived hideReply compact processing={nudgeProcessing} onSend={onNudge} />
  ) : null;
  return (
    <div className="min-w-0" data-contact-intent={paused ? "paused" : interested ? "interested" : undefined}>
      <p className="break-words text-sm font-semibold text-neutral-900">
        {name?.trim() ? `${name.trim()}님도 매칭을 수락했어요` : "서로 매칭을 수락했어요"}
      </p>
      {theirReply && nudge?.sent_by_me ? <SentContactNudgeReply item={nudge.sent_by_me} interested={interested} /> : null}
      {greeting && nudge ? (
        <div className="mt-2 rounded-lg border-l-2 border-neutral-200 bg-neutral-50 px-3 py-2">
          <ReceivedContactNudge item={greeting} matchId={matchId} canMarkRead={nudge.read_receipts_available && nudge.can_mark_read}
            canReply={!paused && nudge.replies_available && nudge.can_reply} onPause={() => setPausedGreeting(greetingKey)} />
        </div>
      ) : null}
      {greetFirst ? greetingControl : null}
      {voucher ? (
        <p className="mt-3 text-xs leading-5 text-neutral-700">
          {!voucher.held ? "교환권 보유 여부를 확인하지 못했어요."
            : shareInstagram ? "교환권은 서로 전화번호를 공개할 때만 쓸 수 있어요. 인스타 공개는 유료예요."
            : "보유한 교환권 1장으로 별도 결제 없이 서로의 번호를 공개할 수 있어요."}
        </p>
      ) : firstPurchase && !paused ? (
        <div data-first-purchase-guide className="mt-3 rounded-xl bg-neutral-50 px-3 py-2.5 text-[13px] leading-5 text-neutral-700">
          <p className="font-semibold text-neutral-900">두 분 중 한 분만 결제하면 돼요.</p>
          <p className="mt-1 break-keep">결제 후 바로 서로의 연락처를 확인할 수 있어요. 정기 결제가 아니에요.</p>
          <p className="mt-1 break-keep text-xs leading-5 text-neutral-600">답장이 없을 땐 아래 교환권 지원 기준을 확인해 주세요. 신청 후 검토를 거쳐 지급돼요.</p>
        </div>
      ) : <p className="mt-3 text-xs leading-5 text-neutral-600">
        {included ? "기존 플러스 혜택으로 추가 결제 없이 연락처를 교환할 수 있어요." : "교환 비용은 두 분 중 한 분만 결제하면 돼요."}
      </p>}
      {/* Payment and contact sharing never depend on a greeting or a reply. */}
      {discount ? <p className="mt-2 text-xs font-semibold text-[#f0003d]">
        {discount.active ? <>첫 교환 25% 할인 <span className="ml-1 font-normal text-neutral-400 line-through">20,000원</span>
          <span className="ml-1 font-normal text-neutral-500">· {new Date(discount.expiresAt).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false })}까지</span></> : "진행 중인 할인 주문 · 기존 금액 유지"}
      </p> : null}
      <p aria-live="polite" className="mt-3 text-xs font-medium leading-5 text-neutral-800">
        {shareInstagram ? "공개 방식: 내 인스타그램" : "공개 방식: 내 전화번호"}
      </p>
      {!included ? <div className="text-[11px] leading-5 text-neutral-500">
        <p role="status">{checkStatus === "checking" ? "다른 공개 방식이 가능한지 확인 중이에요."
          : checkStatus === "error" ? "다른 공개 방식을 확인하지 못했어요."
          : !showInstagramChoice && !shareInstagram ? "이 교환에서는 인스타 공개를 선택할 수 없어요." : null}</p>
        {checkStatus === "error" ? <button type="button" onClick={() => setOfferRetry(count => count + 1)}
          className="min-h-[44px] font-medium text-neutral-700 underline underline-offset-2">공개 방식 다시 확인</button> : null}
      </div> : null}
      {showInstagramChoice || shareInstagram ? <div className="mt-2 rounded-xl border border-neutral-200 bg-white p-3 text-xs text-neutral-700">
        <label className="flex min-h-6 cursor-pointer items-center gap-2">
          <input type="checkbox" checked={shareInstagram} disabled={processing} onChange={event => { setShareInstagram(event.target.checked); setContactError(""); }} className="h-4 w-4 accent-[#f0003d]" />
          내 번호 대신 인스타 공개
        </label>
        {shareInstagram ? <div className="mt-2">
          <label htmlFor={instagramId} className="sr-only">내 인스타그램 아이디</label>
          <input id={instagramId} value={instagram} onChange={event => { setInstagram(event.target.value); setContactError(""); }} disabled={processing}
            autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={31} placeholder="@내 인스타 아이디"
            aria-invalid={Boolean(contactError)} className="min-h-11 w-full rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-900" />
          <p className="mt-2 leading-5">나는 상대 번호를 보고, 상대는 내 인스타를 봐요.<br />짐툴 채팅도 열려요. 사이트에서 내 번호는 공개하지 않아요.</p>
          <p className="mt-1 text-[11px] text-neutral-500">연락받을 수 있는 본인 계정인지 확인해 주세요.</p>
          {!showInstagramChoice ? <p className="mt-1 text-[11px] text-red-600">현재 조건에서는 인스타 공개를 사용할 수 없어요. 번호 공개에 동의할 때만 선택을 해제해 주세요.</p> : null}
        </div> : null}
      </div> : null}
      {contactError ? <p role="alert" className="mt-2 text-xs text-red-600">{contactError}</p> : null}
      {!included && !processing && !shareInstagram && checkStatus !== "ready" ? <p className="mt-2 text-xs leading-5 text-neutral-600">
        {checkStatus === "checking" ? "교환권 확인 중이에요. 아래 버튼은 유료 결제용이에요." : "교환권을 사용하려면 결제하지 말고 마이페이지에서 확인해 주세요."}
      </p> : null}
      {voucher && !shareInstagram && !processing ? (
        <div className="mt-3 text-center">
          <a href={voucher.href}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#e00039] px-3 py-3 text-base font-bold text-white hover:bg-[#c90033] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
            {voucher.held ? "교환권으로 번호 교환하기" : "결제 전 교환권 확인하기"}
          </a>
          {voucher.held ? <>
            <p className="mt-1 text-xs leading-5 text-neutral-600">다음 화면에서 상대를 확인하고 사용해 주세요.</p>
            <button type="button" aria-controls={paidOptionsId} aria-expanded={paidOptionsFor === matchId}
              onClick={() => setPaidOptionsFor(paidOptionsFor === matchId ? null : matchId)}
              className="min-h-11 px-2 text-sm font-medium text-neutral-700 underline underline-offset-4">
              {paidOptionsFor === matchId ? "결제 옵션 닫기" : `교환권 대신 유료 결제 보기 · ${amount.toLocaleString("ko-KR")}원`}
            </button>
          </> : null}
        </div>
      ) : null}
      <div id={paidOptionsId} hidden={voucherFirst && paidOptionsFor !== matchId}>
        <button ref={buttonRef} type="button" disabled={processing} aria-describedby={!included ? priceDescriptionId : undefined} onClick={() => {
          if (shareInstagram && (included || !instagramAvailable || discount)) { setContactError("공개수단을 다시 확인해 주세요. 인스타 대신 번호로 자동 변경하지 않아요."); return; }
          const useInstagram = !included && instagramAvailable && !discount && shareInstagram;
          const normalized = normalizeContactInstagram(instagram);
          if (useInstagram && !normalized) { setContactError("인스타 아이디를 확인해 주세요."); return; }
          // Measurement is fire-and-forget; it must never gate payment or free exchanges.
          trackClick();
          onExchange(matchId, discount?.offerId, useInstagram && normalized ? { mode: "instagram", instagram: normalized } : undefined);
        }}
          className={`mt-3 inline-flex min-h-[44px] w-full touch-manipulation items-center justify-center rounded-xl px-3 py-3 text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:opacity-50 ${
            paused ? "border border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50"
              : interested ? "bg-[#e00039] text-white ring-2 ring-rose-100 ring-offset-2 hover:bg-[#c90033]"
                : nudge?.available && (nudge.can_send || nudge.sent_by_me || greeting)
                  ? "border border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                  : "bg-[#e00039] text-white hover:bg-[#c90033]"
          }`}>
          {processing ? (included ? "교환 중..." : "결제 준비 중...") : included ? "무료로 번호교환" : "연락처 교환하기"}
        </button>
        {!included ? <div className="mt-1 flex flex-wrap items-center justify-center gap-x-2 text-xs leading-5 text-neutral-600">
          <p id={priceDescriptionId} className="text-sm font-bold tabular-nums text-neutral-900">{amount.toLocaleString("ko-KR")}원</p>
          <span>이번 상대와의 연락처 교환 · 1회 결제</span>
        </div> : null}
        {!included && <PaymentCardNotice className="mt-2" compact />}
      </div>
      {!included ? (
        <details className="mt-2 text-[11px] leading-5 text-neutral-500">
          <summary className="min-h-[44px] cursor-pointer content-center py-2">연락처 교환 안내</summary>
          <p className="mt-1">한 분이 결제를 완료하면 두 분 모두 연락처를 확인할 수 있어요. 각각 결제할 필요는 없어요.</p>
          {shareInstagram ? <p className="mt-1">인스타 공개는 짐툴 안에서 내 번호를 숨기는 기능이에요. 상대에게 직접 전화·문자를 보내면 발신번호가 보일 수 있어요.</p> : null}
          <p className="mt-1">연락처 공개는 실제 대화나 만남을 보장하지 않아요. 상대의 프로필과 한마디를 확인한 뒤 결정해 주세요.</p>
          {help}
        </details>
      ) : null}
      {!included ? <div className="mt-1"><ContactCarePanel key={matchId} matchId={matchId} guideOnly /></div> : null}
      {!greetFirst ? greetingControl : null}
    </div>
  );
}
