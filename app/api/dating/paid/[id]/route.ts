import { createAdminClient, createClient } from "@/lib/supabase/server";
import { buildPaidDatingCardImageUrl, buildPublicLiteImageUrl, buildSignedImageUrl, buildSignedImageUrlAllowRaw, extractStorageObjectPathFromBuckets } from "@/lib/images";
import { checkRouteRateLimit, extractClientIp } from "@/lib/request-rate-limit";
import { kvGetString, kvSetString } from "@/lib/edge-kv";
import { ensureBlurThumbFromRaw } from "@/lib/dating-blur-thumb";
import { hasDatingBlockBetween } from "@/lib/dating-blocks";
import { hasDatingContactBlockBetween } from "@/lib/dating-contact-blocks";
import { isChristmasActive, visibleChristmasPlan } from "@/lib/dating-christmas";
import { NextResponse } from "next/server";

function normalizeDatingPhotoPath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value) return "";
  return (
    extractStorageObjectPathFromBuckets(value, ["dating-card-photos", "dating-photos"]) ??
    value
  );
}

const LITE_PUBLIC_BUCKET = "dating-card-lite";
const LITE_PUBLIC_PROBE_TTL_MS = 6 * 60 * 60 * 1000;
const LITE_PUBLIC_NEGATIVE_PROBE_TTL_MS = 5 * 60 * 1000;

type LitePublicProbeCacheValue = {
  exists: boolean;
  expiresAtEpochMs: number;
};

const litePublicProbeCache = new Map<string, LitePublicProbeCacheValue>();

function toBlurWebpPath(path: string): string {
  return path.includes("/blur/") ? path.replace(/\.[^.\/]+$/, ".webp") : path;
}

function toBlurPathFromRaw(rawPath: string): string {
  return rawPath.replace("/raw/", "/blur/").replace(/\.[^.\/]+$/, ".webp");
}

async function getLitePublicUrlIfAvailable(
  admin: ReturnType<typeof createAdminClient>,
  litePath: string
): Promise<string> {
  const now = Date.now();
  const cachedProbe = litePublicProbeCache.get(litePath);
  if (cachedProbe && cachedProbe.expiresAtEpochMs > now) {
    if (!cachedProbe.exists) return "";
    return buildPublicLiteImageUrl(LITE_PUBLIC_BUCKET, litePath);
  }

  const marker = await kvGetString(`litepublic:${litePath}`);
  const missingMarker = await kvGetString(`litepublic:missing:${litePath}`);
  const proxyUrl = buildPublicLiteImageUrl(LITE_PUBLIC_BUCKET, litePath);
  if (!proxyUrl) return "";
  const publicUrl = admin.storage.from(LITE_PUBLIC_BUCKET).getPublicUrl(litePath).data.publicUrl;
  if (typeof publicUrl !== "string" || !publicUrl) return "";
  if (marker) {
    litePublicProbeCache.set(litePath, { exists: true, expiresAtEpochMs: now + LITE_PUBLIC_PROBE_TTL_MS });
    return proxyUrl;
  }
  if (missingMarker) {
    litePublicProbeCache.set(litePath, { exists: false, expiresAtEpochMs: now + LITE_PUBLIC_NEGATIVE_PROBE_TTL_MS });
    return "";
  }

  const probe = await fetch(publicUrl, { method: "HEAD", cache: "no-store" }).catch(() => null);
  if (probe?.ok) {
    litePublicProbeCache.set(litePath, { exists: true, expiresAtEpochMs: now + LITE_PUBLIC_PROBE_TTL_MS });
    return proxyUrl;
  }
  litePublicProbeCache.set(litePath, {
    exists: false,
    expiresAtEpochMs: now + LITE_PUBLIC_NEGATIVE_PROBE_TTL_MS,
  });
  await kvSetString(`litepublic:missing:${litePath}`, "1", Math.ceil(LITE_PUBLIC_NEGATIVE_PROBE_TTL_MS / 1000));
  return "";
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = crypto.randomUUID();
  const ip = extractClientIp(req);
  const rateLimit = await checkRouteRateLimit({
    requestId,
    scope: "dating-paid-signed-urls",
    userId: null,
    ip,
    userLimitPerMin: 30,
    ipLimitPerMin: 120,
    path: "/api/dating/paid/[id]",
  });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { code: "RATE_LIMIT", message: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSec) } }
    );
  }

  const { id } = await params;
  const admin = createAdminClient();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const signCalls = 0;
  const cacheHit = 0;
  let cacheMiss = 0;

  const fields = "id,user_id,nickname,gender,age,region,height_cm,job,training_years,strengths_text,ideal_text,intro_text,instagram_id,photo_visibility,blur_thumb_path,photo_paths,status,expires_at,paid_at,created_at";
  const standard = `${fields},display_mode` as const;
  const withPlan = Boolean(user?.id) && isChristmasActive();
  const readCard = <Columns extends string>(columns: Columns) =>
    admin.from("dating_paid_cards").select(columns).eq("id", id).single();
  const missingColumn = (err: { code: string } | null) => err?.code === "42703" || err?.code === "PGRST204";
  const loadCard = async () => {
    if (withPlan) {
      const event = await readCard(`${standard},christmas_plan_2026`);
      if (!missingColumn(event.error)) return event;
    }
    const current = await readCard(standard);
    return missingColumn(current.error) ? readCard(fields) : current;
  };
  const { data, error } = await loadCard();

  if (error || !data) {
    return NextResponse.json({ error: "카드를 찾을 수 없습니다." }, { status: 404 });
  }

  const displayMode = "display_mode" in data && data.display_mode === "instant_public" ? "instant_public" : "priority_24h";
  const now = Date.now();
  const expiresAt = data.expires_at ? new Date(data.expires_at).getTime() : Number.NaN;
  if (data.status !== "approved" || !Number.isFinite(expiresAt) || expiresAt <= now) {
    return NextResponse.json({ error: "지원 가능한 카드가 아닙니다." }, { status: 403 });
  }

  // Check before signing any photos, including direct links to older cards.
  const profileRes = await admin.from("profiles").select("phone_verified,is_banned").eq("user_id", data.user_id).maybeSingle();
  if (profileRes.error) {
    return NextResponse.json({ error: "회원 상태를 확인하지 못했습니다. 잠시 후 다시 시도해 주세요." }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  }
  if (!profileRes.data || profileRes.data.is_banned === true) {
    return NextResponse.json({ error: "카드를 찾을 수 없습니다." }, { status: 404, headers: { "Cache-Control": "private, no-store" } });
  }
  const isPhoneVerified = profileRes.data.phone_verified === true;

  if (user?.id) {
    const ownerUserId = String(data.user_id ?? "");
    const blocked = await hasDatingBlockBetween(admin, user.id, ownerUserId);
    const contactBlocked = await hasDatingContactBlockBetween(admin, user.id, ownerUserId, {
      userBInstagramIds: [data.instagram_id],
    });
    if (blocked || contactBlocked) {
      return NextResponse.json({ error: "카드를 찾을 수 없습니다." }, { status: 404 });
    }
  }

  const rawPaths = Array.isArray(data.photo_paths)
    ? data.photo_paths
        .map((item) => normalizeDatingPhotoPath(item))
        .filter((item) => item.length > 0)
        .slice(0, 2)
    : [];

  const createSignedUrl = (path: string) => {
    const primary = buildSignedImageUrl("dating-card-photos", path);
    if (primary) {
      cacheMiss += 1;
      return primary;
    }

    if (path.includes("/lite/") || path.includes("/thumb/")) {
      const liteBucketSigned = buildSignedImageUrlAllowRaw("dating-card-lite", path);
      if (liteBucketSigned) {
        cacheMiss += 1;
        return liteBucketSigned;
      }
    }

    return "";
  };

  const imageUrls: string[] = [];
  if (data.photo_visibility === "public") {
    for (const rawPath of rawPaths) {
      const url = buildPaidDatingCardImageUrl(String(data.id), rawPath, { preview: true });
      if (url) {
        imageUrls.push(url);
        cacheMiss += 1;
      }
    }
  } else {
    for (let index = 0; index < rawPaths.length; index += 1) {
      const rawPath = rawPaths[index];
      let blurThumbPath =
        index === 0 ? normalizeDatingPhotoPath(data.blur_thumb_path) : toBlurPathFromRaw(rawPath);
      let blurUrl = blurThumbPath
        ? await getLitePublicUrlIfAvailable(admin, toBlurWebpPath(blurThumbPath))
        : "";

      if (!blurUrl) {
        blurThumbPath = (await ensureBlurThumbFromRaw(admin, rawPath)) ?? "";
        if (blurThumbPath) {
          blurUrl = await getLitePublicUrlIfAvailable(admin, toBlurWebpPath(blurThumbPath));
          if (!blurUrl) blurUrl = createSignedUrl(blurThumbPath);
        }
      }

      if (blurUrl) imageUrls.push(blurUrl);
    }
  }

  if (data.photo_visibility === "public" && imageUrls.length === 0) {
    const blurThumbPath = normalizeDatingPhotoPath(data.blur_thumb_path);
    if (blurThumbPath) {
      const blurWebpPath = toBlurWebpPath(blurThumbPath);
      let blurUrl = await getLitePublicUrlIfAvailable(admin, blurWebpPath);
      if (!blurUrl) {
        blurUrl = createSignedUrl(blurThumbPath);
      }
      if (blurUrl) imageUrls.push(blurUrl);
    }
  }

  console.log(
    `[signedUrl.stats] requestId=${requestId} path=/api/dating/paid/[id] signCalls=${signCalls} cacheHit=${cacheHit} cacheMiss=${cacheMiss}`
  );

  return NextResponse.json({
    card: {
      id: data.id,
      nickname: data.nickname,
      is_phone_verified: isPhoneVerified,
      gender: data.gender,
      age: data.age,
      region: data.region,
      height_cm: data.height_cm,
      job: data.job,
      training_years: data.training_years,
      strengths_text: data.strengths_text,
      ideal_text: data.ideal_text,
      intro_text: data.intro_text,
      display_mode: displayMode,
      christmas_frame: withPlan && displayMode === "instant_public",
      christmas_plan: withPlan && "christmas_plan_2026" in data
        ? visibleChristmasPlan(displayMode, data.christmas_plan_2026) : null,
      expires_at: data.expires_at,
      image_urls: imageUrls,
      photo_visibility: data.photo_visibility === "public" ? "public" : "blur",
    },
  }, { headers: { "Cache-Control": "private, no-store" } });
}
