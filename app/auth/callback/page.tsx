"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { requestMetaRegistration } from "@/lib/meta-registration-client";
import { useRouter } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/client";
import { isEmailConfirmed } from "@/lib/auth-confirmed";
import { isValidReferralCode, normalizeReferralCode } from "@/lib/referral-code";
import { safeInternalPath } from "@/lib/safe-internal-path";
import { checkAccountRecoverySession } from "@/lib/account-recovery-client";
import { accountRecoveryNeedsRetry, authEmailError, clearConsumedAuthLink, readAuthHint, readAuthWithTimeout, recoveryEmailNotice, removeAuthHint, writeAuthHint, type AuthLinkAttempt } from "@/lib/auth-ui-recovery";
import { safeAccountRecoveryNext } from "@/lib/account-recovery";

const STORED_EMAIL_KEY = "recent_login_email";
const PENDING_REFERRAL_KEY = "pending_signup_referral";
const PENDING_REFERRAL_MAX_AGE_MS = 30 * 60 * 1000;
const CANONICAL_SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://helchang.com";
const IN_APP_UA_PATTERNS = ["kakaotalk", "instagram", "naver", "fban", "fbav", "line"];

type CallbackState = {
  next: string;
  email: string;
  code: string | null;
  tokenHash: string | null;
  otpType: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  error: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  referralCode: string | null;
  recovery: boolean;
};

type ViewState =
  | { kind: "processing" }
  | { kind: "success" }
  | { kind: "recovery"; detail: string };

function safeNextPath(input: string | null): string {
  return safeInternalPath(input);
}

function withPhoneVerificationGate(next: string): string {
  const safeNext = safeNextPath(next);
  if (safeNext.startsWith("/phone-verification")) return safeNext;
  return `/phone-verification?next=${encodeURIComponent(safeNext)}`;
}

function normalizeEmail(input: string | null): string {
  return (input ?? "").trim().toLowerCase();
}

function isInAppBrowser(ua: string): boolean {
  const lowered = ua.toLowerCase();
  return IN_APP_UA_PATTERNS.some((token) => lowered.includes(token));
}

function parseStateFromLocation(): CallbackState {
  const merged = new URLSearchParams(window.location.search);
  const hashRaw = window.location.hash.startsWith("#") ? window.location.hash.slice(1) : window.location.hash;

  if (hashRaw) {
    const hashParams = new URLSearchParams(hashRaw);
    for (const [key, value] of hashParams.entries()) {
      if (!merged.has(key) && value) merged.set(key, value);
    }
  }

  return {
    next: safeAccountRecoveryNext(merged.get("next")),
    email: normalizeEmail(merged.get("email")),
    code: merged.get("code"),
    tokenHash: merged.get("token_hash"),
    otpType: merged.get("type"),
    accessToken: merged.get("access_token"),
    refreshToken: merged.get("refresh_token"),
    error: merged.get("error"),
    errorCode: merged.get("error_code"),
    errorDescription: merged.get("error_description"),
    referralCode: normalizeReferralCode(merged.get("ref")) || null,
    recovery: merged.get("recovery") === "1",
  };
}

function readPendingReferralCode(): string | null {
  try {
    const raw = readAuthHint(PENDING_REFERRAL_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { code?: unknown; createdAt?: unknown };
    const code = normalizeReferralCode(parsed.code);
    const createdAt = Number(parsed.createdAt);
    if (!isValidReferralCode(code) || !Number.isFinite(createdAt) || Date.now() - createdAt > PENDING_REFERRAL_MAX_AGE_MS) {
      removeAuthHint(PENDING_REFERRAL_KEY);
      return null;
    }
    return code;
  } catch {
    removeAuthHint(PENDING_REFERRAL_KEY);
    return null;
  }
}

function buildCanonicalCallbackUrl(next: string, recovery = false): string {
  const url = new URL("/auth/callback", CANONICAL_SITE_URL);
  url.searchParams.set("next", safeNextPath(next));
  if (recovery) url.searchParams.set("recovery", "1");
  return url.toString();
}

function buildLoginHref(next: string, recovery = false): string {
  const params = new URLSearchParams();
  params.set("next", safeNextPath(next));
  if (recovery) {
    params.set("reason", "phone_already_used");
    params.set("tab", "otp");
    params.set("recovery", "1");
  }
  return `/login?${params.toString()}`;
}

export default function AuthCallbackPage() {
  const router = useRouter();
  const [state, setState] = useState<CallbackState | null>(null);
  const [viewState, setViewState] = useState<ViewState>({ kind: "processing" });
  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [inAppBrowser, setInAppBrowser] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const linkAttempt = useRef<AuthLinkAttempt | null>(null);

  useEffect(() => {
    let active = true;
    setViewState({ kind: "processing" });
    const parsed = parseStateFromLocation();
    setState(parsed);
    setInAppBrowser(isInAppBrowser(navigator.userAgent));

    const stored = normalizeEmail(readAuthHint(STORED_EMAIL_KEY));
    const seedEmail = parsed.recovery ? "" : parsed.email || stored;
    if (seedEmail) setEmail(seedEmail);

    (async () => {
      const supabase = createClient();
      const next = parsed.next || "/";
      const gatedNext = withPhoneVerificationGate(next);
      const referralCode = isValidReferralCode(parsed.referralCode)
        ? normalizeReferralCode(parsed.referralCode)
        : readPendingReferralCode();

      const claimReferral = async () => {
        if (!referralCode) return;
        try {
          const response = await fetch("/api/referrals/claim", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: referralCode }),
          });
          if (response.status < 500) {
            removeAuthHint(PENDING_REFERRAL_KEY);
          }
        } catch (claimError) {
          console.error("[auth/callback] referral claim failed", claimError);
        }
      };

      const finalizeSuccess = async () => {
        const {
          data: { session },
        } = await readAuthWithTimeout(() => supabase.auth.getSession());
        if (!active) return;

        if (session) {
          if (parsed.recovery) {
            const recoveryCheck = await checkAccountRecoverySession();
            if (!active) return;
            if (!recoveryCheck.ok) {
              if (accountRecoveryNeedsRetry(recoveryCheck.code)) {
                setViewState({ kind: "recovery", detail: "recovery_verification_failed" });
                return;
              }
              const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
              const mismatch = recoveryCheck.code === "RECOVERY_ACCOUNT_MISMATCH";
              const expired = recoveryCheck.code === "RECOVERY_SESSION_EXPIRED";
              setViewState({
                kind: "recovery",
                detail: signOutError
                  ? "recovery_signout_failed"
                  : mismatch
                    ? "recovery_account_mismatch"
                    : expired
                      ? "recovery_session_expired"
                      : "recovery_verification_failed",
              });
              return;
            }
          }
          await claimReferral();
          const signupConsentToken = new URLSearchParams(window.location.search).get("signup_consent") ?? session.user.user_metadata?.signup_email_consent_token;
          if (!parsed.recovery && typeof signupConsentToken === "string") {
            await fetch("/api/signup/email-marketing", {
              method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "record", token: signupConsentToken }),
              signal: AbortSignal.timeout(4000),
            }).then(requestMetaRegistration).catch(() => null);
          }
          if (active) router.replace(gatedNext);
          return;
        }

        setViewState({ kind: "success" });
      };

      const hasConfirmedUser = async () => {
        const {
          data: { user },
        } = await readAuthWithTimeout(() => supabase.auth.getUser());
        return Boolean(user && isEmailConfirmed(user));
      };

      const exchangeLink = (key: string, exchange: () => AuthLinkAttempt["promise"]) => {
        if (linkAttempt.current?.key !== key) linkAttempt.current = { key, promise: exchange() };
        return linkAttempt.current.promise;
      };

      if (parsed.recovery && (parsed.errorCode || parsed.error)) {
        setViewState({ kind: "recovery", detail: (parsed.errorCode || parsed.error || "auth_link_invalid").toLowerCase() });
        return;
      }

      const {
        data: { session: initialSession },
      } = await readAuthWithTimeout(() => supabase.auth.getSession());
      if (!active) return;
      // The SDK consumes PKCE/implicit callbacks itself, but never token_hash links.
      // A still-present code or email token must not fall back to a different cached account.
      const pendingCode = parsed.code && new URLSearchParams(window.location.search).has("code");
      const pendingEmailToken = parsed.tokenHash && parsed.otpType;
      const pendingAccessToken = parsed.accessToken && parsed.refreshToken && parseStateFromLocation().accessToken;
      if (initialSession && !pendingCode && !pendingEmailToken && !pendingAccessToken) {
        await finalizeSuccess();
        return;
      }

      if (!pendingCode && !pendingEmailToken && !pendingAccessToken && await hasConfirmedUser()) {
        await finalizeSuccess();
        return;
      }

      if (pendingCode && parsed.code) {
        const code = parsed.code;
        const { error } = await exchangeLink(`code:${code}`, () => supabase.auth.exchangeCodeForSession(code));
        if (!active) return;
        if (error) {
          setViewState({ kind: "recovery", detail: error.code || "auth_link_invalid" });
          return;
        }
        clearConsumedAuthLink();
        const {
          data: { session: afterCodeSession },
        } = await readAuthWithTimeout(() => supabase.auth.getSession());
        if (!active) return;
        if (afterCodeSession || (await hasConfirmedUser())) {
          await finalizeSuccess();
          return;
        }
      }

      if (parsed.tokenHash && parsed.otpType) {
        const tokenHash = parsed.tokenHash;
        const { error } = await exchangeLink(`otp:${parsed.otpType}:${tokenHash}`, () => supabase.auth.verifyOtp({
          token_hash: tokenHash,
          type: parsed.otpType as EmailOtpType,
        }));
        if (!active) return;
        if (error) {
          setViewState({ kind: "recovery", detail: error.code || "auth_link_invalid" });
          return;
        }
        clearConsumedAuthLink();
        const {
          data: { session: afterOtpSession },
        } = await readAuthWithTimeout(() => supabase.auth.getSession());
        if (!active) return;
        if (afterOtpSession || (await hasConfirmedUser())) {
          await finalizeSuccess();
          return;
        }
      }

      if (pendingAccessToken && parsed.accessToken && parsed.refreshToken) {
        const accessToken = parsed.accessToken;
        const refreshToken = parsed.refreshToken;
        const { error } = await exchangeLink(`session:${accessToken}`, () => supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        }));
        if (!active) return;
        if (error) {
          setViewState({ kind: "recovery", detail: error.code || "auth_link_invalid" });
          return;
        }
        clearConsumedAuthLink();
        const {
          data: { session: afterTokenSession },
        } = await readAuthWithTimeout(() => supabase.auth.getSession());
        if (!active) return;
        if (afterTokenSession || (await hasConfirmedUser())) {
          await finalizeSuccess();
          return;
        }
      }

      const {
        data: { session: finalSession },
      } = await readAuthWithTimeout(() => supabase.auth.getSession());
      if (!active) return;
      if (finalSession || (await hasConfirmedUser())) {
        await finalizeSuccess();
        return;
      }

      const detail = parsed.errorCode?.toLowerCase() ?? parsed.error?.toLowerCase() ?? "";
      setViewState({ kind: "recovery", detail });
    })().catch(() => {
      if (active) setViewState({ kind: "recovery", detail: "auth_check_failed" });
    });
    return () => { active = false; };
  }, [router, checkAttempt]);

  const gatedNext = withPhoneVerificationGate(state?.next ?? "/");

  const recoveryMessage = useMemo(() => {
    if (!state || viewState.kind !== "recovery") return "";

    if (viewState.detail === "otp_expired" || viewState.detail === "access_denied") {
      if (state.recovery) return "인증 링크가 만료됐거나 이미 사용됐어요. 가입했던 이메일로 새 로그인 링크를 받아 주세요.";
      return "인증 링크가 만료됐거나 이미 사용됐어요. 계정은 만들어졌을 수 있으니 로그인해 주세요.";
    }

    if (viewState.detail === "auth_link_invalid" || /flow_state|code_verifier|pkce/.test(viewState.detail)) {
      return "이 브라우저에서 인증 링크를 확인하지 못했어요. 아래에서 새 링크를 받아 같은 브라우저에서 열어 주세요.";
    }

    if (viewState.detail === "recovery_account_mismatch") {
      return "선택한 계정에는 기존 휴대폰 인증이 없습니다. 예전에 사용한 다른 계정으로 로그인해 주세요.";
    }

    if (viewState.detail === "recovery_signout_failed") {
      return "계정을 다시 선택할 준비를 하지 못했어요. 브라우저를 새로고침한 뒤 다시 시도해 주세요.";
    }

    if (viewState.detail === "recovery_session_expired") {
      return "계정 찾기 확인 시간이 지났어요. 휴대폰 인증 화면에서 다시 계정 찾기를 시작해 주세요.";
    }

    if (viewState.detail === "recovery_verification_failed" || viewState.detail === "auth_check_failed") {
      return "계정 확인이 일시적으로 지연되고 있어요. 아래에서 확인을 다시 시도해 주세요.";
    }

    if (state.errorDescription) return state.errorDescription;
    return "인증 링크를 확인하지 못했어요. 계정이 이미 준비됐을 수 있으니 로그인해 주세요.";
  }, [state, viewState]);

  const handleResend = async () => {
    const normalized = normalizeEmail(email);
    if (!normalized) {
      setMessage("이메일을 입력해 주세요.");
      return;
    }

    setSending(true);
    setMessage(null);

    try {
      const supabase = createClient();
      const callbackUrl = buildCanonicalCallbackUrl(gatedNext, state?.recovery === true);
      const isSignupLink = state?.otpType === "signup";
      const { error } = isSignupLink
        ? await supabase.auth.resend({
            type: "signup",
            email: normalized,
            options: {
              emailRedirectTo: callbackUrl,
            },
          })
        : await supabase.auth.signInWithOtp({
            email: normalized,
            options: {
              emailRedirectTo: callbackUrl,
              shouldCreateUser: state?.recovery !== true,
            },
          });

      const recoveryNotice = state?.recovery && !isSignupLink && recoveryEmailNotice(error);
      if (recoveryNotice || error) {
        setMessage(recoveryNotice || authEmailError(error?.message ?? ""));
        return;
      }

      writeAuthHint(STORED_EMAIL_KEY, normalized);
      setMessage("인증 메일을 보냈어요. 인앱 브라우저에서 실패하면 Safari/Chrome으로 열어주세요.");
    } catch (e) {
      setMessage(authEmailError(e instanceof Error ? e.message : ""));
    } finally {
      setSending(false);
    }
  };

  const handleOpenExternal = () => {
    const href = window.location.href;
    const ua = navigator.userAgent.toLowerCase();

    if (ua.includes("android")) {
      const withoutProtocol = href.replace(/^https?:\/\//, "");
      window.location.href = `intent://${withoutProtocol}#Intent;scheme=https;package=com.android.chrome;end`;
      return;
    }

    window.open(href, "_blank", "noopener,noreferrer");
  };

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setMessage("현재 링크를 복사했어요.");
    } catch {
      setMessage("링크 복사에 실패했어요. 주소창에서 직접 복사해 주세요.");
    }
  };

  if (!state || viewState.kind === "processing") {
    return (
      <main className="max-w-sm mx-auto px-4 py-20">
        <p className="text-sm text-neutral-500 text-center">인증 상태를 확인하고 있어요...</p>
      </main>
    );
  }

  if (viewState.kind === "success") {
    return (
      <main className="max-w-sm mx-auto px-4 py-16">
        <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4">
          <h1 className="text-base font-semibold text-emerald-900">이메일 인증 완료!</h1>
          <p className="mt-1 text-sm text-emerald-800">로그인 후 휴대폰 인증까지 완료하면 바로 이용할 수 있어요.</p>

          <div className="mt-4 grid grid-cols-1 gap-2">
            <Link
              href={buildLoginHref(gatedNext, state.recovery)}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-emerald-600 text-white text-sm font-medium"
            >
              로그인하러 가기
            </Link>
            <Link
              href="/"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-emerald-300 bg-white text-emerald-900 text-sm font-medium"
            >
              홈으로
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-sm mx-auto px-4 py-16">
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4">
        <h1 className="text-base font-semibold text-amber-900">이메일 인증 확인</h1>
        <p className="mt-1 text-sm text-amber-800">{recoveryMessage}</p>

        <div className="mt-3 grid grid-cols-1 gap-2">
          {(viewState.detail === "recovery_verification_failed" || viewState.detail === "auth_check_failed") && (
            <button type="button" onClick={() => setCheckAttempt(value => value + 1)}
              className="min-h-[44px] rounded-lg bg-amber-600 text-sm font-medium text-white">
              계정 확인 다시 시도
            </button>
          )}
          <Link
            href={buildLoginHref(gatedNext, state.recovery)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-amber-600 text-white text-sm font-medium"
          >
            로그인하러 가기
          </Link>

          <label htmlFor="callback-email" className="text-xs text-amber-900">
            이메일
          </label>
          <input
            id="callback-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            autoComplete="email"
            className="w-full min-h-[44px] rounded-lg border border-amber-300 bg-white px-3 text-sm"
          />
          <button
            type="button"
            onClick={handleResend}
            disabled={sending}
            className="w-full min-h-[44px] rounded-lg border border-amber-300 bg-white text-amber-900 text-sm font-medium disabled:opacity-50"
          >
            {sending ? "재발송 중..." : "인증 메일 다시 받기"}
          </button>
          {message && <p className="text-xs text-amber-900">{message}</p>}

          {inAppBrowser && (
            <>
              <p className="text-xs text-amber-800">인앱 브라우저에서는 실패할 수 있어요. Safari/Chrome으로 열어주세요.</p>
              <button
                type="button"
                onClick={handleOpenExternal}
                className="min-h-[42px] rounded-lg bg-amber-600 text-white text-sm font-medium"
              >
                Safari/Chrome으로 열기
              </button>
              <button
                type="button"
                onClick={handleCopyLink}
                className="min-h-[42px] rounded-lg border border-amber-300 bg-white text-amber-900 text-sm font-medium"
              >
                링크 복사
              </button>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
