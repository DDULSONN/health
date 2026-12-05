import { type createAdminClient } from "@/lib/supabase/server";
import { buildAdminCardPreviewImageUrl, buildSignedImageUrlAllowRaw } from "@/lib/images";
import { extractProvinceFromRegion } from "@/lib/region-city";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";

type Admin = ReturnType<typeof createAdminClient>;
const CONSENT_VERSION = "2026-12-05-v1";
const MAX_FORM_BYTES = 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REVISION = /^[0-9a-f]{64}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const STATUSES = ["pending", "selected", "declined", "published", "withdrawn", "removal_requested", "removed"] as const;
type Status = (typeof STATUSES)[number];
type AdminAction = "select" | "decline" | "publish" | "remove";
type JsonRecord = Record<string, unknown>;

class SpotlightError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

function record(value: unknown): JsonRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : null;
}

function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function isStatus(value: string): value is Status {
  return (STATUSES as readonly string[]).includes(value);
}

export function spotlightJson(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function spotlightDisabledResponse() {
  return process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED === "1" ? null
    : spotlightJson({ ok: false, code: "SPOTLIGHT_DISABLED", error: "아직 신청을 받고 있지 않아요." }, 404);
}

export function spotlightErrorResponse(error: unknown) {
  if (error instanceof SpotlightError) {
    return spotlightJson({ ok: false, code: error.code, error: error.message }, error.status);
  }
  // Do not log consent form content, card data, identifiers, or database messages.
  console.warn("[instagram-spotlight] request failed");
  return spotlightJson({ ok: false, code: "SPOTLIGHT_FAILED", error: "잠시 후 다시 확인해 주세요." }, 500);
}

export async function readSpotlightMutation(req: Request): Promise<JsonRecord> {
  const originError = ensureAllowedMutationOrigin(req);
  if (originError || req.headers.get("sec-fetch-site") === "cross-site") {
    throw new SpotlightError(403, "INVALID_ORIGIN", "현재 사이트에서 다시 시도해 주세요.");
  }
  if (req.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    throw new SpotlightError(415, "INVALID_CONTENT", "신청 내용을 다시 확인해 주세요.");
  }
  if (Number(req.headers.get("content-length")) > MAX_FORM_BYTES) {
    throw new SpotlightError(413, "FORM_TOO_LARGE", "신청 내용을 조금 줄여 주세요.");
  }
  const reader = req.body?.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let bytes = 0;
  let value: JsonRecord | null = null;
  if (reader) {
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > MAX_FORM_BYTES) {
          void reader.cancel().catch(() => undefined);
          throw new SpotlightError(413, "FORM_TOO_LARGE", "신청 내용을 조금 줄여 주세요.");
        }
        raw += decoder.decode(chunk.value, { stream: true });
      }
      value = record(JSON.parse(raw + decoder.decode()));
    } catch (error) {
      if (error instanceof SpotlightError) throw error;
    } finally {
      reader.releaseLock();
    }
  }
  if (!value) throw new SpotlightError(400, "INVALID_INPUT", "신청 내용을 다시 확인해 주세요.");
  return value;
}

export function normalizeInstagramSpotlightPostUrl(value: unknown) {
  if (typeof value !== "string" || value.length > 300) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !["instagram.com", "www.instagram.com"].includes(url.host)
      || url.username || url.password) return null;
    const path = /^\/(p|reel)\/([A-Za-z0-9_-]{5,32})\/?$/.exec(url.pathname);
    return path ? `https://www.instagram.com/${path[1]}/${path[2]}/` : null;
  } catch {
    return null;
  }
}

function checkDb(error: { code?: string } | null) {
  if (!error) return;
  if (["42P01", "42883", "PGRST202", "PGRST205"].includes(error.code ?? "")) {
    throw new SpotlightError(503, "SPOTLIGHT_NOT_READY", "아직 신청 준비 중이에요.");
  }
  if (["40P01", "40001", "55P03", "23505"].includes(error.code ?? "")) {
    throw new SpotlightError(409, "TRY_AGAIN", "처리 중 상태가 변경됐어요. 다시 확인해 주세요.");
  }
  throw new Error("spotlight database request");
}

function application(value: unknown) {
  const row = record(value);
  const status = string(row?.status);
  if (!row || !isStatus(status) || !UUID.test(string(row.id))) throw new Error("spotlight invalid application");
  return {
    id: string(row.id),
    status,
    note: string(row.note),
    createdAt: string(row.created_at),
    updatedAt: string(row.updated_at),
    consentVersion: string(row.consent_version),
    postUrl: status === "published" || status === "removal_requested" ? normalizeInstagramSpotlightPostUrl(row.post_url) : null,
  };
}

function safeCard(value: unknown) {
  const row = record(value);
  if (!row || !UUID.test(string(row.id)) || typeof row.age !== "number"
    || !Number.isInteger(row.age) || row.age < 19 || row.age > 99) return null;
  return {
    id: string(row.id),
    nickname: string(row.nickname).trim().slice(0, 40),
    ageBand: row.age === 19 ? "19세" : `${Math.floor(row.age / 10) * 10}대`,
    province: extractProvinceFromRegion(string(row.region)) ?? "지역 미표시",
  };
}

function parseMutationResult(data: unknown) {
  const row = record(data);
  switch (row?.code) {
    case "INVALID_CONSENT":
      throw new SpotlightError(400, "INVALID_CONSENT", "동의 항목을 모두 확인해 주세요.");
    case "INVALID_ACTION":
      throw new SpotlightError(400, "INVALID_ACTION", "처리 내용을 다시 확인해 주세요.");
    case "NOT_FOUND":
      throw new SpotlightError(404, "NOT_FOUND", "신청 내역을 찾을 수 없어요.");
    case "CARD_UNAVAILABLE":
      throw new SpotlightError(409, "CARD_UNAVAILABLE", "공개 중인 본인 오픈카드와 사진 공개 설정을 확인해 주세요.");
    case "CARD_CHANGED":
      throw new SpotlightError(409, "CARD_CHANGED", "사진이나 프로필이 변경됐거나 공개가 중단된 카드예요. 새 동의 없이는 진행할 수 없어요.");
    case "STATUS_CHANGED":
      throw new SpotlightError(409, "STATUS_CHANGED", "이미 신청 상태가 변경됐어요. 목록을 다시 확인해 주세요.");
    case "APPLICATION_EXISTS":
      throw new SpotlightError(409, "APPLICATION_EXISTS", "이미 진행 중인 신청이 있어요.");
    case "SUBMISSION_LIMIT":
      throw new SpotlightError(429, "SUBMISSION_LIMIT", "하루에 최대 3번 신청할 수 있어요. 잠시 후 다시 시도해 주세요.");
    case "POST_URL_USED":
      throw new SpotlightError(409, "POST_URL_USED", "이미 다른 신청에 연결된 게시물 링크예요. 주소를 확인해 주세요.");
  }
  return application(row?.application);
}

export async function readMemberSpotlight(admin: Admin, userId: string) {
  const res = await admin.rpc("get_dating_instagram_spotlight_member", { p_user_id: userId });
  checkDb(res.error);
  const data = record(res.data);
  if (!data) throw new Error("spotlight invalid member record");
  const card = safeCard(data.card);
  const cardRecord = record(data.card);
  const photoPath = string(cardRecord?.photo_path);
  const revision = string(cardRecord?.fingerprint);
  const photoUrl = card && photoPath.startsWith(`cards/${userId}/raw/`)
    ? buildSignedImageUrlAllowRaw("dating-card-photos", photoPath) || null : null;
  return {
    card: card && REVISION.test(revision) ? { ...card, photoUrl, revision } : null,
    application: data.application ? application(data.application) : null,
  };
}

export async function submitMemberSpotlight(admin: Admin, userId: string, form: JsonRecord) {
  if (!UUID.test(string(form.cardId)) || !REVISION.test(string(form.cardRevision))
    || form.reviewConsent !== true || form.publishConsent !== true
    || form.ownershipConfirmed !== true || form.consentVersion !== CONSENT_VERSION
    || (form.note !== undefined && typeof form.note !== "string")) {
    throw new SpotlightError(400, "INVALID_CONSENT", "신청 내용과 동의 항목을 다시 확인해 주세요.");
  }
  const note = string(form.note).trim();
  if (Array.from(note).length > 300 || note.includes("\0")) {
    throw new SpotlightError(400, "INVALID_NOTE", "신청 메모는 300자 이내로 적어 주세요.");
  }
  const res = await admin.rpc("submit_dating_instagram_spotlight", {
    p_user_id: userId, p_card_id: string(form.cardId), p_card_revision: string(form.cardRevision), p_note: note,
    p_review_consent: true, p_publish_consent: true, p_ownership_confirmed: true, p_consent_version: CONSENT_VERSION,
  });
  checkDb(res.error);
  return parseMutationResult(res.data);
}

export async function withdrawMemberSpotlight(admin: Admin, userId: string, form: JsonRecord) {
  if (!UUID.test(string(form.id)) || form.action !== "withdraw") {
    throw new SpotlightError(400, "INVALID_ACTION", "취소할 신청을 확인해 주세요.");
  }
  const res = await admin.rpc("withdraw_dating_instagram_spotlight", { p_user_id: userId, p_id: string(form.id) });
  checkDb(res.error);
  return parseMutationResult(res.data);
}

export async function readAdminSpotlight(admin: Admin, requestUrl: string) {
  const params = new URL(requestUrl).searchParams;
  const filter = params.get("status") || "pending";
  const cursor = params.get("cursor");
  const [before, beforeId, extra] = cursor?.split("|") ?? [];
  if ((filter !== "all" && !isStatus(filter)) || (cursor !== null
    && (!before || !TIME.test(before) || !Number.isFinite(Date.parse(before)) || !UUID.test(beforeId ?? "") || extra !== undefined))) {
    throw new SpotlightError(400, "INVALID_FILTER", "목록 조건을 확인해 주세요.");
  }
  const res = await admin.rpc("list_dating_instagram_spotlight", {
    p_status: filter === "all" ? null : filter, p_before: before ?? null, p_before_id: beforeId ?? null,
  });
  checkDb(res.error);
  if (!Array.isArray(res.data)) throw new Error("spotlight invalid admin page");
  const items = res.data.slice(0, 20).map((value: unknown) => {
    const row = record(value) ?? {};
    const current = record(row.card);
    const safe = safeCard(current);
    const photoPath = safe ? string(current?.photo_path) : "";
    return {
      ...application(row), cardId: UUID.test(string(row.card_id)) ? string(row.card_id) : null,
      nickname: safe?.nickname ?? "", ageBand: safe?.ageBand ?? "", province: safe?.province ?? "",
      photoUrl: photoPath ? buildAdminCardPreviewImageUrl(photoPath) || null : null,
      consentedAt: string(row.consented_at), cardAvailable: Boolean(safe && photoPath),
    };
  });
  const hasMore = res.data.length > 20;
  const last = items.at(-1);
  return { items, hasMore, nextCursor: hasMore && last ? `${last.createdAt}|${last.id}` : null };
}

export async function reviewAdminSpotlight(admin: Admin, userId: string, form: JsonRecord) {
  const action = string(form.action);
  const postUrl = action === "publish" ? normalizeInstagramSpotlightPostUrl(form.postUrl) : null;
  if (!UUID.test(string(form.id)) || !["select", "decline", "publish", "remove"].includes(action)
    || (action === "publish" && postUrl === null)) {
    throw new SpotlightError(400, "INVALID_ACTION", "처리할 신청과 인스타그램 게시물 링크를 확인해 주세요.");
  }
  const res = await admin.rpc("review_dating_instagram_spotlight", {
    p_actor_user_id: userId, p_id: string(form.id), p_action: action as AdminAction, p_post_url: postUrl,
  });
  checkDb(res.error);
  return parseMutationResult(res.data);
}
