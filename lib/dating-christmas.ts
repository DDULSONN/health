// A one-off event, not an annual recurrence: never re-publish last year's plans.
export const CHRISTMAS_START = Date.parse("2026-12-23T00:00:00+09:00");
export const CHRISTMAS_END = Date.parse("2026-12-26T00:00:00+09:00");

export const CHRISTMAS_PLANS = {
  workout: { icon: "🏋️", label: "운동하러 가요" },
  coffee: { icon: "☕", label: "같이 커피 한잔" },
  dinner: { icon: "🍷", label: "저녁 약속 구해요" },
  undecided: { icon: "🏠", label: "아직 계획 없어요" },
  date: { icon: "💌", label: "좋은 인연 만나기" },
} as const;

export type ChristmasPlan = keyof typeof CHRISTMAS_PLANS;
export type ChristmasCardFields = {
  display_mode?: "priority_24h" | "instant_public";
  christmas_frame?: boolean;
  christmas_plan?: ChristmasPlan | null;
};

export function isChristmasActive(now = Date.now()) {
  return now >= CHRISTMAS_START && now < CHRISTMAS_END;
}

export function isChristmasPlan(value: unknown): value is ChristmasPlan {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(CHRISTMAS_PLANS, value);
}

export function visibleChristmasPlan(mode: unknown, value: unknown, now = Date.now()): ChristmasPlan | null {
  return mode === "instant_public" && isChristmasActive(now) && isChristmasPlan(value) ? value : null;
}

// The seasonal frame is automatic. Only the owner can choose a plan.
export function christmasCardTheme(card: ChristmasCardFields | null, active: boolean) {
  const framed = active && card?.display_mode === "instant_public" && card.christmas_frame === true;
  const plan = framed && isChristmasPlan(card.christmas_plan) ? card.christmas_plan : null;
  return { framed, plan };
}
