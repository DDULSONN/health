import { buildSignedImageUrl, extractStorageObjectPathFromBuckets } from "@/lib/images";
import {
  DATING_ONE_ON_ONE_ACTIVE_STATUSES,
  getDatingOneOnOneWriteStatus,
  getProfilePhoneVerification,
} from "@/lib/dating-1on1";
import { reconcileOneOnOnePhoneIdentity } from "@/lib/dating-1on1-identity";
import { createAdminClient } from "@/lib/supabase/server";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { getUserBanResponse } from "@/lib/user-ban-guard";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { NextResponse } from "next/server";
import { getActiveOneOnOnePlus } from "@/lib/dating-1on1-plus";
import { getDatingBirthYearErrorMessage, parseDatingBirthYear } from "@/lib/dating-age";
import { hasSentOneOnOneRequest } from "@/lib/dating-1on1-participation-server";

type InputPayload = {
  id?: string;
  sex?: string;
  name?: string;
  birth_year?: number | string;
  height_cm?: number | string;
  job?: string;
  region?: string;
  intro_text?: string;
  strengths_text?: string;
  preferred_partner_text?: string;
  smoking?: string;
  workout_frequency?: string | null;
  photo_paths?: string[];
  photo_replacements?: unknown;
  consent_fake_info?: boolean;
  consent_no_show?: boolean;
  consent_fee?: boolean;
  consent_privacy?: boolean;
  consent_no_direct_contact?: boolean;
};

const SEX_VALUES = new Set(["male", "female"]);
const SMOKING_VALUES = new Set(["non_smoker", "occasional", "smoker"]);
const WORKOUT_VALUES = new Set(["none", "1_2", "3_4", "5_plus"]);
const ONE_ON_ONE_EDIT_LOCK_TAG = "one_on_one_edit_locked";
const ONE_ON_ONE_USER_EDIT_USED_TAG = "one_on_one_user_edit_used";
const ONE_ON_ONE_USER_DELETED_TAG = "one_on_one_user_deleted";
const ONE_ON_ONE_USER_REMOVED_TAG = "one_on_one_user_removed";

function normalizePath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return extractStorageObjectPathFromBuckets(trimmed, ["dating-1on1-photos"]) ?? trimmed;
}

function isOwnedPhotoPath(path: string, userId: string): boolean {
  if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) return false;
  return path.startsWith(`cards/${userId}/`);
}

function toCurrentAge(birthYear: number | null | undefined): number | null {
  if (!birthYear || !Number.isFinite(birthYear)) return null;
  return new Date().getFullYear() - birthYear + 1;
}

function toInt(value: number | string | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim().length > 0) {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

function isAdminEditLocked(value: unknown) {
  return Array.isArray(value) && value.map((item) => String(item ?? "").trim()).includes(ONE_ON_ONE_EDIT_LOCK_TAG);
}

function hasUserEditBeenUsed(value: unknown) {
  return Array.isArray(value) && value.map((item) => String(item ?? "").trim()).includes(ONE_ON_ONE_USER_EDIT_USED_TAG);
}

function appendAdminTag(value: unknown, tag: string) {
  const tags = Array.isArray(value)
    ? value.map((item) => String(item ?? "").trim()).filter((item) => item.length > 0)
    : [];
  return Array.from(new Set([tag, ...tags])).slice(0, 20);
}

function removeAdminTag(value: unknown, tag: string) {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => String(item ?? "").trim())
    .filter((item) => item.length > 0 && item !== tag)
    .slice(0, 20);
}

export async function GET(req: Request) {
  const { user } = await getRequestAuthContext(req);

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = createAdminClient();
  // Only the home encouragement needs this optional, bounded read. Start it in
  // parallel and keep the existing profile response usable if it fails.
  const participation = new URL(req.url).searchParams.get("participation") === "1"
    ? hasSentOneOnOneRequest(admin, user.id) : Promise.resolve(null);
  const activePlus = await getActiveOneOnOnePlus(admin, user.id);
  const { data, error } = await admin
    .from("dating_1on1_cards")
    .select(
      "id,sex,name,birth_year,height_cm,job,region,intro_text,strengths_text,preferred_partner_text,smoking,workout_frequency,status,photo_paths,admin_note,admin_tags,reviewed_at,created_at,priority_boost_expires_at"
    )
    .eq("user_id", user.id)
    .not("admin_tags", "cs", `{${ONE_ON_ONE_USER_REMOVED_TAG}}`)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error && String(error.message ?? "").includes("priority_boost_expires_at")) {
    const legacyRes = await admin
      .from("dating_1on1_cards")
      .select(
        "id,sex,name,birth_year,height_cm,job,region,intro_text,strengths_text,preferred_partner_text,smoking,workout_frequency,status,photo_paths,admin_note,admin_tags,reviewed_at,created_at"
      )
      .eq("user_id", user.id)
      .not("admin_tags", "cs", `{${ONE_ON_ONE_USER_REMOVED_TAG}}`)
      .order("created_at", { ascending: false })
      .limit(20);
    if (legacyRes.error) {
      console.error("[GET /api/dating/1on1/my] legacy failed", legacyRes.error);
      return NextResponse.json({ error: "Failed to load 1:1 requests." }, { status: 500 });
    }
    const legacyItems = (legacyRes.data ?? []).map((row) => ({ ...row, priority_boost_expires_at: null }));
    const items = legacyItems.filter(
      (row) => !Array.isArray(row.admin_tags) || !row.admin_tags.includes(ONE_ON_ONE_USER_REMOVED_TAG),
    ).map((row) => {
      const paths = Array.isArray(row.photo_paths)
        ? row.photo_paths
            .map((path) => normalizePath(path))
            .filter((path): path is string => typeof path === "string" && path.length > 0)
        : [];
      const photo_signed_urls = paths
        .map((path) => buildSignedImageUrl("dating-1on1-photos", path))
        .filter((url) => url.length > 0);

      return {
        ...row,
        archived: Array.isArray(row.admin_tags) && row.admin_tags.includes(ONE_ON_ONE_USER_DELETED_TAG),
        plus_expires_at: activePlus?.expires_at ?? null,
        plus_contact_exchange_included: activePlus?.contact_exchange_included === true,
        age: toCurrentAge(row.birth_year),
        photo_signed_urls,
      };
    });
    return NextResponse.json({ items, plus: activePlus, has_sent_request: await participation }, { headers: { "Cache-Control": "private, no-store" } });
  }

  if (error) {
    console.error("[GET /api/dating/1on1/my] failed", error);
    return NextResponse.json({ error: "Failed to load 1:1 requests." }, { status: 500 });
  }

  const items = (data ?? []).filter(
    (row) => !Array.isArray(row.admin_tags) || !row.admin_tags.includes(ONE_ON_ONE_USER_REMOVED_TAG),
  ).map((row) => {
    const paths = Array.isArray(row.photo_paths)
      ? row.photo_paths
          .map((path) => normalizePath(path))
          .filter((path): path is string => typeof path === "string" && path.length > 0)
      : [];
    const photo_signed_urls = paths
      .map((path) => buildSignedImageUrl("dating-1on1-photos", path))
      .filter((url) => url.length > 0);

    return {
      ...row,
      archived: Array.isArray(row.admin_tags) && row.admin_tags.includes(ONE_ON_ONE_USER_DELETED_TAG),
      plus_expires_at: activePlus?.expires_at ?? null,
      plus_contact_exchange_included: activePlus?.contact_exchange_included === true,
      age: toCurrentAge(row.birth_year),
      photo_signed_urls,
    };
  });

  return NextResponse.json({ items, plus: activePlus, has_sent_request: await participation }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(req: Request) {
  const originError = ensureAllowedMutationOrigin(req);
  if (originError) return originError;

  const { user } = await getRequestAuthContext(req);

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = (await req.json().catch(() => null)) as InputPayload | null;
  if (!body) {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const cardId = typeof body.id === "string" ? body.id.trim() : "";
  if (!cardId) {
    return NextResponse.json({ error: "Card id is required." }, { status: 400 });
  }

  const admin = createAdminClient();
  const writeStatus = await getDatingOneOnOneWriteStatus(admin);
  if (writeStatus !== "approved") {
    return NextResponse.json({ error: "Writing is paused." }, { status: 403 });
  }

  const phoneState = await getProfilePhoneVerification(admin, user.id);
  if (!phoneState.phoneVerified || !phoneState.phoneE164) {
    return NextResponse.json({ error: "Phone verification is required." }, { status: 403 });
  }

  const currentRes = await admin
    .from("dating_1on1_cards")
    .select("id,status,photo_paths,admin_tags")
    .eq("id", cardId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (currentRes.error) {
    console.error("[PATCH /api/dating/1on1/my] current fetch failed", currentRes.error);
    return NextResponse.json({ error: "Failed to load current request." }, { status: 500 });
  }
  if (!currentRes.data) {
    return NextResponse.json({ error: "Request not found." }, { status: 404 });
  }
  const currentTags = Array.isArray(currentRes.data.admin_tags)
    ? currentRes.data.admin_tags.map((item) => String(item ?? "").trim())
    : [];
  if (currentTags.includes(ONE_ON_ONE_USER_REMOVED_TAG)) {
    return NextResponse.json({ error: "삭제한 1:1 프로필은 수정할 수 없습니다." }, { status: 409 });
  }
  const isUserArchived =
    currentRes.data.status === "rejected" && currentTags.includes(ONE_ON_ONE_USER_DELETED_TAG);
  if (currentRes.data.status !== "submitted" && !isUserArchived) {
    return NextResponse.json({ error: "접수 중이거나 직접 내린 신청서만 수정할 수 있습니다." }, { status: 409 });
  }
  if (isAdminEditLocked(currentRes.data.admin_tags)) {
    return NextResponse.json({ error: "관리자 검수로 인해 현재 1:1 신청서 수정이 제한되었습니다. 고객지원으로 문의해 주세요." }, { status: 409 });
  }

  if (hasUserEditBeenUsed(currentRes.data.admin_tags)) {
    return NextResponse.json({ error: "1:1 신청서는 한 번만 수정할 수 있습니다." }, { status: 409 });
  }

  const sex = (body.sex ?? "").trim();
  const name = (body.name ?? "").trim();
  const birthYear = parseDatingBirthYear(body.birth_year);
  const heightCm = toInt(body.height_cm);
  const job = (body.job ?? "").trim();
  const region = (body.region ?? "").trim();
  const introText = (body.intro_text ?? "").trim();
  const strengthsText = (body.strengths_text ?? "").trim();
  const preferredPartnerText = (body.preferred_partner_text ?? "").trim();
  const smoking = (body.smoking ?? "").trim();
  const workoutFrequencyRaw = body.workout_frequency;
  const workoutFrequency =
    typeof workoutFrequencyRaw === "string" && workoutFrequencyRaw.trim().length > 0
      ? workoutFrequencyRaw.trim()
      : null;

  if (!SEX_VALUES.has(sex)) {
    return NextResponse.json({ error: "Sex value is invalid." }, { status: 400 });
  }
  if (!name || name.length > 30) {
    return NextResponse.json({ error: "Name must be 1-30 characters." }, { status: 400 });
  }
  if (birthYear == null) {
    return NextResponse.json({ error: getDatingBirthYearErrorMessage(), code: "DATING_AGE_INELIGIBLE" }, { status: 400 });
  }
  if (heightCm == null || heightCm < 120 || heightCm > 230) {
    return NextResponse.json({ error: "Height must be between 120 and 230 cm." }, { status: 400 });
  }
  if (!job || job.length > 80) {
    return NextResponse.json({ error: "Job must be 1-80 characters." }, { status: 400 });
  }
  if (!region || region.length > 80) {
    return NextResponse.json({ error: "Region must be 1-80 characters." }, { status: 400 });
  }
  if (!introText || introText.length > 2000) {
    return NextResponse.json({ error: "Introduction must be 1-2000 characters." }, { status: 400 });
  }
  if (!strengthsText || strengthsText.length > 1000) {
    return NextResponse.json({ error: "Strengths must be 1-1000 characters." }, { status: 400 });
  }
  if (!preferredPartnerText || preferredPartnerText.length > 1000) {
    return NextResponse.json({ error: "Preferred partner must be 1-1000 characters." }, { status: 400 });
  }
  if (!SMOKING_VALUES.has(smoking)) {
    return NextResponse.json({ error: "Smoking value is invalid." }, { status: 400 });
  }
  if (workoutFrequency && !WORKOUT_VALUES.has(workoutFrequency)) {
    return NextResponse.json({ error: "Workout frequency value is invalid." }, { status: 400 });
  }
  if (
    body.consent_fake_info !== true ||
    body.consent_no_show !== true ||
    body.consent_fee !== true ||
    body.consent_privacy !== true ||
    body.consent_no_direct_contact !== true
  ) {
    return NextResponse.json({ error: "필수 동의 항목을 모두 체크해 주세요." }, { status: 400 });
  }

  const nextPhotoPathsRaw = Array.isArray(body.photo_paths) ? body.photo_paths : null;
  const nextPhotoPaths = nextPhotoPathsRaw
    ? nextPhotoPathsRaw
        .map((path) => normalizePath(path))
        .filter((path): path is string => typeof path === "string" && path.length > 0)
        .slice(0, 2)
    : null;

  if (nextPhotoPaths && nextPhotoPaths.length !== 2) {
    return NextResponse.json({ error: "Exactly two photos are required." }, { status: 400 });
  }
  if (nextPhotoPaths && !nextPhotoPaths.every((path) => isOwnedPhotoPath(path, user.id))) {
    return NextResponse.json({ error: "사진 업로드 정보가 올바르지 않습니다. 다시 업로드해주세요." }, { status: 400 });
  }

  const storedPhotoSlots = Array.isArray(currentRes.data.photo_paths) ? currentRes.data.photo_paths : [];
  const existingPhotoPaths = storedPhotoSlots.map(normalizePath).filter(Boolean).slice(0, 2);

  let finalPhotoPaths = nextPhotoPaths ?? existingPhotoPaths;
  if ("photo_replacements" in body) {
    const replacements = body.photo_replacements;
    const invalid = () => NextResponse.json({ error: "사진 업로드 정보가 올바르지 않습니다. 다시 업로드해주세요." }, { status: 400 });
    if ("photo_paths" in body || !Array.isArray(replacements) || replacements.length !== 2) return invalid();
    // Only this server-read row supplies retained slots. Never compact sparse
    // legacy slots or accept the client's preview URL as the existing photo.
    const [first, second] = replacements as unknown[];
    if ((first === null) === (second === null)) return invalid();
    const replacement = normalizePath(first === null ? second : first);
    if (!isOwnedPhotoPath(replacement, user.id)) return invalid();
    const retained = normalizePath(storedPhotoSlots[first === null ? 0 : 1]);
    if (!retained) {
      return NextResponse.json({ error: "유지할 기존 사진을 찾을 수 없어요. 사진 두 장을 모두 선택해 주세요." }, { status: 400 });
    }
    if (retained === replacement) return invalid();
    finalPhotoPaths = first === null ? [retained, replacement] : [replacement, retained];
  }
  if (finalPhotoPaths.length !== 2) {
    return NextResponse.json({ error: "Exactly two photos are required." }, { status: 400 });
  }

  const updatePayload = {
    sex,
    name,
    birth_year: birthYear,
    height_cm: heightCm,
    job,
    region,
    intro_text: introText,
    strengths_text: strengthsText,
    preferred_partner_text: preferredPartnerText,
    smoking,
    workout_frequency: workoutFrequency,
    photo_paths: finalPhotoPaths,
    consent_fake_info: body.consent_fake_info === true,
    consent_no_show: body.consent_no_show === true,
    consent_fee: body.consent_fee === true,
    consent_privacy: body.consent_privacy === true,
    admin_tags: appendAdminTag(currentRes.data.admin_tags, ONE_ON_ONE_USER_EDIT_USED_TAG),
  };

  const updateRes = await admin
    .from("dating_1on1_cards")
    .update(updatePayload)
    .eq("id", cardId)
    .eq("user_id", user.id)
    .eq("status", currentRes.data.status)
    .select("id,status")
    .maybeSingle();

  if (updateRes.error) {
    console.error("[PATCH /api/dating/1on1/my] update failed", updateRes.error);
    return NextResponse.json({ error: "Failed to update request." }, { status: 500 });
  }
  if (!updateRes.data) {
    return NextResponse.json({ error: "신청서 상태가 변경되었습니다. 새로고침 후 다시 시도해 주세요." }, { status: 409 });
  }

  return NextResponse.json({ ok: true, id: cardId, archived: isUserArchived });
}

export async function PUT(req: Request) {
  const originError = ensureAllowedMutationOrigin(req);
  if (originError) return originError;

  const { user } = await getRequestAuthContext(req);

  if (!user) {
    return NextResponse.json({ error: "로그인이 필요합니다." }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const cardId = (searchParams.get("id") ?? "").trim();
  if (!cardId) {
    return NextResponse.json({ error: "복구할 프로필을 확인할 수 없습니다." }, { status: 400 });
  }

  const admin = createAdminClient();
  const banResponse = await getUserBanResponse(admin, user.id);
  if (banResponse) return banResponse;

  const [writeStatus, phoneState, currentRes, activeRes] = await Promise.all([
    getDatingOneOnOneWriteStatus(admin),
    getProfilePhoneVerification(admin, user.id),
    admin
      .from("dating_1on1_cards")
      .select("id,status,admin_tags,birth_year")
      .eq("id", cardId)
      .eq("user_id", user.id)
      .maybeSingle(),
    admin
      .from("dating_1on1_cards")
      .select("id")
      .eq("user_id", user.id)
      .in("status", [...DATING_ONE_ON_ONE_ACTIVE_STATUSES])
      .neq("id", cardId)
      .limit(1)
      .maybeSingle(),
  ]);

  if (writeStatus !== "approved") {
    return NextResponse.json({ error: "현재 1:1 프로필 등록이 일시 중단되어 있습니다." }, { status: 403 });
  }
  if (!phoneState.phoneVerified || !phoneState.phoneE164) {
    return NextResponse.json({ error: "휴대폰 인증 후 다시 올릴 수 있습니다." }, { status: 403 });
  }
  if (currentRes.error || activeRes.error) {
    console.error("[PUT /api/dating/1on1/my] restore check failed", currentRes.error ?? activeRes.error);
    return NextResponse.json({ error: "프로필 상태 확인에 실패했습니다." }, { status: 500 });
  }
  if (!currentRes.data) {
    return NextResponse.json({ error: "복구할 프로필을 찾지 못했습니다." }, { status: 404 });
  }
  if (parseDatingBirthYear(currentRes.data.birth_year) == null) {
    return NextResponse.json({ error: getDatingBirthYearErrorMessage(), code: "DATING_AGE_INELIGIBLE" }, { status: 409 });
  }

  const tags = Array.isArray(currentRes.data.admin_tags)
    ? currentRes.data.admin_tags.map((item) => String(item ?? "").trim())
    : [];
  if (tags.includes(ONE_ON_ONE_USER_REMOVED_TAG)) {
    return NextResponse.json({ error: "삭제한 1:1 프로필은 다시 올릴 수 없습니다." }, { status: 409 });
  }
  if (currentRes.data.status !== "rejected" || !tags.includes(ONE_ON_ONE_USER_DELETED_TAG)) {
    return NextResponse.json({ error: "직접 내린 프로필만 다시 올릴 수 있습니다." }, { status: 409 });
  }
  if (activeRes.data) {
    return NextResponse.json({ error: "이미 이용 중인 1:1 프로필이 있어 다시 올릴 수 없습니다." }, { status: 409 });
  }

  let identityResult: Awaited<ReturnType<typeof reconcileOneOnOnePhoneIdentity>>;
  try {
    identityResult = await reconcileOneOnOnePhoneIdentity({
      admin,
      userId: user.id,
      phoneE164: phoneState.phoneE164,
    });
  } catch (error) {
    console.error("[PUT /api/dating/1on1/my] phone identity reconciliation failed", error);
    return NextResponse.json({ error: "휴대폰 번호의 기존 1:1 프로필을 확인하지 못했습니다." }, { status: 500 });
  }
  if (identityResult.conflictingVerifiedOwner) {
    return NextResponse.json(
      {
        error: "이미 다른 계정에 등록된 휴대폰 번호입니다. 고객센터로 문의해 주세요.",
        code: "PHONE_ALREADY_USED",
      },
      { status: 409 }
    );
  }
  if (identityResult.archivedCardCount > 0) {
    console.info("[PUT /api/dating/1on1/my] archived stale phone cards", {
      userId: user.id,
      count: identityResult.archivedCardCount,
    });
  }

  const nowIso = new Date().toISOString();
  const restoreRes = await admin
    .from("dating_1on1_cards")
    .update({
      status: "submitted",
      phone: phoneState.phoneE164,
      admin_tags: removeAdminTag(currentRes.data.admin_tags, ONE_ON_ONE_USER_DELETED_TAG),
      reviewed_by_user_id: null,
      reviewed_at: null,
      updated_at: nowIso,
    })
    .eq("id", cardId)
    .eq("user_id", user.id)
    .eq("status", "rejected")
    .select("id")
    .maybeSingle();

  if (restoreRes.error || !restoreRes.data) {
    console.error("[PUT /api/dating/1on1/my] restore failed", restoreRes.error);
    if (restoreRes.error?.code === "23505") {
      return NextResponse.json({ error: "이미 이용 중인 1:1 프로필이 있어 다시 올릴 수 없습니다." }, { status: 409 });
    }
    return NextResponse.json({ error: "프로필 다시 올리기에 실패했습니다." }, { status: 500 });
  }

  return NextResponse.json({ ok: true, id: cardId, status: "submitted", archived: false });
}

export async function DELETE(req: Request) {
  const originError = ensureAllowedMutationOrigin(req);
  if (originError) return originError;

  const { user } = await getRequestAuthContext(req);

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const cardId = (searchParams.get("id") ?? "").trim();
  const removePermanently = searchParams.get("mode") === "remove";
  const removeBody = removePermanently
    ? ((await req.json().catch(() => null)) as { confirmCardId?: unknown } | null)
    : null;
  if (!cardId) {
    return NextResponse.json({ error: "Card id is required." }, { status: 400 });
  }

  const admin = createAdminClient();
  const currentRes = await admin
    .from("dating_1on1_cards")
    .select("id,status,admin_tags")
    .eq("id", cardId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (currentRes.error) {
    console.error("[DELETE /api/dating/1on1/my] current fetch failed", currentRes.error);
    return NextResponse.json({ error: "Failed to load current request." }, { status: 500 });
  }
  if (!currentRes.data) {
    return NextResponse.json({ error: "Request not found." }, { status: 404 });
  }

  const currentTags = Array.isArray(currentRes.data.admin_tags)
    ? currentRes.data.admin_tags.map((item) => String(item ?? "").trim())
    : [];
  if (removePermanently && currentTags.includes(ONE_ON_ONE_USER_REMOVED_TAG)) {
    return NextResponse.json({ ok: true, id: cardId, removed: true });
  }
  if (removePermanently) {
    if (removeBody?.confirmCardId !== cardId) {
      return NextResponse.json({ error: "프로필 삭제 확인 정보가 올바르지 않습니다." }, { status: 400 });
    }
    const isArchivedByUser =
      currentRes.data.status === "rejected" && currentTags.includes(ONE_ON_ONE_USER_DELETED_TAG);
    if (!isArchivedByUser) {
      return NextResponse.json(
        { error: "프로필을 완전히 삭제하려면 먼저 프로필 내리기를 진행해 주세요." },
        { status: 409 },
      );
    }

    const relatedMatchesRes = await admin
      .from("dating_1on1_match_proposals")
      .select("state")
      .or(`source_card_id.eq.${cardId},candidate_card_id.eq.${cardId}`);
    if (relatedMatchesRes.error) {
      console.error("[DELETE /api/dating/1on1/my] related matches lookup failed", relatedMatchesRes.error);
      return NextResponse.json({ error: "기존 1:1 매칭 기록을 확인하지 못했습니다." }, { status: 500 });
    }
    const closedMatchStates = new Set(["source_skipped", "candidate_rejected", "source_declined", "admin_canceled"]);
    const hasOpenRelatedMatch = (relatedMatchesRes.data ?? []).some((row) => !closedMatchStates.has(row.state));
    if (hasOpenRelatedMatch) {
      return NextResponse.json(
        { error: "진행 중인 매칭이나 번호교환이 있어 지금은 삭제할 수 없습니다. 매칭 종료 후 다시 시도해 주세요." },
        { status: 409 },
      );
    }

    const removableStatuses = new Set<string>([...DATING_ONE_ON_ONE_ACTIVE_STATUSES, "rejected"]);
    if (!removableStatuses.has(currentRes.data.status)) {
      return NextResponse.json({ error: "현재 상태에서는 1:1 프로필을 삭제할 수 없습니다." }, { status: 409 });
    }

    const nowIso = new Date().toISOString();
    const removeRes = await admin
      .from("dating_1on1_cards")
      .update({
        status: "rejected",
        admin_tags: appendAdminTag(
          appendAdminTag(currentRes.data.admin_tags, ONE_ON_ONE_USER_DELETED_TAG),
          ONE_ON_ONE_USER_REMOVED_TAG,
        ),
        updated_at: nowIso,
      })
      .eq("id", cardId)
      .eq("user_id", user.id)
      .eq("status", currentRes.data.status)
      .select("id")
      .maybeSingle();

    if (removeRes.error || !removeRes.data) {
      console.error("[DELETE /api/dating/1on1/my] remove failed", removeRes.error);
      return NextResponse.json(
        { error: removeRes.error ? "1:1 프로필 삭제에 실패했습니다." : "프로필 상태가 변경되었습니다. 새로고침 후 다시 시도해 주세요." },
        { status: removeRes.error ? 500 : 409 },
      );
    }

    return NextResponse.json({
      ok: true,
      id: cardId,
      removed: true,
      message: "1:1 프로필을 삭제했습니다. 기존 매칭과 번호교환 기록은 유지됩니다.",
    });
  }
  if (currentTags.includes(ONE_ON_ONE_USER_DELETED_TAG)) {
    return NextResponse.json({
      ok: true,
      id: cardId,
      deleted: true,
      archived: true,
      message: "이미 내려간 1:1 프로필입니다.",
    });
  }
  if (!DATING_ONE_ON_ONE_ACTIVE_STATUSES.includes(currentRes.data.status as (typeof DATING_ONE_ON_ONE_ACTIVE_STATUSES)[number])) {
    return NextResponse.json({ error: "현재 상태에서는 프로필을 내릴 수 없습니다." }, { status: 409 });
  }

  const nowIso = new Date().toISOString();
  const deleteRes = await admin
    .from("dating_1on1_cards")
    .update({
      status: "rejected",
      admin_tags: appendAdminTag(currentRes.data.admin_tags, ONE_ON_ONE_USER_DELETED_TAG),
      updated_at: nowIso,
    })
    .eq("id", cardId)
    .eq("user_id", user.id)
    .in("status", [...DATING_ONE_ON_ONE_ACTIVE_STATUSES])
    .select("id")
    .maybeSingle();

  if (deleteRes.error || !deleteRes.data) {
    console.error("[DELETE /api/dating/1on1/my] archive failed", deleteRes.error);
    return NextResponse.json(
      { error: deleteRes.error ? "프로필 내리기에 실패했습니다." : "프로필 상태가 변경되었습니다. 새로고침 후 다시 확인해주세요." },
      { status: deleteRes.error ? 500 : 409 }
    );
  }

  return NextResponse.json({
    ok: true,
    id: cardId,
    deleted: true,
    archived: true,
    message: "1:1 프로필을 내렸습니다. 기존 매칭 기록은 그대로 유지됩니다.",
  });
}
