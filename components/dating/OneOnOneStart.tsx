"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";
import { CONTACT_CARE_HREF } from "@/lib/contact-care-notice";
import { ONE_ON_ONE_PROFILE_MANAGE_HREF } from "@/lib/dating-1on1-profile-state";
import { ONE_ON_ONE_ONBOARDING_HREF } from "@/lib/dating-onboarding-entry";
import { normalizeOneOnOneMatchId } from "@/lib/dating-1on1-match-navigation";
import OneOnOneSpotlightDeck, { type SpotlightItem } from "./OneOnOneSpotlightDeck";

type Result = {
  items: SpotlightItem[];
  returning?: boolean;
  ticket?: string | null;
  hasSentRequest?: boolean | null;
  profileState?: "missing" | "held" | "archived" | "active";
};

type Props = {
  viewer: string;
  active: boolean;
  reuse: boolean;
  draft: boolean;
  busy: boolean;
  onOpen: (id: string | null) => void;
  onSend: (item: SpotlightItem, sent: () => void, stale: () => void) => void;
};

function validSlide(value: unknown): value is SpotlightItem {
  const card = value as Partial<SpotlightItem> | null;
  return !!card && !!normalizeOneOnOneMatchId(card.sourceId) && !!normalizeOneOnOneMatchId(card.id)
    && typeof card.name === "string" && Number.isInteger(card.age) && typeof card.job === "string"
    && typeof card.region === "string" && typeof card.intro === "string" && typeof card.unseen === "boolean"
    && (card.shared == null || typeof card.shared === "string")
    && Array.isArray(card.photos) && card.photos.length > 0 &&
    card.photos.every(photo => typeof photo === "string" && photo.startsWith("/i/signed/dating-1on1-photos/"));
}

function ProfileShortcut({ state, reuse }: { state: Result["profileState"]; reuse: boolean }) {
  const archived = state === "archived";
  const held = state === "held";
  const register = state === "missing";
  if (!register && !archived && !held) return null;
  return (
    <Link href={register ? ONE_ON_ONE_ONBOARDING_HREF : ONE_ON_ONE_PROFILE_MANAGE_HREF} prefetch={false}
      className="mb-3 flex items-center justify-between gap-3 rounded-2xl border border-neutral-200 bg-white p-4 text-neutral-950">
      <div className="min-w-0 break-keep">
        <h2 className="text-base font-bold">{archived ? "내려둔 1:1 프로필이 있어요" : held ? "1:1 프로필 공개 보류" : "내게 맞는 1:1 후보를 만나보세요"}</h2>
        <p className="mt-1 text-sm text-neutral-600">{archived ? "다시 올리면 추천을 받을 수 있어요." : held ? "마이페이지에서 상태를 확인해 주세요."
          : reuse ? "내 오픈카드를 불러와 간편하게 시작하세요." : "프로필 등록과 매칭 요청은 무료예요."}</p>
      </div>
      <span className="shrink-0 text-sm font-semibold text-rose-700">{archived ? "다시 올리기" : held ? "상태 확인" : reuse ? "불러오기" : "등록하기"} ›</span>
    </Link>
  );
}

// Keyed by authenticated viewer and profile availability. No photos, names,
// match history or signed tickets survive an account switch or page reload.
export default function OneOnOneStart({ viewer, active, reuse, draft, busy, onOpen, onSend }: Props) {
  const [result, setResult] = useState<Result | null>(null);
  const [credits, setCredits] = useState(0);
  const [retry, setRetry] = useState(0);
  const [failed, setFailed] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [selection, setSelection] = useState<string | null>(null);
  const [firstSent, setFirstSent] = useState(false);
  const dismissKey = `dating:welcome-back:v1:${viewer}`;

  useEffect(() => {
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      setCredits(0);
      if (document.visibilityState === "hidden") {
        setResult(null);
        return;
      }
      request = new AbortController();
      const { signal } = request;
      const params = { cache: "no-store" as const, signal, headers: { "X-Jimtul-Viewer": viewer } };
      const url = "/api/dating/1on1/recommendations/preview?spotlight=" + (active ? "1" : "status");
      void fetchClientJson<Result>(url, params, 15000).then(({ response, body }) => {
        if (signal.aborted) return;
        if (!response.ok || !Array.isArray(body?.items)) throw Error("Unavailable");
        const ticket = typeof body.ticket === "string" ? body.ticket : null;
        const items = body.items.filter(validSlide).slice(0, 10).map(item => ({ ...item, ticket }));
        try {
          const until = Number(localStorage.getItem(dismissKey));
          if (until > Date.now() && until <= Date.now() + 7 * 86400000) setCollapsed(true);
        } catch { /* Storage is optional. */ }
        const welcome = body.returning === true ? items.filter(item => item.unseen).slice(0, 3) : [];
        setResult({ ...body, returning: welcome.length > 0, items: welcome.length ? welcome : items });
        setFailed(false);
      }).catch(() => { if (!signal.aborted) setFailed(true); });
      if (active) void fetchClientJson<{ remaining?: number }>("/api/dating/1on1/contact-care?summary=1", params, 5000)
        .then(({ response, body }) => {
          const count = body?.remaining;
          if (!signal.aborted && response.ok && typeof count === "number" && Number.isSafeInteger(count) && count > 0) setCredits(count);
        }).catch(() => { /* No voucher promise when the balance is unknown. */ });
    };
    let timer = window.setTimeout(load, 0);
    const schedule = () => {
      clearTimeout(timer);
      if (document.visibilityState === "hidden") load();
      else timer = window.setTimeout(load, 250);
    };
    document.addEventListener("visibilitychange", schedule);
    window.addEventListener("dating:adult-confirmed", schedule);
    return () => {
      clearTimeout(timer);
      request?.abort();
      document.removeEventListener("visibilitychange", schedule);
      window.removeEventListener("dating:adult-confirmed", schedule);
    };
  }, [active, viewer, dismissKey, retry]);

  if (failed) return <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-neutral-200 bg-white px-3 text-sm font-semibold text-neutral-800">
    <button type="button" onClick={() => { setFailed(false); setRetry(n => n + 1); }} className="min-h-12 flex-auto">
      1:1 추천 다시 불러오기
    </button>
    {active ? <button type="button" onClick={() => onOpen(null)} className="min-h-12 flex-auto text-rose-700">1:1로 이동 ›</button> : null}
  </div>;
  if (!result) return <p role="status" className="mb-3 rounded-xl bg-neutral-100 p-4 text-sm text-neutral-600">1:1 추천 확인 중…</p>;
  if (!active) return draft && result.profileState === "missing" ? null : <ProfileShortcut state={result.profileState} reuse={reuse} />;

  const welcome = result.returning === true;
  const first = result.hasSentRequest === false;
  function dismiss(value: boolean) {
    setCollapsed(value);
    try {
      if (value && welcome) localStorage.setItem(dismissKey, String(Date.now() + 7 * 86400000));
      else localStorage.removeItem(dismissKey);
    } catch { /* Still collapse in this session. */ }
  }
  return <>
    {credits > 0 ? <Link href={CONTACT_CARE_HREF} prefetch={false}
      className="mb-2 flex min-h-11 items-center justify-between rounded-xl bg-rose-50 px-3 text-sm font-semibold text-rose-800">
      <span>1:1 교환권 {credits}장</span><span>사용할 매칭 보기 ›</span>
    </Link> : null}
    {!result.items.length || collapsed ? (
      <button type="button" className="mb-3 min-h-12 w-full rounded-xl border border-neutral-200 bg-white text-sm font-semibold text-neutral-900"
        onClick={() => collapsed && result.items.length ? dismiss(false) : onOpen(null)}>
        {collapsed && result.items.length ? "1:1 추천 펼치기" : "1:1 후보와 매칭 내역 보기"} ›
      </button>
    ) : <OneOnOneSpotlightDeck items={result.items}
      initialSelection={selection} onSelectionChange={setSelection}
      title={welcome ? "오랜만이에요" : first ? "첫 1:1 추천" : "오늘의 1:1 추천"}
      subtitle={firstSent ? "첫 요청을 보냈어요. 다른 분도 살펴보세요." : welcome ? "최근 30일간 보지 않은 1:1 후보예요." : first ? "서로 수락한 뒤 연락처를 교환할 수 있어요." : undefined}
      busy={busy} onDismiss={() => dismiss(true)} onShowAll={() => onOpen(null)} onShowProfile={item => onOpen(item.id)}
      onRequest={(item, sent) => onSend(item, () => {
        setFirstSent(first);
        setResult(prev => prev && ({ ...prev, hasSentRequest: true, items: prev.items.filter(card => card.id !== item.id) }));
        sent();
      }, () => { setResult(null); setRetry(n => n + 1); })} />}
  </>;
}
