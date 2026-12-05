import { syncOpenCardQueue } from "@/lib/dating-cards-queue";
import { getDatingBlockedUserIds } from "@/lib/dating-blocks";
import { filterDatingCardsByContactBlocks } from "@/lib/dating-contact-blocks";
import { buildDatingCardPreviewUrl, buildPublicLiteImageUrl, buildSignedImageUrl, extractStorageObjectPathFromBuckets } from "@/lib/images";
import { checkRouteRateLimit, extractClientIp } from "@/lib/request-rate-limit";
import { getRequestAuthContext } from "@/lib/supabase/request";
import { kvGetString, kvSetString } from "@/lib/edge-kv";
import { createAdminClient } from "@/lib/supabase/server";
import { shouldRunAtMostEvery } from "@/lib/throttled-task";
import { NextResponse } from "next/server";
import { resolveDatingViewerSex, type DatingSex } from "@/lib/dating-viewer-sex";
import { isAllowedAdminUser } from "@/lib/admin";
import {
  attachInstagramSpotlightPins, INSTAGRAM_SPOTLIGHT_HEAD_LIMIT,
  type InstagramSpotlightPinFields, type InstagramSpotlightPlacement,
} from "@/lib/instagram-spotlight-feed";

const RAW_COUNT_MAX = 40;
const PREVIEW_LIMIT_FOR_GUEST = 6;
const LITE_PUBLIC_BUCKET = "dating-card-lite";
const LITE_PUBLIC_PROBE_TTL_MS = 6 * 60 * 60 * 1000;
const LITE_PUBLIC_NEGATIVE_PROBE_TTL_MS = 5 * 60 * 1000;
const OPEN_CARD_SYNC_INTERVAL_SEC = 45;

type OpenCardFeedRow = {
  id: string;
  owner_user_id: string;
  sex: DatingSex;
  display_nickname: string;
  age: number | null;
  region: string | null;
  height_cm: number | null;
  job: string | null;
  training_years: number | null;
  ideal_type: string | null;
  strengths_text: string | null;
  photo_visibility: string | null;
  total_3lift: number | null;
  percent_all: number | null;
  is_3lift_verified: boolean | null;
  photo_paths: unknown;
  blur_paths: unknown;
  blur_thumb_path: string | null;
  instagram_id: string | null;
  expires_at: string | null;
  created_at: string;
  published_at: string | null;
  members_only: boolean | null;
} & InstagramSpotlightPinFields;

function readSpotlightRow(value: unknown, sex: DatingSex): OpenCardFeedRow | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const optionalText = (value: unknown) => typeof value === "string" ? value : null;
  const optionalNumber = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
  if (typeof row.id !== "string" || typeof row.owner_user_id !== "string" ||
    typeof row.display_nickname !== "string" || typeof row.created_at !== "string" ||
    typeof row.expires_at !== "string" || typeof row.published_at !== "string" ||
    row.sex !== sex || row.status !== "public" || row.members_only === true || row.photo_visibility !== "public" ||
    !Array.isArray(row.photo_paths) || !row.photo_paths.length ||
    !row.photo_paths.every((path) => typeof path === "string" && path.startsWith(`cards/${row.owner_user_id}/raw/`)) ||
    // Only this internal response needs the value for existing contact blocks.
    typeof row.instagram_id !== "string" || !row.instagram_id.trim()) return null;
  return {
    id: row.id, owner_user_id: row.owner_user_id, sex, display_nickname: row.display_nickname,
    age: optionalNumber(row.age), region: optionalText(row.region), height_cm: optionalNumber(row.height_cm),
    job: optionalText(row.job), training_years: optionalNumber(row.training_years), ideal_type: optionalText(row.ideal_type),
    strengths_text: optionalText(row.strengths_text), photo_visibility: "public",
    total_3lift: optionalNumber(row.total_3lift), percent_all: optionalNumber(row.percent_all),
    is_3lift_verified: typeof row.is_3lift_verified === "boolean" ? row.is_3lift_verified : null,
    photo_paths: row.photo_paths, blur_paths: row.blur_paths, blur_thumb_path: optionalText(row.blur_thumb_path),
    instagram_id: row.instagram_id, expires_at: row.expires_at, created_at: row.created_at, published_at: row.published_at,
    members_only: false,
  };
}

async function readInstagramSpotlights(admin: ReturnType<typeof createAdminClient>, sex: DatingSex) {
  try {
    const { data, error } = await admin.rpc("get_dating_instagram_spotlight_feed", { p_target_sex: sex })
      .abortSignal(AbortSignal.timeout(1500));
    if (error || !Array.isArray(data)) return [];
    return (data as Array<InstagramSpotlightPlacement & { card: unknown }>).flatMap((entry) => {
      const card = readSpotlightRow(entry?.card, sex);
      return card && card.id === entry.card_id ? [{ card_id: entry.card_id, published_at: entry.published_at, card }] : [];
    });
  } catch {
    return [];
  }
}

async function readVisibleInstagramSpotlightIds(
  admin: ReturnType<typeof createAdminClient>, viewerId: string, sex: DatingSex, checkedIds: Set<string>
) {
  if (!checkedIds.size) return [];
  const placements = (await readInstagramSpotlights(admin, sex)).filter((entry) => checkedIds.has(entry.card_id));
  if (!placements.length) return [];
  const blocked = await getDatingBlockedUserIds(admin, viewerId);
  const rows = await filterDatingCardsByContactBlocks(
    admin, viewerId, placements.map((entry) => entry.card).filter((row) => !blocked.has(row.owner_user_id))
  );
  if (!rows.length) return [];
  const owners = [...new Set(rows.map((row) => row.owner_user_id))];
  const profiles = await admin.from("profiles").select("user_id,phone_verified,is_banned").in("user_id", owners);
  if (profiles.error || !Array.isArray(profiles.data)) return [];
  const eligible = new Set(profiles.data.filter((row) => row.phone_verified === true && row.is_banned !== true).map((row) => row.user_id));
  return rows.filter((row) => eligible.has(row.owner_user_id)).map((row) => row.id);
}

type LitePublicProbeCacheValue = {
  exists: boolean;
  expiresAtEpochMs: number;
};

const litePublicProbeCache = new Map<string, LitePublicProbeCacheValue>();

function parseIntSafe(value: string | null, fallback: number) {
  if (!value) return fallback;
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.floor(num));
}

function parseCursorTs(value: string | null): string | null {
  if (!value) return null;
  const ts = new Date(value);
  if (Number.isNaN(ts.getTime())) return null;
  // Preserve PostgreSQL microseconds so a page boundary never drops tied cards.
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return value;
  return ts.toISOString();
}

function parseCursorId(value: string | null): string | null {
  if (!value) return null;
  const v = value.trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null;
}

function personalizedNoStoreHeaders(): HeadersInit {
  return {
    "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
    Pragma: "no-cache",
    Expires: "0",
    "CDN-Cache-Control": "no-store",
    "Vercel-CDN-Cache-Control": "no-store",
  };
}

function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = String((error as { code?: unknown }).code ?? "");
  const message = String((error as { message?: unknown }).message ?? "").toLowerCase();
  return code === "42703" || code === "PGRST204" || message.includes("could not find") || message.includes("column");
}

type SignCounters = {
  signCalls: number;
  cacheHit: number;
  cacheMiss: number;
  rawCount: number;
  blurCount: number;
  rawGuardExceeded: boolean;
  rawGuardFallbackCount: number;
};

function toBlurWebpPath(path: string): string {
  return path.includes("/blur/") ? path.replace(/\.[^.\/]+$/, ".webp") : path;
}

function normalizeDatingPhotoPath(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.trim();
  if (!value) return "";
  return (
    extractStorageObjectPathFromBuckets(value, ["dating-card-photos", "dating-photos"]) ??
    value
  );
}

async function getLitePublicUrlIfAvailable(
  adminClient: ReturnType<typeof createAdminClient>,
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
  const publicUrl = adminClient.storage.from(LITE_PUBLIC_BUCKET).getPublicUrl(litePath).data.publicUrl;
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

async function createSignedImageUrls(
  adminClient: ReturnType<typeof createAdminClient>,
  photoPaths: unknown,
  blurPaths: unknown,
  blurThumbPath: unknown,
  photoVisibility: "blur" | "public",
  counters: SignCounters,
  membersOnly = false
) {
  if (photoVisibility === "public") {
    const rawPaths = Array.isArray(photoPaths)
      ? photoPaths.map((item) => normalizeDatingPhotoPath(item)).filter((item) => item.length > 0).slice(0, 2)
      : [];

    const rawUrls: string[] = [];
    for (const rawPath of rawPaths) {
      if (counters.rawCount >= RAW_COUNT_MAX) {
        counters.rawGuardExceeded = true;
        counters.rawGuardFallbackCount += 1;
        break;
      }
      const rawSignedUrl = buildDatingCardPreviewUrl(rawPath);
      if (rawSignedUrl) {
        rawUrls.push(rawSignedUrl);
        counters.rawCount += 1;
        counters.cacheMiss += 1;
      }
    }
    if (rawUrls.length > 0 && !counters.rawGuardExceeded) return rawUrls;
  }

  const blurPathList = Array.isArray(blurPaths)
    ? blurPaths.map((item) => normalizeDatingPhotoPath(item)).filter((item) => item.length > 0).slice(0, 2)
    : [];
  const blurUrls: string[] = [];
  for (const originalBlurPath of blurPathList) {
    const blurWebpPath = toBlurWebpPath(originalBlurPath);
    const blurPublicUrl = membersOnly ? "" : await getLitePublicUrlIfAvailable(adminClient, blurWebpPath);
    if (blurPublicUrl) {
      blurUrls.push(blurPublicUrl);
      counters.blurCount += 1;
      continue;
    }
    const signed = buildSignedImageUrl("dating-card-photos", originalBlurPath);
    if (signed) {
      blurUrls.push(signed);
      counters.blurCount += 1;
      counters.cacheMiss += 1;
    }
  }
  if (blurUrls.length > 0) return blurUrls;

  const normalizedBlurThumbPath = normalizeDatingPhotoPath(blurThumbPath);
  if (normalizedBlurThumbPath) {
    const blurThumbWebpPath = toBlurWebpPath(normalizedBlurThumbPath);
    const publicThumb = membersOnly ? "" : await getLitePublicUrlIfAvailable(adminClient, blurThumbWebpPath);
    if (publicThumb) {
      counters.blurCount += 1;
      if (photoVisibility === "blur") return [publicThumb, publicThumb];
      return [publicThumb];
    }
    const signedThumb = buildSignedImageUrl("dating-card-photos", normalizedBlurThumbPath);
    if (signedThumb) {
      counters.blurCount += 1;
      counters.cacheMiss += 1;
      if (photoVisibility === "blur") return [signedThumb, signedThumb];
      return [signedThumb];
    }
  }

  return [];
}

export async function GET(req: Request) {
  const requestId = crypto.randomUUID();
  const { user } = await getRequestAuthContext(req);
  const ip = extractClientIp(req);

  const rateLimit = await checkRouteRateLimit({
    requestId,
    scope: "dating-cards-list",
    userId: user?.id ?? null,
    ip,
    userLimitPerMin: 30,
    ipLimitPerMin: 120,
    path: "/api/dating/cards/public",
  });
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { code: "RATE_LIMIT", message: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rateLimit.retryAfterSec) } }
    );
  }

  const counters: SignCounters = {
    signCalls: 0,
    cacheHit: 0,
    cacheMiss: 0,
    rawCount: 0,
    blurCount: 0,
    rawGuardExceeded: false,
    rawGuardFallbackCount: 0,
  };

  const { searchParams } = new URL(req.url);
  const spotlightStatusOnly = searchParams.get("spotlightStatus") === "1";
  const spotlightStatus = (activeIds: string[], status = 200) => NextResponse.json(
    { activeIds }, { status, headers: personalizedNoStoreHeaders() }
  );
  if (spotlightStatusOnly && (!user?.id || process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED !== "1")) {
    return spotlightStatus([]);
  }
  const requestedLimit = Math.min(parseIntSafe(searchParams.get("limit"), 20), 50);
  const isGuestPreview = !user?.id;
  const limit = isGuestPreview ? Math.min(requestedLimit, PREVIEW_LIMIT_FOR_GUEST) : requestedLimit;
  const cursorCreatedAt = parseCursorTs(searchParams.get("cursorCreatedAt"));
  const cursorId = parseCursorId(searchParams.get("cursorId"));
  const requestedSex: DatingSex = searchParams.get("sex") === "male" ? "male" : "female";

  const adminClient = createAdminClient();
  let sex: DatingSex = requestedSex;
  let audience: {
    status: "guest" | "admin" | "resolved" | "missing" | "conflict" | "unavailable";
    viewerSex: DatingSex | null;
    targetSex: DatingSex | null;
    source: "open_card" | "one_on_one" | "metadata" | null;
    canSwitchSex: boolean;
    requiresSexSelection: boolean;
  } = {
    status: "guest",
    viewerSex: null,
    targetSex: requestedSex,
    source: null,
    canSwitchSex: true,
    requiresSexSelection: false,
  };

  if (user) {
    if (isAllowedAdminUser(user.id, user.email)) {
      audience = {
        status: "admin",
        viewerSex: null,
        targetSex: requestedSex,
        source: null,
        canSwitchSex: true,
        requiresSexSelection: false,
      };
      sex = requestedSex;
    } else {
      const resolution = await resolveDatingViewerSex(adminClient, user);
      audience = {
        ...resolution,
        canSwitchSex: false,
        requiresSexSelection: resolution.status === "missing",
      };

      if (resolution.status === "resolved" && resolution.targetSex) {
        sex = resolution.targetSex;
      } else {
        if (spotlightStatusOnly) return spotlightStatus([]);
        return NextResponse.json(
          {
            items: [],
            hasMore: false,
            nextCursorCreatedAt: null,
            nextCursorId: null,
            previewOnly: false,
            audience,
          },
          { headers: personalizedNoStoreHeaders() }
        );
      }
    }
  }

  if (spotlightStatusOnly) {
    const rawIds = searchParams.getAll("pinId").slice(0, INSTAGRAM_SPOTLIGHT_HEAD_LIMIT);
    const checkedIds = new Set(rawIds.map(parseCursorId).filter((id): id is string => id !== null));
    try {
      return spotlightStatus(user?.id ? await readVisibleInstagramSpotlightIds(adminClient, user.id, sex, checkedIds) : []);
    } catch {
      return spotlightStatus([], 503);
    }
  }

  if (await shouldRunAtMostEvery("dating:open-cards:sync", OPEN_CARD_SYNC_INTERVAL_SEC)) {
    await syncOpenCardQueue(adminClient).catch((error) => {
      console.error(`[GET /api/dating/cards/list] requestId=${requestId} queue sync failed`, error);
    });
  }

  let query = adminClient
    .from("dating_cards")
    .select(
      "id, owner_user_id, sex, display_nickname, age, region, height_cm, job, training_years, ideal_type, strengths_text, photo_visibility, total_3lift, percent_all, is_3lift_verified, photo_paths, blur_paths, blur_thumb_path, instagram_id, expires_at, created_at, published_at, members_only"
    )
    .eq("status", "public")
    .gt("expires_at", new Date().toISOString())
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  // Filter in the query so hidden cards never consume a guest page slot or cursor.
  if (isGuestPreview) query = query.eq("members_only", false);
  if (sex === "male" || sex === "female") {
    query = query.eq("sex", sex);
  }
  if (cursorCreatedAt && cursorId) {
    query = cursorCreatedAt === "0001-01-01T00:00:00.000Z"
      ? query.is("published_at", null).lt("id", cursorId)
      : query.or(`published_at.lt.${cursorCreatedAt},published_at.is.null,and(published_at.eq.${cursorCreatedAt},id.lt.${cursorId})`);
  } else if (cursorCreatedAt) {
    query = query.lt("published_at", cursorCreatedAt);
  }

  const queryStart = Date.now();
  const spotlightTask = user?.id && limit > 0 && !cursorCreatedAt && !cursorId &&
    process.env.NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED === "1"
    ? readInstagramSpotlights(adminClient, sex)
    : null;
  let { data, error } = await query;
  const queryMs = Date.now() - queryStart;
  if (queryMs > 200) {
    console.warn(`[slow.query] requestId=${requestId} name=dating_cards_public durationMs=${queryMs}`);
  }
  if (error && isMissingColumnError(error)) {
    let legacyQuery = adminClient
      .from("dating_cards")
      .select(
        "id, owner_user_id, sex, display_nickname, age, region, height_cm, job, training_years, ideal_type, total_3lift, percent_all, is_3lift_verified, photo_paths, blur_thumb_path, instagram_id, expires_at, created_at, published_at, members_only"
      )
      .eq("status", "public")
      .gt("expires_at", new Date().toISOString())
      .order("published_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    if (isGuestPreview) legacyQuery = legacyQuery.eq("members_only", false);
    if (sex === "male" || sex === "female") {
      legacyQuery = legacyQuery.eq("sex", sex);
    }
    if (cursorCreatedAt && cursorId) {
      legacyQuery = cursorCreatedAt === "0001-01-01T00:00:00.000Z"
        ? legacyQuery.is("published_at", null).lt("id", cursorId)
        : legacyQuery.or(`published_at.lt.${cursorCreatedAt},published_at.is.null,and(published_at.eq.${cursorCreatedAt},id.lt.${cursorId})`);
    } else if (cursorCreatedAt) {
      legacyQuery = legacyQuery.lt("published_at", cursorCreatedAt);
    }
    const legacyStart = Date.now();
    const legacyRes = await legacyQuery;
    const legacyMs = Date.now() - legacyStart;
    if (legacyMs > 200) {
      console.warn(`[slow.query] requestId=${requestId} name=dating_cards_public_legacy durationMs=${legacyMs}`);
    }
    data = (legacyRes.data ?? []).map((row) => ({
      ...row,
      strengths_text: null,
      photo_visibility: "blur",
      blur_paths: [],
    }));
    error = legacyRes.error;
  }
  if (error) {
    const err = error as { code?: string; message?: string };
    console.error(`[GET /api/dating/cards/list] requestId=${requestId} failed`, {
      code: err?.code ?? null,
      message: err?.message ?? null,
      stack: error instanceof Error ? error.stack : undefined,
    });
    return NextResponse.json({ error: "카드 목록을 불러오지 못했습니다." }, { status: 500 });
  }

  const rows = data ?? [];
  const hasMore = rows.length > limit;
  const regularRows: OpenCardFeedRow[] = hasMore ? rows.slice(0, limit) : rows;
  const lastScannedRow = regularRows.at(-1) ?? null;
  const placements = (await spotlightTask) ?? [];
  const ordinaryIds = new Set(regularRows.map((row) => row.id));
  const atomicSpotlights = new Map(placements.map((entry) => [entry.card_id, entry.card]));
  let pageRows: OpenCardFeedRow[] = [
    ...regularRows,
    ...[...atomicSpotlights.values()].filter((row) => !ordinaryIds.has(row.id)),
  ];
  if (user?.id) {
    const blockedUserIds = await getDatingBlockedUserIds(adminClient, user.id);
    pageRows = pageRows.filter((row) => !blockedUserIds.has(String(row.owner_user_id ?? "")));
    pageRows = await filterDatingCardsByContactBlocks(adminClient, user.id, pageRows);
  }
  const ownerIds = [...new Set(pageRows.map((row) => String(row.owner_user_id ?? "")).filter((id) => id.length > 0))];
  const phoneVerifiedByOwner = new Map<string, boolean>();
  const bannedOwnerIds = new Set<string>();
  if (ownerIds.length > 0) {
    const profileRes = await adminClient
      .from("profiles")
      .select("user_id,phone_verified,is_banned")
      .in("user_id", ownerIds);
    if (!profileRes.error && Array.isArray(profileRes.data)) {
      for (const profile of profileRes.data as Array<{
        user_id: string;
        phone_verified: boolean | null;
        is_banned: boolean | null;
      }>) {
        phoneVerifiedByOwner.set(String(profile.user_id), profile.phone_verified === true);
        if (profile.is_banned === true) bannedOwnerIds.add(String(profile.user_id));
      }
    }
  }
  if (bannedOwnerIds.size > 0) {
    pageRows = pageRows.filter((row) => !bannedOwnerIds.has(String(row.owner_user_id ?? "")));
  }
  if (placements.length) {
    const eligibleSpots = pageRows.flatMap((row) => {
      const spot = atomicSpotlights.get(row.id);
      if (!spot || phoneVerifiedByOwner.get(String(row.owner_user_id ?? "")) !== true) return [];
      // The regular list and atomic spotlight reads can overlap a card edit.
      // Do not re-order a newer regular row under stale consent, or apply a
      // pin if the block filter examined a different contact value.
      if (ordinaryIds.has(row.id) && (row.owner_user_id !== spot.owner_user_id ||
        row.instagram_id !== spot.instagram_id || row.members_only === true || row.photo_visibility !== "public" ||
        row.published_at !== spot.published_at || row.sex !== spot.sex || row.display_nickname !== spot.display_nickname ||
        row.age !== spot.age || row.region !== spot.region || row.height_cm !== spot.height_cm || row.job !== spot.job ||
        row.training_years !== spot.training_years || row.ideal_type !== spot.ideal_type ||
        row.strengths_text !== spot.strengths_text || JSON.stringify(row.photo_paths) !== JSON.stringify(spot.photo_paths))) return [];
      return [row];
    });
    pageRows = attachInstagramSpotlightPins(
      pageRows.filter((row) => ordinaryIds.has(row.id)), eligibleSpots, placements, Date.now()
    );
  }

  const items = await Promise.all(
    pageRows.map(async (row) => {
      const photoVisibility = isGuestPreview ? "blur" : row.photo_visibility === "public" ? "public" : "blur";
      const imageUrls = await createSignedImageUrls(
        adminClient,
        row.photo_paths,
        row.blur_paths,
        row.blur_thumb_path,
        photoVisibility,
        counters,
        row.members_only === true
      );
      return {
        id: row.id,
        sex: row.sex,
        display_nickname: row.display_nickname,
        is_phone_verified: phoneVerifiedByOwner.get(String(row.owner_user_id ?? "")) === true,
        age: row.age,
        region: row.region,
        height_cm: row.height_cm,
        job: row.job,
        training_years: row.training_years,
        ideal_type: isGuestPreview ? null : row.ideal_type,
        strengths_text: isGuestPreview ? null : row.strengths_text,
        photo_visibility: photoVisibility,
        total_3lift: row.total_3lift,
        percent_all: row.percent_all,
        is_3lift_verified: row.is_3lift_verified,
        image_urls: imageUrls,
        expires_at: row.expires_at,
        created_at: row.created_at,
        published_at: row.published_at,
        ...(row.instagram_spotlight_until ? {
          instagram_spotlight_until: row.instagram_spotlight_until,
          ...(row.instagram_spotlight_only ? { instagram_spotlight_only: true } : {}),
        } : {}),
      };
    })
  );

  console.log(
    `[signedUrl.guard] requestId=${requestId} rawCount=${counters.rawCount} exceeded=${counters.rawGuardExceeded} fallbackCount=${counters.rawGuardFallbackCount}`
  );
  console.log(
    `[signedUrl.stats] requestId=${requestId} signCalls=${counters.signCalls} cacheHit=${counters.cacheHit} cacheMiss=${counters.cacheMiss}`
  );
  const signedTotal = counters.cacheHit + counters.cacheMiss;
  const cacheHitRatePct = signedTotal > 0 ? Math.round((counters.cacheHit / signedTotal) * 1000) / 10 : 0;
  console.log(
    `[list.metrics] requestId=${requestId} path=/api/dating/cards/public cards=${items.length} rawSigned=${counters.rawCount} blurSigned=${counters.blurCount} cacheHitRatePct=${cacheHitRatePct} signCalls=${counters.signCalls}`
  );

  const lastItem = lastScannedRow;
  return NextResponse.json(
    {
      items,
      hasMore,
      nextCursorCreatedAt: hasMore && lastItem ? lastItem.published_at ?? "0001-01-01T00:00:00.000Z" : null,
      nextCursorId: hasMore && lastItem ? lastItem.id : null,
      previewOnly: isGuestPreview,
      audience,
    },
    {
      headers: personalizedNoStoreHeaders(),
    }
  );
}
