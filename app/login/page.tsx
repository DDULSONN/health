"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { datingAuthDestination, signupHrefForLogin } from "@/lib/dating-auth-return";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { isEmailConfirmed } from "@/lib/auth-confirmed";
import { safeInternalPath } from "@/lib/safe-internal-path";
import { checkAccountRecoverySession } from "@/lib/account-recovery-client";
import { getVerifiedLoginUser } from "@/lib/verified-login-user";
import { buildAccountRecoveryHref, buildPasswordResetHref, safeAccountRecoveryNext } from "@/lib/account-recovery";
import { accountRecoveryNeedsRetry, authEmailError, readAuthWithTimeout, recoveryEmailNotice, writeAuthHint } from "@/lib/auth-ui-recovery";
import InAppAuthNotice from "@/components/InAppAuthNotice";
import { chromeLoginIntent, isInAppAuthBrowser } from "@/lib/in-app-auth-browser";

const STORED_EMAIL_KEY = "recent_login_email";
const CANONICAL_SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? "https://helchang.com";

type AuthMode = "social" | "password" | "otp";
type SocialProvider = "google" | "apple";

function safeNextPath(input: string | null): string {
  return safeInternalPath(input);
}

function buildCanonicalCallbackUrl(next: string): string {
  const url = new URL("/auth/callback", CANONICAL_SITE_URL);
  url.searchParams.set("next", safeNextPath(next));
  return url.toString();
}

function mapPasswordLoginError(message: string): { text: string; unconfirmed: boolean } {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) {
    return { text: "이메일 또는 비밀번호가 올바르지 않습니다.", unconfirmed: false };
  }
  if (lower.includes("email not confirmed") || lower.includes("email_not_confirmed")) {
    return { text: "메일 인증이 필요합니다. 인증 후 로그인해 주세요.", unconfirmed: true };
  }
  if (lower.includes("invalid email")) {
    return { text: "이메일 형식이 올바르지 않습니다.", unconfirmed: false };
  }
  return { text: message, unconfirmed: false };
}

function mapSocialAuthError(providerLabel: string, message: string) {
  const lower = message.toLowerCase();
  if (lower.includes("provider") || lower.includes("unsupported") || lower.includes("not enabled")) {
    return `${providerLabel} 로그인이 아직 준비되지 않았습니다. 잠시 후 다시 시도해 주세요.`;
  }
  return message;
}

function LoginContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const next = safeAccountRecoveryNext(searchParams.get("next") ?? searchParams.get("redirect") ?? "/community/dating/cards");
  const destination = datingAuthDestination(next);
  const tabParam = searchParams.get("tab");
  const resetParam = searchParams.get("reset");
  const recoveryParam = searchParams.get("recovery");
  const isRecoveryFlow = recoveryParam === "1";
  const reasonParam = searchParams.get("reason");
  const errorParam = searchParams.get("error");
  const errorCode = searchParams.get("error_code")?.toLowerCase() ?? null;
  const errorDescription = searchParams.get("error_description");

  const [mode, setMode] = useState<AuthMode>(
    tabParam === "password" ? "password" : tabParam === "otp" ? "otp" : "social"
  );
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  const [socialLoading, setSocialLoading] = useState<SocialProvider | null>(null);
  const [otpLoading, setOtpLoading] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [resendConfirmLoading, setResendConfirmLoading] = useState(false);

  const [inAppBrowser, setInAppBrowser] = useState(false);
  const [androidOrigin, setAndroidOrigin] = useState("");
  const [sessionChecking, setSessionChecking] = useState(true);
  const [canResendConfirm, setCanResendConfirm] = useState(false);
  const [sessionAttempt, setSessionAttempt] = useState(0);
  const [recoveryRetry, setRecoveryRetry] = useState(false);

  const callbackUrl = useMemo(() => {
    const url = new URL(buildCanonicalCallbackUrl(next));
    if (isRecoveryFlow) url.searchParams.set("recovery", "1");
    return url.toString();
  }, [isRecoveryFlow, next]);

  const isOtpExpired = errorCode === "otp_expired";
  const isFlowStateMissing = errorCode === "flow_state_missing";

  const finishPasswordRecoveryLogin = useCallback(async (
    supabase: ReturnType<typeof createClient>,
    isCurrent: () => boolean = () => true,
  ) => {
    if (!isRecoveryFlow) return true;
    const recoveryCheck = await checkAccountRecoverySession();
    // A superseded page check must not sign out a more recent login attempt.
    if (!isCurrent()) return false;
    if (recoveryCheck.ok) return true;

    if (accountRecoveryNeedsRetry(recoveryCheck.code)) {
      setRecoveryRetry(true);
      setError("기존 계정 확인이 지연되고 있어요. 다시 로그인할 필요 없이 아래에서 확인을 다시 시도해 주세요.");
      return false;
    }

    const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
    if (signOutError) {
      setError("계정을 다시 선택할 준비를 하지 못했어요. 새로고침한 뒤 다시 시도해 주세요.");
    } else if (recoveryCheck.code === "RECOVERY_ACCOUNT_MISMATCH") {
      setError("이 계정은 해당 휴대폰 번호로 인증된 기존 계정이 아닙니다. 다른 계정으로 로그인해 주세요.");
    } else if (recoveryCheck.code === "RECOVERY_SESSION_EXPIRED") {
      setError("계정 찾기 확인 시간이 지났어요. 휴대폰 인증 화면에서 다시 시작해 주세요.");
    } else {
      setError("기존 계정 확인이 일시적으로 지연되고 있어요. 잠시 후 다시 시도해 주세요.");
    }
    return false;
  }, [isRecoveryFlow]);

  const initialErrorMessage = useMemo(() => {
    if (isOtpExpired) return "로그인 링크가 만료되었거나 이미 사용됐어요. 다시 보내드릴게요.";
    if (isFlowStateMissing) {
      return "세션 정보가 사라졌습니다. 브라우저를 유지한 상태로 다시 시도해 주세요.";
    }
    if (errorDescription) return errorDescription;
    if (errorCode) return `로그인 오류가 발생했습니다. (${errorCode})`;
    if (errorParam) return errorParam;
    return null;
  }, [errorCode, errorDescription, errorParam, isFlowStateMissing, isOtpExpired]);

  useEffect(() => {
    let active = true;
    let redirectTimer: ReturnType<typeof setTimeout> | undefined;
    setSessionChecking(true);
    setRecoveryRetry(false);
    try {
      const stored = window.localStorage.getItem(STORED_EMAIL_KEY);
      // Do not prefill a potentially different account during account recovery.
      if (!isRecoveryFlow && stored) setEmail(stored);
    } catch {
      // A blocked browser storage must not stop Auth validation.
    }
    const agent = navigator.userAgent;
    const embedded = isInAppAuthBrowser(agent);
    setInAppBrowser(embedded);
    setAndroidOrigin(embedded && /android/i.test(agent) ? window.location.origin : "");

    (async () => {
      try {
        const supabase = createClient();
        const user = await readAuthWithTimeout(() => getVerifiedLoginUser(supabase));
        if (!active) return;

        if (user && isEmailConfirmed(user)) {
          if (!(await finishPasswordRecoveryLogin(supabase, () => active))) return;
          if (!active) return;
          setError(null);
          setSuccess("이미 로그인되어 있습니다. 이동 중...");
          redirectTimer = setTimeout(() => { if (active) router.replace(next || "/"); }, 700);
          return;
        }

        if (user && !isEmailConfirmed(user)) {
          router.replace(`/verify-email?next=${encodeURIComponent(next || "/")}`);
          return;
        }

        setError(initialErrorMessage);
      } catch {
        if (!active) return;
        // Do not sign active members out for a temporary network/Auth outage.
        setError("로그인 상태 확인이 지연되고 있어요. 잠시 후 다시 시도해 주세요.");
        setRecoveryRetry(true);
      } finally {
        if (active) setSessionChecking(false);
      }
    })();
    return () => { active = false; clearTimeout(redirectTimer); };
  }, [finishPasswordRecoveryLogin, initialErrorMessage, isRecoveryFlow, next, router, sessionAttempt]);

  useEffect(() => {
    if (tabParam === "password") setMode("password");
    if (tabParam === "otp") setMode("otp");
    if (tabParam === "google" || tabParam === "apple" || tabParam === "social") setMode("social");
  }, [tabParam]);

  const sendMagicLink = async () => {
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError("이메일을 입력해 주세요.");
      return;
    }

    setOtpLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const supabase = createClient();
      const { error: authError } = await supabase.auth.signInWithOtp({
        email: normalized,
        options: {
          emailRedirectTo: callbackUrl,
          shouldCreateUser: !isRecoveryFlow,
        },
      });

      const recoveryNotice = isRecoveryFlow && recoveryEmailNotice(authError);
      if (recoveryNotice) {
        setSuccess(recoveryNotice);
        return;
      }
      if (authError) {
        setError(authEmailError(authError.message));
        return;
      }

      writeAuthHint(STORED_EMAIL_KEY, normalized);
      setSuccess("로그인 링크를 보냈습니다. 메일 링크 클릭 시 바로 로그인됩니다(유효시간 10분).");
    } catch (e) {
      setError(authEmailError(e instanceof Error ? e.message : ""));
    } finally {
      setOtpLoading(false);
    }
  };

  const handleSocialLogin = async (provider: SocialProvider) => {
    if (inAppBrowser || isInAppAuthBrowser(navigator.userAgent)) return;
    const providerLabel = provider === "apple" ? "Apple" : "Google";
    setSocialLoading(provider);
    setError(null);
    setSuccess(null);

    try {
      const supabase = createClient();
      const { error: authError } = await supabase.auth.signInWithOAuth({
        provider,
        options: {
          redirectTo: callbackUrl,
        },
      });
      if (authError) {
        setError(mapSocialAuthError(providerLabel, authError.message));
        setSocialLoading(null);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : `${providerLabel} 로그인 중 오류가 발생했습니다.`);
      setSocialLoading(null);
    }
  };

  const handlePasswordLogin = async () => {
    const normalized = email.trim().toLowerCase();
    if (!normalized || !password.trim()) {
      setError("이메일과 비밀번호를 입력해 주세요.");
      return;
    }

    setPasswordLoading(true);
    setError(null);
    setSuccess(null);
    setCanResendConfirm(false);

    try {
      const supabase = createClient();
      const { error: authError } = await supabase.auth.signInWithPassword({
        email: normalized,
        password,
      });

      if (authError) {
        const mapped = mapPasswordLoginError(authError.message);
        setError(mapped.text);
        setCanResendConfirm(mapped.unconfirmed);
        return;
      }

      if (!(await finishPasswordRecoveryLogin(supabase))) return;

      writeAuthHint(STORED_EMAIL_KEY, normalized);
      setSuccess("로그인되었습니다. 이동 중...");
      setTimeout(() => router.replace(next || "/"), 700);
    } catch (e) {
      setError(e instanceof Error ? e.message : "비밀번호 로그인에 실패했습니다.");
    } finally {
      setPasswordLoading(false);
    }
  };

  const handleResendConfirmEmail = async () => {
    const normalized = email.trim().toLowerCase();
    if (!normalized) {
      setError("이메일을 입력해 주세요.");
      return;
    }

    setResendConfirmLoading(true);
    setError(null);
    setSuccess(null);

    try {
      const supabase = createClient();
      const { error: resendError } = await supabase.auth.resend({
        type: "signup",
        email: normalized,
        options: {
          emailRedirectTo: callbackUrl,
        },
      });

      if (resendError) {
        setError(resendError.message);
        return;
      }

      setSuccess("인증 메일을 다시 보냈습니다. 메일함을 확인해 주세요.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "인증 메일 재발송에 실패했습니다.");
    } finally {
      setResendConfirmLoading(false);
    }
  };

  if (sessionChecking) {
    return (
      <main className="max-w-sm mx-auto px-4 py-16">
        <p className="text-neutral-400 text-center">로그인 상태 확인 중...</p>
      </main>
    );
  }

  if (success === "이미 로그인되어 있습니다. 이동 중..." || success === "로그인되었습니다. 이동 중...") {
    return (
      <main className="max-w-sm mx-auto px-4 py-16 flex items-center justify-center min-h-[70vh]">
        <p className="text-sm text-emerald-700 bg-emerald-50 rounded-xl p-4 w-full text-center">✅ {success}</p>
      </main>
    );
  }

  return (
    <main className="max-w-sm mx-auto px-4 py-16 flex flex-col items-center min-h-[70vh] justify-center">
      <h1 className="text-2xl font-bold text-neutral-900 mb-2">로그인</h1>
      <p className="text-sm text-neutral-500 mb-6 text-center">
        {destination ? `로그인하면 ${destination}으로 돌아가요.` : "로그인하고 프로필과 매칭을 확인하세요."}
      </p>

      {error && <p className="text-sm text-red-600 bg-red-50 rounded-xl p-3 mb-4 w-full text-center">{error}</p>}
      {recoveryRetry && <button type="button" onClick={() => setSessionAttempt(value => value + 1)}
        className="mb-4 min-h-[44px] w-full rounded-xl border border-neutral-300 text-sm font-semibold">
        계정 확인 다시 시도
      </button>}
      {success && <p className="text-sm text-emerald-700 bg-emerald-50 rounded-xl p-3 mb-4 w-full text-center">{success}</p>}
      {tabParam === "password" && resetParam === "success" && (
        <p className="text-sm text-emerald-700 bg-emerald-50 rounded-xl p-3 mb-4 w-full text-center">
          비밀번호가 변경되었습니다. 새 비밀번호로 로그인해 주세요.
        </p>
      )}
      {tabParam === "password" && resetParam === "1" && (
        <p className="text-xs text-amber-800 bg-amber-50 rounded-xl p-3 mb-4 w-full text-center">
          비밀번호를 잊으셨다면 아래 `비밀번호를 잊으셨나요?` 링크를 눌러 재설정하세요.
        </p>
      )}
      {(isRecoveryFlow || reasonParam === "phone_already_used") && (
        <div className="mb-4 w-full rounded-xl border border-amber-200 bg-amber-50 p-3 text-left">
          <p className="text-sm font-bold text-amber-950">기존 계정으로 로그인해 주세요</p>
          <p className="mt-1 text-xs leading-5 text-amber-800">
            휴대폰 인증을 마친 Google·Apple 계정 또는 이메일로 로그인하면 이전 프로필을 그대로 이용할 수 있어요.
          </p>
          {isRecoveryFlow && (
            <p className="mt-1 text-xs leading-5 text-amber-700">
              이메일 링크는 가입한 주소로만 보내요. 이 브라우저에서 링크를 열어 주세요.
            </p>
          )}
        </div>
      )}

      {inAppBrowser && mode === "social" && <div className="mb-4 w-full">
        <InAppAuthNotice action="로그인" browserHref={androidOrigin && !isRecoveryFlow && !errorCode && !errorParam ? chromeLoginIntent(androidOrigin, next) ?? undefined : undefined} />
      </div>}

      {(isOtpExpired || isFlowStateMissing) && (
        <button
          type="button"
          onClick={sendMagicLink}
          disabled={otpLoading}
          className="w-full mb-4 min-h-[44px] rounded-lg bg-amber-600 text-white text-sm font-medium disabled:opacity-50"
        >
          {otpLoading ? "재전송 중..." : "로그인 링크 다시 보내기"}
        </button>
      )}

      <div className="w-full grid grid-cols-3 rounded-xl border border-neutral-200 overflow-hidden mb-2">
        <button type="button" aria-pressed={mode === "social"} onClick={() => setMode("social")} className={`min-h-[46px] text-xs font-medium ${mode === "social" ? "bg-emerald-600 text-white" : "bg-white text-neutral-700"}`}>소셜 로그인</button>
        <button type="button" aria-pressed={mode === "password"} onClick={() => setMode("password")} className={`min-h-[46px] text-xs font-medium ${mode === "password" ? "bg-emerald-600 text-white" : "bg-white text-neutral-700"}`}>이메일/비밀번호</button>
        <button type="button" aria-pressed={mode === "otp"} onClick={() => setMode("otp")} className={`min-h-[46px] text-xs font-medium ${mode === "otp" ? "bg-emerald-600 text-white" : "bg-white text-neutral-700"}`}>이메일 링크</button>
      </div>

      <p className="w-full text-[11px] text-neutral-500 mb-4 text-left">
        {mode === "social" && (isRecoveryFlow && (tabParam === "google" || tabParam === "apple")
          ? `가입할 때 사용한 ${tabParam === "google" ? "Google" : "Apple"} 계정을 선택해 주세요.`
          : "Google 또는 Apple 계정으로 빠르게 로그인")}
        {mode === "password" && "이메일/비밀번호: 가장 일반적인 로그인"}
        {mode === "otp" && "비밀번호 없이 이메일로 로그인해요."}
      </p>

      <div className="w-full space-y-2">
        {(mode === "password" || mode === "otp") && (
          <>
            <label htmlFor="email" className="text-sm text-neutral-700 font-medium">이메일</label>
            <input
              id="email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              className="w-full min-h-[48px] px-3 rounded-xl border border-neutral-300 text-neutral-900"
            />
          </>
        )}

        {mode === "social" && (
          <>
            <button
              type="button"
              onClick={() => handleSocialLogin("google")}
              disabled={Boolean(socialLoading) || inAppBrowser}
              className="w-full min-h-[52px] rounded-xl border-2 border-neutral-200 bg-white text-neutral-800 font-medium disabled:opacity-50"
            >
              {socialLoading === "google" ? "Google 로그인 중..." : "Google로 로그인"}
            </button>
            <button
              type="button"
              onClick={() => handleSocialLogin("apple")}
              disabled={Boolean(socialLoading) || inAppBrowser}
              className="w-full min-h-[52px] rounded-xl bg-neutral-950 text-white font-medium disabled:opacity-50"
            >
              {socialLoading === "apple" ? "Apple 로그인 중..." : "Apple로 로그인"}
            </button>
          </>
        )}

        {mode === "password" && (
          <>
            <label htmlFor="password" className="text-sm text-neutral-700 font-medium">비밀번호</label>
            <input
              id="password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="비밀번호"
              autoComplete="current-password"
              className="w-full min-h-[48px] px-3 rounded-xl border border-neutral-300 text-neutral-900"
            />
            <button
              type="button"
              onClick={handlePasswordLogin}
              disabled={passwordLoading}
              className="w-full min-h-[52px] rounded-xl bg-emerald-600 text-white font-medium disabled:opacity-50"
            >
              {passwordLoading ? "로그인 중..." : "이메일/비밀번호 로그인"}
            </button>
            {canResendConfirm && (
              <button
                type="button"
                onClick={handleResendConfirmEmail}
                disabled={resendConfirmLoading}
                className="w-full min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 text-amber-800 text-sm font-medium disabled:opacity-50"
              >
                {resendConfirmLoading ? "재전송 중..." : "인증 메일 다시 보내기"}
              </button>
            )}
            <Link href={isRecoveryFlow ? buildPasswordResetHref(next) : `/auth/reset-password?next=${encodeURIComponent(next)}`} className="block text-xs text-emerald-700 underline text-center pt-1">
              비밀번호를 잊으셨나요?
            </Link>
          </>
        )}

        {mode === "otp" && (
          <>
            <p className="text-xs text-neutral-500">메일 링크 클릭 시 바로 로그인됩니다(유효시간 10분)</p>
            <button
              type="button"
              onClick={sendMagicLink}
              disabled={otpLoading}
              className="w-full min-h-[52px] rounded-xl bg-emerald-600 text-white font-medium disabled:opacity-50"
            >
              {otpLoading ? "전송 중..." : "로그인 링크 보내기"}
            </button>
          </>
        )}
      </div>

      <Link href={buildAccountRecoveryHref(next)} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-emerald-700 underline underline-offset-4">
        {isRecoveryFlow ? "다른 방법으로 계정 찾기" : "가입 방법이 기억나지 않나요? 계정 찾기"}
      </Link>
      {!isRecoveryFlow && (
        <div className="mt-2 text-sm text-neutral-600">
          처음 오셨나요? <Link href={signupHrefForLogin(next)} className="text-emerald-700 underline">이메일로 회원가입</Link>
        </div>
      )}

      <p className="mt-4 text-center text-xs text-neutral-400">
        로그인하면{" "}
        <Link href="/terms" className="underline underline-offset-2">
          서비스 이용약관
        </Link>
        {" "}및{" "}
        <Link href="/privacy" className="underline underline-offset-2">
          개인정보처리방침
        </Link>
        에 동의한 것으로 간주됩니다.
      </p>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <main className="max-w-sm mx-auto px-4 py-16">
          <p className="text-neutral-400 text-center">로딩 중...</p>
        </main>
      }
    >
      <LoginContent />
    </Suspense>
  );
}
