import { NextResponse } from "next/server";
import { normalizeCardSex } from "@/lib/dating-more-view";
import { isOneOnOnePairAgeEligible } from "@/lib/dating-1on1-age";
import { DATING_AGE_INELIGIBLE_MESSAGE } from "@/lib/dating-age";
import { getCityViewTargetSex, normalizeDatingCityViewSex } from "@/lib/dating-city-view";
import { approveMoreViewRequest, grantMoreViewAccess, grantOneOnOneContactExchange } from "@/lib/dating-purchase-fulfillment";
import {
  DATING_ALL_PASS_DURATION_DAYS,
  DATING_ALL_PASS_PRICE_KRW,
  ONE_ON_ONE_PLUS_DURATION_DAYS,
  ONE_ON_ONE_PLUS_7D_DURATION_DAYS,
  ONE_ON_ONE_PLUS_7D_PRICE_KRW,
  ONE_ON_ONE_PLUS_PRICE_KRW,
  assertOneOnOnePlusSchemaReady,
  getActiveOneOnOnePlus,
} from "@/lib/dating-1on1-plus";
import {
  SWIPE_PREMIUM_DAILY_LIMIT,
  SWIPE_PREMIUM_DURATION_DAYS,
  SWIPE_PREMIUM_PRICE_KRW,
  getLatestSwipeCardForUser,
  getLovePassSwipeStatus,
  getSwipeLimitInfo,
} from "@/lib/dating-swipe";
import { isAllowedAdminUser } from "@/lib/admin";
import { OPEN_CARD_EXPIRE_HOURS } from "@/lib/dating-open";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { queueAdKekeOutcome } from "@/lib/adkeke/outcomes";
import { createAdminClient } from "@/lib/supabase/server";
import {
  createTossPayment,
  getMissingTossConfigKeys,
  getTossCheckoutMode,
  getTossCheckoutOptions,
  isTossConfigured,
} from "@/lib/toss-payments";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { ONE_ON_ONE_CONTACT_PRICE_KRW } from "@/lib/dating-contact-price";
import { normalizeFailureOrderId } from "@/lib/payment-guidance";
import { contactConfirmationEnded, getContactPaymentRecovery } from "@/lib/contact-payment-recovery";
import { AllPassOfferError, createAllPassProfileOfferCheckout, readAllPassProfileOffer } from "@/lib/all-pass-profile-offer-server";
import { ContactIntroError, createContactIntroCheckout, readContactIntroOffer } from "@/lib/contact-intro-offer-server";
import { isContactIntroId } from "@/lib/contact-intro-offer";
import { parsePayerContact } from "@/lib/dating-private-contact";
import { preflightPrivateContact, privateContactEnabled } from "@/lib/dating-private-contact-server";

import { normalizeDatingApplyReturn } from "@/lib/dating-apply-return";
import { getCityViewPurchasePreview } from "@/lib/dating-purchase-fulfillment";
import { createLovePassCheckout, LovePassCheckoutError } from "@/lib/dating-love-pass-checkout";

type ProductType =
  | "apply_credits"
  | "paid_card"
  | "more_view"
  | "city_view"
  | "one_on_one_contact_exchange"
  | "one_on_one_priority_24h"
  | "one_on_one_plus_7d"
  | "one_on_one_plus_30d"
  | "swipe_premium_30d"
  | "dating_all_pass_30d"
  | "love_fortune_detail";

type CreateBody = {
  productType?: unknown;
  sex?: unknown;
  targetSex?: unknown;
  province?: unknown;
  matchId?: unknown;
  cardId?: unknown;
  paidCardId?: unknown;
  openCardId?: unknown;
  birthDate?: unknown;
  birthTime?: unknown;
  birthTimeCertainty?: unknown;
  birthPlace?: unknown;
  calendarType?: unknown;
  gender?: unknown;
  loveState?: unknown;
  relationshipGoal?: unknown;
  meetingPreference?: unknown;
  focus?: unknown;
  concern?: unknown;
  partnerBirthDate?: unknown;
  partnerBirthTime?: unknown;
  partnerRelation?: unknown;
  offerPlacement?: unknown;
  resumedFromOrderId?: unknown;
  returnTo?: unknown;
  requireNewCandidates?: unknown;
  expectedNewCount?: unknown;
  expectedLocalCount?: unknown;
  recoveryOrderId?: unknown;
  allPassOfferId?: unknown;
  contactIntroOfferId?: unknown;
  payerContact?: unknown;
};

type OneOnOneMatchRow = {
  id: string;
  source_card_id: string;
  candidate_card_id: string;
  source_user_id: string;
  candidate_user_id: string;
  state:
    | "proposed"
    | "source_selected"
    | "candidate_accepted"
    | "mutual_accepted"
    | "source_skipped"
    | "candidate_rejected"
    | "source_declined"
    | "admin_canceled";
  contact_exchange_status: "none" | "awaiting_applicant_payment" | "payment_pending_admin" | "approved" | "canceled";
};

const PRODUCT_CONFIG: Record<ProductType, { amount: number; orderName: string }> = {
  apply_credits: {
    amount: 5000,
    orderName: "지원권 5장",
  },
  paid_card: {
    amount: 10000,
    orderName: "즉시 공개",
  },
  more_view: {
    amount: 5000,
    orderName: "이상형 더보기",
  },
  city_view: {
    amount: 5000,
    orderName: "가까운 후보 30명 보기",
  },
  one_on_one_contact_exchange: {
    amount: ONE_ON_ONE_CONTACT_PRICE_KRW,
    orderName: "1:1 번호 교환",
  },
  one_on_one_priority_24h: {
    amount: 10000,
    orderName: "1:1 우선 추천권",
  },
  one_on_one_plus_30d: {
    amount: ONE_ON_ONE_PLUS_PRICE_KRW,
    orderName: "1:1 매칭 플러스 30일",
  },
  one_on_one_plus_7d: {
    amount: ONE_ON_ONE_PLUS_7D_PRICE_KRW,
    orderName: "1:1 매칭 플러스 7일",
  },
  swipe_premium_30d: {
    amount: SWIPE_PREMIUM_PRICE_KRW,
    orderName: "빠른매칭 플러스",
  },
  dating_all_pass_30d: {
    amount: DATING_ALL_PASS_PRICE_KRW,
    orderName: "1:1 + 빠른매칭 올패스 30일",
  },
  love_fortune_detail: {
    amount: 9900,
    orderName: "연애운 상세 분석",
  },
};

const OPEN_CARD_REOPEN_AMOUNT_KRW = 5000;
const PAYMENT_CARD_UNAVAILABLE_MESSAGE = "현재 국민/우리/현대 카드는 결제가 되지 않습니다. 다른 카드나 다른 결제수단으로 다시 시도해 주세요.";

function json(status: number, payload: Record<string, unknown>) {
  return NextResponse.json(payload, { status });
}

function getBaseUrl(req: Request) {
  return process.env.NEXT_PUBLIC_SITE_URL?.trim() || new URL(req.url).origin;
}

function parseProductType(raw: unknown): ProductType | "" {
  if (
    raw === "apply_credits" ||
    raw === "paid_card" ||
    raw === "more_view" ||
    raw === "city_view" ||
    raw === "one_on_one_contact_exchange" ||
    raw === "one_on_one_plus_7d" ||
    raw === "one_on_one_plus_30d" ||
    raw === "swipe_premium_30d" ||
    raw === "dating_all_pass_30d" ||
    raw === "love_fortune_detail"
  ) {
    return raw;
  }
  return "";
}

function cleanText(value: unknown, maxLength: number) {
  return String(value ?? "").trim().slice(0, maxLength);
}

function normalizeLoveFortuneInput(body: CreateBody) {
  const birthDate = cleanText(body.birthDate, 20);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) {
    return { ok: false as const, message: "생년월일을 먼저 입력해 주세요." };
  }

  const calendarType = cleanText(body.calendarType, 20);
  const gender = cleanText(body.gender, 20);
  const birthTimeCertainty = cleanText(body.birthTimeCertainty, 20);
  const partnerBirthDate = cleanText(body.partnerBirthDate, 20);

  return {
    ok: true as const,
    birthDate,
    birthTime: cleanText(body.birthTime, 30) || "unknown",
    birthTimeCertainty:
      birthTimeCertainty === "exact" || birthTimeCertainty === "about" || birthTimeCertainty === "unknown"
        ? birthTimeCertainty
        : "unknown",
    birthPlace: cleanText(body.birthPlace, 80),
    calendarType: calendarType === "lunar" || calendarType === "lunar_leap" ? calendarType : "solar",
    gender: gender === "female" || gender === "male" ? gender : "other",
    loveState: cleanText(body.loveState, 60),
    relationshipGoal: cleanText(body.relationshipGoal, 80),
    meetingPreference: cleanText(body.meetingPreference, 80),
    focus: cleanText(body.focus, 60),
    concern: cleanText(body.concern, 700),
    partnerBirthDate: /^\d{4}-\d{2}-\d{2}$/.test(partnerBirthDate) ? partnerBirthDate : null,
    partnerBirthTime: cleanText(body.partnerBirthTime, 30) || null,
    partnerRelation: cleanText(body.partnerRelation, 60),
  };
}

async function cancelReadyOrders(admin: ReturnType<typeof createAdminClient>, orderIds: string[], contactMatchId?: string, endedClaim?: string) {
  if (orderIds.length === 0) return true;

  const retire = admin
    .from("toss_test_payment_orders")
    .update({
      status: "canceled",
      updated_at: new Date().toISOString(),
    })
    .in("id", orderIds)
    // Discount retries retain one authoritative order until the provider confirms expiry.
    .is("product_meta->>profileAllPassOfferKey", null)
    .eq("status", "ready");

  if (contactMatchId) {
    // A confirm can win after the duplicate lookup. Do not issue a replacement
    // unless *every* previous checkout was still unclaimed when retired.
    const guarded = endedClaim ? retire.eq("product_meta->>contactConfirmStartedAt", endedClaim)
      : retire.is("product_meta->>contactConfirmStartedAt", null);
    const result = await guarded.eq("product_type", "one_on_one_contact_exchange")
      .eq("product_ref_id", contactMatchId)
      .is("payment_key", null).is("approved_at", null).is("canceled_at", null).select("id");
    if (result.error) throw result.error;
    return result.data?.length === orderIds.length;
  }

  const res = await retire;
  if (res.error) {
    throw res.error;
  }
  return true;
}

async function recoverMoreViewAccess(
  admin: ReturnType<typeof createAdminClient>,
  userId: string,
  sex: "male" | "female",
  tossOrderId: string
) {
  const pendingRes = await admin
    .from("dating_more_view_requests")
    .select("id")
    .eq("user_id", userId)
    .eq("sex", sex)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (pendingRes.error) {
    throw pendingRes.error;
  }

  if (pendingRes.data?.id) {
    await approveMoreViewRequest(admin, {
      requestId: pendingRes.data.id,
      reviewedByUserId: null,
      note: `toss payment ${tossOrderId} | auto-recovered`,
      accessHours: 3,
      bonusCredits: 1,
    });
    return;
  }

  await grantMoreViewAccess(admin, {
    userId,
    sex,
    accessHours: 3,
    note: `toss payment ${tossOrderId} | auto-recovered`,
    bonusCredits: 1,
  });
}

export async function POST(req: Request) {
  const requestId = crypto.randomUUID();
  const originResponse = ensureAllowedMutationOrigin(req);
  if (originResponse) return originResponse;

  try {
    const { user, authMode } = await getRequestAuthContext(req);
    if (!user) {
      return json(401, {
        ok: false,
        code: "UNAUTHORIZED",
        requestId,
        message: "로그인이 필요합니다.",
      });
    }

    if (!isTossConfigured()) {
      const missingKeys = getMissingTossConfigKeys();
      return json(503, {
        ok: false,
        code: "TOSS_NOT_CONFIGURED",
        requestId,
        message:
          missingKeys.length > 0
            ? `토스 결제 설정이 비어 있습니다: ${missingKeys.join(", ")}`
            : "결제 설정이 아직 완료되지 않았습니다.",
      });
    }

    const body = ((await req.json().catch(() => null)) ?? {}) as CreateBody;
    if (body.productType === "dating_love_pass_30d") {
      try {
        const admin = createAdminClient();
        const checkout = await createLovePassCheckout(admin, user, getBaseUrl(req), body.resumedFromOrderId);
        if ("orderId" in checkout && checkout.reusedOrder === false && body.resumedFromOrderId === undefined) {
          queueAdKekeOutcome(req, admin, user.id, authMode, "checkout", checkout.orderId);
        }
        return json(200, { ...checkout, requestId });
      } catch (error) {
        if (error instanceof LovePassCheckoutError) return json(error.status, { ok: false, code: error.code, requestId, message: error.message });
        throw error;
      }
    }
    const productType = parseProductType(body.productType);

    if (!productType) {
      return json(400, {
        ok: false,
        code: "VALIDATION_ERROR",
        requestId,
        message: "productType이 필요합니다.",
      });
    }

    if (productType === "love_fortune_detail" && !isAllowedAdminUser(user.id, user.email)) {
      return json(403, {
        ok: false,
        code: "LOVE_FORTUNE_ADMIN_ONLY",
        requestId,
        message: "연애운 상세 분석은 현재 관리자 테스트 중입니다.",
      });
    }

    if (productType === "more_view" && false) {
      return json(403, {
        ok: false,
        code: "FORBIDDEN",
        requestId,
        message: "현재는 운영 테스트 계정에서만 이용할 수 있습니다.",
      });
    }

    const config = PRODUCT_CONFIG[productType];
    let paymentAmount = config.amount;
    let orderNameOverride: string | null = null;
    const admin = createAdminClient();
    let payerContact;
    try { payerContact = body.payerContact == null ? null : parsePayerContact(body.payerContact); }
    catch (error) { return json(400, { ok: false, message: error instanceof Error ? error.message : "연락처를 확인해 주세요." }); }
    if (payerContact) {
      if (productType !== "one_on_one_contact_exchange" || !privateContactEnabled()) {
        return json(409, { ok: false, message: "인스타 연락처 선택은 아직 준비 중이에요." });
      }
      // Never reuse a phone-only quote or silently replace a stored choice.
      if (body.recoveryOrderId !== undefined || body.contactIntroOfferId !== undefined) {
        return json(409, { ok: false, message: "기존 주문은 공개수단을 바꿀 수 없어요. 매칭 화면에서 다시 확인해 주세요." });
      }
    }
    if (body.recoveryOrderId !== undefined) {
      const recoveryOrderId = normalizeFailureOrderId(body.recoveryOrderId);
      if (productType !== "one_on_one_contact_exchange" || !recoveryOrderId) {
        return json(400, { ok: false, code: "INVALID_RECOVERY", message: "다시 시도할 주문을 확인해 주세요." });
      }
      const recovery = await getContactPaymentRecovery(admin, user.id, recoveryOrderId);
      if (!recovery || recovery.view.matchId !== body.matchId || recovery.view.state !== "retry") {
        return json(409, { ok: false, code: "RECOVERY_NOT_READY", message: "결제 또는 매칭 상태가 변경되었어요. 결제 내역과 내 매칭을 확인해 주세요." });
      }
      if (recovery.view.payerContact) {
        // Resume only the same private order. An expired attempt or a newly
        // granted free benefit must never fall through to phone disclosure.
        const included = (await getActiveOneOnOnePlus(admin, user.id))?.contact_exchange_included;
        if (!recovery.checkoutUrl || included) return json(409, { ok: false, code: "PRIVATE_CONTACT_RESELECT",
          message: "매칭 화면에서 공개할 연락처를 다시 선택해 주세요. 인스타 선택을 번호 공개로 자동 변경하지 않아요." });
        try { await preflightPrivateContact(admin, recovery.view.matchId, user.id, recovery.view.payerContact.instagram); }
        catch { return json(409, { ok: false, code: "PRIVATE_CONTACT_UNAVAILABLE", message: "공개 설정을 확인하지 못했어요. 결제하지 말고 잠시 후 다시 확인해 주세요." }); }
        return json(200, { ok: true, checkoutUrl: recovery.checkoutUrl, amount: recovery.view.amount, reusedOrder: true });
      }
      if (recovery.checkoutUrl) {
        // A benefit may have been granted after the failed attempt. Keep the
        // existing free-fulfillment path instead of reopening a paid checkout.
        const recoveryPlus = await getActiveOneOnOnePlus(admin, user.id);
        if (!recoveryPlus?.contact_exchange_included) {
          return json(200, { ok: true, checkoutUrl: recovery.checkoutUrl, amount: recovery.view.amount, reusedOrder: true });
        }
      }
    }
    if (body.contactIntroOfferId !== undefined && productType !== "one_on_one_contact_exchange") {
      return json(400, { ok: false, code: "INVALID_OFFER_PRODUCT", message: "연락처 교환 할인 상품을 확인해 주세요." });
    }
    if (productType === "one_on_one_contact_exchange" && isContactIntroId(body.matchId)) {
      const offer = await readContactIntroOffer(admin, user.id, body.matchId, true);
      const includedContact = offer ? (await getActiveOneOnOnePlus(admin, user.id))?.contact_exchange_included === true : false;
      if (!includedContact && body.contactIntroOfferId !== undefined && (!offer || body.contactIntroOfferId !== offer.offerId || (!offer.active && !offer.hasOrder))) {
        throw new ContactIntroError("CONTACT_INTRO_UNAVAILABLE", "할인 기간 또는 매칭 상태가 변경됐어요. 새로고침 후 확인해 주세요.");
      }
      // Before the generic recovery/cancel-ready path: pilot orders are immutable
      // and serialized per pair. Expired existing orders retain their own price.
      if (!includedContact && offer && (offer.active || offer.hasOrder)) {
        if (payerContact) return json(409, { ok: false, message: "기존 할인 주문은 번호 교환 방식으로만 이용할 수 있어요." });
        return json(200, await createContactIntroCheckout(admin, user, offer, getBaseUrl(req)));
      }
    } else if (body.contactIntroOfferId !== undefined) {
      return json(400, { ok: false, code: "INVALID_OFFER_MATCH", message: "매칭 정보를 확인해 주세요." });
    }
    if (body.allPassOfferId !== undefined) {
      if (productType !== "dating_all_pass_30d") return json(400, { ok: false, code: "INVALID_OFFER_PRODUCT", message: "올패스 할인 상품을 확인해 주세요." });
      return json(200, await createAllPassProfileOfferCheckout(admin, user, body.allPassOfferId, getBaseUrl(req)));
    }
    if (productType === "dating_all_pass_30d") {
      const offer = await readAllPassProfileOffer(admin, user.id);
      if (offer?.state === "active") return json(200, await createAllPassProfileOfferCheckout(admin, user, offer.offerId, getBaseUrl(req)));
    }
    let productRefId: string | null = null;
    let productMeta: Record<string, unknown> = {};

    if (productType === "apply_credits") {
      const applyOrderRes = await admin
        .from("apply_credit_orders")
        .insert({
          user_id: user.id,
          pack_size: 5,
          amount: config.amount,
          status: "pending",
          memo: "toss payment",
        })
        .select("id")
        .single();

      if (applyOrderRes.error || !applyOrderRes.data?.id) {
        console.error("[toss-create] apply credit order insert failed", applyOrderRes.error);
        return json(500, {
          ok: false,
          code: "CREATE_ORDER_FAILED",
          requestId,
          message: "지원권 주문을 생성하지 못했습니다.",
        });
      }

      productRefId = applyOrderRes.data.id;

      const readyOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id")
        .eq("product_type", "apply_credits")
        .eq("user_id", user.id)
        .eq("status", "ready")
        .limit(20);

      if (readyOrderRes.error) {
        console.error("[toss-create] apply credit ready order lookup failed", readyOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      await cancelReadyOrders(
        admin,
        (readyOrderRes.data ?? []).map((row) => row.id)
      );
    }

    if (productType === "more_view") {
      const sex = normalizeCardSex(body.sex);
      if (!sex) {
        return json(400, {
          ok: false,
          code: "VALIDATION_ERROR",
          requestId,
          message: "성별 값이 올바르지 않습니다.",
        });
      }

      productMeta = { sex };

      const activeRes = await admin
        .from("dating_more_view_requests")
        .select("id,access_expires_at")
        .eq("user_id", user.id)
        .eq("sex", sex)
        .eq("status", "approved")
        .order("reviewed_at", { ascending: false, nullsFirst: false })
        .order("created_at", { ascending: false })
        .limit(10);

      if (activeRes.error) {
        console.error("[toss-create] more view active lookup failed", activeRes.error);
        return json(500, {
          ok: false,
          code: "MORE_VIEW_LOOKUP_FAILED",
          requestId,
          message: "이상형 더보기 이용 상태를 확인하지 못했습니다.",
        });
      }

      if (Array.isArray(activeRes.data)) {
        const hasActiveGrant = activeRes.data.some((row) => {
          const expiresAt = row.access_expires_at ? new Date(row.access_expires_at).getTime() : Number.NaN;
          return Number.isFinite(expiresAt) && expiresAt > Date.now();
        });

        if (hasActiveGrant) {
          return json(409, {
            ok: false,
            code: "ALREADY_APPROVED",
            requestId,
            message: "이미 이용 가능한 이상형 더보기 권한이 있습니다.",
          });
        }
      }

      const duplicateOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id,status,created_at")
        .eq("product_type", "more_view")
        .eq("user_id", user.id)
        .contains("product_meta", { sex })
        .in("status", ["ready", "paid"])
        .order("created_at", { ascending: false })
        .limit(5);

      if (duplicateOrderRes.error) {
        console.error("[toss-create] more view duplicate order lookup failed", duplicateOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      const duplicateOrders = duplicateOrderRes.data ?? [];
      const latestPaidOrder = duplicateOrders.find((row) => row.status === "paid");
      if (latestPaidOrder) {
        try {
          await recoverMoreViewAccess(admin, user.id, sex, latestPaidOrder.id);
        } catch (recoveryError) {
          console.error("[toss-create] more view recovery failed", recoveryError);
          return json(409, {
            ok: false,
            code: "ALREADY_PAID",
            requestId,
            message: "이미 결제가 완료된 이상형 더보기입니다. 결제 내역 복구를 다시 시도해주세요.",
          });
        }

        return json(200, {
          ok: true,
          recovered: true,
          code: "ALREADY_PAID_RECOVERED",
          requestId,
          message: "이전 결제를 확인해 이상형 더보기 권한을 바로 복구했습니다.",
        });
      }

      await cancelReadyOrders(
        admin,
        duplicateOrders.filter((row) => row.status === "ready").map((row) => row.id)
      );
    }

    if (productType === "city_view") {
      const province = typeof body.province === "string" ? body.province.trim() : "";
      if (!province) {
        return json(400, {
          ok: false,
          code: "VALIDATION_ERROR",
          requestId,
          message: "지역 정보가 필요합니다.",
        });
      }

      const targetSex = await getCityViewTargetSex(admin, user.id, body.targetSex);
      if (!targetSex) {
        return json(400, {
          ok: false,
          code: "TARGET_SEX_REQUIRED",
          requestId,
          message: "열람할 성별을 먼저 선택해 주세요.",
        });
      }

      const duplicateOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id,status,created_at")
        .eq("product_type", "city_view")
        .eq("user_id", user.id)
        .contains("product_meta", { province, targetSex })
        .in("status", ["ready", "paid"])
        .order("created_at", { ascending: false })
        .limit(5);

      if (duplicateOrderRes.error) {
        console.error("[toss-create] city view duplicate order lookup failed", duplicateOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      const duplicateOrders = duplicateOrderRes.data ?? [];

      // Both first and additional orders must still have new cards at checkout.
      if ((body.requireNewCandidates === true || body.targetSex != null) && normalizeDatingCityViewSex(body.targetSex) !== targetSex) {
        return json(409, { ok: false, code: "TARGET_SEX_CHANGED", requestId, message: "프로필의 성별 정보가 변경되었습니다. 새로고침 후 후보를 다시 확인해주세요." });
      }
      const preview = await getCityViewPurchasePreview(admin, user.id, province, targetSex);
      if (!Number.isSafeInteger(preview.newCount) || preview.newCount <= 0) {
        return json(409, { ok: false, code: "NO_NEW_CANDIDATES", requestId, message: "현재 새로 열람할 후보가 없습니다. 나중에 다시 확인해주세요." });
      }
      if ((body.expectedNewCount !== undefined && body.expectedNewCount !== preview.newCount) ||
          (body.expectedLocalCount !== undefined && body.expectedLocalCount !== preview.localCount)) {
        return json(409, { ok: false, code: "CITY_PREVIEW_CHANGED", requestId, message: "열람 가능한 카드 수가 바뀌었어요. 다시 확인해 주세요." });
      }

      const readyOrderIds = duplicateOrders.filter((row) => row.status === "ready").map((row) => row.id);
      await cancelReadyOrders(admin, readyOrderIds);

      productRefId = user.id;
      productMeta = { province, targetSex };
    }

    if (productType === "one_on_one_contact_exchange") {
      const matchId = typeof body.matchId === "string" ? body.matchId.trim() : "";
      if (!matchId) {
        return json(400, {
          ok: false,
          code: "VALIDATION_ERROR",
          requestId,
          message: "matchId가 필요합니다.",
        });
      }

      const matchRes = await admin
        .from("dating_1on1_match_proposals")
        .select("id,source_card_id,candidate_card_id,source_user_id,candidate_user_id,state,contact_exchange_status")
        .eq("id", matchId)
        .maybeSingle();

      if (matchRes.error) {
        console.error("[toss-create] 1on1 match lookup failed", matchRes.error);
        return json(500, {
          ok: false,
          code: "MATCH_LOOKUP_FAILED",
          requestId,
          message: "1:1 매칭 정보를 불러오지 못했습니다.",
        });
      }

      const match = matchRes.data as OneOnOneMatchRow | null;
      if (!match) {
        return json(404, {
          ok: false,
          code: "MATCH_NOT_FOUND",
          requestId,
          message: "1:1 매칭을 찾지 못했습니다.",
        });
      }

      const isParticipant = match.source_user_id === user.id || match.candidate_user_id === user.id;
      if (!isParticipant) {
        return json(403, {
          ok: false,
          code: "FORBIDDEN",
          requestId,
          message: "쌍방 수락된 당사자만 번호 교환 결제를 진행할 수 있습니다.",
        });
      }

      if (!["mutual_accepted", "candidate_accepted"].includes(match.state)) {
        return json(409, {
          ok: false,
          code: "MATCH_NOT_READY",
          requestId,
          message: "쌍방 수락이 완료된 매칭만 번호 교환 결제를 진행할 수 있습니다.",
        });
      }

      if (match.contact_exchange_status === "approved") {
        return json(409, {
          ok: false,
          code: "ALREADY_APPROVED",
          requestId,
          message: "이미 번호 교환이 완료된 매칭입니다.",
        });
      }

      if (match.contact_exchange_status === "canceled") {
        return json(409, {
          ok: false,
          code: "MATCH_CANCELED",
          requestId,
          message: "취소된 매칭은 번호 교환 결제를 진행할 수 없습니다.",
        });
      }

      if (!["none", "awaiting_applicant_payment"].includes(match.contact_exchange_status)) {
        return json(409, { ok: false, code: "CONTACT_CHECKOUT_CHANGED", requestId, message: "교환 내역을 확인해 주세요. 추가 결제는 하지 마세요." });
      }
      if (!await isOneOnOnePairAgeEligible(admin, match)) {
        return json(409, { ok: false, code: "DATING_AGE_INELIGIBLE", requestId, message: DATING_AGE_INELIGIBLE_MESSAGE });
      }
      const activePlus = await getActiveOneOnOnePlus(admin, user.id);
      if (activePlus?.contact_exchange_included) {
        if (payerContact) return json(409, { ok: false, message: "기존 플러스 무료 교환은 번호 교환 방식으로 제공돼요." });
        const fulfilled = await grantOneOnOneContactExchange(admin, {
          matchId,
          userId: user.id,
          note: `1:1 matching Plus until ${activePlus.expires_at}`,
        });
        return json(200, {
          ok: true,
          fulfilledWithoutPayment: true,
          coveredByPlus: true,
          paymentRequired: false,
          item: fulfilled,
          message: "1:1 매칭 플러스로 번호교환이 완료되었습니다.",
        });
      }

      const duplicateOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id,status,created_at,amount,product_meta,toss_order_id")
        .eq("product_type", "one_on_one_contact_exchange")
        .eq("product_ref_id", matchId)
        .in("status", ["ready", "paid"])
        .order("created_at", { ascending: false })
        .limit(9);

      if (duplicateOrderRes.error) {
        console.error("[toss-create] 1on1 duplicate order lookup failed", duplicateOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      const duplicateOrders = duplicateOrderRes.data ?? [];
      // A missing/temporarily unavailable pilot RPC must not let the generic
      // flow cancel a discounted order and silently replace it at full price.
      if (duplicateOrders.some(row => Number(row.amount) === 15000)) {
        throw new ContactIntroError("CONTACT_INTRO_PAYMENT_CHECK", "기존 할인 주문을 확인해야 해요. 추가 결제하지 말고 잠시 후 다시 확인해 주세요.");
      }
      const hasPaidOrder = duplicateOrders.some((row) => row.status === "paid");
      if (hasPaidOrder) {
        return json(409, {
          ok: false,
          code: "ALREADY_PAID",
          requestId,
          message: "이미 결제가 완료된 번호 교환입니다. 마이페이지를 다시 확인해주세요.",
        });
      }

      const checkoutPending = () => json(409, { ok: false, code: "CONTACT_CONFIRM_PENDING", requestId,
        message: "기존 결제 결과를 확인 중이에요. 다시 결제하지 말고 마이페이지에서 내역을 확인해 주세요." });
      if (duplicateOrders.length > 8) return checkoutPending();
      const claimed = duplicateOrders.find(row => row.product_meta?.contactConfirmStartedAt != null);
      const endedClaim = claimed?.product_meta?.contactConfirmStartedAt;
      if (claimed && (duplicateOrders.length !== 1 || typeof endedClaim !== "string" || !endedClaim ||
        !await contactConfirmationEnded(claimed.toss_order_id, claimed.amount))) return checkoutPending();

      if (payerContact) {
        try { await preflightPrivateContact(admin, matchId, user.id, payerContact.instagram); }
        catch { return json(409, { ok: false, code: "PRIVATE_CONTACT_UNAVAILABLE", message: "인스타 공개 설정이나 매칭 상태를 확인하지 못했어요. 결제는 진행하지 않았어요. 잠시 후 다시 확인해 주세요." }); }
      }
      const readyOrderIds = duplicateOrders.filter((row) => row.status === "ready").map((row) => row.id);
      if (readyOrderIds.length && !await cancelReadyOrders(admin, readyOrderIds, matchId, endedClaim)) return checkoutPending();

      productRefId = matchId;
      productMeta = { matchId, ...(payerContact ? { payerContact } : {}) };
      if (payerContact) orderNameOverride = "1:1 연락처 교환 · 내 인스타 공개";
    }

    if (productType === "swipe_premium_30d") {
      try {
        if (await getLovePassSwipeStatus(admin, user.id)) {
          return json(409, {
            ok: false,
            code: "SWIPE_ALREADY_INCLUDED_IN_LOVE_PASS",
            requestId,
            message: "이용 중인 연애 패스에 빠른매칭 혜택이 포함돼 있어요. 따로 결제하지 않아도 돼요.",
          });
        }
      } catch (error) {
        console.error("[toss-create] Love Pass swipe status check failed", error);
        return json(503, { ok: false, code: "SWIPE_BENEFIT_CHECK_FAILED", requestId, message: "이용 중인 혜택을 확인하지 못했어요. 잠시 후 다시 시도해 주세요." });
      }
      const myCard = await getLatestSwipeCardForUser(admin, user.id);
      if (!myCard) {
        return json(403, {
          ok: false,
          code: "SWIPE_CARD_REQUIRED",
          requestId,
          message: "빠른매칭 카드를 등록한 사용자만 빠른매칭 플러스를 이용할 수 있습니다.",
        });
      }

      const limitInfo = await getSwipeLimitInfo(admin, user.id);

      const duplicateOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id,status,created_at")
        .in("product_type", ["swipe_premium_30d", "dating_all_pass_30d"])
        .eq("user_id", user.id)
        .eq("status", "ready")
        .order("created_at", { ascending: false })
        .limit(5);

      if (duplicateOrderRes.error) {
        console.error("[toss-create] swipe premium duplicate order lookup failed", duplicateOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      const duplicateOrders = duplicateOrderRes.data ?? [];
      const readyOrderIds = duplicateOrders.filter((row) => row.status === "ready").map((row) => row.id);
      await cancelReadyOrders(admin, readyOrderIds);

      productRefId = user.id;
      productMeta = {
        source: "quick_match",
        dailyLimit: limitInfo.premiumLimit ?? SWIPE_PREMIUM_DAILY_LIMIT,
        durationDays: limitInfo.premiumDurationDays ?? SWIPE_PREMIUM_DURATION_DAYS,
      };
    }

    if (
      productType === "one_on_one_plus_7d" ||
      productType === "one_on_one_plus_30d" ||
      productType === "dating_all_pass_30d"
    ) {
      try {
        await assertOneOnOnePlusSchemaReady(admin);
      } catch (error) {
        return json(503, {
          ok: false,
          code: "PAYMENT_SCHEMA_OUTDATED",
          requestId,
          message: error instanceof Error ? error.message : "1:1 매칭 플러스 설정을 확인하지 못했습니다.",
        });
      }
      const activePlus = await getActiveOneOnOnePlus(admin, user.id);
      if (activePlus && productType !== "dating_all_pass_30d") {
        return json(409, {
          ok: false,
          code: "ONE_ON_ONE_PLUS_ALREADY_ACTIVE",
          requestId,
          message: "현재 이용 중인 플러스가 만료된 후 새 상품을 구매할 수 있습니다.",
        });
      }
      const cardId = typeof body.cardId === "string" ? body.cardId.trim() : "";
      let cardQuery = admin
        .from("dating_1on1_cards")
        .select("id,user_id,status,created_at")
        .eq("user_id", user.id)
        .in("status", ["submitted", "reviewing", "approved"])
        .order("created_at", { ascending: false })
        .limit(1);

      if (cardId) {
        cardQuery = admin
          .from("dating_1on1_cards")
          .select("id,user_id,status,created_at")
          .eq("id", cardId)
          .eq("user_id", user.id)
          .in("status", ["submitted", "reviewing", "approved"])
          .limit(1);
      }

      const cardRes = await cardQuery.maybeSingle();
      if (cardRes.error) {
        console.error("[toss-create] 1on1 plus card lookup failed", cardRes.error);
        return json(500, {
          ok: false,
          code: "ONE_ON_ONE_PLUS_LOOKUP_FAILED",
          requestId,
          message: "1:1 매칭 플러스 이용 상태를 확인하지 못했습니다.",
        });
      }
      if (!cardRes.data?.id) {
        return json(403, {
          ok: false,
          code: "ONE_ON_ONE_CARD_REQUIRED",
          requestId,
          message: "활성화된 1:1 소개팅 카드가 있어야 이용할 수 있습니다.",
        });
      }

      if (productType === "dating_all_pass_30d") {
        const swipeCard = await getLatestSwipeCardForUser(admin, user.id);
        if (!swipeCard) {
          return json(403, {
            ok: false,
            code: "SWIPE_CARD_REQUIRED",
            requestId,
            message: "올패스는 1:1 프로필과 빠른매칭 카드가 모두 등록되어 있어야 이용할 수 있습니다.",
          });
        }
      }

      const overlappingReadyProductTypes =
        productType === "dating_all_pass_30d"
          ? ["one_on_one_plus_7d", "one_on_one_plus_30d", "swipe_premium_30d", "dating_all_pass_30d"]
          : ["one_on_one_plus_7d", "one_on_one_plus_30d", "dating_all_pass_30d"];
      const duplicateOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id,status,created_at")
        .in("product_type", overlappingReadyProductTypes)
        .eq("user_id", user.id)
        .eq("status", "ready")
        .order("created_at", { ascending: false })
        .limit(5);

      if (duplicateOrderRes.error) {
        console.error("[toss-create] 1on1 plus duplicate order lookup failed", duplicateOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      const duplicateOrders = duplicateOrderRes.data ?? [];
      await cancelReadyOrders(
        admin,
        duplicateOrders.map((row) => row.id)
      );

      productRefId = cardRes.data.id;
      const durationDays =
        productType === "one_on_one_plus_7d"
          ? ONE_ON_ONE_PLUS_7D_DURATION_DAYS
          : productType === "dating_all_pass_30d"
            ? DATING_ALL_PASS_DURATION_DAYS
            : ONE_ON_ONE_PLUS_DURATION_DAYS;
      productMeta = {
        cardId: cardRes.data.id,
        durationDays,
        planVersion: 2,
        contactExchangeIncluded: false,
        ...(productType === "dating_all_pass_30d"
          ? {
              includesOneOnOnePlus: true,
              includesSwipePremium: true,
              swipeDurationDays: SWIPE_PREMIUM_DURATION_DAYS,
              swipeDailyLimit: SWIPE_PREMIUM_DAILY_LIMIT,
              swipePremiumAmount: SWIPE_PREMIUM_PRICE_KRW,
            }
          : {}),
      };
    }

    if (productType === "paid_card") {
      const openCardId = typeof body.openCardId === "string" ? body.openCardId.trim() : "";
      if (openCardId) {
        const cardRes = await admin
          .from("dating_cards")
          .select("id,owner_user_id,sex,status,display_nickname,published_at,expires_at,auto_requeue_count")
          .eq("id", openCardId)
          .eq("owner_user_id", user.id)
          .maybeSingle();

        if (cardRes.error) {
          console.error("[toss-create] open card reopen lookup failed", cardRes.error);
          return json(500, {
            ok: false,
            code: "OPEN_CARD_LOOKUP_FAILED",
            requestId,
            message: "오픈카드 재노출 상태를 확인하지 못했습니다.",
          });
        }
        if (!cardRes.data) {
          return json(404, {
            ok: false,
            code: "OPEN_CARD_NOT_FOUND",
            requestId,
            message: "재노출할 오픈카드를 찾지 못했습니다.",
          });
        }
        if (!["pending", "hidden", "expired"].includes(String(cardRes.data.status ?? ""))) {
          return json(409, {
            ok: false,
            code: "OPEN_CARD_REOPEN_NOT_AVAILABLE",
            requestId,
            message: "현재 재노출할 수 없는 오픈카드입니다.",
          });
        }
        const wasPublished =
          Boolean(cardRes.data.published_at) ||
          Boolean(cardRes.data.expires_at) ||
          Number(cardRes.data.auto_requeue_count ?? 0) > 0;
        if (!wasPublished) {
          return json(409, {
            ok: false,
            code: "OPEN_CARD_NOT_PREVIOUSLY_PUBLIC",
            requestId,
            message: "공개된 이력이 있는 오픈카드만 다시 노출할 수 있습니다.",
          });
        }

        const activeCardRes = await admin
          .from("dating_cards")
          .select("id,status")
          .eq("owner_user_id", user.id)
          .in("status", ["pending", "public"]);
        if (activeCardRes.error) {
          console.error("[toss-create] open card active lookup failed", activeCardRes.error);
          return json(500, {
            ok: false,
            code: "OPEN_CARD_ACTIVE_LOOKUP_FAILED",
            requestId,
            message: "현재 오픈카드 상태를 확인하지 못했습니다.",
          });
        }
        const activeOtherCard = (activeCardRes.data ?? []).find((row) => row.id !== openCardId);
        if (activeOtherCard) {
          return json(409, {
            ok: false,
            code: "ACTIVE_OPEN_CARD_EXISTS",
            requestId,
            message: "이미 대기중이거나 공개중인 다른 오픈카드가 있습니다.",
          });
        }

        const appCountRes = await admin
          .from("dating_card_applications")
          .select("id", { count: "exact", head: true })
          .eq("card_id", openCardId)
          .neq("status", "canceled");
        if (appCountRes.error) {
          console.error("[toss-create] open card reopen app count failed", appCountRes.error);
          return json(500, {
            ok: false,
            code: "OPEN_CARD_APPLICATION_COUNT_FAILED",
            requestId,
            message: "지원 수를 확인하지 못했습니다.",
          });
        }
        const applicantCount = Number(appCountRes.count ?? 0);
        const duplicateOrderRes = await admin
          .from("toss_test_payment_orders")
          .select("id,status,created_at")
          .eq("product_type", "paid_card")
          .eq("product_ref_id", openCardId)
          .contains("product_meta", { source: "open_card_reopen" })
          .eq("status", "ready")
          .order("created_at", { ascending: false })
          .limit(5);
        if (duplicateOrderRes.error) {
          console.error("[toss-create] open card reopen duplicate order lookup failed", duplicateOrderRes.error);
          return json(500, {
            ok: false,
            code: "ORDER_LOOKUP_FAILED",
            requestId,
            message: "기존 결제 진행 상태를 확인하지 못했습니다.",
          });
        }
        const duplicateOrders = duplicateOrderRes.data ?? [];
        await cancelReadyOrders(
          admin,
          duplicateOrders.map((row) => row.id)
        );

        productRefId = openCardId;
        paymentAmount = OPEN_CARD_REOPEN_AMOUNT_KRW;
        orderNameOverride = "오픈카드 다시 노출";
        productMeta = {
          source: "open_card_reopen",
          openCardId,
          applicantCount,
          durationHours: OPEN_CARD_EXPIRE_HOURS,
        };
      } else {
      const paidCardId = typeof body.paidCardId === "string" ? body.paidCardId.trim() : "";
      if (!paidCardId) {
        return json(400, {
          ok: false,
          code: "VALIDATION_ERROR",
          requestId,
          message: "paidCardId가 필요합니다.",
        });
      }

      const paidCardRes = await admin
        .from("dating_paid_cards")
        .select("id,user_id,status,display_mode,photo_paths")
        .eq("id", paidCardId)
        .eq("user_id", user.id)
        .maybeSingle();

      if (paidCardRes.error) {
        console.error("[toss-create] paid card lookup failed", paidCardRes.error);
        return json(500, {
          ok: false,
          code: "PAID_CARD_LOOKUP_FAILED",
          requestId,
          message: "대기 없이 등록 신청 정보를 확인하지 못했습니다.",
        });
      }

      if (!paidCardRes.data) {
        return json(404, {
          ok: false,
          code: "PAID_CARD_NOT_FOUND",
          requestId,
          message: "결제할 대기 없이 등록 신청을 찾지 못했습니다.",
        });
      }

      if (paidCardRes.data.status === "approved") {
        return json(409, {
          ok: false,
          code: "ALREADY_APPROVED",
          requestId,
          message: "이미 결제가 반영된 대기 없이 등록입니다.",
        });
      }

      if (paidCardRes.data.status !== "pending") {
        return json(409, {
          ok: false,
          code: "PAID_CARD_NOT_PENDING",
          requestId,
          message: "대기중 신청만 결제를 진행할 수 있습니다.",
        });
      }

      const paidCardPhotoPaths = Array.isArray(paidCardRes.data.photo_paths)
        ? paidCardRes.data.photo_paths.filter((path): path is string => typeof path === "string" && path.trim().length > 0)
        : [];
      if (paidCardPhotoPaths.length !== 2 || new Set(paidCardPhotoPaths).size !== 2) {
        return json(400, {
          ok: false,
          code: "PAID_CARD_PHOTOS_REQUIRED",
          requestId,
          message: "사진 2장이 모두 등록되어야 결제를 진행할 수 있습니다.",
        });
      }

      const readyOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id")
        .eq("product_type", "paid_card")
        .eq("product_ref_id", paidCardId)
        .eq("status", "ready")
        .limit(20);

      if (readyOrderRes.error) {
        console.error("[toss-create] paid card ready order lookup failed", readyOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      await cancelReadyOrders(admin, (readyOrderRes.data ?? []).map((row) => row.id));
      productRefId = paidCardId;
      productMeta = {
        displayMode: paidCardRes.data.display_mode === "instant_public" ? "instant_public" : "priority_24h",
      };
      }
    }

    if (productType === "love_fortune_detail") {
      const input = normalizeLoveFortuneInput(body);
      if (!input.ok) {
        return json(400, {
          ok: false,
          code: "VALIDATION_ERROR",
          requestId,
          message: input.message,
        });
      }

      const readyOrderRes = await admin
        .from("toss_test_payment_orders")
        .select("id")
        .eq("product_type", "love_fortune_detail")
        .eq("user_id", user.id)
        .eq("status", "ready")
        .limit(20);

      if (readyOrderRes.error) {
        console.error("[toss-create] love fortune ready order lookup failed", readyOrderRes.error);
        return json(500, {
          ok: false,
          code: "ORDER_LOOKUP_FAILED",
          requestId,
          message: "기존 결제 진행 상태를 확인하지 못했습니다.",
        });
      }

      await cancelReadyOrders(admin, (readyOrderRes.data ?? []).map((row) => row.id));

      const readingRes = await admin
        .from("love_fortune_readings")
        .insert({
          user_id: user.id,
          status: "pending_payment",
          calendar_type: input.calendarType,
          birth_date: input.birthDate,
          birth_time: input.birthTime,
          birth_time_certainty: input.birthTimeCertainty,
          birth_place: input.birthPlace || null,
          gender: input.gender,
          love_state: input.loveState || null,
          relationship_goal: input.relationshipGoal || null,
          meeting_preference: input.meetingPreference || null,
          focus: input.focus || null,
          concern: input.concern || null,
          partner_birth_date: input.partnerBirthDate,
          partner_birth_time: input.partnerBirthTime,
          partner_relation: input.partnerRelation || null,
          amount: paymentAmount,
        })
        .select("id")
        .single();

      if (readingRes.error || !readingRes.data?.id) {
        console.error("[toss-create] love fortune reading insert failed", readingRes.error);
        return json(500, {
          ok: false,
          code: "CREATE_READING_FAILED",
          requestId,
          message: "연애운 주문 정보를 저장하지 못했습니다.",
        });
      }

      productRefId = readingRes.data.id;
      productMeta = {
        birthDate: input.birthDate,
        birthTime: input.birthTime,
        birthTimeCertainty: input.birthTimeCertainty,
        hasBirthPlace: Boolean(input.birthPlace),
        calendarType: input.calendarType,
        gender: input.gender,
        loveState: input.loveState,
        relationshipGoal: input.relationshipGoal,
        meetingPreference: input.meetingPreference,
        focus: input.focus,
        hasPartnerBirthDate: Boolean(input.partnerBirthDate),
        partnerRelation: input.partnerRelation,
      };
    }

    const offerPlacement = cleanText(body.offerPlacement, 80);
    const resumedFromOrderId = cleanText(body.resumedFromOrderId, 80);
    productMeta = {
      ...productMeta,
      ...(offerPlacement ? { offerPlacement } : {}),
      ...(resumedFromOrderId ? { resumedFromOrderId } : {}),
    };

    const tossOrderId = crypto.randomUUID().replace(/-/g, "");
    const orderName =
      productType === "more_view"
        ? `${config.orderName} (${productMeta.sex === "female" ? "여자 카드" : "남자 카드"})`
        : productType === "city_view"
          ? `${config.orderName} (${String(productMeta.province ?? "-")})`
          : orderNameOverride ?? config.orderName;

    const saveOrderRes = await admin
      .from("toss_test_payment_orders")
      .insert({
        user_id: user.id,
        product_type: productType,
        product_ref_id: productRefId,
        product_meta: productMeta,
        toss_order_id: tossOrderId,
        order_name: orderName,
        amount: paymentAmount,
        status: "ready",
      })
      .select("id")
      .single();

    if (saveOrderRes.error || !saveOrderRes.data?.id) {
      console.error("[toss-create] toss order insert failed", saveOrderRes.error);
      const dbErrorCode = String(saveOrderRes.error?.code ?? "");
      const dbErrorMessage = String(saveOrderRes.error?.message ?? "");
      const isSchemaOutdated =
        dbErrorCode === "23514" ||
        dbErrorCode === "42703" ||
        dbErrorMessage.includes("toss_test_payment_orders_product_type_check") ||
        dbErrorMessage.includes("product_meta");
      return json(500, {
        ok: false,
        code: isSchemaOutdated ? "PAYMENT_SCHEMA_OUTDATED" : "CREATE_ORDER_FAILED",
        requestId,
        message: isSchemaOutdated
          ? "결제 설정 업데이트가 아직 적용되지 않았습니다. 관리자에게 문의해주세요."
          : "결제 주문 저장에 실패했습니다.",
      });
    }

    const baseUrl = getBaseUrl(req);
    const successUrl = new URL("/payments/success", baseUrl);
    successUrl.searchParams.set("productType", productType);
    const failUrl = new URL("/payments/fail", baseUrl);
    failUrl.searchParams.set("productType", productType);
    // Toss may omit orderId when the customer closes the payment window.
    failUrl.searchParams.set("failedOrderId", tossOrderId);
    const applyReturn = productType === "apply_credits" ? normalizeDatingApplyReturn(body.returnTo) : null;
    if (applyReturn) {
      successUrl.searchParams.set("returnTo", applyReturn);
      failUrl.searchParams.set("returnTo", applyReturn);
    }
    const cityViewProvince =
      productType === "city_view" && typeof productMeta.province === "string"
        ? productMeta.province
        : null;
    if (cityViewProvince) {
      successUrl.searchParams.set("province", cityViewProvince);
      failUrl.searchParams.set("province", cityViewProvince);
    }

    const payment = await createTossPayment({
      method: "CARD",
      amount: paymentAmount,
      orderId: tossOrderId,
      orderName,
      successUrl: successUrl.toString(),
      failUrl: failUrl.toString(),
      customerEmail: user.email ?? undefined,
      customerName: "GymTools User",
      ...(productType === "apply_credits" ||
      productType === "paid_card" ||
      productType === "more_view" ||
      productType === "city_view" ||
      productType === "one_on_one_contact_exchange" ||
      productType === "one_on_one_plus_7d" ||
      productType === "one_on_one_plus_30d" ||
      productType === "swipe_premium_30d" ||
      productType === "dating_all_pass_30d" ||
      productType === "love_fortune_detail"
        ? getTossCheckoutOptions()
        : {}),
    });

    const checkoutUrl = payment.checkout?.url ?? "";
    if (!checkoutUrl) {
      return json(500, {
        ok: false,
        code: "CHECKOUT_URL_MISSING",
        requestId,
        message: "결제창 URL을 만들지 못했습니다.",
      });
    }

    if (authMode === "cookie") queueAdKekeOutcome(req, admin, user.id, authMode, "checkout", tossOrderId);
    return json(200, {
      ok: true,
      requestId,
      productType,
      orderId: tossOrderId,
      amount: paymentAmount,
      checkoutUrl,
      checkoutMode: getTossCheckoutMode(),
    });
  } catch (error) {
    if (error instanceof ContactIntroError) return json(error.status, { ok: false, code: error.code, message: error.message });
    if (error instanceof AllPassOfferError) return json(error.status, { ok: false, code: error.code, message: error.message });
    console.error("[toss-create] unhandled", error);
    return json(500, {
      ok: false,
      code: "INTERNAL_SERVER_ERROR",
      requestId,
      message: `결제를 시작하지 못했습니다. ${PAYMENT_CARD_UNAVAILABLE_MESSAGE}`,
    });
  }
}


