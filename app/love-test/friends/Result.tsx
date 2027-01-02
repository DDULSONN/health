"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { BASE, MANAGE, portraits, scenes, type StyleResult, validKey } from "@/lib/friend-style";
import { call, QuizError, remember, saved } from "./client";
import InviteShare from "./InviteShare";
import s from "../LoveTest.module.css";
import f from "./Friend.module.css";

function Comparison({ result }: { result: StyleResult }) {
  const { own, leaders, stats, count, top, same, percent, answers } = result;
  return <section className={s.block + " " + f.comparison}>
    <h2>내가 생각하는 나</h2>
    <p>{portraits[own].name}</p>
    <h2>친구들이 생각하는 나 · {count}명</h2>
    {!count ? <p>{result.stopped ? "받은 답이 없어요." : "첫 답이 오면 유형과 일치율이 여기에 보여요."}</p> : <>
      {leaders.length > 1 && <p>공동 1위 · 각 {top}명</p>}
      {leaders.map(i => <div key={i} className={f.friend}>
        <Image src={portraits[i].cat} alt="" width={60} height={68} />
        <div><strong>{portraits[i].name}</strong><p>{portraits[i].line}</p></div>
      </div>)}
      <p className={f.match}>답변 일치율 <b>{percent}%</b></p>
      <p>친구들의 선택 {count * scenes.length}개 중 {same}개가 내 답과 같아요.</p>
      <details>
        <summary>질문별 응답 보기</summary>
        {scenes.map((scene, i) => <div key={scene.topic} className={f.chart}>
          <h3>{i+1}. {scene.me}</h3>
          {scene.options.map((option, j) => <div key={option} className={answers[i] === j ? f.mine : ""}>
            <span>{answers[i] === j && <em>내 답</em>}{option}</span>
            <b>{stats[i][j]}명</b>
            <meter aria-label={option} value={stats[i][j]} min={0} max={count} />
          </div>)}
        </div>)}
      </details>
    </>}
  </section>;
}

export default function Result() {
  const router = useRouter();
  const [key, setKey] = useState("");
  const [result, setResult] = useState<StyleResult | null>(null);
  const [status, setStatus] = useState("");
  const [backup, setBackup] = useState("");
  const [stored, setStored] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const initialized = useRef(false);
  const read = useCallback(async (secret: string, manual = false) => {
    setBusy(true);
    setStatus("");
    try {
      setResult(await call<StyleResult>("manage", { key: secret }));
      setStored(saved() === secret);
      if (manual) setStatus("최신 응답을 확인했어요.");
    } catch (e) {
      if (e instanceof QuizError && e.code === "missing") {
        setResult(null);
        if (saved() === secret) remember("");
        if (saved(true) === secret) remember("", true);
      }
      setStatus(e instanceof Error ? e.message : "결과를 불러오지 못했어요.");
    } finally { setBusy(false); }
  }, []);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const token = window.location.hash.slice(1);
    if (token) router.replace(MANAGE, { scroll: false });
    const secret = token || saved(true);
    if (!validKey(secret)) { setStatus("나만의 관리 링크로 접속해 주세요."); return; }
    remember(secret, true);
    setKey(secret);
    void read(secret);
  }, [read, router]);

  async function update(action: "stop" | "delete") {
    if (!window.confirm(action === "stop" ? "친구 링크를 영구히 닫을까요? 기존 결과는 남아요." : "내 결과와 친구 답변을 모두 삭제할까요? 복구할 수 없어요.")) return;
    setBusy(true);
    try {
      await call(action, { key });
      if (action === "stop") {
        setResult(prev => prev && { ...prev, stopped: true });
        setStatus("공유를 중단했어요.");
      } else {
        if (saved() === key) remember("");
        if (saved(true) === key) remember("", true);
        setKey(""); setBackup(""); setDeleted(true); setResult(null);
        setStatus("결과와 응답을 삭제했어요.");
      }
    } catch { setStatus("처리 여부를 확인하지 못했어요. 결과를 다시 확인해 주세요."); }
    finally { setBusy(false); }
  }

  async function copyOwner() {
    const url = window.location.origin + MANAGE + "#" + key;
    try {
      await navigator.clipboard.writeText(url);
      setStatus("관리 링크를 복사했어요. 나에게만 보내세요.");
    } catch { setBackup(url); }
  }

  const item = result && portraits[result.own];
  return <main className={s.page}><div className={s.inner}>
    {!item || !result ? <div className={s.poster}>
      <h1>{deleted ? "삭제 완료" : "나의 연애 스타일"}</h1>
      <p role="status">{status || "결과 확인 중…"}</p>
      {key && !busy && <button className={s.back} onClick={() => read(key)}>다시 확인</button>}
      {!busy && <Link className={f.sub} href={BASE}>테스트로 돌아가기 →</Link>}
    </div> : <>
      <section className={s.poster}>
        <p className={s.label}>{result.nickname}의 연애 스타일</p>
        <Image className={f.cat} alt="" src={item.cat} width={132} height={148} priority />
        <h1>{item.name}</h1>
        <p className={s.quote}>{item.line}</p>
      </section>
      {result.count > 0 && <Comparison result={result} />}
      {result.stopped ? <p className={f.error}>공유 중단 · 더 이상 응답을 받지 않아요.</p>
        : <InviteShare owner={key} result={result} />}
      <div className={f.keep}>
        <label><input type="checkbox" checked={stored} onChange={e => {
          const checked = e.target.checked;
          if (checked && saved() && !window.confirm("이전에 저장한 관리 링크를 바꿀까요? 이전 링크는 따로 보관해 주세요.")) return;
          if (remember(checked ? key : "")) setStored(checked);
          else setStatus("기기에 저장할 수 없어요. 관리 링크를 따로 보관해 주세요.");
        }} /> 이 기기에 내 결과 기억하기</label>
        <details><summary>나만의 관리 링크 보관하기</summary>
          <p>링크가 있으면 누구나 결과를 보고 삭제할 수 있어요. 친구에게 보내지 마세요. 탭을 닫기 전에 저장하지 않으면 다시 찾기 어려워요.</p>
          <button onClick={copyOwner} className={s.back}>비공개 관리 링크 복사</button>
          {backup && <input readOnly value={backup} onFocus={e => e.target.select()} aria-label="비공개 관리 링크" />}
        </details>
      </div>
      <p role="status" className={f.notice}>{status}</p>
      {!result.stopped && <button className={f.sub} disabled={busy} onClick={() => read(key, true)}>
        {busy ? "확인 중…" : "친구 응답 새로고침 ↻"}
      </button>}
      {!result.count && <Comparison result={result} />}
      <dl className={s.block}>
        <dt>연애할 때 나의 장점</dt>
        <dd className={f.tags}>{item.strengths.map(t => <span key={t}>{t}</span>)}</dd>
        <dt>나와 잘 맞는 사람</dt>
        <dd>{item.partner}</dd>
      </dl>
      <Link className={s.primary + " " + f.link} href="/community/dating/cards?tab=one_on_one" prefetch={false}>내 이상형 만나러 가기</Link>
      <p className={s.small}>결과는 소개팅 프로필에 자동 공개되지 않아요.</p>
      <Link className={f.sub} href="/signup?target=one_on_one" prefetch={false}>짐툴이 처음이라면 가입하고 1:1 시작하기 →</Link>
      <details className={f.keep}>
        <summary>공유 중단 및 결과 삭제</summary>
        <p>공유를 멈춰도 이미 저장한 이미지나 메신저 미리보기는 남을 수 있어요.</p>
        {!result.stopped && <button disabled={busy} className={s.back} onClick={() => update("stop")}>공유 중단</button>}
        <button disabled={busy} className={s.back} onClick={() => update("delete")}>결과 삭제</button>
      </details>
    </>}
  </div></main>;
}
