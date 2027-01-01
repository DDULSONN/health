"use client";

import Link from "next/link";
import type { PayerContactChoice } from "@/lib/dating-private-contact";
import ViewerSexSelection from "@/components/dating/ViewerSexSelection";
import FriendRecommendButton, { FriendRecommendationBasketButton } from "@/components/dating/sharing/FriendRecommendButton";
import { hideReportedMatches, hideReportedRecommendations } from "@/lib/dating-report-visibility";
import { ONE_ON_ONE_CONTACT_PRICE_KRW } from "@/lib/dating-contact-price";
import dynamic from "next/dynamic";
import type { OneOnOneHomeState } from "@/components/dating/OneOnOneHomePanel";
import OneOnOneHomePreview from "@/components/dating/OneOnOneHomePreview";
import OneOnOneStart from "@/components/dating/OneOnOneStart";
import { useOneOnOneInboxBadge } from "@/lib/use-one-on-one-inbox-badge";
import { orderBrowseGroup, reconcileBrowseGroup, removeSentCandidate } from "@/lib/dating-1on1-browse";
import PaidRegistrationStatus from "@/components/dating/PaidRegistrationStatus";
import InstantOpenCardHint from "@/components/dating/InstantOpenCardHint";
import RomanceHint from "@/components/dating/RomanceHint";
import OpenCardRelistActions from "@/components/dating/OpenCardRelistActions";
import QuickMatchQuotaOffer from "@/components/dating/QuickMatchQuotaOffer";
import { openCardWaitDescription } from "@/lib/open-card-wait-description";
import OpenCardExtras from "@/components/dating/OpenCardExtras";
import OpenCardImage from "@/components/dating/OpenCardImage";
import { ChristmasBadge, ChristmasOpenCardPromo, useChristmasCardTheme } from "@/components/dating/ChristmasCard";
import type { ChristmasCardFields } from "@/lib/dating-christmas";
import InstagramSpotlightFeed from "@/components/dating/InstagramSpotlightFeed";
import { SocksBanner } from "@/components/events/SocksBanner";
import { MatchRecap } from "@/components/events/MatchRecap";
import {
  appendDistinctOpenCards, reconcileInstagramSpotlightPins, splitInstagramSpotlightRows,
  type InstagramSpotlightPinFields,
} from "@/lib/instagram-spotlight-feed";
import { canOfferInstantOpenCard, canStartPaidRegistration } from "@/lib/paid-application-prefill";
import { usePaidRegistrationStatus } from "@/lib/use-paid-registration-status";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useDatingDraftResume } from "@/lib/use-dating-draft-resume";
import { canResumeDatingDraft } from "@/lib/dating-draft-resume";
import { ONE_ON_ONE_ONBOARDING_HREF, OPEN_CARD_ONBOARDING_HREF } from "@/lib/dating-onboarding-entry";
import DatingDraftResumeCard from "@/components/dating/DatingDraftResumeCard";
import { ONE_ON_ONE_HOME_HREF } from "@/lib/dating-navigation";
import DatingAdultNotice from "@/components/DatingAdultNotice";
import { formatRemainingToKorean } from "@/lib/dating-open";
import { buildOneOnOneRefreshSuccess, type OneOnOneRefreshUsage } from "@/lib/dating-1on1-refresh-copy";
import { useOneOnOneRefreshConfirmation, type OneOnOneRefreshNotice } from "@/components/dating/OneOnOneRefreshControl";
import { flushCandidateImpressions } from "@/lib/dating-1on1-impressions-client";
import { useOneOnOneCandidateReplace } from "@/lib/use-one-on-one-candidate-replace";
import { fetchClientJson } from "@/lib/client-json-request";
import { isOneOnOneRecommendationPayload } from "@/lib/dating-1on1-refresh-response";
import {
  SWIPE_PREMIUM_DAILY_LIMIT,
  SWIPE_PREMIUM_DURATION_DAYS,
  SWIPE_PREMIUM_PRICE_KRW,
} from "@/lib/dating-swipe";
import PhoneVerifiedBadge from "@/components/PhoneVerifiedBadge";
import { cachePaidCardDetail } from "@/lib/dating-detail-cache";
import { createClient } from "@/lib/supabase/client";
import { createLatestRequest } from "@/lib/latest-request";
import { createViewerSessionRecovery, VIEWER_SESSION_ERROR } from "@/lib/viewer-session-recovery";
import { trackCheckoutStarted } from "@/lib/payment-analytics";
import { observeContactRedirect } from "@/lib/contact-checkout-client";
import { recordRequestMilestone } from "@/lib/growth-analytics";
import { readDatingJson } from "@/lib/dating-read-json";
import { canOfferOneOnOneContact, normalizeOneOnOneMatchId, oneOnOneMatchHref } from "@/lib/dating-1on1-match-navigation";
import DatingPlusOffers from "@/components/dating/DatingPlusOffers";
import LovePassLink, { OpenCardPassProvider } from "@/components/dating/LovePassLink";
import LovePassIcon from "@/components/dating/LovePassIcon";
import { resolveOneOnOneHomeReads } from "@/lib/dating-read-recovery";
import AllPassProfileOfferBanner from "@/components/dating/AllPassProfileOfferBanner";
import ProfileStartCard from "@/components/dating/ProfileStartCard";
import OneOnOneActionNotice from "@/components/dating/OneOnOneActionNotice";
import { buildOneOnOneRequestSentMessage } from "@/lib/dating-1on1-action-copy";
import type { OpenCardOneOnOneEntry } from "@/lib/dating-open-card-one-on-one-entry";
import type {
  OneOnOneContactNudgePresetKey,
} from "@/lib/dating-1on1-contact-nudge";

const OneOnOneHomePanel = dynamic(() => import("@/components/dating/OneOnOneHomePanel"), {
  loading: () => <p role="status" className="mb-5 rounded-2xl border border-neutral-200 bg-white p-5 text-sm text-neutral-500">1대1 정보를 불러오는 중...</p>,
});
const InstagramSpotlightCard = dynamic(() => import("@/components/dating/InstagramSpotlightCard"));

type PublicCard = InstagramSpotlightPinFields & {
  id: string;
  sex: "male" | "female";
  display_nickname: string;
  is_phone_verified?: boolean;
  age: number | null;
  region: string | null;
  height_cm: number | null;
  job: string | null;
  training_years: number | null;
  ideal_type: string | null;
  strengths_text: string | null;
  photo_visibility: "blur" | "public";
  total_3lift: number | null;
  is_3lift_verified: boolean;
  image_urls: string[];
  expires_at: string | null;
  created_at: string;
};

type DatingSex = "male" | "female";

type OpenCardsAudience = {
  status: "guest" | "admin" | "resolved" | "missing" | "conflict" | "unavailable";
  viewerSex: DatingSex | null;
  targetSex: DatingSex | null;
  source: "open_card" | "one_on_one" | "metadata" | null;
  canSwitchSex: boolean;
  requiresSexSelection: boolean;
};

type OpenCardsListResponse = {
  items: PublicCard[];
  hasMore: boolean;
  nextCursorCreatedAt: string | null;
  nextCursorId: string | null;
  audience?: OpenCardsAudience;
};

type QueueStats = {
  male: {
    pending_count: number;
    public_count: number;
    slot_limit: number;
    pending_regions?: Array<{ city: string; count: number }>;
  };
  female: {
    pending_count: number;
    public_count: number;
    slot_limit: number;
    pending_regions?: Array<{ city: string; count: number }>;
  };
  accepted_matches_count?: number;
  recent_open_card_applications_24h_count?: number;
  today_open_card_applications_count?: number;
  today_paid_card_applications_count?: number;
  today_swipe_likes_count?: number;
  today_one_on_one_mutual_matches_count?: number;
  today_dating_reactions_count?: number;
  one_on_one_applicants_count?: number;
  one_on_one_matches_count?: number;
};
type MoreViewStatus = "none" | "pending" | "approved" | "rejected";
type MoreViewStatusResponse = {
  ok?: boolean;
  loggedIn?: boolean;
  male?: MoreViewStatus;
  female?: MoreViewStatus;
};

type HomeAdLinkSetting = {
  enabled: boolean;
  title: string;
  description?: string;
  cta?: string;
  linkUrl: string;
  badge?: string;
  theme?: "emerald" | "rose" | "violet" | "sky" | "amber" | "neutral";
};

type PaidCard = ChristmasCardFields & {
  id: string;
  nickname: string;
  is_phone_verified?: boolean;
  gender: "M" | "F";
  age: number | null;
  region: string | null;
  height_cm: number | null;
  job: string | null;
  training_years: number | null;
  is_3lift_verified: boolean;
  strengths_text: string | null;
  ideal_text: string | null;
  thumbUrl: string;
  image_urls?: string[];
  photo_visibility: "blur" | "public";
  expires_at: string | null;
  created_at: string;
};

type MyOpenCard = {
  id: string;
  sex?: "male" | "female";
  owner_user_id?: string;
  published_at?: string | null;
  expires_at?: string | null;
  status: "pending" | "public" | "expired" | "hidden";
  display_nickname?: string | null;
  created_at?: string | null;
  can_first_queue_boost?: boolean;
  queue_position?: number | null;
  first_queue_boost_used?: boolean;
};

type SwipeCandidate = {
  user_id: string;
  card_id: string;
  sex: "male" | "female";
  display_nickname: string;
  age: number | null;
  region: string | null;
  height_cm: number | null;
  job: string | null;
  training_years: number | null;
  ideal_type: string | null;
  strengths_text: string | null;
  total_3lift: number | null;
  is_3lift_verified: boolean;
  photo_visibility: "blur" | "public";
  image_url: string | null;
  source_status: string;
  created_at: string;
};

type SwipeState = {
  loggedIn: boolean;
  canSwipe: boolean;
  remaining: number;
  limit: number;
  unlimitedPass?: boolean;
  candidate: SwipeCandidate | null;
  reason: string | null;
  loadError?: boolean;
};

type SwipeSubscriptionStatus = {
  status: "none" | "pending" | "active";
  lovePassActive?: boolean;
  dailyLimit: number;
  baseLimit: number;
  premiumLimit: number;
  priceKrw: number;
  durationDays: number;
  activeSubscription?: {
    id: string;
    approvedAt: string | null;
    expiresAt: string | null;
  } | null;
  pendingSubscription?: {
    id: string;
    requestedAt: string | null;
  } | null;
  error?: string;
  message?: string;
};

type SwipeRequestOptions = {
  preferCache?: boolean;
  silent?: boolean;
};

type HomeFeatureTab = "open_cards" | "quick_match" | "one_on_one" | "love_fortune";

type ReelsDatingListing = {
  id: string;
  title: string;
  description: string | null;
  instagram_url?: string | null;
  status: "active" | "hidden";
  sort_order: number | null;
  created_at: string;
};

const PAGE_SIZE = 20;
const OPEN_CARDS_CACHE_KEY = "community-dating-open-cards:v4";
const OPEN_KAKAO_URL = process.env.NEXT_PUBLIC_OPENKAKAO_URL ?? "https://open.kakao.com/o/s2gvTdhi";
const ONE_ON_ONE_WAIT_NOTICE = /^(?:1\s*대\s*1|1\s*:\s*1)\s*매칭은\s*대기가\s*없어요[!！.]?$/u;
const contactHomeDismissKey = (viewerId: string, matchId: string) => `gymtool:contact-home-dismiss:${viewerId}:${matchId}`;
const ONE_ON_ONE_MUTUAL_NOTICE = "서로 수락했어요. 매칭을 확인해 보세요.";
const PAYMENT_CARD_UNAVAILABLE_MESSAGE =
  "현재 국민/우리/현대 카드는 결제가 되지 않습니다. 다른 카드나 다른 결제수단으로 다시 시도해 주세요.";
const DATING_REACTION_COUNT_EVENT = "dating-reaction-count";

const HOME_FEATURE_TABS: Array<{ key: HomeFeatureTab; label: string; body: string }> = [
  { key: "open_cards", label: "오픈카드", body: "카드 목록" },
  { key: "one_on_one", label: "1대1매칭", body: "후보 확인" },
  { key: "quick_match", label: "빠른매칭", body: "랜덤 후보" },
  { key: "love_fortune", label: "연애운", body: "ADMIN" },
];

function parseHomeFeatureTab(value: string | null): HomeFeatureTab | null {
  return HOME_FEATURE_TABS.some((tab) => tab.key === value) ? (value as HomeFeatureTab) : null;
}

type OpenCardsScope = "guest" | `member:${string}`;
type OpenCardsSnapshot = {
  activeSex: "male" | "female";
  scrollY?: number;
  restoreOnNextVisit?: boolean;
  restoreRequestedAt?: number;
};

function buildLoginRedirect(path: string) {
  return `/login?redirect=${encodeURIComponent(path)}`;
}

function normalizeReelsInstagramId(value: string) {
  return value.trim().replace(/^@+/, "").replace(/\s+/g, "").slice(0, 30);
}

function validReelsInstagramId(value: string) {
  return /^[A-Za-z0-9._]{1,30}$/.test(value);
}

type CardVisualTheme = {
  shell: string;
  halo: string;
  badge: string;
  chip: string;
  symbol: string;
  overlay: string;
};

const CARD_VISUAL_THEMES: CardVisualTheme[] = [
  {
    shell: "from-rose-100 via-rose-200 to-stone-500",
    halo: "bg-rose-200/60",
    badge: "bg-white/20 text-white backdrop-blur",
    chip: "border-white/30 bg-white/18 text-white",
    symbol: "text-rose-800/35",
    overlay: "from-transparent via-rose-200/8 to-black/35",
  },
  {
    shell: "from-sky-100 via-indigo-100 to-slate-500",
    halo: "bg-sky-200/55",
    badge: "bg-white/20 text-white backdrop-blur",
    chip: "border-white/30 bg-white/18 text-white",
    symbol: "text-sky-900/30",
    overlay: "from-transparent via-sky-200/8 to-black/35",
  },
  {
    shell: "from-emerald-100 via-teal-100 to-stone-500",
    halo: "bg-emerald-200/55",
    badge: "bg-white/20 text-white backdrop-blur",
    chip: "border-white/30 bg-white/18 text-white",
    symbol: "text-emerald-900/30",
    overlay: "from-transparent via-emerald-200/8 to-black/35",
  },
  {
    shell: "from-violet-100 via-fuchsia-100 to-slate-500",
    halo: "bg-violet-200/55",
    badge: "bg-white/20 text-white backdrop-blur",
    chip: "border-white/30 bg-white/18 text-white",
    symbol: "text-violet-900/30",
    overlay: "from-transparent via-violet-200/8 to-black/35",
  },
  {
    shell: "from-amber-100 via-orange-100 to-stone-500",
    halo: "bg-amber-200/55",
    badge: "bg-white/20 text-white backdrop-blur",
    chip: "border-white/30 bg-white/18 text-white",
    symbol: "text-amber-900/30",
    overlay: "from-transparent via-amber-200/8 to-black/35",
  },
];

function getCardVisualTheme(seed: string) {
  const hash = [...seed].reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return CARD_VISUAL_THEMES[hash % CARD_VISUAL_THEMES.length];
}

function isGoldLiftCard(card: { sex: "male" | "female"; total_3lift: number | null; is_3lift_verified: boolean }) {
  if (!card.is_3lift_verified || card.total_3lift == null) return false;
  return (card.sex === "male" && card.total_3lift >= 500) || (card.sex === "female" && card.total_3lift >= 300);
}

function openCardBorderClass(card: { sex: "male" | "female"; total_3lift: number | null; is_3lift_verified: boolean }) {
  return isGoldLiftCard(card)
    ? "border-amber-300 shadow-[0_0_0_1px_rgba(251,191,36,0.35),0_14px_34px_rgba(180,83,9,0.10)]"
    : "border-black/5 shadow-[0_12px_30px_rgba(15,23,42,0.05)]";
}

function readOpenCardsSnapshot(scope: OpenCardsScope): OpenCardsSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${OPEN_CARDS_CACHE_KEY}:${scope}`);
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<OpenCardsSnapshot> | null;
    if (!value || (value.activeSex !== "male" && value.activeSex !== "female")) return null;
    return { activeSex: value.activeSex, scrollY: value.scrollY,
      restoreOnNextVisit: value.restoreOnNextVisit === true, restoreRequestedAt: value.restoreRequestedAt };
  } catch {
    return null;
  }
}

function writeOpenCardsSnapshot(scope: OpenCardsScope, snapshot: OpenCardsSnapshot) {
  if (typeof window === "undefined") return;
  try {
    const current = readOpenCardsSnapshot(scope);
    window.sessionStorage.setItem(
      `${OPEN_CARDS_CACHE_KEY}:${scope}`,
      JSON.stringify({
        // Persist navigation only: a card may become restricted while this tab is away.
        activeSex: snapshot.activeSex,
        scrollY: snapshot.scrollY,
        restoreOnNextVisit:
          "restoreOnNextVisit" in snapshot ? snapshot.restoreOnNextVisit : (current?.restoreOnNextVisit ?? false),
        restoreRequestedAt:
          "restoreRequestedAt" in snapshot ? snapshot.restoreRequestedAt : current?.restoreRequestedAt,
      })
    );
  } catch {
    // ignore cache write errors
  }
}

function withPaymentCardNotice(message: string) {
  return `${message}\n${PAYMENT_CARD_UNAVAILABLE_MESSAGE}`;
}

function maskIdealTypeForPreview(value: string | null): string {
  const raw = (value ?? "").trim();
  if (!raw) return "";
  const sensitivePattern =
    /(010|@|kakao|openchat|instagram|insta|\uCE74\uD1A1|\uC624\uD508\uCC44\uD305|\uC778\uC2A4\uD0C0)/i;
  if (sensitivePattern.test(raw)) return "***";
  return raw;
}

const BIRTH_TIME_OPTIONS = [
  { key: "unknown", label: "모름", time: "괜찮아요" },
  { key: "ja", label: "자시", time: "23-1시" },
  { key: "chuk", label: "축시", time: "1-3시" },
  { key: "in", label: "인시", time: "3-5시" },
  { key: "myo", label: "묘시", time: "5-7시" },
  { key: "jin", label: "진시", time: "7-9시" },
  { key: "sa", label: "사시", time: "9-11시" },
  { key: "oh", label: "오시", time: "11-13시" },
  { key: "mi", label: "미시", time: "13-15시" },
  { key: "sin", label: "신시", time: "15-17시" },
  { key: "yu", label: "유시", time: "17-19시" },
  { key: "sul", label: "술시", time: "19-21시" },
  { key: "hae", label: "해시", time: "21-23시" },
];

const LOVE_STATE_OPTIONS = [
  "솔로",
  "썸/연락 중",
  "연애 중",
  "최근 이별",
  "재회 고민",
  "결혼 고민",
];

const LOVE_FOCUS_OPTIONS = [
  "나의 연애 성향",
  "잘 맞는 상대",
  "연애가 풀리는 시기",
  "연락과 첫 만남",
  "재회 가능성",
  "궁합 포인트",
];

const CALENDAR_OPTIONS = [
  { key: "solar", label: "양력" },
  { key: "lunar", label: "음력" },
  { key: "lunar_leap", label: "음력 윤달" },
];

const FORTUNE_GENDER_OPTIONS = [
  { key: "female", label: "여성" },
  { key: "male", label: "남성" },
  { key: "other", label: "선택 안 함" },
];

const LOVE_FORTUNE_BIRTH_YEARS = Array.from({ length: 69 }, (_, index) => String(2008 - index));
const LOVE_FORTUNE_BIRTH_MONTHS = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, "0"));
const LOVE_FORTUNE_BIRTH_DAYS = Array.from({ length: 31 }, (_, index) => String(index + 1).padStart(2, "0"));

const LOVE_FORTUNE_STEMS = ["갑", "을", "병", "정", "무", "기", "경", "신", "임", "계"];
const LOVE_FORTUNE_BRANCHES = ["자", "축", "인", "묘", "진", "사", "오", "미", "신", "유", "술", "해"];
const LOVE_FORTUNE_ELEMENTS = ["목", "화", "토", "금", "수"];

function getLoveFortuneBirthDays(year: string, month: string) {
  if (!year || !month) return LOVE_FORTUNE_BIRTH_DAYS;
  const daysInMonth = new Date(Number(year), Number(month), 0).getDate();
  return LOVE_FORTUNE_BIRTH_DAYS.slice(0, daysInMonth);
}

const RELATIONSHIP_GOAL_OPTIONS = [
  "진지한 연애",
  "가벼운 만남보다 안정감",
  "결혼까지 생각",
  "일단 좋은 사람 찾기",
  "재회/관계 회복",
  "썸을 연애로 발전",
  "첫 만남에서 자연스럽게 이어가기",
  "나와 맞는 사람 찾기",
];

const MEETING_STYLE_OPTIONS = [
  "천천히 알아가는 만남",
  "대화가 잘 맞으면 빠르게 만나보기",
  "목적이 분명한 만남",
  "아직 모르겠음",
  "상대가 먼저 다가오면 좋음",
  "대화 후 천천히 결정",
];

const PARTNER_RELATION_OPTIONS = [
  "상대 없음",
  "썸/소개팅 상대",
  "연애 중인 상대",
  "재회 고민 상대",
  "궁합만 보고 싶은 상대",
];

const LOVE_REPEAT_PATTERN_OPTIONS = [
  "아직 잘 모르겠음",
  "초반엔 잘 되다가 연락이 식어요",
  "내가 더 좋아하면 불안해져요",
  "좋은 사람보다 어려운 사람에게 끌려요",
  "표현을 아끼다가 오해를 만들어요",
  "상대가 다가오면 오히려 조심스러워져요",
];

const LOVE_CONTACT_STYLE_OPTIONS = [
  "연락은 편하게 하는 편",
  "답장이 늦으면 계속 신경 쓰임",
  "먼저 연락을 잘 못 함",
  "좋아질수록 말이 많아짐",
  "좋아질수록 오히려 조심스러워짐",
  "상대 텐션에 맞추는 편",
];

const LOVE_ANXIETY_MOMENT_OPTIONS = [
  "딱히 크게 불안한 순간은 없음",
  "상대 답장이 늦어질 때",
  "관계가 애매하게 정의되지 않을 때",
  "상대가 약속을 미룰 때",
  "내 마음이 더 커진 것 같을 때",
  "상대가 전보다 덜 다정할 때",
  "첫 만남 이후 다음 약속이 안 잡힐 때",
];

const LOVE_FORTUNE_MASCOT_SRC = "/mascot/love-fortune-cat.png";
const DEFAULT_JIMNYANG_MASCOT_SRC = "/mascot/jimnyang-guide-v2.webp";

const DETAIL_QUESTION_GROUPS = [
  {
    title: "명식 기준",
    items: ["양력/음력/윤달 여부", "태어난 시간 확실도", "출생지 또는 해외 출생 여부"],
  },
  {
    title: "연애 국면",
    items: ["현재 관계 상태", "최근 가장 큰 고민", "연애 목표", "원하는 만남 방식", "결혼/장기연애 의향"],
  },
  {
    title: "상대와 궁합",
    items: ["상대 생년월일", "상대 태어난 시간", "상대와의 관계 단계", "보고 싶은 궁합 포인트"],
  },
  {
    title: "첫 만남 행동",
    items: ["첫 연락 방식", "첫 만남 장소", "답장 텀 고민", "처음 보여주면 좋은 매력"],
  },
];

const LOVE_FORTUNE_REPORT_SECTIONS = [
  "입력 신뢰도",
  "명식 핵심 요약",
  "대운과 연애 흐름",
  "개인 패턴 적중 포인트",
  "반복되는 연애 패턴",
  "내 연애 타입",
  "끌리는 사람 vs 오래 맞는 사람",
  "이번 주 연애 타이밍",
  "첫 만남에서 바로 쓰는 처방",
  "잘 맞는 인상 카드",
  "궁합/상대 정보 포인트",
  "썸/첫 만남 행동 가이드",
  "연락 타이밍 가이드",
  "피해야 할 상대 유형",
  "첫 만남 대화 방향",
  "현실 행동 가이드",
];

function pickBySeed(seed: number, values: string[]) {
  return values[Math.abs(seed) % values.length];
}

function makeLoveFortunePreview(
  birthDate: string,
  birthTime: string,
  loveState: string,
  focus: string,
  calendarType: string,
  gender: string,
  concern: string,
  birthTimeCertainty: string = "unknown",
  relationshipGoal: string = "",
  meetingPreference: string = ""
) {
  const compact = birthDate.replace(/\D/g, "");
  const seed =
    compact.split("").reduce((sum, value) => sum + Number(value || 0), 0) +
    birthTime.length +
    loveState.length +
    focus.length +
    calendarType.length +
    gender.length +
    concern.length +
    birthTimeCertainty.length +
    relationshipGoal.length +
    meetingPreference.length;
  const month = Number(compact.slice(4, 6) || 0);
  const calendarLabel = CALENDAR_OPTIONS.find((item) => item.key === calendarType)?.label ?? "양력";
  const genderLabel = FORTUNE_GENDER_OPTIONS.find((item) => item.key === gender)?.label ?? "선택 안 함";
  const seasonTone =
    month >= 3 && month <= 5
      ? "표현이 부드럽고 첫인상을 편하게 만드는 흐름"
      : month >= 6 && month <= 8
        ? "확신이 생기면 빠르게 다가가는 뜨거운 흐름"
        : month >= 9 && month <= 11
          ? "신중하지만 한번 마음을 정하면 오래 보는 흐름"
          : "조용히 관찰하다가 깊게 빠지는 흐름";
  const timeTone =
    birthTime === "unknown"
      ? "태어난 시간을 몰라도 큰 흐름은 충분히 볼 수 있어요."
      : `${BIRTH_TIME_OPTIONS.find((item) => item.key === birthTime)?.label ?? "선택한 시간"} 기운이 더해져 감정의 온도 조절이 중요한 편이에요.`;
  const dayStem = LOVE_FORTUNE_STEMS[(seed + month) % LOVE_FORTUNE_STEMS.length];
  const dayBranch = LOVE_FORTUNE_BRANCHES[(seed + 3) % LOVE_FORTUNE_BRANCHES.length];
  const monthElement = LOVE_FORTUNE_ELEMENTS[(seed + 2) % LOVE_FORTUNE_ELEMENTS.length];
  const relationshipPalace = pickBySeed(seed + 17, ["배우자궁 안정형", "관계궁 조율형", "도화 기운 관찰형", "속도 조절형"]);

  return {
    headline: pickBySeed(seed + 11, [
      "처음엔 천천히 보지만, 맞는 결 앞에서는 오래 깊어지는 명식이에요.",
      "도화가 크게 튀기보다 관계궁이 편해질 때 마음이 열리는 흐름이에요.",
      "조건보다 대화의 온도와 약속의 안정감에서 인연이 살아나요.",
      "끌림을 오래 가게 만들려면 초반 속도보다 신뢰의 결을 봐야 해요.",
    ]),
    dayStem,
    dayBranch,
    monthElement,
    relationshipPalace,
    accuracy: `${calendarLabel} 기준으로 먼저 보고 있어요. 성별은 ${genderLabel}로 표시되며, 실제 상세 풀이에서는 절기 기준 만세력 계산과 태어난 시간 확실도를 함께 확인하는 흐름이 좋아요.`,
    expertCheck: birthTimeCertainty === "exact"
      ? "태어난 시간이 비교적 정확하다면 시주까지 반영한 연애 패턴을 더 깊게 볼 수 있어요."
      : birthTimeCertainty === "about"
        ? "태어난 시간이 대략적이면 핵심 성향은 보되, 세부 타이밍은 범위형으로 안내하는 편이 신뢰감 있어요."
        : "태어난 시간을 모를 때는 성향과 관계 패턴 중심으로 보고, 타이밍 단정은 줄이는 편이 안전해요.",
    personality: `${dayStem}${dayBranch}의 결로 보면 ${seasonTone}이 먼저 보여요. ${pickBySeed(seed, [
      "가볍게 시작해도 대화가 맞으면 마음의 집중이 빠르게 깊어지는 편입니다.",
      "상대의 태도와 말투를 세밀하게 읽고, 작은 어긋남에도 관계궁이 예민하게 반응합니다.",
      "첫인상보다 두 번째, 세 번째 만남에서 매력이 올라오는 명식입니다.",
      "처음엔 담백하지만 관계가 안정되면 애정 표현이 분명해지는 흐름입니다.",
    ])}`,
    match: pickBySeed(seed + 3, [
      "말의 온도가 부드럽고 약속을 가볍게 여기지 않는 사람이 오래 맞습니다.",
      "생활 루틴과 가치관의 리듬이 비슷한 사람에게 관계궁이 편하게 열립니다.",
      "초반에 몰아붙이기보다 여유 있게 다가오는 사람과 흐름이 좋습니다.",
      "자기 일이 있으면서도 감정 표현을 숨기지 않는 사람에게 마음이 안정됩니다.",
    ]),
    caution: `${timeTone} ${pickBySeed(seed + 7, [
      "상대 반응을 혼자 해석하기보다 짧게 확인하는 게 좋아요.",
      "처음부터 완벽한 확신을 기다리면 좋은 타이밍을 놓칠 수 있어요.",
      "호감이 있을수록 답장 속도보다 대화의 질을 보는 게 좋아요.",
      "소개팅에서는 조건보다 실제 대화 텐션을 먼저 체크해보세요.",
    ])}`,
    concernGuide: concern.trim()
      ? `입력한 고민은 "${concern.trim().slice(0, 48)}${concern.trim().length > 48 ? "..." : ""}" 쪽이에요. 상세 분석에서는 이 고민을 기준으로 타이밍, 대화 방식, 피해야 할 패턴을 나눠주면 설득력이 올라갑니다.`
      : "상세 분석에서는 지금 가장 궁금한 고민을 한 줄로 받으면 결과가 훨씬 개인화돼 보여요.",
    paidHint: focus === "잘 맞는 인상"
        ? "상세 기능에서는 내 연애 흐름에 잘 맞는 인상, 분위기, 첫 만남에서 편한 상대 특징까지 카드처럼 보여주면 좋아요."
        : "상세 기능에서는 상대 성향, 궁합 포인트, 이번 주 연애 타이밍, 관계에서 조심할 패턴까지 이어서 풀어주는 구조가 좋아요.",
    action: pickBySeed(seed + 13, [
      "처음부터 강하게 어필하기보다 생활 루틴과 대화 취향을 편하게 보여주는 쪽이 좋아요.",
      "사진보다 첫 문장과 생활권, 대화 온도가 잘 맞는 사람부터 보는 게 유리해요.",
      "조건을 너무 좁히기보다 실제 대화가 편한 후보를 먼저 확인하는 흐름이 좋아요.",
      "지금은 내 매력을 과장하기보다 오래 볼 수 있는 사람에게 신뢰를 주는 태도가 좋아요.",
    ]),
    goalGuide: relationshipGoal || meetingPreference
      ? `${relationshipGoal || "연애 목표"} 기준으로 보면 ${meetingPreference || "맞는 만남 방식"}에 맞춘 행동 제안까지 이어볼 수 있어요.`
      : "상세 풀이에서는 현재 마음의 방향과 반복 패턴을 같이 읽어야 행동 처방이 더 선명해져요.",
  };
}

type LoveFortuneHistoryReading = {
  id: string;
  status: string;
  birthDate: string;
  calendarType: string;
  gender: string;
  loveState: string | null;
  focus: string | null;
  concern: string | null;
  amount: number;
  aiResult: string | null;
  generatedAt: string | null;
  createdAt: string;
  idealFace: {
    title?: string;
    eye?: string;
    smile?: string;
    mood?: string;
    style?: string;
    firstDate?: string;
    avoid?: string;
    note?: string;
  } | null;
};

function parseLoveFortuneHistoryReport(text: string | null) {
  if (!text) return [];
  const sections: Array<{ title: string; body: string }> = [];
  let currentTitle = "상세 풀이";
  let currentLines: string[] = [];

  for (const rawLine of text.replace(/```/g, "").replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*/g, "").split(/\r?\n/)) {
    const heading = rawLine.trim().match(/^#{1,3}\s+(.+)$/);
    if (heading) {
      if (currentLines.join("\n").trim()) {
        sections.push({ title: currentTitle, body: currentLines.join("\n").trim() });
      }
      currentTitle = heading[1]?.trim() || "상세 풀이";
      currentLines = [];
      continue;
    }
    currentLines.push(rawLine);
  }

  if (currentLines.join("\n").trim()) {
    sections.push({ title: currentTitle, body: currentLines.join("\n").trim() });
  }

  return sections.length > 0 ? sections : [{ title: "상세 풀이", body: text.trim() }];
}

function AdminLoveFortunePanel() {
  const [birthYear, setBirthYear] = useState("");
  const [birthMonth, setBirthMonth] = useState("");
  const [birthDay, setBirthDay] = useState("");
  const [birthTime, setBirthTime] = useState("unknown");
  const [birthTimeCertainty, setBirthTimeCertainty] = useState("unknown");
  const [birthPlace, setBirthPlace] = useState("");
  const [calendarType, setCalendarType] = useState("solar");
  const [gender, setGender] = useState("other");
  const [loveState, setLoveState] = useState(LOVE_STATE_OPTIONS[0]);
  const [focus, setFocus] = useState(LOVE_FOCUS_OPTIONS[0]);
  const [relationshipGoal] = useState("");
  const [meetingPreference] = useState("");
  const [concern, setConcern] = useState("");
  const [repeatPattern, setRepeatPattern] = useState(LOVE_REPEAT_PATTERN_OPTIONS[0]);
  const [contactStyle, setContactStyle] = useState(LOVE_CONTACT_STYLE_OPTIONS[0]);
  const [anxietyMoment, setAnxietyMoment] = useState(LOVE_ANXIETY_MOMENT_OPTIONS[0]);
  const [partnerFeedback, setPartnerFeedback] = useState("");
  const partnerBirthDate = "";
  const partnerBirthTime = "unknown";
  const partnerRelation = PARTNER_RELATION_OPTIONS[0];
  const [detailOpen, setDetailOpen] = useState(false);
  const [fortuneStep, setFortuneStep] = useState(0);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [historyReadings, setHistoryReadings] = useState<LoveFortuneHistoryReading[]>([]);
  const [selectedHistoryReading, setSelectedHistoryReading] = useState<LoveFortuneHistoryReading | null>(null);
  const birthDayOptions = useMemo(() => getLoveFortuneBirthDays(birthYear, birthMonth), [birthMonth, birthYear]);
  const birthDate = birthYear && birthMonth && birthDay ? `${birthYear}-${birthMonth}-${birthDay}` : "";
  const canPreview = /^\d{4}-\d{2}-\d{2}$/.test(birthDate);
  const personalizedConcern = useMemo(() => {
    const lines = [
      concern.trim() ? `현재 고민: ${concern.trim()}` : "",
      repeatPattern !== LOVE_REPEAT_PATTERN_OPTIONS[0] ? `반복 패턴: ${repeatPattern}` : "",
      contactStyle !== LOVE_CONTACT_STYLE_OPTIONS[0] ? `연락 스타일: ${contactStyle}` : "",
      anxietyMoment !== LOVE_ANXIETY_MOMENT_OPTIONS[0] ? `불안해지는 순간: ${anxietyMoment}` : "",
      partnerFeedback.trim() ? `상대에게 자주 듣는 말: ${partnerFeedback.trim()}` : "",
    ].filter(Boolean);

    return lines.join("\n").slice(0, 680);
  }, [anxietyMoment, concern, contactStyle, partnerFeedback, repeatPattern]);
  const preview = canPreview
    ? makeLoveFortunePreview(
        birthDate,
        birthTime,
        loveState,
        focus,
        calendarType,
        gender,
        personalizedConcern || concern,
        birthTimeCertainty,
        relationshipGoal,
        meetingPreference
      )
    : null;

  useEffect(() => {
    if (birthDay && !birthDayOptions.includes(birthDay)) {
      setBirthDay("");
    }
  }, [birthDay, birthDayOptions]);

  const requestLoveFortuneCheckout = useCallback(async () => {
    if (!canPreview || checkoutLoading) return;
    setCheckoutLoading(true);
    setCheckoutError("");
    try {
      const res = await fetch("/api/payments/toss/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productType: "love_fortune_detail",
          birthDate,
          birthTime,
          birthTimeCertainty,
          birthPlace,
          calendarType,
          gender,
          loveState,
          focus,
          relationshipGoal,
          meetingPreference,
          concern: personalizedConcern || concern,
          partnerBirthDate,
          partnerBirthTime,
          partnerRelation,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; checkoutUrl?: string };
      if (!res.ok || !body.checkoutUrl) {
        throw new Error(withPaymentCardNotice(body.message ?? "연애운 결제를 시작하지 못했습니다."));
      }
      window.location.href = body.checkoutUrl;
    } catch (error) {
      setCheckoutError(error instanceof Error ? error.message : withPaymentCardNotice("연애운 결제를 시작하지 못했습니다."));
    } finally {
      setCheckoutLoading(false);
    }
  }, [
    birthDate,
    birthPlace,
    birthTime,
    birthTimeCertainty,
    calendarType,
    canPreview,
    checkoutLoading,
    concern,
    focus,
    gender,
    loveState,
    meetingPreference,
    personalizedConcern,
    partnerBirthDate,
    partnerBirthTime,
    partnerRelation,
    relationshipGoal,
  ]);

  const loadLoveFortuneHistory = useCallback(async (force = false) => {
    if (historyLoading || (!force && historyLoaded)) return;
    setHistoryLoading(true);
    setHistoryError("");
    try {
      const res = await fetch("/api/mypage/love-fortune", { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        readings?: LoveFortuneHistoryReading[];
      };
      if (!res.ok || !body.ok) {
        throw new Error(body.message ?? "이전 운세를 불러오지 못했습니다.");
      }
      setHistoryReadings(body.readings ?? []);
      setHistoryLoaded(true);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : "이전 운세를 불러오지 못했습니다.");
    } finally {
      setHistoryLoading(false);
    }
  }, [historyLoaded, historyLoading]);

  const calendarLabel = CALENDAR_OPTIONS.find((item) => item.key === calendarType)?.label ?? "양력";
  const genderLabel = FORTUNE_GENDER_OPTIONS.find((item) => item.key === gender)?.label ?? "선택 안 함";
  const birthTimeLabel = BIRTH_TIME_OPTIONS.find((item) => item.key === birthTime)?.label ?? "모름";
  const step = Math.min(fortuneStep, 4);
  const canShowPaidDetail = step >= 4 && Boolean(preview);
  const fortuneProgress = Math.max(1, Math.min(step + 1, 5));

  const FortuneAvatar = () => (
    <div className="fortune-avatar mt-1 h-10 w-10 shrink-0 overflow-hidden rounded-full bg-lime-50 ring-2 ring-amber-100/80">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={LOVE_FORTUNE_MASCOT_SRC}
        alt=""
        loading="lazy"
        decoding="async"
        onError={(event) => {
          event.currentTarget.onerror = null;
          event.currentTarget.src = DEFAULT_JIMNYANG_MASCOT_SRC;
        }}
        className="h-full w-full object-cover"
      />
    </div>
  );

  const renderBotBubble = (children: React.ReactNode) => (
    <div className="fortune-bubble fortune-bubble-bot flex gap-3">
      <FortuneAvatar />
      <div className="max-w-[86%] rounded-[24px] rounded-tl-md border border-amber-100/80 bg-[#fffaf0] px-4 py-3 shadow-[0_12px_28px_rgba(59,28,9,0.08)]">{children}</div>
    </div>
  );

  const renderUserBubble = (children: React.ReactNode, tone: "dark" | "rose" | "light" = "dark") => (
    <div className="fortune-bubble fortune-bubble-user flex justify-end">
      <div
        className={`max-w-[82%] rounded-[24px] rounded-tr-md px-4 py-3 ${
          tone === "rose"
            ? "bg-[#7a2f22] text-[#fff8ec] shadow-[0_12px_26px_rgba(87,39,18,0.18)]"
            : tone === "light"
              ? "bg-[#fff4dc] text-[#2b2118] shadow-[0_12px_26px_rgba(120,53,15,0.08)]"
              : "bg-[#211710] text-[#fff8ec] shadow-[0_12px_26px_rgba(0,0,0,0.16)]"
        }`}
      >
        {children}
      </div>
    </div>
  );

  return (
    <section className="fortune-room relative isolate mx-auto mb-5 max-w-2xl overflow-hidden rounded-[30px] border border-[#d6c29d] bg-[#2a2016] p-3 text-neutral-900 shadow-[0_18px_55px_rgba(69,26,3,0.18)] md:p-5">
      <style>{`
        .fortune-room::before {
          content: "";
          position: absolute;
          inset: 0;
          z-index: -2;
          background:
            radial-gradient(circle at 12% 8%, rgba(184, 122, 47, 0.24), transparent 24%),
            radial-gradient(circle at 88% 0%, rgba(120, 34, 24, 0.22), transparent 28%),
            radial-gradient(circle at 50% 118%, rgba(215, 190, 145, 0.15), transparent 34%),
            linear-gradient(145deg, #2b2118 0%, #3a2a1f 45%, #17130f 100%);
        }
        .fortune-room::after {
          content: "";
          position: absolute;
          inset: 0;
          z-index: -1;
          opacity: 0.2;
          background-image:
            linear-gradient(rgba(255,255,255,0.08) 1px, transparent 1px),
            linear-gradient(90deg, rgba(255,255,255,0.07) 1px, transparent 1px);
          background-size: 34px 34px;
          mask-image: radial-gradient(circle at center, black 0%, transparent 78%);
          pointer-events: none;
        }
        .fortune-chat-stage {
          animation: fortuneStageIn 360ms ease both;
        }
        .fortune-bubble {
          animation: fortuneBubbleIn 360ms cubic-bezier(.2,.9,.2,1) both;
        }
        .fortune-bubble-user {
          animation-name: fortuneUserBubbleIn;
        }
        .fortune-avatar {
          animation: fortuneFloat 3.4s ease-in-out infinite;
        }
        .fortune-choice {
          transition: transform 150ms ease, box-shadow 150ms ease, border-color 150ms ease, background 150ms ease;
        }
        .fortune-choice:active {
          transform: translateY(1px) scale(0.985);
        }
        @keyframes fortuneStageIn {
          from { opacity: 0; transform: translateY(10px); filter: blur(4px); }
          to { opacity: 1; transform: translateY(0); filter: blur(0); }
        }
        @keyframes fortuneBubbleIn {
          from { opacity: 0; transform: translateY(12px) scale(.98); }
          to { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes fortuneUserBubbleIn {
          from { opacity: 0; transform: translate(10px, 10px) scale(.98); }
          to { opacity: 1; transform: translate(0, 0) scale(1); }
        }
        @keyframes fortuneFloat {
          0%, 100% { transform: translateY(0) rotate(-1deg); }
          50% { transform: translateY(-4px) rotate(1deg); }
        }
      `}</style>
      <div className="mb-4 overflow-hidden rounded-[30px] border border-[#d8c39d] bg-[radial-gradient(circle_at_72%_0%,rgba(154,90,35,0.18),transparent_34%),linear-gradient(135deg,#fff8ec,#f4e5c8)] p-5 shadow-[0_18px_50px_rgba(75,46,24,0.16)]">
        <div className="flex items-start gap-4">
          <div className="fortune-avatar h-16 w-16 shrink-0 overflow-hidden rounded-[24px] bg-white/80 ring-2 ring-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={LOVE_FORTUNE_MASCOT_SRC}
              alt="도화냥"
              loading="lazy"
              decoding="async"
              onError={(event) => {
                event.currentTarget.onerror = null;
                event.currentTarget.src = DEFAULT_JIMNYANG_MASCOT_SRC;
              }}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-black tracking-[0.2em] text-[#8a2f20]">명리 · 연애</p>
            <h2 className="mt-2 text-2xl font-black leading-8 text-[#24170f]">연애 명식 풀이</h2>
            <p className="mt-2 text-sm leading-6 text-neutral-600">
              생년월일과 태어난 시간으로 명식의 결을 세우고, 사랑에서 반복되는 흐름을 봅니다.
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {["사주팔자", "오행 균형", "배우자궁", "대운 흐름"].map((item) => (
            <div key={item} className="rounded-2xl border border-[#e4d0aa] bg-[#fffaf0]/80 px-3 py-3 text-center text-xs font-black text-[#6b3f24]">
              {item}
            </div>
          ))}
        </div>
      </div>
      <div className="mb-4 overflow-hidden rounded-[24px] border border-amber-200/50 bg-[#fffaf0]/95 shadow-[0_14px_38px_rgba(0,0,0,0.12)] backdrop-blur">
        <button
          type="button"
          onClick={() => {
            const nextOpen = !historyOpen;
            setHistoryOpen(nextOpen);
            if (nextOpen) void loadLoveFortuneHistory(false);
          }}
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
        >
          <div>
            <p className="text-sm font-black text-[#2b2118]">이전 운세 보기</p>
            <p className="mt-1 text-xs font-semibold text-[#8a7353]">결제 후 생성된 연애운 결과를 이 탭에서 다시 볼 수 있어요.</p>
          </div>
          <span className="rounded-full bg-[#2b2118] px-3 py-1 text-xs font-black text-[#fff8ec]">
            {historyOpen ? "닫기" : "열기"}
          </span>
        </button>
        {historyOpen ? (
          <div className="border-t border-amber-100 px-4 pb-4">
            <div className="mt-3 flex justify-end">
              <button
                type="button"
                onClick={() => void loadLoveFortuneHistory(true)}
                disabled={historyLoading}
                className="rounded-full border border-[#d6c29d] bg-white px-3 py-1.5 text-xs font-black text-[#6b3f24] disabled:opacity-50"
              >
                {historyLoading ? "불러오는 중" : "새로고침"}
              </button>
            </div>
            {historyError ? (
              <p className="mt-3 rounded-2xl border border-red-100 bg-red-50 p-3 text-sm font-bold text-red-700">{historyError}</p>
            ) : null}
            {historyLoading && historyReadings.length === 0 ? (
              <p className="mt-3 rounded-2xl bg-white p-3 text-sm font-semibold text-neutral-500">이전 운세를 불러오는 중입니다.</p>
            ) : null}
            {!historyLoading && historyLoaded && historyReadings.length === 0 ? (
              <p className="mt-3 rounded-2xl bg-white p-3 text-sm font-semibold text-neutral-500">아직 저장된 연애운 결과가 없습니다.</p>
            ) : null}
            {historyReadings.length > 0 ? (
              <div className="mt-3 grid gap-2">
                {historyReadings.map((reading) => {
                  const generated = Boolean(reading.aiResult);
                  return (
                    <article key={reading.id} className="rounded-2xl border border-[#ead9bf] bg-white p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-sm font-black text-neutral-950">
                            {[reading.birthDate, reading.loveState, reading.focus].filter(Boolean).join(" · ") || "연애운 상세 풀이"}
                          </p>
                          <p className="mt-1 text-xs text-neutral-500">
                            {reading.amount.toLocaleString("ko-KR")}원 · {new Date(reading.createdAt).toLocaleString("ko-KR")}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setSelectedHistoryReading(reading)}
                          disabled={!generated}
                          className="rounded-full bg-neutral-950 px-3 py-1.5 text-xs font-black text-white disabled:cursor-not-allowed disabled:bg-neutral-300"
                        >
                          {generated ? "결과 보기" : "생성 전"}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
      <div className="mb-4 flex items-center justify-between gap-3 rounded-[24px] border border-amber-200/50 bg-[#fffaf0]/95 px-4 py-3 shadow-[0_14px_38px_rgba(0,0,0,0.16)] backdrop-blur">
        <div className="flex items-center gap-3">
          <div className="fortune-avatar h-12 w-12 shrink-0 overflow-hidden rounded-full bg-gradient-to-br from-lime-100 via-amber-50 to-white ring-2 ring-amber-200">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={LOVE_FORTUNE_MASCOT_SRC}
              alt="도화냥"
              loading="lazy"
              decoding="async"
              onError={(event) => {
                event.currentTarget.onerror = null;
                event.currentTarget.src = DEFAULT_JIMNYANG_MASCOT_SRC;
              }}
              className="h-full w-full object-cover"
            />
          </div>
          <div>
            <p className="text-sm font-black text-neutral-950">도화냥</p>
            <p className="text-xs font-semibold text-neutral-500">사주집처럼 하나씩 천천히 봐드릴게요</p>
          </div>
        </div>
        <div className="text-right">
          <span className="inline-flex rounded-full bg-neutral-950 px-3 py-1 text-[11px] font-black text-white">ADMIN</span>
          <p className="mt-1 text-xs font-bold text-amber-700">{fortuneProgress}/5 질문</p>
        </div>
      </div>

      <div key={step} className="fortune-chat-stage space-y-4 rounded-[26px] border border-amber-100/20 bg-white/[0.08] p-3 backdrop-blur-sm md:p-4">
        {renderBotBubble(
          <>
            <p className="text-sm leading-6 text-neutral-800">
              반가워요. 오늘은 사랑 쪽 흐름을 먼저 조용히 짚어볼게요.
            </p>
            <p className="mt-2 text-sm font-black text-neutral-950">먼저 명식의 기준이 되는 생년월일을 알려주세요.</p>
          </>
        )}

        {step === 0 ? (
          <div className="flex gap-3">
            <div className="w-9 shrink-0" />
            <div className="max-w-[86%] rounded-[24px] border border-[#d8c39d] bg-[#f6ead2] px-4 py-3 shadow-sm">
              <div className="flex flex-wrap gap-2">
                {CALENDAR_OPTIONS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setCalendarType(item.key)}
                    className={`fortune-choice rounded-full px-3 py-2 text-xs font-black ${
                      calendarType === item.key ? "bg-[#2b2118] text-[#fff8ec] shadow-md" : "bg-[#fffaf0] text-[#6b3f24] hover:bg-[#f5e4c3]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <label className="sr-only" htmlFor="love-fortune-birth-year">태어난 연도</label>
                <select
                  id="love-fortune-birth-year"
                  value={birthYear}
                  onChange={(event) => setBirthYear(event.target.value)}
                  className="h-12 rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-3 text-sm font-black text-[#2b2118] outline-none focus:border-[#8a2f20]"
                >
                  <option value="">년도</option>
                  {LOVE_FORTUNE_BIRTH_YEARS.map((year) => (
                    <option key={year} value={year}>{year}년</option>
                  ))}
                </select>
                <label className="sr-only" htmlFor="love-fortune-birth-month">태어난 월</label>
                <select
                  id="love-fortune-birth-month"
                  value={birthMonth}
                  onChange={(event) => setBirthMonth(event.target.value)}
                  className="h-12 rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-3 text-sm font-black text-[#2b2118] outline-none focus:border-[#8a2f20]"
                >
                  <option value="">월</option>
                  {LOVE_FORTUNE_BIRTH_MONTHS.map((month) => (
                    <option key={month} value={month}>{Number(month)}월</option>
                  ))}
                </select>
                <label className="sr-only" htmlFor="love-fortune-birth-day">태어난 일</label>
                <select
                  id="love-fortune-birth-day"
                  value={birthDay}
                  onChange={(event) => setBirthDay(event.target.value)}
                  className="h-12 rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-3 text-sm font-black text-[#2b2118] outline-none focus:border-[#8a2f20]"
                >
                  <option value="">일</option>
                  {birthDayOptions.map((day) => (
                    <option key={day} value={day}>{Number(day)}일</option>
                  ))}
                </select>
              </div>
              <p className="mt-2 text-xs font-semibold text-[#8a7353]">이 생년월일을 기준으로 명식의 큰 줄기를 세웁니다.</p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                {FORTUNE_GENDER_OPTIONS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setGender(item.key)}
                    className={`fortune-choice rounded-2xl border px-3 py-3 text-sm font-black ${
                      gender === item.key
                        ? "border-[#2b2118] bg-[#2b2118] text-[#fff8ec] shadow-md"
                        : "border-[#d6c29d] bg-[#fffaf0] text-[#6b3f24] hover:border-[#8a2f20] hover:bg-[#f5e4c3]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={!canPreview}
                onClick={() => setFortuneStep(1)}
                className="mt-3 h-11 w-full rounded-2xl bg-neutral-950 text-sm font-black text-white disabled:cursor-not-allowed disabled:bg-neutral-300"
              >
                다음
              </button>
            </div>
          </div>
        ) : (
          renderUserBubble(<p className="text-sm font-bold">{calendarLabel} · {birthDate} · {genderLabel}</p>)
        )}

        {step >= 1 ? (
          <>
            {renderBotBubble(
              <>
                <p className="text-sm font-black text-neutral-950">태어난 시간은 아세요?</p>
                <p className="mt-1 text-xs leading-5 text-neutral-500">모르면 ‘모름’을 고르셔도 됩니다. 다시 한 번 정확도를 묻지 않아요.</p>
              </>
            )}
            {step === 1 ? (
              <div className="flex gap-3">
                <div className="w-9 shrink-0" />
                <div className="max-w-[86%] rounded-[24px] border border-[#d8c39d] bg-[#f6ead2] px-4 py-3 shadow-sm">
                  <div className="grid grid-cols-3 gap-2">
                    {BIRTH_TIME_OPTIONS.map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => {
                          setBirthTime(item.key);
                          setBirthTimeCertainty(item.key === "unknown" ? "unknown" : "exact");
                        }}
                    className={`fortune-choice rounded-2xl border px-2 py-2 text-center ${
                      birthTime === item.key
                        ? "border-neutral-950 bg-neutral-950 text-white shadow-md"
                        : "border-[#d6c29d] bg-[#fffaf0] text-[#4a3323] hover:border-[#8a2f20] hover:bg-[#f5e4c3]"
                    }`}
                  >
                        <span className="block text-sm font-black">{item.label}</span>
                        <span className={`mt-0.5 block text-[11px] ${birthTime === item.key ? "text-white/70" : "text-neutral-400"}`}>{item.time}</span>
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    value={birthPlace}
                    onChange={(event) => setBirthPlace(event.target.value.slice(0, 40))}
                    placeholder="태어난 지역도 알면 입력해 주세요"
                    className="mt-3 h-11 w-full rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-4 text-sm font-semibold text-[#2b2118] outline-none placeholder:text-[#9b8463] focus:border-[#8a2f20]"
                  />
                  <button
                    type="button"
                    onClick={() => setFortuneStep(2)}
                    className="mt-3 h-11 w-full rounded-2xl bg-neutral-950 text-sm font-black text-white"
                  >
                    다음
                  </button>
                </div>
              </div>
            ) : (
              renderUserBubble(<p className="text-sm font-bold">{birthTimeLabel}{birthPlace ? ` · ${birthPlace}` : ""}</p>, "light")
            )}
          </>
        ) : null}

        {step >= 2 ? (
          <>
            {renderBotBubble(
              <>
                <p className="text-sm font-black text-neutral-950">지금 마음의 자리는 어디에 가까워요?</p>
                <p className="mt-1 text-xs leading-5 text-neutral-500">같은 명식도 지금 놓인 관계의 자리마다 풀이의 초점이 달라집니다.</p>
              </>
            )}
            {step === 2 ? (
              <div className="flex gap-3">
                <div className="w-9 shrink-0" />
                <div className="max-w-[86%] rounded-[24px] border border-[#d8c39d] bg-[#f6ead2] px-4 py-3 shadow-sm">
                  <div className="grid gap-2">
                    <select
                      value={loveState}
                      onChange={(event) => setLoveState(event.target.value)}
                      className="h-11 rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-3 text-sm font-semibold text-[#2b2118] outline-none focus:border-[#8a2f20]"
                    >
                      {LOVE_STATE_OPTIONS.map((option) => <option key={option}>{option}</option>)}
                    </select>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFortuneStep(3)}
                    className="mt-3 h-11 w-full rounded-2xl bg-neutral-950 text-sm font-black text-white"
                  >
                    다음
                  </button>
                </div>
              </div>
            ) : (
              renderUserBubble(
                <>
                  <p className="text-sm font-bold">{loveState}</p>
                </>,
                "rose"
              )
            )}
          </>
        ) : null}

        {step >= 3 ? (
          <>
            {renderBotBubble(
              <>
                <p className="text-sm font-black text-neutral-950">마지막으로, 뭐가 제일 궁금해요?</p>
                <p className="mt-1 text-xs leading-5 text-neutral-500">직접 적어준 고민을 중심으로 풀이가 달라집니다.</p>
              </>
            )}
            {step === 3 ? (
              <div className="flex gap-3">
                <div className="w-9 shrink-0" />
                <div className="max-w-[86%] rounded-[24px] border border-[#d8c39d] bg-[#f6ead2] px-4 py-3 shadow-sm">
                  <select
                    value={focus}
                    onChange={(event) => setFocus(event.target.value)}
                    className="h-11 w-full rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-3 text-sm font-semibold text-[#2b2118] outline-none focus:border-[#8a2f20]"
                  >
                    {LOVE_FOCUS_OPTIONS.map((option) => <option key={option}>{option}</option>)}
                  </select>
                  <textarea
                    value={concern}
                    onChange={(event) => setConcern(event.target.value.slice(0, 140))}
                    placeholder="예: 마음이 커질수록 불안해져요"
                    className="mt-3 min-h-[84px] w-full rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-4 py-3 text-sm font-semibold leading-6 text-[#2b2118] outline-none placeholder:text-[#9b8463] focus:border-[#8a2f20]"
                  />
                  <div className="mt-3 grid gap-2">
                    <label className="text-[11px] font-black text-[#8a7353]">자주 반복되는 결이 있다면</label>
                    <select
                      value={repeatPattern}
                      onChange={(event) => setRepeatPattern(event.target.value)}
                      className="h-11 rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-3 text-sm font-semibold text-[#2b2118] outline-none focus:border-[#8a2f20]"
                    >
                      {LOVE_REPEAT_PATTERN_OPTIONS.map((option) => <option key={option}>{option}</option>)}
                    </select>
                    <input
                      type="text"
                      value={partnerFeedback}
                      onChange={(event) => setPartnerFeedback(event.target.value.slice(0, 70))}
                      placeholder="상대에게 자주 들은 말이 있다면 (선택)"
                      className="h-11 rounded-2xl border border-[#d6c29d] bg-[#fffaf0] px-3 text-sm font-semibold text-[#2b2118] outline-none placeholder:text-[#9b8463] focus:border-[#8a2f20]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setFortuneStep(4)}
                    className="mt-3 h-11 w-full rounded-2xl bg-[#2b2118] text-sm font-black text-[#fff8ec]"
                  >
                    명식 맛보기 보기
                  </button>
                </div>
              </div>
            ) : (
              renderUserBubble(
                <>
                  <p className="text-sm font-bold">{focus}</p>
                  {concern.trim() ? <p className="mt-1 text-xs text-white/80">{concern.trim()}</p> : null}
                  {repeatPattern !== LOVE_REPEAT_PATTERN_OPTIONS[0] ? (
                    <p className="mt-1 text-xs text-white/70">{repeatPattern}</p>
                  ) : null}
                </>,
                "rose"
              )
            )}
          </>
        ) : null}

        {canShowPaidDetail && preview ? (
          <>
            {renderBotBubble(
              <>
                <p className="text-xs font-black text-[#8a2f20]">명식 맛보기</p>
                <p className="mt-2 text-xl font-black leading-8 text-neutral-950">{preview.headline}</p>
                <div className="mt-4 space-y-2">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="rounded-2xl border border-[#e1caa1] bg-[#fff8ec] p-3 text-center">
                      <p className="text-[11px] font-black text-[#8a2f20]">일간</p>
                      <p className="mt-1 text-xl font-black text-[#2b2118]">{preview.dayStem}{preview.dayBranch}</p>
                    </div>
                    <div className="rounded-2xl border border-[#e1caa1] bg-[#fff8ec] p-3 text-center">
                      <p className="text-[11px] font-black text-[#8a2f20]">월 기운</p>
                      <p className="mt-1 text-xl font-black text-[#9a5a23]">{preview.monthElement}</p>
                    </div>
                    <div className="rounded-2xl border border-[#e1caa1] bg-[#fff8ec] p-3 text-center">
                      <p className="text-[11px] font-black text-[#8a2f20]">관계궁</p>
                      <p className="mt-1 text-base font-black text-[#2b2118]">{preview.relationshipPalace}</p>
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#fff8ec] p-3">
                    <p className="text-xs font-black text-[#8a2f20]">연애 결</p>
                    <p className="mt-1 text-sm leading-6 text-[#4a3323]">{preview.personality}</p>
                  </div>
                  <div className="rounded-2xl bg-[#fff8ec] p-3">
                    <p className="text-xs font-black text-[#9a5a23]">반복 결</p>
                    <p className="mt-1 text-sm leading-6 text-[#4a3323]">
                      {repeatPattern !== LOVE_REPEAT_PATTERN_OPTIONS[0] ? repeatPattern : "아직 반복 패턴은 넓게 볼게요."}
                      {contactStyle !== LOVE_CONTACT_STYLE_OPTIONS[0] ? ` 연락은 ${contactStyle} 쪽으로 반영합니다.` : ""}
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#fff8ec] p-3">
                    <p className="text-xs font-black text-[#315f55]">잘 맞는 상대</p>
                    <p className="mt-1 text-sm leading-6 text-[#4a3323]">{preview.match}</p>
                  </div>
                  <div className="rounded-2xl bg-[#fff8ec] p-3">
                    <p className="text-xs font-black text-[#5c4a2f]">풀이 처방</p>
                    <p className="mt-1 text-sm leading-6 text-[#4a3323]">{preview.action}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailOpen((value) => !value)}
                  className="mt-4 h-12 w-full rounded-2xl bg-neutral-950 text-sm font-black text-white shadow-[0_14px_32px_rgba(0,0,0,0.18)]"
                >
                  {detailOpen ? "상세 닫기" : "내 상세 연애운에서 열리는 것 보기"}
                </button>
              </>
            )}

            {detailOpen ? (
              <>
                {renderBotBubble(
                  <>
                    <p className="text-sm font-black text-neutral-950">상세 풀이에서는 여기까지 열려요.</p>
                    <p className="mt-1 text-xs leading-5 text-neutral-500">
                      맛보기는 명식의 첫 결만 보여드립니다. 상세 풀이에서는 일간, 오행 균형, 배우자궁, 대운 흐름을 묶어서 내 연애가 반복해서 막히는 지점까지 풀어드립니다.
                    </p>
                    <div className="mt-3 overflow-hidden rounded-[22px] border border-amber-100 bg-[#fff8ec]">
                      <div className="border-b border-amber-100 px-4 py-3">
                        <p className="text-xs font-black text-amber-700">상세에서 잠금 해제</p>
                        <p className="mt-1 text-sm font-black leading-6 text-neutral-950">“왜 나는 이 패턴이 반복될까?”를 사주 결로 끝까지 짚어요.</p>
                      </div>
                      <div className="grid gap-2 p-3 text-xs leading-5 text-neutral-600 sm:grid-cols-2">
                        {[
                          "일간과 배우자궁으로 보는 내 연애의 기본 결",
                          "사주 흐름으로 정리한 나와 오래 맞는 배우자 얼굴상",
                          "오행 균형에서 보이는 끌림과 불안의 원인",
                          "대운/세운으로 보는 만남이 열리는 시기",
                          "첫 연락, 첫 만남, 피해야 할 말까지 현실 처방",
                        ].map((item) => (
                          <div key={item} className="rounded-2xl bg-white px-3 py-2 font-bold">
                            잠금 · {item}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {LOVE_FORTUNE_REPORT_SECTIONS.slice(0, 8).map((section, index) => (
                        <span
                          key={section}
                          className={`rounded-full px-3 py-1 text-xs font-bold ${
                            index < 3 ? "bg-neutral-100 text-neutral-800" : "bg-neutral-100/70 text-neutral-400 blur-[1px]"
                          }`}
                        >
                          {section}
                        </span>
                      ))}
                    </div>
                    <div className="mt-3 rounded-[20px] border border-neutral-100 bg-neutral-50 px-4 py-3">
                      <p className="text-xs font-black text-neutral-700">입력한 정보 그대로 상세 풀이에 사용돼요.</p>
                      <p className="mt-1 text-xs leading-5 text-neutral-500">
                        생년월일, 태어난 시간, 현재 연애 상태, 고민 패턴을 다시 입력할 필요 없이 바로 결제로 이어집니다.
                      </p>
                    </div>
                    <div className="mt-4 rounded-[22px] border border-neutral-200 bg-neutral-950 p-4 text-white">
                      <p className="text-sm font-black">상세 연애운 9,900원</p>
                      <p className="mt-2 text-base font-black leading-7">
                        내 연애 패턴, 오래 맞는 상대, 배우자 얼굴상, 사랑 타이밍을 한 번에 열어볼게요.
                      </p>
                      <p className="mt-1 text-xs leading-5 text-white/70">
                        결제 완료 후 결과 페이지에서 바로 상세 풀이가 생성되고, 마이페이지에도 저장돼요.
                      </p>
                      <p className="mt-1 text-xs leading-5 text-white/60">{preview.paidHint}</p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => void requestLoveFortuneCheckout()}
                          disabled={checkoutLoading}
                          className="rounded-full bg-[#8a2f20] px-4 py-2 text-sm font-black text-[#fff8ec] shadow-[0_12px_26px_rgba(87,39,18,0.28)] disabled:cursor-not-allowed disabled:bg-neutral-500"
                        >
                          {checkoutLoading ? "결제 준비 중..." : "9,900원으로 상세 풀이 보기"}
                        </button>
                      </div>
                    </div>
                  </>
                )}
                <details className="ml-12 rounded-[18px] border border-neutral-200 bg-white p-3 text-xs leading-5 text-neutral-500">
                  <summary className="cursor-pointer font-black text-neutral-800">유료 이용/환불 기준</summary>
                  <p className="mt-2">연애운 상세 분석은 결제 후 입력 정보를 바탕으로 상세 풀이 생성이 시작되는 디지털 콘텐츠입니다.</p>
                  <p className="mt-1">결제만 완료되고 분석이 생성되지 않은 경우 오픈카톡으로 확인 후 취소/환불을 도와드릴 수 있어요.</p>
                  <p className="mt-1">분석 결과가 생성된 뒤에는 콘텐츠 제공이 완료된 상태라 단순 변심 환불이 제한될 수 있습니다.</p>
                </details>
              </>
            ) : null}

            {checkoutError ? (
              <p className="ml-12 rounded-[18px] border border-red-100 bg-red-50 p-3 text-sm font-semibold text-red-700">{checkoutError}</p>
            ) : null}
            <p className="ml-12 text-[11px] leading-5 text-neutral-400">재미와 자기 이해를 위한 참고용 결과입니다. 실제 만남과 선택은 본인의 판단을 우선해 주세요.</p>
          </>
        ) : null}

        {step > 0 ? (
          <button
            type="button"
            onClick={() => {
              setFortuneStep(Math.max(0, step - 1));
              setDetailOpen(false);
            }}
            className="ml-12 rounded-full bg-white px-3 py-1.5 text-[11px] font-black text-neutral-500 shadow-sm"
          >
            이전 질문으로
          </button>
        ) : null}
      </div>
      {selectedHistoryReading ? (() => {
        const reading = selectedHistoryReading;
        const sections = parseLoveFortuneHistoryReport(reading.aiResult);
        const ideal = reading.idealFace ?? {};
        return (
          <div className="fixed inset-0 z-[90] overflow-y-auto bg-black/60 px-3 py-6 backdrop-blur-sm">
            <div className="mx-auto max-w-3xl overflow-hidden rounded-[30px] border border-[#d8c5a5] bg-[#f7efe2] text-[#2b2118] shadow-2xl">
              <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[#d8c5a5] bg-[#fff7e8]/95 px-4 py-3 backdrop-blur">
                <div>
                  <p className="text-xs font-black tracking-[0.2em] text-[#9a5a23]">이전 연애운</p>
                  <h3 className="mt-1 text-lg font-black text-stone-950">
                    {[reading.birthDate, reading.loveState, reading.focus].filter(Boolean).join(" · ") || "내 연애운 상세 풀이"}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedHistoryReading(null)}
                  className="rounded-full bg-[#2b2118] px-4 py-2 text-sm font-black text-[#f6d9a8]"
                >
                  닫기
                </button>
              </div>

              <div className="space-y-4 p-4 sm:p-6">
                <section className="rounded-[26px] border border-rose-100 bg-white p-4">
                  <p className="text-xs font-black tracking-[0.16em] text-rose-700">배우자 얼굴상</p>
                  <h4 className="mt-2 text-2xl font-black text-stone-950">{String(ideal.title ?? "나와 오래 맞기 쉬운 인상")}</h4>
                  <p className="mt-2 text-sm leading-6 text-stone-600">{String(ideal.mood ?? "급하지 않고 신뢰가 쌓이는 분위기")}</p>
                  <div className="mt-3 grid gap-2 text-sm leading-6 text-stone-700 sm:grid-cols-2">
                    <p className="rounded-2xl bg-rose-50 p-3">눈매 · {String(ideal.eye ?? "편안하게 오래 마주볼 수 있는 눈매")}</p>
                    <p className="rounded-2xl bg-rose-50 p-3">미소 · {String(ideal.smile ?? "담백하지만 따뜻한 미소")}</p>
                    <p className="rounded-2xl bg-rose-50 p-3">스타일 · {String(ideal.style ?? "깔끔한 기본 스타일")}</p>
                    <p className="rounded-2xl bg-amber-50 p-3 text-amber-900">첫 만남 · {String(ideal.firstDate ?? "대화가 편한 사람")}</p>
                  </div>
                </section>

                {sections.map((section, index) => (
                  <section
                    key={`${reading.id}-history-${section.title}-${index}`}
                    className={`rounded-[24px] border p-5 ${
                      index === 0 ? "border-[#d8c5a5] bg-white" : "border-[#e7d8bd] bg-[#fffaf2]"
                    }`}
                  >
                    <div className="flex items-center gap-3 border-b border-[#ead9bf] pb-3">
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#2b2118] text-xs font-black text-[#f6d9a8]">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      <h4 className="text-base font-black text-stone-950">{section.title}</h4>
                    </div>
                    <div className="mt-4 whitespace-pre-wrap text-[15px] leading-8 text-stone-700">{section.body}</div>
                  </section>
                ))}
              </div>
            </div>
          </div>
        );
      })() : null}
    </section>
  );
}

async function fetchBySex(
  sex: DatingSex,
  _offsetLegacy: number,
  cursorCreatedAt: string | null,
  cursorId: string | null
) {
  const params = new URLSearchParams({ sex, limit: String(PAGE_SIZE) });
  if (cursorCreatedAt) params.set("cursorCreatedAt", cursorCreatedAt);
  if (cursorId) params.set("cursorId", cursorId);
  const res = await fetch(`/api/dating/cards/list?${params.toString()}`, { cache: "no-store" });
  if (!res.ok) throw new Error("failed to load open cards");
  return (await res.json()) as OpenCardsListResponse;
}

function acceptsOpenCardsAudience(scope: OpenCardsScope, audience: OpenCardsAudience | undefined) {
  return Boolean(audience) && (scope === "guest" ? audience?.status === "guest" : audience?.status !== "guest");
}

export default function OpenCardsPage() {
  return <Suspense fallback={<p className="p-6 text-sm text-neutral-500">불러오는 중...</p>}><OpenCardsContent /></Suspense>;
}

function OpenCardsContent() {
  const searchParams = useSearchParams();
  const supabase = useMemo(() => createClient(), []);
  const [restoredSnapshot, setRestoredSnapshot] = useState<OpenCardsSnapshot | null>(null);
  const [snapshotReady, setSnapshotReady] = useState(false);
  const [openCardsScope, setOpenCardsScope] = useState<OpenCardsScope | null>(null);
  const openCardsScopeRef = useRef<OpenCardsScope | null>(null);
  const [activeSex, setActiveSex] = useState<DatingSex>("female");
  const [cardsAudience, setCardsAudience] = useState<OpenCardsAudience | null>(null);
  const [viewerSexSaving, setViewerSexSaving] = useState(false);
  const [viewerSexError, setViewerSexError] = useState("");
  const [openCardMatchGuideOpen, setOpenCardMatchGuideOpen] = useState(false);
  const [males, setMales] = useState<PublicCard[]>([]);
  const [females, setFemales] = useState<PublicCard[]>([]);
  const [maleCursorCreatedAt, setMaleCursorCreatedAt] = useState<string | null>(null);
  const [maleCursorId, setMaleCursorId] = useState<string | null>(null);
  const [femaleCursorCreatedAt, setFemaleCursorCreatedAt] = useState<string | null>(null);
  const [femaleCursorId, setFemaleCursorId] = useState<string | null>(null);
  const [maleHasMore, setMaleHasMore] = useState(true);
  const [femaleHasMore, setFemaleHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [queueStats, setQueueStats] = useState<QueueStats | null>(null);
  const [paidItems, setPaidItems] = useState<PaidCard[]>([]);
  const [, setMoreViewStatus] = useState<{
    loggedIn: boolean;
    male: MoreViewStatus;
    female: MoreViewStatus;
  }>({
    loggedIn: false,
    male: "none",
    female: "none",
  });
  const [, setMoreViewMale] = useState<PublicCard[]>([]);
  const [, setMoreViewFemale] = useState<PublicCard[]>([]);
  const [tick, setTick] = useState(0);
  const [swipeLoading, setSwipeLoading] = useState(true);
  const [swipeRefreshing, setSwipeRefreshing] = useState(false);
  const [swipeSubmitting, setSwipeSubmitting] = useState(false);
  const [swipeMessage, setSwipeMessage] = useState("");
  const [swipeImgFailed, setSwipeImgFailed] = useState(false);
  const [swipeState, setSwipeState] = useState<SwipeState>({
    loggedIn: false,
    canSwipe: false,
    remaining: 0,
    limit: 7,
    candidate: null,
    reason: null,
  });
  const activeSexRef = useRef<DatingSex>(activeSex);
  const initialCardsRequestRef = useRef(0);
  const initialCardsStartedRef = useRef(false);
  const secondaryCardsRequestRef = useRef(0);
  const profilePresenceRequestRef = useRef(0);
  const [paidCardsError, setPaidCardsError] = useState("");
  const [paidCardsLoading, setPaidCardsLoading] = useState(false);
  const loadedOpenCardSexesRef = useRef<Record<DatingSex, boolean>>({ male: false, female: false });
  const swipeCacheRef = useRef<Partial<Record<"male" | "female", SwipeState>>>({});
  const swipeRequestIdRef = useRef({ male: 0, female: 0 });
  const [viewerLoggedIn, setViewerLoggedIn] = useState(false);
  const paidRegistration = usePaidRegistrationStatus(viewerLoggedIn);
  const [viewerSessionReady, setViewerSessionReady] = useState(false);
  const [viewerSessionError, setViewerSessionError] = useState(false);
  const viewerSessionRetryRef = useRef<(() => void) | null>(null);
  const [viewerPhoneVerified, setViewerPhoneVerified] = useState(false);
  const [draftUserId, setDraftUserId] = useState<string | null>(null);
  const profileDraft = useDatingDraftResume(draftUserId, supabase.auth);
  const [myOpenCards, setMyOpenCards] = useState<MyOpenCard[]>([]);
  const [homeProfilePresenceReady, setHomeProfilePresenceReady] = useState(false);
  const [openCardPresenceReady, setOpenCardPresenceReady] = useState(false);
  const [openCardPresenceError, setOpenCardPresenceError] = useState(false);
  const [hasActiveOneOnOneProfile, setHasActiveOneOnOneProfile] = useState(false);
  const [reactivatingHomeOpenCardId, setReactivatingHomeOpenCardId] = useState("");
  const [boostingFirstQueueCardId, setBoostingFirstQueueCardId] = useState("");
  const [swipeSubscription, setSwipeSubscriptionStatus] = useState<(SwipeSubscriptionStatus & { userId: string }) | null>(null);
  const swipeSubscriptionStatus = viewerLoggedIn && swipeSubscription?.userId === draftUserId ? swipeSubscription : null;
  const [swipeSubscriptionLoading, setSwipeSubscriptionLoading] = useState(false);
  const [swipePremiumGuideOpen, setSwipePremiumGuideOpen] = useState(false);
  const [homeAdLink, setHomeAdLink] = useState<HomeAdLinkSetting | null>(null);
  const [reelsListings, setReelsListings] = useState<ReelsDatingListing[]>([]);
  const [reelsListingsLoading, setReelsListingsLoading] = useState(false);
  const [selectedReelsListing, setSelectedReelsListing] = useState<ReelsDatingListing | null>(null);
  const [reelsApplySubmitting, setReelsApplySubmitting] = useState(false);
  const [reelsApplyError, setReelsApplyError] = useState("");
  const [reelsApplyDone, setReelsApplyDone] = useState("");
  const [reelsApplyPhoto, setReelsApplyPhoto] = useState<File | null>(null);
  const [reelsApplyForm, setReelsApplyForm] = useState({
    age: "",
    height_cm: "",
    region: "",
    job: "",
    training_years: "",
    instagram_id: "",
    intro_text: "",
    consent: false,
  });
  const [homeFeatureTab, setHomeFeatureTab] = useState<HomeFeatureTab>(
    () => parseHomeFeatureTab(searchParams.get("tab")) ?? "open_cards"
  );
  const [contactHomeNotice, setContactHomeNotice] = useState<{ viewerId: string; matchId: string; hasReply: boolean; returning: boolean } | null>(null);
  const [openCardOneOnOneEntry, setOpenCardOneOnOneEntry] = useState<(OpenCardOneOnOneEntry & { viewerId: string }) | null>(null);
  const contactNoticeViewer = homeFeatureTab === "open_cards" && viewerSessionReady && viewerLoggedIn &&
    viewerPhoneVerified && !viewerSessionError ? draftUserId : null;
  const [noticeVisit, setNoticeVisit] = useState(0);
  useEffect(() => {
    if (!contactNoticeViewer) return;
    // A backgrounded tab can have outdated pending counts. Re-read the same
    // lightweight, viewer-scoped endpoint on return, never poll the full inbox.
    let lastRead = Date.now();
    const resume = () => {
      if (document.visibilityState !== "visible" || Date.now() - lastRead < 12_000) return;
      lastRead = Date.now();
      setNoticeVisit(visit => visit + 1);
    };
    const restore = (event: PageTransitionEvent) => { if (event.persisted) resume(); };
    window.addEventListener("pageshow", restore);
    document.addEventListener("visibilitychange", resume);
    return () => {
      window.removeEventListener("pageshow", restore);
      document.removeEventListener("visibilitychange", resume);
    };
  }, [contactNoticeViewer]);
  useEffect(() => {
    setContactHomeNotice(null);
    setOpenCardOneOnOneEntry(null);
    if (!contactNoticeViewer) return;
    const controller = new AbortController();
    void fetchClientJson<Partial<OpenCardOneOnOneEntry> & { matchId?: unknown; hasReply?: boolean }>("/api/dating/1on1/contact-home-notice?entry=1", {
      cache: "no-store",
      signal: controller.signal,
      headers: { "X-Jimtul-Viewer": contactNoticeViewer },
    }, 5000).then(({ response, body }) => {
      if (!response.ok || !body || controller.signal.aborted ||
          openCardsScopeRef.current !== `member:${contactNoticeViewer}`) return;
      const hasIncoming = body.hasIncoming === true;
      const count = body.incomingCount;
      const recent = body.recentIncomingCount;
      let suggestion = body.suggestion === "nearby" || body.suggestion === "profile" ? body.suggestion : null;
      try {
        if (suggestion && sessionStorage.getItem(`open-card-1on1-entry:${contactNoticeViewer}:${suggestion}`)) suggestion = null;
      } catch { /* Optional suggestions do not depend on browser storage. */ }
      if (hasIncoming || suggestion) setOpenCardOneOnOneEntry({
        viewerId: contactNoticeViewer, hasIncoming, suggestion,
        ...(body.returning === true ? { returning: true } : {}),
        incomingCount: typeof count === "number" && Number.isSafeInteger(count) && count > 0 ? count : null,
        ...(hasIncoming && typeof count === "number" && Number.isSafeInteger(count) && typeof recent === "number" &&
          Number.isSafeInteger(recent) && recent > 0 && recent <= count ? { recentIncomingCount: recent } : {}),
      });
      const matchId = normalizeOneOnOneMatchId(body.matchId);
      if (!matchId) return;
      try {
        if (sessionStorage.getItem(contactHomeDismissKey(contactNoticeViewer, matchId))) return;
      } catch { /* Privacy mode may disable storage. */ }
      setContactHomeNotice({ viewerId: contactNoticeViewer, matchId, hasReply: body.hasReply === true, returning: body.returning === true });
    }).catch(() => { /* This optional notice cannot hold up the home feed. */ });
    return () => controller.abort();
  }, [contactNoticeViewer, noticeVisit]);
  const homeFeatureTabRef = useRef(homeFeatureTab);
  useLayoutEffect(() => {
    homeFeatureTabRef.current = homeFeatureTab;
    // A late open-card response must not overwrite a newly opened tab/sex.
    if (homeFeatureTab !== "open_cards") secondaryCardsRequestRef.current += 1;
  }, [homeFeatureTab]);
  const [arrivedFromDatingOnboarding, setArrivedFromDatingOnboarding] = useState(false);
  const [isAdminPreviewUser, setIsAdminPreviewUser] = useState(false);
  const [adminPreviewResolved, setAdminPreviewResolved] = useState(false);
  const [oneOnOneHomeLoading, setOneOnOneHomeLoading] = useState(false);
  const [oneOnOneHomeError, setOneOnOneHomeError] = useState("");
  const [oneOnOneHomeBase, setOneOnOneHome] = useState<OneOnOneHomeState | null>(null);
  const [oneOnOneHomeViewerId, setOneOnOneHomeViewerId] = useState<string | null>(null);
  const [oneOnOneRecommendations, setOneOnOneRecommendations] = useState<OneOnOneHomeState["recommendations"]>([]);
  const [oneOnOneRecommendationsLoading, setOneOnOneRecommendationsLoading] = useState(false);
  const [previewFocus, setPreviewFocus] = useState<{ viewer: string; id: string } | null>(null);
  const [oneOnOneRecommendationsError, setOneOnOneRecommendationsError] = useState("");
  const oneOnOneHome = useMemo(() => viewerLoggedIn && draftUserId && oneOnOneHomeViewerId === draftUserId && oneOnOneHomeBase
    ? { ...oneOnOneHomeBase, recommendations: oneOnOneRecommendations } : null,
  [viewerLoggedIn, draftUserId, oneOnOneHomeViewerId, oneOnOneHomeBase, oneOnOneRecommendations]);
  const oneOnOneHomeRequest = useMemo(() => createLatestRequest(), []);
  const oneOnOneRecommendationsRequest = useMemo(() => createLatestRequest(), []);
  const [processingOneOnOneMatchIds, setProcessingOneOnOneMatchIds] = useState<string[]>([]);
  const oneOnOneMatchActionLocksRef = useRef<Set<string>>(new Set());
  const oneOnOneContactCheckoutLocksRef = useRef<Set<string>>(new Set());
  const pendingSexTabScrollRef = useRef<number | null>(null);
  const [processingOneOnOneContactIds, setProcessingOneOnOneContactIds] = useState<string[]>([]);
  const [processingOneOnOneNudgeIds, setProcessingOneOnOneNudgeIds] = useState<string[]>([]);
  const [processingOneOnOneAutoKeys, setProcessingOneOnOneAutoKeys] = useState<string[]>([]);
  const [oneOnOneActionNotice, setOneOnOneActionNotice] = useState("");
  const [oneOnOneMutualNoticeId, setOneOnOneMutualNoticeId] = useState<string | null>(null);
  const [refreshingOneOnOneRecommendationIds, setRefreshingOneOnOneRecommendationIds] = useState<string[]>([]);
  const { confirmOneOnOneRefresh, refreshConfirmationDialog } = useOneOnOneRefreshConfirmation();
  const [oneOnOneRefreshNotice, setOneOnOneRefreshNotice] = useState<OneOnOneRefreshNotice | null>(null);
  const oneOnOneRefreshLocksRef = useRef<Set<string>>(new Set());
  const oneOnOneRefreshNeedsReloadRef = useRef(false);
  const oneOnOneReplaceIdentityRef = useRef<string | null>(null);

  useEffect(() => {
    activeSexRef.current = activeSex;
  }, [activeSex]);

  useEffect(() => {
    const url = new URL(window.location.href);
    const requestedTab = parseHomeFeatureTab(url.searchParams.get("tab"));
    if (requestedTab !== "one_on_one") setPreviewFocus(null);
    setHomeFeatureTab(requestedTab ?? "open_cards");
    if (!requestedTab) setArrivedFromDatingOnboarding(false);
    if (url.searchParams.get("from") === "onboarding") {
      setArrivedFromDatingOnboarding(true);
      url.searchParams.delete("from");
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    }
  }, [searchParams]);

  useLayoutEffect(() => {
    const scrollY = pendingSexTabScrollRef.current;
    if (scrollY === null) return;
    pendingSexTabScrollRef.current = null;
    window.scrollTo({ top: scrollY, behavior: "auto" });
  }, [activeSex]);

  useEffect(() => {
    if (!openCardsScope) return;
    // A landing-page preview is a one-time list choice, never the viewer's own sex.
    const { hash, pathname, search } = window.location;
    const preview = hash === "#preview-men" ? "male" : hash === "#preview-women" ? "female" : null;
    if (preview) window.history.replaceState(null, "", pathname + search);
    const snapshot = readOpenCardsSnapshot(openCardsScope);
    if (preview && openCardsScope === "guest") {
      setActiveSex(preview);
      activeSexRef.current = preview;
    } else if (snapshot) {
      setRestoredSnapshot(snapshot);
      setActiveSex(snapshot.activeSex);
      activeSexRef.current = snapshot.activeSex;
    }
    setSnapshotReady(true);
  }, [openCardsScope]);

  useEffect(() => {
    const timer = window.setInterval(() => setTick((v) => v + 1), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!queueStats) return;
    window.dispatchEvent(
      new CustomEvent(DATING_REACTION_COUNT_EVENT, {
        detail: {
          count: Number(queueStats.today_dating_reactions_count ?? queueStats.recent_open_card_applications_24h_count ?? 0),
        },
      })
    );
  }, [queueStats]);

  useEffect(() => {
    let cancelled = false;

    fetch("/api/admin/me", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { isAdmin?: boolean }) => {
        if (!cancelled) setIsAdminPreviewUser(Boolean(data.isAdmin));
      })
      .catch(() => {
        if (!cancelled) setIsAdminPreviewUser(false);
      })
      .finally(() => {
        if (!cancelled) setAdminPreviewResolved(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleHomeFeatureTabChange = useCallback((nextTab: HomeFeatureTab) => {
    if (nextTab !== "one_on_one") setPreviewFocus(null);
    else if (homeFeatureTab !== nextTab) {
      // Don't paint the previous deck during the frame before the tab's read starts.
      setOneOnOneRecommendations([]);
      setOneOnOneRecommendationsLoading(true);
    }
    setHomeFeatureTab(nextTab);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", nextTab);
    // Next copies its internal history state and notifies useSearchParams.
    // Passing history.state back would bypass that notification (__NA/_N).
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [homeFeatureTab]);

  useEffect(() => {
    if (adminPreviewResolved && !isAdminPreviewUser && homeFeatureTab === "love_fortune") {
      handleHomeFeatureTabChange("open_cards");
    }
  }, [adminPreviewResolved, handleHomeFeatureTabChange, homeFeatureTab, isAdminPreviewUser]);

  useEffect(() => {
    if (homeFeatureTab !== "open_cards") return;
    let cancelled = false;
    setReelsListingsLoading(true);

    fetch("/api/dating/reels/listings", { cache: "no-store" })
      .then((res) => res.json())
      .then((data: { items?: ReelsDatingListing[] }) => {
        if (!cancelled) setReelsListings(Array.isArray(data.items) ? data.items : []);
      })
      .catch(() => {
        if (!cancelled) setReelsListings([]);
      })
      .finally(() => {
        if (!cancelled) setReelsListingsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [homeFeatureTab]);

  useEffect(() => {
    let cancelled = false;

    fetch("/api/site/ad-inquiry")
      .then((res) => res.json())
      .then((data: Partial<HomeAdLinkSetting>) => {
        if (cancelled) return;
        const title = data.title?.trim() || data.cta?.trim() || "";
        const linkUrl = data.linkUrl?.trim() || "";
        if (data.enabled === false || !title || !linkUrl) {
          setHomeAdLink(null);
          return;
        }
        setHomeAdLink({
          enabled: true,
          title,
          description: data.description?.trim() || "",
          cta: data.cta?.trim() || "",
          linkUrl,
          badge: data.badge?.trim() || "",
          theme: data.theme ?? "emerald",
        });
      })
      .catch(() => {
        if (!cancelled) setHomeAdLink(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const recovery = createViewerSessionRecovery({
      auth: supabase.auth,
      onState: (state) => {
        const nextScope: OpenCardsScope | null = state.status === "authenticated" && state.userId
          ? `member:${state.userId}` : state.status === "guest" ? "guest" : null;
        if (openCardsScopeRef.current !== nextScope) {
          // Invalidate in-flight card reads before the old account can publish
          // a late response or save its UI under the next account's scope.
          openCardsScopeRef.current = nextScope;
          initialCardsRequestRef.current += 1;
          secondaryCardsRequestRef.current += 1;
          swipeRequestIdRef.current.male += 1;
          swipeRequestIdRef.current.female += 1;
          swipeCacheRef.current = {};
          initialCardsStartedRef.current = false;
          loadedOpenCardSexesRef.current = { male: false, female: false };
          setOpenCardsScope(nextScope);
          setSnapshotReady(false);
          setRestoredSnapshot(null);
          setCardsAudience(null);
          setLoading(true);
          activeSexRef.current = "female";
          setActiveSex("female");
          setMales([]); setFemales([]);
          setMaleCursorCreatedAt(null); setMaleCursorId(null);
          setFemaleCursorCreatedAt(null); setFemaleCursorId(null);
          setMaleHasMore(true); setFemaleHasMore(true);
          setPaidItems([]); setMoreViewMale([]); setMoreViewFemale([]);
          setQueueStats(null);
          setSwipeState({ loggedIn: false, canSwipe: false, remaining: 0, limit: 7, candidate: null, reason: null });
          setSwipeMessage(""); setSwipeLoading(true); setSwipeRefreshing(false); setSwipeSubmitting(false);
        }
        oneOnOneReplaceIdentityRef.current = state.status === "authenticated" ? state.userId : null;
        setViewerLoggedIn(state.status === "authenticated");
        setDraftUserId(state.userId);
        setViewerSessionReady(state.status !== "checking");
        setViewerSessionError(state.status === "error");
      },
      onIdentityChange: () => {
        oneOnOneReplaceIdentityRef.current = null;
        oneOnOneHomeRequest.cancel();
        oneOnOneRecommendationsRequest.cancel();
        setOneOnOneHome(null);
        setOneOnOneHomeViewerId(null);
        setOneOnOneRecommendations([]);
        setOneOnOneRecommendationsError("");
        setOneOnOneRecommendationsLoading(false);
        setOneOnOneHomeError("");
        setOneOnOneHomeLoading(false);
        setOneOnOneActionNotice("");
        setOneOnOneMutualNoticeId(null);
        // Discard all component-local member data at an account boundary.
        window.location.reload();
      },
    });
    viewerSessionRetryRef.current = recovery.retry;
    const onVisible = () => { if (document.visibilityState === "visible") recovery.recoverOnReturn(); };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      // A browser-restored page may predate a sign-out or switch in another tab.
      openCardsScopeRef.current = null;
      setOpenCardsScope(null);
      window.location.reload();
    };
    // Defer Auth reads outside React setup and Auth event callbacks.
    queueMicrotask(recovery.start);
    window.addEventListener("focus", recovery.recoverOnReturn);
    window.addEventListener("online", recovery.recoverOnReturn);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      recovery.stop();
      oneOnOneHomeRequest.cancel();
      oneOnOneRecommendationsRequest.cancel();
      viewerSessionRetryRef.current = null;
      window.removeEventListener("focus", recovery.recoverOnReturn);
      window.removeEventListener("online", recovery.recoverOnReturn);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [supabase, oneOnOneHomeRequest, oneOnOneRecommendationsRequest]);

  useEffect(() => {
    const controller = new AbortController();
    setViewerPhoneVerified(false);
    if (draftUserId) {
      void fetchClientJson<{ profile?: { phone_verified?: boolean } }>(
        "/api/mypage/summary?profileOnly=1", { cache: "no-store", signal: controller.signal }
      ).then(({ response, body }) => {
        if (!controller.signal.aborted && response.ok) setViewerPhoneVerified(body?.profile?.phone_verified === true);
      }).catch(() => { /* No phone-verification claim on a failed read. */ });
    }
    return () => controller.abort();
  }, [draftUserId]);

  const reloadMyOpenCards = useCallback(async () => {
    const requestId = ++profilePresenceRequestRef.current;
    const isCurrent = () => requestId === profilePresenceRequestRef.current;
    setOpenCardPresenceError(false);
    if (!viewerLoggedIn) {
      setMyOpenCards([]);
      setHasActiveOneOnOneProfile(false);
      setHomeProfilePresenceReady(false);
      setOpenCardPresenceReady(false);
      return;
    }

    setHomeProfilePresenceReady(false);
    setOpenCardPresenceReady(false);
    const [openReady, oneOnOneReady] = await Promise.all([
      readDatingJson<{ items?: MyOpenCard[] }>("/api/dating/cards/my").then((body) => {
        const ready = Array.isArray(body?.items);
        if (isCurrent()) {
          setMyOpenCards(Array.isArray(body?.items) ? body.items : []);
          setOpenCardPresenceReady(ready);
          setOpenCardPresenceError(!ready);
        }
        return ready;
      }),
      readDatingJson<{ activeRequestStatus?: string | null }>("/api/dating/1on1/write-status").then((body) => {
        if (isCurrent()) setHasActiveOneOnOneProfile(Boolean(body?.activeRequestStatus));
        return body !== null;
      }),
    ]);
    if (isCurrent()) setHomeProfilePresenceReady(openReady && oneOnOneReady);
  }, [viewerLoggedIn]);

  useEffect(() => {
    void reloadMyOpenCards();
    return () => { profilePresenceRequestRef.current += 1; };
  }, [reloadMyOpenCards]);

  useEffect(() => {
    if (!viewerLoggedIn || !draftUserId) {
      setSwipeSubscriptionStatus(null);
      return;
    }
    if (homeFeatureTab !== "quick_match") return;

    let cancelled = false;
    const loadSwipeSubscriptionStatus = async () => {
      setSwipeSubscriptionLoading(true);
      try {
        const res = await fetch("/api/dating/cards/swipe/subscription", { cache: "no-store" });
        const body = (await res.json().catch(() => ({}))) as SwipeSubscriptionStatus & { ok?: boolean; message?: string };
        if (!res.ok) {
          throw new Error(body.message ?? body.error ?? "빠른매칭 플러스 상태를 불러오지 못했습니다.");
        }
        if (cancelled) return;
        setSwipeSubscriptionStatus({
          userId: draftUserId,
          status:
            body.status === "active" || body.status === "pending" || body.status === "none" ? body.status : "none",
          lovePassActive: body.lovePassActive === true,
          dailyLimit: Math.max(1, Number(body.dailyLimit ?? 5)),
          baseLimit: Math.max(1, Number(body.baseLimit ?? 5)),
          premiumLimit: Math.max(1, Number(body.premiumLimit ?? SWIPE_PREMIUM_DAILY_LIMIT)),
          priceKrw: Math.max(0, Number(body.priceKrw ?? SWIPE_PREMIUM_PRICE_KRW)),
          durationDays: Math.max(1, Number(body.durationDays ?? SWIPE_PREMIUM_DURATION_DAYS)),
          activeSubscription: body.activeSubscription ?? null,
          pendingSubscription: body.pendingSubscription ?? null,
        });
        if (body.lovePassActive === true) setSwipePremiumGuideOpen(false);
      } catch (error) {
        if (!cancelled) setSwipeSubscriptionStatus(null);
        console.error("swipe subscription status load failed", error);
      } finally {
        if (!cancelled) setSwipeSubscriptionLoading(false);
      }
    };

    void loadSwipeSubscriptionStatus();
    return () => {
      cancelled = true;
    };
  }, [viewerLoggedIn, draftUserId, homeFeatureTab]);

  const reloadOneOnOneHome = useCallback(async (fresh = true, requireUpdated = false, keepBrowsing = false) => {
    if (!viewerLoggedIn || !draftUserId) {
      oneOnOneHomeRequest.cancel();
      oneOnOneRecommendationsRequest.cancel();
      setOneOnOneHome(null);
      setOneOnOneHomeViewerId(null);
      setOneOnOneRecommendations([]);
      setOneOnOneRecommendationsError("");
      setOneOnOneRecommendationsLoading(false);
      setOneOnOneHomeError("");
      setOneOnOneHomeLoading(false);
      if (requireUpdated) throw new Error("로그인 상태를 다시 확인해 주세요.");
      return;
    }

    let updated = false;
    let recommendationsUpdated = false;
    // Keep authenticated match/contact reads independent of recommendation outages.
    // Both coordinators still discard late reads after logout or a newer request.
    await Promise.all([oneOnOneHomeRequest.run({
      replace: fresh,
      start: () => { if (!keepBrowsing) setOneOnOneHomeLoading(true); setOneOnOneHomeError(""); },
      load: async (signal) => {
        const [statusRead, cardsRead, matchesRead] = await Promise.allSettled([
          fetchClientJson<NonNullable<OneOnOneHomeState["status"]> & { loggedIn?: boolean; error?: string }>("/api/dating/1on1/write-status", { cache: "no-store", signal }, 15000),
          fetchClientJson<{ items?: OneOnOneHomeState["myCards"]; plus?: OneOnOneHomeState["plus"]; has_sent_request?: boolean | null; error?: string }>("/api/dating/1on1/my?participation=1", { cache: "no-store", signal }, 15000),
          fetchClientJson<{ items?: OneOnOneHomeState["matches"]; error?: string }>("/api/dating/1on1/matches/my", { cache: "no-store", signal }, 15000),
        ]);
        const { profileStatus, profileCards, matches } = resolveOneOnOneHomeReads(statusRead, cardsRead, matchesRead);
        return {
          status: profileStatus,
          myCards: profileCards?.items ?? [],
          profileCardsAvailable: profileCards !== null,
          profileError: !profileStatus || !profileCards ? "내 1:1 프로필 정보를 불러오지 못했어요." : "",
          hasSentRequest: typeof profileCards?.has_sent_request === "boolean" ? profileCards.has_sent_request : null,
          matches,
          recommendations: [],
          plus: profileCards?.plus && typeof profileCards.plus === "object" ? profileCards.plus : null,
        } satisfies OneOnOneHomeState;
      },
      commit: (value) => { setOneOnOneHome(value); setOneOnOneHomeViewerId(draftUserId); updated = true; },
      fail: (error) => {
        setOneOnOneHome(null);
        setOneOnOneHomeViewerId(null);
        setOneOnOneHomeError(error instanceof Error ? error.message : "1:1 정보를 불러오지 못했습니다.");
      },
      finish: () => setOneOnOneHomeLoading(false),
    }), keepBrowsing ? Promise.resolve() : oneOnOneRecommendationsRequest.run({
      replace: fresh,
      start: () => {
        setOneOnOneRecommendationsLoading(true);
        setOneOnOneRecommendationsError("");
        setOneOnOneRecommendations([]);
      },
      load: async (signal) => {
        const { response, body } = await fetchClientJson<unknown>(
          "/api/dating/1on1/recommendations/my", { cache: "no-store", signal }, 15000,
        );
        // Authentication/permission failures are not treated as a partial outage.
        if (response.status === 401 || response.status === 403) {
          throw new Error("one_on_one_auth_required");
        }
        if (!response.ok || !isOneOnOneRecommendationPayload(body)) {
          throw new Error("후보 조회 응답을 확인하지 못했어요.");
        }
        return (body as { items: OneOnOneHomeState["recommendations"] }).items;
      },
      commit: (items) => {
        setOneOnOneRecommendations(items.map(orderBrowseGroup));
        recommendationsUpdated = true;
        // This authoritative candidate/quota read resolves an uncertain refresh,
        // independently of the separate profile/matching summary request.
        oneOnOneRefreshNeedsReloadRef.current = false;
      },
      fail: (error) => {
        if (error instanceof Error && error.message === "one_on_one_auth_required") {
          setOneOnOneHomeError("로그인 상태와 이용 권한을 다시 확인해 주세요.");
        }
        setOneOnOneRecommendationsError("추천 후보를 불러오지 못했어요. 잠시 후 다시 확인해 주세요.");
      },
      finish: () => setOneOnOneRecommendationsLoading(false),
    })]);
    if (requireUpdated && (!updated || !recommendationsUpdated)) throw new Error("새 후보 명단을 불러오지 못했어요.");
  }, [viewerLoggedIn, draftUserId, oneOnOneHomeRequest, oneOnOneRecommendationsRequest]);

  const reloadOneOnOneRecommendationsOnly = useCallback(async () => {
    if (!viewerLoggedIn || !draftUserId || oneOnOneReplaceIdentityRef.current !== draftUserId) throw new Error("로그인 상태를 다시 확인해 주세요.");
    let updated = false;
    await oneOnOneRecommendationsRequest.run({
      replace: true,
      start: () => { setOneOnOneRecommendationsLoading(true); setOneOnOneRecommendationsError(""); },
      load: async (signal) => {
        const { response, body } = await fetchClientJson<unknown>(
          "/api/dating/1on1/recommendations/my", { cache: "no-store", signal }, 15000,
        );
        if (response.status === 401 || response.status === 403) throw new Error("one_on_one_auth_required");
        if (!response.ok || !isOneOnOneRecommendationPayload(body)) throw new Error("후보 조회 응답을 확인하지 못했어요.");
        return (body as { items: OneOnOneHomeState["recommendations"] }).items;
      },
      commit: (items) => {
        if (oneOnOneReplaceIdentityRef.current !== draftUserId) return;
        setOneOnOneRecommendations(old => items.map(item => reconcileBrowseGroup(item, old.find(g => g.source_card_id === item.source_card_id))));
        oneOnOneRefreshNeedsReloadRef.current = false;
        updated = true;
      },
      fail: (error) => {
        if (oneOnOneReplaceIdentityRef.current !== draftUserId) return;
        setOneOnOneRecommendations([]);
        setOneOnOneRecommendationsError("추천 후보를 불러오지 못했어요. 잠시 후 다시 확인해 주세요.");
        if (error instanceof Error && error.message === "one_on_one_auth_required") {
          oneOnOneHomeRequest.cancel();
          setOneOnOneHome(null);
          setOneOnOneHomeViewerId(null);
          setOneOnOneHomeLoading(false);
          setOneOnOneHomeError("로그인 상태와 이용 권한을 다시 확인해 주세요.");
        }
      },
      finish: () => setOneOnOneRecommendationsLoading(false),
    });
    if (!updated) throw new Error("새 후보 명단을 불러오지 못했어요.");
  }, [viewerLoggedIn, draftUserId, oneOnOneHomeRequest, oneOnOneRecommendationsRequest]);

  const { replace: replaceOneOnOneCandidate, busy: singleRefreshBusy, notice: singleRefreshNotice } = useOneOnOneCandidateReplace({
    identity: oneOnOneReplaceIdentityRef, viewerId: draftUserId, locks: oneOnOneRefreshLocksRef,
    needsReload: oneOnOneRefreshNeedsReloadRef, reload: reloadOneOnOneRecommendationsOnly,
    onReadFailure: setOneOnOneRecommendationsError,
  });

  useEffect(() => {
    if (homeFeatureTab === "one_on_one") void reloadOneOnOneHome(false);
  }, [homeFeatureTab, reloadOneOnOneHome]);

  const handleHideOneOnOneCandidate = (candidateId: string) => {
    // Called only after the server persisted the preference. Cancel stale reads
    // before removing it locally; never alter requests, contacts, or refresh quota.
    oneOnOneRecommendationsRequest.cancel();
    setOneOnOneRecommendations(groups => groups.map(group => ({
      ...group,
      recommendations: group.recommendations?.filter(card => card.id !== candidateId),
      admin_recommendations: group.admin_recommendations?.filter(card => card.id !== candidateId),
      favorite_candidates: group.favorite_candidates?.filter(card => card.id !== candidateId),
      hidden_candidate_ids: [...new Set([...(group.hidden_candidate_ids ?? []), candidateId])],
    })));
    setOneOnOneRecommendationsLoading(false);
    setOneOnOneActionNotice("후보를 숨겼어요. 빈자리는 바로 채워지지 않아요. 기존 요청·매칭은 그대로 유지돼요.");
  };

  const handleOneOnOneFavoriteChanged = (sourceCardId: string, candidateId: string, favorite: boolean) => {
    // Acknowledged by the existing API; no extra reads, matching action or quota changes.
    oneOnOneRecommendationsRequest.cancel();
    setOneOnOneRecommendations(groups => groups.map(group => {
      if (group.source_card_id !== sourceCardId) return group;
      const candidate = [...(group.recommendations ?? []), ...(group.admin_recommendations ?? []), ...(group.favorite_candidates ?? [])]
        .find(card => card.id === candidateId);
      const kept = (group.favorite_candidates ?? []).filter(card => card.id !== candidateId);
      return { ...group, favorite_candidates: favorite && candidate && !group.hidden_candidate_ids?.includes(candidateId) ? [...kept, candidate] : kept };
    }));
    setOneOnOneRecommendationsLoading(false);
  };

  useEffect(() => {
    if (!snapshotReady || !openCardsScope || openCardsScopeRef.current !== openCardsScope) return;
    writeOpenCardsSnapshot(openCardsScope, { activeSex, scrollY: window.scrollY });
  }, [activeSex, openCardsScope, snapshotReady]);

  useEffect(() => {
    if (loading || !openCardsScope || openCardsScopeRef.current !== openCardsScope || !restoredSnapshot?.restoreOnNextVisit) return;
    const requestedAt = Number(restoredSnapshot.restoreRequestedAt ?? 0);
    const restoreIsFresh = requestedAt > 0 && Date.now() - requestedAt <= 30 * 60 * 1000;
    writeOpenCardsSnapshot(openCardsScope, {
      ...restoredSnapshot,
      restoreOnNextVisit: false,
      restoreRequestedAt: undefined,
    });
    if (!restoreIsFresh) return;
    const restore = window.requestAnimationFrame(() => {
      if (openCardsScopeRef.current === openCardsScope) window.scrollTo({ top: restoredSnapshot.scrollY ?? 0, behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(restore);
  }, [loading, openCardsScope, restoredSnapshot]);

  useEffect(() => {
    if (!snapshotReady || !openCardsScope) return;
    const saveSnapshot = () => {
      if (openCardsScopeRef.current !== openCardsScope) return;
      writeOpenCardsSnapshot(openCardsScope, { activeSex, scrollY: window.scrollY });
    };

    window.addEventListener("pagehide", saveSnapshot);
    return () => window.removeEventListener("pagehide", saveSnapshot);
  }, [activeSex, openCardsScope, snapshotReady]);

  const rememberOpenCardsScroll = useCallback(() => {
    const scope = openCardsScopeRef.current;
    if (!scope) return;
    writeOpenCardsSnapshot(scope, {
      activeSex: activeSexRef.current, scrollY: window.scrollY,
      restoreOnNextVisit: true, restoreRequestedAt: Date.now(),
    });
  }, []);

  const refreshSecondary = useCallback(async (preferredSex?: DatingSex) => {
    const scope = openCardsScopeRef.current;
    if (!scope || homeFeatureTabRef.current !== "open_cards") return;
    const visibleSex = preferredSex ?? activeSexRef.current;
    const requestId = ++secondaryCardsRequestRef.current;
    const isCurrent = () => openCardsScopeRef.current === scope && homeFeatureTabRef.current === "open_cards" && requestId === secondaryCardsRequestRef.current;
    setPaidCardsLoading(true);
    setPaidCardsError("");
    // Settle independently: queue/more-view delays must not hide paid cards.
    await Promise.all([
      readDatingJson<QueueStats>("/api/dating/cards/queue-stats").then((body) => {
        if (isCurrent()) setQueueStats(body);
      }),
      readDatingJson<{ items?: PaidCard[] }>(`/api/dating/paid/list?sex=${visibleSex}`).then((body) => {
        if (!isCurrent()) return;
        setPaidItems(Array.isArray(body?.items) ? body.items : []);
        setPaidCardsError(Array.isArray(body?.items) ? "" : "대기 없이 등록 카드를 불러오지 못했습니다.");
        setPaidCardsLoading(false);
      }),
      readDatingJson<MoreViewStatusResponse>("/api/dating/cards/more-view/status").then(async (body) => {
        if (!isCurrent()) return;
        const nextStatus = {
          loggedIn: body?.loggedIn === true,
          male: body?.male ?? "none",
          female: body?.female ?? "none",
        };
        setMoreViewStatus(nextStatus);
        setMoreViewMale([]);
        setMoreViewFemale([]);
        if (scope === "guest" || nextStatus[visibleSex] !== "approved") return;
        const cards = await readDatingJson<{ items?: PublicCard[] }>(`/api/dating/cards/more-view/list?sex=${visibleSex}`);
        if (!isCurrent()) return;
        const setItems = visibleSex === "male" ? setMoreViewMale : setMoreViewFemale;
        setItems(Array.isArray(cards?.items) ? cards.items : []);
      }),
    ]);
  }, []);

  const loadInitial = useCallback(
    async (options?: { silent?: boolean; sex?: DatingSex }) => {
      const scope = openCardsScopeRef.current;
      if (!scope) return;
      const requestId = ++initialCardsRequestRef.current;
      secondaryCardsRequestRef.current += 1;
      if (!options?.silent) {
        setLoading(true);
      }
      try {
        const requestedSex = options?.sex ?? activeSexRef.current;
        const result = await fetchBySex(requestedSex, 0, null, null);
        if (openCardsScopeRef.current !== scope || requestId !== initialCardsRequestRef.current) return;
        if (!acceptsOpenCardsAudience(scope, result.audience)) {
          secondaryCardsRequestRef.current += 1;
          swipeRequestIdRef.current.male += 1;
          swipeRequestIdRef.current.female += 1;
          swipeCacheRef.current = {};
          loadedOpenCardSexesRef.current = { male: false, female: false };
          setCardsAudience(null);
          setMales([]); setFemales([]);
          setPaidItems([]); setMoreViewMale([]); setMoreViewFemale([]);
          setLoading(false);
          return;
        }
        const audience = result.audience ?? null;
        const effectiveSex = audience?.targetSex ?? requestedSex;
        setCardsAudience(audience);
        setViewerSexError("");

        if (audience && (audience.status === "missing" || audience.status === "conflict" || audience.status === "unavailable")) {
          setMales([]);
          setFemales([]);
          setMaleHasMore(false);
          setFemaleHasMore(false);
          loadedOpenCardSexesRef.current = { male: false, female: false };
        } else if (effectiveSex === "male") {
          setActiveSex("male");
          setMales(result.items ?? []);
          setMaleCursorCreatedAt(result.nextCursorCreatedAt ?? null);
          setMaleCursorId(result.nextCursorId ?? null);
          setMaleHasMore(Boolean(result.hasMore));
          loadedOpenCardSexesRef.current.male = true;
          if (audience?.status === "resolved" && !audience.canSwitchSex) {
            setFemales([]);
            setFemaleHasMore(false);
            loadedOpenCardSexesRef.current.female = false;
          }
        } else {
          setActiveSex("female");
          setFemales(result.items ?? []);
          setFemaleCursorCreatedAt(result.nextCursorCreatedAt ?? null);
          setFemaleCursorId(result.nextCursorId ?? null);
          setFemaleHasMore(Boolean(result.hasMore));
          loadedOpenCardSexesRef.current.female = true;
          if (audience?.status === "resolved" && !audience.canSwitchSex) {
            setMales([]);
            setMaleHasMore(false);
            loadedOpenCardSexesRef.current.male = false;
          }
        }
        setLoading(false);
        activeSexRef.current = effectiveSex;
        void refreshSecondary(effectiveSex);
      } catch (e) {
        if (openCardsScopeRef.current !== scope || requestId !== initialCardsRequestRef.current) return;
        console.error("open cards load failed", e);
        setLoading(false);
      }
    },
    [refreshSecondary]
  );

  const handleOpenCardSexChange = useCallback(
    async (nextSex: DatingSex) => {
      if (cardsAudience?.canSwitchSex !== true || activeSexRef.current === nextSex) return;
      pendingSexTabScrollRef.current = window.scrollY;
      setActiveSex(nextSex);
      activeSexRef.current = nextSex;
      if (loadedOpenCardSexesRef.current[nextSex]) {
        initialCardsRequestRef.current += 1;
        setLoading(false);
        void refreshSecondary(nextSex);
        return;
      }
      await loadInitial({ sex: nextSex });
    },
    [cardsAudience?.canSwitchSex, loadInitial, refreshSecondary]
  );

  const handleViewerSexSelection = useCallback(
    async (viewerSex: DatingSex) => {
      if (viewerSexSaving) return;
      setViewerSexSaving(true);
      setViewerSexError("");
      try {
        const res = await fetch("/api/dating/cards/viewer-sex", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sex: viewerSex }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string; targetSex?: DatingSex };
        if (!res.ok || !body.targetSex) throw new Error(body.error ?? "성별 정보를 저장하지 못했습니다.");
        loadedOpenCardSexesRef.current = { male: false, female: false };
        await loadInitial({ sex: body.targetSex });
      } catch (error) {
        setViewerSexError(error instanceof Error ? error.message : "성별 정보를 저장하지 못했습니다.");
      } finally {
        setViewerSexSaving(false);
      }
    },
    [loadInitial, viewerSexSaving]
  );

  const handleReactivateHomeOpenCard = useCallback(
    async (cardId: string) => {
      if (!cardId || reactivatingHomeOpenCardId) return;
      setReactivatingHomeOpenCardId(cardId);
      try {
        const res = await fetch(`/api/dating/cards/my/${encodeURIComponent(cardId)}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "reactivate" }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        if (!res.ok) {
          alert(body.error ?? "기존 오픈카드를 다시 등록하지 못했습니다.");
          return;
        }
        await Promise.all([reloadMyOpenCards(), refreshSecondary(), loadInitial({ silent: true })]);
        alert(body.message ?? "기존 오픈카드를 다시 대기열에 등록했습니다.");
      } finally {
        setReactivatingHomeOpenCardId("");
      }
    },
    [loadInitial, reactivatingHomeOpenCardId, refreshSecondary, reloadMyOpenCards]
  );

  const handleFirstQueueBoost = useCallback(
    async (cardId: string) => {
      if (!cardId || boostingFirstQueueCardId) return;
      setBoostingFirstQueueCardId(cardId);
      try {
        const res = await fetch(`/api/dating/cards/my/${encodeURIComponent(cardId)}/first-queue-boost`, {
          method: "POST",
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
        if (!res.ok) {
          alert(body.error ?? "순번을 앞당기지 못했습니다.");
          return;
        }
        await Promise.all([reloadMyOpenCards(), refreshSecondary(), loadInitial({ silent: true })]);
        alert(body.message ?? "오픈카드 순번을 30명 앞당겼습니다.");
      } finally {
        setBoostingFirstQueueCardId("");
      }
    },
    [boostingFirstQueueCardId, loadInitial, refreshSecondary, reloadMyOpenCards]
  );

  useEffect(() => {
    if (!snapshotReady) return;
    // Keep the first common audience lookup, and preserve loaded pages on tab return.
    if (initialCardsStartedRef.current && homeFeatureTab !== "open_cards") return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (initialCardsStartedRef.current && (loadedOpenCardSexesRef.current.male || loadedOpenCardSexesRef.current.female)) {
        void refreshSecondary();
        return;
      }
      initialCardsStartedRef.current = true;
      void loadInitial();
    });
    return () => { cancelled = true; };
  }, [snapshotReady, loadInitial, refreshSecondary, homeFeatureTab]);

  useEffect(() => {
    if (!openCardsScope || homeFeatureTab !== "open_cards") return;
    const SECONDARY_POLL_INTERVAL_MS = 5 * 60_000;
    const SECONDARY_FOCUS_REFRESH_GAP_MS = 60_000;
    const controller = new AbortController();
    let lastPolledAt = 0;
    let inFlight = false;

    const pollSecondaryStatus = async () => {
      if (openCardsScopeRef.current !== openCardsScope || controller.signal.aborted || inFlight || document.visibilityState !== "visible") return;
      inFlight = true;
      lastPolledAt = Date.now();
      const version = secondaryCardsRequestRef.current;
      const visibleSex = activeSexRef.current;
      const isCurrent = () => !controller.signal.aborted && homeFeatureTabRef.current === "open_cards"
        && openCardsScopeRef.current === openCardsScope && version === secondaryCardsRequestRef.current && visibleSex === activeSexRef.current;

      try {
        const [mvStatusRes, qsRes] = await Promise.all([
          fetch("/api/dating/cards/more-view/status", { cache: "no-store", signal: controller.signal }),
          fetch("/api/dating/cards/queue-stats", { cache: "no-store", signal: controller.signal }),
        ]);
        if (!isCurrent()) return;
        if (qsRes.ok) {
          const qsBody = (await qsRes.json()) as QueueStats;
          if (isCurrent()) setQueueStats(qsBody);
        }
        if (!mvStatusRes.ok || !isCurrent()) return;
        const mvStatusBody = (await mvStatusRes.json()) as MoreViewStatusResponse;
        if (!isCurrent()) return;
        const nextStatus = {
          loggedIn: mvStatusBody.loggedIn === true,
          male: mvStatusBody.male ?? "none",
          female: mvStatusBody.female ?? "none",
        };
        setMoreViewStatus(nextStatus);
        const enforcedTarget =
          cardsAudience?.status === "resolved" && cardsAudience.canSwitchSex === false
            ? cardsAudience.targetSex
            : null;
        const allowed = !enforcedTarget || enforcedTarget === visibleSex;
        const setItems = visibleSex === "male" ? setMoreViewMale : setMoreViewFemale;
        // Refresh only the visible sex, preserving server-side audience enforcement.
        if (openCardsScope !== "guest" && allowed && nextStatus[visibleSex] === "approved") {
          const res = await fetch(`/api/dating/cards/more-view/list?sex=${visibleSex}`, {
            cache: "no-store", signal: controller.signal,
          });
          if (res.ok && isCurrent()) {
            const body = (await res.json()) as { items?: PublicCard[] };
            if (isCurrent()) setItems(Array.isArray(body.items) ? body.items : []);
          }
        } else if (isCurrent()) {
          setItems([]);
        }
      } catch {
        // Preserve current cards on failed/aborted background reads.
      } finally {
        inFlight = false;
      }
    };

    const timer = window.setInterval(() => {
      void pollSecondaryStatus();
    }, SECONDARY_POLL_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastPolledAt < SECONDARY_FOCUS_REFRESH_GAP_MS) return;
      void pollSecondaryStatus();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [cardsAudience, homeFeatureTab, openCardsScope]);

  const loadMoreMale = useCallback(async () => {
    const scope = openCardsScopeRef.current;
    const version = initialCardsRequestRef.current;
    if (!scope || !maleHasMore) return;
    try {
      const m = await fetchBySex("male", 0, maleCursorCreatedAt, maleCursorId);
      if (openCardsScopeRef.current !== scope || initialCardsRequestRef.current !== version || !acceptsOpenCardsAudience(scope, m.audience)) return;
      setMales((prev) => appendDistinctOpenCards(prev, m.items ?? []));
      setMaleCursorCreatedAt(m.nextCursorCreatedAt ?? null);
      setMaleCursorId(m.nextCursorId ?? null);
      setMaleHasMore(Boolean(m.hasMore));
    } catch (e) {
      console.error("open cards load more male failed", e);
    }
  }, [maleHasMore, maleCursorCreatedAt, maleCursorId]);

  const loadMoreFemale = useCallback(async () => {
    const scope = openCardsScopeRef.current;
    const version = initialCardsRequestRef.current;
    if (!scope || !femaleHasMore) return;
    try {
      const f = await fetchBySex("female", 0, femaleCursorCreatedAt, femaleCursorId);
      if (openCardsScopeRef.current !== scope || initialCardsRequestRef.current !== version || !acceptsOpenCardsAudience(scope, f.audience)) return;
      setFemales((prev) => appendDistinctOpenCards(prev, f.items ?? []));
      setFemaleCursorCreatedAt(f.nextCursorCreatedAt ?? null);
      setFemaleCursorId(f.nextCursorId ?? null);
      setFemaleHasMore(Boolean(f.hasMore));
    } catch (e) {
      console.error("open cards load more female failed", e);
    }
  }, [femaleHasMore, femaleCursorCreatedAt, femaleCursorId]);

  const loadSwipe = useCallback(async (sex: "male" | "female", options?: SwipeRequestOptions) => {
    const scope = openCardsScopeRef.current;
    if (!scope) return;
    const { preferCache = true, silent = false } = options ?? {};
    const requestId = ++swipeRequestIdRef.current[sex];
    const cached = preferCache ? swipeCacheRef.current[sex] : undefined;
    const isActiveTab = activeSexRef.current === sex;

    if (isActiveTab) {
      if (cached) {
        setSwipeState(cached);
        setSwipeImgFailed(false);
        setSwipeLoading(false);
        setSwipeRefreshing(true);
      } else if (!silent) {
        setSwipeLoading(true);
        setSwipeRefreshing(false);
      }
    }

    try {
      const res = await fetch(`/api/dating/cards/swipe?sex=${sex}`, { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as SwipeState & { error?: string };
      if (!res.ok) {
        throw new Error(body.error ?? "스와이프 후보를 불러오지 못했습니다.");
      }
      if (openCardsScopeRef.current !== scope || swipeRequestIdRef.current[sex] !== requestId) return;
      if (body.loggedIn !== (scope !== "guest")) {
        delete swipeCacheRef.current[sex];
        if (activeSexRef.current === sex) {
          setSwipeState({ loggedIn: scope !== "guest", canSwipe: false, remaining: 0, limit: 7, candidate: null, reason: null, loadError: true });
        }
        return;
      }
      const nextState = {
        loggedIn: body.loggedIn === true,
        canSwipe: body.canSwipe === true,
        remaining: Math.max(0, Number(body.remaining ?? 0)),
        limit: Math.max(1, Number(body.limit ?? 7)),
        unlimitedPass: body.unlimitedPass === true,
        candidate: body.candidate ?? null,
        reason: body.reason ?? null,
      };
      swipeCacheRef.current[sex] = nextState;
      if (activeSexRef.current === sex && swipeRequestIdRef.current[sex] === requestId) {
        setSwipeImgFailed(false);
        setSwipeState(nextState);
      }
    } catch (error) {
      console.error("swipe load failed", error);
      if (cached) return;
      if (openCardsScopeRef.current === scope && activeSexRef.current === sex && swipeRequestIdRef.current[sex] === requestId) {
        setSwipeState({
          loggedIn: scope !== "guest",
          canSwipe: false,
          remaining: 0,
          limit: 7,
          candidate: null,
          reason: "빠른매칭 후보를 불러오지 못했어요.",
          loadError: true,
        });
      }
    } finally {
      if (activeSexRef.current === sex && swipeRequestIdRef.current[sex] === requestId) {
        setSwipeLoading(false);
        setSwipeRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    setSwipeMessage("");
    if (homeFeatureTab !== "quick_match") return;
    if (!cardsAudience) return;
    if (cardsAudience.status !== "guest" && cardsAudience.status !== "admin" && cardsAudience.status !== "resolved") {
      setSwipeLoading(false);
      return;
    }
    void loadSwipe(activeSex, { preferCache: true });
  }, [activeSex, cardsAudience, loadSwipe, homeFeatureTab]);

  const handleSwipe = useCallback(
    async (action: "like" | "pass") => {
      const scope = openCardsScopeRef.current;
      if (!scope || scope === "guest" || !swipeState.candidate || swipeSubmitting) return;
      if (action === "like" && swipeState.unlimitedPass && swipeState.remaining <= 0) return;
      if (!swipeState.canSwipe) {
        setSwipeMessage(
          swipeState.loggedIn
            ? "라이크나 넘기기를 하려면 먼저 오픈카드를 등록해 주세요."
            : "로그인하면 여기서 바로 라이크를 보낼 수 있어요."
        );
        return;
      }
      setSwipeSubmitting(true);
      setSwipeMessage("");
      try {
        const res = await fetch("/api/dating/cards/swipe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sex: activeSex,
            action,
            target_user_id: swipeState.candidate.user_id,
            target_card_id: swipeState.candidate.card_id,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          match?: { other_instagram_id: string; other_nickname: string } | null;
        };
        if (openCardsScopeRef.current !== scope) return;
        if (!res.ok) {
          throw new Error(body.error ?? "처리에 실패했습니다.");
        }
        if (body.match?.other_instagram_id) {
          setSwipeMessage(`매칭 성사! 상대 인스타: @${body.match.other_instagram_id}`);
        } else if (action === "like") {
          setSwipeMessage("라이크를 보냈습니다.");
        } else {
          setSwipeMessage("다음 후보로 넘겼습니다.");
        }
        await loadSwipe(activeSex);
      } catch (error) {
        if (openCardsScopeRef.current !== scope) return;
        console.error("swipe submit failed", error);
        setSwipeMessage(error instanceof Error ? error.message : "처리에 실패했습니다.");
      } finally {
        if (openCardsScopeRef.current === scope) setSwipeSubmitting(false);
      }
    },
    [activeSex, loadSwipe, swipeState.canSwipe, swipeState.candidate, swipeState.loggedIn, swipeState.unlimitedPass, swipeState.remaining, swipeSubmitting]
  );

  const handleOneOnOneMatchAction = useCallback(
    async (
      matchId: string,
      action: "select_candidate" | "source_cancel" | "candidate_accept" | "candidate_reject" | "source_accept" | "source_reject" | "cancel_mutual"
    ) => {
      if (oneOnOneMatchActionLocksRef.current.has(matchId)) return;
      oneOnOneMatchActionLocksRef.current.add(matchId);
      setOneOnOneActionNotice("");
      setProcessingOneOnOneMatchIds((prev) => [...prev, matchId]);
      try {
        const res = await fetch(`/api/dating/1on1/matches/${matchId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean; error?: string; code?: string;
          item?: { id?: string; state?: string; contact_exchange_status?: string } | null;
        };
        if (!res.ok || !body.ok) {
          if ((action === "source_cancel" || action === "cancel_mutual") && res.status === 409) {
            await reloadOneOnOneHome();
            if (body.code === "MATCH_ALREADY_HANDLED") return;
          }
          throw new Error(body.error ?? "1:1 매칭 처리에 실패했습니다.");
        }
        if (action === "source_cancel" || action === "cancel_mutual") {
          setOneOnOneHome((prev) =>
            prev
              ? {
                  ...prev,
                  matches: prev.matches.map((match) =>
                    match.id === matchId
                      ? { ...match, state: action === "source_cancel" ? "source_skipped" : "admin_canceled", action_required: false }
                      : match
                  ),
                }
              : prev
          );
        }
        if (action === "select_candidate") {
          void recordRequestMilestone(matchId);
          setOneOnOneHome((prev) => prev ? { ...prev, hasSentRequest: true } : prev);
          setOneOnOneActionNotice(buildOneOnOneRequestSentMessage(oneOnOneHome?.matches.find((match) => match.id === matchId)?.counterparty_card?.name));
        }
        if ((action === "source_accept" || action === "candidate_accept") && body.item?.id === matchId &&
          normalizeOneOnOneMatchId(matchId) && canOfferOneOnOneContact(body.item)) {
          setOneOnOneMutualNoticeId(matchId);
          setOneOnOneActionNotice(ONE_ON_ONE_MUTUAL_NOTICE);
        }
        await reloadOneOnOneHome();
      } catch (error) {
        alert(error instanceof Error ? error.message : "1:1 매칭 처리에 실패했습니다.");
      } finally {
        oneOnOneMatchActionLocksRef.current.delete(matchId);
        setProcessingOneOnOneMatchIds((prev) => prev.filter((id) => id !== matchId));
      }
    },
    [reloadOneOnOneHome, oneOnOneHome]
  );

  const handleOneOnOneContactCheckout = useCallback(
    async (matchId: string, contactIntroOfferId?: string, payerContact?: PayerContactChoice) => {
      if (oneOnOneContactCheckoutLocksRef.current.has(matchId)) return;
      oneOnOneContactCheckoutLocksRef.current.add(matchId);
      setProcessingOneOnOneContactIds((prev) => [...prev, matchId]);
      try {
        const res = await fetch("/api/payments/toss/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productType: "one_on_one_contact_exchange",
            matchId,
            ...(contactIntroOfferId ? { contactIntroOfferId } : {}),
            ...(payerContact ? { payerContact } : {}),
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          message?: string;
          checkoutUrl?: string;
          orderId?: string;
          fulfilledWithoutPayment?: boolean;
          amount?: number;
        };
        if (!res.ok || !body.ok) {
          throw new Error(withPaymentCardNotice(body.message ?? body.error ?? "번호 교환 결제를 시작하지 못했습니다."));
        }
        if (body.fulfilledWithoutPayment) {
          await reloadOneOnOneHome();
          alert(body.message ?? "1:1 매칭 플러스로 번호교환이 완료되었습니다.");
          return;
        }
        if (contactIntroOfferId && body.amount !== 15000) {
          throw new Error("안내된 할인 금액과 결제 금액이 달라요. 결제하지 말고 새로고침 후 다시 확인해 주세요.");
        }
        if (!body.checkoutUrl) {
          throw new Error(withPaymentCardNotice("결제창을 열지 못했습니다."));
        }
        trackCheckoutStarted({
          itemId: "one_on_one_contact_exchange",
          itemName: "1:1 번호 교환",
          amount: body.amount ?? ONE_ON_ONE_CONTACT_PRICE_KRW,
        });
        if (body.orderId) observeContactRedirect(body.orderId);
        window.location.href = body.checkoutUrl;
      } catch (error) {
        alert(error instanceof Error ? error.message : withPaymentCardNotice("번호 교환 결제를 시작하지 못했습니다."));
      } finally {
        oneOnOneContactCheckoutLocksRef.current.delete(matchId);
        setProcessingOneOnOneContactIds((prev) => prev.filter((id) => id !== matchId));
      }
    },
    [reloadOneOnOneHome]
  );

  const handleOneOnOneAutoSelect = useCallback(
    async (sourceCardId: string, candidateCardId: string, candidateName?: string | null, onSent?: () => void, reloadSpotlight?: () => void) => {
      const actionKey = `${sourceCardId}:${candidateCardId}`;
      if (!draftUserId || oneOnOneReplaceIdentityRef.current !== draftUserId) return;
      if (oneOnOneRefreshLocksRef.current.has(sourceCardId) || processingOneOnOneAutoKeys.includes(actionKey)) return;
      oneOnOneRefreshLocksRef.current.add(sourceCardId);
      setOneOnOneActionNotice("");
      setProcessingOneOnOneAutoKeys((prev) => [...prev, actionKey]);
      try {
        const res = await fetch("/api/dating/1on1/matches/auto", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            source_card_id: sourceCardId,
            candidate_card_id: candidateCardId,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
        if (oneOnOneReplaceIdentityRef.current !== draftUserId) return;
        if (!res.ok || !body.ok) {
          if (
            body.code === "CANDIDATE_ALREADY_HANDLED" ||
            body.code === "CANDIDATE_PAIR_ACTIVE" ||
            body.code === "CANDIDATE_PAIR_CHANGED" ||
            body.code === "CANDIDATE_PREVIOUSLY_REJECTED"
          ) {
            setOneOnOneActionNotice(body.error ?? "후보 상태가 바뀌었어요. 목록을 다시 확인해 주세요.");
            if (reloadSpotlight) reloadSpotlight();
            else await reloadOneOnOneHome();
            return;
          }
          throw new Error(body.error ?? "매칭 요청을 보내지 못했어요. 다시 시도해 주세요.");
        }
        setOneOnOneHome((prev) => prev ? { ...prev, hasSentRequest: true } : prev);
        void recordRequestMilestone((body as { id?: unknown }).id);
        setOneOnOneActionNotice(buildOneOnOneRequestSentMessage(candidateName));
        // Keep the deck mounted. Only the server-confirmed request leaves it;
        // the separate match read still owns all relationship/contact state.
        if (onSent) {
          setOneOnOneRecommendations(current => removeSentCandidate(current, candidateCardId));
          onSent();
          if (!reloadSpotlight || homeFeatureTabRef.current === "one_on_one") void reloadOneOnOneHome(true, false, true);
        } else {
          await reloadOneOnOneHome();
        }
      } catch (error) {
        if (oneOnOneReplaceIdentityRef.current !== draftUserId) return;
        alert(error instanceof Error ? error.message : "매칭 요청을 보내지 못했어요. 다시 시도해 주세요.");
      } finally {
        oneOnOneRefreshLocksRef.current.delete(sourceCardId);
        setProcessingOneOnOneAutoKeys((prev) => prev.filter((key) => key !== actionKey));
      }
    },
    [draftUserId, processingOneOnOneAutoKeys, reloadOneOnOneHome]
  );

  const handleOneOnOneRecommendationRefresh = useCallback(
    async (sourceCardId: string, ageRange?: import("@/lib/dating-1on1-candidate-view").CandidateAgeRange) => {
      if (!sourceCardId || oneOnOneRefreshLocksRef.current.has(sourceCardId) || oneOnOneRefreshNeedsReloadRef.current) return;
      const group = oneOnOneHome?.recommendations.find((item) => item.source_card_id === sourceCardId);
      // Lock before awaiting consent so rapid taps cannot open multiple dialogs or send twice.
      oneOnOneRefreshLocksRef.current.add(sourceCardId);
      let consumed = false;
      let confirmedNotConsumed = false;
      let started = false;
      try {
        if (!await confirmOneOnOneRefresh(group, Boolean(ageRange))) return;
        started = true;
        setOneOnOneRefreshNotice(null);
        setRefreshingOneOnOneRecommendationIds((prev) => [...prev, sourceCardId]);
        await flushCandidateImpressions();
        const { response: res, body } = await fetchClientJson<OneOnOneRefreshUsage & { ok?: boolean; error?: string; request_id?: string }>("/api/dating/1on1/recommendations/refresh", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source_card_id: sourceCardId, refresh_contract: 2, age_range: ageRange }),
        }, 30_000);
        if (!res.ok || body?.ok !== true) {
          const message = body?.error ?? "추천 후보를 새로고침하지 못했습니다.";
          throw new Error(body?.request_id ? `${message}\n문의 코드: ${body.request_id}` : message);
        }
        consumed = body.refresh_consumed !== false;
        confirmedNotConsumed = body.refresh_consumed === false;
        await reloadOneOnOneHome(true, true);
        setOneOnOneRefreshNotice({ sourceCardId, kind: "success", message: buildOneOnOneRefreshSuccess(body) });
      } catch (error) {
        oneOnOneRefreshNeedsReloadRef.current = true;
        const message = confirmedNotConsumed
          ? "새로고침 횟수는 사용하지 않았어요. 명단을 불러오지 못해 '명단 다시 불러오기'로 확인해 주세요."
          : consumed
          ? "새로고침 1회는 처리됐지만 새 후보 명단을 불러오지 못했어요. 아래 '명단 다시 불러오기'로 확인해 주세요. 추가 횟수는 사용되지 않아요."
          : "새로고침 상태를 확인하지 못했어요. 다시 새로고침하지 말고 '명단 다시 불러오기'로 사용 횟수와 후보를 먼저 확인해 주세요.";
        const reason = error instanceof Error && error.name !== "AbortError" ? error.message : "연결이 지연되었거나 끊겼어요.";
        setOneOnOneHomeError(consumed ? message : `${reason}\n${message}`);
      } finally {
        oneOnOneRefreshLocksRef.current.delete(sourceCardId);
        if (started) setRefreshingOneOnOneRecommendationIds((prev) => prev.filter((id) => id !== sourceCardId));
      }
    },
    [reloadOneOnOneHome, oneOnOneHome, confirmOneOnOneRefresh]
  );

  const openReelsApply = useCallback(
    (listing: ReelsDatingListing) => {
      if (!viewerLoggedIn) {
        window.location.href = buildLoginRedirect("/community/dating/cards");
        return;
      }
    setSelectedReelsListing(listing);
    setReelsApplyError(viewerPhoneVerified ? "" : "휴대폰 번호 인증 후 지원할 수 있습니다.");
    setReelsApplyDone("");
    setReelsApplyPhoto(null);
    },
    [viewerLoggedIn, viewerPhoneVerified]
  );

  const handleReelsApplySubmit = useCallback(async () => {
    if (!selectedReelsListing || reelsApplySubmitting) return;

    if (!viewerPhoneVerified) {
      setReelsApplyError("휴대폰 번호 인증 후 지원할 수 있습니다.");
      return;
    }

    const instagramId = normalizeReelsInstagramId(reelsApplyForm.instagram_id);
    if (!validReelsInstagramId(instagramId)) {
      setReelsApplyError("인스타 아이디를 @ 없이 입력해 주세요.");
      return;
    }
    if (!reelsApplyForm.consent) {
      setReelsApplyError("개인정보 제공 동의가 필요합니다.");
      return;
    }

    setReelsApplySubmitting(true);
    setReelsApplyError("");
    setReelsApplyDone("");

    try {
      let photoPath = "";
      if (reelsApplyPhoto) {
        const fd = new FormData();
        fd.append("file", reelsApplyPhoto);
        const uploadRes = await fetch("/api/dating/reels/upload", { method: "POST", body: fd });
        const uploadBody = (await uploadRes.json().catch(() => ({}))) as { path?: string; error?: string };
        if (!uploadRes.ok || !uploadBody.path) {
          setReelsApplyError(uploadBody.error ?? "사진 업로드에 실패했습니다.");
          return;
        }
        photoPath = uploadBody.path;
      }

      const res = await fetch("/api/dating/reels/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listing_id: selectedReelsListing.id,
          age: reelsApplyForm.age,
          height_cm: reelsApplyForm.height_cm,
          region: reelsApplyForm.region,
          job: reelsApplyForm.job,
          training_years: reelsApplyForm.training_years,
          instagram_id: instagramId,
          intro_text: reelsApplyForm.intro_text,
          photo_path: photoPath,
          consent: reelsApplyForm.consent,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setReelsApplyError(body.error ?? "지원 저장에 실패했습니다.");
        return;
      }
      setReelsApplyDone("지원이 저장되었습니다.");
      setReelsApplyForm({
        age: "",
        height_cm: "",
        region: "",
        job: "",
        training_years: "",
        instagram_id: "",
        intro_text: "",
        consent: false,
      });
      setReelsApplyPhoto(null);
    } catch {
      setReelsApplyError("네트워크 오류가 발생했습니다.");
    } finally {
      setReelsApplySubmitting(false);
    }
  }, [reelsApplyForm, reelsApplyPhoto, reelsApplySubmitting, selectedReelsListing, viewerPhoneVerified]);

  const nowLabel = useMemo(() => tick, [tick]);
  void nowLabel;
  const malePaidItems = useMemo(() => paidItems.filter((item) => item.gender === "M"), [paidItems]);
  const femalePaidItems = useMemo(() => paidItems.filter((item) => item.gender === "F"), [paidItems]);
  const activeOpenItems = activeSex === "male" ? males : females;
  const activePaidItems = activeSex === "male" ? malePaidItems : femalePaidItems;
  const activeHasMore = activeSex === "male" ? maleHasMore : femaleHasMore;
  const activeCurrentCount = activeSex === "male" ? (queueStats?.male.public_count ?? males.length) : (queueStats?.female.public_count ?? females.length);
  const handleActiveSexChange = (sex: "male" | "female") => {
    if (sex === activeSex) return;
    pendingSexTabScrollRef.current = window.scrollY;
    setActiveSex(sex);
  };
  const openCardsAudienceBlocked = Boolean(
    cardsAudience && cardsAudience.status !== "guest" && cardsAudience.status !== "admin" && cardsAudience.status !== "resolved"
  );
  useEffect(() => {
    const scope = openCardsScope;
    if (process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED !== "1" || !scope || scope === "guest" ||
      homeFeatureTab !== "open_cards" || openCardsAudienceBlocked ||
      !splitInstagramSpotlightRows(activeOpenItems, Date.now()).pinned.length) return;

    let controller: AbortController | null = null;
    let isDisposed = false;
    let lastStartedAt = 0;
    const checkActivePins = async () => {
      if (isDisposed || controller || document.visibilityState !== "visible" || openCardsScopeRef.current !== scope ||
        homeFeatureTabRef.current !== "open_cards" || activeSexRef.current !== activeSex) return;
      const now = Date.now();
      if (now - lastStartedAt < 10_000) return;
      const checked = splitInstagramSpotlightRows(activeOpenItems, now).pinned.map((card) => card.id);
      if (!checked.length) return;
      lastStartedAt = now;
      const version = initialCardsRequestRef.current;
      const params = new URLSearchParams({ spotlightStatus: "1", sex: activeSex });
      checked.forEach((id) => params.append("pinId", id));
      const pending = new AbortController();
      controller = pending;
      let timedOut = false;
      const timeout = window.setTimeout(() => { timedOut = true; pending.abort(); }, 4500);
      let allowed: string[] = [];
      try {
        const response = await fetch(`/api/dating/cards/list?${params}`, { cache: "no-store", signal: pending.signal });
        if (response.ok) {
          const payload: { activeIds?: unknown } = await response.json();
          if (Array.isArray(payload.activeIds)) allowed = payload.activeIds.filter((id): id is string => typeof id === "string");
        }
      } catch {
        // Fail closed for the optional promotion, not for paid or ordinary rows.
      } finally {
        window.clearTimeout(timeout);
        if (controller === pending) controller = null;
      }
      if (isDisposed || (pending.signal.aborted && !timedOut) || openCardsScopeRef.current !== scope ||
        homeFeatureTabRef.current !== "open_cards" || activeSexRef.current !== activeSex ||
        initialCardsRequestRef.current !== version) return;
      const update = activeSex === "male" ? setMales : setFemales;
      update((prev) => reconcileInstagramSpotlightPins(prev, checked, allowed));
    };
    const timer = window.setInterval(checkActivePins, 30_000);
    document.addEventListener("visibilitychange", checkActivePins);
    window.addEventListener("focus", checkActivePins);
    return () => {
      isDisposed = true;
      controller?.abort();
      document.removeEventListener("visibilitychange", checkActivePins);
      window.removeEventListener("focus", checkActivePins);
      window.clearInterval(timer);
    };
  }, [activeOpenItems, activeSex, homeFeatureTab, openCardsAudienceBlocked, openCardsScope]);

  const handleOneOnOneContactNudge = useCallback(
    async (matchId: string, presetKey: OneOnOneContactNudgePresetKey) => {
      if (processingOneOnOneNudgeIds.includes(matchId)) return;
      setProcessingOneOnOneNudgeIds((prev) => [...prev, matchId]);
      try {
        const res = await fetch(`/api/dating/1on1/matches/${matchId}/nudge`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ presetKey }),
        });
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
        if (!res.ok || !body.ok) throw new Error(body.error ?? "한마디를 보내지 못했습니다.");
        await reloadOneOnOneHome();
      } catch (error) {
        alert(error instanceof Error ? error.message : "한마디를 보내지 못했습니다.");
      } finally {
        setProcessingOneOnOneNudgeIds((prev) => prev.filter((id) => id !== matchId));
      }
    },
    [processingOneOnOneNudgeIds, reloadOneOnOneHome]
  );
  const swipeTheme = getCardVisualTheme(swipeState.candidate?.card_id ?? activeSex);
  const showOpenCardSection = homeFeatureTab === "open_cards";
  // Only this existing first-party notice should open matching. Keep other
  // configurable banners pointing at the links set by the operator.
  const isOneOnOneWaitNotice = ONE_ON_ONE_WAIT_NOTICE.test(homeAdLink?.title ?? "");
  const showQuickMatchSection = homeFeatureTab === "quick_match";
  const quickMatchLoginHref = buildLoginRedirect("/community/dating/cards?tab=quick_match");
  const swipeReady = Boolean(openCardsScope && cardsAudience && !openCardsAudienceBlocked && !viewerSessionError && !swipeLoading);
  const swipeRegistrationRequired = swipeReady && swipeState.loggedIn && !swipeState.canSwipe && !swipeState.loadError &&
    (swipeState.remaining > 0 || swipeState.unlimitedPass === true || swipeState.candidate !== null);
  const swipeQuotaExhausted = swipeReady && swipeState.loggedIn && !swipeState.canSwipe &&
    !swipeState.loadError && !swipeRegistrationRequired && swipeState.remaining <= 0;
  const showMemberOffers = viewerSessionReady && viewerLoggedIn && !viewerSessionError;
  const hasLovePassQuickMatch = showMemberOffers && (swipeState.unlimitedPass === true || swipeSubscriptionStatus?.lovePassActive === true);
  const showSwipePlusOffer = showMemberOffers && !hasLovePassQuickMatch && swipeSubscriptionStatus !== null && !swipeSubscriptionLoading;
  const showOneOnOneSection = homeFeatureTab === "one_on_one";
  const showLoveFortuneSection = isAdminPreviewUser && homeFeatureTab === "love_fortune";
  const hasActiveMyOpenCard = myOpenCards.some((card) => card.status === "pending" || card.status === "public");
  const publicOpenCard = myOpenCards.find((card) => card.status === "public");
  const pendingOpenCard = publicOpenCard ? undefined : myOpenCards.find((card) => card.status === "pending");
  const firstQueueBoostCard = myOpenCards.find((card) => card.can_first_queue_boost) ?? null;
  const reactivatableOpenCard = !hasActiveMyOpenCard
    ? myOpenCards.find((card) => card.status === "hidden" || card.status === "expired") ?? null
    : null;
  const hasAnyOpenCardProfile = myOpenCards.length > 0;
  const registeredProfileServiceCount = Number(hasAnyOpenCardProfile) + Number(hasActiveOneOnOneProfile);
  const oneOnOneEntry = openCardOneOnOneEntry?.viewerId === contactNoticeViewer ? openCardOneOnOneEntry : null;
  useOneOnOneInboxBadge(homeFeatureTab === "one_on_one" ? oneOnOneHome?.matches : undefined, oneOnOneEntry);
  const showOneOnOneContact = contactHomeNotice?.viewerId === contactNoticeViewer;
  const previewViewer = homeProfilePresenceReady && hasActiveOneOnOneProfile ? contactNoticeViewer : null;
  // Never interrupt an explicit service link or a matching notification.
  const startViewer = (hasActiveOneOnOneProfile || homeProfilePresenceReady) && openCardsScope === `member:${contactNoticeViewer}` &&
    !searchParams.get("tab") && !searchParams.get("matchId") &&
    !searchParams.get("focus") && !arrivedFromDatingOnboarding ? contactNoticeViewer : null;
  const waitingForCard = Boolean(pendingOpenCard && openCardPresenceReady && !openCardPresenceError && contactNoticeViewer);
  const returningWithReply = showOneOnOneContact && contactHomeNotice?.returning && contactHomeNotice.hasReply;
  const hasProfileDraft = canResumeDatingDraft(profileDraft, { open: hasActiveMyOpenCard, oneOnOne: hasActiveOneOnOneProfile });
  const showDraftResumeCard = !showLoveFortuneSection && viewerSessionReady && viewerLoggedIn &&
    viewerPhoneVerified && !viewerSessionError && homeProfilePresenceReady && hasProfileDraft;
  const showInboxNotice = Boolean(oneOnOneEntry?.hasIncoming && !returningWithReply);
  const showMatchNotice = Boolean(showOneOnOneContact && contactHomeNotice && !showInboxNotice);
  const showProfileStartCard =
    !showOneOnOneSection && !showLoveFortuneSection && !showDraftResumeCard && !startViewer &&
    !showInboxNotice && !showMatchNotice &&
    viewerSessionReady && !viewerSessionError &&
    !(showOpenCardSection && viewerLoggedIn && hasAnyOpenCardProfile && !hasActiveOneOnOneProfile) &&
    (!showOpenCardSection || cardsAudience?.status === "guest" || cardsAudience?.status === "resolved" || cardsAudience?.status === "admin") &&
    (!viewerLoggedIn || (homeProfilePresenceReady && registeredProfileServiceCount < 2));
  const showOpenCardManagement =
    viewerLoggedIn &&
    openCardPresenceReady &&
    Boolean(hasActiveMyOpenCard || reactivatableOpenCard || firstQueueBoostCard);
  const profileStartPath = showOneOnOneSection || (hasAnyOpenCardProfile && !hasActiveOneOnOneProfile)
    ? ONE_ON_ONE_ONBOARDING_HREF : hasActiveOneOnOneProfile ? OPEN_CARD_ONBOARDING_HREF : "/onboarding/dating";
  const profileStartHref = viewerLoggedIn ? profileStartPath : buildLoginRedirect(profileStartPath);
  const profileStartTitle = !viewerLoggedIn
    ? "마음에 드는 분이 있나요?"
    : registeredProfileServiceCount === 0
      ? "내 소개도 올려볼까요?"
      : hasAnyOpenCardProfile
        ? "1:1 추천도 받아볼까요?"
        : "오픈카드에서도 만나보세요";
  const profileStartBody = !viewerLoggedIn && showOpenCardSection
    ? "가입하면 상대가 적어둔 이상형도 볼 수 있어요. 내 오픈카드 등록은 선택이에요."
    : !viewerLoggedIn || registeredProfileServiceCount === 0
      ? "1:1은 인스타 없이 시작할 수 있어요."
      : hasAnyOpenCardProfile
        ? "작성한 오픈카드 내용을 가져와 시작할 수 있어요."
        : "내 카드를 본 회원에게 지원을 받을 수 있어요.";
  const profileStartCta = !viewerLoggedIn
    ? "로그인하고 시작하기"
    : !viewerPhoneVerified
      ? "휴대폰 인증하기"
      : hasProfileDraft
        ? "이어서 작성하기"
      : registeredProfileServiceCount === 0
        ? "프로필 작성하기"
        : hasAnyOpenCardProfile
          ? "기존 프로필로 시작하기"
          : "오픈카드 등록하기";
  const profileStartCard = showProfileStartCard ? (
    <ProfileStartCard title={profileStartTitle} body={profileStartBody}
      href={viewerLoggedIn ? profileStartHref : "/signup"}
      action={viewerLoggedIn ? profileStartCta : "가입하고 내 소개 쓰기"}
      loginHref={!viewerLoggedIn && !showQuickMatchSection ? profileStartHref : undefined} />
  ) : null;
  const profileOffer = showMemberOffers ? <AllPassProfileOfferBanner placement="matching_home_profile_complete" /> : null;
  const showInstantOpenCardHint = viewerSessionReady && viewerLoggedIn && viewerPhoneVerified && !viewerSessionError &&
    openCardPresenceReady && canOfferInstantOpenCard(Boolean(pendingOpenCard), paidRegistration);
  const visibleHomeFeatureTabs = useMemo(
    () => HOME_FEATURE_TABS.filter((tab) => tab.key !== "love_fortune" || isAdminPreviewUser),
    [isAdminPreviewUser]
  );
  function openHomeCandidate(id: string | null) {
    if (!contactNoticeViewer || openCardsScopeRef.current !== `member:${contactNoticeViewer}`) return;
    oneOnOneRecommendationsRequest.cancel();
    setOneOnOneRecommendations([]);
    setOneOnOneRecommendationsLoading(true);
    setPreviewFocus(id ? { viewer: contactNoticeViewer, id } : null);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "one_on_one");
    url.searchParams.delete("matchId");
    url.searchParams.delete("focus");
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
    setHomeFeatureTab("one_on_one");
  }
  return (
    <main className="mx-auto max-w-5xl px-3 py-4 md:px-6 md:py-7">
      <OpenCardPassProvider enabled={showOpenCardSection && showMemberOffers && !openCardsAudienceBlocked} viewerId={draftUserId}>
      {refreshConfirmationDialog}
      {viewerLoggedIn && (homeFeatureTab === "one_on_one" || startViewer) ? <OneOnOneActionNotice message={oneOnOneActionNotice}
        matchHref={oneOnOneMutualNoticeId && oneOnOneActionNotice === ONE_ON_ONE_MUTUAL_NOTICE ? oneOnOneMatchHref(oneOnOneMutualNoticeId) : undefined}
        onDismiss={() => { setOneOnOneActionNotice(""); setOneOnOneMutualNoticeId(null); }} /> : null}
      <DatingAdultNotice />
      {viewerSessionError && !showOneOnOneSection ? (
        <div role="alert" className="mb-3 rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-600">
          <p>{VIEWER_SESSION_ERROR}</p>
          <button type="button" onClick={() => viewerSessionRetryRef.current?.()} className="mt-2 min-h-[44px] rounded-lg border border-neutral-300 px-3 font-semibold text-neutral-800">로그인 상태 다시 확인</button>
        </div>
      ) : null}
      <section aria-label="매칭 서비스 선택" className="sticky top-[65px] z-30 mb-3 rounded-xl border border-neutral-200 bg-white/95 p-1 shadow-[0_4px_16px_rgba(15,23,42,0.05)] backdrop-blur md:top-[75px]">
        <div className={`grid gap-1 ${visibleHomeFeatureTabs.length >= 4 ? "grid-cols-4" : "grid-cols-3"}`}>
          {visibleHomeFeatureTabs.map((tab) => {
            const active = !startViewer && homeFeatureTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                aria-pressed={active}
                onClick={() => handleHomeFeatureTabChange(tab.key)}
                className={`min-h-11 min-w-0 break-keep rounded-lg px-1 py-1.5 text-center transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 sm:px-2 ${
                  active
                    ? "bg-neutral-950 text-white"
                    : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900"
                }`}
              >
                <span className="block text-sm font-bold leading-tight">{tab.label}</span>
                <span className={`mt-0.5 block text-[10px] font-medium ${active ? "text-white/80" : "text-neutral-600"}`}>
                  {tab.body}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      {oneOnOneEntry && showInboxNotice ? (
        <section aria-label="받은 1:1 요청 안내" className="mb-3 flex flex-wrap items-center justify-between gap-x-3 rounded-2xl border border-rose-100 bg-rose-50/70 px-3 py-2">
          <div className="min-w-0 flex-1 basis-36 break-keep py-1.5">
            <p className="text-sm font-semibold text-neutral-900">
              받은 1:1 요청{oneOnOneEntry.incomingCount ? ` ${oneOnOneEntry.incomingCount}건` : ""}
            </p>
            {oneOnOneEntry.recentIncomingCount ? (
              <p className="mt-0.5 text-xs font-medium leading-5 text-rose-800">
                지난 24시간 동안 {oneOnOneEntry.recentIncomingCount}건이 도착했어요.
              </p>
            ) : oneOnOneEntry.returning ? (
              <p className="mt-0.5 text-xs leading-5 text-neutral-700">답을 기다리는 분부터 볼까요?</p>
            ) : null}
          </div>
          <Link href={`${ONE_ON_ONE_HOME_HREF}&focus=incoming#one-on-one-incoming`} prefetch={false}
            className="inline-flex min-h-11 items-center rounded-xl bg-white px-3 text-sm font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
            요청 보기
          </Link>
        </section>
      ) : null}
      {contactHomeNotice && showMatchNotice ? (
        <section aria-label="서로 수락한 1:1 매칭 안내" className="mb-3 flex flex-wrap items-center gap-x-3 rounded-xl border border-rose-100 bg-rose-50 px-3 py-1.5">
          <p className="min-w-0 flex-1 basis-28 break-keep py-1.5 text-sm font-semibold leading-5 text-neutral-900">
            {contactHomeNotice.returning ? <span className="block text-xs font-medium text-rose-700">지난 매칭 이어보기</span> : null}
            {contactHomeNotice.hasReply ? "보낸 인사에 답장이 왔어요" : "연락처 교환 전인 매칭이 있어요"}
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Link href={oneOnOneMatchHref(contactHomeNotice.matchId)} prefetch={false}
              className="inline-flex min-h-11 items-center whitespace-nowrap rounded-lg bg-white px-3 text-sm font-semibold text-rose-700 ring-1 ring-inset ring-rose-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
              {returningWithReply ? "답장 보기" : "매칭 확인"}
            </Link>
            <button type="button" aria-label="안내 닫기"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-lg text-neutral-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
              onClick={() => {
                try { sessionStorage.setItem(contactHomeDismissKey(contactHomeNotice.viewerId, contactHomeNotice.matchId), "1"); } catch { /* Still close locally. */ }
                setContactHomeNotice(null);
              }}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </section>
      ) : null}
      {startViewer ? <OneOnOneStart key={startViewer + ":" + hasActiveOneOnOneProfile} viewer={startViewer}
        active={hasActiveOneOnOneProfile} reuse={hasAnyOpenCardProfile} draft={showDraftResumeCard}
        busy={processingOneOnOneAutoKeys.length > 0} onOpen={openHomeCandidate}
        onSend={(item, sent, stale) => { void handleOneOnOneAutoSelect(item.sourceId, item.id, item.name, sent, stale); }} />
        : <OneOnOneHomePreview key={previewViewer ?? "off"} viewer={previewViewer} onOpen={openHomeCandidate}>
      {!showOneOnOneContact && !showDraftResumeCard && !oneOnOneEntry?.hasIncoming && oneOnOneEntry?.suggestion ? (
        <section aria-label="1:1 둘러보기 안내" className="mb-3 flex flex-wrap items-center gap-x-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-1">
          <p className="min-w-0 flex-1 basis-36 break-keep py-1.5 text-sm text-neutral-700">
            {waitingForCard ? "오픈카드 대기 중에도 1:1은 바로 시작해요"
              : oneOnOneEntry.suggestion === "nearby" ?
                (oneOnOneEntry.returning ? "아직 안 본 가까운 1:1 후보가 있어요" : "가까운 1:1 후보도 볼까요?")
                : "내 지역·나이대에 맞는 1:1도 볼까요?"}
            <span className="mt-0.5 block text-xs text-neutral-500">요청 무료 · 연락처 교환만 유료</span>
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <Link href={oneOnOneEntry.suggestion === "nearby" ? ONE_ON_ONE_HOME_HREF : ONE_ON_ONE_ONBOARDING_HREF} prefetch={false}
              className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-neutral-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900">
              {oneOnOneEntry.suggestion === "nearby" ? "후보 보기" : "기존 프로필로 시작"}
            </Link>
            <button type="button" aria-label="1:1 추천 안내 닫기"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-lg text-neutral-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
              onClick={() => {
                try { sessionStorage.setItem(`open-card-1on1-entry:${oneOnOneEntry.viewerId}:${oneOnOneEntry.suggestion}`, "1"); } catch { /* Still close locally. */ }
                setOpenCardOneOnOneEntry(null);
              }}>
              <span aria-hidden="true">×</span>
            </button>
          </div>
        </section>
      ) : null}
      </OneOnOneHomePreview>}
      {showDraftResumeCard && profileDraft ? <DatingDraftResumeCard draft={profileDraft} href="/onboarding/dating" /> : null}
      {!showOpenCardSection ? profileOffer : null}
      {!showQuickMatchSection ? profileStartCard : null}
      {showOpenCardSection && viewerLoggedIn ? <PaidRegistrationStatus state={paidRegistration} /> : null}
      {showOpenCardSection ? <MatchRecap /> : null}
      {showOpenCardSection && showMemberOffers && viewerPhoneVerified && !openCardsAudienceBlocked &&
        openCardPresenceReady && !showInstantOpenCardHint && paidRegistration.ready && !paidRegistration.error &&
        (paidRegistration.presentation?.active && paidRegistration.card?.display_mode === "instant_public"
          ? <ChristmasOpenCardPromo editId={paidRegistration.card.id} />
          : canStartPaidRegistration(paidRegistration) ? <ChristmasOpenCardPromo /> : null)}
      {showOpenCardSection && openCardPresenceError ? (
        <div role="status" className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-600">
          <span>내 오픈카드를 확인하지 못했어요.</span>
          <button type="button" onClick={() => void reloadMyOpenCards()} className="min-h-10 shrink-0 px-2 font-semibold">다시 확인</button>
        </div>
      ) : null}
      {showOpenCardSection ? <OpenCardExtras userId={viewerSessionReady && viewerLoggedIn && viewerPhoneVerified && !viewerSessionError ? draftUserId : null} /> : null}
      {showOpenCardSection && homeAdLink && isOneOnOneWaitNotice && !startViewer && !showProfileStartCard && !waitingForCard && !oneOnOneEntry && !showOneOnOneContact && !showDraftResumeCard ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-1">
          <p className="min-w-0 py-2 text-xs font-semibold text-neutral-700">1:1 매칭은 대기가 없어요</p>
          <div className="flex flex-wrap items-center gap-x-1">
            <Link
              href="/community/dating/cards?tab=one_on_one"
              className="inline-flex min-h-11 items-center rounded-lg px-2 text-sm font-semibold text-neutral-900 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
            >
              1:1 매칭 보기
            </Link>
            <a
              href={OPEN_KAKAO_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center rounded-lg px-2 text-xs text-neutral-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
            >
              오픈카톡 문의
            </a>
          </div>
        </div>
      ) : null}
      {showLoveFortuneSection ? <AdminLoveFortunePanel /> : null}
      {showOpenCardSection && showOpenCardManagement ? (
        <section aria-labelledby="my-open-card-home-title" className="mb-3 rounded-xl border border-neutral-200 bg-white px-3 py-2.5 sm:px-4">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1 basis-36">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h2 id="my-open-card-home-title" className="text-sm font-bold text-neutral-950">{paidRegistration.presentation?.active ? "일반 오픈카드" : "내 오픈카드"}</h2>
                <span className="rounded-full bg-rose-50 px-2.5 py-1 text-[11px] font-extrabold text-rose-700">
                  {publicOpenCard ? "공개 중" : pendingOpenCard ? "대기 중" : "비공개"}
                </span>
              </div>
              {!publicOpenCard ? <p className="mt-1 break-keep text-xs leading-5 text-neutral-600">
                {pendingOpenCard ? openCardWaitDescription(pendingOpenCard.queue_position,
                  pendingOpenCard.sex === "male" || pendingOpenCard.sex === "female" ? queueStats?.[pendingOpenCard.sex] : null)
                  : "새로 작성하지 않고 다시 공개할 수 있어요."}
              </p> : null}
            </div>
            <div className="ml-auto flex min-w-0 max-w-full flex-wrap gap-2">
              {viewerLoggedIn && !openCardPresenceReady ? (
                <span className="inline-flex min-h-[42px] items-center rounded-lg bg-neutral-100 px-4 text-xs font-bold text-neutral-400">
                  {openCardPresenceError ? "내 카드 확인 필요" : "내 카드 확인 중..."}
                </span>
              ) : hasActiveMyOpenCard ? (
                <Link
                  href={publicOpenCard ? "/mypage?section=matching&match=received#open-card-received" : "/mypage?section=matching#my-open-card-status"}
                  className="inline-flex min-h-11 items-center justify-center rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-800 transition hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
                >
                  {publicOpenCard ? "받은 지원 보기" : "카드 관리"}
                </Link>
              ) : reactivatableOpenCard ? (
                <OpenCardRelistActions
                  key={draftUserId + ":" + reactivatableOpenCard.id}
                  cardId={reactivatableOpenCard.id}
                  offerPaid={showMemberOffers && viewerPhoneVerified && Boolean(draftUserId) &&
                    reactivatableOpenCard.owner_user_id === draftUserId && reactivatableOpenCard.status === "expired" &&
                    Boolean(reactivatableOpenCard.published_at || reactivatableOpenCard.expires_at) &&
                    canOfferInstantOpenCard(true, paidRegistration)}
                  reactivating={reactivatingHomeOpenCardId === reactivatableOpenCard.id}
                  reactivate={handleReactivateHomeOpenCard}
                />
              ) : null}
            </div>
          </div>

          {showInstantOpenCardHint ? <InstantOpenCardHint /> : null}
          {firstQueueBoostCard ? (
            <button
              type="button"
              disabled={boostingFirstQueueCardId === firstQueueBoostCard.id}
              onClick={() => void handleFirstQueueBoost(firstQueueBoostCard.id)}
              className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl border border-neutral-200 bg-neutral-50 px-4 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
            >
              {boostingFirstQueueCardId === firstQueueBoostCard.id ? "앞당기는 중..." : "첫 카드 순번 30명 앞당기기"}
            </button>
          ) : null}

          {reelsListings.length > 0 || reelsListingsLoading ? (
            <section className="mt-4 flex items-center gap-2 rounded-lg border border-rose-100 bg-white p-2">
              <span className="shrink-0 rounded-lg bg-rose-50 px-3 py-2.5 text-xs font-black text-rose-600">릴스 매물</span>
              {reelsListingsLoading && reelsListings.length === 0 ? (
                <span className="min-w-0 flex-1 px-2 text-sm font-bold text-neutral-400">불러오는 중...</span>
              ) : (
                <div className="flex min-w-0 flex-1 gap-2 overflow-x-auto">
                  {reelsListings.map((listing) => (
                    <div key={listing.id} className="flex min-w-[220px] flex-1 items-center gap-2 rounded-lg bg-neutral-50 px-2 py-1.5">
                      <button
                        type="button"
                        onClick={() => openReelsApply(listing)}
                        className="min-w-0 flex-1 px-2 py-1 text-left text-sm font-black text-neutral-950 transition hover:text-rose-600"
                        aria-label={`${listing.title} 지원하기`}
                      >
                        <span className="block truncate">{listing.title}</span>
                      </button>
                      {listing.instagram_url ? (
                        <a href={listing.instagram_url} target="_blank" rel="noreferrer" className="shrink-0 rounded-lg bg-white px-2.5 py-2 text-xs font-black text-rose-600 shadow-sm">
                          인스타
                        </a>
                      ) : null}
                    </div>
                  ))}
                </div>
              )}
            </section>
          ) : null}

        </section>
      ) : null}

      {showQuickMatchSection ? (
      <section aria-labelledby="quick-match-title" className="mb-5 rounded-2xl border border-neutral-200 bg-white p-3 sm:p-4 md:p-6">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h2 id="quick-match-title" className="text-xl font-bold tracking-tight text-neutral-950 md:text-2xl">빠른 매칭</h2>
        {swipeReady && ((swipeState.loggedIn && swipeState.canSwipe) || swipeQuotaExhausted) ? (
            <p className="rounded-full bg-rose-50 px-3 py-1 text-xs font-medium text-rose-800">
              {swipeState.unlimitedPass ? "남은 좋아요" : "오늘 남은 횟수"} <strong>{swipeState.remaining}회</strong>
            </p>
          ) : null}
        </div>
        <p className="mt-1 break-keep text-sm leading-5 text-neutral-600">
          {swipeReady && swipeState.canSwipe
            ? swipeState.unlimitedPass ? `후보는 계속 볼 수 있어요. 좋아요는 하루 ${swipeState.limit}회까지예요.` : `하루 최대 ${swipeState.limit}명까지 볼 수 있어요.`
            : "랜덤으로 한 명씩 만나봐요."}
        </p>

        {cardsAudience?.canSwitchSex === true ? (
        <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-[18px] border border-neutral-200 bg-neutral-50 p-1.5">
          <button
            type="button"
            aria-pressed={activeSex === "female"}
            disabled={swipeSubmitting}
            onClick={() => handleActiveSexChange("female")}
            className={`inline-flex min-h-[46px] items-center justify-center rounded-[14px] px-3 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-60 ${
              activeSex === "female"
                ? "bg-rose-600 text-white shadow-[0_8px_18px_rgba(225,29,72,0.16)]"
                : "bg-transparent text-neutral-600 hover:bg-white hover:text-neutral-900"
            }`}
          >
            여자 후보
          </button>
          <button
            type="button"
            aria-pressed={activeSex === "male"}
            disabled={swipeSubmitting}
            onClick={() => handleActiveSexChange("male")}
            className={`inline-flex min-h-[46px] items-center justify-center rounded-[14px] px-3 text-sm font-black transition disabled:cursor-not-allowed disabled:opacity-60 ${
              activeSex === "male"
                ? "bg-neutral-950 text-white shadow-[0_8px_18px_rgba(15,23,42,0.14)]"
                : "bg-transparent text-neutral-600 hover:bg-white hover:text-neutral-900"
            }`}
          >
            남자 후보
          </button>
        </div>
        ) : null}

        {swipeRefreshing && !swipeLoading && swipeReady ? <p role="status" className="mt-2 text-xs text-neutral-600">최신 후보를 확인하고 있어요.</p> : null}
        {swipeMessage ? <p role="status" className="mt-2 break-words text-sm font-semibold text-neutral-800">{swipeMessage}</p> : null}

        {viewerSessionError ? null : openCardsAudienceBlocked ? (
          <div className="mt-3 rounded-xl bg-neutral-50 p-3">
            {cardsAudience?.status === "missing" ? (
              <ViewerSexSelection saving={viewerSexSaving} error={viewerSexError} onSelect={(sex) => { void handleViewerSexSelection(sex); }} />
            ) : cardsAudience?.status === "conflict" ? (
              <>
                <p className="text-sm font-semibold text-neutral-900">프로필의 성별 정보가 달라 후보를 보여드릴 수 없어요.</p>
                <a href={OPEN_KAKAO_URL} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">고객센터 문의</a>
              </>
            ) : (
              <>
                <p role="alert" className="text-sm text-neutral-800">성별 정보를 확인하지 못했어요.</p>
                <button type="button" onClick={() => { void loadInitial(); }} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">다시 시도</button>
              </>
            )}
          </div>
        ) : !swipeReady ? (
          <p role="status" className="mt-3 rounded-xl bg-neutral-50 p-3 text-sm text-neutral-600">후보를 불러오는 중이에요.</p>
        ) : swipeState.loadError ? (
          <div className="mt-3 rounded-xl bg-neutral-50 p-3">
            <p role="alert" className="text-sm font-semibold text-neutral-900">빠른매칭 후보를 불러오지 못했어요.</p>
            <button type="button" onClick={() => { void loadSwipe(activeSex, { preferCache: false }); }} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">후보 다시 불러오기</button>
          </div>
        ) : !swipeState.candidate ? (
          <div className="mt-3 rounded-xl bg-neutral-50 p-3">
            <p className="break-keep text-sm font-semibold text-neutral-900">
              {!swipeState.loggedIn ? "로그인하면 빠른매칭 후보를 볼 수 있어요." : swipeRegistrationRequired ? "내 오픈카드를 등록하면 빠른매칭을 이용할 수 있어요." : swipeQuotaExhausted ? "오늘 이용 횟수를 모두 썼어요." : "지금 보여드릴 후보가 없어요."}
            </p>
            {!swipeState.loggedIn ? (
              <Link href={quickMatchLoginHref} className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700">로그인하고 보기</Link>
            ) : swipeRegistrationRequired ? (
              <Link href="/dating/card/new?from=quick_match" className="mt-2 inline-flex min-h-11 items-center justify-center rounded-lg bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700">오픈카드 작성</Link>
            ) : swipeQuotaExhausted ? (
              <>
                <p className="mt-1 text-sm text-neutral-600">매일 밤 12시(한국 시간)에 다시 채워져요.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button type="button" onClick={() => handleHomeFeatureTabChange("open_cards")}
                    className="min-h-11 flex-1 whitespace-nowrap rounded-xl border border-neutral-200 bg-white px-3 text-sm font-semibold text-neutral-900">
                    오픈카드 보기
                  </button>
                  {viewerPhoneVerified && hasActiveOneOnOneProfile ? (
                    <button type="button" onClick={() => handleHomeFeatureTabChange("one_on_one")}
                      className="min-h-11 flex-1 whitespace-nowrap rounded-xl border border-rose-100 bg-rose-50 px-3 text-sm font-semibold text-rose-800">
                      1:1 후보 보기
                    </button>
                  ) : null}
                </div>
              </>
            ) : (
              <button type="button" onClick={() => { void loadSwipe(activeSex, { preferCache: false }); }} className="inline-flex min-h-11 items-center text-sm font-semibold underline underline-offset-4">후보 다시 확인</button>
            )}
          </div>
        ) : (
          <div className="mt-3 overflow-hidden rounded-2xl border border-neutral-200 bg-white">
            <div className={`relative overflow-hidden bg-gradient-to-br ${swipeTheme.shell} p-3 pb-4 md:p-4`}>
              <div className={`absolute inset-0 bg-gradient-to-b ${swipeTheme.overlay}`} aria-hidden />
              <div className="absolute -left-10 bottom-[-36px] h-40 w-40 rounded-full bg-white/10" aria-hidden />
              <div className="absolute -right-10 top-[-28px] h-40 w-40 rounded-full bg-white/10" aria-hidden />

              <div className="relative z-10 flex items-start justify-between gap-3">
                <span className="inline-flex rounded-full bg-white/95 px-3 py-1 text-xs font-semibold text-neutral-800">
                  {swipeState.candidate.source_status === "public" ? "공개중" : "지난 카드"}
                </span>
              </div>

              <div className="relative z-10 mt-3 flex h-[172px] items-center justify-center overflow-hidden rounded-2xl sm:h-[210px]">
                {swipeState.candidate.image_url && !swipeImgFailed ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={swipeState.candidate.image_url}
                      alt=""
                      decoding="async"
                      onError={() => setSwipeImgFailed(true)}
                      className={`absolute inset-0 h-full w-full object-cover ${
                        swipeState.candidate.photo_visibility === "public" ? "opacity-34 blur-sm" : "opacity-44 blur-[10px]"
                      }`}
                    />
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={swipeState.candidate.image_url}
                      alt=""
                      decoding="async"
                      className={`relative z-10 h-full w-full object-contain px-2 ${
                        swipeState.candidate.photo_visibility === "public" ? "" : "blur-[9px]"
                      }`}
                    />
                  </>
                ) : null}
              </div>

              <div className="relative z-10 mt-5">
                <div className="flex items-end gap-2 text-white">
                  <span className="text-[22px] font-black tracking-tight">{swipeState.candidate.display_nickname}</span>
                  {swipeState.candidate.age != null ? <span className="pb-0.5 text-[16px] font-semibold text-white/90">{swipeState.candidate.age}세</span> : null}
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {swipeState.candidate.region ? (
                    <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${swipeTheme.chip}`}>{swipeState.candidate.region}</span>
                  ) : null}
                  {swipeState.candidate.height_cm != null ? (
                    <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${swipeTheme.chip}`}>키 {swipeState.candidate.height_cm}cm</span>
                  ) : null}
                  {swipeState.candidate.job ? (
                    <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${swipeTheme.chip}`}>{swipeState.candidate.job}</span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="space-y-2.5 p-3 md:p-5">
              {swipeState.candidate.ideal_type ? (
                <p className="text-[16px] leading-7 text-neutral-700">{maskIdealTypeForPreview(swipeState.candidate.ideal_type)}</p>
              ) : null}
              {swipeState.candidate.strengths_text ? <p className="text-sm leading-6 text-neutral-500">{swipeState.candidate.strengths_text}</p> : null}

              <div className="flex flex-wrap gap-2">
                {swipeState.candidate.training_years != null ? (
                  <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-500">운동 {swipeState.candidate.training_years}년</span>
                ) : null}
                {swipeState.candidate.is_3lift_verified ? (
                  <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">3대 인증 완료</span>
                ) : null}
                {swipeState.candidate.sex === "male" && swipeState.candidate.total_3lift != null ? (
                  <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700">
                    3대 {swipeState.candidate.total_3lift}kg
                  </span>
                ) : null}
              </div>

              {!swipeState.loggedIn ? (
                <p className="text-xs leading-5 text-neutral-600">오픈카드를 등록한 회원은 라이크를 보낼 수 있어요.</p>
              ) : swipeRegistrationRequired ? (
                <p className="text-xs leading-5 text-neutral-600">라이크나 넘기기를 하려면 내 오픈카드를 먼저 등록해 주세요.</p>
              ) : null}
              <div className="grid grid-cols-2 gap-2 pt-1 sm:gap-3">
                {!swipeState.loggedIn ? (
                  <Link href={quickMatchLoginHref} className="col-span-2 inline-flex min-h-12 items-center justify-center rounded-xl bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700">
                    로그인하고 보기
                  </Link>
                ) : !swipeState.canSwipe ? (
                  <Link href="/dating/card/new?from=quick_match" className="col-span-2 inline-flex min-h-12 items-center justify-center rounded-xl bg-rose-600 px-4 text-sm font-bold text-white hover:bg-rose-700">
                    오픈카드 작성
                  </Link>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleSwipe("pass")}
                      disabled={swipeSubmitting}
                      className="inline-flex min-h-[54px] items-center justify-center rounded-[18px] border border-neutral-200 bg-white px-4 text-lg font-bold text-neutral-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      넘기기
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSwipe("like")}
                      disabled={swipeSubmitting || (swipeState.unlimitedPass === true && swipeState.remaining <= 0)}
                      className="inline-flex min-h-[54px] items-center justify-center rounded-[18px] bg-rose-600 px-4 text-lg font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      라이크
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
        {showMemberOffers ? <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-neutral-100 pt-3">
          {hasLovePassQuickMatch ? (
            <Link href="/dating/love-pass" prefetch={false} className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"><LovePassIcon />패스 이용 중 <span aria-hidden="true">›</span></Link>
          ) : swipeSubscriptionStatus?.status === "active" ? (
            <p className="text-xs text-neutral-600">플러스 이용 중 · 노출 강화 적용</p>
          ) : swipeSubscriptionStatus?.status === "pending" ? (
            <p className="text-xs text-neutral-600">빠른매칭 플러스 승인 대기 중</p>
          ) : showSwipePlusOffer && viewerPhoneVerified && !swipeRegistrationRequired && swipeReady && !swipeState.loadError ? (
            swipeQuotaExhausted ? (
              <QuickMatchQuotaOffer key={draftUserId} openPlus={() => setSwipePremiumGuideOpen(true)} />
            ) : <>
              <button type="button" onClick={() => setSwipePremiumGuideOpen(true)} className="inline-flex min-h-11 items-center rounded-md px-2 text-xs font-medium text-neutral-700 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900">
                빠른매칭 플러스
              </button>
              <LovePassLink />
            </>
          ) : null}
        </div> : null}
      </section>
      ) : null}
      {showQuickMatchSection ? profileStartCard : null}
      {showQuickMatchSection && showMemberOffers && swipeReady && swipeState.loggedIn && !swipeState.loadError &&
        !swipeRefreshing && !swipeRegistrationRequired && !swipeState.candidate && !swipePremiumGuideOpen ? (
          <RomanceHint kind="saju" />
        ) : null}

      {showQuickMatchSection && swipePremiumGuideOpen && showSwipePlusOffer && swipeSubscriptionStatus?.status === "none" ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-[28px] bg-white p-5 shadow-[0_24px_80px_rgba(15,23,42,0.24)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-lg font-black text-neutral-950">빠른매칭 플러스</p>
                <p className="mt-1 text-sm leading-6 text-neutral-600">
                  기본은 하루 {swipeSubscriptionStatus?.baseLimit ?? 5}회예요. 플러스를 시작하면 {SWIPE_PREMIUM_DURATION_DAYS}일 동안 하루{" "}
                  {swipeSubscriptionStatus?.premiumLimit ?? SWIPE_PREMIUM_DAILY_LIMIT}회까지 보고, 내 프로필도 빠른매칭에서 더 잘 보이게 돼요.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSwipePremiumGuideOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-neutral-200 text-lg text-neutral-500 hover:bg-neutral-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900 disabled:cursor-not-allowed"
                aria-label="빠른매칭 플러스 안내 닫기"
              >
                ×
              </button>
            </div>
            <DatingPlusOffers
              mode="swipe"
              placement="open_card_quick_match_modal"
              disabled={!viewerLoggedIn || swipeSubscriptionLoading}
              className="mt-4"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <a
                href={OPEN_KAKAO_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-neutral-200 bg-white px-4 text-sm font-semibold text-neutral-700 hover:bg-neutral-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
              >
                오픈카톡 문의
              </a>
            </div>
          </div>
        </div>
      ) : null}

      {showOpenCardSection && cardsAudience?.canSwitchSex === true ? (
        <div role="group" aria-label="오픈카드 보기 설정" className={`mb-2 gap-0.5 rounded-xl border border-neutral-200 bg-white p-1 ${
          cardsAudience.status === "guest" ? "grid grid-cols-2 sm:inline-grid" : "inline-flex"
        }`}>
          {(cardsAudience.status === "guest" ? ["male", "female"] as const : ["female", "male"] as const).map((sex) => (
            <button key={sex} type="button" aria-pressed={activeSex === sex}
              onClick={() => { if (activeSex !== sex) void handleOpenCardSexChange(sex); }}
              className={`inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 ${
                activeSex === sex ? "bg-rose-50 text-rose-800" : "text-neutral-600 hover:bg-neutral-50 hover:text-neutral-900"
              }`}>
              {sex === "female" ? "여자 카드" : "남자 카드"}
            </button>
          ))}
        </div>
      ) : null}

      {viewerLoggedIn && (showOpenCardSection || showOneOnOneSection) ? <FriendRecommendationBasketButton /> : null}

      {showOneOnOneSection ? (
        <OneOnOneHomePanel
          profileDraftAvailable={showDraftResumeCard}
          focusedMatchId={searchParams.get("matchId")}
          focusedCandidateId={previewFocus && previewFocus.viewer === draftUserId ? previewFocus.id : null}
          arrivedFromOnboarding={arrivedFromDatingOnboarding}
          addOpenCardHref={openCardPresenceReady && !openCardPresenceError && !hasAnyOpenCardProfile && !showDraftResumeCard ? OPEN_CARD_ONBOARDING_HREF : undefined}
          viewerLoggedIn={viewerLoggedIn}
          profileStartHref={profileStartHref}
          profileStartCta={profileStartCta}
          loading={!viewerSessionReady || oneOnOneHomeLoading || (viewerLoggedIn && !oneOnOneHome && !oneOnOneHomeError)}
          sessionError={viewerSessionError}
          onRetrySession={() => viewerSessionRetryRef.current?.()}
          error={oneOnOneHomeError}
          recommendationsLoading={oneOnOneRecommendationsLoading}
          recommendationsError={oneOnOneRecommendationsError}
          data={oneOnOneHome}
          processingMatchIds={processingOneOnOneMatchIds}
          processingContactIds={processingOneOnOneContactIds}
          processingNudgeIds={processingOneOnOneNudgeIds}
          processingAutoKeys={processingOneOnOneAutoKeys}
          refreshingRecommendationIds={refreshingOneOnOneRecommendationIds}
          onMatchAction={handleOneOnOneMatchAction}
          onReported={(result) => {
            if (result.blocked) {
              oneOnOneHomeRequest.cancel();
              oneOnOneRecommendationsRequest.cancel();
              setOneOnOneHome(current => current ? { ...current, matches: hideReportedMatches(current.matches, result) } : current);
              setOneOnOneRecommendations(current => hideReportedRecommendations(current, result));
            }
            void reloadOneOnOneHome();
          }}
          onReload={() => { void reloadOneOnOneHome(); }}
          onRetryRecommendations={() => { void reloadOneOnOneRecommendationsOnly().catch(() => {}); }}
          onCandidateHidden={handleHideOneOnOneCandidate}
          onCandidateRestored={() => reloadOneOnOneHome(true, true)}
          onFavoriteChanged={handleOneOnOneFavoriteChanged}
          focusIncomingRequests={searchParams.get("focus") === "incoming"}
          onContactCheckout={handleOneOnOneContactCheckout}
          onContactNudge={handleOneOnOneContactNudge}
          onAutoSelect={handleOneOnOneAutoSelect}
          onRefreshRecommendations={handleOneOnOneRecommendationRefresh}
          onReplaceCandidate={replaceOneOnOneCandidate}
          singleRefreshBusy={singleRefreshBusy}
          singleRefreshNotice={singleRefreshNotice}
          singleRefreshViewerId={draftUserId}
          singleRefreshIdentity={oneOnOneReplaceIdentityRef}
          refreshNotice={oneOnOneRefreshNotice}
        />
      ) : null}

      {showOpenCardSection && cardsAudience?.status === "missing" ? (
        <ViewerSexSelection saving={viewerSexSaving} error={viewerSexError} onSelect={(sex) => { void handleViewerSexSelection(sex); }} />
      ) : null}

      {showOpenCardSection && cardsAudience?.status === "conflict" ? (
        <section className="mb-5 rounded-[26px] border border-amber-200 bg-amber-50 p-5 text-center">
          <p className="text-base font-black text-amber-950">성별 정보 확인이 필요합니다</p>
          <p className="mt-2 text-sm leading-6 text-amber-800">
            기존 오픈카드와 1:1 카드의 성별 정보가 서로 달라 자동으로 결정하지 않았습니다.
          </p>
          <a
            href={OPEN_KAKAO_URL}
            target="_blank"
            rel="noreferrer"
            className="mt-4 inline-flex min-h-[46px] items-center justify-center rounded-2xl bg-amber-900 px-5 text-sm font-black text-white"
          >
            고객센터 문의
          </a>
        </section>
      ) : null}

      {showOpenCardSection && cardsAudience?.status === "unavailable" ? (
        <section className="mb-5 rounded-[26px] border border-neutral-200 bg-white p-5 text-center">
          <p className="text-base font-black text-neutral-950">성별 정보를 확인하지 못했습니다</p>
          <p className="mt-2 text-sm text-neutral-500">잠시 후 다시 시도해주세요.</p>
          <button
            type="button"
            onClick={() => void loadInitial()}
            className="mt-4 min-h-[46px] rounded-2xl bg-neutral-950 px-5 text-sm font-black text-white"
          >
            다시 시도
          </button>
        </section>
      ) : null}

      {showOpenCardSection && !openCardsAudienceBlocked && paidCardsError ? (
        <div role="status" className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-600">
          <span>{paidCardsError}</span>
          <button type="button" onClick={() => void refreshSecondary()} className="min-h-10 shrink-0 px-2 font-semibold">다시 불러오기</button>
        </div>
      ) : null}
      {showOpenCardSection && !openCardsAudienceBlocked && paidCardsLoading ? (
        <p role="status" className="mb-2 text-xs text-neutral-500">대기 없이 등록 카드 불러오는 중...</p>
      ) : null}
      {showOpenCardSection && (!openCardsScope || loading) && !viewerSessionError ? (
        <p className="text-neutral-400 text-center py-10">불러오는 중...</p>
      ) : showOpenCardSection && openCardsScope && !openCardsAudienceBlocked ? (
        <Section
          title={activeSex === "male" ? "남자 오픈카드" : "여자 오픈카드"}
          currentCount={activeCurrentCount + activePaidItems.length}
          paidItems={activePaidItems}
          items={activeOpenItems}
          hasMore={activeHasMore}
          onMore={activeSex === "male" ? loadMoreMale : loadMoreFemale}
          viewerLoggedIn={viewerLoggedIn}
          rememberScroll={rememberOpenCardsScroll}
          guideOpen={openCardMatchGuideOpen}
          onGuideToggle={() => setOpenCardMatchGuideOpen((open) => !open)}
          showPassOffer={showMemberOffers}
          event={process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED === "1" && showOpenCardSection && <SocksBanner />}
          spotlight={process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED === "1" && showMemberOffers && draftUserId ? <InstagramSpotlightCard key={draftUserId} /> : null}
          offer={profileOffer}
          showQuizHint={viewerSessionReady && !viewerSessionError && !paidCardsLoading && !paidCardsError}
        />
      ) : null}

      {showOpenCardSection && homeAdLink && !isOneOnOneWaitNotice ? (
        <a
          href={homeAdLink.linkUrl}
          target={homeAdLink.linkUrl.startsWith("/") ? undefined : "_blank"}
          rel={homeAdLink.linkUrl.startsWith("/") ? undefined : "noreferrer"}
          className="mt-4 flex min-h-11 items-center gap-2 rounded-lg border border-neutral-200 bg-neutral-50 px-3 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900"
          title={homeAdLink.description || homeAdLink.title}
        >
          <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#f0003d]" aria-hidden />
          <span className="min-w-0 truncate">{homeAdLink.title}</span>
          <span className="ml-auto shrink-0 text-[11px] text-neutral-600">보기 &rsaquo;</span>
        </a>
      ) : null}

      {selectedReelsListing ? (
        <div className="fixed inset-0 z-[80] overflow-y-auto bg-black/45 px-4 py-6 backdrop-blur-sm">
          <div className="mx-auto max-w-md rounded-[24px] bg-white p-5 shadow-[0_24px_60px_rgba(15,23,42,0.22)]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-black text-rose-600">릴스 매물 지원</p>
                <h2 className="mt-1 text-xl font-black tracking-tight text-neutral-950">{selectedReelsListing.title}</h2>
                {selectedReelsListing.description ? (
                  <p className="mt-2 text-sm leading-6 text-neutral-500">{selectedReelsListing.description}</p>
                ) : null}
                <p className="mt-2 text-xs font-semibold text-neutral-500">가입 후 휴대폰 번호 인증을 완료한 회원만 지원할 수 있습니다.</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReelsListing(null)}
                className="h-9 w-9 shrink-0 rounded-full border border-neutral-200 bg-white text-sm font-black text-neutral-500"
                aria-label="닫기"
              >
                ×
              </button>
            </div>

            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              <input
                type="number"
                inputMode="numeric"
                value={reelsApplyForm.age}
                onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, age: e.target.value }))}
                placeholder="나이"
                className="h-11 rounded-xl border border-neutral-200 px-3 text-sm outline-none focus:border-rose-300"
              />
              <input
                type="number"
                inputMode="numeric"
                value={reelsApplyForm.height_cm}
                onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, height_cm: e.target.value }))}
                placeholder="키"
                className="h-11 rounded-xl border border-neutral-200 px-3 text-sm outline-none focus:border-rose-300"
              />
              <input
                value={reelsApplyForm.region}
                onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, region: e.target.value }))}
                placeholder="지역"
                className="h-11 rounded-xl border border-neutral-200 px-3 text-sm outline-none focus:border-rose-300"
              />
              <input
                value={reelsApplyForm.job}
                onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, job: e.target.value }))}
                placeholder="직업"
                className="h-11 rounded-xl border border-neutral-200 px-3 text-sm outline-none focus:border-rose-300"
              />
              <input
                type="number"
                inputMode="numeric"
                value={reelsApplyForm.training_years}
                onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, training_years: e.target.value }))}
                placeholder="운동 경력"
                className="h-11 rounded-xl border border-neutral-200 px-3 text-sm outline-none focus:border-rose-300"
              />
              <input
                value={reelsApplyForm.instagram_id}
                onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, instagram_id: e.target.value }))}
                placeholder="인스타 ID (@ 없이)"
                className="h-11 rounded-xl border border-neutral-200 px-3 text-sm outline-none focus:border-rose-300"
              />
            </div>
            <textarea
              value={reelsApplyForm.intro_text}
              onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, intro_text: e.target.value }))}
              placeholder="간단한 소개"
              className="mt-2 min-h-[110px] w-full rounded-xl border border-neutral-200 px-3 py-3 text-sm outline-none focus:border-rose-300"
            />
            <div className="mt-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-3">
              <p className="text-xs font-black text-neutral-700">사진 첨부</p>
              <p className="mt-1 text-xs text-neutral-500">사진은 선택사항입니다.</p>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setReelsApplyPhoto(e.target.files?.[0] ?? null)}
                className="mt-2 block w-full text-xs text-neutral-600"
              />
              {reelsApplyPhoto ? (
                <button
                  type="button"
                  onClick={() => setReelsApplyPhoto(null)}
                  className="mt-2 text-xs font-semibold text-neutral-500 underline"
                >
                  {reelsApplyPhoto.name} 선택 취소
                </button>
              ) : null}
            </div>
            <label className="mt-3 flex items-start gap-2 text-xs leading-5 text-neutral-500">
              <input
                type="checkbox"
                checked={reelsApplyForm.consent}
                onChange={(e) => setReelsApplyForm((prev) => ({ ...prev, consent: e.target.checked }))}
                className="mt-1"
              />
              릴스 매물 지원 확인을 위해 입력한 정보가 관리자에게 전달되는 것에 동의합니다.
            </label>
            {!viewerPhoneVerified ? (
              <Link
                href="/mypage"
                className="mt-3 flex h-11 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-sm font-black text-rose-700"
              >
                마이페이지에서 휴대폰 인증하기
              </Link>
            ) : null}
            {reelsApplyError ? <p className="mt-3 text-xs font-semibold text-rose-600">{reelsApplyError}</p> : null}
            {reelsApplyDone ? <p className="mt-3 text-xs font-semibold text-emerald-700">{reelsApplyDone}</p> : null}
            <button
              type="button"
              onClick={() => void handleReelsApplySubmit()}
              disabled={reelsApplySubmitting || Boolean(reelsApplyDone) || !viewerPhoneVerified}
              className="mt-4 h-12 w-full rounded-2xl bg-rose-600 text-sm font-black text-white disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!viewerPhoneVerified ? "번호 인증 후 지원 가능" : reelsApplySubmitting ? "저장 중..." : reelsApplyDone ? "지원 완료" : "지원하기"}
            </button>
          </div>
        </div>
      ) : null}
      </OpenCardPassProvider>
    </main>
  );
}

function Section({
  event,
  spotlight,
  offer,
  title,
  currentCount,
  paidItems,
  items,
  hasMore,
  onMore,
  viewerLoggedIn,
  rememberScroll,
  guideOpen,
  onGuideToggle,
  showPassOffer,
  showQuizHint,
}: {
  event: React.ReactNode;
  spotlight: React.ReactNode;
  offer: React.ReactNode;
  title: string;
  currentCount: number;
  paidItems: PaidCard[];
  items: PublicCard[];
  hasMore: boolean;
  onMore: () => void;
  viewerLoggedIn: boolean;
  rememberScroll: () => void;
  guideOpen: boolean;
  onGuideToggle: () => void;
  showPassOffer: boolean;
  showQuizHint: boolean;
}) {
  const pinnedPaidItems = paidItems;

  return (
    <section>
      <div className="mb-2">
        <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <h2 className="min-w-0 text-lg font-bold text-neutral-950 sm:text-xl">
            {title} <span className="whitespace-nowrap text-xs font-medium text-neutral-600">{currentCount}명 공개 중</span>
          </h2>
          <div className="flex flex-wrap items-center gap-x-1">
            {showPassOffer ? <LovePassLink placement="open-card-home" /> : null}
            <button
              type="button"
              onClick={onGuideToggle}
              aria-expanded={guideOpen}
              aria-controls="open-card-matching-guide"
              className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-neutral-700 transition hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700"
            >
              <span className="grid h-4 w-4 place-items-center rounded-full border border-neutral-300 bg-white text-[10px] text-neutral-700" aria-hidden>?</span>
              {guideOpen ? "닫기" : "매칭 안내"}
            </button>
          </div>
        </div>
        <div id="open-card-matching-guide" hidden={!guideOpen} className="mt-2 rounded-xl border border-rose-100 bg-rose-50/60 px-3 py-2.5">
          <p className="text-sm font-semibold text-rose-900">오픈카드 매칭은 이렇게 진행돼요</p>
          <p className="mt-1 break-keep text-xs font-medium leading-5 text-rose-800">
            공개된 카드 확인 → 지원서 보내기 → 카드 작성자가 수락하면 매칭 완료 후 인스타 공개
          </p>
          <p className="mt-1 break-keep text-xs leading-5 text-rose-800">‘지원권 차감 없음’이 표시된 카드는 지원권을 쓰지 않아요.</p>
        </div>
      </div>
      <InstagramSpotlightFeed
        event={event}
        spotlight={spotlight}
        offer={offer}
        items={items}
        inlineHint={showQuizHint ? <RomanceHint kind="quiz" /> : null}
        paidCards={pinnedPaidItems.length > 0 ? (
          <div className={`mb-3 grid gap-2.5 md:gap-3 ${pinnedPaidItems.length === 1 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-2"}`}>
            {pinnedPaidItems.map((card) => (
              <PaidCardRow key={card.id} card={card} viewerLoggedIn={viewerLoggedIn} rememberScroll={rememberScroll} />
            ))}
          </div>
        ) : null}
        emptyNotice={(
          <p className="rounded-[26px] border border-black/5 bg-white p-5 text-sm text-neutral-500 shadow-[0_10px_28px_rgba(15,23,42,0.04)]">
            현재 공개중인 카드가 없습니다.
          </p>
        )}
        pagination={hasMore && viewerLoggedIn ? (
          <button
            type="button"
            onClick={onMore}
            className="mt-4 min-h-[48px] w-full rounded-lg border border-neutral-200 bg-white text-sm font-bold text-neutral-700 hover:bg-neutral-50"
          >
            더보기
          </button>
        ) : null}
        renderCard={(card) => (
          <CardRow key={card.id} card={card} viewerLoggedIn={viewerLoggedIn} rememberScroll={rememberScroll} />
        )}
      />
    </section>
  );
}

function PaidCardRow({ card, viewerLoggedIn, rememberScroll }: { card: PaidCard; viewerLoggedIn: boolean; rememberScroll: () => void }) {
  const router = useRouter();
  const isPriority = card.display_mode !== "instant_public";
  const { framed, plan } = useChristmasCardTheme(viewerLoggedIn ? card : null);
  const theme = getCardVisualTheme(card.id);
  const photos = card.photo_visibility === "public" && Array.isArray(card.image_urls)
    ? [...new Set(card.image_urls.filter(Boolean))].slice(0, 2) : [];
  const singlePhoto = photos[0] || card.thumbUrl;
  const detailHref = viewerLoggedIn ? `/dating/paid/${card.id}` : buildLoginRedirect(`/dating/paid/${card.id}`);
  const applyHref = viewerLoggedIn ? `/dating/paid/${card.id}/apply` : buildLoginRedirect(`/dating/paid/${card.id}/apply`);
  const warmRoute = useCallback(() => {
    cachePaidCardDetail(card.id, {
      id: card.id,
      nickname: card.nickname,
      is_phone_verified: card.is_phone_verified,
      gender: card.gender,
      age: card.age,
      region: card.region,
      height_cm: card.height_cm,
      job: card.job,
      training_years: card.training_years,
      strengths_text: card.strengths_text,
      ideal_text: card.ideal_text,
      intro_text: null,
      expires_at: card.expires_at,
      image_urls: Array.isArray(card.image_urls) && card.image_urls.length > 0 ? card.image_urls : card.thumbUrl ? [card.thumbUrl] : [],
      photo_visibility: card.photo_visibility,
    });
    router.prefetch(detailHref);
    router.prefetch(applyHref);
  }, [applyHref, card, detailHref, router]);

  return (
    <div className={`flex h-full flex-col overflow-hidden rounded-xl ${framed ? "christmas-frame" : "border border-neutral-200 bg-white"}`}>
      <div className={`relative min-h-[190px] overflow-hidden bg-gradient-to-br ${theme.shell} ${framed ? "p-2.5" : "p-3"} md:min-h-[220px]`}>
        <div className={`absolute inset-0 bg-gradient-to-b ${theme.overlay}`} aria-hidden />
        <div className="absolute -left-10 bottom-[-30px] h-36 w-36 rounded-full bg-white/10" aria-hidden />
        <div className="absolute -right-10 top-[-24px] h-32 w-32 rounded-full bg-white/10" aria-hidden />
        {photos.length >= 2 ? (
          <div className="absolute inset-0 grid grid-cols-2 gap-1 px-2 py-2">
            {photos.map((url) => (
              <OpenCardImage key={url} src={url} loading="lazy" className="h-full w-full object-contain" />
            ))}
          </div>
        ) : singlePhoto ? (
          <OpenCardImage src={singlePhoto} alternateSrc={card.thumbUrl} loading="lazy"
            className="absolute inset-0 h-full w-full object-contain px-2 py-2" />
        ) : null}

        <div className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-t from-black/75 via-black/25 to-transparent" aria-hidden />
        <div className="relative z-10 flex flex-wrap items-start gap-1.5">
          <span className="inline-flex whitespace-nowrap rounded-full bg-white/95 px-2 py-1 text-xs font-semibold text-neutral-800">
            {isPriority ? "추천 등록" : "바로 공개"}
          </span>
          {isPriority && card.expires_at ? (
            <span className="inline-flex rounded-full bg-black/65 px-2 py-1 text-xs font-semibold text-white">
              잔여 {formatRemainingToKorean(card.expires_at)}
            </span>
          ) : null}
        </div>

        <div className="relative z-10 mt-4">
          <div className="flex items-end gap-2 text-white">
            <span className="min-w-0 break-words text-[20px] font-black tracking-tight">{card.nickname}</span>
            {card.age != null ? <span className="shrink-0 pb-0.5 text-base font-semibold text-white/90">{card.age}</span> : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {card.region ? <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${theme.chip}`}>{card.region}</span> : null}
            {card.height_cm != null ? (
              <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${theme.chip}`}>키 {card.height_cm}cm</span>
            ) : null}
            {card.job ? <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${theme.chip}`}>{card.job}</span> : null}
          </div>
        </div>
      </div>

      {plan ? <ChristmasBadge plan={plan} /> : null}
      <div className={`flex flex-1 flex-col ${framed ? "p-2.5" : "p-3"}`}>
        <div className="flex flex-wrap gap-2">
          <PhoneVerifiedBadge verified={card.is_phone_verified} />
          {card.training_years != null ? (
            <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-500">운동 {card.training_years}년</span>
          ) : null}
          {card.is_3lift_verified ? (
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">3대 인증 완료</span>
          ) : null}
        </div>

        {card.strengths_text ? <p className="mt-3 line-clamp-2 text-sm leading-5 text-neutral-700">{card.strengths_text}</p> : null}
        {card.ideal_text ? <p className="mt-2 line-clamp-2 text-xs leading-5 text-neutral-500">{card.ideal_text}</p> : null}

        <div className="mt-auto grid gap-2 pt-4">
          <Link
            href={detailHref}
            prefetch
            onMouseEnter={warmRoute}
            onClick={rememberScroll}
            onTouchStart={warmRoute}
            onTouchEnd={rememberScroll}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-neutral-200 bg-white px-2 text-sm font-bold text-neutral-700 hover:bg-neutral-50"
          >
            {viewerLoggedIn ? "상세보기" : "로그인 후 보기"}
          </Link>
          <Link
            href={applyHref}
            prefetch
            onMouseEnter={warmRoute}
            onClick={rememberScroll}
            onTouchStart={warmRoute}
            onTouchEnd={rememberScroll}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-rose-600 px-2 text-sm font-bold text-white hover:bg-rose-700"
          >
            {viewerLoggedIn ? "지원하기" : "로그인 후 지원"}
          </Link>
          <p className="text-center text-xs font-medium leading-4 text-emerald-800">지원권 차감 없음</p>
          {viewerLoggedIn ? <FriendRecommendButton kind="paid_card" cardId={card.id} label={card.nickname} /> : null}
        </div>
      </div>
    </div>
  );
}

function CardRow({ card, viewerLoggedIn, rememberScroll }: { card: PublicCard; viewerLoggedIn: boolean; rememberScroll: () => void }) {
  const router = useRouter();
  const ideal = maskIdealTypeForPreview(card.ideal_type);
  const [imgFailed, setImgFailed] = useState(false);
  const theme = getCardVisualTheme(card.id);
  const detailHref = viewerLoggedIn ? `/community/dating/cards/${card.id}` : buildLoginRedirect(`/community/dating/cards/${card.id}`);
  const applyHref = viewerLoggedIn ? `/community/dating/cards/${card.id}/apply` : buildLoginRedirect(`/community/dating/cards/${card.id}/apply`);
  const warmRoute = useCallback(() => {
    router.prefetch(detailHref);
    router.prefetch(applyHref);
  }, [applyHref, detailHref, router]);

  return (
    <div className={`flex h-full flex-col overflow-hidden rounded-xl border bg-white ${openCardBorderClass(card)}`}>
      <div className={`relative min-h-[190px] overflow-hidden bg-gradient-to-br ${theme.shell} p-3 md:min-h-[220px]`}>
        <div className={`absolute inset-0 bg-gradient-to-b ${theme.overlay}`} aria-hidden />
        <div className="absolute -left-10 bottom-[-30px] h-36 w-36 rounded-full bg-white/10" aria-hidden />
        <div className="absolute -right-10 top-[-24px] h-32 w-32 rounded-full bg-white/10" aria-hidden />

        {card.image_urls.length > 0 && !imgFailed ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={card.image_urls[0]}
              alt=""
              loading="lazy"
              decoding="async"
              onError={() => setImgFailed(true)}
              className={`absolute inset-0 h-full w-full object-cover ${
                card.photo_visibility === "public" ? "opacity-28 blur-sm" : "opacity-40 blur-[10px]"
              }`}
            />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={card.image_urls[0]}
              alt=""
              loading="lazy"
              decoding="async"
              className={`absolute inset-0 h-full w-full object-contain px-2 py-2 ${card.photo_visibility === "public" ? "" : "blur-[9px]"}`}
            />
          </>
        ) : null}

        <div className="pointer-events-none absolute inset-0 z-[1] bg-gradient-to-t from-black/75 via-black/20 to-transparent" aria-hidden />
        <div className="relative z-10 flex flex-wrap items-start gap-1.5">
          <span className="inline-flex rounded-full bg-black/65 px-2 py-1 text-xs font-semibold text-white">
            {card.expires_at ? `잔여 ${formatRemainingToKorean(card.expires_at)}` : "대기열"}
          </span>
          {card.is_3lift_verified ? (
            <span className="inline-flex whitespace-nowrap rounded-full bg-white/95 px-2 py-1 text-xs font-semibold text-neutral-800">3대 인증</span>
          ) : null}
        </div>

        <div className="relative z-10 mt-4">
          <div className="flex items-end gap-2 text-white">
            <span className="min-w-0 break-words text-[20px] font-black tracking-tight">{card.display_nickname}</span>
            {card.age != null ? <span className="shrink-0 pb-0.5 text-base font-semibold text-white/90">{card.age}</span> : null}
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {card.region ? <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${theme.chip}`}>{card.region}</span> : null}
            {card.job ? <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${theme.chip}`}>{card.job}</span> : null}
            {card.height_cm != null ? (
              <span className={`inline-flex rounded-full border px-3 py-1 text-sm font-semibold ${theme.chip}`}>키 {card.height_cm}cm</span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col p-3">
        <div className="flex flex-wrap gap-2">
          <PhoneVerifiedBadge verified={card.is_phone_verified} />
          {card.training_years != null ? (
            <span className="rounded-full bg-neutral-100 px-3 py-1 text-xs font-semibold text-neutral-500">운동 {card.training_years}년</span>
          ) : null}
          {card.total_3lift != null ? (
            <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-700">3대 {card.total_3lift}kg</span>
          ) : null}
        </div>

        {card.strengths_text ? <p className="mt-3 line-clamp-2 text-sm leading-5 text-neutral-700">{card.strengths_text}</p> : null}
        {ideal ? <p className="mt-2 line-clamp-2 text-xs leading-5 text-neutral-500">{ideal}</p> : null}
        {viewerLoggedIn ? <div className="text-right"><FriendRecommendButton kind="open_card" cardId={card.id} label={card.display_nickname} /></div> : null}

        <div className="mt-auto grid gap-2 pt-4">
          <Link
            href={detailHref}
            prefetch
            onMouseEnter={warmRoute}
            onClick={rememberScroll}
            onTouchStart={warmRoute}
            onTouchEnd={rememberScroll}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg border border-neutral-200 bg-white px-2 text-sm font-bold text-neutral-700 hover:bg-neutral-50"
          >
            {viewerLoggedIn ? "상세보기" : "로그인 후 보기"}
          </Link>
          <Link
            href={applyHref}
            prefetch
            onMouseEnter={warmRoute}
            onClick={rememberScroll}
            onTouchStart={warmRoute}
            onTouchEnd={rememberScroll}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-rose-600 px-2 text-sm font-bold text-white hover:bg-rose-700"
          >
            {viewerLoggedIn ? "지원하기" : "로그인 후 지원"}
          </Link>
        </div>
      </div>
    </div>
  );
}


