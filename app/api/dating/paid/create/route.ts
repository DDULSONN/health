import { getRequestAuthContext } from "@/lib/supabase/request";
import { createAdminClient } from "@/lib/supabase/server";
import { ensureBlurThumbFromRaw } from "@/lib/dating-blur-thumb";
import { getUserBanResponse } from "@/lib/user-ban-guard";
import { NextResponse } from "next/server";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import { buildSignedImageUrlAllowRaw } from "@/lib/images";
import { isChristmasActive, isChristmasPlan, visibleChristmasPlan } from "@/lib/dating-christmas";

type CreateBody = {
  id?: unknown;
  gender?: unknown;
  age?: unknown;
  region?: unknown;
  height_cm?: unknown;
  job?: unknown;
  training_years?: unknown;
  strengths_text?: unknown;
  ideal_text?: unknown;
  intro_text?: unknown;
  instagram_id?: unknown;
  photo_visibility?: unknown;
  display_mode?: unknown;
  christmas_plan?: unknown;
  blur_thumb_path?: unknown;
  photo_paths?: unknown;
};

type ParsedPaidPayload = {
  id: string;
  gender: "M" | "F" | "";
  age: number | null;
  region: string;
  heightCm: number | null;
  job: string;
  trainingYears: number | null;
  strengthsText: string;
  idealText: string;
  introText: string;
  instagramId: string;
  photoVisibility: "public" | "blur";
  displayMode: "priority_24h" | "instant_public";
  blurThumbPath: string;
  photoPaths: string[];
};

function toText(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, max);
}

function toInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return null;
}

function normalizeInstagramId(value: unknown) {
  if (typeof value !== "string") return "";
  return value.trim().replace(/^@+/, "").replace(/\s+/g, "");
}

function numericValidationMessage(body: CreateBody): string | null {
  const fields = [
    { value: body.age, min: 19, max: 99, message: "나이는 19세부터 99세까지 입력해 주세요." },
    { value: body.height_cm, min: 120, max: 230, message: "키는 120cm부터 230cm까지 입력해 주세요." },
    { value: body.training_years, min: 0, max: 50, message: "운동 경력은 0년부터 50년까지 입력해 주세요." },
  ];
  for (const { value, min, max, message } of fields) {
    // These fields remain optional, matching the existing form.
    if (value == null || (typeof value === "string" && !value.trim())) continue;
    const number = typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN;
    if (!Number.isInteger(number) || number < min || number > max) return message;
  }
  return null;
}

function json(status: number, payload: Record<string, unknown>) {
  return NextResponse.json(payload, {
    status,
    headers: { "Cache-Control": "private, no-store, max-age=0" },
  });
}

function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = String((error as { message?: unknown }).message ?? "").toLowerCase();
  return code === "42703" || code === "PGRST204" || message.includes("column") || message.includes("display_mode");
}

function christmasPlanError(body: CreateBody, requestId: string) {
  if (body.christmas_plan == null) return null;
  if (body.display_mode !== "instant_public" || !isChristmasPlan(body.christmas_plan)) {
    return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "대기 없이 등록에서 크리스마스 계획을 다시 선택해 주세요." });
  }
  if (!isChristmasActive()) {
    return json(409, { ok: false, code: "CHRISTMAS_CLOSED", requestId, message: "크리스마스 이벤트가 종료됐어요. 계획 없이 다시 등록해 주세요." });
  }
  return null;
}

function planUnavailable(requestId: string) {
  return json(503, {
    ok: false, code: "CHRISTMAS_UNAVAILABLE", requestId,
    message: "지금은 크리스마스 계획을 저장할 수 없어요. 선택을 해제하고 등록하거나 잠시 후 다시 시도해 주세요.",
  });
}

function parsePayload(body: CreateBody): ParsedPaidPayload {
  return {
    id: toText(body.id, 100),
    gender: body.gender === "M" || body.gender === "F" ? body.gender : "",
    age: toInt(body.age),
    region: toText(body.region, 50),
    heightCm: toInt(body.height_cm),
    job: toText(body.job, 80),
    trainingYears: toInt(body.training_years),
    strengthsText: toText(body.strengths_text, 300),
    idealText: toText(body.ideal_text, 1000),
    introText: toText(body.intro_text, 1000),
    instagramId: normalizeInstagramId(body.instagram_id),
    photoVisibility: body.photo_visibility === "public" ? "public" : "blur",
    displayMode: body.display_mode === "instant_public" ? "instant_public" : "priority_24h",
    blurThumbPath: toText(body.blur_thumb_path, 500),
    photoPaths: Array.isArray(body.photo_paths)
      ? body.photo_paths.filter((x): x is string => typeof x === "string" && x.length > 0)
      : [],
  };
}

export async function GET(req: Request) {
  const requestId = crypto.randomUUID();
  const { user } = await getRequestAuthContext(req);

  if (!user) {
    return json(401, { ok: false, code: "UNAUTHORIZED", requestId, message: "로그인이 필요합니다." });
  }

  const { searchParams } = new URL(req.url);
  const source = searchParams.get("source")?.trim() ?? "";
  const adminClient = createAdminClient();

  if (source === "open_card") {
    const cardsRes = await adminClient
      .from("dating_cards")
      .select("id,sex,age,region,height_cm,job,training_years,strengths_text,ideal_type,instagram_id,photo_visibility,blur_thumb_path,photo_paths,status,created_at")
      .eq("owner_user_id", user.id)
      .in("status", ["pending", "public", "hidden", "expired"])
      .order("created_at", { ascending: false })
      .limit(10);

    if (cardsRes.error) {
      console.error(`[dating-paid-source] ${requestId} open card read error`, cardsRes.error);
      return json(500, { ok: false, code: "SOURCE_READ_FAILED", requestId, message: "기존 오픈카드를 불러오지 못했습니다." });
    }

    const cards = cardsRes.data ?? [];
    const sourceCard =
      cards.find((card) => card.status === "pending") ??
      cards.find((card) => card.status === "public") ??
      cards[0] ??
      null;

    if (!sourceCard) {
      return json(404, { ok: false, code: "SOURCE_NOT_FOUND", requestId, message: "복사할 오픈카드가 없습니다." });
    }

    const photoPaths = Array.isArray(sourceCard.photo_paths)
      ? sourceCard.photo_paths.filter((path): path is string => typeof path === "string" && path.length > 0).slice(0, 2)
      : [];

    return json(200, {
      ok: true,
      requestId,
      card: {
        id: sourceCard.id,
        sex: sourceCard.sex === "female" ? "female" : "male",
        age: typeof sourceCard.age === "number" ? sourceCard.age : null,
        region: typeof sourceCard.region === "string" ? sourceCard.region : null,
        height_cm: typeof sourceCard.height_cm === "number" ? sourceCard.height_cm : null,
        job: typeof sourceCard.job === "string" ? sourceCard.job : null,
        training_years: typeof sourceCard.training_years === "number" ? sourceCard.training_years : null,
        strengths_text: typeof sourceCard.strengths_text === "string" ? sourceCard.strengths_text : null,
        ideal_type: typeof sourceCard.ideal_type === "string" ? sourceCard.ideal_type : null,
        instagram_id: typeof sourceCard.instagram_id === "string" ? sourceCard.instagram_id : null,
        photo_visibility: sourceCard.photo_visibility === "public" ? "public" : "blur",
        blur_thumb_path: typeof sourceCard.blur_thumb_path === "string" ? sourceCard.blur_thumb_path : null,
        photo_paths: photoPaths,
        photo_preview_urls: photoPaths
          .map((path) => buildSignedImageUrlAllowRaw("dating-card-photos", path))
          .filter(Boolean),
        status: ["pending", "public", "expired", "hidden"].includes(String(sourceCard.status ?? ""))
          ? sourceCard.status
          : "hidden",
      },
    });
  }

  const id = searchParams.get("id")?.trim() ?? "";
  if (!id) {
    return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "id가 필요합니다." });
  }
  const fields = "id,gender,age,region,height_cm,job,training_years,strengths_text,ideal_text,intro_text,instagram_id,photo_visibility,blur_thumb_path,photo_paths,status,paid_at,expires_at";
  const readCard = <Columns extends string>(columns: Columns) => adminClient
    .from("dating_paid_cards")
    .select(columns)
    .eq("id", id)
    .eq("user_id", user.id)
    .maybeSingle();
  const standard = fields + ",display_mode";
  const withPlan = isChristmasActive();
  let rowRes = await readCard(withPlan ? standard + ",christmas_plan_2026" : standard);
  if (withPlan && rowRes.error && isMissingColumnError(rowRes.error)) {
    rowRes = await readCard(standard);
  }

  let rowData: Record<string, unknown> | null = (rowRes.data as Record<string, unknown> | null) ?? null;
  let rowError = rowRes.error;

  if (rowError && isMissingColumnError(rowError)) {
    const legacy = await readCard(fields);
    rowError = legacy.error;
    rowData = legacy.data
      ? {
          ...(legacy.data as Record<string, unknown>),
          display_mode: "priority_24h",
        }
      : null;
  }

  if (rowError || !rowData) {
    return json(404, { ok: false, code: "NOT_FOUND", requestId, message: "유료 카드를 찾을 수 없습니다." });
  }
  if (!["pending", "approved"].includes(String(rowData.status ?? ""))) {
    return json(400, { ok: false, code: "NOT_EDITABLE", requestId, message: "대기중 또는 결제 완료된 유료카드만 수정할 수 있습니다." });
  }

  return json(200, {
    ok: true,
    requestId,
    card: {
      id: String(rowData.id ?? ""),
      gender: rowData.gender === "F" ? "F" : "M",
      age: typeof rowData.age === "number" ? rowData.age : null,
      region: typeof rowData.region === "string" ? rowData.region : null,
      height_cm: typeof rowData.height_cm === "number" ? rowData.height_cm : null,
      job: typeof rowData.job === "string" ? rowData.job : null,
      training_years: typeof rowData.training_years === "number" ? rowData.training_years : null,
      strengths_text: typeof rowData.strengths_text === "string" ? rowData.strengths_text : null,
      ideal_text: typeof rowData.ideal_text === "string" ? rowData.ideal_text : null,
      intro_text: typeof rowData.intro_text === "string" ? rowData.intro_text : null,
      instagram_id: typeof rowData.instagram_id === "string" ? rowData.instagram_id : null,
      photo_visibility: rowData.photo_visibility === "public" ? "public" : "blur",
      display_mode: rowData.display_mode === "instant_public" ? "instant_public" : "priority_24h",
      christmas_plan: visibleChristmasPlan(rowData.display_mode, rowData.christmas_plan_2026),
      blur_thumb_path: typeof rowData.blur_thumb_path === "string" ? rowData.blur_thumb_path : null,
      photo_paths: Array.isArray(rowData.photo_paths) ? (rowData.photo_paths as string[]) : [],
      photo_preview_urls: Array.isArray(rowData.photo_paths)
        ? (rowData.photo_paths as string[])
            .map((path) => buildSignedImageUrlAllowRaw("dating-card-photos", path))
            .filter(Boolean)
        : [],
      status: rowData.status === "approved" ? "approved" : "pending",
      paid_at: typeof rowData.paid_at === "string" ? rowData.paid_at : null,
      expires_at: typeof rowData.expires_at === "string" ? rowData.expires_at : null,
    },
  });
}

export async function POST(req: Request) {
  const requestId = crypto.randomUUID();
  const originResponse = ensureAllowedMutationOrigin(req);
  if (originResponse) return originResponse;

  console.log(`[dating-paid-create] ${requestId} start`);

  try {
    const { user } = await getRequestAuthContext(req);
    if (!user) {
      return json(401, { ok: false, code: "UNAUTHORIZED", requestId, message: "로그인이 필요합니다." });
    }

    const adminClient = createAdminClient();
    const banResponse = await getUserBanResponse(adminClient, user.id);
    if (banResponse) return banResponse;

    const body = ((await req.json().catch(() => null)) ?? {}) as CreateBody;
    const numericError = numericValidationMessage(body);
    if (numericError) return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: numericError });
    const parsed = parsePayload(body);
    const {
      gender,
      age,
      region,
      heightCm,
      job,
      trainingYears,
      strengthsText,
      idealText,
      introText,
      instagramId,
      photoVisibility,
      displayMode,
      blurThumbPath,
      photoPaths,
    } = parsed;

    if (!gender) return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "성별을 확인해 주세요." });
    if (!instagramId || !/^[A-Za-z0-9._]{1,30}$/.test(instagramId)) {
      return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "인스타그램 아이디 형식을 확인해 주세요." });
    }
    if (photoPaths.length !== 2 || new Set(photoPaths).size !== 2) {
      return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "사진 2장을 모두 등록해 주세요." });
    }
    if (!photoPaths.every((path) => path.startsWith(`cards/${user.id}/raw/`))) {
      return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "사진 경로가 올바르지 않습니다." });
    }

    if (displayMode === "instant_public") {
      const sourceCardRes = await adminClient
        .from("dating_cards")
        .select("id")
        .eq("owner_user_id", user.id)
        .in("status", ["pending", "public", "hidden", "expired"])
        .limit(1)
        .maybeSingle();

      if (sourceCardRes.error) {
        console.error(`[dating-paid-create] ${requestId} source eligibility error`, sourceCardRes.error);
        return json(500, { ok: false, code: "SOURCE_READ_FAILED", requestId, message: "오픈카드 등록 여부를 확인하지 못했습니다." });
      }
      if (!sourceCardRes.data) {
        return json(400, { ok: false, code: "OPEN_CARD_REQUIRED", requestId, message: "오픈카드 등록 후 대기 없이 등록할 수 있습니다." });
      }
    }

    const profileRes = await adminClient
      .from("profiles")
      .select("nickname")
      .eq("user_id", user.id)
      .maybeSingle();

    if (profileRes.error) {
      console.error(`[dating-paid-create] ${requestId} profile error`, profileRes.error);
      return json(500, { ok: false, code: "PROFILE_READ_FAILED", requestId, message: "프로필 정보를 불러오지 못했습니다." });
    }

    const nickname = toText(profileRes.data?.nickname ?? "", 30);
    if (!nickname) {
      return json(400, { ok: false, code: "NICKNAME_REQUIRED", requestId, message: "닉네임 설정 후 이용 가능합니다." });
    }

    let is3LiftVerified = false;
    if (gender === "M") {
      const certRes = await adminClient
        .from("cert_requests")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "approved")
        .limit(1)
        .maybeSingle();

      if (certRes.error) {
        console.error(`[dating-paid-create] ${requestId} cert read error`, certRes.error);
        return json(500, { ok: false, code: "CERT_READ_FAILED", requestId, message: "3대 인증 정보를 불러오지 못했습니다." });
      }
      is3LiftVerified = Boolean(certRes.data);
    }

    let finalBlurThumbPath = blurThumbPath;
    if (photoVisibility === "blur") {
      if (!finalBlurThumbPath || !finalBlurThumbPath.startsWith(`cards/${user.id}/blur/`)) {
        finalBlurThumbPath = (await ensureBlurThumbFromRaw(adminClient, photoPaths[0])) ?? "";
      }
      if (!finalBlurThumbPath) {
        return json(400, {
          ok: false,
          code: "VALIDATION_ERROR",
          requestId,
          message: "블러 썸네일 생성에 실패했습니다. 다시 시도해 주세요.",
        });
      }
    } else {
      finalBlurThumbPath = "";
    }

    const planError = christmasPlanError(body, requestId);
    if (planError) return planError;
    const insertPayload = {
      ...(body.christmas_plan != null ? { christmas_plan_2026: body.christmas_plan } : {}),
      user_id: user.id,
      nickname,
      gender,
      age,
      region: region || null,
      height_cm: heightCm,
      job: job || null,
      training_years: trainingYears,
      strengths_text: strengthsText || null,
      ideal_text: idealText || null,
      intro_text: introText || null,
      instagram_id: instagramId,
      photo_visibility: photoVisibility,
      display_mode: displayMode,
      blur_thumb_path: finalBlurThumbPath || null,
      photo_paths: photoPaths,
      is_3lift_verified: is3LiftVerified,
      status: "pending",
    };

    const insertRes = await adminClient
      .from("dating_paid_cards")
      .insert(insertPayload)
      .select("id")
      .single();

    if (insertRes.error && isMissingColumnError(insertRes.error)) {
      if (body.christmas_plan != null) return planUnavailable(requestId);
      return json(503, {
        ok: false,
        code: "SCHEMA_MISMATCH",
        requestId,
        message: "display_mode 컬럼이 없어 대기 없이 등록 모드를 저장할 수 없습니다. 마이그레이션을 먼저 적용해주세요.",
      });
    }

    if (insertRes.error || !insertRes.data) {
      console.error(`[dating-paid-create] ${requestId} insert error`, insertRes.error);
      return json(500, {
        ok: false,
        code: "CREATE_FAILED",
        requestId,
        message: "유료 요청 생성에 실패했습니다.",
      });
    }

    return json(200, { ok: true, requestId, paidCardId: insertRes.data.id });
  } catch (error) {
    console.error(`[dating-paid-create] ${requestId} unhandled`, error);
    return json(500, { ok: false, code: "INTERNAL_SERVER_ERROR", requestId, message: "서버 오류가 발생했습니다." });
  }
}

export async function PATCH(req: Request) {
  const requestId = crypto.randomUUID();
  const originResponse = ensureAllowedMutationOrigin(req);
  if (originResponse) return originResponse;

  console.log(`[dating-paid-update] ${requestId} start`);

  try {
    const { user } = await getRequestAuthContext(req);
    if (!user) {
      return json(401, { ok: false, code: "UNAUTHORIZED", requestId, message: "로그인이 필요합니다." });
    }

    const body = ((await req.json().catch(() => null)) ?? {}) as CreateBody;
    const numericError = numericValidationMessage(body);
    if (numericError) return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: numericError });
    const parsed = parsePayload(body);
    const {
      id,
      gender,
      age,
      region,
      heightCm,
      job,
      trainingYears,
      strengthsText,
      idealText,
      introText,
      instagramId,
      photoVisibility,
      displayMode,
      blurThumbPath,
      photoPaths,
    } = parsed;

    if (!id) return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "id가 필요합니다." });
    if (!gender) return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "성별을 확인해 주세요." });
    if (!instagramId || !/^[A-Za-z0-9._]{1,30}$/.test(instagramId)) {
      return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "인스타그램 아이디 형식을 확인해 주세요." });
    }
    if (photoPaths.length !== 2 || new Set(photoPaths).size !== 2) {
      return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "사진 2장을 모두 등록해 주세요." });
    }
    if (!photoPaths.every((path) => path.startsWith(`cards/${user.id}/raw/`))) {
      return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "사진 경로가 올바르지 않습니다." });
    }

    const adminClient = createAdminClient();
    const banResponse = await getUserBanResponse(adminClient, user.id);
    if (banResponse) return banResponse;
    const rowRes = await adminClient
      .from("dating_paid_cards")
      .select("id,status,expires_at")
      .eq("id", id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (rowRes.error || !rowRes.data) {
      return json(404, { ok: false, code: "NOT_FOUND", requestId, message: "유료 카드를 찾을 수 없습니다." });
    }
    if (!["pending", "approved"].includes(rowRes.data.status)) {
      return json(400, { ok: false, code: "NOT_EDITABLE", requestId, message: "대기중 또는 결제 완료된 유료카드만 수정할 수 있습니다." });
    }
    if (rowRes.data.status === "approved") {
      const expiresAt = rowRes.data.expires_at ? new Date(rowRes.data.expires_at).getTime() : Number.NaN;
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
        return json(400, { ok: false, code: "PAID_CARD_EXPIRED", requestId, message: "노출 기간이 끝난 유료카드는 다시 결제 후 등록할 수 있습니다." });
      }
    }
    // Paid, active cards remain independent of the original open card.
    // New/unpaid requests must still satisfy the original registration rule.
    if (displayMode === "instant_public" && rowRes.data.status !== "approved") {
      const sourceCardRes = await adminClient
        .from("dating_cards")
        .select("id")
        .eq("owner_user_id", user.id)
        .in("status", ["pending", "public", "hidden", "expired"])
        .limit(1)
        .maybeSingle();

      if (sourceCardRes.error) {
        console.error(`[dating-paid-update] ${requestId} source eligibility error`, sourceCardRes.error);
        return json(500, { ok: false, code: "SOURCE_READ_FAILED", requestId, message: "오픈카드 등록 여부를 확인하지 못했습니다." });
      }
      if (!sourceCardRes.data) {
        return json(400, { ok: false, code: "OPEN_CARD_REQUIRED", requestId, message: "오픈카드 등록 후 대기 없이 등록할 수 있습니다." });
      }
    }

    const profileRes = await adminClient
      .from("profiles")
      .select("nickname")
      .eq("user_id", user.id)
      .maybeSingle();
    if (profileRes.error) {
      console.error(`[dating-paid-update] ${requestId} profile error`, profileRes.error);
      return json(500, { ok: false, code: "PROFILE_READ_FAILED", requestId, message: "프로필 정보를 불러오지 못했습니다." });
    }
    const nickname = toText(profileRes.data?.nickname ?? "", 30);
    if (!nickname) {
      return json(400, { ok: false, code: "NICKNAME_REQUIRED", requestId, message: "닉네임 설정 후 이용 가능합니다." });
    }

    let is3LiftVerified = false;
    if (gender === "M") {
      const certRes = await adminClient
        .from("cert_requests")
        .select("id")
        .eq("user_id", user.id)
        .eq("status", "approved")
        .limit(1)
        .maybeSingle();
      if (certRes.error) {
        console.error(`[dating-paid-update] ${requestId} cert read error`, certRes.error);
        return json(500, { ok: false, code: "CERT_READ_FAILED", requestId, message: "3대 인증 정보를 불러오지 못했습니다." });
      }
      is3LiftVerified = Boolean(certRes.data);
    }

    let finalBlurThumbPath = blurThumbPath;
    if (photoVisibility === "blur") {
      if (!finalBlurThumbPath || !finalBlurThumbPath.startsWith(`cards/${user.id}/blur/`)) {
        finalBlurThumbPath = (await ensureBlurThumbFromRaw(adminClient, photoPaths[0])) ?? "";
      }
      if (!finalBlurThumbPath) {
        return json(400, {
          ok: false,
          code: "VALIDATION_ERROR",
          requestId,
          message: "블러 썸네일 생성에 실패했습니다. 다시 시도해 주세요.",
        });
      }
    } else {
      finalBlurThumbPath = "";
    }

    const planError = christmasPlanError(body, requestId);
    if (planError) return planError;
    const updatePayload = {
      nickname,
      gender,
      age,
      region: region || null,
      height_cm: heightCm,
      job: job || null,
      training_years: trainingYears,
      strengths_text: strengthsText || null,
      ideal_text: idealText || null,
      ...(body.intro_text !== undefined ? { intro_text: introText || null } : {}),
      instagram_id: instagramId,
      photo_visibility: photoVisibility,
      display_mode: displayMode,
      blur_thumb_path: finalBlurThumbPath || null,
      photo_paths: photoPaths,
      is_3lift_verified: is3LiftVerified,
    };

    // An older client editing an instant card omits the field: preserve the
    // existing plan. Explicit null or switching to priority removes it.
    const plan = displayMode === "instant_public" ? body.christmas_plan : null;
    const save = (includePlan: boolean) => adminClient
      .from("dating_paid_cards")
      .update(includePlan ? { ...updatePayload, christmas_plan_2026: plan } : updatePayload)
      .eq("id", id)
      .eq("user_id", user.id)
      .in("status", ["pending", "approved"])
      .select("id")
      .maybeSingle();
    let updateRes = await save(plan !== undefined);
    if (plan === null && updateRes.error && isMissingColumnError(updateRes.error)) {
      // Pre-migration schemas have no plan to clear.
      updateRes = await save(false);
    }

    if (updateRes.error && isMissingColumnError(updateRes.error)) {
      if (plan != null) return planUnavailable(requestId);
      return json(503, {
        ok: false,
        code: "SCHEMA_MISMATCH",
        requestId,
        message: "display_mode 컬럼이 없어 대기 없이 등록 모드를 저장할 수 없습니다. 마이그레이션을 먼저 적용해주세요.",
      });
    }

    if (updateRes.error || !updateRes.data) {
      console.error(`[dating-paid-update] ${requestId} update error`, updateRes.error);
      return json(500, { ok: false, code: "UPDATE_FAILED", requestId, message: "유료 요청 수정에 실패했습니다." });
    }

    return json(200, { ok: true, requestId, paidCardId: updateRes.data.id });
  } catch (error) {
    console.error(`[dating-paid-update] ${requestId} unhandled`, error);
    return json(500, { ok: false, code: "INTERNAL_SERVER_ERROR", requestId, message: "서버 오류가 발생했습니다." });
  }
}

export async function DELETE(req: Request) {
  const requestId = crypto.randomUUID();
  const originResponse = ensureAllowedMutationOrigin(req);
  if (originResponse) return originResponse;

  try {
    const { user } = await getRequestAuthContext(req);
    if (!user) {
      return json(401, { ok: false, code: "UNAUTHORIZED", requestId, message: "로그인이 필요합니다." });
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id")?.trim() ?? "";
    if (!id) {
      return json(400, { ok: false, code: "VALIDATION_ERROR", requestId, message: "id가 필요합니다." });
    }

    const adminClient = createAdminClient();
    const deleteRes = await adminClient
      .from("dating_paid_cards")
      .delete()
      .eq("id", id)
      .eq("user_id", user.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();

    if (deleteRes.error) {
      console.error(`[dating-paid-delete] ${requestId} delete error`, deleteRes.error);
      return json(500, { ok: false, code: "DELETE_FAILED", requestId, message: "유료 카드 삭제에 실패했습니다." });
    }

    if (!deleteRes.data) {
      return json(404, { ok: false, code: "NOT_FOUND", requestId, message: "삭제할 대기중 유료 카드를 찾을 수 없습니다." });
    }

    return json(200, { ok: true, requestId, paidCardId: deleteRes.data.id });
  } catch (error) {
    console.error(`[dating-paid-delete] ${requestId} unhandled`, error);
    return json(500, { ok: false, code: "INTERNAL_SERVER_ERROR", requestId, message: "서버 오류가 발생했습니다." });
  }
}



