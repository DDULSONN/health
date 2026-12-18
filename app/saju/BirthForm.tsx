"use client";

import { useState } from "react";
import { MIN_DATING_BIRTH_YEAR } from "@/lib/dating-age";
import type { SajuCalendar, SajuEntry } from "@/lib/saju/types";
import css from "./saju.module.css";

const fields = [["year", "년", 4], ["month", "월", 2], ["day", "일", 2]] as const;

export default function BirthForm({ submit, busy, maxYear, initial, salesEnabled }: {
  salesEnabled: boolean;
  submit: (entry: SajuEntry) => void; busy: boolean; maxYear: number; initial?: SajuEntry;
}) {
  const [calendar, setCalendar] = useState<SajuCalendar>(initial?.calendar ?? "solar");
  const [unknown, setUnknown] = useState(initial?.time === null);
  const existing = initial?.date.split("-");
  return (
    <form className={css.panel} autoComplete="off" onSubmit={e => {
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
              <input aria-label={"태어난 " + unit} name={key} type="text" inputMode="numeric" pattern={i === 0 ? "[0-9]{4}" : "[0-9]{1,2}"} maxLength={len} placeholder={["1995","09","25"][i]} defaultValue={existing?.[i]} required />
              {unit}
            </label>
          ))}
        </div>
        <p className={css.hint}>양력 기준 {MIN_DATING_BIRTH_YEAR}~{maxYear}년생 · 국내 출생 기준</p>
      </fieldset>
      <fieldset disabled={busy}>
        <legend>태어난 시간</legend>
        <div className={css.time}>
          <input aria-label="태어난 시간" type="time" name="time" required={!unknown} disabled={unknown} defaultValue={initial?.time ?? ""} />
          <label><input type="checkbox" checked={unknown} onChange={e => setUnknown(e.target.checked)} /> 시간 모름</label>
        </div>
        {unknown ? <p className={css.hint}>시간에 해당하는 시주는 빼고 풀이해요.</p> : null}
      </fieldset>
      <button disabled={busy} className={css.cta} type="submit">{busy ? "사주를 계산하고 있어요…" : "내 사주 무료로 미리보기"}</button>
      {salesEnabled ? <p className={css.note}>내 전체 풀이 1회 1,000원 · 자동 결제 없음</p> : null}
      <p className={css.note}>미리보기 입력값은 저장하지 않아요.</p>
    </form>
  );
}
