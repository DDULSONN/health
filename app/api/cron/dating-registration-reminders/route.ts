import { ensureCronAuthorized } from "@/lib/cron-auth";
import { OPEN_CARD_AUTO_REQUEUE_LIMIT } from "@/lib/dating-open";
import { sendDatingEmailToAddressDetailed } from "@/lib/dating-swipe";
import { appendMarketingEmailFooter, fetchMarketingUnsubscribedUserIds, fetchEmailMarketingExcludedUserIds } from "@/lib/marketing-email";
import { isSolapiPhoneOtpConfigured, sendSolapiTextMessage } from "@/lib/solapi-phone-verification";
import { createAdminClient } from "@/lib/supabase/server";
import { NextResponse } from "next/server";

const USER_PAGE_SIZE = 200;
const CHUNK_SIZE = 500;
const MAX_SEND_PER_RUN = 120;
const LOOKBACK_DAYS = 30;
const CAMPAIGN_KEY = "dating_registration_reminder";
const MAIL_LOG_TABLE = "admin_open_card_outreach_mail_logs";
const SMS_REMINDER_DELAY_HOURS = 24;

type ReminderReason = "profileless_integrated_registration" | "open_card_final_expired";
type SmsReminderReason = "open_card_final_expired_sms";

type AuthUserLite = {
  id: string;
  email: string;
  created_at: string | null;
  email_confirmed_at: string | null;
};

type ProfileLite = {
  user_id: string | null;
  nickname: string | null;
  role?: string | null;
  is_banned?: boolean | null;
  phone_verified?: boolean | null;
  phone_e164?: string | null;
};

type OpenCardLite = {
  id: string;
  owner_user_id: string | null;
  status: string | null;
  expires_at: string | null;
  auto_requeue_count?: number | null;
};

type OneOnOneCardLite = {
  user_id: string | null;
};

type ReminderRecipient = {
  userId: string;
  email: string;
  nickname: string | null;
  reason: ReminderReason;
  subject: string;
  body: string;
  meta: Record<string, unknown>;
  dedupeMeta: Record<string, unknown>;
};

type SmsReminderRecipient = {
  userId: string;
  phoneE164: string;
  reason: SmsReminderReason;
  text: string;
  meta: Record<string, unknown>;
  dedupeMeta: Record<string, unknown>;
};

type AdminClient = ReturnType<typeof createAdminClient>;

function isoHoursAgo(nowMs: number, hours: number) {
  return new Date(nowMs - hours * 60 * 60 * 1000).toISOString();
}

function getSiteUrl() {
  return (process.env.NEXT_PUBLIC_SITE_URL?.trim() || process.env.SITE_URL?.trim() || "https://helchang.com").replace(
    /\/+$/,
    ""
  );
}

function displayName(nickname: string | null | undefined) {
  const trimmed = String(nickname ?? "").trim();
  return trimmed || "회원";
}

function isMissingLogTableError(error: unknown) {
  if (!error || typeof error !== "object") return false;
  const code = "code" in error ? String(error.code ?? "").trim() : "";
  const message = "message" in error ? String(error.message ?? "").trim().toLowerCase() : "";
  return code === "42P01" || code === "PGRST205" || message.includes(MAIL_LOG_TABLE) || message.includes("schema cache");
}

async function fetchAllAuthUsers(admin: AdminClient) {
  const users: AuthUserLite[] = [];
  let page = 1;

  while (true) {
    const res = await admin.auth.admin.listUsers({ page, perPage: USER_PAGE_SIZE });
    if (res.error) throw new Error(`회원 목록을 불러오지 못했습니다. ${res.error.message}`);

    const batch = res.data?.users ?? [];
    for (const user of batch) {
      const id = String(user.id ?? "").trim();
      const email = String(user.email ?? "").trim();
      if (!id || !email) continue;
      users.push({
        id,
        email,
        created_at: user.created_at ?? null,
        email_confirmed_at: user.email_confirmed_at ?? null,
      });
    }

    if (batch.length < USER_PAGE_SIZE) break;
    page += 1;
  }

  return users;
}

async function fetchProfilesByUserIds(admin: AdminClient, userIds: string[]) {
  const profileByUserId = new Map<string, ProfileLite>();
  if (!userIds.length) return profileByUserId;

  for (let start = 0; start < userIds.length; start += CHUNK_SIZE) {
    const chunk = userIds.slice(start, start + CHUNK_SIZE);
    const res = await admin
      .from("profiles")
      .select("user_id,nickname,role,is_banned,phone_verified,phone_e164")
      .in("user_id", chunk);
    if (res.error) throw new Error(`프로필을 불러오지 못했습니다. ${res.error.message}`);

    for (const row of (res.data ?? []) as ProfileLite[]) {
      const userId = String(row.user_id ?? "").trim();
      if (userId) profileByUserId.set(userId, row);
    }
  }

  return profileByUserId;
}

async function fetchOpenCardsByUserIds(admin: AdminClient, userIds: string[]) {
  const cardsByUserId = new Map<string, OpenCardLite[]>();
  if (!userIds.length) return cardsByUserId;

  for (let start = 0; start < userIds.length; start += CHUNK_SIZE) {
    const chunk = userIds.slice(start, start + CHUNK_SIZE);
    const res = await admin
      .from("dating_cards")
      .select("id,owner_user_id,status,expires_at,auto_requeue_count")
      .in("owner_user_id", chunk);
    if (res.error) throw new Error(`오픈카드를 불러오지 못했습니다. ${res.error.message}`);

    for (const row of (res.data ?? []) as OpenCardLite[]) {
      const userId = String(row.owner_user_id ?? "").trim();
      if (!userId) continue;
      const rows = cardsByUserId.get(userId) ?? [];
      rows.push(row);
      cardsByUserId.set(userId, rows);
    }
  }

  return cardsByUserId;
}

async function fetchOneOnOneUserIds(admin: AdminClient, userIds: string[]) {
  const oneOnOneUserIds = new Set<string>();
  if (!userIds.length) return oneOnOneUserIds;

  for (let start = 0; start < userIds.length; start += CHUNK_SIZE) {
    const chunk = userIds.slice(start, start + CHUNK_SIZE);
    const res = await admin.from("dating_1on1_cards").select("user_id").in("user_id", chunk);
    if (res.error) throw new Error(`1대1 카드를 불러오지 못했습니다. ${res.error.message}`);

    for (const row of (res.data ?? []) as OneOnOneCardLite[]) {
      const userId = String(row.user_id ?? "").trim();
      if (userId) oneOnOneUserIds.add(userId);
    }
  }

  return oneOnOneUserIds;
}

async function hasSuccessfulLog(admin: AdminClient, userId: string, reason: ReminderReason, dedupeMeta: Record<string, unknown>) {
  const res = await admin
    .from(MAIL_LOG_TABLE)
    .select("id")
    .eq("campaign_key", CAMPAIGN_KEY)
    .eq("user_id", userId)
    .eq("success", true)
    .contains("meta", { reason, ...dedupeMeta })
    .limit(1);

  if (res.error) {
    if (isMissingLogTableError(res.error)) {
      throw new Error(`${MAIL_LOG_TABLE} 테이블이 없어 중복 발송 여부를 확인할 수 없습니다.`);
    }
    throw res.error;
  }

  return (res.data ?? []).length > 0;
}

async function hasSuccessfulLogBefore(
  admin: AdminClient,
  userId: string,
  reason: ReminderReason | SmsReminderReason,
  dedupeMeta: Record<string, unknown>,
  beforeIso?: string
) {
  let query = admin
    .from(MAIL_LOG_TABLE)
    .select("id")
    .eq("campaign_key", CAMPAIGN_KEY)
    .eq("user_id", userId)
    .eq("success", true)
    .contains("meta", { reason, ...dedupeMeta })
    .limit(1);

  if (beforeIso) query = query.lte("sent_at", beforeIso);

  const res = await query;
  if (res.error) {
    if (isMissingLogTableError(res.error)) {
      throw new Error(`${MAIL_LOG_TABLE} 테이블이 없어 중복 발송 여부를 확인할 수 없습니다.`);
    }
    throw res.error;
  }

  return (res.data ?? []).length > 0;
}

async function ensureMailLogTableAvailable(admin: AdminClient) {
  const res = await admin.from(MAIL_LOG_TABLE).select("id").limit(1);
  if (res.error) {
    if (isMissingLogTableError(res.error)) {
      throw new Error(`${MAIL_LOG_TABLE} 테이블이 없어 등록 알림 메일을 발송하지 않았습니다.`);
    }
    throw res.error;
  }
}

async function logSendResult(
  admin: AdminClient,
  input: {
    recipient: ReminderRecipient;
    success: boolean;
    providerStatus: number | null;
    providerError: string | null;
  }
) {
  const res = await admin.from(MAIL_LOG_TABLE).insert({
    campaign_key: CAMPAIGN_KEY,
    user_id: input.recipient.userId,
    email: input.recipient.email,
    subject: input.recipient.subject,
    success: input.success,
    provider: "resend",
    provider_status: input.providerStatus,
    provider_error: input.providerError,
    meta: {
      reason: input.recipient.reason,
      ...input.recipient.meta,
    },
  });

  if (res.error && !isMissingLogTableError(res.error)) {
    console.error("[cron dating-registration-reminders] log insert failed", res.error);
  }
}

async function logSmsSendResult(
  admin: AdminClient,
  input: {
    recipient: SmsReminderRecipient;
    success: boolean;
    providerError: string | null;
  }
) {
  const res = await admin.from(MAIL_LOG_TABLE).insert({
    campaign_key: CAMPAIGN_KEY,
    user_id: input.recipient.userId,
    email: null,
    subject: "오픈카드 재등록 문자",
    success: input.success,
    provider: "solapi_sms",
    provider_status: null,
    provider_error: input.providerError,
    meta: {
      reason: input.recipient.reason,
      ...input.recipient.meta,
    },
  });

  if (res.error && !isMissingLogTableError(res.error)) {
    console.error("[cron dating-registration-reminders] sms log insert failed", res.error);
  }
}

function buildProfilelessRegistrationMail(nickname: string | null) {
  const siteUrl = getSiteUrl();

  return {
    subject: "[광고] 짐툴 소개 프로필을 한 번에 등록해 보세요",
    body: [
      `${displayName(nickname)}님, 안녕하세요. 짐툴입니다.`,
      "",
      "아직 오픈카드와 1:1 매칭 프로필이 등록되지 않았어요.",
      "이제 사진과 기본 소개를 한 번만 작성하면 두 서비스에 맞게 나누어 등록할 수 있습니다.",
      "내 카드는 지원을 받고, 1:1 신청서는 추천 후보를 확인하는 데 사용돼요.",
      "",
      "오픈카드와 1:1 한 번에 작성하기",
      `${siteUrl}/onboarding/dating`,
    ].join("\n"),
  };
}

function buildExpiredOpenCardMail(nickname: string | null) {
  const siteUrl = getSiteUrl();
  return {
    subject: "[광고] 오픈카드를 다시 등록해 보세요",
    body: [
      `${displayName(nickname)}님, 안녕하세요. GymTools입니다.`,
      "",
      "등록하신 오픈카드가 공개 기간과 자동 재등록을 모두 마치고 내려갔습니다.",
      "새 오픈카드를 등록하면 다시 목록에 노출되고 지원을 받을 수 있어요.",
      "",
      "오픈카드 다시 등록하기",
      `${siteUrl}/community/dating/cards/new`,
    ].join("\n"),
  };
}

function buildNewUserRecipients(input: {
  users: AuthUserLite[];
  profilesByUserId: Map<string, ProfileLite>;
  openCardsByUserId: Map<string, OpenCardLite[]>;
  oneOnOneUserIds: Set<string>;
  nowMs: number;
}) {
  const minCreatedAt = isoHoursAgo(input.nowMs, LOOKBACK_DAYS * 24);
  const maxCreatedAt = isoHoursAgo(input.nowMs, 48);
  const recipients: ReminderRecipient[] = [];

  for (const user of input.users) {
    const createdAt = String(user.created_at ?? "");
    if (!createdAt || createdAt < minCreatedAt || createdAt > maxCreatedAt) continue;

    const profile = input.profilesByUserId.get(user.id);
    if (!user.email_confirmed_at || profile?.role === "admin" || profile?.is_banned === true) continue;

    const missingOpenCard = (input.openCardsByUserId.get(user.id) ?? []).length === 0;
    const missingOneOnOne = !input.oneOnOneUserIds.has(user.id);
    if (!missingOpenCard || !missingOneOnOne) continue;

    const mail = buildProfilelessRegistrationMail(profile?.nickname ?? null);

    recipients.push({
      userId: user.id,
      email: user.email,
      nickname: profile?.nickname ?? null,
      reason: "profileless_integrated_registration",
      subject: mail.subject,
      body: mail.body,
      meta: {
        missing_open_card: missingOpenCard,
        missing_one_on_one: missingOneOnOne,
        signup_created_at: createdAt,
      },
      dedupeMeta: {},
    });
  }

  return recipients;
}

async function fetchRecentlyFinalExpiredOpenCards(admin: AdminClient, nowMs: number) {
  const res = await admin
    .from("dating_cards")
    .select("id,owner_user_id,status,expires_at,auto_requeue_count")
    .eq("status", "expired")
    .gte("auto_requeue_count", OPEN_CARD_AUTO_REQUEUE_LIMIT)
    .gte("expires_at", isoHoursAgo(nowMs, LOOKBACK_DAYS * 24))
    .lte("expires_at", new Date(nowMs).toISOString())
    .order("expires_at", { ascending: false })
    .limit(1000);

  if (res.error) throw new Error(`만료 오픈카드를 불러오지 못했습니다. ${res.error.message}`);
  return (res.data ?? []) as OpenCardLite[];
}

function buildExpiredCardRecipients(input: {
  expiredCards: OpenCardLite[];
  usersById: Map<string, AuthUserLite>;
  profilesByUserId: Map<string, ProfileLite>;
  openCardsByUserId: Map<string, OpenCardLite[]>;
}) {
  const recipients: ReminderRecipient[] = [];
  const seenUserIds = new Set<string>();

  for (const card of input.expiredCards) {
    const userId = String(card.owner_user_id ?? "").trim();
    if (!userId || seenUserIds.has(userId)) continue;

    const user = input.usersById.get(userId);
    if (!user?.email) continue;

    const profile = input.profilesByUserId.get(userId);
    if (profile?.role === "admin") continue;

    const hasActiveOpenCard = (input.openCardsByUserId.get(userId) ?? []).some((row) => {
      const status = String(row.status ?? "").trim();
      return status === "pending" || status === "public" || status === "hidden";
    });
    if (hasActiveOpenCard) continue;

    const mail = buildExpiredOpenCardMail(profile?.nickname ?? null);
    seenUserIds.add(userId);
    recipients.push({
      userId,
      email: user.email,
      nickname: profile?.nickname ?? null,
      reason: "open_card_final_expired",
      subject: mail.subject,
      body: mail.body,
      meta: {
        card_id: card.id,
        expired_at: card.expires_at,
        auto_requeue_count: Number(card.auto_requeue_count ?? 0),
      },
      dedupeMeta: {
        card_id: card.id,
      },
    });
  }

  return recipients;
}

function buildExpiredOpenCardSmsText() {
  const siteUrl = getSiteUrl();
  return [
    "[짐툴] 이전 오픈카드를 그대로 다시 대기 등록할 수 있어요.",
    `${siteUrl}/community/dating/cards`,
    "무료수신거부: gymtools.kr@gmail.com",
  ].join("\n");
}

async function buildExpiredCardSmsRecipients(input: {
  admin: AdminClient;
  expiredCards: OpenCardLite[];
  profilesByUserId: Map<string, ProfileLite>;
  openCardsByUserId: Map<string, OpenCardLite[]>;
  unsubscribedUserIds: Set<string>;
  nowMs: number;
}) {
  const recipients: SmsReminderRecipient[] = [];
  const seenUserIds = new Set<string>();
  const emailSentBeforeIso = isoHoursAgo(input.nowMs, SMS_REMINDER_DELAY_HOURS);

  for (const card of input.expiredCards) {
    const userId = String(card.owner_user_id ?? "").trim();
    if (!userId || seenUserIds.has(userId) || input.unsubscribedUserIds.has(userId)) continue;

    const profile = input.profilesByUserId.get(userId);
    if (profile?.role === "admin") continue;
    if (profile?.phone_verified !== true) continue;

    const phoneE164 = String(profile.phone_e164 ?? "").trim();
    if (!phoneE164) continue;

    const hasActiveOpenCard = (input.openCardsByUserId.get(userId) ?? []).some((row) => {
      const status = String(row.status ?? "").trim();
      return status === "pending" || status === "public";
    });
    if (hasActiveOpenCard) continue;

    const dedupeMeta = { card_id: card.id };
    const emailSent = await hasSuccessfulLogBefore(
      input.admin,
      userId,
      "open_card_final_expired",
      dedupeMeta,
      emailSentBeforeIso
    );
    if (!emailSent) continue;

    const smsAlreadySent = await hasSuccessfulLogBefore(
      input.admin,
      userId,
      "open_card_final_expired_sms",
      dedupeMeta
    );
    if (smsAlreadySent) continue;

    seenUserIds.add(userId);
    recipients.push({
      userId,
      phoneE164,
      reason: "open_card_final_expired_sms",
      text: buildExpiredOpenCardSmsText(),
      meta: {
        card_id: card.id,
        expired_at: card.expires_at,
        auto_requeue_count: Number(card.auto_requeue_count ?? 0),
        email_delay_hours: SMS_REMINDER_DELAY_HOURS,
      },
      dedupeMeta,
    });
  }

  return recipients;
}

export async function GET(request: Request) {
  const authResponse = ensureCronAuthorized(request);
  if (authResponse) return authResponse;

  const admin = createAdminClient();
  const nowMs = Date.now();
  await ensureMailLogTableAvailable(admin);
  const users = await fetchAllAuthUsers(admin);
  const usersById = new Map(users.map((user) => [user.id, user]));
  const userIds = users.map((user) => user.id);

  const [profilesByUserId, openCardsByUserId, oneOnOneUserIds, expiredCards, unsubscribedUserIds] = await Promise.all([
    fetchProfilesByUserIds(admin, userIds),
    fetchOpenCardsByUserIds(admin, userIds),
    fetchOneOnOneUserIds(admin, userIds),
    fetchRecentlyFinalExpiredOpenCards(admin, nowMs),
    fetchMarketingUnsubscribedUserIds(admin, userIds, CAMPAIGN_KEY),
  ]);

  const candidates = [
    ...buildNewUserRecipients({
      users,
      profilesByUserId,
      openCardsByUserId,
      oneOnOneUserIds,
      nowMs,
    }),
    ...buildExpiredCardRecipients({
      expiredCards,
      usersById,
      profilesByUserId,
      openCardsByUserId,
    }),
  ].filter((recipient) => !unsubscribedUserIds.has(recipient.userId));
  const emailExcluded = await fetchEmailMarketingExcludedUserIds(admin, candidates.map((recipient) => recipient.userId), CAMPAIGN_KEY);
  const emailCandidates = candidates.filter((recipient) => !emailExcluded.has(recipient.userId));

  const smsCandidates = await buildExpiredCardSmsRecipients({
    admin,
    expiredCards,
    profilesByUserId,
    openCardsByUserId,
    unsubscribedUserIds,
    nowMs,
  });

  const results = {
    candidates: emailCandidates.length,
    sent: 0,
    skipped: 0,
    failed: 0,
    sms: {
      candidates: smsCandidates.length,
      sent: 0,
      skipped: 0,
      failed: 0,
    },
    by_reason: {
      profileless_integrated_registration: { candidates: 0, sent: 0, skipped: 0, failed: 0 },
      open_card_final_expired: { candidates: 0, sent: 0, skipped: 0, failed: 0 },
    } satisfies Record<ReminderReason, { candidates: number; sent: number; skipped: number; failed: number }>,
  };

  for (const recipient of emailCandidates) {
    results.by_reason[recipient.reason].candidates += 1;
  }

  let attemptedEmails = 0;
  let examinedEmails = 0;
  let deferredEmails = 0;
  for (const recipient of emailCandidates) {
    examinedEmails += 1;
    try {
      if (await hasSuccessfulLog(admin, recipient.userId, recipient.reason, recipient.dedupeMeta)) {
        results.skipped += 1;
        results.by_reason[recipient.reason].skipped += 1;
        continue;
      }
      if (attemptedEmails >= MAX_SEND_PER_RUN) {
        deferredEmails = emailCandidates.length - examinedEmails + 1;
        break;
      }
      attemptedEmails += 1;

      const mailBody = appendMarketingEmailFooter({
        body: recipient.body,
        userId: recipient.userId,
        email: recipient.email,
        campaignKey: CAMPAIGN_KEY,
      });
      const sendResult = await sendDatingEmailToAddressDetailed(recipient.email, recipient.subject, mailBody, {
        unsubscribe: { admin, campaignKey: CAMPAIGN_KEY },
        idempotencyKey: `${CAMPAIGN_KEY}:${recipient.reason}:${recipient.userId}:${String(recipient.meta.card_id ?? "signup")}`,
      });

      await logSendResult(admin, {
        recipient,
        success: sendResult.ok,
        providerStatus: sendResult.status ?? null,
        providerError: sendResult.error ?? null,
      });

      if (sendResult.ok) {
        results.sent += 1;
        results.by_reason[recipient.reason].sent += 1;
      } else {
        results.failed += 1;
        results.by_reason[recipient.reason].failed += 1;
      }
    } catch (error) {
      await logSendResult(admin, {
        recipient,
        success: false,
        providerStatus: null,
        providerError: error instanceof Error ? error.message : "UNKNOWN_ERROR",
      });
      console.error("[cron dating-registration-reminders] send failed", {
        userId: recipient.userId,
        reason: recipient.reason,
        error,
      });
      results.failed += 1;
      results.by_reason[recipient.reason].failed += 1;
    }
  }

  for (const recipient of smsCandidates.slice(0, MAX_SEND_PER_RUN)) {
    if (!isSolapiPhoneOtpConfigured()) {
      results.sms.skipped += 1;
      continue;
    }

    try {
      if (await hasSuccessfulLogBefore(admin, recipient.userId, recipient.reason, recipient.dedupeMeta)) {
        results.sms.skipped += 1;
        continue;
      }

      await sendSolapiTextMessage({
        phoneE164: recipient.phoneE164,
        text: recipient.text,
      });

      await logSmsSendResult(admin, {
        recipient,
        success: true,
        providerError: null,
      });
      results.sms.sent += 1;
    } catch (error) {
      await logSmsSendResult(admin, {
        recipient,
        success: false,
        providerError: error instanceof Error ? error.message : "UNKNOWN_ERROR",
      });
      console.error("[cron dating-registration-reminders] sms send failed", {
        userId: recipient.userId,
        reason: recipient.reason,
        error,
      });
      results.sms.failed += 1;
    }
  }

  if (smsCandidates.length > MAX_SEND_PER_RUN) {
    results.sms.skipped += smsCandidates.length - MAX_SEND_PER_RUN;
  }

  return NextResponse.json({ ok: true, results: { ...results, deferred: deferredEmails } });
}
