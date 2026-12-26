"use client";

import Image from "next/image";
import { useState } from "react";
import type { DraftFields } from "@/lib/dating-onboarding-draft";
import { parseDatingBirthYear } from "@/lib/dating-age";

type Profile = Pick<DraftFields, "name" | "birthYear" | "region" | "heightCm" | "job" | "introText" |
  "strengthsText" | "preferredPartnerText"> & Partial<Pick<DraftFields, "nickname" | "photoVisibility">>;

export default function DatingProfilePreview({ fields, previews, one = true, open = false, review = false }: {
  fields: Profile;
  previews: (string | null)[];
  one?: boolean;
  open?: boolean;
  review?: boolean;
}) {
  const [showOpen, setShowOpen] = useState(false);
  const card = open && (!one || showOpen);
  const blur = card && fields.photoVisibility !== "public";
  const birthYear = parseDatingBirthYear(fields.birthYear);
  const name = card ? fields.nickname?.trim() || "닉네임" : fields.name.trim() || "이름";
  const meta = [birthYear ? `${new Date().getFullYear() - birthYear + 1}세` : "", fields.region.trim(),
    fields.heightCm ? `${fields.heightCm}cm` : "", fields.job.trim()].filter(Boolean).join(" · ");
  const copy = [
    ...(!card ? [["소개", fields.introText]] : []),
    ["장점", fields.strengthsText], ["원하는 점", fields.preferredPartnerText],
  ];
  if (!one && !open) return null;
  return (
    <details key={String(review)} open={review || undefined} className="mt-4 rounded-2xl border border-neutral-200 bg-white">
      <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-neutral-800 focus-visible:outline-rose-600">
        상대에게 보이는 내 프로필
        <span className="ml-2 text-xs font-normal text-neutral-500">미리보기</span>
      </summary>
      <div className="px-4 pb-4">
        {one && open && <div className="mb-3 flex gap-2">
          {["1:1 매칭", "오픈카드"].map((label, index) => (
            <button key={label} type="button" aria-pressed={card === Boolean(index)}
              onClick={() => setShowOpen(Boolean(index))}
              className="min-h-10 rounded-full bg-neutral-100 px-4 text-xs font-semibold text-neutral-600 aria-pressed:bg-neutral-900 aria-pressed:text-white">
              {label} 예시
            </button>
          ))}
        </div>}
        <article aria-label={card ? "오픈카드 미리보기" : "1:1 프로필 미리보기"} className="rounded-xl bg-neutral-50 p-3 text-neutral-900 [overflow-wrap:anywhere]">
          <div className="flex items-center gap-3">
            <div className="grid w-28 shrink-0 grid-cols-2 gap-1">
              {previews.map((src, index) => (
                <div key={index} className="relative flex aspect-[3/4] items-center justify-center overflow-hidden rounded-lg bg-neutral-200/70 text-[11px] text-neutral-500">
                  {src ? <Image src={src} alt={`미리보기 사진 ${index + 1}`} unoptimized fill sizes="54px"
                    className={blur ? "scale-125 object-cover blur-md" : "object-cover"} /> : `사진 ${index + 1}`}
                </div>
              ))}
            </div>
            <div className="min-w-0">
              <p className="font-bold">{name}</p>
              <p className="mt-1 text-xs leading-5 text-neutral-600">{meta || "나이 · 지역 · 키 · 직업"}</p>
            </div>
          </div>
          <dl className="mt-3 space-y-2 border-t border-neutral-200 pt-3 text-[13px] leading-5">
            {copy.map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs font-bold text-neutral-500">{label}</dt>
                <dd className="whitespace-pre-wrap">{value.trim() || "아직 작성하지 않았어요"}</dd>
              </div>
            ))}
          </dl>
        </article>
        <p className="mt-2 text-xs leading-5 text-neutral-500">{card ? (blur ? "오픈카드 · 블러 공개 예시" : "오픈카드 · 원본 공개 예시") : "1:1 추천 후보 예시"} · 작성 중인 변경 사항은 나만 볼 수 있어요.</p>
      </div>
    </details>
  );
}
