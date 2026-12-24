import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";
import { ensureAllowedMutationOrigin } from "@/lib/request-origin";
import type { createAdminClient } from "@/lib/supabase/server";
import type { SocksAddress } from "./socks-event";

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: privateHeaders });
}
export function fail(status: number, error: string) {
  return json({ ok: false, error }, status);
}

const errors: Record<string, [number, string]> = {
  FORBIDDEN: [403, "참여 가능한 계정인지 확인해 주세요."],
  INVALID_INPUT: [400, "입력 내용을 다시 확인해 주세요."],
  NOT_OPEN: [409, "지금은 응모 기간이 아니에요."],
  NOT_ELIGIBLE: [403, "응모 조건을 확인하고 다시 시도해 주세요."],
  NOT_WINNER: [403, "당첨자만 배송지를 입력할 수 있어요."],
  ADDRESS_CLOSED: [409, "이미 배송지가 확정됐거나 입력 기간이 끝났어요."],
  DRAW_UNAVAILABLE: [409, "추첨 기간과 응모 인원을 확인해 주세요."],
  EXPORT_UNAVAILABLE: [409, "배송지 제출과 발송 상태를 확인해 주세요."],
  SHIP_UNAVAILABLE: [409, "배송지를 확정하고 운송장 정보를 확인해 주세요."],
  PURGE_UNAVAILABLE: [409, "발송 대기 건이나 배송지 제출 기한을 확인해 주세요."],
};
class SocksError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
export function errorResponse(error: unknown) {
  if (error instanceof SocksError) return fail(error.status, error.message);
  // Never log request bodies, SQL or crypto errors containing delivery information.
  return fail(503, "이벤트를 처리하지 못했어요. 잠시 후 다시 확인해 주세요.");
}

export async function readMutation<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  if (!req.headers.get("origin") || ensureAllowedMutationOrigin(req) || req.headers.get("sec-fetch-site") === "cross-site") {
    throw new SocksError(403, "짐툴에서 다시 시도해 주세요.");
  }
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    throw new SocksError(415, "요청 형식을 확인해 주세요.");
  }
  const limit = 8192;
  const tooLarge = new SocksError(413, "입력 내용을 줄여 주세요.");
  if (Number(req.headers.get("content-length")) > limit) throw tooLarge;
  const reader = req.body?.getReader();
  const invalid = new SocksError(...errors.INVALID_INPUT);
  if (!reader) throw invalid;
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => undefined);
        throw tooLarge;
      }
      chunks.push(value);
    }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    return schema.parse(JSON.parse(raw));
  } catch (error) {
    throw error === tooLarge ? tooLarge : invalid;
  } finally {
    reader.releaseLock();
  }
}

type Action = "status" | "note" | "address" | "admin" | "draw" | "export" | "ship" | "purge" | "cleanup";

export async function eventRpc(
  admin: ReturnType<typeof createAdminClient>, actor: string | null, action: Action, input: object = {},
) {
  const { data, error } = await admin.rpc("year_end_socks", { p_actor: actor, p_action: action, p_input: input });
  if (error || data?.ok !== true) {
    if (!error && typeof data?.code === "string" && Object.hasOwn(errors, data.code)) {
      throw new SocksError(...errors[data.code]);
    }
    throw new Error("event_unavailable");
  }
  return data;
}

function field(min: number, max: number) {
  return z.string().min(min).max(max).regex(/^[^\p{Cc}\p{Cs}\uFFFE\uFFFF]+$/u).trim().min(min);
}
export const addressSchema = z.strictObject({
  name: field(2, 30),
  phone: z.string().regex(/^010-?\d{4}-?\d{4}$/).transform(value => value.replaceAll("-", "")),
  zip: z.string().regex(/^\d{5}$/),
  address: field(5, 120),
  detail: field(1, 100),
});

export function shippingKey() {
  const raw = (process.env.SOCKS_SHIPPING_KEY ?? "").trim();
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32 || key.toString("base64") !== raw) throw new Error("shipping_key_missing");
  return key;
}

// The campaign and account id must match even if two encrypted rows are accidentally swapped.
export function encryptShipping(userId: string, address: SocksAddress) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", shippingKey(), iv);
  cipher.setAAD(Buffer.from("socks:2026:" + userId));
  const data = Buffer.concat([cipher.update(JSON.stringify(address), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
}

export function decryptShipping(userId: string, shipment: string): SocksAddress {
  const bytes = Buffer.from(shipment, "base64");
  const decipher = createDecipheriv("aes-256-gcm", shippingKey(), bytes.subarray(0, 12));
  decipher.setAAD(Buffer.from("socks:2026:" + userId));
  decipher.setAuthTag(bytes.subarray(12, 28));
  const data = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
  return addressSchema.parse(JSON.parse(data.toString("utf8")));
}
