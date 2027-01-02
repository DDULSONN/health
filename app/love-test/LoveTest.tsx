"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { compareTypes, questions, resultPath, scoreQuiz, typeForId, type Choice, type RomanceType } from "@/lib/love-test";
import styles from "./LoveTest.module.css";

import RunningHeart from "@/components/RunningHeart";
import { sajuVisible } from "@/lib/saju/visibility";

function Share({ result }: { result: RomanceType }) {
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState("");
  async function send() {
    const url = new URL(resultPath(result), window.location.origin).href;
    if (navigator.share) {
      try {
        await navigator.share({ title: "운동 연애 성향 테스트", text: `내 연애 스타일은 ‘${result.name}’! 우리 둘은 얼마나 비슷할까?`, url });
        setNotice("");
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setNotice("결과 링크를 복사했어요. 친구에게 붙여 넣어 주세요.");
    } catch {
      setManual(url);
      setNotice("아래 링크를 길게 눌러 복사해 주세요.");
    }
  }
  return (
    <>
      <button type="button" className={styles.primary} onClick={send}>친구와 결과 비교하기</button>
      <p className={styles.small} role="status">{notice || "유형만 공유돼요. 내가 고른 답은 보이지 않아요."}</p>
      {manual && <input aria-label="결과 공유 링크" className="mt-2 w-full rounded-xl border p-3" readOnly value={manual} onFocus={event => event.target.select()} />}
    </>
  );
}

function Comparison({ result, friend }: { result: RomanceType; friend: RomanceType }) {
  const { common, tip } = compareTypes(result, friend);
  return (
    <section className={styles.block}>
      <span className={styles.label}>친구와 비교</span>
      <h2 className="mt-1 text-lg font-bold">친구의 유형은 ‘{friend.name}’</h2>
      {common.length > 0 && <p className="mt-2 font-semibold">닮은 점: {common.join(" · ")}</p>}
      <p className="mt-2">{tip}</p>
    </section>
  );
}

function Result({ result, shared, friend, start }: {
  result: RomanceType; shared: boolean; friend?: RomanceType; start: () => void;
}) {
  return (
    <>
      <article className={styles.poster}>
        <p className={styles.label}>{shared ? "친구의 연애 스타일" : "내 연애 스타일"}</p>
        <RunningHeart compact />
        <h1 tabIndex={-1}>{result.name}</h1>
        <p className={styles.quote}>“{result.quote}”</p>
        <ul className={styles.traits}>
          {result.traits.map(trait => <li key={trait}>{trait}</li>)}
        </ul>
      </article>
      {shared ? (
        <>
          <button type="button" className={styles.primary} onClick={start}>나도 해보기</button>
          <p className={styles.small}>무료 · 12문항 · 친구와 비교까지</p>
        </>
      ) : <Share result={result} />}
      {!shared && friend && <Comparison result={result} friend={friend} />}
      <dl className={styles.block}>
        <dt>연애할 때 내 매력</dt><dd>{result.strength}</dd>
        <dt>놓치기 쉬운 한 가지</dt><dd>{result.caution}</dd>
        <dt>이런 데이트 어때요?</dt><dd>{result.date}</dd>
      </dl>
      <p className={styles.small}>표현, 약속, 함께하는 시간, 데이트에 관한 답을 각각 세 개씩 모아 본 재미용 테스트예요.</p>
      <div className="mt-5 grid gap-2">
        <Link className={styles.next} prefetch={false} href="/community/dating/cards?tab=one_on_one">1:1 소개팅 둘러보기 <span aria-hidden="true">→</span></Link>
        <Link className={styles.next} prefetch={false} href="/love-test/friends">
          친구가 보는 내 연애 스타일 <span>물어보기 →</span>
        </Link>
        {sajuVisible ? <Link className={styles.next} prefetch={false} href="/saju">
          <div>나는 누구와 오래갈까?<small className="block font-normal">연애·결혼 사주 · 1회 1,000원</small></div>
          <span aria-hidden="true">→</span>
        </Link> : null}
      </div>
      {!shared && <button className={styles.back} type="button" onClick={start}>다시 해보기</button>}
    </>
  );
}

export default function LoveTest({ sharedTypeId }: { sharedTypeId?: string }) {
  const friend = typeForId(sharedTypeId);
  const [step, setStep] = useState(-1);
  const [answers, setAnswers] = useState<Choice[]>([]);
  const main = useRef<HTMLElement>(null);
  const question = questions[step];
  const result = step === questions.length ? scoreQuiz(answers) : step === -1 ? friend : undefined;
  const move = (to: number) => {
    setStep(to);
    requestAnimationFrame(() => {
      main.current?.querySelector("h1")?.focus({ preventScroll: true });
      main.current?.scrollIntoView({ block: "start", behavior: "instant" });
    });
  };
  const start = () => {
    setAnswers([]);
    move(0);
  };
  function choose(choice: Choice) {
    setAnswers([...answers.slice(0, step), choice]);
    move(step + 1);
  }
  return (
    <main className={styles.page} ref={main}>
      <div className={styles.inner}>
        {result ? (
          <Result result={result} shared={step === -1} friend={friend} start={start} />
        ) : question ? (
          <div key={step} className={styles.question}>
            <button type="button" className={styles.back} onClick={() => move(step - 1)}>← {step ? "이전 문항" : "돌아가기"}</button>
            <progress aria-label="문항 진행도" max={questions.length} value={step + 1} />
            <p className={styles.label}><span className="tabular-nums">{step + 1} / {questions.length}</span> · {question.scene}</p>
            <h1 tabIndex={-1}>{question.text}</h1>
            {question.answers.map((answer, i) => (
              <button key={answer} type="button" className={styles.choice} aria-pressed={answers[step] === i} onClick={() => choose(i === 0 ? 0 : 1)}>
                <span aria-hidden="true">{i === 0 ? "A" : "B"}</span>{answer}
              </button>
            ))}
            <p className={styles.small}>평소 내 모습에 더 가까운 쪽을 골라 주세요.</p>
          </div>
        ) : (
          <>
            <div className={styles.poster}>
              <p className={styles.label}>운동하는 사람 연애 성향 테스트</p>
              <h1 tabIndex={-1}>운동은 각자,<br />연애는 같이?</h1>
              <RunningHeart />
              <p className="mt-4">같이 뛰다가 설렐지, 끝나고 밥 먹다 설렐지.<br />내가 연애할 때 어떤 사람인지 알아봐요.</p>
            </div>
            <button className={styles.primary} type="button" onClick={start}>내 연애 스타일 알아보기</button>
            <p className={styles.small}>로그인 없이 무료 · 12문항 · 16가지 유형</p>
            <Link className={styles.back} style={{ display: "inline-block" }} href="/love-test/friends">
              친구가 보는 내 연애 스타일도 궁금하다면 →
            </Link>
          </>
        )}
      </div>
    </main>
  );
}
