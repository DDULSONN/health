type ApplyCreditStatus = { baseRemaining: number; creditsRemaining: number; passCreditsRemaining: number | null; passExpiresAt?: string; total: number };

export const APPLY_CREDIT_PACK = { size: 5, priceKrw: 5_000 } as const;

// Mirror the web checkout for display only. Tests check these against the
// server products without pulling the swipe backend into the client bundle.
export const INSTANT_CARD_PRICE_KRW = 10_000;
export const QUICK_PLUS = { priceKrw: 30_000, durationDays: 30, dailyLimit: 30 } as const;

export function getPassDailyLabel({ priceKrw, durationDays }: { priceKrw: number; durationDays: number }) {
  const daily = priceKrw / durationDays;
  return Number.isSafeInteger(daily) && daily > 0 ? `하루 ${daily.toLocaleString("ko-KR")}원` : null;
}

// This is a comparison with similar standalone items, not a former pass price.
// Pending-card access has no standalone price. Never pro-rate a pack or plan.
export function comparePassProducts({ priceKrw, durationDays, extraApplications, instantPublishes, instantCooldownDays }: {
  priceKrw: number; durationDays: number; extraApplications: number; instantPublishes: number; instantCooldownDays: number;
}) {
  const packs = extraApplications / APPLY_CREDIT_PACK.size;
  if (durationDays !== QUICK_PLUS.durationDays || !Number.isSafeInteger(packs) || packs <= 0 ||
      !Number.isSafeInteger(instantPublishes) || instantPublishes <= 0 ||
      (instantPublishes - 1) * instantCooldownDays >= durationDays) return null;
  const creditsKrw = packs * APPLY_CREDIT_PACK.priceKrw;
  const cardsKrw = instantPublishes * INSTANT_CARD_PRICE_KRW;
  const totalKrw = creditsKrw + cardsKrw + QUICK_PLUS.priceKrw;
  if (!Number.isSafeInteger(totalKrw) || !Number.isSafeInteger(priceKrw) || priceKrw <= 0 || priceKrw >= totalKrw) return null;
  const differenceKrw = totalKrw - priceKrw;
  return {
    packs, creditsKrw, cardsKrw, totalKrw, differenceKrw,
    percent: Math.round(differenceKrw * 100 / totalKrw),
  };
}

function isCreditCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

// Presentation guards only. The existing application API remains authoritative.
export function readApplyCreditStatus(value: unknown): ApplyCreditStatus | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (body.loggedIn !== true || body.ok === false) return null;
  const { baseRemaining, creditsRemaining } = body;
  const passCreditsRemaining = body.passCreditsRemaining ?? null;
  if (!isCreditCount(baseRemaining) || !isCreditCount(creditsRemaining) ||
      (passCreditsRemaining !== null && !isCreditCount(passCreditsRemaining))) return null;
  const total = baseRemaining + creditsRemaining + (passCreditsRemaining ?? 0);
  if (!Number.isSafeInteger(total)) return null;
  const status: ApplyCreditStatus = { baseRemaining, creditsRemaining, passCreditsRemaining, total };
  if (passCreditsRemaining !== null && typeof body.passExpiresAt === "string" && Number.isFinite(Date.parse(body.passExpiresAt))) {
    status.passExpiresAt = body.passExpiresAt;
  }
  return status;
}

export function readApplyCreditBalance(value: unknown): number | null {
  return readApplyCreditStatus(value)?.total ?? null;
}

export function readNearbyPurchaseCount(value: unknown): number | null {
  if (!value || typeof value !== "object") return null;
  const count = (value as Record<string, unknown>).newCount;
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0 && count <= 30 ? count : null;
}
