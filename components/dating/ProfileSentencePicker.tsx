"use client";

import { useState } from "react";

type Lines = { introText: string; strengthsText: string; preferredPartnerText: string };
type Key = keyof Lines;

const groups = [
  { name: "운동 종류", key: "introText", options: [
    ["헬스", "헬스장에서 좋아하는 음악을 들으면서 운동해요."],
    ["러닝", "동네를 가볍게 뛰면서 하루를 정리해요."],
    ["필라테스", "필라테스로 몸을 쭉 펴는 시간이 좋아요."],
    ["등산", "쉬는 날엔 가끔 산에 올라가요."],
    ["수영", "물속에서 잡생각이 사라지는 게 좋아서 수영을 해요."],
    ["클라이밍", "클라이밍을 하면서 어려운 코스를 하나씩 깨는 재미에 빠졌어요."],
    ["운동 입문", "요즘 저한테 맞는 운동을 찾고 있어요."],
    ["산책", "운동보다는 동네를 천천히 걷는 걸 좋아해요."],
  ] },
  { name: "성격", key: "strengthsText", options: [
    ["다정한", "무심코 한 말도 기억해 뒀다가 챙겨 주는 편이에요."],
    ["잘 듣는", "친구들이 고민이 생기면 저한테 자주 털어놔요."],
    ["유쾌한", "사소한 얘기로도 같이 웃는 걸 좋아해요."],
    ["차분한", "서두르지 않고 편하게 이야기를 나누는 편이에요."],
    ["솔직한", "좋아하는 마음은 말로도 잘 표현해요."],
    ["꾸준한", "작은 약속도 잊지 않고 지키려고 해요."],
  ] },
  { name: "데이트 취향", key: "preferredPartnerText", options: [
    ["같이 운동", "가끔 같이 운동하고 끝나면 맛있는 걸 먹으러 가고 싶어요."],
    ["카페", "커피 한 잔 앞에 두고 시간 가는 줄 모르고 얘기할 수 있는 분이면 좋겠어요."],
    ["동네 산책", "저녁 먹고 나란히 걸으면서 하루 얘기를 나누고 싶어요."],
    ["맛집 탐방", "서로 아끼는 단골집에 한 번씩 데려가 주면 좋겠어요."],
    ["영화", "영화를 보고 서로 어떤 장면이 좋았는지 얘기하는 데이트가 좋아요."],
    ["전시", "주말에 같이 전시를 보러 다닐 분을 만나고 싶어요."],
  ] },
] as const;

// The text itself is the source of truth, including after edits and draft recovery.
export default function ProfileSentencePicker({ values, setters, openCard = false }: {
  values: Partial<Lines>;
  setters: Record<Key, (next: string) => void>;
  openCard?: boolean;
}) {
  const [notice, setNotice] = useState("");
  const visible = groups.filter(group => values[group.key] !== undefined);
  if (!visible.length) return null;
  return (
    <details className="mt-3 rounded-2xl border border-rose-100 bg-rose-50/50">
      <summary className="cursor-pointer px-4 py-3 text-sm font-bold leading-6 text-rose-800 focus-visible:outline-rose-600">
        태그로 소개 쓰기
        <span className="ml-2 text-xs font-normal text-neutral-600">선택한 문장을 더해요</span>
      </summary>
      <div className="space-y-4 px-4 pb-4">
        {visible.map(({ name, key, options }) => {
          const current = values[key] ?? "";
          const lines = current.split("\n");
          const limit = key === "introText" ? 2000 : key === "strengthsText" && openCard ? 150 : 1000;
          return (
            <fieldset key={key}>
              <legend className="mb-1 text-xs font-bold text-neutral-800">{name}</legend>
              <div className="flex flex-wrap gap-x-1.5 gap-y-1">
                {options.map(([label, sentence]) => {
                  const index = lines.lastIndexOf(sentence);
                  const selected = index >= 0;
                  return (
                    <button key={label} type="button" aria-pressed={selected}
                      className="min-h-10 rounded-full border border-neutral-200 bg-white px-3 text-[13px] text-neutral-700 aria-pressed:border-rose-700 aria-pressed:bg-rose-700 aria-pressed:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600"
                      onClick={() => {
                        const next = selected ? lines.filter((_, i) => i !== index).join("\n")
                          : current + (current ? "\n" : "") + sentence;
                        if (!selected && next.length > limit) {
                          setNotice(`${name} 문장을 더하려면 ${next.length - limit}자를 줄여 주세요.`);
                          return;
                        }
                        setters[key](next);
                        setNotice(selected ? `‘${label}’ 문장을 뺐어요.` : sentence);
                      }}>
                      {selected ? "✓ " : ""}{label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
        <p role="status" className="break-keep text-xs leading-5 text-neutral-600">
          {notice || "한 번 더 누르면 해당 문장만 빠져요. 아래에서 내 말투로 자유롭게 고쳐 보세요."}
        </p>
      </div>
    </details>
  );
}
