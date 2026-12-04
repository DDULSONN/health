"use client";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { FRIEND_PROMPTS, type FriendPrompt, type FriendSelection } from "@/lib/friend-recommendation";
import { FriendLinkRequestError, isFriendLinkCurrent, requestFriendLink, type CreatedFriendLink, type FriendUnavailableItem } from "@/lib/friend-recommendation-client";

type Choice = FriendSelection & { label: string };
type RecommendProps = Choice | { basketOnly: true };
type PreparedLink = { key: string; link: CreatedFriendLink | null };
const MAX_CHOICES_NOTICE = "최대 3명까지 담을 수 있어요. 한 명을 빼고 담아 주세요.";
const EXPIRED_NOTICE = "링크가 만료됐어요. 필요하면 새로 만들어 주세요.";
const itemKey = ({ kind, cardId }: FriendUnavailableItem) => `${kind}:${cardId}`;
const sameItem = (a: FriendUnavailableItem, b: FriendUnavailableItem) => a.kind === b.kind && a.cardId === b.cardId;
const createFingerprint = (prompt: FriendPrompt, items: Choice[]) => JSON.stringify([prompt, items.map(itemKey)]);
let basket: Choice[] = [];
const empty: Choice[] = [];
const listeners = new Set<() => void>();
// Share request keys, not ready link state, between entry points. Opening a
// dialog does not create a link; each explicit creation checks the session.
const preparedLinks = new Map<string, PreparedLink>();
function update(next: Choice[]) { basket = next; listeners.forEach(listener => listener()); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

export function FriendRecommendationBasketButton() {
  return <FriendRecommendButton basketOnly />;
}

export default function FriendRecommendButton(props: RecommendProps) {
  const choice = "basketOnly" in props ? null : props;
  const promptId = useId();
  const tray = useSyncExternalStore(subscribe, () => basket, () => empty);
  const [single, setSingle] = useState<Choice[]>(empty);
  const choices = choice ? single : tray;
  const added = choice !== null && tray.some(item => sameItem(item, choice));
  const dialog = useRef<HTMLDialogElement>(null);
  const operation = useRef(0);
  const request = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const [opened, setOpened] = useState(false);
  const [prompt, setPrompt] = useState<FriendPrompt>("fit");
  const [busy, setBusy] = useState<"create" | "send" | null>(null);
  const [message, setMessage] = useState("");
  const [trayMessage, setTrayMessage] = useState("");
  const [manualCopy, setManualCopy] = useState(false);
  const [expired, setExpired] = useState(false);
  const [unavailable, setUnavailable] = useState<FriendUnavailableItem[]>([]);
  const [ready, setReady] = useState<{ fingerprint: string; link: CreatedFriendLink } | null>(null);
  const fingerprint = createFingerprint(prompt, choices);
  const link = ready?.fingerprint === fingerprint ? ready.link : null;

  useEffect(() => {
    if (!opened || !link) return;
    let timer: ReturnType<typeof setTimeout>;
    function checkExpiry() {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      if (!isFriendLinkCurrent(link)) {
        setReady(null); setManualCopy(false); setExpired(true); setMessage(EXPIRED_NOTICE);
      } else timer = setTimeout(checkExpiry, Math.min(Date.parse(link!.expiresAt) - Date.now(), 2_147_483_647));
    }
    checkExpiry(); window.addEventListener("focus", checkExpiry); document.addEventListener("visibilitychange", checkExpiry);
    return () => { clearTimeout(timer); window.removeEventListener("focus", checkExpiry); document.removeEventListener("visibilitychange", checkExpiry); };
  }, [opened, link]);
  useEffect(() => () => { ++operation.current; request.current?.abort(); }, []);

  function resetLink() {
    ++operation.current; request.current?.abort(); request.current = null;
    lock.current = false; setBusy(null); setReady(null); setManualCopy(false); setExpired(false); setMessage("");
  }
  function close() {
    resetLink(); setOpened(false); dialog.current?.close();
  }
  function open() {
    resetLink(); setUnavailable([]); setTrayMessage("");
    const next = choice ? [{ ...choice, label: choice.label || "이 프로필" }] : basket;
    if (choice) setSingle(next);
    const cached = preparedLinks.get(createFingerprint(prompt, next))?.link;
    if (cached && !isFriendLinkCurrent(cached)) { setExpired(true); setMessage(EXPIRED_NOTICE); }
    setOpened(true); dialog.current?.showModal();
  }
  function toggle() {
    if (!choice) return;
    setTrayMessage("");
    if (basket.some(item => sameItem(item, choice))) { update(basket.filter(item => !sameItem(item, choice))); return; }
    if (basket.length >= 3) { setTrayMessage(MAX_CHOICES_NOTICE); return; }
    update([...basket, { ...choice, label: choice.label || "이 프로필" }]);
  }
  function remove(item: Choice) {
    resetLink();
    if (choice) setSingle(empty);
    else update(basket.filter(candidate => !sameItem(candidate, item)));
    setUnavailable(prev => prev.filter(candidate => !sameItem(candidate, item)));
  }
  async function makeLink() {
    if (lock.current || !choices.length || unavailable.length) return;
    let entry = preparedLinks.get(fingerprint);
    if (!entry || (entry.link && !isFriendLinkCurrent(entry.link))) {
      entry = { key: crypto.randomUUID(), link: null };
      preparedLinks.set(fingerprint, entry);
      if (preparedLinks.size > 20) preparedLinks.delete(preparedLinks.keys().next().value!);
    }
    const current = ++operation.current;
    const controller = new AbortController(); request.current = controller;
    setReady(null); setBusy("create"); setManualCopy(false); setMessage(""); lock.current = true;
    try {
      const result = await requestFriendLink({ requestKey: entry.key, prompt,
        items: choices.map(({ kind, cardId, ticket }) => ({ kind, cardId, ticket })) }, controller.signal);
      if (operation.current !== current) return;
      entry.link = result; setReady({ fingerprint, link: result }); setExpired(false);
    } catch (error) {
      if (operation.current !== current) return;
      if (error instanceof FriendLinkRequestError) {
        if (error.expired || (error.status === 410 && !error.unavailableItems.length)) {
          // A replay of a link ended server-side (for example by the owner in
          // settings) may still look fresh by its local expiry timestamp.
          preparedLinks.delete(fingerprint); setExpired(true);
        }
        setUnavailable(error.unavailableItems);
        setMessage(error.unavailableItems.length ? "지금 공유할 수 없는 후보를 빼고 다시 시도해 주세요." : error.message);
      } else setMessage("연결을 확인한 뒤 다시 시도해 주세요.");
    } finally {
      if (operation.current === current) { request.current = null; lock.current = false; setBusy(null); }
    }
  }
  async function send(copy = false) {
    if (lock.current || !link) return;
    if (!isFriendLinkCurrent(link)) { setReady(null); setManualCopy(false); setExpired(true); setMessage(EXPIRED_NOTICE); return; }
    lock.current = true; setBusy("send"); setMessage("");
    const current = ++operation.current;
    const url = `${window.location.origin}${link.path}`;
    try {
      // Direct click -> native share preserves iOS/Android user activation.
      if (!copy && navigator.share) {
        await navigator.share({ title: "친구가 추천한 짐툴 프로필", text: FRIEND_PROMPTS[prompt], url });
        if (operation.current === current) setMessage("전송 여부는 공유한 앱에서 확인해 주세요.");
      } else {
        await navigator.clipboard.writeText(url);
        if (operation.current === current) setMessage("링크를 복사했어요. 친구에게 보내 주세요.");
      }
    } catch (error) {
      if (operation.current !== current) return;
      if (error instanceof DOMException && error.name === "AbortError") setMessage("공유를 취소했어요. 다시 보낼 수 있어요.");
      else { setManualCopy(true); setMessage("아래 링크를 길게 눌러 복사해 주세요."); }
    } finally { if (operation.current === current) { lock.current = false; setBusy(null); } }
  }
  if (!choice && !choices.length && !opened) return null;
  const smallButton = "inline-flex min-h-8 items-center rounded-lg px-2 text-xs text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900";
  return <>
    {choice ? <span className="inline-flex max-w-full flex-wrap items-center justify-end gap-1 text-left">
      <button type="button" className={smallButton} aria-haspopup="dialog" onClick={open}>친구에게 추천</button>
      <button type="button" aria-pressed={added} className={`${smallButton}${added ? " bg-rose-50 text-rose-700" : ""}`} onClick={toggle}>{added ? "추천에 담음" : "추천에 담기"}</button>
      {trayMessage ? <span role="status" className="basis-full text-xs text-neutral-600">{trayMessage}</span> : null}
    </span>
      : choices.length ? <div className="mb-3 flex justify-end"><button type="button" onClick={open}
        aria-label={`친구에게 추천할 담은 후보 ${choices.length}명 보기`} aria-haspopup="dialog"
        className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-600 hover:border-neutral-300 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900">
        담은 후보 <span className="font-semibold tabular-nums text-rose-600">{choices.length}<span className="font-normal text-neutral-400">/3</span></span>
      </button></div> : null}
    <dialog ref={dialog} aria-label="친구에게 추천" onCancel={event => { event.preventDefault(); close(); }}
      className="mx-auto mb-2 mt-auto max-h-[85dvh] w-[calc(100%-16px)] max-w-sm overflow-y-auto overscroll-contain rounded-2xl border border-neutral-200 bg-white p-4 text-neutral-900 shadow-xl backdrop:bg-black/40 sm:my-auto sm:p-5">
      <div className="flex items-center justify-between gap-3"><h2 className="text-base font-semibold">친구에게 추천</h2><button className="px-2 py-2 text-xs text-neutral-500" type="button" onClick={close} aria-label="친구 추천 닫기">닫기</button></div>
      <ul aria-label="추천할 프로필" className="mt-2 flex flex-wrap gap-2">{choices.map(item => {
        const blocked = unavailable.some(candidate => sameItem(candidate, item));
        return <li key={itemKey(item)} className={`flex max-w-full items-center gap-1 rounded-lg pl-3 text-sm ${blocked ? "bg-rose-50 text-rose-800" : "bg-neutral-50"}`}><span className="truncate">{item.label}</span>{blocked ? <span className="shrink-0 text-xs">공유 불가</span> : null}<button type="button" className="shrink-0 px-2 py-2 text-xs text-neutral-600" aria-label={`${item.label} 빼기`} onClick={() => remove(item)}>×</button></li>;
      })}</ul>
      {!choices.length ? <p className="mt-3 text-sm text-neutral-500">{choice ? "추천할 후보가 없어요." : "담은 후보가 없어요."}</p> : null}
      <label className="mt-3 block text-xs text-neutral-500" htmlFor={promptId}>친구에게 한마디</label>
      <select id={promptId} value={prompt} onChange={e => { resetLink(); setPrompt(e.target.value as FriendPrompt); }} className="mt-1 w-full rounded-xl border border-neutral-200 bg-white px-3 py-2.5 text-sm">{Object.entries(FRIEND_PROMPTS).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select>
      <div className="mt-4 flex gap-2"><button className="rounded-xl border border-neutral-200 px-3 py-3 text-xs text-neutral-600 disabled:opacity-50" type="button" disabled={busy !== null || !link} onClick={() => void send(true)}>링크 복사</button><button className="flex-1 rounded-xl bg-neutral-900 px-3 py-3 text-sm font-semibold text-white disabled:opacity-50" type="button" disabled={busy !== null || !choices.length || unavailable.length > 0} onClick={() => { if (link) void send(); else void makeLink(); }}>{busy ? (busy === "send" ? "공유 중…" : "링크 만드는 중…") : link ? "친구에게 보내기" : expired ? "새 링크 만들기" : "공유 링크 만들기"}</button></div>
      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-neutral-500"><span>링크는 최대 24시간 동안 열려요</span>{!choice ? <button className="px-2 py-2" type="button" onClick={close}>후보 더 담기 · {choices.length}/3</button> : null}</div>
      {manualCopy && link ? <input readOnly value={`${window.location.origin}${link.path}`} aria-label="친구 추천 링크" onFocus={e => e.target.select()} className="mt-2 w-full rounded-lg border border-neutral-200 p-2 text-xs" /> : null}
      <p role="status" className={message ? "mt-2 text-xs leading-5 text-neutral-600" : "sr-only"}>{message}</p>
      <details className="mt-1 text-[11px] leading-5 text-neutral-400"><summary className="cursor-pointer py-1">공유 안내</summary><p>자세한 프로필은 가입·휴대폰 인증 후 볼 수 있어요. 링크는 다른 사람에게 전달될 수 있어요.</p><p>링크 생성 기록은 관리자에게 표시돼요. 친구의 가입·신청 여부는 공유한 회원에게 알리지 않아요.</p></details>
    </dialog>
  </>;
}
