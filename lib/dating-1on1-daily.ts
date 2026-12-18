const DAY_MS = 86_400_000;
// 07:00 in Korea is 22:00 UTC on the previous calendar day.
const OFFSET_MS = 2 * 3_600_000;

export function dailyRotationAt(nowMs: number): number {
  return Math.floor((nowMs + OFFSET_MS) / DAY_MS) * DAY_MS - OFFSET_MS;
}

// Stable, independent of the expansion experiment and of the viewing date.
export function isDailyRotationEnabled(userId: string, percentage = process.env.DATING_1ON1_DAILY_PERCENT ?? "20"): boolean {
  if (!userId || !/^\d{1,3}$/.test(percentage)) return false;
  const amount = Number(percentage);
  if (amount < 1 || amount > 100) return false;
  let hash = 2166136261;
  for (const char of `daily-rotation-v1:${userId}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) % 100 < amount;
}
