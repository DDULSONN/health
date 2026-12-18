"use client";

import { useState } from "react";
import Image from "next/image";
import type { MonthReading } from "@/lib/saju/types";
import css from "./saju.module.css";

const signNotes: Record<string, string> = {
  육합: "일지와 달의 지지가 한 쌍을 이루는 육합이에요. 둘이 함께할 일을 정하고 서로의 반응을 살펴보세요.",
  도화: "일지를 기준으로 도화에 해당해요. 내 취향과 매력을 자연스럽게 드러내는 기회로 읽어 보세요.",
  충: "일지와 달의 지지가 마주 보는 충이에요. 이별의 예고가 아니라 서로의 속도와 계획을 조율해 보라는 뜻으로 읽어요.",
  "같은 지지": "일지의 글자가 돌아오는 달이에요. 익숙한 연애 습관을 그대로 이어 가도 괜찮을지 돌아보세요.",
};
const flagLabels: Record<string, string> = { 육합: "함께하기", 도화: "매력 표현", 충: "속도 조율", "같은 지지": "돌아보기" };
const stages = ["솔로·썸", "연애 중", "결혼 준비"];

function label(month: MonthReading) {
  return Number(month.from.slice(5, 7)) + "월";
}

function dateStamp(stamp: string) {
  return stamp.slice(0, 4) + "." + stamp.slice(5, 7) + "." + stamp.slice(8);
}

export default function MonthGuide({ months }: { months: MonthReading[] }) {
  const [index, setIndex] = useState(0);
  const [stage, setStage] = useState(0);
  const current = months[index];
  return (
    <section id="months" className={css.calendar} aria-label="월별 연애운">
      <h2>열두 달의 연애운</h2>
      <p className={css.hint}>풀이를 만든 달부터 절기 기준으로 나눴어요. 궁금한 달과 지금 두 사람의 사이를 골라 보세요.</p>
      <div className={css.tiles} role="group" aria-label="절기 달 선택">
        {months.map((m, i) => {
          const year = m.from.slice(0, 4);
          const displayYear = i === 0 || m.from.slice(5, 7) === "01";
          return (
            <button key={m.from} type="button" aria-pressed={index === i}
              aria-label={year + "년 " + label(m) + " " + m.term + " " + m.signs.join(" ")}
              data-special={m.signs.length > 0 || undefined} onClick={() => setIndex(i)}>
              <b>{displayYear ? year.slice(2) + "년 " : ""}{label(m)}</b>
              <span>{m.signs.length ? flagLabels[m.signs[0]] : m.term}</span>
            </button>
          );
        })}
      </div>
      <div className={css.detail}>
        <div aria-live="polite" aria-atomic="true">
          <p className={css.label}>{current.from.slice(0, 4)}년 {label(current)} · {current.term} · {current.pair}월 · {current.relation}</p>
          <h3>{current.topic}</h3>
          <p>{current.text}</p>
          {current.signs.map(sign => <p key={sign} className={css.hint}>{signNotes[sign]}</p>)}
        </div>
        <div role="group" aria-label="관계 단계별 조언" className={css.stages}>
          {stages.map((name, i) => <button type="button" aria-pressed={stage === i} key={name} onClick={() => setStage(i)}>{name}</button>)}
        </div>
        <p aria-live="polite">{current.actions[stage]}</p>
        <div className={css.jimnyang}>
          <Image src="/mascot/love-fortune-cat.png" width={50} height={50} alt="" />
          <div>
            <span>짐냥이가 건네는 한마디</span>
            <blockquote>“{current.line}”</blockquote>
          </div>
        </div>
        <details className={css.period}>
          <summary>이 달의 시작과 끝 · 한국 표준시</summary>
          <p>{dateStamp(current.from)}부터<br/>{dateStamp(current.until)} 직전까지예요.</p>
          <p>양력 1일이 아니라 절기가 드는 시각에 달이 바뀌어요. 내 일간과 달의 천간 사이의 십성으로 주제를 잡고, 일지와 달의 지지도 함께 살폈어요.</p>
        </details>
      </div>
    </section>
  );
}
