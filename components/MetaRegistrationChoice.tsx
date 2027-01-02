"use client";

import { useState } from "react";
import MetaRegistrationNotice from "@/components/MetaRegistrationNotice";

type Props = { checked: boolean; disabled: boolean; onChange: (value: boolean) => void };

export default function MetaRegistrationChoice({ checked, disabled, onChange }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-neutral-200">
      <div className="flex items-center gap-1">
        <label className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs text-neutral-700">
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled}
            onChange={event => onChange(event.currentTarget.checked)}
            autoComplete="off"
            aria-describedby="meta-registration-hint"
            className="h-4 w-4 shrink-0 accent-rose-600"
          />
          <span className="break-keep">[선택] Meta 가입 전환 측정 동의</span>
        </label>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="meta-registration-detail"
          onClick={() => setOpen(value => !value)}
          className="min-h-11 min-w-11 shrink-0 text-xs font-semibold text-neutral-600 underline underline-offset-4"
        >
          {open ? "닫기" : "자세히"}
        </button>
      </div>
      <p id="meta-registration-hint" className="break-keep pb-1 text-[11px] leading-5 text-neutral-600">
        선택 시 미국 Meta에 가입 완료 정보를 한 번 보내요. 거절해도 가입할 수 있어요.
      </p>
      <div id="meta-registration-detail" hidden={!open} className="break-keep pb-2 text-xs leading-5 text-neutral-700">
        <MetaRegistrationNotice />
      </div>
    </div>
  );
}
