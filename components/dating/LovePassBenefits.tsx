"use client";

import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import type { LovePassNearbyItem, LovePassOwnCard, LovePassStatus } from "@/lib/dating-love-pass-access";
import { BenefitIcon, nextArrow } from "@/components/dating/LovePassDesign";
import { OPEN_QUICK_PASS } from "@/lib/dating-open-quick-pass";
import { PROVINCE_ORDER } from "@/lib/region-city";

const { dailyLikes, maxPreferredAreas, instantCooldownDays } = OPEN_QUICK_PASS;
const dateLabel = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
const action = "flex min-w-0 flex-col items-start rounded-[18px] bg-[#f6f6f8] p-3 text-left text-neutral-950 transition-colors hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 active:bg-zinc-200 disabled:opacity-50 min-[360px]:p-4";
const label = "break-keep text-[14px] font-bold leading-5 tracking-[-0.035em] min-[360px]:text-[16px]";
const hint = "mt-1 break-keep text-xs leading-[18px] tracking-tight text-zinc-600 min-[360px]:text-[13px]";
const cardStatusUrl = "/mypage?section=matching#my-open-card-status";

function TileHeader({ icon }: { icon: Parameters<typeof BenefitIcon>[0]["name"] }) {
  return <span className="mb-2.5 flex w-full items-center justify-between"><BenefitIcon name={icon} />{nextArrow}</span>;
}

type BenefitProps = {
  pass: LovePassStatus;
  ownCard?: LovePassOwnCard | null;
  canPublish: boolean;
  likesRemaining?: number | null;
  pending: boolean;
  nearby: { items: LovePassNearbyItem[]; loading: boolean; error: string };
  onAreas: (areas: string[]) => void;
  onPublish: (cardId: string) => void;
  retryNearby: () => void;
  feedback: ReactNode;
};

function PublishAction({ cardId, remaining, pending, onPublish }: {
  cardId: string; remaining: number; pending: boolean; onPublish: (id: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" disabled={pending} className={action} aria-label="지금 공개" aria-describedby="publish-balance publish-hint"
        aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}>
        <TileHeader icon="publish" />
        <span id="publish-balance" className={label}>바로 공개 <strong className="text-rose-700">{remaining}회</strong> 남음</span>
        <span id="publish-hint" className={hint}>내 카드 24시간 공개</span>
      </button>
      <dialog ref={dialog} aria-labelledby="pass-publish-title" aria-describedby="pass-publish-info"
        className="m-auto w-[calc(100%_-_2rem)] max-w-sm rounded-3xl bg-white p-5 text-neutral-950 shadow-lg backdrop:bg-black/45">
        <BenefitIcon name="publish" />
        <h2 id="pass-publish-title" className="mt-4 text-xl font-extrabold tracking-tight">내 카드를 지금 공개할까요?</h2>
        <p id="pass-publish-info" className="mt-2 break-keep text-[15px] leading-6 text-zinc-600">
          남은 {remaining}회 중 1회를 써서 24시간 동안 공개해요. 다음 이용은 {instantCooldownDays}일 뒤부터 가능해요.
        </p>
        <div className="mt-6 flex gap-2">
          <button type="button" className="min-h-12 flex-1 rounded-xl bg-zinc-100 text-sm! font-bold!" onClick={() => dialog.current?.close()}>취소</button>
          <button type="button" className="min-h-12 flex-[2] rounded-xl bg-rose-600 px-2 text-sm! font-bold! text-white" disabled={pending}
            onClick={() => { dialog.current?.close(); onPublish(cardId); }}>1회 사용해 공개</button>
        </div>
      </dialog>
    </>
  );
}

export default function LovePassBenefits({
  pass, ownCard, canPublish, likesRemaining, pending, nearby, onAreas, onPublish, retryNearby, feedback,
}: BenefitProps) {
  const saved = pass.areas;
  const [editingAreas, setEditingAreas] = useState(saved.length === 0);
  const showAreas = editingAreas || saved.length === 0;
  const nearbyTitle = useRef<HTMLHeadingElement>(null);
  const nextTime = !canPublish && pass.publicationsRemaining > 0 && pass.nextPublicationAt
    ? (Date.parse(pass.nextPublicationAt) < Date.parse(pass.expiresAt)
      ? `다음 이용: ${dateLabel.format(new Date(pass.nextPublicationAt))}`
      : "패스 기간 내 추가 공개가 어려워요.")
    : null;
  return (
    <div className="space-y-5">
      <section className="grid grid-cols-2 gap-2.5 sm:gap-3" aria-label="내 패스 혜택">
        <button type="button" className={action} aria-controls="love-nearby"
          aria-label={saved.length ? "근처 카드 보기" : "지역 선택"} aria-describedby="nearby-location"
          onClick={() => {
            if (saved.length) setEditingAreas(false);
            nearbyTitle.current?.focus({ preventScroll: true });
            nearbyTitle.current?.scrollIntoView({ block: "start" });
          }}>
          <TileHeader icon="nearby" />
          <span className={label}>대기 카드 먼저 보기</span>
          <span id="nearby-location" className={hint}>{saved.length ? saved.join(" · ") : `지역 선택 · 최대 ${maxPreferredAreas}곳`}</span>
        </button>
        <Link className={action} href="/community/dating/cards?tab=open_cards" aria-label="오픈카드 보기" aria-describedby="apply-balance apply-hint">
          <TileHeader icon="apply" />
          <span id="apply-balance" className={label}>추가 지원권 <strong className="text-rose-700">{pass.creditsRemaining}장</strong></span>
          <span id="apply-hint" className={hint}>{pass.creditsRemaining > 0 ? "무료 지원 후 자동 사용" : "오픈카드 보기"}</span>
        </Link>
        {ownCard?.status === "pending" && canPublish ? (
          <PublishAction key={ownCard.id} cardId={ownCard.id} remaining={pass.publicationsRemaining} pending={pending} onPublish={onPublish} />
        ) : (
          <Link className={action} href={ownCard ? cardStatusUrl : "/dating/card/new"}>
            <TileHeader icon="publish" />
            <span className={label}>바로 공개 <strong className="text-rose-700">{pass.publicationsRemaining}회</strong> 남음</span>
            <span className={hint}>{!ownCard ? "내 카드 등록하기" : ownCard.status === "public" ? "내 카드 공개 중" : "대기 상태 확인"}</span>
            {nextTime ? <span className={hint}>{nextTime}</span> : null}
          </Link>
        )}
        <Link className={action} href="/community/dating/cards?tab=quick_match" aria-label="빠른매칭 보기" aria-describedby="quick-benefit">
          <TileHeader icon="quick" />
          <span className={label}>빠른매칭 무제한</span>
          <span className={hint} id="quick-benefit">{likesRemaining == null ? `좋아요 하루 ${dailyLikes}회` : `오늘 좋아요 ${likesRemaining}회 남음`}</span>
          {likesRemaining === 0 ? <span className={hint}>밤 12시에 다시 채워져요.</span> : null}
        </Link>
      </section>
      {feedback}
      <section id="love-nearby" className="border-t border-neutral-100 pt-3" aria-labelledby="love-nearby-title">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-2">
          <h2 id="love-nearby-title" ref={nearbyTitle} tabIndex={-1} className="scroll-mt-24 text-lg font-extrabold tracking-tight">근처 오픈카드</h2>
          {saved.length > 0 ? (
            <button type="button" aria-expanded={showAreas} aria-controls="love-areas" className="flex min-h-11 items-center gap-1 px-1 text-[13px]! font-semibold! text-zinc-600"
              onClick={() => setEditingAreas(!showAreas)}>
              {showAreas ? "접기" : "지역 변경"}
              <span className={showAreas ? "-rotate-90" : "rotate-90"}>{nextArrow}</span>
            </button>
          ) : null}
        </div>
        <div id="love-areas" hidden={!showAreas} className="pb-2">
          <p className="break-keep text-[13px] leading-5 text-zinc-600">
            {saved.length === maxPreferredAreas ? "다른 지역을 보려면 선택한 지역을 다시 눌러 해제해 주세요." : "지역을 누르면 바로 저장돼요. 두 곳까지 고를 수 있어요."}
          </p>
          <div className="mt-3 grid grid-cols-5 gap-1.5 sm:grid-cols-6" role="group" aria-label="관심 지역">
            {PROVINCE_ORDER.map(area => {
              const selected = saved.includes(area);
              return <button type="button" key={area} aria-pressed={selected} disabled={pending || (!selected && saved.length >= maxPreferredAreas)}
                className={`flex min-h-11 items-center justify-center gap-0.5 rounded-xl border text-[13px]! font-semibold! disabled:opacity-60 ${selected ? "border-rose-200 bg-rose-50 text-rose-700" : "border-zinc-200 text-zinc-800 hover:bg-zinc-50"}`}
                onClick={() => onAreas(selected ? saved.filter(a => a !== area) : [...saved, area])}>
                {selected ? <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="m1.5 6 3 3 6-6" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" /></svg> : null}
                {area}
              </button>;
            })}
          </div>
        </div>
        {saved.length > 0 && (nearby.loading ? <p className="py-3 text-sm text-neutral-600" role="status">근처 오픈카드 확인 중…</p>
          : nearby.error ? <div className="rounded-lg bg-neutral-50 px-3 pt-2 text-sm text-neutral-700">
            <p role="status">{nearby.error}</p>
            <button type="button" className="min-h-11 font-semibold underline" disabled={pending} onClick={retryNearby}>근처 카드 다시 확인</button>
          </div>
          : <div>
            <p className="pb-2 text-xs leading-5 text-neutral-600" role="status">
              {nearby.items.length ? `${saved.join(" · ")} · 대기 중인 카드도 지금 지원할 수 있어요.` : "지금은 선택한 지역에 볼 수 있는 카드가 없어요."}
            </p>
            {nearby.items.map(item => (
              <article key={item.id} className="border-t border-zinc-100">
                <Link href={`/community/dating/cards/${item.id}?from=love-pass`} prefetch={false}
                  className="flex min-h-[70px] items-center justify-between gap-3 rounded-lg py-3 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-rose-600">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="break-words text-[15px] font-bold">{item.nickname}</h3>
                      <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-bold ${item.status === "pending" ? "bg-rose-50 text-rose-700" : "bg-zinc-100 text-zinc-600"}`}>
                        {item.status === "pending" ? "대기 중" : "공개 중"}
                      </span>
                    </div>
                    <p className="mt-1 break-words text-[13px] text-zinc-600">{item.age}세 · {item.region}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-0.5 text-[13px] font-medium text-zinc-600">프로필 보기{nextArrow}</span>
                </Link>
              </article>
            ))}
          </div>)}
      </section>
    </div>
  );
}
