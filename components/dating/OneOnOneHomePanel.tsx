"use client";

import Link from "next/link";
import OneOnOnePhotoPreview from "@/components/dating/OneOnOnePhotoPreview";
import type { PayerContactChoice } from "@/lib/dating-private-contact";
import OneOnOneExchangedContact from "@/components/dating/OneOnOneExchangedContact";
import FriendRecommendButton from "@/components/dating/sharing/FriendRecommendButton";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import DatingReportButton, { type DatingReportTargetType, type DatingReportResult } from "@/components/DatingReportButton";
import OneOnOneRefreshControl, { type OneOnOneRefreshNotice } from "@/components/dating/OneOnOneRefreshControl";
import OneOnOneCandidateRegionNotice from "@/components/dating/OneOnOneCandidateRegionNotice";
import OneOnOnePlusStatus from "@/components/dating/OneOnOnePlusStatus";
import DatingPlusOffers from "@/components/dating/DatingPlusOffers";
import OneOnOneContactNudge from "@/components/dating/OneOnOneContactNudge";
import OneOnOneContactOffer from "@/components/dating/OneOnOneContactOffer";
import OneOnOneProfileSummary from "@/components/dating/OneOnOneProfileSummary";
import OneOnOneProfileStateNotice from "@/components/dating/OneOnOneProfileStateNotice";
import OneOnOneIncomingRequests from "@/components/dating/OneOnOneIncomingRequests";
import OneOnOneNextSteps from "@/components/dating/OneOnOneNextSteps";
import OneOnOneContactList from "@/components/dating/OneOnOneContactList";
import OneOnOneContactPending from "@/components/dating/OneOnOneContactPending";
import OneOnOneUnavailableNotice from "@/components/dating/OneOnOneUnavailableNotice";
import { oneOnOneEndedNotice } from "@/lib/dating-1on1-notification-status";
import { canOfferOneOnOneContact, normalizeOneOnOneMatchId, oneOnOneMatchHref } from "@/lib/dating-1on1-match-navigation";
import OneOnOneExpansionPanel from "@/components/dating/OneOnOneExpansionPanel";
import CandidateImpression from "@/components/dating/CandidateImpression";
import OneOnOneCandidateReplaceButton from "@/components/dating/OneOnOneCandidateReplaceButton";
import OneOnOneCandidateViewControls from "@/components/dating/OneOnOneCandidateViewControls";
import OneOnOneCandidateAvailabilityNotice, { firstWaitingSingleCandidateGroup } from "@/components/dating/OneOnOneCandidateAvailabilityNotice";
import { DEFAULT_CANDIDATE_VIEW, readCandidateViewRange, selectCandidateView, type CandidateAgeRange, type CandidateViewOptions } from "@/lib/dating-1on1-candidate-view";
import { eligibleForSingleCandidateRefresh, type SingleCandidateRefreshFields, type SingleCandidateRefreshNotice } from "@/lib/use-one-on-one-candidate-replace";
import CandidateFavoriteButton from "@/components/dating/CandidateFavoriteButton";
import OneOnOneFavorites from "@/components/dating/OneOnOneFavorites";
import { getOneOnOneStarterKeys, getOneOnOneStarterGroups } from "@/lib/dating-1on1-starter";
import { shouldShowFirstOneOnOneRequest } from "@/lib/dating-1on1-participation";
import { CandidateHideButton, CandidateHidesPanel } from "@/components/dating/CandidateHides";
import { getOneOnOneActionSummary, getOneOnOneMatchLabel, isIncomingOneOnOneRequest } from "@/lib/dating-1on1-action-copy";
import { getOneOnOneMobileAction, getSharedCandidateMunicipality, ONE_ON_ONE_HOME_VISIBLE_MATCHES } from "@/lib/dating-1on1-mobile-action";
import { VIEWER_SESSION_ERROR } from "@/lib/viewer-session-recovery";
import { ONE_ON_ONE_HOME_HREF } from "@/lib/dating-navigation";
import { ONE_ON_ONE_CONTACT_PRICE_KRW } from "@/lib/dating-contact-price";
import type { OneOnOneContactNudgePresetKey, OneOnOneContactNudgeSummary } from "@/lib/dating-1on1-contact-nudge";

type OneOnOneCardPreview = {
  shared_fit_label?: string;
  recommendation_region_widened?: boolean;
  id?: string;
  user_id?: string;
  name?: string | null;
  display_nickname?: string | null;
  nickname?: string | null;
  sex?: "male" | "female";
  age?: number | null;
  birth_year?: number | null;
  region?: string | null;
  job?: string | null;
  height_cm?: number | null;
  intro_text?: string | null;
  strengths_text?: string | null;
  preferred_partner_text?: string | null;
  photo_signed_urls?: string[];
  status?: string | null;
  archived?: boolean;
};

type OneOnOneRecommendationGroup = SingleCandidateRefreshFields & {
  priority_candidate_ids?: string[];
  daily_candidate_ids?: string[];
  starter_candidate_ids?: string[];
  hides_enabled?: boolean;
  hidden_candidate_ids?: string[];
  recommendation_region_widened?: boolean;
  new_candidate_notice?: import("@/lib/dating-1on1-new-candidate-notice").OneOnOneNewCandidateNotice | null;
  recommendation_availability?: import("@/lib/dating-1on1-candidate-availability").OneOnOneCandidateAvailability | null;
  expansion_enabled?: boolean;
  source_card_status?: string;
  refresh_used?: boolean;
  refresh_used_at?: string | null;
  refresh_used_count?: number;
  refresh_remaining?: number;
  refresh_bonus_remaining?: number;
  refresh_limit?: number;
  next_refresh_at?: string | null;
  can_refresh?: boolean;
  recommendations?: OneOnOneCardPreview[];
  favorite_candidates?: OneOnOneCardPreview[];
  admin_recommendation_date?: string | null;
  admin_recommendations?: OneOnOneCardPreview[];
  admin_recommendation_limit?: number;
};

type OneOnOneMatchPreview = {
  id: string;
  source_card_id?: string;
  role?: "source" | "candidate";
  state?: string;
  contact_exchange_status?: string;
  contact_exchange_approved_at?: string | null;
  action_required?: boolean;
  counterparty_card?: OneOnOneCardPreview | null;
  counterparty_phone?: string | null;
  counterparty_instagram?: string | null;
  contact_chat_url?: string | null;
  my_contact_method?: "phone" | "instagram";
  contact_nudge?: OneOnOneContactNudgeSummary | null;
  source_final_responded_at?: string | null;
  candidate_responded_at?: string | null;
  created_at?: string | null;
};

const ONE_ON_ONE_CONTACT_CANCEL_DELAY_MS = 72 * 60 * 60 * 1000;
const INITIAL_BROWSE_COUNT = 3;
const acknowledgedReplaceTips = new Set<string>();

function OneOnOneCandidateReplaceTip({ viewerId }: { viewerId: string }) {
  const key = `site-announcement:one-on-one-single-candidate-v1:${viewerId}`;
  const [visibleKey, setVisibleKey] = useState<string | null>(null);

  useEffect(() => {
    function sync() {
      let acknowledged = acknowledgedReplaceTips.has(key);
      try { acknowledged ||= window.localStorage.getItem(key) === "1"; } catch { /* Keep the in-page state. */ }
      setVisibleKey(acknowledged ? null : key);
    }
    function onStorage(event: StorageEvent) {
      if (event.key === key) sync();
    }
    sync();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [key]);

  if (visibleKey !== key) return null;
  return <aside aria-label="개별 후보 새로고침 안내"
    className="mt-3 flex items-center gap-2 rounded-xl border border-rose-100 bg-rose-50/40 px-3 py-2">
    <div className="min-w-0 flex-1">
      <p className="text-xs font-semibold leading-5 text-neutral-900">이미 본 후보만 바꿔보세요</p>
      <p className="text-xs leading-5 text-neutral-600">카드의 ‘새 후보’를 누르면 그 한 명만 바뀌어요. 전체 새로고침 횟수는 그대로예요.</p>
    </div>
    <button type="button" onClick={() => {
      acknowledgedReplaceTips.add(key);
      try { window.localStorage.setItem(key, "1"); } catch { /* Keep this visit dismissed. */ }
      setVisibleKey(null);
    }} className="min-h-11 min-w-11 shrink-0 rounded-lg px-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-700">확인</button>
  </aside>;
}

function canCancelOneOnOneMatchPreview(match: OneOnOneMatchPreview) {
  if (match.state !== "mutual_accepted" && match.state !== "candidate_accepted") return false;
  if (match.contact_exchange_status !== "approved") return true;
  const approvedMs = Date.parse(match.contact_exchange_approved_at ?? "");
  return Number.isFinite(approvedMs) && Date.now() - approvedMs >= ONE_ON_ONE_CONTACT_CANCEL_DELAY_MS;
}

export type OneOnOneHomeState = {
  hasSentRequest?: boolean | null;
  status: { canWrite?: boolean; totalApplications?: number; phoneVerified?: boolean; reason?: string | null } | null;
  myCards: OneOnOneCardPreview[];
  profileCardsAvailable?: boolean;
  profileError?: string;
  matches: OneOnOneMatchPreview[];
  recommendations: OneOnOneRecommendationGroup[];
  plus: { expires_at?: string | null; contact_exchange_included?: boolean } | null;
};

function getOneOnOneDisplayName(card?: OneOnOneCardPreview | null) {
  return card?.name || card?.display_nickname || card?.nickname || "1:1 후보";
}

function getOneOnOneAge(card?: OneOnOneCardPreview | null) {
  if (!card) return null;
  if (typeof card.age === "number" && Number.isFinite(card.age)) return card.age;
  if (typeof card.birth_year === "number" && Number.isFinite(card.birth_year)) {
    const currentYear = new Date().getFullYear();
    return currentYear - card.birth_year + 1;
  }
  return null;
}

function getOneOnOneMeta(card?: OneOnOneCardPreview | null) {
  if (!card) return "후보 정보를 확인 중";
  const age = getOneOnOneAge(card);
  return [age ? `${age}세` : null, card.region, card.height_cm ? `${card.height_cm}cm` : null, card.job].filter(Boolean).join(" · ") || "상세 정보 확인";
}

function oneOnOneContactLabel(status?: string) {
  if (status === "approved") return "번호 공개 완료";
  if (status === "paid") return "결제 완료";
  if (status === "payment_pending_admin") return "관리자 확인 중";
  if (status === "awaiting_applicant_payment") return "번호 교환 대기";
  return "번호 교환 전";
}

function buildLoginRedirect(path: string) {
  return `/login?redirect=${encodeURIComponent(path)}`;
}

export default function OneOnOneHomePanel({
  focusedMatchId,
  focusedCandidateId,
  refreshNotice,
  onReported,
  onReload,
  onRetryRecommendations,
  arrivedFromOnboarding,
  addOpenCardHref,
  viewerLoggedIn,
  profileStartHref,
  profileStartCta,
  profileDraftAvailable = false,
  loading,
  sessionError,
  onRetrySession,
  error,
  recommendationsLoading = false,
  recommendationsError = "",
  data,
  processingMatchIds,
  processingContactIds,
  processingNudgeIds,
  processingAutoKeys,
  refreshingRecommendationIds,
  onMatchAction,
  onContactCheckout,
  onContactNudge,
  onAutoSelect,
  onRefreshRecommendations,
  onReplaceCandidate,
  singleRefreshBusy,
  singleRefreshNotice,
  singleRefreshViewerId,
  singleRefreshIdentity,
  onCandidateHidden,
  onCandidateRestored,
  onFavoriteChanged,
  focusIncomingRequests = false,
}: {
  onFavoriteChanged?: (sourceCardId: string, candidateId: string, favorite: boolean) => void;
  focusIncomingRequests?: boolean;
  focusedMatchId?: string | null;
  focusedCandidateId?: string | null;
  arrivedFromOnboarding: boolean;
  addOpenCardHref?: string;
  onReported: (result: DatingReportResult) => void;
  onReload: () => void;
  onRetryRecommendations?: () => void;
  viewerLoggedIn: boolean;
  profileStartHref: string;
  profileStartCta: string;
  profileDraftAvailable?: boolean;
  loading: boolean;
  sessionError: boolean;
  onRetrySession: () => void;
  error: string;
  recommendationsLoading?: boolean;
  recommendationsError?: string;
  data: OneOnOneHomeState | null;
  processingMatchIds: string[];
  processingContactIds: string[];
  processingNudgeIds: string[];
  processingAutoKeys: string[];
  refreshingRecommendationIds: string[];
  onMatchAction: (
    matchId: string,
    action: "select_candidate" | "source_cancel" | "candidate_accept" | "candidate_reject" | "source_accept" | "source_reject" | "cancel_mutual"
  ) => void;
  onContactCheckout: (matchId: string, offerId?: string, payerContact?: PayerContactChoice) => void;
  onContactNudge: (matchId: string, presetKey: OneOnOneContactNudgePresetKey) => void;
  onAutoSelect: (sourceCardId: string, candidateCardId: string, candidateName?: string | null, onSent?: () => void) => void | Promise<void>;
  onRefreshRecommendations: (sourceCardId: string, ageRange?: CandidateAgeRange) => void;
  onReplaceCandidate?: (group: SingleCandidateRefreshFields, candidateId: string, ageRange?: CandidateAgeRange) => Promise<void>;
  singleRefreshBusy?: { sourceCardId: string; candidateId: string } | null;
  singleRefreshNotice?: SingleCandidateRefreshNotice | null;
  singleRefreshViewerId?: string | null;
  singleRefreshIdentity?: import("react").RefObject<string | null>;
  onCandidateHidden?: (candidateId: string) => void;
  onCandidateRestored?: () => Promise<void>;
  refreshNotice: OneOnOneRefreshNotice | null;
}) {
  const [plusGuideOpen, setPlusGuideOpen] = useState(false);
  const [matchGuideOpen, setMatchGuideOpen] = useState(false);
  const [allCandidatesVisible, setAllCandidatesVisible] = useState(false);
  const [browseTarget, setBrowseTarget] = useState<{ key: string; id: string; afterFirst?: boolean } | null>(null);
  const [candidateView, setCandidateView] = useState<{ key: string; options: CandidateViewOptions } | null>(null);
  const [favoriteBusyKeys, setFavoriteBusyKeys] = useState<string[]>([]);
  const [actionNow] = useState(() => Date.now());
  const incomingFocused = useRef(false);
  const focusedMatchRef = useRef<HTMLDivElement>(null);
  const scrolledMatchId = useRef<string | null>(null);
  const profileSectionRef = useRef<HTMLDetailsElement>(null);
  const recommendationSectionRef = useRef<HTMLDivElement>(null);
  const focusedCandidateRef = useRef<HTMLDivElement>(null);
  const scrolledCandidateId = useRef<string | null>(null);
  const incomingSectionRef = useRef<HTMLDivElement>(null);
  const nextStepsSectionRef = useRef<HTMLDivElement>(null);
  const matchesSectionRef = useRef<HTMLDivElement>(null);
  const exchangedMatchRef = useRef<HTMLDivElement>(null);
  const targetMatchId = normalizeOneOnOneMatchId(focusedMatchId);
  const myCards = data?.myCards ?? [];
  const matches = data?.matches ?? [];
  // Only highlight a record already returned by the authenticated participant API.
  // A URL alone never loads a profile or grants permission to act on it.
  const focusedMatch = targetMatchId ? matches.find((match) => match.id === targetMatchId) : null;
  const focusedEnding = focusedMatch ? oneOnOneEndedNotice(focusedMatch.state, focusedMatch.role) : null;
  useEffect(() => {
    if (!targetMatchId) { scrolledMatchId.current = null; return; }
    if (loading || sessionError || error || !viewerLoggedIn || !focusedMatchRef.current || scrolledMatchId.current === targetMatchId) return;
    focusedMatchRef.current.scrollIntoView({ block: "start", behavior: "auto" });
    focusedMatchRef.current.focus({ preventScroll: true });
    scrolledMatchId.current = targetMatchId;
  }, [targetMatchId, focusedMatch, loading, sessionError, error, viewerLoggedIn]);
  const recommendationGroups = data?.recommendations ?? [];
  const hiddenCandidateIds = new Set(recommendationGroups.flatMap(group => group.hidden_candidate_ids ?? []));
  const activeMatches = matches.filter((match) =>
    ["proposed", "source_selected", "candidate_accepted", "mutual_accepted"].includes(String(match.state ?? "")) &&
    !(match.state === "proposed" && match.role === "source" && hiddenCandidateIds.has(match.counterparty_card?.id ?? ""))
  );
  const plusActive = Boolean(data?.plus?.expires_at);
  const plusContactExchangeIncluded = data?.plus?.contact_exchange_included === true;
  const contactOfferAvailable = data?.profileCardsAvailable !== false;
  const profileError = data?.profileError ?? "";
  const recommendationCount = recommendationGroups.reduce(
    (sum, group) => sum + (group.recommendations?.length ?? 0) + (group.admin_recommendations?.length ?? 0),
    0
  );
  const activeCards = myCards.filter((card) => card.status !== "rejected");
  const hasOneOnOneCard = activeCards.length > 0;
  const actionSummary = getOneOnOneActionSummary(activeMatches);
  const incomingRequests = activeMatches.filter((match) => match.id !== focusedMatch?.id && isIncomingOneOnOneRequest(match));
  const ongoingMatches = activeMatches.filter((match) => match.id !== focusedMatch?.id && !isIncomingOneOnOneRequest(match));
  const shortcutsDisabled = loading || sessionError || Boolean(error);
  const mobileAction = viewerLoggedIn && hasOneOnOneCard && !shortcutsDisabled &&
    !arrivedFromOnboarding && !targetMatchId && !focusIncomingRequests
    ? getOneOnOneMobileAction(incomingRequests.length, ongoingMatches, contactOfferAvailable, actionNow) : null;
  const starterKeys = getOneOnOneStarterKeys(recommendationGroups);
  // A home preview is a navigation hint, never a source of profile data.
  const targetCandidateId = !targetMatchId && !focusIncomingRequests ? normalizeOneOnOneMatchId(focusedCandidateId) : null;
  const canFocusCandidate = viewerLoggedIn && !shortcutsDisabled && !profileError && data?.status?.phoneVerified === true &&
    !recommendationsLoading && !recommendationsError && hasOneOnOneCard;
  const targetSourceId = canFocusCandidate && targetCandidateId && !hiddenCandidateIds.has(targetCandidateId)
    ? recommendationGroups.find(group => group.source_card_id && activeCards.some(card => card.id === group.source_card_id && !card.archived) &&
      [...(group.recommendations ?? []), ...(group.admin_recommendations ?? [])].some(card =>
        card.id === targetCandidateId && !card.archived && card.status !== "rejected"))?.source_card_id
    : null;
  const firstVisit = arrivedFromOnboarding || (data?.hasSentRequest === false && activeMatches.length === 0 &&
    recommendationGroups.some(group => group.starter_candidate_ids?.length && !group.refresh_used_at));
  const starterPreview = firstVisit && !allCandidatesVisible && !targetMatchId && !focusIncomingRequests &&
    (!targetSourceId || starterKeys.has(`${targetSourceId}:${targetCandidateId}`)) &&
    !refreshNotice && !singleRefreshNotice && starterKeys.size > 0;
  const firstBrowse = firstVisit && viewerLoggedIn && hasOneOnOneCard && !shortcutsDisabled &&
    !targetMatchId && !focusIncomingRequests && !profileError && !recommendationsLoading && !recommendationsError &&
    starterKeys.size > 0 && activeMatches.length === 0 && data?.hasSentRequest !== true;
  const displayedGroups = starterPreview ? getOneOnOneStarterGroups(recommendationGroups) : recommendationGroups;
  // A single valid source can have a shortcut immediately above the fold. For
  // multiple profiles, keep each refresh next to the list it actually changes.
  const onlyGroup = recommendationGroups.length === 1 ? recommendationGroups[0] : null;
  const primaryRefreshGroup = viewerLoggedIn && !shortcutsDisabled && !profileError && !recommendationsLoading &&
    !recommendationsError && !targetMatchId && !focusIncomingRequests && onlyGroup?.source_card_id &&
    activeCards.some(card => card.id === onlyGroup.source_card_id) ? onlyGroup : null;
  const viewKey = JSON.stringify([singleRefreshViewerId, recommendationGroups[0]?.source_card_id]);
  const viewOptions = !starterPreview && candidateView?.key === viewKey ? candidateView.options : DEFAULT_CANDIDATE_VIEW;
  const customizedView = viewOptions.nearbyFirst || Boolean(viewOptions.minAge || viewOptions.maxAge);
  const { min, max, valid: ageValid } = readCandidateViewRange(viewOptions);
  const refreshAgeRange = ageValid && (min !== null || max !== null) ? { min, max } : undefined;
  const candidateViews = customizedView ? displayedGroups.map(group => {
    const sourceRegion = activeCards.find(card => card.id === group.source_card_id)?.region ?? null;
    return {
      regular: selectCandidateView(group.recommendations ?? [], sourceRegion, viewOptions, getOneOnOneAge),
      additional: selectCandidateView(group.admin_recommendations ?? [], sourceRegion, viewOptions, getOneOnOneAge),
    };
  }) : [];
  const visibleCandidateCount = customizedView
    ? candidateViews.reduce((sum, view) => sum + view.regular.length + view.additional.length, 0)
    : recommendationCount;
  const waitingSingleCandidateGroup = customizedView ? undefined : firstWaitingSingleCandidateGroup(displayedGroups, singleRefreshNotice);
  const favorites = recommendationGroups.flatMap(group => (group.favorite_candidates ?? [])
    .filter(card => card.id && group.source_card_id && !hiddenCandidateIds.has(card.id))
    .map(card => ({ group, card })));
  useEffect(() => {
    if (!focusIncomingRequests) { incomingFocused.current = false; return; }
    if (targetMatchId || loading || sessionError || error || !viewerLoggedIn || !incomingSectionRef.current || incomingFocused.current) return;
    incomingSectionRef.current.querySelector<HTMLButtonElement>(':scope > section > button[aria-expanded="false"]')?.click();
    incomingSectionRef.current.scrollIntoView({ block: "start", behavior: "auto" });
    incomingSectionRef.current.focus({ preventScroll: true });
    incomingFocused.current = true;
  }, [focusIncomingRequests, targetMatchId, loading, sessionError, error, viewerLoggedIn, incomingRequests.length]);
  // Shortcuts only move focus/scroll; they never refresh candidates or submit an action.
  function jumpToSection(section: HTMLElement | null) {
    if (!section) return;
    section.scrollIntoView({ block: "start", behavior: "auto" });
    section.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!browseTarget || browseTarget.key !== viewKey) return;
    const cards = recommendationSectionRef.current?.querySelectorAll<HTMLElement>("[data-browse-key]");
    const target = Array.from(cards ?? []).find(card => card.dataset.browseKey === browseTarget.id);
    if (target) jumpToSection(target);
  }, [browseTarget, viewKey]);
  useEffect(() => {
    if (!targetCandidateId) { scrolledCandidateId.current = null; return; }
    if (!canFocusCandidate || scrolledCandidateId.current === targetCandidateId) return;
    // Consume a stale hint too: later refreshes must not pull focus away.
    scrolledCandidateId.current = targetCandidateId;
    jumpToSection(focusedCandidateRef.current ?? recommendationSectionRef.current);
  }, [targetCandidateId, canFocusCandidate]);
  function jumpToProfile() {
    if (profileSectionRef.current) profileSectionRef.current.open = true;
    jumpToSection(profileSectionRef.current);
  }
  function jumpToMatchSummary(showMobileAction: boolean) {
    if (showMobileAction && mobileAction) {
      if (mobileAction.kind === "next") {
        jumpToSection(nextStepsSectionRef.current);
        return;
      }
      if (mobileAction.kind === "exchanged") {
        jumpToSection(exchangedMatchRef.current);
        return;
      }
    }
    if (actionSummary.primary.label === "받은 요청" && actionSummary.primary.count > 0) {
      // Open only the inbox header, never a profile or match-action button.
      if (incomingRequests.length > 0) {
        incomingSectionRef.current?.querySelector<HTMLButtonElement>(':scope > section > button[aria-expanded="false"]')?.click();
      }
      jumpToSection(incomingRequests.length > 0 ? incomingSectionRef.current : focusedMatchRef.current);
    } else if (["내 수락 대기", "연락처 교환 대기"].includes(actionSummary.primary.label) && nextStepsSectionRef.current?.firstElementChild) {
      jumpToSection(nextStepsSectionRef.current);
    } else {
      jumpToSection(matchesSectionRef.current);
    }
  }
  const showFirstRequest = viewerLoggedIn && !firstBrowse && !shortcutsDisabled && !recommendationsLoading && !recommendationsError &&
    !arrivedFromOnboarding && !targetMatchId && !focusIncomingRequests && shouldShowFirstOneOnOneRequest({
      hasSentRequest: data?.hasSentRequest, phoneVerified: data?.status?.phoneVerified,
      cards: myCards, groups: recommendationGroups, matches,
    });
  const showCandidateReplaceTip = viewerLoggedIn && hasOneOnOneCard && singleRefreshViewerId &&
    !shortcutsDisabled && !profileError && !recommendationsLoading && !recommendationsError &&
    !arrivedFromOnboarding && !targetMatchId && !focusIncomingRequests && onReplaceCandidate &&
    displayedGroups.some(group => group.recommendations?.some(card => eligibleForSingleCandidateRefresh(group, card.id ?? "")));
  function favoriteBusy(sourceId: string, candidateId: string, busy: boolean) {
    const key = `${sourceId}:${candidateId}`;
    setFavoriteBusyKeys(keys => busy ? [...new Set([...keys, key])] : keys.filter(value => value !== key));
  }
  function renderRefreshControl(group: OneOnOneRecommendationGroup) {
    const sourceCardId = String(group.source_card_id ?? "");
    const refreshing = refreshingRecommendationIds.includes(sourceCardId);
    const replacing = singleRefreshBusy?.sourceCardId === sourceCardId;
    const canRefresh = Boolean(sourceCardId && group.can_refresh);
    return <OneOnOneRefreshControl usage={group} busy={refreshing} blocked={!ageValid || !canRefresh || replacing || favoriteBusyKeys.length > 0 || processingAutoKeys.length > 0}
      onCheckUsage={onReload}
      range={refreshAgeRange} resetAge={() => setCandidateView({ key: viewKey, options: { ...viewOptions, minAge: "", maxAge: "" } })}
      plusOffer={{ cardId: sourceCardId, active: plusActive }}
      notice={refreshNotice?.sourceCardId === sourceCardId ? refreshNotice : null}
      onRequest={() => onRefreshRecommendations(sourceCardId, refreshAgeRange)} />;
  }
  function renderMatchSummaryShortcut(showMobileAction: boolean) {
    return <button type="button" disabled={shortcutsDisabled} onClick={() => jumpToMatchSummary(showMobileAction)}
      className={`rounded-lg px-2 py-2 focus-visible:outline-2 focus-visible:outline-rose-500 disabled:opacity-50 ${showMobileAction
        ? "col-span-2 min-h-[48px] bg-rose-50 text-left hover:bg-rose-100 md:hidden"
        : `min-h-[64px] border-l border-neutral-100 text-center hover:bg-neutral-50 ${mobileAction ? "hidden md:block" : ""}`}`}>
      {showMobileAction && mobileAction ? <span data-one-on-one-mobile-action={mobileAction.kind} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-2">
        <span className="text-sm font-semibold text-neutral-900">{mobileAction.label}</span>
        <span className="text-xs font-semibold text-rose-700">{mobileAction.cta} <span aria-hidden="true">›</span></span>
      </span> : <>
        <span className="block text-[11px] font-medium text-neutral-600">{actionSummary.primary.label} <span aria-hidden="true">›</span></span>
        <span className="mt-1 block text-base font-semibold tabular-nums text-neutral-900">{actionSummary.primary.count}건</span>
      </>}
    </button>;
  }
  const refreshShortcut = primaryRefreshGroup ? <div data-one-on-one-primary-refresh>{renderRefreshControl(primaryRefreshGroup)}</div> : null;
  const expandStarter = () => setAllCandidatesVisible(true);
  return (
    <section id="one-on-one-candidates" className="mb-5 rounded-2xl border border-neutral-200 bg-white p-4 shadow-none md:p-6">
      {arrivedFromOnboarding && viewerLoggedIn && hasOneOnOneCard && !loading && !sessionError && !error && data?.hasSentRequest !== true ? (
        <div role="status" className="mb-2 flex flex-wrap items-center justify-between gap-x-2">
          <p className="text-sm font-black text-emerald-900">1:1 신청서 작성 완료</p>
          {addOpenCardHref && <Link href={addOpenCardHref} prefetch={false} className="inline-flex min-h-11 items-center text-xs text-neutral-600 underline underline-offset-4">오픈카드 추가(선택)</Link>}
        </div>
      ) : null}
      <div>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[22px] font-bold leading-8 tracking-tight text-neutral-900">1대1 매칭</h2>
          <button
            type="button"
            onClick={() => setMatchGuideOpen((open) => !open)}
            aria-expanded={matchGuideOpen}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-lg px-2 text-[11px]! font-medium! text-neutral-500 transition hover:bg-neutral-50 hover:text-neutral-700"
          >
            <span className="grid h-3.5 w-3.5 place-items-center rounded-full border border-neutral-300 text-[9px]" aria-hidden>?</span>
            {matchGuideOpen ? "닫기" : "매칭 안내"}
          </button>
        </div>
        <p className="mt-1 text-[13px] leading-6 text-neutral-500">
          {firstBrowse ? "마음에 드는 분이 있다면 먼저 요청해 보세요. 요청은 무료예요." : "프로필을 보고, 마음에 드는 분에게 요청을 보내세요."}
        </p>
        {viewerLoggedIn && hasOneOnOneCard && !firstBrowse ? <div className="mt-3 flex flex-wrap gap-2">
          <Link
            href="/mypage?section=matching&match=one_on_one"
            className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-neutral-200 bg-white px-3.5 text-xs font-medium text-neutral-600 transition hover:bg-neutral-50"
          >
            내 프로필 · 매칭 관리
          </Link>
        </div> : null}
      </div>

      {!firstBrowse || !starterPreview ? refreshShortcut : null}

      {matchGuideOpen ? (
        <div className="mt-4 rounded-xl border border-neutral-200 bg-neutral-50 px-4 py-3">
          <p className="text-xs font-semibold text-neutral-800">1:1 매칭은 이렇게 진행돼요</p>
          <ol className="mt-2 list-inside list-decimal space-y-1 text-xs leading-6 text-neutral-600">
            <li>프로필을 작성하면 나이와 지역을 고려한 후보를 추천해요.</li>
            <li>마음에 드는 분에게 요청을 보내고, 상대의 수락을 기다려요.</li>
            <li>서로 수락한 뒤 연락처를 교환할 수 있어요.</li>
          </ol>
          <p className="mt-3 border-t border-neutral-200 pt-2 text-xs leading-5 text-neutral-700">
            프로필 등록·매칭 요청은 무료예요. 연락처 교환은 건당 {ONE_ON_ONE_CONTACT_PRICE_KRW.toLocaleString("ko-KR")}원이에요.
          </p>
          <p className="mt-2 text-[11px] leading-5 text-neutral-500">
            후보는 시스템이 추천해요. 사진·직업·소개는 회원이 직접 등록한 정보이며, 별도 인증 표시가 없는 정보는 확인된 사실을 뜻하지 않아요.
          </p>
        </div>
      ) : null}

      {viewerLoggedIn && hasOneOnOneCard ? (
        <nav aria-label="1대1 바로가기" className={`mt-4 grid border-y border-neutral-100 py-1 ${mobileAction ? "grid-cols-2 md:grid-cols-3" : "grid-cols-3"}`}>
          {mobileAction ? renderMatchSummaryShortcut(true) : null}
          <button type="button" disabled={shortcutsDisabled} onClick={jumpToProfile}
            className="min-h-[64px] rounded-lg px-2 py-2 text-center hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-rose-500 disabled:opacity-50">
            <span className="block text-[11px] font-medium text-neutral-600">내 프로필 <span aria-hidden="true">›</span></span>
            <span className="mt-1 block text-base font-semibold tabular-nums text-neutral-900">{activeCards.length}개</span>
          </button>
          <button type="button" disabled={shortcutsDisabled} onClick={() => jumpToSection(recommendationSectionRef.current)}
            className="min-h-[64px] rounded-lg border-l border-neutral-100 px-2 py-2 text-center hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-rose-500 disabled:opacity-50">
            <span className="block text-[11px] font-medium text-neutral-600">추천 후보 <span aria-hidden="true">›</span></span>
            <span className="mt-1 block text-base font-semibold tabular-nums text-neutral-900">{recommendationCount}명</span>
          </button>
          {renderMatchSummaryShortcut(false)}
        </nav>
      ) : null}
      {viewerLoggedIn && hasOneOnOneCard && actionSummary.otherDetail ? <p className={`mt-2 break-words text-[11px] leading-5 text-neutral-500 ${mobileAction ? "hidden md:block" : ""}`}>{actionSummary.otherDetail}</p> : null}
      {showFirstRequest ? <aside aria-label="첫 매칭 요청 안내" className="mt-3 flex items-center gap-3 rounded-xl border border-rose-100 bg-rose-50/40 px-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold leading-5 text-neutral-800">먼저 요청해도 무료예요</p>
          <p className="text-xs leading-5 text-neutral-600">요청만으로 연락처가 공개되지 않아요.</p>
        </div>
        <button type="button" onClick={() => jumpToSection(recommendationSectionRef.current)}
          className="min-h-[44px] shrink-0 rounded-lg px-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 focus-visible:outline-2 focus-visible:outline-rose-500">
          후보 확인하기 <span aria-hidden="true">›</span>
        </button>
      </aside> : null}

      <div className="mt-5">
        {loading && !(data && viewerLoggedIn && !sessionError && processingMatchIds.length > 0) ? (
          <p className="rounded-[24px] bg-neutral-50 p-5 text-sm text-neutral-500">1대1 정보를 불러오는 중...</p>
        ) : sessionError ? (
          <div role="alert" className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm text-neutral-600">
            <p>{VIEWER_SESSION_ERROR}</p>
            <button type="button" onClick={onRetrySession} className="mt-3 min-h-[44px] rounded-lg border border-neutral-300 bg-white px-3 font-semibold text-neutral-800">로그인 상태 다시 확인</button>
          </div>
        ) : !viewerLoggedIn ? (
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
            <p className="text-base font-semibold text-neutral-900">나와 맞는 분을 추천받아 보세요</p>
            <p className="mt-1 text-sm leading-6 text-neutral-500">내 소개를 작성하면 나이와 지역을 고려해 추천해요.</p>
            <p className="mt-2 text-xs leading-5 text-neutral-500">등록·요청 무료 · 연락처 교환 건당 {ONE_ON_ONE_CONTACT_PRICE_KRW.toLocaleString("ko-KR")}원</p>
            {!targetMatchId && !focusIncomingRequests ? <Link href="/signup?target=one_on_one"
              className="mr-4 mt-3 inline-flex min-h-11 items-center rounded-xl bg-rose-600 px-5 text-sm font-semibold text-white hover:bg-rose-700">
              가입하고 내 소개 쓰기
            </Link> : null}
            <Link
              href={buildLoginRedirect(targetMatchId ? oneOnOneMatchHref(targetMatchId) : focusIncomingRequests ? `${ONE_ON_ONE_HOME_HREF}&focus=incoming` : ONE_ON_ONE_HOME_HREF)}
              className={targetMatchId || focusIncomingRequests ? "mt-3 inline-flex min-h-11 items-center rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700" : "mt-3 inline-flex min-h-11 items-center text-xs text-neutral-500 underline underline-offset-4 hover:text-neutral-800"}
            >
              {targetMatchId || focusIncomingRequests ? "로그인하기" : "이미 가입했어요"}
            </Link>
          </div>
        ) : error ? (
          <div className="rounded-[24px] border border-rose-100 bg-rose-50 p-5 text-sm text-rose-700" role="alert">
            <p>{error}</p>
            <button type="button" onClick={onReload} className="mt-3 min-h-[44px] rounded-xl border border-neutral-300 bg-white px-3 font-medium text-neutral-700">명단 다시 불러오기 · 횟수 차감 없음</button>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            {!profileError && !hasOneOnOneCard && myCards[0]?.status === "rejected" ? (
              <OneOnOneProfileStateNotice profile={myCards[0]} showManageLink />
            ) : !profileError && !hasOneOnOneCard && !profileDraftAvailable ? (
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
            <p className="text-base font-semibold text-neutral-900">내 소개를 올리면 추천이 시작돼요</p>
            <p className="mt-2 text-[13px] leading-6 text-neutral-600">
              사진 2장과 소개를 준비해 주세요. 등록하고 바로 후보를 볼 수 있어요.
            </p>
            <p className="mt-1 text-xs leading-5 text-neutral-500">서로 수락한 후 연락처 교환은 건당 {ONE_ON_ONE_CONTACT_PRICE_KRW.toLocaleString("ko-KR")}원이에요.</p>
            <Link
              href={profileStartHref}
              className="mt-4 inline-flex min-h-[46px] items-center justify-center rounded-xl bg-rose-600 px-5 text-sm font-black text-white hover:bg-rose-700"
            >
              {profileStartCta}
            </Link>
          </div>
            ) : null}
            {targetMatchId ? <div id="selected-one-on-one-match" ref={focusedMatchRef} tabIndex={-1}
              className="scroll-mt-40 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
              <p className="mb-2 text-xs font-semibold text-neutral-700">선택한 매칭</p>
              {focusedEnding ? <div role="status" className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
                <p className="text-sm font-semibold text-neutral-700">{focusedEnding.title}</p>
                <p className="mt-2 text-xs leading-5 text-neutral-600">{focusedEnding.body}</p>
              </div> : focusedMatch?.counterparty_card ? <OneOnOneCandidateCard compact
                card={focusedMatch.counterparty_card} reportTarget={{ type: "one_on_one_match", id: focusedMatch.id }}
                onReported={onReported} badge={getOneOnOneMatchLabel(focusedMatch)} note={oneOnOneContactLabel(focusedMatch.contact_exchange_status)}>
                {focusedMatch.contact_exchange_status === "approved" ? <OneOnOneExchangedContact contact={focusedMatch} /> : null}
                <OneOnOneMatchActions match={focusedMatch} contactExchangeIncluded={plusContactExchangeIncluded} contactOfferAvailable={contactOfferAvailable}
                  processing={processingMatchIds.includes(focusedMatch.id)} contactProcessing={processingContactIds.includes(focusedMatch.id)}
                  nudgeProcessing={processingNudgeIds.includes(focusedMatch.id)} onMatchAction={onMatchAction}
                  onContactCheckout={onContactCheckout} onContactNudge={onContactNudge} onReload={onReload} />
              </OneOnOneCandidateCard> : <OneOnOneUnavailableNotice key={targetMatchId} matchId={targetMatchId} />}
            </div> : null}
            {profileError ? <div role="status" className="rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-xs text-neutral-600">
              <p>{profileError} 매칭 내역은 아래에서 확인할 수 있어요.</p>
              <button type="button" onClick={onReload} className="min-h-[44px] font-semibold text-neutral-800 underline underline-offset-2">프로필 정보 다시 불러오기</button>
            </div> : null}
            <div id="one-on-one-incoming" ref={incomingSectionRef} tabIndex={-1} data-one-on-one-section="incoming" className="scroll-mt-40 rounded-xl outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-rose-300">
            {focusIncomingRequests && incomingRequests.length === 0 ? <p role="status" className="mb-3 rounded-xl bg-neutral-50 p-3 text-sm leading-6 text-neutral-600">현재 응답할 요청이 없어요. 이미 응답했거나 상대가 요청을 취소한 경우 목록이 달라질 수 있어요.</p> : null}
            <OneOnOneIncomingRequests key={singleRefreshViewerId} processingIds={processingMatchIds}
              viewerId={singleRefreshViewerId} sourceRegion={activeCards[0]?.region}
              requests={incomingRequests} renderRequest={(match) => match.counterparty_card ? (
              <OneOnOneCandidateCard
                compact
                card={match.counterparty_card}
                reportTarget={{ type: "one_on_one_match", id: match.id }}
                onReported={onReported}
                badge={getOneOnOneMatchLabel(match)}
                badgeClassName="bg-rose-50 text-rose-700"
              >
                <OneOnOneMatchActions
                  match={match}
                  contactExchangeIncluded={plusContactExchangeIncluded}
                  contactOfferAvailable={contactOfferAvailable}
                  processing={processingMatchIds.includes(match.id)}
                  contactProcessing={processingContactIds.includes(match.id)}
                  nudgeProcessing={processingNudgeIds.includes(match.id)}
                  onMatchAction={onMatchAction}
                  onContactCheckout={onContactCheckout}
                  onContactNudge={onContactNudge}
                  onReload={onReload}
                />
              </OneOnOneCandidateCard>
            ) : (
              <div className="text-xs text-neutral-500">
                <p>상대 프로필을 확인할 수 없습니다.</p>
                <button type="button" onClick={onReload} className="mt-1 min-h-[44px] underline underline-offset-2">명단 다시 불러오기 · 횟수 차감 없음</button>
              </div>
            )} />
            </div>
            <div ref={nextStepsSectionRef} tabIndex={-1} data-one-on-one-section="next-steps" className="scroll-mt-40 rounded-xl outline-none empty:hidden focus-visible:ring-2 focus-visible:ring-rose-300">
              <OneOnOneNextSteps matches={activeMatches} renderContact={contactOfferAvailable ? (match) => (
                <OneOnOneContactOffer compact matchId={match.id} name={match.counterparty_card?.name}
                  included={plusContactExchangeIncluded} processing={processingContactIds.includes(match.id)}
                  nudge={match.contact_nudge} nudgeProcessing={processingNudgeIds.includes(match.id)}
                  onExchange={onContactCheckout} onNudge={onContactNudge} />
              ) : undefined} homePreview focusedMatchId={focusedMatch?.id} presentationNow={actionNow} />
            </div>
            <OneOnOneFavorites items={favorites} renderCandidate={({ group, card }) => {
              const sourceCardId = group.source_card_id!, candidateId = card.id!;
              const busy = processingAutoKeys.includes(`${sourceCardId}:${candidateId}`) || favoriteBusyKeys.includes(`${sourceCardId}:${candidateId}`) || refreshingRecommendationIds.includes(sourceCardId);
              return <OneOnOneCandidateCard compact key={`${sourceCardId}:favorite:${candidateId}`} card={card}
                reportTarget={{ type: "one_on_one_card", id: candidateId }} onReported={onReported} badge="찜한 후보"
                impressionTicket={group.impression_ticket}>
                <button type="button" disabled={busy} onClick={() => onAutoSelect(sourceCardId, candidateId, card.name)}
                  className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#f0003d] px-4 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50 hover:bg-[#d90037]">
                  {processingAutoKeys.includes(`${sourceCardId}:${candidateId}`) ? "요청 보내는 중..." : "매칭 요청 보내기"}
                </button>
                {onFavoriteChanged ? <CandidateFavoriteButton sourceCardId={sourceCardId} candidateId={candidateId} favorite disabled={busy}
                  onBusyChange={value => favoriteBusy(sourceCardId, candidateId, value)}
                  onUpdated={() => onFavoriteChanged(sourceCardId, candidateId, false)} /> : null}
              </OneOnOneCandidateCard>;
            }} />
            {hasOneOnOneCard ? <div ref={recommendationSectionRef} tabIndex={-1} data-one-on-one-section="recommendations" className="scroll-mt-40 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-base font-bold text-neutral-900">{firstBrowse && starterPreview ? "먼저 만나볼 분들" : "추천 후보"}</p>
                  {!starterPreview ? <p className="mt-1 text-xs leading-5 text-neutral-600">
                    프로필을 보고 무료로 요청을 보내세요. 서로 수락하면 연락처를 교환할 수 있어요.
                  </p> : null}
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-[11px] font-bold text-rose-700">{starterPreview ? `${starterKeys.size}명 먼저 보기` : `${visibleCandidateCount}명`}</span>
              </div>
              {showCandidateReplaceTip && singleRefreshViewerId ? <OneOnOneCandidateReplaceTip viewerId={singleRefreshViewerId} /> : null}
              {starterPreview ? <button type="button" onClick={expandStarter}
                className="mt-2 min-h-[44px] rounded-lg border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-50">
                {recommendationCount > starterKeys.size ? <>후보 모두 보기 · {recommendationCount}명</> : "후보 보기 설정"}
              </button> : null}
              {!starterPreview && !recommendationsLoading && !recommendationsError && recommendationCount > 0 ?
                <OneOnOneCandidateViewControls key={viewKey} options={viewOptions} visible={visibleCandidateCount} total={recommendationCount}
                  busy={refreshingRecommendationIds.length > 0 || Boolean(singleRefreshBusy)}
                  change={options => setCandidateView({ key: viewKey, options })} reset={() => setCandidateView(null)} /> : null}
              {customizedView && !recommendationsLoading && !recommendationsError && visibleCandidateCount === 0 ?
                <div className="mt-3 rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-700">
                  이 범위에 표시할 후보가 없어요. <button type="button" onClick={() => setCandidateView(null)}
                    className="min-h-11 font-semibold underline underline-offset-2">전체 후보 다시 보기</button>
                </div> : null}

              {recommendationsLoading ? (
                <p role="status" className="mt-3 rounded-xl bg-neutral-50 p-4 text-sm leading-6 text-neutral-600">추천 후보를 불러오는 중이에요.</p>
              ) : recommendationsError ? (
                <div role="alert" className="mt-3 rounded-xl border border-neutral-200 bg-neutral-50 p-4 text-sm leading-6 text-neutral-600">
                  <p>{recommendationsError}</p>
                  <p className="mt-1 text-xs">진행 중인 매칭과 교환된 연락처는 계속 확인할 수 있어요.</p>
                  <button type="button" data-recommendation-retry onClick={onRetryRecommendations ?? onReload} className="mt-2 min-h-[44px] text-xs font-medium text-neutral-700 underline underline-offset-2">추천 후보 다시 불러오기 · 횟수 차감 없음</button>
                </div>
              ) : recommendationGroups.length === 0 ? (
                <p className="mt-3 rounded-xl bg-neutral-50 p-4 text-sm leading-6 text-neutral-600">현재 보여줄 추천 후보가 없어요. 조건에 맞는 후보가 생기면 여기서 바로 볼 수 있습니다.</p>
              ) : (
                <div className="mt-3 space-y-4">
                  {displayedGroups.map((group, groupIndex) => {
                    const sourceCardId = String(group.source_card_id ?? "");
                    const sourceCard = activeCards.find((card) => card.id === sourceCardId);
                    const recommendations = candidateViews[groupIndex]?.regular ?? group.recommendations ?? [];
                    const adminRecommendations = candidateViews[groupIndex]?.additional ?? group.admin_recommendations ?? [];
                    const refreshing = refreshingRecommendationIds.includes(sourceCardId);
                    const replacing = singleRefreshBusy?.sourceCardId === sourceCardId;
                    const dailyIds = new Set(Array.isArray(group.daily_candidate_ids) ? group.daily_candidate_ids : []);
                    const daily = !customizedView && canFocusCandidate && sourceCard && !sourceCard.archived && groupIndex === 0
                      ? recommendations.filter(c => c.id && dailyIds.has(c.id) && !hiddenCandidateIds.has(c.id) && !c.archived && c.status !== "rejected").slice(0, 3)
                      : [];
                    const remainingCount = !firstVisit && !allCandidatesVisible && refreshNotice?.sourceCardId !== sourceCardId && singleRefreshNotice?.sourceCardId !== sourceCardId
                      ? Math.max(0, recommendations.length + adminRecommendations.length - INITIAL_BROWSE_COUNT)
                      : 0;
                    const firstRecommendations = remainingCount ? recommendations.slice(0, INITIAL_BROWSE_COUNT) : recommendations;
                    const firstAdditional = remainingCount
                      ? adminRecommendations.slice(0, INITIAL_BROWSE_COUNT - firstRecommendations.length)
                      : adminRecommendations;
                    const focusId = targetSourceId === sourceCardId ? targetCandidateId : null;
                    function continueTo(id: string) {
                      setAllCandidatesVisible(true);
                      setBrowseTarget({ key: viewKey, id: `${sourceCardId}:${id}` });
                    }
                    function sendAndContinue(candidateId: string, name: string | null | undefined, button: HTMLButtonElement) {
                      // Include cards below the fold even on the first, three-card visit.
                      const full = starterPreview ? recommendationGroups.find(g => g.source_card_id === sourceCardId) : null;
                      const ordered = [...(full?.recommendations ?? recommendations), ...(full?.admin_recommendations ?? adminRecommendations)];
                      const index = ordered.findIndex(c => c.id === candidateId);
                      const next = index >= 0 ? ordered[index + 1]?.id : undefined;
                      return onAutoSelect(sourceCardId, candidateId, name, () => {
                        const rect = button.getBoundingClientRect();
                        if (!button.isConnected || rect.bottom <= 0 || rect.top >= window.innerHeight) return;
                        if (next && firstBrowse) {
                          setAllCandidatesVisible(true);
                          setBrowseTarget({ key: viewKey, id: `${sourceCardId}:${next}`, afterFirst: true });
                        } else if (next) continueTo(next);
                        else setAllCandidatesVisible(true);
                      });
                    }
                    const expandForFocus = Boolean(focusId && remainingCount && (
                      recommendations.slice(firstRecommendations.length).some(card => card.id === focusId) ||
                      adminRecommendations.slice(firstAdditional.length).some(card => card.id === focusId)));
                    function renderCandidate(candidate: OneOnOneCardPreview, additional = false) {
                      const candidateId = String(candidate.id ?? "");
                      const actionKey = `${sourceCardId}:${candidateId}`;
                      const canSelect = Boolean(sourceCardId && candidateId);
                      const starterCards = firstBrowse && starterPreview ? [...recommendations, ...adminRecommendations] : [];
                      const starterIndex = starterCards.findIndex(card => card.id === candidateId);
                      const following = starterIndex >= 0 ? starterCards[starterIndex + 1]?.id : null;
                      const card = (
                        <OneOnOneCandidateCard
                          compact
                          browseCandidate
                          impressionTicket={group.impression_ticket}
                          key={`${sourceCardId}:${additional ? "admin:" : ""}${candidateId || getOneOnOneDisplayName(candidate)}`}
                          card={candidate}
                          note={candidate.shared_fit_label || undefined}
                          reportTarget={{ type: "one_on_one_card", id: candidateId }}
                          onReported={onReported}
                          badge={additional ? "추가 후보" : eligibleForSingleCandidateRefresh(group, candidateId) ? "이미 본 후보"
                            : candidate.recommendation_region_widened ? "지역 범위 넓힘" : getSharedCandidateMunicipality(sourceCard?.region, candidate.region)}
                          badgeClassName="bg-neutral-100 text-neutral-600"
                        >
                          <div className="flex items-end gap-2">
                          {following ? <button type="button"
                            className="min-h-11 shrink-0 rounded-xl border border-neutral-200 px-3 text-sm font-medium text-neutral-700 disabled:opacity-50"
                            disabled={replacing || refreshing || processingAutoKeys.length > 0}
                            onClick={() => setBrowseTarget({ key: viewKey, id: `${sourceCardId}:${following}` })}>다음 후보</button> : null}
                          <button
                            type="button"
                            disabled={!canSelect || replacing || refreshing || processingAutoKeys.length > 0 || favoriteBusyKeys.includes(actionKey)}
                            onClick={event => sendAndContinue(candidateId, candidate.name, event.currentTarget)}
                            className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[#f0003d] px-4 text-sm font-semibold text-white hover:bg-[#d90037] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {processingAutoKeys.includes(actionKey) ? "요청 보내는 중..." : "매칭 요청 보내기"}
                          </button>
                          </div>
                          {firstBrowse || showFirstRequest ? (
                            <p className="mt-1.5 text-center text-xs leading-5 text-neutral-600">요청은 무료예요. 연락처 교환은 별도예요.</p>
                          ) : null}
                          <div className="flex flex-wrap items-start justify-between gap-x-2">
                            {onFavoriteChanged ? <CandidateFavoriteButton sourceCardId={sourceCardId} candidateId={candidateId}
                              favorite={Boolean(group.favorite_candidates?.some(card => card.id === candidateId))}
                              disabled={!canSelect || refreshing || replacing || processingAutoKeys.includes(actionKey) || favoriteBusyKeys.includes(actionKey)}
                              onBusyChange={value => favoriteBusy(sourceCardId, candidateId, value)}
                              onUpdated={() => onFavoriteChanged(sourceCardId, candidateId, !group.favorite_candidates?.some(card => card.id === candidateId))} /> : null}
                            {onCandidateHidden ? <CandidateHideButton enabled={group.hides_enabled === true}
                              sourceCardId={sourceCardId} candidateId={candidateId} ticket={group.impression_ticket}
                              disabled={!canSelect || refreshing || replacing || processingAutoKeys.length > 0}
                              onHidden={onCandidateHidden} /> : null}
                            {!additional && onReplaceCandidate && eligibleForSingleCandidateRefresh(group, candidateId) ?
                              <OneOnOneCandidateReplaceButton busy={replacing && singleRefreshBusy?.candidateId === candidateId}
                                disabled={!ageValid || Boolean(singleRefreshBusy) || refreshing || processingAutoKeys.length > 0 || favoriteBusyKeys.length > 0 || Boolean(error)}
                                onClick={() => { void onReplaceCandidate(group, candidateId, refreshAgeRange); }} /> : null}
                          </div>
                        </OneOnOneCandidateCard>
                      );
                      return <div key={actionKey} ref={candidateId === focusId ? focusedCandidateRef : undefined}
                        tabIndex={-1} data-browse-key={actionKey} data-one-on-one-candidate-target={candidateId === focusId || undefined}
                        className="scroll-mt-40 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
                        {browseTarget?.afterFirst && browseTarget.key === viewKey && browseTarget.id === actionKey && !refreshNotice && !singleRefreshNotice ?
                          <p role="status" className="mb-2 text-sm text-neutral-700">첫 요청을 보냈어요. 답을 기다리는 동안 다른 분도 살펴보세요.</p> : null}
                        {card}</div>;
                    }
                    function renderAdditional(candidates: OneOnOneCardPreview[], continuing = false) {
                      if (!candidates.length) return null;
                      return (
                        <div className={continuing ? undefined : "border-t border-neutral-200 pt-3"}>
                          {continuing ? null : <p className="mb-2 text-sm font-semibold text-neutral-900">오늘의 추가 후보</p>}
                          <div className="space-y-3">{candidates.map(candidate => renderCandidate(candidate, true))}</div>
                        </div>
                      );
                    }

                    return (
                      <div key={sourceCardId || `group-${groupIndex}`} className="bg-white">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-semibold text-neutral-900">
                              {sourceCard ? `${getOneOnOneDisplayName(sourceCard)} 기준 후보` : "추천 후보"}
                            </p>
                          </div>
                        </div>
                        {!starterPreview && group !== primaryRefreshGroup ? renderRefreshControl(group) : null}
                        {daily.length ? <nav aria-label="오늘의 추천" className="mt-2 rounded-xl bg-rose-50/60 px-3 py-2">
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2">
                            <span className="text-sm font-semibold text-neutral-900">오늘의 추천 {daily.length}명</span>
                            <span className="text-xs text-neutral-600">새로고침 차감 없이 보기</span>
                          </div>
                          <div className="mt-1.5 flex gap-1.5">
                            {daily.map(c => <button key={c.id} type="button" onClick={() => continueTo(c.id!)}
                              className="flex min-h-11 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border border-rose-100 bg-white px-1 text-xs font-semibold text-neutral-800 focus-visible:outline-rose-600">
                              <span className="truncate">{getOneOnOneDisplayName(c)}</span><span aria-hidden="true">›</span>
                            </button>)}
                          </div>
                        </nav> : null}
                        {singleRefreshNotice?.sourceCardId === sourceCardId ? <p role="status" className="mt-2 rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-700">{singleRefreshNotice.message}</p> : null}
                        {group === waitingSingleCandidateGroup && viewerLoggedIn && !sessionError && !singleRefreshBusy && !refreshingRecommendationIds.length &&
                          !processingAutoKeys.length && !processingMatchIds.length && !processingContactIds.length &&
                          !processingNudgeIds.length && !favoriteBusyKeys.length ?
                          <OneOnOneCandidateAvailabilityNotice group={group} viewerId={singleRefreshViewerId} identity={singleRefreshIdentity} onRead={onRetryRecommendations} /> : null}
                        {onCandidateRestored ? <CandidateHidesPanel enabled={group.hides_enabled === true}
                          availability={group.recommendation_availability}
                          revision={group} onRestored={onCandidateRestored} /> : null}
                        <OneOnOneExpansionPanel enabled={!starterPreview && group.expansion_enabled === true} sourceCardId={sourceCardId}
                          primary={groupIndex === 0} winterEligible={Boolean(group.new_candidate_notice)}
                          revision={group} blocked={refreshing || replacing || processingAutoKeys.length > 0}
                          hidesEnabled={group.hides_enabled === true && Boolean(onCandidateHidden)} onHidden={onCandidateHidden}
                          onSelect={(candidateId, name) => onAutoSelect(sourceCardId, candidateId, name)} onReported={onReported} />
                        <div className="mt-3 space-y-3">
                          {remainingCount > 0 ? <OneOnOneCandidateMore key={focusId} initiallyExpanded={expandForFocus} count={remainingCount} initial={<>
                            {firstRecommendations.map(candidate => renderCandidate(candidate))}
                            {renderAdditional(firstAdditional)}
                          </>}>
                            {recommendations.slice(firstRecommendations.length).map(candidate => renderCandidate(candidate))}
                            {renderAdditional(adminRecommendations.slice(firstAdditional.length), firstAdditional.length > 0)}
                          </OneOnOneCandidateMore> : <>
                            {firstRecommendations.map(candidate => renderCandidate(candidate))}
                            {renderAdditional(firstAdditional)}
                          </>}
                        </div>
                      </div>
                    );
                  })}
                  {starterPreview && recommendationCount > starterKeys.size ? (
                    <button type="button" onClick={expandStarter}
                      className="min-h-12 w-full rounded-xl border border-neutral-200 bg-white px-4 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-rose-600">
                      나머지 {recommendationCount - starterKeys.size}명 이어서 보기
                    </button>
                  ) : null}
                </div>
              )}
            </div> : null}

            {firstBrowse && starterPreview ? refreshShortcut : null}
            {firstBrowse ? <Link href="/mypage?section=matching&match=one_on_one"
              className="inline-flex min-h-11 items-center justify-center text-sm font-medium text-neutral-700 underline underline-offset-4">
              내 프로필 · 매칭 관리
            </Link> : null}
            {hasOneOnOneCard ? <details ref={profileSectionRef} tabIndex={-1} data-one-on-one-section="profile" className="scroll-mt-40 rounded-xl bg-neutral-50 px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
              <summary className="min-h-[44px] cursor-pointer select-none content-center text-sm font-medium text-neutral-700">내 1대1 프로필 보기</summary>
              <div className="mt-3 space-y-2">
                {activeCards.slice(0, 3).map((card) => (
                  <div key={card.id ?? getOneOnOneDisplayName(card)} className="rounded-2xl bg-white px-3 py-3">
                    <p className="text-sm font-semibold text-neutral-900">{getOneOnOneDisplayName(card)}</p>
                    <p className="mt-1 text-xs font-normal text-neutral-500">{getOneOnOneMeta(card)}</p>
                    <span className="mt-2 inline-flex rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                      {card.status === "approved" ? "승인 완료" : card.status === "reviewing" ? "검토 중" : "접수 완료"}
                    </span>
                  </div>
                ))}
                <Link
                  href="/mypage?section=matching"
                  className="inline-flex min-h-[40px] w-full items-center justify-center rounded-2xl border border-neutral-200 bg-white text-sm font-bold text-neutral-700 hover:bg-neutral-100"
                >
                  마이페이지에서 전체 관리
                </Link>
              </div>
            </details> : null}

            {hasOneOnOneCard ? (plusActive && data?.plus?.expires_at ? <OneOnOnePlusStatus expiresAt={data.plus.expires_at} contactExchangeIncluded={plusContactExchangeIncluded} /> : <div className="relative overflow-hidden rounded-xl border border-neutral-200 bg-neutral-50 p-4 shadow-none">
              <div aria-hidden="true" className="absolute inset-x-10 top-0 h-px bg-transparent" />
              <div className="relative flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="shrink-0 whitespace-nowrap rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-neutral-700">PLUS</span>
                    <p className="text-sm font-semibold text-neutral-900">1:1 매칭 플러스</p>
                  </div>
                  <p className="mt-2 text-xs leading-5 text-neutral-600">
                    {plusContactExchangeIncluded
                      ? "기존 혜택 적용 중 · 번호교환 포함 · 새로고침 최근 24시간 2회"
                      : "7일 9,900원부터 · 새로고침 최근 24시간 2회 · 프로필 우선 노출"}
                  </p>
                  {!plusContactExchangeIncluded ? (
                    <p className="mt-1 text-[11px] font-semibold text-neutral-500">번호교환은 기존처럼 건별 결제돼요.</p>
                  ) : null}
                  {plusActive && data?.plus?.expires_at ? (
                    <p className="mt-1 text-[11px] font-medium text-neutral-600">
                      {new Date(data.plus.expires_at).toLocaleString("ko-KR")}까지 이용 가능
                    </p>
                  ) : null}
                </div>
                {plusActive ? (
                  <span className="inline-flex h-8 shrink-0 items-center rounded-full border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-700 shadow-none">
                    적용 중
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPlusGuideOpen((open) => !open)}
                    className="min-h-[44px] shrink-0 rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 transition hover:bg-neutral-100"
                  >
                    {plusGuideOpen ? "닫기" : "혜택 보기"}
                  </button>
                )}
              </div>
              {!plusActive && plusGuideOpen ? (
                <div className="relative mt-4 border-t border-neutral-200 pt-4">
                  <p className="mb-3 text-xs leading-5 text-neutral-600">짧게 먼저 써보거나, 두 매칭 플러스를 한 번에 시작할 수 있어요.</p>
                  <DatingPlusOffers
                    mode="one_on_one"
                    placement="open_card_one_on_one_panel"
                    oneOnOneCardId={String(activeCards[0]?.id ?? "")}
                  />
                </div>
              ) : null}
            </div>) : null}

            <div ref={matchesSectionRef} tabIndex={-1} data-one-on-one-section="matches" className="scroll-mt-40 rounded-xl border-t border-neutral-200 pt-4 outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-base font-bold text-neutral-900">진행 중인 매칭</p>
                  <p className="mt-1 text-xs leading-5 text-neutral-500">최근 수락하거나 한마디를 받은 미교환 매칭을 먼저 보여드려요.</p>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-full bg-neutral-100 px-2.5 py-1 text-[11px] font-bold text-neutral-500">{ongoingMatches.length}건</span>
              </div>
              {ongoingMatches.length === 0 ? (
                <p className="mt-3 rounded-2xl bg-neutral-50 p-4 text-sm leading-6 text-neutral-500">보낸 요청과 서로 수락한 매칭은 여기에 표시돼요.</p>
              ) : (
                <div className="mt-3 space-y-3">
                  <OneOnOneContactList matches={ongoingMatches} initialVisibleCount={ONE_ON_ONE_HOME_VISIBLE_MATCHES} pageSize={8}
                    presentationNow={actionNow}
                    moreLabel="진행 중 매칭 더보기" listClassName="space-y-3" renderMatch={(match) => {
                    const card = <OneOnOneCandidateCard
                      key={match.id}
                      compact={match.state === "proposed"}
                      card={match.counterparty_card}
                      reportTarget={{ type: "one_on_one_match", id: match.id }}
                      onReported={onReported}
                      badge={getOneOnOneMatchLabel(match)}
                      badgeClassName={match.action_required || match.state === "mutual_accepted" ? "bg-emerald-100 text-emerald-700" : "bg-white text-neutral-600"}
                      note={oneOnOneContactLabel(match.contact_exchange_status)}
                    >
                      {match.contact_exchange_status === "approved" ? <OneOnOneExchangedContact contact={match} /> : null}
                      <OneOnOneMatchActions
                        match={match}
                        contactExchangeIncluded={plusContactExchangeIncluded}
                        contactOfferAvailable={contactOfferAvailable}
                        processing={processingMatchIds.includes(match.id)}
                        contactProcessing={processingContactIds.includes(match.id)}
                        nudgeProcessing={processingNudgeIds.includes(match.id)}
                        onMatchAction={onMatchAction}
                        onContactCheckout={onContactCheckout}
                        onContactNudge={onContactNudge}
                        onReload={onReload}
                      />
                      {match.role === "source" && match.state === "proposed" && match.source_card_id && match.counterparty_card?.id && onCandidateHidden ?
                        <CandidateHideButton enabled={recommendationGroups.some(group => group.source_card_id === match.source_card_id && group.hides_enabled === true)}
                          sourceCardId={match.source_card_id} candidateId={match.counterparty_card.id}
                          disabled={processingMatchIds.includes(match.id) || refreshingRecommendationIds.length > 0}
                          onHidden={onCandidateHidden} /> : null}
                    </OneOnOneCandidateCard>;
                    return mobileAction?.kind === "exchanged" && mobileAction.matchId === match.id
                      ? <div ref={exchangedMatchRef} tabIndex={-1} data-one-on-one-exchanged-target
                          className="scroll-mt-40 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-rose-300">{card}</div>
                      : card;
                  }} />
                </div>
              )}
            </div>


          </div>
        )}
      </div>

      <details className="mt-5 rounded-2xl border border-neutral-100 bg-neutral-50/70 px-4 py-3 text-xs text-neutral-500">
        <summary className="cursor-pointer select-none text-xs font-bold text-neutral-700">1대1 번호교환 결제 및 환불 안내</summary>
        <div className="mt-3 space-y-1.5 leading-5">
          <p>신청과 후보 확인은 무료이며, 번호교환 단계에서 결제 전 금액과 내용을 확인한 뒤 진행됩니다.</p>
          <p>결제 후 상대 연락처 공개 등 서비스 제공이 시작된 경우 단순 변심 환불은 제한될 수 있습니다.</p>
          <p>중복 결제, 결제 오류, 서비스 미반영 등은 주문번호와 닉네임을 알려주시면 확인 후 조치합니다.</p>
          <Link href="/refund" className="inline-flex font-bold text-neutral-700 underline underline-offset-2 hover:text-neutral-950">
            환불/취소 규정 자세히 보기
          </Link>
        </div>
      </details>
    </section>
  );
}

function OneOnOneCandidateMore({ count, initial, children, initiallyExpanded }: {
  count: number; initial: ReactNode; children: ReactNode; initiallyExpanded: boolean;
}) {
  const [expanded, setExpanded] = useState(initiallyExpanded);
  const listId = useId();
  const more = useRef<HTMLButtonElement>(null);
  const continuation = useRef<HTMLDivElement>(null);
  const manual = useRef(initiallyExpanded);
  // Expand only on a downward browse, never on mount, layout changes or after
  // the user has intentionally collapsed the list. No extra API call.
  useEffect(() => {
    if (expanded || manual.current || !more.current || typeof IntersectionObserver === "undefined") return;
    const start = window.scrollY;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || manual.current || window.scrollY <= start) return;
      observer.disconnect();
      setExpanded(true);
    }, { rootMargin: "0px 0px 64px 0px" });
    observer.observe(more.current);
    return () => observer.disconnect();
  }, [expanded]);
  function toggle() {
    manual.current = true;
    setExpanded(open => !open);
  }
  // Scrolling a button into view can trigger the observer before its click
  // (especially on WebKit). This button must only ever go forward.
  function showMore() {
    manual.current = true;
    setExpanded(true);
    requestAnimationFrame(() => {
      continuation.current?.scrollIntoView({ block: "start" });
      continuation.current?.focus({ preventScroll: true });
    });
  }
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl bg-neutral-50 px-3">
        <p className="text-xs font-medium text-neutral-600">먼저 보는 후보 3명</p>
        <button type="button" aria-expanded={expanded} aria-controls={listId}
          onClick={toggle}
          className="min-h-11 shrink-0 px-1 text-xs font-semibold text-neutral-800 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
          {expanded ? "처음 3명만 보기" : "전체 후보 펼치기"}
        </button>
      </div>
      {initial}
      <button ref={more} type="button" aria-expanded={expanded} aria-controls={listId}
        onClick={showMore}
        className="min-h-11 w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 text-sm font-semibold text-neutral-800 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
        {`후보 ${count}명 더 보기`}
      </button>
      <div ref={continuation} tabIndex={-1} id={listId} hidden={!expanded} className="scroll-mt-40 space-y-3 outline-none focus-visible:ring-2 focus-visible:ring-rose-300">
        {expanded ? children : null}
        {expanded ? <button type="button" aria-expanded={expanded} aria-controls={listId}
          onClick={() => {
            toggle();
            more.current?.focus({ preventScroll: true });
            more.current?.scrollIntoView({ block: "center" });
          }}
          className="min-h-11 w-full rounded-xl text-sm font-semibold text-neutral-700 underline underline-offset-4">
          추가로 본 후보 접기
        </button> : null}
      </div>
    </>
  );
}

function OneOnOneCandidateCard({
  impressionTicket,
  compact = false,
  browseCandidate = false,
  reportTarget,
  onReported,
  card,
  badge,
  badgeClassName,
  note,
  children,
}: {
  impressionTicket?: string | null;
  compact?: boolean;
  browseCandidate?: boolean;
  card?: OneOnOneCardPreview | null;
  reportTarget?: { type: DatingReportTargetType; id: string };
  onReported?: (result: DatingReportResult) => void;
  badge?: string;
  badgeClassName?: string;
  note?: string;
  children?: ReactNode;
}) {
  const photos = Array.isArray(card?.photo_signed_urls) ? card.photo_signed_urls.filter(Boolean).slice(0, 4) : [];
  const primaryPhoto = photos[0] ?? "";
  const visiblePhotos = compact ? photos : photos.slice(1);
  const name = getOneOnOneDisplayName(card);
  const meta = getOneOnOneMeta(card);
  const friendRecommendation = card?.id && impressionTicket
    ? <FriendRecommendButton kind="one_on_one" cardId={card.id} ticket={impressionTicket} label={name} />
    : null;
  const report = reportTarget?.id
    ? <DatingReportButton targetType={reportTarget.type} targetId={reportTarget.id} label={name} onReported={onReported} />
    : null;

  return (
    <CandidateImpression as="article" ticket={impressionTicket} candidateId={card?.id} className="overflow-hidden rounded-2xl border border-neutral-200 bg-white p-3">
      <div className="flex gap-3">
        {!compact ? <OneOnOnePhotoPreview
          src={primaryPhoto}
          alt={`${name} 후보 사진`}
          className="relative h-[104px] w-[92px] shrink-0 overflow-hidden rounded-2xl border border-white bg-white shadow-sm"
        >
          {primaryPhoto ? (
            <>
              <img src={primaryPhoto} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover opacity-25 blur-md" />
              <img
                src={primaryPhoto}
                alt={`${name} 후보 사진`}
                loading="lazy"
                decoding="async"
                className="relative z-10 h-full w-full object-contain p-1"
              />
            </>
          ) : (
            <span className="flex h-full w-full items-center justify-center bg-gradient-to-br from-neutral-100 to-neutral-50 text-[11px] font-bold text-neutral-400">
              사진
            </span>
          )}
        </OneOnOnePhotoPreview> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <p className={browseCandidate ? "break-words text-base font-semibold text-neutral-900" : "truncate text-sm font-semibold text-neutral-900"}>{name}</p>
              <p className={browseCandidate ? "mt-1 break-keep text-sm leading-5 text-neutral-600" : "mt-1 text-xs font-normal leading-5 text-neutral-500"}>{meta}</p>
              <OneOnOneCandidateRegionNotice widened={card?.recommendation_region_widened} />
            </div>
            {badge ? (
              <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${badgeClassName ?? "bg-white text-neutral-600"}`}>
                {badge}
              </span>
            ) : null}
          </div>
          {note ? <p className="mt-2 text-xs font-normal leading-5 text-neutral-600">{note}</p> : null}
          {!browseCandidate ? friendRecommendation : null}
          {!browseCandidate && report ? <div className="mt-2 flex justify-end">{report}</div> : null}
        </div>
      </div>

      <OneOnOneProfileSummary intro={card?.intro_text}
        strengths={card?.strengths_text} preferredPartner={card?.preferred_partner_text}
        photos={visiblePhotos.length > 0 ? (
        <div className={`mt-3 grid gap-2 ${compact ? "grid-cols-2" : "grid-cols-3"}`}>
          {visiblePhotos.map((url, idx) => (
            <OneOnOnePhotoPreview
              key={`${url}-${idx}`}
              src={url}
              alt={compact ? `${name} 후보 사진 ${idx + 1}` : `${name} 추가 사진 ${idx + 2}`}
              className="relative block h-24 overflow-hidden rounded-xl border border-neutral-100 bg-white"
            >
              <img src={url} alt="" loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover opacity-20 blur-md" />
              <img
                src={url}
                alt={compact ? `${name} 후보 사진 ${idx + 1}` : `${name} 추가 사진 ${idx + 2}`}
                loading="lazy"
                decoding="async"
                className="relative z-10 h-full w-full object-contain p-1"
              />
            </OneOnOnePhotoPreview>
          ))}
        </div>
      ) : null}>
      {children}
      </OneOnOneProfileSummary>
      {browseCandidate && (friendRecommendation || report) ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 border-t border-neutral-100 pt-1">
          {friendRecommendation}
          {report ? <div className="ml-auto">{report}</div> : null}
        </div>
      ) : null}
    </CandidateImpression>
  );
}

function OneOnOneMatchActions({
  match,
  contactExchangeIncluded,
  contactOfferAvailable,
  processing,
  contactProcessing,
  nudgeProcessing,
  onMatchAction,
  onContactCheckout,
  onContactNudge,
  onReload,
}: {
  match: OneOnOneMatchPreview;
  contactExchangeIncluded: boolean;
  contactOfferAvailable: boolean;
  processing: boolean;
  contactProcessing: boolean;
  nudgeProcessing: boolean;
  onMatchAction: (
    matchId: string,
    action: "select_candidate" | "source_cancel" | "candidate_accept" | "candidate_reject" | "source_accept" | "source_reject" | "cancel_mutual"
  ) => void;
  onContactCheckout: (matchId: string, offerId?: string, payerContact?: PayerContactChoice) => void;
  onContactNudge: (matchId: string, presetKey: OneOnOneContactNudgePresetKey) => void;
  onReload: () => void;
}) {
  if (match.role === "source" && match.state === "proposed") {
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={processing}
          onClick={() => onMatchAction(match.id, "select_candidate")}
          className="inline-flex min-h-[44px] items-center rounded-xl bg-[#f0003d] px-4 text-xs font-semibold text-white hover:bg-[#d90037] disabled:opacity-50"
        >
          {processing ? "요청 보내는 중..." : "매칭 요청 보내기"}
        </button>
        <Link href="/mypage?section=matching" className="inline-flex min-h-[44px] items-center rounded-xl border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-600 hover:bg-neutral-50">
          자세히
        </Link>
      </div>
    );
  }

  if (match.role === "candidate" && match.state === "source_selected") {
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={processing}
          onClick={() => onMatchAction(match.id, "candidate_accept")}
          className="inline-flex min-h-[44px] items-center rounded-xl bg-[#f0003d] px-4 text-xs font-semibold text-white hover:bg-[#d90037] disabled:opacity-50"
        >
          {processing ? "처리 중..." : "수락"}
        </button>
        <button
          type="button"
          disabled={processing}
          onClick={() => onMatchAction(match.id, "candidate_reject")}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-neutral-300 bg-white px-4 text-xs font-medium text-neutral-700 disabled:opacity-50"
        >
          거절
        </button>
      </div>
    );
  }

  if (match.role === "source" && match.state === "source_selected") {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-amber-700">상대의 응답을 기다리고 있어요.</p>
        <button
          type="button"
          disabled={processing}
          onClick={() => {
            if (!window.confirm("보낸 1:1 지원을 취소할까요? 상대가 수락하기 전까지만 취소할 수 있습니다.")) return;
            onMatchAction(match.id, "source_cancel");
          }}
          className="inline-flex min-h-[44px] touch-manipulation items-center rounded-xl border border-rose-200 bg-white px-4 text-xs font-bold text-rose-700 disabled:opacity-50"
        >
          {processing ? "취소 중..." : "지원 취소"}
        </button>
      </div>
    );
  }

  if (match.role === "source" && match.state === "candidate_accepted") {
    return (
      <div className="mt-3 flex flex-wrap gap-2">
        <p className="w-full text-xs leading-5 text-neutral-600">상대가 수락했어요. 나도 수락하면 연락처 교환 단계로 넘어가요.</p>
        <button
          type="button"
          disabled={processing}
          onClick={() => onMatchAction(match.id, "source_accept")}
          className="inline-flex min-h-[44px] items-center rounded-xl bg-[#f0003d] px-4 text-xs font-semibold text-white hover:bg-[#d90037] disabled:opacity-50"
        >
          {processing ? "처리 중..." : "나도 수락하기"}
        </button>
        <button
          type="button"
          disabled={processing}
          onClick={() => onMatchAction(match.id, "source_reject")}
          className="inline-flex min-h-[44px] items-center rounded-xl border border-neutral-300 bg-white px-4 text-xs font-medium text-neutral-700 disabled:opacity-50"
        >
          거절
        </button>
      </div>
    );
  }

  if (match.role === "candidate" && match.state === "candidate_accepted") {
    return (
      <p className="mt-3 rounded-xl border border-amber-100 bg-amber-50 px-3 py-2 text-xs font-semibold leading-5 text-amber-800">
        수락했어요. 상대도 확인하면 연락처 교환 단계로 넘어가요.
      </p>
    );
  }

  if (match.state === "mutual_accepted") {
    if (match.contact_exchange_status === "approved") {
      const canCancelMatch = canCancelOneOnOneMatchPreview(match);
      return (
        <div className="mt-3 border-t border-neutral-200 pt-3">
          <p className="text-xs font-semibold text-emerald-700">
            번호 교환이 완료됐어요. 공개된 연락처는 안전하게 이용해주세요.
          </p>
          <OneOnOneContactNudge
            matchId={match.id}
            nudge={match.contact_nudge}
            processing={nudgeProcessing}
            onSend={onContactNudge}
          />
          {canCancelMatch ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={processing}
                onClick={() => {
                  if (!window.confirm("이 1:1 매칭을 취소할까요?")) return;
                  onMatchAction(match.id, "cancel_mutual");
                }}
                className="inline-flex min-h-[44px] touch-manipulation items-center rounded-xl border border-rose-200 bg-white px-4 text-xs font-bold text-rose-700 disabled:opacity-50"
              >
                {processing ? "취소 중..." : "매칭 취소"}
              </button>
              <Link href="/mypage?section=matching" className="inline-flex min-h-[44px] items-center rounded-xl border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-600 hover:bg-neutral-50">
                상세 보기
              </Link>
            </div>
          ) : null}
        </div>
      );
    }

    if (!canOfferOneOnOneContact(match)) return <OneOnOneContactPending status={match.contact_exchange_status} onReload={onReload} />;

    return (
      <div className="mt-3 border-t border-neutral-200 pt-3">
        {contactOfferAvailable ? <OneOnOneContactOffer matchId={match.id} name={match.counterparty_card?.name}
          included={contactExchangeIncluded} processing={contactProcessing}
          nudge={match.contact_nudge} nudgeProcessing={nudgeProcessing}
          onExchange={onContactCheckout} onNudge={onContactNudge} /> : <p className="text-xs text-neutral-600">혜택을 다시 확인한 뒤 연락처 교환을 진행해 주세요.</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href="/mypage?section=matching" className="inline-flex min-h-[44px] items-center rounded-xl border border-neutral-200 bg-white px-3 text-xs font-medium text-neutral-600 hover:bg-neutral-50">
            상세 보기
          </Link>
          <button
            type="button"
            disabled={processing}
            onClick={() => {
              if (!window.confirm("이 1:1 매칭을 취소할까요?")) return;
              onMatchAction(match.id, "cancel_mutual");
            }}
            className="inline-flex min-h-[44px] touch-manipulation items-center rounded-xl border border-rose-200 bg-white px-4 text-xs font-bold text-rose-700 disabled:opacity-50"
          >
            {processing ? "취소 중..." : "매칭 취소"}
          </button>
        </div>
      </div>
    );
  }

  return null;
}
