"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import SignupProgress from "@/components/dating/SignupProgress";
import { readOnboardingUser } from "@/lib/onboarding-user";
import { fetchClientJson } from "@/lib/client-json-request";
import { trackOnboardingEvent } from "@/lib/onboarding-analytics";
import { datingAuthDestination } from "@/lib/dating-auth-return";
import {
  buildAccountRecoveryHref,
  buildExistingAccountLoginHref,
  isPhoneAlreadyUsedCode,
  PHONE_ALREADY_USED_CODE,
  safeAccountRecoveryNext,
} from "@/lib/account-recovery";

function safeNextPath(input: string | null): string {
  return safeAccountRecoveryNext(input);
}

function normalizePhoneForOtp(raw: string) {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("82")) return `+${digits}`;
  if (digits.startsWith("0")) return `+82${digits.slice(1)}`;
  if (digits.startsWith("1") && digits.length === 11) return `+${digits}`;
  return raw.startsWith("+") ? raw : `+${digits}`;
}

function buildLoginRedirect(next: string) {
  return `/login?redirect=${encodeURIComponent(`/phone-verification?next=${encodeURIComponent(next)}`)}`;
}

function PhoneVerificationContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = useMemo(() => safeNextPath(searchParams.get("next")), [searchParams]);

  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const continuesToProfile = next.split("?")[0] === "/onboarding/dating";
  const destination = datingAuthDestination(next);
  const [analyticsUserId, setAnalyticsUserId] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [pendingPhone, setPendingPhone] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [resendAfterSec, setResendAfterSec] = useState(0);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [info, setInfo] = useState("");

  useEffect(() => {
    const supabase = createClient();
    const controller = new AbortController();
    setChecking(true);
    setCheckFailed(false);
    setError("");
    (async () => {
      try {
        const user = await readOnboardingUser(supabase.auth, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!user) {
          router.replace(buildLoginRedirect(next));
          return;
        }
        setAnalyticsUserId(user.id);
        const { response, body } = await fetchClientJson<{ profile?: { phone_verified?: boolean } }>(
          "/api/mypage/summary?profileOnly=1", { cache: "no-store", signal: controller.signal },
        );
        if (controller.signal.aborted) return;
        if (!response.ok || !body) throw new Error("profile_unavailable");
        if (body.profile?.phone_verified === true) {
          router.replace(next);
          return;
        }
        trackOnboardingEvent(user.id, "phone_view");
        setChecking(false);
      } catch {
        if (controller.signal.aborted) return;
        setCheckFailed(true);
        setError("인증 상태를 확인하지 못했어요. 다시 확인해 주세요.");
        setChecking(false);
      }
    })();
    return () => controller.abort();
  }, [next, router, checkAttempt]);

  useEffect(() => {
    if (resendAfterSec <= 0) return;
    const timer = window.setTimeout(() => setResendAfterSec((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [resendAfterSec]);

  const sendCode = async () => {
    if (sending || resendAfterSec > 0) return;
    const normalized = normalizePhoneForOtp(phone);
    if (!normalized) {
      setError("휴대폰 번호를 입력해 주세요.");
      return;
    }

    setSending(true);
    setError("");
    setErrorCode(null);
    setInfo("");
    setPendingPhone(null);
    setCode("");
    try {
      const res = await fetch("/api/mypage/phone-verification/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: normalized }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        pendingPhone?: string;
        message?: string;
        resendAfterSec?: number;
      };
      if (!res.ok) {
        trackOnboardingEvent(analyticsUserId, isPhoneAlreadyUsedCode(body.code) ? "phone_duplicate" : "phone_send_failed");
        setErrorCode(isPhoneAlreadyUsedCode(body.code) ? PHONE_ALREADY_USED_CODE : body.code ?? null);
        setError(body.error ?? "인증번호 발송에 실패했습니다.");
        return;
      }
      setPendingPhone(body.pendingPhone ?? normalized);
      setResendAfterSec(body.resendAfterSec ?? 60);
      setInfo(body.message ?? "인증번호를 보냈습니다.");
    } catch (err) {
      trackOnboardingEvent(analyticsUserId, "phone_send_failed");
      setError(err instanceof Error ? err.message : "인증번호 발송에 실패했습니다.");
    } finally {
      setSending(false);
    }
  };

  const verifyCode = async () => {
    if (!pendingPhone) {
      setError("먼저 인증번호를 받아주세요.");
      return;
    }
    const trimmed = code.trim();
    if (!trimmed) {
      setError("인증번호를 입력해 주세요.");
      return;
    }

    setVerifying(true);
    setError("");
    setErrorCode(null);
    try {
      const res = await fetch("/api/mypage/phone-verification/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: pendingPhone, token: trimmed }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string; phone_verified?: boolean };
      if (!res.ok || body.phone_verified !== true) {
        trackOnboardingEvent(analyticsUserId, isPhoneAlreadyUsedCode(body.code) ? "phone_duplicate" : "phone_verify_failed");
        setErrorCode(isPhoneAlreadyUsedCode(body.code) ? PHONE_ALREADY_USED_CODE : body.code ?? null);
        setError(body.error ?? "인증번호 확인에 실패했습니다.");
        return;
      }
      setInfo("휴대폰 인증이 완료되었습니다.");
      router.replace(next);
    } catch (err) {
      trackOnboardingEvent(analyticsUserId, "phone_verify_failed");
      setError(err instanceof Error ? err.message : "인증번호 확인에 실패했습니다.");
    } finally {
      setVerifying(false);
    }
  };

  const moveToExistingAccountLogin = async () => {
    if (switchingAccount) return;
    setSwitchingAccount(true);
    setError("");
    try {
      const supabase = createClient();
      const { error: signOutError } = await supabase.auth.signOut({ scope: "local" });
      if (signOutError) throw signOutError;
      window.location.assign(buildExistingAccountLoginHref(next, { recovery: true }));
    } catch {
      setError("로그인 화면으로 이동하지 못했습니다. 잠시 후 다시 시도해 주세요.");
      setSwitchingAccount(false);
    }
  };

  if (checking) {
    return (
      <main className="mx-auto flex min-h-[70vh] max-w-sm items-center justify-center px-4 py-16">
        <p className="text-sm text-neutral-500">인증 상태를 확인하고 있어요...</p>
      </main>
    );
  }

  return (
    <main className="mx-auto my-6 w-[calc(100%-2rem)] max-w-[440px] rounded-3xl border border-neutral-200 bg-white p-5 text-neutral-950 sm:my-10 sm:p-7">
      {continuesToProfile && <SignupProgress current={1} />}
      <div>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-neutral-950">휴대폰 인증</h1>
        <p className="mt-2 text-sm leading-6 text-neutral-600">
          {destination ? `본인 확인이 끝나면 ${destination}으로 돌아가요.`
            : continuesToProfile ? "본인 확인이 끝나면 프로필 작성으로 이어져요." : "안전한 이용을 위해 본인 확인이 필요해요."}
        </p>

        {checkFailed ? (
          <button type="button" onClick={() => setCheckAttempt((value) => value + 1)} className="mt-5 h-12 w-full rounded-xl bg-neutral-950 text-sm font-bold text-white">다시 확인</button>
        ) : (
        <div className="mt-6 space-y-3">
          <label htmlFor="onboarding-phone" className="block text-sm font-medium text-neutral-700">휴대폰 번호</label>
          <input
            id="onboarding-phone"
            aria-label="휴대폰 번호"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value);
              setPendingPhone(null);
              setCode("");
              setError("");
              setErrorCode(null);
              setInfo("");
            }}
            placeholder="010 1234 5678"
            className="h-12 w-full rounded-xl border border-neutral-200 bg-neutral-50/60 px-3 text-base outline-none focus:border-rose-400 focus:bg-white focus:ring-2 focus:ring-rose-50"
          />
          <button
            type="button"
            onClick={sendCode}
            disabled={sending || resendAfterSec > 0}
            className="h-12 w-full rounded-xl bg-rose-600 text-sm font-semibold text-white hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50"
          >
            {sending ? "발송 중..." : resendAfterSec > 0 ? `${resendAfterSec}초 후 재발송` : "인증번호 받기"}
          </button>

          {pendingPhone && errorCode !== PHONE_ALREADY_USED_CODE && (
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input
                aria-label="인증번호"
                autoComplete="one-time-code"
                type="text"
                inputMode="numeric"
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="인증번호"
                className="h-12 min-w-0 rounded-xl border border-neutral-300 px-3 text-base outline-none focus:border-neutral-950"
              />
              <button
                type="button"
                onClick={verifyCode}
                disabled={verifying}
                className="h-12 rounded-xl bg-neutral-950 px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                {verifying ? "확인 중..." : "확인"}
              </button>
            </div>
          )}
        </div>
        )}

        {errorCode === PHONE_ALREADY_USED_CODE ? (
          <div role="alert" className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm font-bold text-amber-950">이미 가입된 휴대폰 번호예요</p>
            <p className="mt-1 text-xs leading-5 text-amber-800">
              이 번호로 인증한 계정에 로그인하면 이전 프로필을 그대로 쓸 수 있어요. 가입 방법이 기억나지 않으면 계정 찾기를 선택해 주세요.
            </p>
            <div className="mt-3 grid gap-2">
              <button
                type="button"
                disabled={switchingAccount}
                onClick={() => void moveToExistingAccountLogin()}
                className="min-h-11 rounded-lg bg-neutral-950 px-3 text-sm font-bold text-white disabled:opacity-50"
              >
                {switchingAccount ? "이동 중..." : "기존 계정 로그인"}
              </button>
              <button
                type="button"
                disabled={switchingAccount}
                onClick={() => window.location.assign(buildAccountRecoveryHref(next))}
                className="min-h-11 rounded-lg border border-amber-300 bg-white px-3 text-sm font-bold text-amber-900 disabled:opacity-50"
              >
                계정 찾기
              </button>
            </div>
            {error === "로그인 화면으로 이동하지 못했습니다. 잠시 후 다시 시도해 주세요." && (
              <p className="mt-3 text-xs text-red-600">{error}</p>
            )}
          </div>
        ) : error ? (
          <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>
        ) : null}
        {info && errorCode !== PHONE_ALREADY_USED_CODE && <p className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-700">{info}</p>}
      </div>
    </main>
  );
}

export default function PhoneVerificationPage() {
  return (
    <Suspense fallback={<main className="mx-auto max-w-sm px-4 py-16">로딩 중...</main>}>
      <PhoneVerificationContent />
    </Suspense>
  );
}
