import { elements, type Reading, type SajuPreview, type SajuReport } from "@/lib/saju/types";
import css from "./saju.module.css";
import MonthGuide from "./MonthGuide";

export function Overview({ data }: { data: SajuPreview }) {
  return (
    <>
      <section className={css.opening}>
        <span className={css.label}>{data.symbol}</span>
        <h1>{data.headline}</h1>
        <p>{data.intro}</p>
      </section>
      <section className={css.panel} aria-label="사주 원국과 오행">
        <div className={css.grid}>
          {data.pillars.map((pillar, i) => (
            <div key={i} className={i === 1 ? css.today : undefined}>
              <small>{["시주","일주","월주","연주"][i]}</small>
              {pillar ? <>
                <strong data-element={pillar.top}>{pillar.hanja[0]}</strong>
                <strong data-element={pillar.bottom}>{pillar.hanja[1]}</strong>
                <b>{pillar.name}</b><small>{pillar.relation}</small>
              </> : <><strong>–</strong><strong>–</strong><b>미정</b><small>제외</small></>}
            </div>
          ))}
        </div>
        <ul className={css.meter}>
          {elements.map(e => <li key={e} data-element={e}><i />{e} {data.counts[e]}</li>)}
        </ul>
        {data.notes.map(note => <p className={css.hint} key={note}>{note}</p>)}
      </section>
    </>
  );
}

function Chapter({ reading, mark, id }: { reading: Reading; mark?: string; id: string }) {
  return (
    <section className={css.chapter} id={id}>
      <div className={css.label}>{mark ? mark + "　" : null}{reading.basis}</div>
      <h3>{reading.title}</h3>
      {reading.paragraphs.map(p => <p key={p}>{p}</p>)}
      {reading.prompt ? <blockquote>“{reading.prompt}”</blockquote> : null}
    </section>
  );
}

export function Report({ data }: { data: SajuReport }) {
  return (
    <article>
      <Overview data={data} />
      <nav className={css.jump} data-expanded={data.version === 2 || undefined} aria-label="사주 풀이 바로가기">
        {data.version === 2 ? <a href="#affinity">끌림과 편안함</a> : null}
        <a href="#chapter-1">연애</a>
        <a href="#chapter-4">갈등</a>
        <a href="#chapter-5">결혼</a>
        {data.version === 2 ? <a href="#months">월별 연애운</a> : null}
        <a href="#years">3년 흐름</a>
      </nav>
      {data.version === 2 ? (
        <section className={css.affinity} id="affinity">
          <h2>처음 끌리는 사람과 오래 편한 사람</h2>
          <dl>
            <dt>첫눈에 마음이 가는 순간</dt>
            <dd>{data.affinity.spark}</dd>
            <dt>가까워질수록 중요한 것</dt>
            <dd>{data.affinity.steady}</dd>
          </dl>
          <h3>반복하기 쉬운 연애 패턴</h3>
          <p>{data.affinity.pattern}</p>
          <blockquote>{data.affinity.practice}</blockquote>
          <p className={css.hint}>{data.affinity.basis}</p>
        </section>
      ) : null}
      <h2 className={css.groupTitle}>연애에서 결혼까지</h2>
      {data.chapters.map((c, i) => <Chapter key={c.title} id={"chapter-" + (i+1)} reading={c} mark={"0" + (i+1)} />)}
      {data.version === 2 ? <MonthGuide months={data.months} /> : null}
      <h2 className={css.groupTitle} id="years">세 해의 관계 키워드</h2>
      <p className={css.hint}>풀이를 만든 시점의 해부터 3년간, 해마다 바뀌는 간지와 일주의 관계를 대화 주제로 풀었어요.</p>
      {data.years.map((c, i) => <Chapter key={c.title} id={"year-" + i} reading={c} />)}
      <a className={css.back} href="#reading">맨 위로 ↑</a>
    </article>
  );
}
