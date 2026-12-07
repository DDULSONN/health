const FORBIDDEN_IMAGE_URL_PATTERN = /(supabase\.co|\/storage\/v1\/|\/render\/image\/)/i;
const PUBLIC_LITE_URL_VERSION = "20260221-1";
const PRIVATE_SIGNED_URL_VERSION = "20261123-1";
const DIRECT_PUBLIC_LITE_BUCKETS = new Set(["dating-card-lite"]);
const PRIVATE_SIGNED_BUCKETS = new Set(["dating-card-photos", "dating-apply-photos", "dating-1on1-photos", "reels-dating-application-photos"]);

function signedVersionQuery(bucket: string): string {
  return PRIVATE_SIGNED_BUCKETS.has(bucket) ? `?v=${PRIVATE_SIGNED_URL_VERSION}` : "";
}

type ImageTransformOptions = {
  width?: number;
  quality?: number;
};

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function encodePath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export function assertSafeObjectPath(objectPath: string): string {
  const normalized = (objectPath ?? "").trim().replace(/^\/+/, "");
  if (!normalized) return "";
  if (FORBIDDEN_IMAGE_URL_PATTERN.test(normalized)) {
    if (process.env.NODE_ENV !== "production") {
      throw new Error(`[images] invalid object path: ${normalized}`);
    }
    console.error("[images] invalid object path blocked");
    return "";
  }
  return normalized;
}

function extractFromToken(raw: string, token: string): string | null {
  const idx = raw.indexOf(token);
  if (idx < 0) return null;
  const tail = raw.slice(idx + token.length).split("?")[0] ?? "";
  return tail || null;
}

export function extractStorageObjectPath(raw: unknown, bucket: string): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;

  const normalizedBucket = bucket.replace(/^\/+|\/+$/g, "");
  const proxyPublicToken = `/i/public-lite/${normalizedBucket}/`;
  const proxySignedToken = `/i/signed/${normalizedBucket}/`;
  const proxyPublicExtracted = extractFromToken(value, proxyPublicToken);
  if (proxyPublicExtracted) return decodeURIComponent(proxyPublicExtracted);
  const proxySignedExtracted = extractFromToken(value, proxySignedToken);
  if (proxySignedExtracted) return decodeURIComponent(proxySignedExtracted);

  // Legacy proxy format fallback: /i/public-lite/<objectPath>, /i/signed/<objectPath>
  // and variant that accidentally included bucket in legacy payload.
  const legacyProxyPublic = extractFromToken(value, "/i/public-lite/");
  if (legacyProxyPublic) {
    const decoded = decodeURIComponent(legacyProxyPublic);
    return decoded.startsWith(`${normalizedBucket}/`) ? decoded.slice(normalizedBucket.length + 1) : decoded;
  }
  const legacyProxySigned = extractFromToken(value, "/i/signed/");
  if (legacyProxySigned) {
    const decoded = decodeURIComponent(legacyProxySigned);
    return decoded.startsWith(`${normalizedBucket}/`) ? decoded.slice(normalizedBucket.length + 1) : decoded;
  }

  const tokens = [
    `/storage/v1/object/public/${normalizedBucket}/`,
    `/storage/v1/object/sign/${normalizedBucket}/`,
    `/storage/v1/object/authenticated/${normalizedBucket}/`,
    `/storage/v1/render/image/public/${normalizedBucket}/`,
    `/storage/v1/render/image/sign/${normalizedBucket}/`,
    `/storage/v1/render/image/authenticated/${normalizedBucket}/`,
  ];

  for (const token of tokens) {
    const extracted = extractFromToken(value, token);
    if (extracted) return decodeURIComponent(extracted);
  }

  if (value.startsWith(`/${normalizedBucket}/`)) return value.slice(normalizedBucket.length + 2);
  if (value.startsWith(`${normalizedBucket}/`)) return value.slice(normalizedBucket.length + 1);
  if (value.startsWith("/")) return value.slice(1);
  if (!value.startsWith("http://") && !value.startsWith("https://")) return value;
  return null;
}

export function extractStorageObjectPathFromBuckets(raw: unknown, buckets: string[]): string | null {
  for (const bucket of buckets) {
    const path = extractStorageObjectPath(raw, bucket);
    if (path) return path;
  }
  return null;
}

export function buildPublicLiteImageUrl(bucket: string, objectPath: string): string {
  const safeBucket = assertSafeObjectPath(bucket);
  const safePath = assertSafeObjectPath(objectPath);
  if (!safeBucket || !safePath) return "";
  if (DIRECT_PUBLIC_LITE_BUCKETS.has(safeBucket) && /^cards\/[\w-]+\/blur\/[\w.-]+\.(?:avif|jpe?g|png|webp)$/i.test(safePath)) {
    const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
    if (supabaseUrl) {
      return `${supabaseUrl}/storage/v1/object/public/${encodePath(safeBucket)}/${encodePath(safePath)}?v=${PUBLIC_LITE_URL_VERSION}`;
    }
  }
  return `/i/public-lite/${encodePath(safeBucket)}/${encodePath(safePath)}?v=${PUBLIC_LITE_URL_VERSION}`;
}

export function buildSignedImageUrl(bucket: string, objectPath: string): string {
  const safeBucket = assertSafeObjectPath(bucket);
  const safePath = assertSafeObjectPath(objectPath);
  if (!safeBucket || !safePath) return "";

  // 운영 정책: dating-card-photos 원본(raw) 서명 URL은 캐시/트래픽 급증 방지를 위해 기본 금지
  if (safeBucket === "dating-card-photos" && safePath.includes("/raw/")) {
    return "";
  }

  return `/i/signed/${encodePath(safeBucket)}/${encodePath(safePath)}${signedVersionQuery(safeBucket)}`;
}

export function buildSignedImageUrlAllowRaw(bucket: string, objectPath: string): string {
  const safeBucket = assertSafeObjectPath(bucket);
  const safePath = assertSafeObjectPath(objectPath);
  if (!safeBucket || !safePath) return "";
  return `/i/signed/${encodePath(safeBucket)}/${encodePath(safePath)}${signedVersionQuery(safeBucket)}`;
}

export function buildDatingCardPreviewUrl(rawPath: string): string {
  const url = buildSignedImageUrlAllowRaw("dating-card-photos", rawPath);
  return url ? `${url}&preview=1` : "";
}

export const PAID_DATING_CARD_IMAGE_SCOPE = "paidCardId";
export const PAID_DATING_CARD_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function isPaidDatingCardRawPath(path: string, ownerId?: string): boolean {
  const parts = path.split("/");
  return parts.length === 4 && parts[0] === "cards" && PAID_DATING_CARD_ID.test(parts[1]) &&
    (ownerId == null || parts[1] === ownerId) && parts[2] === "raw" &&
    /^[\w.-]+\.(?:avif|gif|heic|heif|jpe?g|png|webp)$/i.test(parts[3]);
}

export function buildPaidDatingCardImageUrl(
  cardId: string,
  objectPath: string,
  options?: { preview?: boolean }
): string {
  const url = buildSignedImageUrlAllowRaw("dating-card-photos", objectPath);
  if (!url || !PAID_DATING_CARD_ID.test(cardId)) return "";
  // Legacy objects outside the current owner-prefixed namespace still use
  // the older generic checks; a paid card ID cannot authorize those objects.
  if (!isPaidDatingCardRawPath(objectPath)) return url;
  return `${url}&${PAID_DATING_CARD_IMAGE_SCOPE}=${cardId}${options?.preview ? "&preview=1" : ""}`;
}

export function buildAdminCardPreviewImageUrl(
  objectPath: string,
  options?: ImageTransformOptions
): string {
  const safePath = assertSafeObjectPath(objectPath);
  if (!safePath) return "";

  const width = clamp(Math.round(options?.width ?? 720), 320, 720);
  const quality = clamp(Math.round(options?.quality ?? 68), 45, 75);
  return `/i/admin-preview/dating-card-photos/${encodePath(safePath)}?w=${width}&q=${quality}&v=${PRIVATE_SIGNED_URL_VERSION}`;
}

export function withImageTransform(raw: string | null | undefined, options?: ImageTransformOptions): string | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!value) return null;

  const width = clamp(Math.round(options?.width ?? 1080), 320, 1600);
  const quality = clamp(Math.round(options?.quality ?? 72), 45, 85);
  const isAbsolute = /^https?:\/\//i.test(value);

  try {
    const url = new URL(value, "http://local");
    const canAttachTransform =
      url.pathname.startsWith("/i/signed/") || url.pathname.includes("/storage/v1/render/image/public/");

    if (canAttachTransform) {
      if (!url.searchParams.has("w")) url.searchParams.set("w", String(width));
      if (!url.searchParams.has("q")) url.searchParams.set("q", String(quality));
    }

    if (isAbsolute) return url.toString();
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return value;
  }
}
