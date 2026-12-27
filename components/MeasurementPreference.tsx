"use client";

import { useEffect, useState } from "react";

type State = { active: boolean; enabled: boolean; withdrawn: boolean };
export default function MeasurementPreference() {
  const [state, setState] = useState<State | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function refresh(change?: "withdraw" | "accept-v1", signal?: AbortSignal) {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch("/api/adkeke/measurement", {
        signal, cache: "no-store", credentials: "same-origin",
        method: change ? "POST" : "GET", headers: change ? { "X-Measurement": change } : {},
      });
      if (!res.ok) throw Error();
      const next = await res.json();
      if (typeof next.active !== "boolean" || typeof next.enabled !== "boolean" ||
          (change && next.active !== (change === "accept-v1"))) throw Error();
      if (!signal?.aborted) setState((previous) => ({
        active: next.active,
        enabled: next.enabled,
        withdrawn: previous?.active === true && !next.active,
      }));
    } catch {
      if (!signal?.aborted) setFailed(true);
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const abort = new AbortController();
    void refresh(undefined, abort.signal);
    return () => abort.abort();
  }, []);

  if (!failed && !state) return null;
  if (!failed && state && !state.enabled && !state.active) {
    return state.withdrawn ? (
      <p className="w-full rounded-2xl border border-slate-200 p-4 text-left text-sm" role="status">
        광고 성과 측정 동의를 철회했어요.
      </p>
    ) : null;
  }
  return (
    <section aria-label="광고 성과 측정" className="w-full rounded-2xl border border-slate-200 p-4 text-left text-sm">
      <p className="font-semibold">광고 성과 측정 · 선택</p>
      <p className="mt-2 text-slate-600">동의한 뒤 로그인한 상태에서 방문한 광고와 첫 매칭 확정·웹 구매를 연결해요.
        짐툴이 Google에서 광고 클릭을 확인한 경우에만 연결해요. 계정과 광고 방문, 신청·주문 연결 정보는
        최대 16일간 짐툴 내부에서만 보관해요. 동의하지 않아도 서비스 이용에는 영향이 없어요.</p>
      <p className="mt-2 text-slate-600">동의는 철회하거나 탈퇴할 때까지 유지돼요. 철회하면 저장된 연결 정보도 삭제해요.
        동의 전 이용 기록은 광고에 연결하지 않아요.</p>
      <p role="status" className="mt-2">{failed ? "현재 상태를 확인하지 못했어요. 다시 확인해 주세요." :
        state?.active ? "동의함" : "동의하지 않음"}</p>
      <button type="button" disabled={busy}
        className="mt-2 min-h-[44px] rounded-xl border px-4 font-semibold disabled:opacity-60"
        onClick={() => void refresh(failed ? undefined : state?.active ? "withdraw" : "accept-v1")}>
        {busy ? "확인 중" : failed ? "다시 확인" : state?.active ? "동의 철회" : "측정에 동의"}
      </button>
    </section>
  );
}
