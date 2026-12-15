"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import DatingAdultNotice from "@/components/DatingAdultNotice";
import PaidPolicyNotice from "@/components/PaidPolicyNotice";
import PhoneVerifiedBadge from "@/components/PhoneVerifiedBadge";
import CompactPaidOffer from "@/components/dating/CompactPaidOffer";
import LovePassLink from "@/components/dating/LovePassLink";
import { readNearbyPurchaseCount } from "@/lib/contextual-paid-offers";
import { trackCheckoutStarted, trackPaidOfferSelected } from "@/lib/payment-analytics";

type ProvinceStat = {
  province: string;
  total: number;
  male: number;
  female: number;
};

type CityStatusResponse = {
  ok?: boolean;
  loggedIn?: boolean;
  activeCities?: string[];
  activeCityDetails?: Array<{ province: string; expiresAt: string; targetSex: "male" | "female" | null }>;
  pendingCities?: string[];
  provinceStats?: ProvinceStat[];
  targetSex?: "male" | "female" | null;
  requiresTargetSexChoice?: boolean;
  weeklyBenefit?: {
    hasOpenCard?: boolean;
    hasOneOnOneCard?: boolean;
    eligible: boolean;
    canClaim: boolean;
    weekId: string;
    claimedProvince: string | null;
    claimedAt: string | null;
  };
};

type CardItem = {
  id: string;
  sex: "male" | "female";
  display_nickname: string;
  is_phone_verified?: boolean;
  age: number | null;
  region: string | null;
  job: string | null;
  ideal_type: string | null;
  image_urls: string[];
};

type CityViewListResponse = {
  purchasePreview?: { newCount: number } | null;
  limit?: number;
  items?: CardItem[];
  targetSex?: "male" | "female" | null;
};

type RegionPreview = {
  province: string;
  targetSex: "male" | "female";
} & (
  | { state: "loading" | "error" }
  | { state: "ready"; newCount: number; localCount: number }
);

const OPEN_KAKAO_URL = "https://open.kakao.com/o/s2gvTdhi";
const NEARBY_VIEW_CACHE_KEY = "dating-nearby-view:v2";
const PAYMENT_CARD_UNAVAILABLE_MESSAGE =
  "현재 국민/우리/현대 카드는 결제가 되지 않습니다. 다른 카드나 다른 결제수단으로 다시 시도해 주세요.";

type NearbyViewSnapshot = {
  cardLimit: number;
  status: CityStatusResponse;
  selectedProvince: string;
  activeSex: "male" | "female";
  selectedTargetSex: "male" | "female" | null;
  items: CardItem[];
  scrollY: number;
  restoreOnNextVisit?: boolean;
  restoreRequestedAt?: number;
};

function readNearbyViewSnapshot(): NearbyViewSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(NEARBY_VIEW_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as NearbyViewSnapshot;
  } catch {
    return null;
  }
}

function writeNearbyViewSnapshot(snapshot: NearbyViewSnapshot) {
  if (typeof window === "undefined") return;
  try {
    const current = readNearbyViewSnapshot();
    window.sessionStorage.setItem(
      NEARBY_VIEW_CACHE_KEY,
      JSON.stringify({
        ...snapshot,
        restoreOnNextVisit:
          "restoreOnNextVisit" in snapshot ? snapshot.restoreOnNextVisit : (current?.restoreOnNextVisit ?? false),
        restoreRequestedAt:
          "restoreRequestedAt" in snapshot ? snapshot.restoreRequestedAt : current?.restoreRequestedAt,
      })
    );
  } catch {
    // ignore
  }
}

function withPaymentCardNotice(message: string) {
  return `${message}\n${PAYMENT_CARD_UNAVAILABLE_MESSAGE}`;
}

export default function NearbyViewPage() {
  const initialSnapshot = useMemo(() => readNearbyViewSnapshot(), []);
  const requestedProvince = useMemo(() => {
    if (typeof window === "undefined") return "";
    return new URLSearchParams(window.location.search).get("province")?.trim() ?? "";
  }, []);
  const [submittingProvince, setSubmittingProvince] = useState("");
  const [checkoutProvince, setCheckoutProvince] = useState("");
  const checkoutInFlightRef = useRef(false);
  const [purchasePreview, setPurchasePreview] = useState<{ province: string; newCount: number } | null>(null);
  const [status, setStatus] = useState<CityStatusResponse>(
    initialSnapshot?.status ?? {
      loggedIn: false,
      activeCities: [],
      activeCityDetails: [],
      pendingCities: [],
      provinceStats: [],
      weeklyBenefit: { eligible: false, canClaim: false, weekId: "", claimedProvince: null, claimedAt: null },
    }
  );
  const [statusChecked, setStatusChecked] = useState(false);
  const [selectedProvince, setSelectedProvince] = useState<string>(initialSnapshot?.selectedProvince ?? "");
  const [activeSex, setActiveSex] = useState<"male" | "female">(initialSnapshot?.activeSex ?? "male");
  const [selectedTargetSex, setSelectedTargetSex] = useState<"male" | "female" | null>(
    initialSnapshot?.selectedTargetSex ?? null
  );
  const [items, setItems] = useState<CardItem[]>(initialSnapshot?.items ?? []);
  const [cardLimit, setCardLimit] = useState(initialSnapshot?.cardLimit ?? 30);
  const [loading, setLoading] = useState(() => !(initialSnapshot?.items?.length));
  const [listError, setListError] = useState("");
  const [regionPreview, setRegionPreview] = useState<RegionPreview | null>(null);
  const previewController = useRef<AbortController | null>(null);
  useEffect(() => () => previewController.current?.abort(), []);
  const listRequestIdRef = useRef(0);
  const pendingSexTabScrollRef = useRef<number | null>(null);
  const resultsSectionRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const scrollY = pendingSexTabScrollRef.current;
    if (scrollY === null) return;
    pendingSexTabScrollRef.current = null;
    window.scrollTo({ top: scrollY, behavior: "auto" });
  }, [activeSex]);

  const handleActiveSexChange = (sex: "male" | "female") => {
    if (sex === activeSex) return;
    pendingSexTabScrollRef.current = window.scrollY;
    setActiveSex(sex);
  };

  useEffect(() => {
    if (!initialSnapshot?.restoreOnNextVisit) return;
    const requestedAt = Number(initialSnapshot.restoreRequestedAt ?? 0);
    const restoreIsFresh = requestedAt > 0 && Date.now() - requestedAt <= 30 * 60 * 1000;
    writeNearbyViewSnapshot({
      ...initialSnapshot,
      restoreOnNextVisit: false,
      restoreRequestedAt: undefined,
    });
    if (!restoreIsFresh) return;
    const restore = window.requestAnimationFrame(() => {
      window.scrollTo({ top: initialSnapshot.scrollY ?? 0, behavior: "auto" });
    });
    return () => window.cancelAnimationFrame(restore);
  }, [initialSnapshot]);

  useEffect(() => {
    const saveSnapshot = () => {
      writeNearbyViewSnapshot({
        cardLimit,
        status,
        selectedProvince,
        activeSex,
        selectedTargetSex,
        items,
        scrollY: window.scrollY,
      });
    };

    saveSnapshot();
    window.addEventListener("pagehide", saveSnapshot);
    return () => window.removeEventListener("pagehide", saveSnapshot);
  }, [activeSex, items, selectedProvince, selectedTargetSex, status, cardLimit]);

  const loadStatus = useCallback(async () => {
    previewController.current?.abort();
    setRegionPreview(null);
    const res = await fetch("/api/dating/cards/city-view/status", { cache: "no-store" }).catch(() => null);
    if (!res?.ok) {
      setStatusChecked(false);
      if (!res) return;
      setStatus({
        loggedIn: false,
        activeCities: [],
        activeCityDetails: [],
        pendingCities: [],
        provinceStats: [],
        weeklyBenefit: { eligible: false, canClaim: false, weekId: "", claimedProvince: null, claimedAt: null },
      });
      return;
    }

    const body = (await res.json().catch(() => ({}))) as CityStatusResponse;
    const active = Array.isArray(body.activeCities) ? body.activeCities : [];
    const activeCityDetails = Array.isArray(body.activeCityDetails) ? body.activeCityDetails : [];
    const pending = Array.isArray(body.pendingCities) ? body.pendingCities : [];
    const provinceStats = Array.isArray(body.provinceStats) ? body.provinceStats : [];

    setStatus({
      ok: body.ok,
      loggedIn: body.loggedIn === true,
      activeCities: active,
      activeCityDetails,
      pendingCities: pending,
      provinceStats,
      weeklyBenefit: body.weeklyBenefit ?? { eligible: false, canClaim: false, weekId: "", claimedProvince: null, claimedAt: null },
      targetSex: body.targetSex ?? null,
      requiresTargetSexChoice: body.requiresTargetSexChoice === true,
    });
    setStatusChecked(true);

    if (body.targetSex === "male" || body.targetSex === "female") {
      setSelectedTargetSex(body.targetSex);
    }

    setSelectedProvince((currentProvince) => {
      if (requestedProvince && active.includes(requestedProvince)) return requestedProvince;
      if (currentProvince && active.includes(currentProvince)) return currentProvince;
      return active[0] ?? "";
    });
  }, [requestedProvince]);

  const loadList = useCallback(async (province: string, targetSex: "male" | "female" | null) => {
    if (!province) return;
    const requestId = ++listRequestIdRef.current;
    setLoading(true);
    setListError("");
    setPurchasePreview(null);
    try {
      const targetSexQuery = targetSex ? `&targetSex=${encodeURIComponent(targetSex)}` : "";
      const res = await fetch(`/api/dating/cards/city-view/list?province=${encodeURIComponent(province)}${targetSexQuery}`, { cache: "no-store" });
      if (requestId !== listRequestIdRef.current) return;
      if (!res.ok) {
        const errorBody = (await res.json().catch(() => ({}))) as { error?: string };
        if (requestId !== listRequestIdRef.current) return;
        setItems([]);
        setListError(errorBody.error ?? "열람 카드를 불러오지 못했습니다.");
        return;
      }
      const body = (await res.json()) as CityViewListResponse;
      if (requestId !== listRequestIdRef.current) return;
      setItems(Array.isArray(body.items) ? body.items : []);
      const newCount = readNearbyPurchaseCount(body.purchasePreview);
      setPurchasePreview(newCount !== null ? { province, newCount } : null);
      setCardLimit(typeof body.limit === "number" && body.limit > 0 ? body.limit : 30);
      if (body.targetSex === "male" || body.targetSex === "female") {
        setActiveSex(body.targetSex);
      }
    } catch {
      if (requestId !== listRequestIdRef.current) return;
      setItems([]);
      setListError("열람 카드를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.");
    } finally {
      if (requestId === listRequestIdRef.current) {
        setLoading(false);
      }
    }
  }, []);

  const showProvinceCards = useCallback((province: string, behavior: ScrollBehavior = "smooth") => {
    setSelectedProvince(province);
    window.requestAnimationFrame(() => {
      resultsSectionRef.current?.scrollIntoView({ behavior, block: "start" });
    });
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadStatus();
    });
  }, [loadStatus]);

  useEffect(() => {
    if (!selectedProvince) return;
    const activeTargetSex = status.activeCityDetails?.find((detail) => detail.province === selectedProvince)?.targetSex ?? null;
    void loadList(selectedProvince, activeTargetSex ?? status.targetSex ?? selectedTargetSex);
  }, [selectedProvince, selectedTargetSex, status.activeCityDetails, status.targetSex, loadList]);

  const resolveTargetSexForProvince = useCallback(
    (province: string) =>
      status.activeCityDetails?.find((detail) => detail.province === province)?.targetSex ??
      status.targetSex ??
      selectedTargetSex,
    [selectedTargetSex, status.activeCityDetails, status.targetSex]
  );

  const claimWeeklyBenefit = useCallback(
    async (province: string) => {
      if (!province || !status.loggedIn || submittingProvince || checkoutInFlightRef.current) return;
      const targetSex = resolveTargetSexForProvince(province);
      if (!targetSex) {
        alert("열람할 성별을 먼저 선택해 주세요.");
        return;
      }
      setSubmittingProvince(province);
      try {
        const res = await fetch("/api/dating/cards/city-view/request", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ province, targetSex, useWeeklyBenefit: true }),
        });
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; province?: string; status?: "approved" | "pending" };
        if (!res.ok || !body.ok) {
          alert(body.message ?? "주간 무료 열람 처리에 실패했습니다.");
          return;
        }
        if (body.message) alert(body.message);
        await loadStatus();
        if (body.province && body.status === "approved") {
          showProvinceCards(body.province);
        }
      } finally {
        setSubmittingProvince("");
      }
    },
    [loadStatus, resolveTargetSexForProvince, showProvinceCards, status.loggedIn, submittingProvince]
  );

  const previewRegion = useCallback(async (province: string) => {
    if (!statusChecked || !status.loggedIn) return;
    const targetSex = resolveTargetSexForProvince(province);
    if (!targetSex) {
      alert("열람할 성별을 먼저 선택해 주세요.");
      return;
    }
    previewController.current?.abort();
    const controller = new AbortController();
    previewController.current = controller;
    setRegionPreview({ province, targetSex, state: "loading" });
    try {
      const params = new URLSearchParams({ province, targetSex });
      const res = await fetch(`/api/dating/cards/city-view/preview?${params}`, { cache: "no-store", signal: controller.signal });
      const body = await res.json();
      if (controller.signal.aborted) return;
      const newCount = readNearbyPurchaseCount(body);
      const localCount = readNearbyPurchaseCount({ newCount: body?.localCount });
      if (!res.ok || body?.ok !== true || body.province !== province || body.targetSex !== targetSex ||
          newCount === null || localCount === null || localCount > newCount) {
        throw new Error("Invalid region preview");
      }
      setRegionPreview({ province, targetSex, state: "ready", newCount, localCount });
    } catch {
      if (!controller.signal.aborted) setRegionPreview({ province, targetSex, state: "error" });
    }
  }, [resolveTargetSexForProvince, status.loggedIn, statusChecked]);

  const requestCheckout = useCallback(
    async (province: string, additional = false) => {
      if (!province || !statusChecked || !status.loggedIn || submittingProvince || checkoutInFlightRef.current) return;
      const targetSex = resolveTargetSexForProvince(province);
      if (!targetSex) {
        alert("열람할 성별을 먼저 선택해 주세요.");
        return;
      }
      const preview = !additional && regionPreview?.province === province &&
        regionPreview.targetSex === targetSex && regionPreview.state === "ready" ? regionPreview : null;
      const expectedNewCount = additional
        ? (purchasePreview?.province === province ? purchasePreview.newCount : null)
        : preview?.newCount;
      if (!expectedNewCount) return;
      checkoutInFlightRef.current = true;
      setCheckoutProvince(province);
      const analytics = { itemId: "city_view", itemName: "가까운 이상형", amount: 5000, placement: additional ? "nearby_more" : "nearby_region" };
      if (!additional) {
        try { trackPaidOfferSelected(analytics); } catch { /* optional analytics */ }
      }
      try {
        const res = await fetch("/api/payments/toss/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ productType: "city_view", province, targetSex, requireNewCandidates: true,
            expectedNewCount, expectedLocalCount: preview?.localCount }),
        });
        const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; checkoutUrl?: string };

        if (!res.ok) {
          if (res.status === 409) {
            if (additional) await loadList(province, targetSex);
            else await previewRegion(province);
            alert(body.message ?? "카드 수를 다시 확인해 주세요.");
            return;
          }
          alert(withPaymentCardNotice(body.message ?? "결제 요청에 실패했습니다."));
          return;
        }

        if (!body.checkoutUrl) {
          alert(withPaymentCardNotice(body.message ?? "결제창을 불러오지 못했습니다."));
          return;
        }

        try { trackCheckoutStarted(analytics); } catch { /* optional analytics */ }
        window.location.href = body.checkoutUrl;
      } catch {
        alert(withPaymentCardNotice("결제 요청 처리 중 오류가 발생했습니다."));
      } finally {
        checkoutInFlightRef.current = false;
        setCheckoutProvince("");
      }
    },
    [resolveTargetSexForProvince, status.loggedIn, statusChecked, submittingProvince, regionPreview, previewRegion, purchasePreview, loadList]
  );

  const maleItems = useMemo(() => items.filter((i) => i.sex === "male"), [items]);
  const femaleItems = useMemo(() => items.filter((i) => i.sex === "female"), [items]);

  return (
    <main className="min-h-screen bg-neutral-50 px-4 py-6 text-neutral-950">
      <div className="mx-auto max-w-5xl">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Link href="/community/dating/cards" className="rounded-full border border-neutral-300 bg-white px-3 py-1.5 text-sm font-medium text-neutral-700 hover:bg-neutral-50">
          오픈카드
        </Link>
        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">가까운 이상형 보기</span>
        {/* A restored nearby-view snapshot must not authorize member offers. */}
        {statusChecked && status.loggedIn === true ? <LovePassLink /> : null}
      </div>

      <section className="rounded-[28px] border border-neutral-200 bg-white p-5 shadow-[0_10px_30px_rgba(15,23,42,0.04)]">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="max-w-2xl">
            <h1 className="text-[28px] font-black tracking-tight text-neutral-950">가까운 이상형 보기</h1>
            <p className="mt-2 text-sm text-neutral-600">선택한 지역부터 최대 30장을 보여드려요. 부족하면 다른 지역의 가까운 카드부터 채워요.</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <span className="rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 text-xs font-semibold text-neutral-700">24시간 확인</span>
              <span className="rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 text-xs font-semibold text-neutral-700">5,000원</span>
              <span className="rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 text-xs font-semibold text-neutral-700">지원권 1장 추가</span>
            </div>
            <p className="mt-3 text-xs text-neutral-500">결제창에서 이용 가능한 결제수단을 선택할 수 있어요. 결제 문의는 오픈카톡으로 부탁드려요.</p>
          </div>

          <div className="w-full rounded-[24px] border border-neutral-200 bg-neutral-50 p-4 lg:max-w-sm">
            <p className="text-sm font-semibold text-neutral-800">프로필 등록 혜택</p>
            <p className="mt-1 text-sm text-neutral-600">오픈카드와 1:1 프로필을 모두 등록하면 매주 지역 1곳의 후보를 최대 10명까지 무료로 열어볼 수 있어요.</p>
            {status.weeklyBenefit?.eligible ? (
              status.weeklyBenefit.canClaim ? (
                <p className="mt-2 text-xs font-medium text-emerald-700">이번 주 무료 · 최대 10명 열람 1회가 남아 있어요.</p>
              ) : (
                <p className="mt-2 text-xs font-medium text-neutral-600">이번 주 무료 열람은 {status.weeklyBenefit.claimedProvince ?? "-"}에서 사용했어요.</p>
              )
            ) : (
              <div className="mt-2 text-xs text-neutral-600">
                {!status.loggedIn ? (
                  <Link href="/login?next=%2Fdating%2Fnearby-view" className="inline-flex min-h-[40px] items-center underline underline-offset-4">로그인하고 등록 상태 확인하기</Link>
                ) : status.weeklyBenefit?.hasOpenCard !== undefined && status.weeklyBenefit?.hasOneOnOneCard !== undefined ? (
                  <>
                    <p>{!status.weeklyBenefit.hasOpenCard && !status.weeklyBenefit.hasOneOnOneCard
                      ? "오픈카드와 1:1 프로필을 먼저 작성해주세요."
                      : !status.weeklyBenefit.hasOpenCard ? "오픈카드를 작성하면 무료 열람을 이용할 수 있어요." : "1:1 프로필을 작성하면 무료 열람을 이용할 수 있어요."}</p>
                    <Link
                      href={!status.weeklyBenefit.hasOpenCard && !status.weeklyBenefit.hasOneOnOneCard ? "/onboarding/dating" : !status.weeklyBenefit.hasOpenCard ? "/dating/card/new" : "/onboarding/dating?target=one_on_one"}
                      className="mt-2 inline-flex min-h-[40px] items-center rounded-xl border border-neutral-300 bg-white px-3 font-medium text-neutral-700 hover:bg-neutral-100"
                    >
                      {!status.weeklyBenefit.hasOpenCard && !status.weeklyBenefit.hasOneOnOneCard ? "프로필 작성하기" : !status.weeklyBenefit.hasOpenCard ? "오픈카드 작성하기" : "1:1 프로필 작성하기"}
                    </Link>
                  </>
                ) : <p>등록 상태를 확인한 뒤 무료 열람을 이용할 수 있어요.</p>}
              </div>
            )}
            <a
              href={OPEN_KAKAO_URL}
              target="_blank"
              rel="noreferrer"
              className="mt-4 inline-flex min-h-[40px] items-center rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
            >
              오픈카톡 문의
            </a>
          </div>
        </div>
      </section>

      <DatingAdultNotice />

      {status.loggedIn && status.requiresTargetSexChoice ? (
        <section className="mt-5 border-y border-neutral-200 bg-white px-1 py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-neutral-900">열람할 성별</h2>
              <p className="mt-1 text-xs text-neutral-500">오픈카드가 없어 이번 열람에서 볼 성별을 선택해 주세요.</p>
            </div>
            <div className="grid min-w-[220px] grid-cols-2 rounded-lg border border-neutral-200 bg-neutral-100 p-1">
              {(["female", "male"] as const).map((sex) => (
                <button
                  key={sex}
                  type="button"
                  onClick={() => {
                    previewController.current?.abort();
                    setRegionPreview(null);
                    setSelectedTargetSex(sex);
                  }}
                  className={`min-h-[40px] rounded-md px-4 text-sm font-semibold transition-colors ${
                    selectedTargetSex === sex
                      ? "bg-white text-neutral-950 shadow-sm"
                      : "text-neutral-500 hover:text-neutral-800"
                  }`}
                >
                  {sex === "female" ? "여성 카드" : "남성 카드"}
                </button>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      <section className="mt-5 rounded-[28px] border border-neutral-200 bg-white p-4 shadow-[0_10px_30px_rgba(15,23,42,0.04)]">
        <h2 className="mb-3 text-sm font-semibold text-neutral-800">지역별 인원</h2>
        <div className="space-y-2">
          {(status.provinceStats ?? []).length === 0 ? <p className="text-xs text-neutral-500">현재 보여줄 지역 카드가 없습니다.</p> : null}
          {(status.provinceStats ?? []).map((stat) => {
            const isActive = (status.activeCities ?? []).includes(stat.province);
            const isPending = (status.pendingCities ?? []).includes(stat.province);
            const preview = statusChecked && status.loggedIn && regionPreview?.province === stat.province &&
              regionPreview.targetSex === resolveTargetSexForProvince(stat.province) ? regionPreview : null;

            return (
              <div key={stat.province} className="flex flex-col gap-3 rounded-[20px] border border-neutral-200 bg-neutral-50 px-4 py-3 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-sm font-semibold text-neutral-900">{stat.province}</p>
                  <p className="mt-1 text-xs text-neutral-500">
                    총 {stat.total}명 · 남 {stat.male} · 여 {stat.female}
                  </p>
                  {!isActive && preview ? (
                    <div role="status" className="mt-2 text-sm leading-5 text-neutral-700">
                      {preview.state === "error" ? "카드 수를 확인하지 못했어요." : preview.state === "ready" ? (
                        preview.newCount > 0 ? <>
                          <p className="font-semibold text-neutral-950">이 지역 열람 내역에 없는 카드 {preview.newCount}장</p>
                          <p className="text-xs">{stat.province} {preview.localCount}장 · 다른 지역 {preview.newCount - preview.localCount}장</p>
                          <p className="text-xs">24시간 열람 · 지원권 1장 포함</p>
                        </> : "지금은 새로 열람할 카드가 없어요."
                      ) : "새 카드 수를 확인하고 있어요."}
                    </div>
                  ) : null}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {isActive ? (
                    <>
                      <button
                        type="button"
                        onClick={() => showProvinceCards(stat.province)}
                        className={`inline-flex min-h-[36px] items-center rounded-xl px-3 text-xs font-semibold ${
                          selectedProvince === stat.province ? "bg-neutral-900 text-white" : "border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100"
                        }`}
                      >
                        아래 카드 확인 ↓
                      </button>
                      <span className="text-xs font-medium text-emerald-700">24시간 열람중 · 아래에서 확인</span>
                    </>
                  ) : (
                    <>
                      {status.weeklyBenefit?.eligible && status.weeklyBenefit.canClaim ? (
                        <button
                          type="button"
                          onClick={() => void claimWeeklyBenefit(stat.province)}
                          disabled={!statusChecked || !status.loggedIn || Boolean(submittingProvince || checkoutProvince)}
                          className="inline-flex min-h-[36px] items-center rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {submittingProvince === stat.province ? "처리 중..." : "무료 최대 10명 열기"}
                        </button>
                      ) : null}
                      {preview?.state === "ready" && preview.newCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => void requestCheckout(stat.province)}
                          disabled={Boolean(submittingProvince || checkoutProvince)}
                          className="inline-flex min-h-[44px] items-center rounded-xl bg-emerald-700 px-3 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                        >
                          {checkoutProvince === stat.province ? "결제창 준비 중..." : "24시간 열기 · 5,000원"}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void previewRegion(stat.province)}
                          disabled={!statusChecked || !status.loggedIn || Boolean(submittingProvince || checkoutProvince) || preview?.state === "loading"}
                          className="inline-flex min-h-[44px] items-center rounded-xl border border-neutral-300 px-3 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-50"
                        >
                          {preview?.state === "loading" ? "확인 중..." : preview ? "다시 확인" : "새 카드 수 확인"}
                        </button>
                      )}
                      {isPending ? <span className="rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-700">기존 요청 대기</span> : null}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section
        id="nearby-results"
        ref={resultsSectionRef}
        className="mt-5 scroll-mt-20 rounded-[28px] border border-neutral-200 bg-white p-4 shadow-[0_10px_30px_rgba(15,23,42,0.04)]"
      >
        {!selectedProvince ? (
          <p className="text-sm text-neutral-500">결제나 무료 열람으로 열린 지역이 아직 없어요.</p>
        ) : loading ? (
          <p className="text-sm text-neutral-500">카드를 불러오는 중...</p>
        ) : listError ? (
          <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-4">
            <p className="text-sm font-medium text-rose-700">{listError}</p>
            <button
              type="button"
              onClick={() => {
                const targetSex = resolveTargetSexForProvince(selectedProvince);
                void loadList(selectedProvince, targetSex);
              }}
              className="mt-3 inline-flex min-h-[40px] items-center rounded-xl bg-neutral-950 px-4 text-xs font-semibold text-white"
            >
              다시 불러오기
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-neutral-800">{selectedProvince} 카드</h2>
              <span className="text-xs font-medium text-emerald-700">{cardLimit === 10 ? "주간 무료 · 최대 10명 · 24시간" : "24시간 · 구매당 최대 30명 열람"}</span>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => handleActiveSexChange("male")}
                className={`inline-flex min-h-[36px] items-center rounded-xl px-3 text-xs font-semibold ${
                  activeSex === "male" ? "bg-neutral-900 text-white" : "border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                남자 {maleItems.length}명
              </button>
              <button
                type="button"
                onClick={() => handleActiveSexChange("female")}
                className={`inline-flex min-h-[36px] items-center rounded-xl px-3 text-xs font-semibold ${
                  activeSex === "female" ? "bg-neutral-900 text-white" : "border border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-100"
                }`}
              >
                여자 {femaleItems.length}명
              </button>
            </div>
            <CardSection
              title={activeSex === "male" ? `${selectedProvince} 우선 · 남자 카드` : `${selectedProvince} 우선 · 여자 카드`}
              items={activeSex === "male" ? maleItems : femaleItems}
              onNavigateAway={() =>
                writeNearbyViewSnapshot({
                  cardLimit,
                  status,
                  selectedProvince,
                  activeSex,
                  selectedTargetSex,
                  items,
                  scrollY: window.scrollY,
                  restoreOnNextVisit: true,
                  restoreRequestedAt: Date.now(),
                })
              }
            />
            {status.loggedIn && purchasePreview?.province === selectedProvince ? (
              <div>
                {purchasePreview.newCount > 0 ? (
                  <CompactPaidOffer title={`아직 안 본 후보 ${purchasePreview.newCount}명 더 보기`} description={<>
                    <p>{selectedProvince} 우선 · 다른 지역 포함 · 24시간 · 지원권 1장 포함</p>
                    <p>{purchasePreview.newCount < 30 ? "이전에 본 후보가 포함될 수 있어요. " : ""}후보 상태에 따라 인원은 달라질 수 있어요.</p>
                  </>} itemId="city_view" amount={5000} placement="nearby_more">
                    <button type="button" onClick={() => void requestCheckout(selectedProvince, true)} disabled={Boolean(checkoutProvince)} className="inline-flex min-h-[44px] shrink-0 items-center text-xs font-semibold text-rose-600 hover:text-rose-700 disabled:opacity-50">
                      {checkoutProvince ? "결제창 준비 중..." : "가까운 후보 더 보기 · 5,000원"}
                    </button>
                  </CompactPaidOffer>
                ) : <p className="text-xs leading-5 text-neutral-500">현재 새로 열람할 후보가 없어요. 나중에 다시 확인해주세요.</p>}
              </div>
            ) : null}
          </div>
        )}
      </section>

      <PaidPolicyNotice />
      </div>
    </main>
  );
}

function CardSection({
  title,
  items,
  onNavigateAway,
}: {
  title: string;
  items: CardItem[];
  onNavigateAway: () => void;
}) {
  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold text-neutral-800">{title}</h2>
      {items.length === 0 ? (
        <p className="text-xs text-neutral-500">현재 열린 카드가 없습니다.</p>
      ) : (
        <div className="grid grid-cols-1 gap-2">
          {items.map((card) => (
            <div key={card.id} className="rounded-[20px] border border-neutral-200 bg-neutral-50 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-neutral-900">
                  {card.display_nickname} {card.age != null ? `${card.age}세` : ""}
                </p>
                <div className="flex items-center gap-2">
                  <PhoneVerifiedBadge verified={card.is_phone_verified} />
                  <span className="text-xs text-neutral-500">{card.region ?? "-"}</span>
                </div>
              </div>
              {card.job ? <p className="mt-1 text-xs text-neutral-600">직업 {card.job}</p> : null}
              {card.ideal_type ? <p className="mt-1 truncate text-xs text-emerald-700">이상형 {card.ideal_type}</p> : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Link
                  href={`/community/dating/cards/${card.id}?from=nearby`}
                  onClick={onNavigateAway}
                  onTouchStart={onNavigateAway}
                  className="inline-flex min-h-[36px] items-center rounded-xl border border-neutral-300 bg-white px-3 text-xs font-medium text-neutral-700 hover:bg-neutral-100"
                >
                  상세보기
                </Link>
                <Link
                  href={`/community/dating/cards/${card.id}/apply?from=nearby`}
                  onClick={onNavigateAway}
                  onTouchStart={onNavigateAway}
                  className="inline-flex min-h-[36px] items-center rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  지원하기
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
