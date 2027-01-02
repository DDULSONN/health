"use client";
import { useState } from "react";

type Props = { checked: boolean; disabled: boolean; onChange: (value: boolean) => void };

export default function SignupMeasurementChoice({ checked, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  return <div className="border-t border-neutral-200">
    <div className="flex items-center gap-1">
      <label className="flex min-h-11 flex-1 cursor-pointer items-center gap-2 text-xs text-neutral-700">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-rose-600" checked={checked}
          disabled={disabled} onChange={event => onChange(event.currentTarget.checked)}
          aria-describedby="signup-measurement-hint" autoComplete="off" />
        <span>[선택] 광고 효과 측정 동의</span>
      </label>
      <button type="button" className="min-h-11 min-w-11 text-xs font-semibold text-neutral-600 underline underline-offset-4"
        aria-expanded={open} aria-controls="signup-measurement-detail" onClick={() => setOpen(v => !v)}>
        {open ? "접기" : "보기"}
      </button>
    </div>
    <span className="sr-only" id="signup-measurement-hint">선택하지 않아도 가입할 수 있습니다.</span>
    <div id="signup-measurement-detail" hidden={!open} className="break-keep pb-2 text-xs leading-5 text-neutral-600">
      <p>동의하지 않아도 가입과 프로필 작성에 불이익이 없어요. 이메일 수신과 별개로 선택할 수 있어요.</p>
      <p className="mt-1">짐툴이 광고 효과를 분석하기 위해 회원 식별번호, 동의·가입 인증 시각과 첫 프로필 등록 여부를 이용해요. 인증 후 7일간 집계하며, 프로필 내용은 수집하지 않아요.</p>
      <p className="mt-1">동의 확인용 쿠키는 최대 24시간 유지돼요. 측정 기록은 7일 경과 후 정리 시 삭제해요. 내 정보 설정에서 철회하면 집계에서 제외하고 측정 기록을 삭제해요. 이 항목으로 광고사에 정보를 보내지 않아요.</p>
    </div>
  </div>;
}
