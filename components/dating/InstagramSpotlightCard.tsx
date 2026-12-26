"use client";

import Link from "next/link";
import { OPEN_CARD_ONBOARDING_HREF } from "@/lib/dating-onboarding-entry";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { fetchClientJson } from "@/lib/client-json-request";

const ENDPOINT = "/api/dating/instagram-spotlight";
const CONSENT_VERSION = "2026-12-05-v1";
const NOTE_LIMIT = 300;
const REVISION = /^[a-f0-9]{64}$/;
const EMPTY_CONSENT = { review: false, publish: false, ownership: false };

const STATUS_COPY = {
  pending: ["검토 중", "운영팀이 신청 내용을 확인하고 있어요."],
  selected: ["선정 · 게시 준비 중", "아직 인스타그램에 올라가지 않았어요. 게시 전에는 신청을 철회할 수 있어요."],
  declined: ["이번 소개 미선정", "신청한 내용은 인스타그램에 공개되지 않았어요."],
  published: ["소개 게시 완료", "짐툴 공식 인스타그램에 소개되었어요."],
  withdrawn: ["신청 철회 완료", "철회한 신청은 인스타그램에 게시하지 않아요."],
  removal_requested: ["게시물 삭제 요청 접수", "특별 고정은 끝났어요. 운영팀이 공식 계정의 게시물을 확인하고 있어요."],
  removed: ["게시물 삭제 완료", "짐툴 공식 계정에서 소개 게시물을 내렸어요."],
} as const;

type Application = {
  id: string;
  status: keyof typeof STATUS_COPY;
  note: string;
  createdAt: string;
  updatedAt: string;
  consentVersion: string;
  postUrl?: string | null;
};
type OwnCard = { id: string; revision: string; nickname: string; ageBand: string; province: string; photoUrl?: string | null };
type ReadResult = { ok: true; card: OwnCard | null; application: Application | null };
type ChangeResult = { ok: true; application: Application };
type Failure = { ok: false; error: string };
type View = { state: "idle" | "loading" } | { state: "error"; message: string } | { state: "ready"; data: ReadResult };

const secondaryButton = "inline-flex min-h-11 items-center justify-center rounded-lg border border-neutral-200 bg-white px-3 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:opacity-50";

function previewUrl(raw?: string | null) {
  // Never use a returned external or raw storage URL as an account photo preview.
  if (!raw?.startsWith("/") || !/^\/(?![\\/])/.test(raw)) return null;
  try {
    const parsed = new URL(raw, "https://spotlight.invalid");
    return parsed.origin === "https://spotlight.invalid" && /^\/(?![\\/])/.test(parsed.pathname) ? parsed.pathname + parsed.search : null;
  } catch {
    return null;
  }
}

function instagramPostUrl(raw?: string | null) {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (
      !["https://www.instagram.com", "https://instagram.com"].includes(parsed.origin) ||
      parsed.username || parsed.password || !/^\/(?:p|reel)\/[A-Za-z0-9_-]+\/?$/.test(parsed.pathname)
    ) return null;
    return `https://www.instagram.com${parsed.pathname}`;
  } catch {
    return null;
  }
}

export default function InstagramSpotlightCard() {
  const panelId = useId();
  const noteId = useId();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>({ state: "idle" });
  const [note, setNote] = useState("");
  const [consent, setConsent] = useState(EMPTY_CONSENT);
  const [saving, setSaving] = useState(false);
  const [resolvingOutcome, setResolvingOutcome] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [confirmWithdraw, setConfirmWithdraw] = useState(false);
  const [reapplying, setReapplying] = useState(false);
  const [failedPhoto, setFailedPhoto] = useState<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const mutationRef = useRef<AbortController | null>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const actionRef = useRef<HTMLButtonElement>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => () => { requestRef.current?.abort(); mutationRef.current?.abort(); }, []);
  useEffect(() => { if (confirmWithdraw) confirmRef.current?.focus(); }, [confirmWithdraw]);
  useEffect(() => { if (open && message) statusRef.current?.focus(); }, [open, message]);

  async function load() {
    if (mutationRef.current) return;
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    setView({ state: "loading" });
    setActionError("");
    setMessage("");
    setConfirmWithdraw(false);
    // Re-read the card before accepting consent (its representative photo may have changed).
    setConsent(EMPTY_CONSENT);
    try {
      const { response, body } = await fetchClientJson<ReadResult | Failure>(ENDPOINT, { cache: "no-store", signal: request.signal });
      if (request.signal.aborted) return;
      if (!response.ok || !body?.ok) {
        setView({ state: "error", message: body?.ok === false ? body.error : "신청 정보를 불러오지 못했어요." });
        return;
      }
      setView({ state: "ready", data: body });
      setResolvingOutcome(false);
    } catch {
      if (!request.signal.aborted) setView({ state: "error", message: "연결이 끊겼어요. 다시 확인해 주세요." });
    } finally {
      if (requestRef.current === request) requestRef.current = null;
    }
  }

  async function change(method: "POST" | "PATCH", payload: object) {
    if (mutationRef.current || resolvingOutcome || view.state !== "ready") return;
    const request = new AbortController();
    mutationRef.current = request;
    setSaving(true);
    setActionError("");
    setMessage("");
    try {
      const { response, body } = await fetchClientJson<ChangeResult | Failure>(ENDPOINT, {
        method,
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      if (response.ok && body?.ok) {
        setView({ state: "ready", data: { ...view.data, application: body.application } });
        setConfirmWithdraw(false);
        if (method === "POST") {
          setNote("");
          setConsent(EMPTY_CONSENT);
          setReapplying(false);
          setMessage("소개 신청을 접수했어요.");
        } else {
          setMessage(body.application.status === "removal_requested" ? "게시물 삭제를 요청했어요." : "신청을 철회했어요.");
        }
      } else if (body?.ok === false && response.status < 500 && response.status !== 409) {
        setActionError(body.error || "요청을 처리하지 못했어요.");
      } else {
        setResolvingOutcome(true);
        setActionError(body?.ok === false && response.status === 409 && body.error
          ? body.error : "처리 결과를 확인하지 못했어요. 다시 요청하기 전에 신청 내역을 확인해 주세요.");
      }
    } catch {
      if (request.signal.aborted) return;
      setResolvingOutcome(true);
      setActionError("연결이 끊겼어요. 다시 요청하기 전에 신청 내역을 확인해 주세요.");
    } finally {
      if (mutationRef.current === request) mutationRef.current = null;
      if (!request.signal.aborted) setSaving(false);
    }
  }

  const data = view.state === "ready" ? view.data : null;
  const application = data?.application;
  const card = data?.card && REVISION.test(data.card.revision) ? data.card : null;
  const photo = previewUrl(card?.photoUrl);
  const mayWithdraw = application?.status === "pending" || application?.status === "selected";
  const mayRemove = application?.status === "published";
  const mayReapply = Boolean(card && (application?.status === "declined" || application?.status === "withdrawn" || application?.status === "removed"));
  const showForm = Boolean(card && (!application || (reapplying && mayReapply)));
  const postUrl = mayRemove ? instagramPostUrl(application.postUrl) : null;
  const meetsConsent = consent.review && consent.publish && consent.ownership;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!card || !showForm || !meetsConsent || note.length > NOTE_LIMIT) return;
    void change("POST", {
      cardId: card.id,
      cardRevision: card.revision,
      note: note.trim(),
      reviewConsent: true,
      publishConsent: true,
      ownershipConfirmed: true,
      consentVersion: CONSENT_VERSION,
    });
  }

  return (
    <section aria-label="인스타 소개" className="mb-3 rounded-xl border border-neutral-200 bg-white">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          if (open) {
            setOpen(false);
            setConfirmWithdraw(false);
            setReapplying(false);
          } else {
            setOpen(true);
            if (!mutationRef.current) void load();
          }
        }}
        className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-xs text-neutral-700 transition hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
      >
        <span className="min-w-0 font-semibold text-neutral-900">인스타 소개 신청</span>
        <span className="ml-auto shrink-0 font-medium text-neutral-600">{open ? "접기" : "보기"} <span aria-hidden>{open ? "⌃" : "›"}</span></span>
      </button>
      <div id={panelId} hidden={!open} className="border-t border-neutral-100 px-3 pb-4 pt-3 sm:px-4">
        {open ? <>
          <p className="text-sm font-semibold text-neutral-950">지금 공개 중인 내 오픈카드로 신청해요</p>
          <p className="mt-1 break-keep text-xs leading-5 text-neutral-600">프로필을 다시 쓸 필요 없어요. 선정된 카드가 짐툴 인스타에 소개되면 오픈카드 목록 위 ‘특별 고정’에 최대 48시간 무료로 보여요. 유료 노출과는 별개예요.</p>
          <p className={message ? "mt-3 text-sm font-medium text-emerald-800" : "sr-only"} role="status">{message}</p>
          {view.state === "loading" ? <p role="status" className="mt-3 text-sm text-neutral-600">신청 내역 확인 중…</p> : null}
          {view.state === "error" ? <div className="mt-3 space-y-2">
            <p role="alert" className="text-sm text-rose-700">{view.message}</p>
            <button type="button" className={secondaryButton} onClick={() => void load()}>다시 확인</button>
          </div> : null}
          {application ? <div className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm">
            <p ref={statusRef} tabIndex={-1} className="rounded-sm font-semibold text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900">{STATUS_COPY[application.status][0]}</p>
            <p className="mt-1 leading-5 text-neutral-600">{STATUS_COPY[application.status][1]}</p>
            {mayRemove ? <p className="mt-1 text-xs leading-5 text-neutral-600">카드가 내려가거나 만료되면 특별 고정이 끝나요. 게시물 삭제를 요청해도 바로 끝나요.</p> : null}
            {postUrl ? <a href={postUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center font-semibold text-neutral-800 underline underline-offset-4">인스타 게시물 보기 ↗</a> : null}
            {(mayWithdraw || mayRemove) && !resolvingOutcome ? (confirmWithdraw ? <div className="mt-3 text-xs">
              <p className="leading-5 text-neutral-700">{mayRemove ? "공식 계정 게시물 삭제를 요청할까요? 다른 사람이 공유하거나 저장한 사진은 모두 지우기 어려워요." : "소개 신청을 철회할까요?"}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button ref={confirmRef} type="button" disabled={saving} className={secondaryButton} onClick={() => void change("PATCH", { id: application.id, action: "withdraw" })}>{saving ? "처리 중…" : mayRemove ? "삭제 요청하기" : "철회하기"}</button>
                <button type="button" disabled={saving} className={secondaryButton} onClick={() => { setConfirmWithdraw(false); requestAnimationFrame(() => actionRef.current?.focus()); }}>돌아가기</button>
              </div>
            </div> : <button ref={actionRef} type="button" disabled={saving} className={`${secondaryButton} mt-3`} onClick={() => setConfirmWithdraw(true)}>{mayRemove ? "게시물 삭제 요청" : "신청 철회"}</button>) : null}
            {mayReapply && !reapplying && !resolvingOutcome ? <button type="button" className={`${secondaryButton} mt-3`} onClick={() => {
              setReapplying(true);
              setNote("");
              void load();
            }}>다시 신청</button> : null}
          </div> : null}
          {data && !application && !card ? <div className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm">
            <p className="break-keep leading-5 text-neutral-700">휴대폰 인증을 하고 내 오픈카드의 대표 사진을 공개하면, 그 카드로 신청할 수 있어요.</p>
            <div className="flex flex-wrap gap-x-4">
              <Link href={OPEN_CARD_ONBOARDING_HREF} className="inline-flex min-h-11 items-center font-semibold text-neutral-900 underline underline-offset-4">오픈카드 등록하기</Link>
              <Link href="/mypage?section=matching" className="inline-flex min-h-11 items-center font-semibold text-neutral-900 underline underline-offset-4">내 오픈카드 확인</Link>
            </div>
          </div> : null}
          {card && showForm ? <form onSubmit={submit} className="mt-3 space-y-3">
            <div className="flex items-center gap-3 rounded-lg bg-neutral-50 p-3 text-sm">
              {photo && failedPhoto !== photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- The private, same-origin preview must not be shared with the public image optimizer.
                <img src={photo} width={48} height={56} alt="대표 사진 미리보기" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedPhoto(photo)} className="h-14 w-12 shrink-0 rounded-md bg-neutral-200 object-cover" />
              ) : null}
              <div className="min-w-0">
                <p className="break-words font-semibold text-neutral-900">{card.nickname}</p>
                <p className="mt-0.5 text-xs text-neutral-600">{card.ageBand} · {card.province}</p>
                <p className="mt-1 text-xs text-neutral-600">오픈카드 대표 사진을 사용해요.</p>
              </div>
            </div>
            <div>
              <label htmlFor={noteId} className="text-sm font-semibold text-neutral-900">운영팀에 남길 말 <span className="font-normal text-neutral-600">(선택)</span></label>
              <textarea id={noteId} aria-describedby={`${noteId}-hint`} value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={NOTE_LIMIT} disabled={saving} className="mt-1 w-full rounded-lg border border-neutral-300 bg-white p-2.5 text-sm text-neutral-900 focus-visible:outline-2 focus-visible:outline-neutral-900" />
              <p id={`${noteId}-hint`} className="mt-1 flex flex-wrap justify-between gap-x-2 text-xs text-neutral-600"><span>연락처는 적지 말아 주세요. 메모는 공개되지 않아요.</span><span>{note.length}/{NOTE_LIMIT}자</span></p>
            </div>
            <fieldset disabled={saving} className="space-y-1 rounded-lg border border-neutral-200 px-3 pb-2 pt-1 break-keep">
              <legend className="px-1 text-sm font-semibold text-neutral-900">신청 동의</legend>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 py-2 text-xs leading-5 text-neutral-700">
                <input type="checkbox" required checked={consent.review} onChange={(event) => setConsent((current) => ({ ...current, review: event.target.checked }))} className="mt-0.5 h-4 w-4 shrink-0 accent-rose-600" />
                <span><span className="block font-semibold text-neutral-950">운영팀 검토에 동의해요</span>소개 대상 선정을 위해 운영팀만 신청한 오픈카드 정보·대표 사진·메모를 확인해요. 검토 자료는 접수 후 90일간 보관해요. 법령이나 공개 게시물 관리에 따른 보관이 필요한 경우 관련 기록은 더 보관할 수 있어요. 동의하지 않아도 일반 오픈카드 이용에는 영향이 없어요.</span>
              </label>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 border-t border-neutral-100 py-2 text-xs leading-5 text-neutral-700">
                <input type="checkbox" required checked={consent.publish} onChange={(event) => setConsent((current) => ({ ...current, publish: event.target.checked }))} className="mt-0.5 h-4 w-4 shrink-0 accent-rose-600" />
                <span><span className="block font-semibold text-neutral-950">선정 시 공식 인스타그램 공개에 동의해요</span>닉네임·연령대·시도·대표 사진만 짐툴 공식 공개 계정에 올려요. 전화번호·계정 아이디·메모는 공개하지 않아요. 게시 전에는 철회하고, 게시 후에는 삭제를 요청할 수 있어요. 다른 사람이 저장하거나 다시 공유한 내용까지 모두 회수할 수는 없어요.</span>
              </label>
              <label className="flex min-h-11 cursor-pointer items-start gap-2.5 border-t border-neutral-100 py-2 text-xs leading-5 text-neutral-700">
                <input type="checkbox" required checked={consent.ownership} onChange={(event) => setConsent((current) => ({ ...current, ownership: event.target.checked }))} className="mt-0.5 h-4 w-4 shrink-0 accent-rose-600" />
                <span><span className="block font-semibold text-neutral-950">본인 사진과 사실에 맞는 정보임을 확인했어요</span>타인 사진 도용·사기 등은 선정 취소 및 이용 제한 사유가 되며, 관련 법령에 따라 민·형사상 책임을 질 수 있어요.</span>
              </label>
            </fieldset>
            <button type="submit" disabled={!meetsConsent || saving || resolvingOutcome} className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-neutral-950 px-4 text-sm font-semibold text-white hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:opacity-45 sm:w-auto">{saving ? "신청 중…" : "인스타 소개 신청하기"}</button>
          </form> : null}
          {actionError ? <p role="alert" className="mt-3 text-sm text-rose-700">{actionError}</p> : null}
          {resolvingOutcome && view.state === "ready" ? <button type="button" className={`${secondaryButton} mt-2`} onClick={() => void load()}>신청 내역 다시 확인</button> : null}
        </> : null}
      </div>
    </section>
  );
}
