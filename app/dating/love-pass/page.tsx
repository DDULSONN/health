"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";
import { OPEN_QUICK_PASS } from "@/lib/dating-open-quick-pass";
import { getPassDailyLabel } from "@/lib/contextual-paid-offers";
import { usePaidOfferTracking } from "@/lib/use-paid-offer-tracking";
import { trackCheckoutStarted } from "@/lib/payment-analytics";
import LovePassBenefits from "@/components/dating/LovePassBenefits";
import { BenefitIcon, PassPriceComparison, PassTicket, nextArrow } from "@/components/dating/LovePassDesign";
import type { LovePassNearbyItem, LovePassOwnCard, LovePassStatus } from "@/lib/dating-love-pass-access";

const passPath = "/dating/love-pass";
const { priceKrw, durationDays, instantPublishes, instantCooldownDays, extraApplications, dailyLikes, maxPreferredAreas } = OPEN_QUICK_PASS;
const dailyLabel = getPassDailyLabel(OPEN_QUICK_PASS);
const dateLabel = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
type Status = { loggedIn: boolean; saleAvailable: boolean; purchaseEligible?: boolean; verified?: boolean; canPublish?: boolean; likesRemaining?: number | null; recentApplications?: number; pass: LovePassStatus | null; ownCard?: LovePassOwnCard | null; error?: string };
type NearbyState = { items: LovePassNearbyItem[]; error: string; loading: boolean };
const emptyNearby: NearbyState = { items: [], error: "", loading: true };
const nearbyFailure = "근처 오픈카드를 불러오지 못했어요. 잠시 후 다시 확인해 주세요.";
const signInCheckFailure = "로그인 상태를 확인하지 못했어요. 잠시 후 다시 확인해 주세요.";
const passChanged = "패스 이용 상태가 바뀌었어요. 다시 확인해 주세요.";
const outline = "inline-flex min-h-11 items-center justify-center rounded-xl border border-neutral-300 bg-white px-3 text-sm font-semibold text-neutral-800 disabled:opacity-50";
const cardBox = "rounded-2xl border border-neutral-200 bg-white p-4 sm:p-5";
const passOffer = { itemId: "dating_love_pass_30d", itemName: "짐툴 패스", amount: priceKrw, placement: "dating_love_pass" };

// Mount the observer only after the server confirms this member can buy.
function PurchaseButton({ pending, purchase }: { pending: boolean; purchase: () => void }) {
  const { ref, selected } = usePaidOfferTracking(passOffer.itemId, passOffer.itemName, passOffer.amount, passOffer.placement);
  return <div ref={ref}>
    <button type="button" disabled={pending} onClick={() => { selected(); purchase(); }}
      className="min-h-[52px] w-full rounded-2xl bg-rose-600 px-4 text-base! font-bold! text-white hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:opacity-50">
      {pending ? "결제창 준비 중…" : "짐툴 패스 구매하기"}
    </button>
  </div>;
}

export default function DatingLovePassPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [nearby, setNearby] = useState<NearbyState>(emptyNearby);
  const activeRequest = useRef<AbortController | null>(null);
  const nearbyRequest = useRef<AbortController | null>(null);
  const writeLock = useRef(false);

  const load = useCallback(async () => {
    activeRequest.current?.abort();
    nearbyRequest.current?.abort();
    setNearby(emptyNearby);
    const controller = new AbortController();
    activeRequest.current = controller;
    try {
      const { response, body } = await fetchClientJson<Status>("/api/dating/love-pass?benefits=1", { cache: "no-store", signal: controller.signal }, 15_000);
      if (controller.signal.aborted) return;
      if (response.status === 401) {
        setStatus({ loggedIn: false, saleAvailable: false, pass: null });
        return;
      }
      if (!response.ok || typeof body?.loggedIn !== "boolean") throw new Error(body?.error || "패스 상태를 불러오지 못했어요.");
      setStatus(body);
    } catch (cause) {
      if (!controller.signal.aborted) {
        setStatus(null);
        setError(cause instanceof Error && cause.name !== "AbortError" ? cause.message : "패스 상태를 불러오지 못했어요. 다시 확인해 주세요.");
      }
    }
  }, []);

  const loadNearby = useCallback(async (expected: LovePassStatus) => {
    nearbyRequest.current?.abort();
    const controller = new AbortController();
    nearbyRequest.current = controller;
    setNearby(emptyNearby);
    try {
      const { response, body } = await fetchClientJson<{ items?: LovePassNearbyItem[]; passId?: string; areas?: string[]; error?: string }>(
        "/api/dating/love-pass?nearby=1", { cache: "no-store", signal: controller.signal }, 12_000,
      );
      if (controller.signal.aborted) return;
      if (response.status === 401 || response.status === 403 || (response.ok && body &&
        (body.passId !== expected.id || !Array.isArray(body.areas) ||
          body.areas.length !== expected.areas.length || !expected.areas.every(area => body.areas?.includes(area))))) {
        // Do not keep potentially private data when the current access or area selection has changed.
        setStatus(null);
        setError(response.status === 401 ? signInCheckFailure : passChanged);
        return;
      }
      if (!response.ok || !Array.isArray(body?.items)) {
        setNearby({ items: [], error: body?.error || nearbyFailure, loading: false });
        return;
      }
      setNearby({ items: body.items, error: "", loading: false });
    } catch {
      if (!controller.signal.aborted) setNearby({ items: [], error: nearbyFailure, loading: false });
    }
  }, []);

  useEffect(() => {
    void load();
    return () => activeRequest.current?.abort();
  }, [load]);

  const memberStatus = status?.loggedIn === true ? status : null;
  const pass = memberStatus?.pass;
  const verified = memberStatus?.verified;
  const personalize = memberStatus?.saleAvailable && memberStatus.purchaseEligible && verified && !pass;
  const recentCount = personalize && Number.isSafeInteger(memberStatus.recentApplications) ? memberStatus.recentApplications : null;
  useEffect(() => {
    if (verified && pass && pass.areas.length > 0) void loadNearby(pass);
    return () => nearbyRequest.current?.abort();
  }, [verified, pass, loadNearby]);

  const perform = async (task: () => Promise<void>) => {
    if (writeLock.current) return;
    writeLock.current = true;
    setPending(true); setError(""); setNotice("");
    try { await task(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "잠시 후 다시 시도해 주세요."); }
    finally { writeLock.current = false; setPending(false); }
  };

  const purchase = () => void perform(async () => {
    const { response, body } = await fetchClientJson<{ ok?: boolean; checkoutUrl?: string; alreadyActive?: boolean; message?: string }>("/api/payments/toss/create", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productType: "dating_love_pass_30d", offerPlacement: "dating_love_pass" }),
    }, 15_000);
    if (response.status === 401) { window.location.assign(`/login?redirect=${encodeURIComponent(passPath)}`); return; }
    if (!response.ok || !body?.ok) throw new Error(body?.message || "결제창을 열지 못했어요. 다시 시도해 주세요.");
    if (body.alreadyActive) { await load(); return; }
    if (!body.checkoutUrl) throw new Error("결제창을 열지 못했어요.");
    try { trackCheckoutStarted(passOffer); } catch { /* Measurement never blocks checkout. */ }
    window.location.assign(body.checkoutUrl);
  });

  const update = (payload: { action: "areas"; areas: string[] } | { action: "publish"; cardId: string }) => void perform(async () => {
    const { response, body } = await fetchClientJson<{ ok?: boolean; error?: string }>("/api/dating/love-pass", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
    });
    if (!response.ok || !body?.ok) throw new Error(body?.error || "다시 시도해 주세요.");
    await load();
    if (payload.action === "publish") setNotice("내 오픈카드를 공개했어요.");
  });

  const feedback = (
    <>
      {notice ? <p className="mt-3 text-sm text-emerald-800" role="status">{notice}</p> : null}
      {error ? <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800" role="alert">{memberStatus || error === passChanged ? error : signInCheckFailure}<button type="button" className="ml-2 min-h-11 font-semibold underline" disabled={pending} onClick={() => { setError(""); void load(); }}>상태 다시 확인</button></div> : null}
    </>
  );

  return (
    <main className="min-h-screen bg-white text-neutral-950">
      <div className="mx-auto w-full max-w-lg px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6">
      <Link href="/community/dating/cards?tab=open_cards" className="my-1 inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-zinc-600 hover:text-neutral-950"><span className="rotate-180">{nextArrow}</span>오픈카드</Link>
      {!memberStatus ? (
        <section className={cardBox} aria-labelledby="member-access-title">
          <h1 id="member-access-title" className="text-xl font-bold text-neutral-950">{status?.loggedIn === false ? "로그인이 필요해요" : "로그인 상태 확인"}</h1>
          {status?.loggedIn === false ? (
            <Link href={`/login?redirect=${encodeURIComponent(passPath)}`} className={`${outline} mt-3 w-full`}>로그인하기</Link>
          ) : !error ? <p className="mt-2 text-sm text-neutral-600" role="status">로그인 상태를 확인하는 중…</p> : null}
        </section>
      ) : pass ? (
        <>
          <div className="mb-3">
            <PassTicket title="짐툴 연애 패스" active>
              <time dateTime={pass.expiresAt}>{dateLabel.format(new Date(pass.expiresAt))}까지</time>
            </PassTicket>
          </div>
          {!memberStatus.verified ? <p className="rounded-xl border border-neutral-200 p-3 text-sm">휴대폰 인증을 확인해 주세요. <Link href="/mypage" className="underline">마이페이지</Link></p> : (
            <LovePassBenefits key={pass.id} pass={pass} ownCard={memberStatus.ownCard}
              canPublish={memberStatus.canPublish === true} likesRemaining={memberStatus.likesRemaining}
              nearby={nearby} pending={pending} feedback={feedback}
              onAreas={areas => update({ action: "areas", areas })}
              onPublish={cardId => update({ action: "publish", cardId })}
              retryNearby={() => void loadNearby(pass)} />
          )}
        </>
      ) : (
        <section aria-label="패스 구매">
          <PassTicket title="짐툴 패스" active={false}>
            <strong className="block text-xl leading-6 tracking-tight text-white">{priceKrw.toLocaleString("ko-KR")}원</strong>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs tracking-tight">
              <span>{durationDays}일 이용권</span>
              {dailyLabel ? <><span aria-hidden="true">·</span><span className="font-semibold text-[#ffb2c2]">{dailyLabel}</span></> : null}
            </div>
          </PassTicket>
          {memberStatus.saleAvailable ? <PassPriceComparison /> : null}
          <ul className="mb-2 mt-1 divide-y divide-zinc-100 min-[360px]:mb-4 min-[360px]:mt-2">
            {([
              ["nearby", "대기 카드 먼저 보기", `관심 지역 ${maxPreferredAreas}곳에서 공개 전에도 지원`],
              ["apply", `추가 지원권 ${extraApplications}장`, `무료 지원 후 자동 사용 · ${durationDays}일 내 사용`],
              ["publish", `내 카드 바로 공개 ${instantPublishes}회`, `${instantCooldownDays}일에 한 번, 대기 없이 24시간 공개`],
              ["quick", "빠른매칭 무제한 보기", `하루 좋아요 ${dailyLikes}회 · 내 프로필 더 자주 노출`],
            ] as const).map(([icon, name, detail]) => (
              <li key={icon} className="flex items-center gap-3 py-1 min-[360px]:py-2.5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-zinc-50"><BenefitIcon name={icon} /></span>
                <div>
                  <div className="flex flex-wrap items-center gap-x-2">
                    <h2 className="text-[15px] font-bold tracking-tight">{name}</h2>
                    {icon === "apply" && recentCount && recentCount > 0 ? (
                      <span className="text-[11px] font-medium text-rose-700">최근 30일 지원 {recentCount}건</span>
                    ) : null}
                    {icon === "publish" && personalize && memberStatus.ownCard?.status === "pending" ? (
                      <span className="text-[11px] font-medium text-rose-700">내 카드 대기 중</span>
                    ) : null}
                  </div>
                  <p className="mt-0.5 break-keep text-[13px] leading-5 text-zinc-600">{detail}</p>
                </div>
              </li>
            ))}
          </ul>
          {!memberStatus.saleAvailable ? <p className="rounded-xl bg-neutral-50 p-3 text-sm text-neutral-600">지금은 판매를 준비 중이에요. 이미 결제했다면 <Link href="/mypage?section=payment" className="font-semibold underline">내 결제 내역</Link>에서 확인해 주세요.</p>
            : !memberStatus.purchaseEligible ? <p className="rounded-xl bg-neutral-50 p-3 text-sm text-neutral-700">휴대폰 인증과 오픈카드 등록을 마치면 구매할 수 있어요. <Link href={memberStatus.verified ? "/dating/card/new" : "/mypage"} className="font-semibold underline">{memberStatus.verified ? "오픈카드 등록" : "인증 확인"}</Link></p>
            : <PurchaseButton pending={pending} purchase={purchase} />}
          <p className="mt-1 text-center text-xs leading-5 text-zinc-600 min-[360px]:mt-3">자동결제 없음 · 1:1 연락처 교환 별도</p>
        </section>
      )}
      {!pass || !verified ? feedback : null}
      </div>
    </main>
  );
}
