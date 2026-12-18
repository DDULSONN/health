import { elements, type Reading, type SajuPreview, type SajuReport } from "@/lib/saju/types";
import css from "./saju.module.css";
import MonthGuide from "./MonthGuide";

function Overview({ data }: { data: SajuPreview }) {
  return (
    <>
      <section className={css.opening}>
        <span className={css.label}>
          {data.pillars[1] ? data.pillars[1].name + "일주 (" + data.pillars[1].hanja + ")" : data.symbol}
        </span>
        <h1>{data.headline}</h1>
        <p>{data.intro}</p>
      </section>
      <section className={css.chart} aria-label="사주 원국과 오행">
        <details>
          <summary>내 사주 원국과 오행 <span aria-hidden="true">＋</span></summary>
          <p className={css.hint}>태어난 날의 두 글자인 일주를 중심으로 읽어요. 아래 숫자는 각 오행의 글자 수예요.</p>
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
        </details>
      </section>
    </>
  );
}

function Chapter({ reading, mark, id }: { reading: Reading; mark?: string; id: string }) {
  return (
    <section className={css.chapter} id={id}>
      <h3>{mark ? <span aria-hidden="true">{mark}</span> : null}{reading.title}</h3>
      {reading.paragraphs.map(p => <p key={p}>{p}</p>)}
      {reading.prompt ? <blockquote>“{reading.prompt}”</blockquote> : null}
      <p className={css.basis}>{reading.basis}</p>
    </section>
  );
}

export function Report({ data, children }: { data: SajuReport; children?: React.ReactNode }) {
  return (
    <article>
      <Overview data={data} />
      <nav className={css.jump} data-expanded={data.version === 2 || undefined} aria-label="사주 풀이 바로가기">
        {data.version === 2 ? <a href="#affinity">끌림과 편안함</a> : null}
        {data.chapters.length ? <a href="#chapter-1">연애</a> : null}
        {data.chapters[3] ? <a href="#chapter-4">갈등</a> : null}
        {data.chapters[4] ? <a href="#chapter-5">결혼</a> : null}
        {data.version === 2 ? <a href="#months">월별 연애운</a> : null}
        {data.years.length ? <a href="#years">3년 흐름</a> : null}
      </nav>
      {data.version === 2 ? (
        <section className={css.affinity} id="affinity">
          <h2>끌리는 사람, 편안한 사람</h2>
          <dl>
            <dt>처음 마음이 가는 순간</dt>
            <dd>{data.affinity.spark}</dd>
            <dt>가까워질수록 중요한 것</dt>
            <dd>{data.affinity.steady}</dd>
          </dl>
          <h3>자꾸 같은 곳에서 엇갈린다면</h3>
          <p>{data.affinity.pattern}</p>
          <blockquote>{data.affinity.practice}</blockquote>
          <p className={css.basis}>{data.affinity.basis}</p>
        </section>
      ) : null}
      {children}
      <h2 className={css.groupTitle}>연애에서 결혼까지</h2>
      {data.chapters.map((c, i) => <Chapter key={c.title} id={"chapter-" + (i+1)} reading={c} mark={"0" + (i+1)} />)}
      {data.version === 2 ? <MonthGuide months={data.months} /> : null}
      {data.years.length ? <h2 className={css.groupTitle} id="years">세 해에 걸쳐 나눌 이야기</h2> : null}
      {data.years.map((c, i) => <Chapter key={c.title} id={"year-" + i} reading={c} />)}
      <a className={css.back} href="#reading">맨 위로 ↑</a>
    </article>
  );
}
