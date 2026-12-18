// Presentation only. Eligibility and consumption remain server-authoritative.
import type { OneOnOneNewCandidateNotice } from "@/lib/dating-1on1-new-candidate-notice";
import type { OneOnOneCandidateAvailability } from "@/lib/dating-1on1-candidate-availability";

export type OneOnOneRefreshUsage = {
  source_card_id?: string;
  source_card_status?: string;
  refresh_used_at?: string | null;
  refresh_used_count?: number;
  candidate_pool_count?: number;
  recovery_refresh_applied?: boolean;
  recommendation_region_widened?: boolean;
  new_candidate_notice?: OneOnOneNewCandidateNotice | null;
  recommendation_availability?: OneOnOneCandidateAvailability | null;
  refresh_limit?: number;
  refresh_remaining?: number;
  refresh_bonus_remaining?: number;
  can_refresh?: boolean;
  next_refresh_at?: string | null;
  refresh_consumed?: boolean;
  age_range_unchanged?: boolean;
  changed_candidate_count?: number;
  rotated_candidate_count?: number;
};

export const ONE_ON_ONE_REFRESH_POLICY_COPY =
  "자정에 초기화되지 않아요. 기본·플러스 횟수는 사용한 시점부터 각각 24시간 후 다시 이용할 수 있어요.";

export const ONE_ON_ONE_WIDER_REGION_COPY =
  "주변 새 후보가 적어 지역을 넓혔어요. 가까운 새 후보는 우선 추천해요.";

export const ONE_ON_ONE_UNUSED_REFRESH_COPY = "아직 새로고침이 남아 있어요 👀 어떤 분이 나올지 살펴볼까요?";

export function getOneOnOneNewCandidateCopy(usage?: OneOnOneRefreshUsage | null): string | null {
  const notice = usage?.new_candidate_notice;
  if (notice?.state === "waiting" && notice.new_candidate_count === 0) {
    return "같은 후보가 자주 보이나요? 나이·지역이 맞는 새 프로필이 등록되면, 다음에 후보를 볼 때 먼저 보여드릴게요.";
  }
  if (notice?.state === "updated" && Number.isSafeInteger(notice.new_candidate_count) && notice.new_candidate_count > 0 && notice.new_candidate_count <= 10) {
    return `새로 등록한 후보 ${notice.new_candidate_count}명을 앞쪽에 보여드려요. 새로고침 횟수는 그대로예요.`;
  }
  return null;
}

// A small in-page hint only. Never infer eligibility from a browser clock alone,
// promise unseen candidates, or trigger a refresh/notification request.
export function shouldShowOneOnOneRefreshReminder(usage?: OneOnOneRefreshUsage | null, nowMs = Date.now()) {
  if (!usage || !Number.isFinite(nowMs) || typeof usage.source_card_id !== "string" || !usage.source_card_id.trim() ||
    !["submitted", "reviewing", "approved"].includes(usage.source_card_status ?? "") ||
    usage.can_refresh !== true || count(usage.refresh_remaining, 1) === null ||
    usage.refresh_used_count !== 0 || count(usage.candidate_pool_count, 1) === null ||
    usage.recovery_refresh_applied === true || usage.recommendation_availability != null || getOneOnOneNewCandidateCopy(usage) !== null) return false;
  // Undefined/invalid timestamps are unknown, not proof of an unused allowance.
  if (usage.refresh_used_at === null) return true;
  const lastUsedMs = typeof usage.refresh_used_at === "string" ? Date.parse(usage.refresh_used_at) : NaN;
  return Number.isFinite(lastUsedMs) && nowMs - lastUsedMs >= 24 * 60 * 60 * 1000;
}

// Disabled can mean loading/error/invalid card, not just an exhausted allowance.
export function shouldOfferOneOnOnePlus(usage: OneOnOneRefreshUsage | null | undefined, plusActive: boolean) {
  return !plusActive && usage?.recommendation_availability == null && usage?.refresh_limit === 1 && usage.refresh_remaining === 0 && usage.can_refresh === false &&
    (usage.refresh_bonus_remaining ?? 0) === 0;
}

function count(value: unknown, minimum = 0): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum ? value : null;
}

export function formatOneOnOneNextRefresh(value?: string | null): string | null {
  if (!value) return null;
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  // Round UP to a whole second, so the displayed time never precedes eligibility.
  const date = new Date(Math.ceil(time / 1000) * 1000);
  if (!Number.isFinite(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Seoul", month: "numeric", day: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value ?? "";
  const hour = Number(part("hour"));
  // Some runtimes emit AM/PM even for ko-KR. Keep Korean wording consistent.
  return `${Number(part("month"))}. ${Number(part("day"))}. ${hour >= 12 ? "오후" : "오전"} ${hour % 12 || 12}:${part("minute")}:${part("second")}`;
}

export function getOneOnOneRefreshCopy(usage?: OneOnOneRefreshUsage | null) {
  const limit = count(usage?.refresh_limit, 1);
  const reportedRemaining = count(usage?.refresh_remaining);
  const remaining = reportedRemaining
    ?? (typeof usage?.can_refresh === "boolean" ? (usage.can_refresh ? 1 : 0) : null);
  const next = formatOneOnOneNextRefresh(usage?.next_refresh_at);
  const bonus = Math.min(count(usage?.refresh_bonus_remaining) ?? 0, remaining ?? 0);
  const label = usage?.can_refresh === true ? "다른 사람 더 보기"
    : remaining === 0 ? "다음 이용 대기" : "이용 상태 확인 중";
  return {
    label,
    reportedRemaining,
    button: usage?.can_refresh === true && reportedRemaining !== null ? `${label} · ${reportedRemaining}회 남음` : label,
    summary: remaining === null ? "새로고침 이용 상태를 불러오는 중이에요."
      : bonus > 0 ? `일반 ${remaining - bonus}회 + 보상 ${bonus}회 남았어요. 보상은 사용 전까지 유지돼요.`
      : limit !== null ? `최근 24시간 기준 ${limit}회 중 ${remaining}회 남았어요.`
      : `새로고침 ${remaining}회 남았어요.`,
    next: remaining === 0
      ? next ? `다음 이용: ${next}부터 (한국 시간)`
        : "다음 이용 시각은 화면을 다시 불러와 확인해 주세요."
      : null,
  };
}

export function buildOneOnOneRefreshConfirmation(usage?: OneOnOneRefreshUsage | null) {
  const limit = count(usage?.refresh_limit, 1);
  const remaining = count(usage?.refresh_remaining)
    ?? (usage?.can_refresh === true ? 1 : null);
  const quota = remaining !== null && remaining > 0
    ? `안 본 후보가 나오면: 사용 전 ${remaining}회 → 이번 사용 후 ${remaining - 1}회 남아요.`
    : "이용 가능 횟수는 요청 시 확인하며, 안 본 후보가 나오면 1회가 사용돼요.";
  return ["후보를 새로고침할까요?", "", "이미 본 후보만 나오면 횟수는 그대로예요.", quota,
    "새 후보는 나이가 맞는 후보부터 가까운 지역순으로 찾아요. 가까운 기존 후보가 일부 함께 보일 수 있어요.",
    (count(usage?.refresh_bonus_remaining) ?? 0) > 0
      ? "일반 횟수부터 사용하고, 다 쓰면 보상 횟수를 사용해요. 보상은 사용 전까지 유지되며, 사용하면 다시 충전되지 않아요."
      : limit !== null ? `최근 24시간 기준 최대 ${limit}회 이용할 수 있어요.` : "",
    ONE_ON_ONE_REFRESH_POLICY_COPY].filter((line, index) => line || index === 1).join("\n");
}

export function buildOneOnOneRefreshSuccess(usage: OneOnOneRefreshUsage) {
  // Only the POST response tells us the actual post-consumption balance.
  const remaining = count(usage.refresh_remaining);
  const next = formatOneOnOneNextRefresh(usage.next_refresh_at);
  if (usage.refresh_consumed === false) {
    if (usage.age_range_unchanged) return "설정한 나이대에 새로 보여드릴 후보가 없어 횟수를 사용하지 않았어요. 나이 범위를 바꿔 보세요.";
    const rotated = count(usage.rotated_candidate_count, 1);
    if (rotated !== null) return [`이전에 본 후보 중 다른 ${rotated}명을 보여드려요.`,
      "새로고침 횟수는 사용하지 않았어요.",
      remaining !== null ? `${remaining}회 그대로 남아 있어요.` : "",
    ].filter(Boolean).join("\n");
    return ["새로 보여드릴 후보를 찾지 못해 횟수를 사용하지 않았어요.",
      remaining !== null ? `${remaining}회 그대로 남아 있어요.` : "남은 횟수는 화면에서 확인해 주세요.",
    ].join("\n");
  }
  const changed = count(usage.changed_candidate_count, 1);
  return [changed !== null ? `후보 ${changed}명이 바뀌었어요.` : "", "새로고침 1회를 사용했어요.",
    remaining !== null ? `사용 후 ${remaining}회 남았어요.` : "남은 횟수는 화면에서 확인해 주세요.",
    remaining === 0 ? next ? `다음 이용: ${next}부터 (한국 시간)`
      : "다음 이용 가능 시각은 화면에서 확인해 주세요." : "",
  ].filter(Boolean).join("\n");
}
