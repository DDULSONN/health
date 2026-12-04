"use client";
import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { friendCandidateReturnPath, friendProfileWriteHref, friendReturnPath, type FriendPublicPage } from "@/lib/friend-recommendation";

const primary = "mt-4 block w-full rounded-xl bg-neutral-900 px-3 py-3 text-center text-sm font-semibold text-white disabled:opacity-50";
const oneOnOneHistory = "/mypage?section=matching&match=one_on_one";
type Feedback = { itemId: string; text: string; profileHref?: string; sent?: boolean };

function FriendPhoto({ src, alt, className }: { src: string; alt: string; className: string }) {
  // The private photo proxy checks the viewer's cookies on every request and
  // already produces a resized WebP. Do not send this URL to an image optimizer.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} referrerPolicy="no-referrer" decoding="async" className={className} />;
}

function FriendGuestPreview({ page, token, selection, onSelect }: { page: FriendPublicPage; token: string; selection: string | null; onSelect: (id: string) => void }) {
  const groupId = useId();
  const selected = page.items.find(item => item.id === selection) ?? page.items[0];
  if (!selected) return null;

  const back = friendCandidateReturnPath(token, selected.id);
  const needsSignup = page.access === "guest";

  return <div className="mt-4">
    <p className="text-sm leading-6 text-neutral-600">{needsSignup
      ? "가입과 휴대폰 인증을 마치면 이 후보로 돌아와요."
      : "휴대폰 인증을 마치면 이 후보로 돌아와요."}</p>
    <fieldset className="mt-3 min-w-0 space-y-2">
      <legend className="sr-only">먼저 볼 추천 후보</legend>
      {page.items.map((item, index) => <article key={item.id} id={`candidate-${item.id}`} tabIndex={-1} aria-label={`추천 ${index + 1}`}
        className="scroll-mt-24 rounded-xl focus-visible:ring-2 focus-visible:ring-rose-200">
        <label className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 focus-within:ring-2 focus-within:ring-rose-200 ${selected.id === item.id ? "border-rose-300 bg-rose-50/40" : "border-neutral-200 bg-white"}`}>
          {item.photos[0] ? <FriendPhoto key={`${page.access}:${item.photos[0]}`} src={item.photos[0]} alt="확실하게 블러 처리된 추천 프로필 사진" className="size-12 shrink-0 rounded-lg bg-neutral-100 object-cover" />
            : <span aria-hidden="true" className="size-12 shrink-0 rounded-lg bg-neutral-100" />}
          <span className="min-w-0 flex-1"><span className="block text-sm font-semibold">추천 {index + 1}</span><span className="block break-words text-xs text-neutral-600">{item.ageBand} · {item.area}</span></span>
          {page.items.length > 1 ? <input type="radio" name={groupId} value={item.id} checked={selected.id === item.id}
            onChange={() => onSelect(item.id)} className="size-4 shrink-0 accent-rose-600" /> : null}
        </label>
      </article>)}
    </fieldset>
    <Link className={primary} href={needsSignup ? `/signup?share_return=${encodeURIComponent(back)}` : `/phone-verification?next=${encodeURIComponent(back)}`}>
      {needsSignup ? "가입하고 프로필 보기" : "휴대폰 인증하고 보기"}
    </Link>
    {needsSignup ? <Link className="mt-2 flex min-h-10 items-center justify-center text-xs text-neutral-600 underline underline-offset-2" href={`/login?next=${encodeURIComponent(back)}`}>이미 회원이라면 로그인</Link> : null}
  </div>;
}

export default function FriendRecommendationPage({ token }: { token: string }) {
  const [page, setPage] = useState<FriendPublicPage | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const sequence = useRef(0); const lock = useRef(false);
  const restored = useRef(false);
  const invalidateLoad = useCallback(() => { ++sequence.current; }, []);
  const load = useCallback(async () => {
    const current = ++sequence.current; setPage(null); setError("");
    try {
      const response = await fetch(`/api/dating/friend-shares/${token}`, { cache: "no-store", signal: AbortSignal.timeout(15000) });
      const data = await response.json(); if (current !== sequence.current) return;
      if (!response.ok) throw new Error(data.error ?? "추천을 확인하지 못했어요.");
      setPage(data);
    } catch (e) { if (current === sequence.current) setError(e instanceof Error && !(e instanceof TypeError) && e.name !== "TimeoutError" ? e.message : "추천을 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요."); }
  }, [token]);
  useEffect(() => {
    const anchor = friendReturnPath(window.location.pathname + window.location.hash)?.split("#")[1];
    restored.current = false; setSelection(anchor?.slice("candidate-".length) ?? null); setFeedback(null); void load();
    const resume = () => { if (document.visibilityState === "visible") void load(); else { invalidateLoad(); setPage(null); } };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void load(); };
    document.addEventListener("visibilitychange", resume); window.addEventListener("pageshow", restore);
    return () => { invalidateLoad(); document.removeEventListener("visibilitychange", resume); window.removeEventListener("pageshow", restore); };
  }, [invalidateLoad, load]);
  useEffect(() => {
    if (!page) return;
    const timer = setTimeout(() => { setPage(null); setError("추천 링크가 만료됐어요."); }, Math.max(0, Date.parse(page.expiresAt) - Date.now()));
    return () => clearTimeout(timer);
  }, [page]);
  useEffect(() => {
    if (!page || restored.current) return;
    const back = friendReturnPath(window.location.pathname + window.location.hash);
    const anchor = back?.split("#")[1];
    if (!anchor || !page.items.some(item => anchor === `candidate-${item.id}`)) return;
    const frame = requestAnimationFrame(() => {
      const card = document.getElementById(anchor);
      if (card) { card.scrollIntoView({ block: "start" }); card.focus({ preventScroll: true }); restored.current = true; }
    });
    return () => cancelAnimationFrame(frame);
  }, [page]);

  async function request(itemId: string, oneOnOne: boolean) {
    if (lock.current || (oneOnOne && !window.confirm("이 분에게 내 1:1 프로필과 함께 매칭 요청을 보낼까요?"))) return;
    lock.current = true; setBusy(itemId); setFeedback(null);
    try {
      const response = await fetch(`/api/dating/friend-shares/${token}/request`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ itemId, confirm: true }), signal: AbortSignal.timeout(15000) });
      const result = await response.json();
      if (!response.ok) {
        // The server chooses only the profile-writing route; no external return.
        setFeedback({ itemId, text: result.error ?? "요청하지 못했어요.", ...(result.profileHref ? { profileHref: friendProfileWriteHref(token, itemId) } : {}) });
        return;
      }
      if (result.href) window.location.assign(result.href);
      else setFeedback({ itemId, text: "매칭 요청을 보냈어요.", sent: true });
    } catch {
      // A lost response may already have created a match. Never replay it.
      setFeedback({ itemId, text: "요청 결과를 확인하지 못했어요. 다시 보내기 전에 마이페이지에서 확인해 주세요." });
    } finally { lock.current = false; setBusy(null); }
  }
  return <main className="mx-auto max-w-lg px-4 pb-28 pt-7 text-neutral-900">
    <p className="text-xs font-medium text-neutral-500">친구가 추천한 프로필</p>
    <h1 className="mt-2 text-xl font-semibold">{page?.prompt ?? "너랑 잘 어울릴 것 같아서!"}</h1>
    {page ? <p className="mt-2 text-sm text-neutral-500">친구가 {page.items.length}명을 추천했어요.</p> : null}
    {error ? <div role="status" className="mt-4 rounded-xl bg-neutral-50 p-4 text-sm leading-6">{error}</div> : null}
    {!page && !error ? <p role="status" className="mt-6 text-sm text-neutral-500">추천을 확인하고 있어요…</p> : null}
    {page && page.access !== "member" ? <FriendGuestPreview page={page} token={token} selection={selection} onSelect={setSelection} /> : null}
    {page?.access === "member" ? page.items.map((item, index) => {
      const detail = item.detail;
      if (!detail) return null;
      const needsProfile = item.kind === "one_on_one" && page.oneOnOneProfile === "needed";
      const current = feedback?.itemId === item.id ? feedback : null;
      const textParts = [detail.intro, detail.strengths, detail.preference].filter(Boolean);
      const snippet = textParts[0]?.slice(0, 110);
      const hasMore = textParts.length > 1 || (textParts[0]?.length ?? 0) > 110;
      return <article key={item.id} id={`candidate-${item.id}`} tabIndex={-1} aria-label={detail.name || `추천 ${index + 1}`}
        className="mt-5 scroll-mt-24 overflow-hidden rounded-2xl border border-neutral-200 bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-200">
        {item.photos.length ? <div className={`grid ${item.photos.length > 1 ? "grid-cols-2" : "grid-cols-1"} gap-1 bg-neutral-50`}>{item.photos.map((photo, n) => <FriendPhoto key={photo} src={photo} alt={`추천 프로필 사진 ${n + 1}`} className="h-44 w-full object-contain sm:h-52" />)}</div> : null}
        <div className="p-4"><h2 className="font-semibold">{detail.name} <span className="font-normal text-neutral-500">· {detail.age}세 · {item.area}</span></h2>
          <p className="mt-1 text-sm text-neutral-500">{[detail.height ? `${detail.height}cm` : "", detail.job].filter(Boolean).join(" · ")}</p>
          {snippet ? <p className="mt-3 whitespace-pre-line break-words text-sm leading-6">{snippet}{textParts[0].length > 110 ? "…" : ""}</p> : null}
          {hasMore ? <details className="mt-2 text-sm leading-6"><summary className="cursor-pointer text-neutral-600">소개 더보기</summary><p className="mt-2 whitespace-pre-line break-words">{(textParts[0].length > 110 ? textParts : textParts.slice(1)).join("\n\n")}</p></details> : null}
          {current?.sent ? <Link className={primary} href={oneOnOneHistory}>보낸 요청 확인</Link>
            : item.kind === "one_on_one" && item.hasActiveOneOnOneRequest ? <Link className={primary} href={oneOnOneHistory}>진행 중인 요청 보기</Link>
            : needsProfile ? <><Link className={primary} href={friendProfileWriteHref(token, item.id)}>내 프로필 작성하고 돌아오기</Link><p className="mt-2 text-center text-xs leading-5 text-neutral-500">작성 후 이 분에게 돌아와요. 요청은 직접 선택해요.</p></>
            : <button className={primary} disabled={busy !== null} type="button" onClick={() => request(item.id, item.kind === "one_on_one")}>{busy === item.id ? "확인 중…" : item.kind === "one_on_one" ? "이 분에게 매칭 요청" : "지원서 작성하기"}</button>}
          {current ? <div role="status" className="mt-3 rounded-lg bg-neutral-50 p-3 text-xs leading-5 text-neutral-600">{current.text}{current.profileHref ? <Link className="mt-1 block font-semibold underline" href={current.profileHref}>내 프로필 작성하고 돌아오기</Link> : !current.sent ? <Link className="mt-1 block underline" href="/mypage?section=matching">마이페이지 확인</Link> : null}</div> : null}
        </div>
      </article>;
    }) : null}
    {page ? <p className="mt-4 text-xs leading-5 text-neutral-400">추천은 {new Date(page.expiresAt).toLocaleString("ko-KR")}까지 볼 수 있어요. 공유 설정이나 회원 상태가 바뀌면 더 일찍 종료될 수 있어요.</p> : <button type="button" className="mt-4 text-sm text-neutral-500 underline" onClick={load}>다시 확인</button>}
    <Link className="mt-5 block text-center text-sm text-neutral-500" href="/community/dating/cards">짐툴 둘러보기</Link>
  </main>;
}
