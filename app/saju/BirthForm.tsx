"use client";

import { useState } from "react";
import { MIN_DATING_BIRTH_YEAR } from "@/lib/dating-age";
import type { SajuCalendar, SajuEntry } from "@/lib/saju/types";
import css from "./saju.module.css";

const fields = [["year", "년", 4], ["month", "월", 2], ["day", "일", 2]] as const;

export default function BirthForm({ submit, busy, maxYear }: {
  submit: (entry: SajuEntry) => void; busy: boolean; maxYear: number;
}) {
  const [calendar, setCalendar] = useState<SajuCalendar>("solar");
  const [unknown, setUnknown] = useState(false);
  return (
    <form className={css.form} autoComplete="off" onSubmit={e => {
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      const date = fields.map(([key,,len]) => String(values.get(key)).padStart(len, "0")).join("-");
      submit({ calendar, date, time: unknown ? null : String(values.get("time")) });
    }}>
      <fieldset disabled={busy}>
        <legend>생년월일</legend>
        <div className={css.switches}>
          {(["solar","lunar","leap"] as const).map((key,i) => (
            <label key={key}>
              <input type="radio" name="calendar" value={key} checked={calendar === key} onChange={() => setCalendar(key)} />
              <span>{["양력","음력 평달","음력 윤달"][i]}</span>
            </label>
          ))}
        </div>
        <div className={css.date}>
          {fields.map(([key, unit, len], i) => (
            <label key={key}>
              <input aria-label={"태어난 " + unit} name={key} type="text" inputMode="numeric" pattern={i === 0 ? "[0-9]{4}" : "[0-9]{1,2}"} maxLength={len} placeholder={["1995","09","25"][i]} required />
              {unit}
            </label>
          ))}
        </div>
        <p className={css.hint}>국내 출생 · 양력 {MIN_DATING_BIRTH_YEAR}~{maxYear}년생</p>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>태어난 시간</legend>
        <div className={css.time}>
          <input aria-label="태어난 시간" type="time" name="time" required={!unknown} disabled={unknown} />
          <label><input type="checkbox" checked={unknown} onChange={e => setUnknown(e.target.checked)} /> 시간 모름</label>
        </div>
        {unknown ? <p className={css.hint}>태어난 시간은 추측하지 않고 연·월·일로만 풀어요.</p> : null}
      </fieldset>
      <label className={css.consent}>
        <input type="checkbox" required disabled={busy} />
        입력 정보를 확인했으며 결제 즉시 풀이를 받는 데 동의해요.
      </label>
      <button disabled={busy} className={css.cta} type="submit">{busy ? "구매 내역 확인 중…" : "1,000원 결제하고 풀이 보기"}</button>
      <p className={css.note}>같은 생년월일과 시간으로 구매했다면<br />다시 결제하지 않고 열어 볼 수 있어요.</p>
      <p className={css.note}><a href="/privacy" target="_blank" rel="noopener noreferrer">입력 정보 처리 안내</a> · <a href="/refund" target="_blank" rel="noopener noreferrer">환불·취소 안내</a></p>
    </form>
  );
}
