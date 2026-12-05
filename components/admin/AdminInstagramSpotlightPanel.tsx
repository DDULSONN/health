"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";

const API = "/api/admin/dating/instagram-spotlight";
const STATUSES = {
  pending: "검토 대기",
  selected: "선정",
  declined: "미선정",
  published: "게시 기록 있음",
  withdrawn: "신청 철회",
  removal_requested: "게시물 삭제 요청",
  removed: "삭제 확인",
} as const;
const DATE = new Intl.DateTimeFormat("ko-KR", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Asia/Seoul",
});
const BUTTON = "min-h-11 rounded-lg border px-3 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = `${BUTTON} border-violet-700 bg-violet-700 text-white`;
const SECONDARY = `${BUTTON} border-neutral-300 bg-white text-neutral-800`;

type Status = keyof typeof STATUSES;
type StatusFilter = Status | "all";
type Action = "select" | "decline" | "publish" | "remove";
type Application = {
  id: string;
  status: Status;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  consentVersion: string;
  postUrl?: string | null;
  cardId: string | null;
  nickname: string;
  ageBand: string;
  province: string;
  photoUrl?: string | null;
  consentedAt: string;
  cardAvailable: boolean;
};
type ListResponse = {
  ok?: boolean;
  items?: Application[];
  hasMore?: boolean;
  nextCursor?: string | null;
  error?: string;
};
type ActionResponse = { ok?: boolean; application?: Application; error?: string };
type Confirmation = { action: "decline" | "remove"; text: string };
type ListState = {
  filter: StatusFilter;
  items: Application[];
  nextCursor: string | null;
};

const SUCCESS: Record<Action, string> = {
  select: "선정을 기록했습니다. 인스타그램에는 아직 게시되지 않았습니다.",
  decline: "미선정으로 기록했습니다.",
  publish: "게시물 링크를 기록했습니다.",
  remove: "게시물 삭제 확인을 기록했습니다.",
};

function formatDate(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? DATE.format(time) : "기록 없음";
}

function instagramPostUrl(value: string | null | undefined) {
  if (!value || value.length > 300) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !["www.instagram.com", "instagram.com"].includes(url.hostname) ||
      !/^\/(?:p|reel)\/[A-Za-z0-9_-]{5,32}\/?$/.test(url.pathname)) {
      return null;
    }
    return `https://www.instagram.com${url.pathname.replace(/\/$/, "")}/`;
  } catch {
    return null;
  }
}

function previewUrl(value: string | null | undefined) {
  if (!value || /[\\\u0000-\u0020]/.test(value) || !value.startsWith("/i/")) return null;
  const url = new URL(value, "https://example.invalid");
  return /^\/i\/(?:admin-preview|signed)\/dating-card-photos\/.+/.test(url.pathname)
    ? url.pathname + url.search
    : null;
}

function PreviewPhoto({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <p className="text-xs text-neutral-600">대표 사진을 불러오지 못했어요. 목록을 새로고침해 주세요.</p>
  ) : (
    <Image
      src={url}
      alt="소개 신청 대표 사진"
      width={112}
      height={124}
      unoptimized
      draggable={false}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-[124px] w-28 rounded-lg border border-neutral-200 object-cover"
    />
  );
}

function ReviewCard({
  item,
  busy,
  onAction,
}: {
  item: Application;
  busy: boolean;
  onAction: (item: Application, action: Action, postUrl?: string) => Promise<void>;
}) {
  const [postInput, setPostInput] = useState("");
  const [inputError, setInputError] = useState("");
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const visibleStatus = ["pending", "selected", "published"].includes(item.status);
  const photo = item.cardAvailable && visibleStatus ? previewUrl(item.photoUrl) : null;
  const recordedPost = instagramPostUrl(item.postUrl);
  const canDecline = item.status === "pending" || item.status === "selected";
  const canConfirmRemoval = item.status === "removal_requested" || item.status === "published";
  const canRecordPost = item.status === "selected" && item.cardAvailable;
  const inputId = `spotlight-post-${item.id}`;

  return (
    <article className="space-y-3 rounded-xl border border-neutral-200 bg-white p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="min-w-0 break-words text-base font-semibold text-neutral-900">
          {item.nickname || "닉네임 없음"}
        </h3>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
          item.status === "removal_requested" ? "bg-amber-100 text-amber-900" : "bg-violet-50 text-violet-800"
        }`}>{STATUSES[item.status] ?? "상태 확인 필요"}</span>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        {photo ? <PreviewPhoto key={photo} url={photo} /> : null}
        <dl className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs leading-5 text-neutral-700">
          <dt>신청 정보</dt><dd className="break-words">{[item.ageBand, item.province].filter(Boolean).join(" · ") || "기록 없음"}</dd>
          <dt>신청일</dt><dd>{formatDate(item.createdAt)}</dd>
          <dt>최근 변경</dt><dd>{formatDate(item.updatedAt)}</dd>
          <dt>동의</dt><dd>{formatDate(item.consentedAt)}{item.consentVersion ? ` · ${item.consentVersion}` : ""}</dd>
        </dl>
      </div>
      {!item.cardAvailable && visibleStatus ? (
        <p className="rounded-lg bg-amber-50 p-2 text-xs leading-5 text-amber-900">
          신청 당시 오픈카드가 변경되었거나 지금 공개할 수 없는 상태예요. 이 신청으로 선정하거나 게시하지 마세요.
        </p>
      ) : null}
      {item.note ? (
        <details className="rounded-lg bg-neutral-50 px-3 py-2 text-xs text-neutral-700">
          <summary className="cursor-pointer py-1 font-medium">신청 메모 (관리자 열람용)</summary>
          <p className="mt-1 whitespace-pre-wrap break-words">{item.note}</p>
          <p className="mt-2 text-neutral-600">이 메모는 인스타그램에 게시하지 마세요.</p>
        </details>
      ) : null}
      {recordedPost ? (
        <a className="inline-flex min-h-11 items-center text-sm font-medium text-violet-800 underline underline-offset-2"
          href={recordedPost} rel="noopener noreferrer" target="_blank">
          인스타그램 게시물 열기 (새 창)
        </a>
      ) : null}
      {item.status === "removal_requested" ? (
        <p className="text-xs leading-5 text-amber-900">인스타그램에서 해당 게시물을 직접 삭제한 뒤 확인해 주세요.</p>
      ) : null}
      {canRecordPost ? (
        <form className="space-y-2 rounded-lg border border-neutral-200 p-3" onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          const url = instagramPostUrl(postInput);
          if (!url) {
            setInputError("인스타그램 게시물(/p/) 또는 릴스(/reel/) 링크를 입력해 주세요.");
            return;
          }
          setInputError("");
          void onAction(item, "publish", url);
        }}>
          <label className="block text-sm font-semibold text-neutral-900" htmlFor={inputId}>공식 인스타그램 게시물 링크</label>
          <p id={`${inputId}-help`} className="text-xs leading-5 text-neutral-600">게시 직전에 신청 상태와 사진을 다시 확인해 주세요. 직접 올린 게시물의 링크만 여기서 기록해요.</p>
          <div className="flex flex-wrap gap-2">
            <input id={inputId} type="url" inputMode="url" required maxLength={300} disabled={busy}
              aria-describedby={inputError ? `${inputId}-help ${inputId}-error` : `${inputId}-help`}
              aria-invalid={Boolean(inputError)} value={postInput}
              onChange={(event) => { setPostInput(event.target.value); setInputError(""); }}
              placeholder="https://www.instagram.com/p/…/"
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 text-base sm:text-sm" />
            <button type="submit" className={PRIMARY} disabled={busy}>게시 기록</button>
          </div>
          {inputError ? <p id={`${inputId}-error`} role="alert" className="text-xs text-red-700">{inputError}</p> : null}
        </form>
      ) : null}
      {confirmation ? (
        <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm text-amber-900">{confirmation.text}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setConfirmation(null)}>돌아가기</button>
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => {
              const action = confirmation.action;
              setConfirmation(null);
              void onAction(item, action);
            }}>{confirmation.action === "remove" ? "삭제 완료 기록" : "미선정 확정"}</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {item.status === "pending" && item.cardAvailable ? (
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void onAction(item, "select")}>선정</button>
          ) : null}
          {canDecline ? (
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setConfirmation({
              action: "decline", text: "이 신청을 미선정으로 기록할까요?",
            })}>미선정</button>
          ) : null}
          {canConfirmRemoval ? (
            <button type="button" className={SECONDARY} disabled={busy} onClick={() => setConfirmation({
              action: "remove", text: "인스타그램 게시물을 직접 삭제했나요? 이 버튼은 삭제 여부만 기록합니다.",
            })}>삭제 확인</button>
          ) : null}
        </div>
      )}
    </article>
  );
}

export default function AdminInstagramSpotlightPanel() {
  const [filter, setFilter] = useState<StatusFilter>("pending");
  const [list, setList] = useState<ListState | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  const mutation = useRef<AbortController | null>(null);
  const currentList = list?.filter === filter ? list : null;

  const load = useCallback(async (status: StatusFilter, cursor?: string) => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(() => controller.abort("timeout"), 12_000);
    const query = new URLSearchParams({ status });
    if (cursor) query.set("cursor", cursor);
    setLoading(true);
    setLoadError("");
    try {
      const response = await fetch(`${API}?${query}`, { cache: "no-store", signal: controller.signal });
      const payload: ListResponse = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok !== true || !Array.isArray(payload.items)) {
        if ((response.status === 401 || response.status === 403) && request.current === controller) setList(null);
        throw new Error(payload.error || "신청 목록을 불러오지 못했어요.");
      }
      if (request.current !== controller || controller.signal.aborted) return;
      const items = payload.items;
      const nextCursor = payload.hasMore !== false && typeof payload.nextCursor === "string" &&
        payload.nextCursor !== cursor ? payload.nextCursor : null;
      setList((previous) => ({
        filter: status,
        items: cursor && previous?.filter === status
          ? [...new Map([...previous.items, ...items].map((item) => [item.id, item])).values()]
          : items,
        nextCursor,
      }));
    } catch (error) {
      if (request.current !== controller) return;
      setLoadError(controller.signal.aborted
        ? "목록을 불러오는 데 시간이 걸리고 있어요. 새로고침해 주세요."
        : error instanceof Error ? error.message : "신청 목록을 불러오지 못했어요.");
    } finally {
      window.clearTimeout(timer);
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void load(filter);
    return () => {
      const active = request.current;
      request.current = null;
      active?.abort();
    };
  }, [filter, load]);

  useEffect(() => () => {
    const active = mutation.current;
    mutation.current = null;
    active?.abort();
  }, []);

  async function handleAction(item: Application, action: Action, postUrl?: string) {
    if (mutation.current || request.current) return;
    const controller = new AbortController();
    mutation.current = controller;
    const timer = window.setTimeout(() => controller.abort("timeout"), 12_000);
    setSaving(item.id);
    setActionError("");
    setNotice("");
    try {
      const response = await fetch(API, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: controller.signal,
        body: JSON.stringify({ id: item.id, action, ...(postUrl ? { postUrl } : {}) }),
      });
      const payload: ActionResponse = await response.json().catch(() => ({}));
      if (!response.ok || payload.ok !== true || payload.application?.id !== item.id) {
        if ((response.status === 401 || response.status === 403) && mutation.current === controller) setList(null);
        throw new Error(payload.error || "처리 상태를 확인하지 못했어요.");
      }
      if (mutation.current !== controller || controller.signal.aborted) return;
      const updated = payload.application;
      setList((previous) => previous?.filter === filter ? {
        ...previous,
        items: previous.items.flatMap((entry) => entry.id !== item.id
          ? [entry]
          : filter === "all" || updated.status === filter ? [{ ...entry, ...updated }] : []),
      } : previous);
      if (action === "publish" && updated.status === "removal_requested") {
        setFilter("removal_requested");
        setActionError("신청 상태나 카드가 바뀌어 특별 고정하지 않았어요. 인스타그램에서 방금 올린 게시물을 삭제한 뒤 ‘삭제 확인’을 눌러 주세요.");
      } else {
        setNotice(SUCCESS[action]);
      }
    } catch (error) {
      if (mutation.current !== controller) return;
      const message = controller.signal.aborted
        ? "처리 결과를 확인하지 못했어요. 다시 누르기 전에 목록에서 상태를 확인해 주세요."
        : error instanceof Error ? error.message : "처리 상태를 확인하지 못했어요.";
      setActionError(action === "publish"
        ? `${message} 새 게시물을 올리지 말고 기록을 확인해 주세요. 철회나 카드 변경으로 게시를 기록할 수 없다면, 방금 올린 게시물을 인스타그램에서 삭제해 주세요.`
        : message);
      void load(filter);
    } finally {
      window.clearTimeout(timer);
      if (mutation.current === controller) {
        mutation.current = null;
        setSaving(null);
      }
    }
  }

  return (
    <section className="mb-3 space-y-4 rounded-xl border border-violet-200 bg-white p-3 sm:p-4" aria-labelledby="admin-instagram-spotlight-title">
      <header>
        <h2 id="admin-instagram-spotlight-title" className="text-base font-semibold text-neutral-900">인스타 소개 신청</h2>
        <p className="mt-1 text-sm leading-6 text-neutral-700">
          회원이 동의하고 신청한 기존 공개 오픈카드를 검토해요. 인스타 게시와 삭제는 운영자가 직접 처리해요.
        </p>
        <p className="mt-1 text-xs leading-5 text-neutral-600">
          게시를 기록하면 일반 오픈카드 목록 위 ‘특별 고정’에 최대 48시간 보여요. 기존 유료 노출은 그대로예요. 카드 비공개·만료 또는 게시물 삭제 요청 시 특별 고정이 끝나요.
        </p>
      </header>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs font-medium text-neutral-700">
          신청 상태
          <select value={filter} disabled={Boolean(saving)} className="min-h-11 rounded-lg border border-neutral-300 bg-white px-2 text-base sm:text-sm"
            onChange={(event) => {
              setNotice("");
              setActionError("");
              setFilter(event.target.value as StatusFilter);
            }}>
            <option value="all">전체</option>
            {Object.entries(STATUSES).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
          </select>
        </label>
        <button type="button" className={SECONDARY} disabled={loading || Boolean(saving)} onClick={() => void load(filter)}>새로고침</button>
      </div>
      {notice ? <p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-900">{notice}</p> : null}
      {actionError ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{actionError}</p> : null}
      {loadError ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-800">{loadError}</p> : null}
      {loading ? <p role="status" className="text-sm text-neutral-600">신청 목록을 불러오는 중이에요.</p> : null}
      {!loading && !loadError && currentList?.items.length === 0 ? (
        <p className="rounded-lg border border-dashed border-neutral-200 p-4 text-sm text-neutral-600">이 상태의 신청이 없어요.</p>
      ) : null}
      <div className="space-y-3" aria-busy={loading}>
        {currentList?.items.map((item) => (
          <ReviewCard key={`${item.id}:${item.status}:${item.updatedAt}`} item={item}
            busy={loading || Boolean(saving) || Boolean(loadError)} onAction={handleAction} />
        ))}
      </div>
      {currentList?.nextCursor ? (
        <button type="button" className={SECONDARY} disabled={loading || Boolean(saving)}
          onClick={() => void load(filter, currentList.nextCursor ?? undefined)}>신청 더 보기</button>
      ) : null}
    </section>
  );
}
