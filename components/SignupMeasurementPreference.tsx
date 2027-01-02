"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { type Choice, type SignupState, isSignupState, signupPreferencePath } from "@/lib/signup-measurement";

type Ask = (choice: Choice, signal: AbortSignal) => Promise<unknown>;

export default function SignupMeasurementPreference({ viewer }: { viewer: string; }) {
  const ask = useCallback<Ask>(async (choice, signal) => {
    const res = await fetch(signupPreferencePath, {
      method: choice === "status" ? "GET" : "POST", credentials: "same-origin",
      referrerPolicy: "no-referrer", redirect: "error", cache: "no-store",
      headers: { "X-Signup-Choice": choice, "X-Account-User-Id": viewer },
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    if (!res.ok) throw Error();
    return (await res.json()).state;
  }, [viewer]);
  if (!viewer) return null;
  return <SignupPreferencePanel key={viewer} ask={ask} />;
}

export function SignupPreferencePanel({ ask }: { ask: Ask; }) {
  const [state, setState] = useState<SignupState | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const load = useCallback(async (choice: Choice) => {
    if (active.current) return;
    const control = new AbortController();
    active.current = control;
    setBusy(true);
    setError(false);
    try {
      const next = await ask(choice, control.signal);
      if (!isSignupState(next)
          || (choice === "withdraw" && next !== "withdrawn")) throw Error();
      if (!control.signal.aborted) setState(next);
    } catch {
      if (!control.signal.aborted) setError(true);
    } finally {
      if (active.current === control) { active.current = null; setBusy(false); }
    }
  }, [ask]);
  useEffect(() => {
    setState(null);
    void load("status");
    return () => { active.current?.abort(); active.current = null; };
  }, [load]);

  if (!error && (!state || state === "hidden")) return null;
  const granted = state === "active";
  return <section aria-label="가입·첫 프로필 광고 효과 측정" className="mt-4 w-full rounded-2xl border border-neutral-200 bg-white p-4 text-left text-sm leading-6 text-neutral-800">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <h2 className="font-bold">가입·첫 프로필 광고 효과 측정 <span className="font-normal text-neutral-500">· 선택</span></h2>
      <span className="text-xs font-medium text-blue-800">짐툴 내부 집계</span>
    </div>
    <p role="status" className="mt-1 break-keep">
      {error ? "가입 측정 상태를 확인하지 못했어요. 잠시 후 다시 확인해 주세요." :
        state === "withdrawn" ? "동의를 철회했어요. 측정 기록을 삭제했어요." :
        granted ? "가입할 때 선택한 가입·첫 프로필 측정은 인증 후 7일간 유지돼요. 철회해도 회원 정보와 프로필은 그대로 남아요." :
        "동의하지 않아도 가입과 프로필 작성에 영향이 없어요."}
    </p>

    {(error || granted) && <button className="mt-2 min-h-11 rounded-xl border border-neutral-300 px-4 font-semibold disabled:opacity-60" type="button" disabled={busy}
      onClick={() => void load(error ? "status" : "withdraw")}>{busy ? "확인 중" : error ? "상태 다시 확인" : "동의 철회"}</button>}
  </section>;
}
