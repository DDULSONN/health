"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BASE, MANAGE, nicknameError, scenes } from "@/lib/friend-style";
import { call, managementKey, QuizError, remember, saved } from "./client";
import s from "../LoveTest.module.css";
import f from "./Friend.module.css";

type Invite = { id: string; name: string | null };
function subscribeStorage(refresh: () => void) {
  window.addEventListener("storage", refresh);
  return () => window.removeEventListener("storage", refresh);
}
export default function FriendQuiz({ invite }: { invite?: Invite }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(Boolean(invite?.name));
  const [error, setError] = useState("");
  const [end, setEnd] = useState(invite && !invite.name ? "초대가 끝났거나 링크가 올바르지 않아요." : "");
  const [done, setDone] = useState(false);
  const [nonce, setNonce] = useState("");
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const previous = useSyncExternalStore<boolean | null>(subscribeStorage, () => !!saved(), () => null);
  const ready = previous !== null;
  const initiated = useRef(false);
  const owner = useRef("");
  const heading = useRef<HTMLHeadingElement>(null);
  const scene = scenes[step];
  const last = step === scenes.length - 1;

  function problem(e: unknown) {
    const issue = e instanceof QuizError ? e : new QuizError("offline");
    if (["closed","duplicate","full","self"].includes(issue.code)) setEnd(issue.message);
    else {
      if (["nickname", "challenge"].includes(issue.code)) {
        setNonce("");
        setStep(0);
      }
      setError(issue.message);
    }
  }

  useEffect(() => {
    if (initiated.current) return;
    initiated.current = true;
    if (invite?.name) {
      void call("visit", { id: invite.id }).catch(problem).finally(() => setBusy(false));
    }
  }, [invite]);
  useEffect(() => {
    if (nonce || end || done) heading.current?.focus();
  }, [step, nonce, end, done]);

  async function submit() {
    if (busy) return;
    const reason = !invite && nicknameError(name);
    if (reason) { setError(reason); return; }
    setBusy(true);
    setError("");
    try {
      if (!nonce) {
        const session = await call<{nonce:string}>("start", { id: invite?.id });
        setNonce(session.nonce);
        owner.current = invite ? "" : managementKey();
      } else if (invite) {
        await call("vote", { id: invite.id, nonce, answers });
        setDone(true);
      } else {
        const key = owner.current;
        await call("create", { name, nonce, key, answers });
        window.location.assign(remember(key, true) ? MANAGE : MANAGE + "#" + key);
        return;
      }
    } catch (e) { problem(e); }
    setBusy(false);
  }
  const cat = <Image className={f.cat} src="/mascot/jimnyang-guide-v2.webp" alt="손을 흔드는 짐냥이" width={148} height={162} priority />;
  return <main className={s.page}><div className={s.inner}>
    {done || end ? <>
      <div className={s.poster}>
        <p className={s.label}>친구가 보는 내 연애 스타일</p>
        {cat}
        <h1 tabIndex={-1} ref={heading}>{done ? "익명으로 답을 보냈어!" : end}</h1>
        <p className={s.quote}>{done ? "그럼 친구들은 나를 어떻게 볼까?" : "내 연애 스타일도 물어볼까?"}</p>
      </div>
      <Link className={s.primary + " " + f.link} href={BASE}>나도 내 테스트 만들기</Link>
      <Link className={f.sub} href="/community/dating/cards?tab=one_on_one">짐툴 소개팅 둘러보기 →</Link>
    </> : !nonce ? <>
      <section className={s.poster}>
        <p className={s.label}>{invite ? "친구가 보낸 익명 테스트" : "짐냥이 연애 테스트"}</p>
        <h1>{invite ? <>{invite.name},<br />연애하면 어떨까?</> : <>친구가 보는<br />내 연애 스타일</>}</h1>
        <div className={f.scene}>
          <span>완전 철벽?</span>{cat}<span>의외로 직진!</span>
        </div>
        {invite ? <p>친구에게 어울리는 답을 골라 줘.<br />이름 없이 응답 통계만 전달돼.</p> :
          <p>내가 아는 나랑 친구가 보는 나,<br />여섯 가지 상황에서 얼마나 닮았을까?</p>}
      </section>
      <form onSubmit={e => { e.preventDefault(); void submit(); }}>
        {!invite && <label className={f.label}>친구가 알아볼 별명
          <input value={name} readOnly={!ready || busy} maxLength={12} autoComplete="off" placeholder="예: 헬스장막내" onChange={e => { setName(e.target.value); setError(""); }} />
          <span>초대 링크와 미리보기에 보여요. 실명·연락처는 빼 주세요.</span>
        </label>}
        <button className={s.primary} disabled={busy || !ready}>{busy ? "확인 중…" : invite ? "익명으로 답하기" : "내 연애 스타일 고르기"}</button>
        <p className={s.small}>로그인 없이 무료 · 6문항 · {invite ? "한 브라우저에서 한 번" : "12가지 짐냥이"}</p>
        {invite && <p className={s.small}>응답이 적을 땐 선택을 짐작할 수도 있어요.</p>}
      </form>
    </> : <section className={s.question}>
      <div className={f.step}>
        <button className={s.back} disabled={busy} onClick={() => { if (step) setStep(step - 1); else setNonce(""); setError(""); }}>← 이전</button>
        <b>{step + 1} / {scenes.length}</b>
      </div>
      <progress value={step + 1} max={scenes.length} aria-label="진행 단계" />
      <p className={s.label}>{invite ? invite.name + "의 " : "나의 "}{scene.topic}</p>
      <h1 tabIndex={-1} ref={heading}>{invite ? scene.them : scene.me}</h1>
      {scene.options.map((option, i) => <button className={s.choice + " " + f.answer} key={option} disabled={busy}
        aria-pressed={answers[step] === i} onClick={() => {
          const updated = [...answers];
          updated[step] = i;
          setAnswers(updated);
          if (!last) setStep(step + 1);
        }}><span>{String.fromCharCode(65 + i)}</span>{option}</button>)}
      {last && <button disabled={busy || answers[step] === undefined} className={s.primary} onClick={submit}>
        {busy ? "저장 중…" : invite ? "이대로 익명 제출" : "내 결과 보고 초대 링크 만들기"}
      </button>}
      <p className={s.small}>{invite ? "이름이나 계정 정보는 친구에게 보내지 않아요." : "테스트 결과는 소개팅 프로필에 올라가지 않아요."}</p>
    </section>}
    {error && <p role="alert" className={f.error}>{error}</p>}
    {previous && !nonce && <button className={f.sub} onClick={() => {
      const key = saved();
      if (key) window.location.assign(MANAGE + "#" + key);
    }}>이 기기에 저장한 내 결과 보기 →</button>}
  </div></main>;
}
