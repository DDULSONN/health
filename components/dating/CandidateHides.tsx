"use client";

import { useEffect, useId, useRef, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";
import { getOneOnOneCandidateAvailabilityCopy, type OneOnOneCandidateAvailability } from "@/lib/dating-1on1-candidate-availability";

const endpoint = "/api/dating/1on1/candidate-hides";
const smallButton = "min-h-11 rounded-lg px-2 text-xs text-neutral-500 underline-offset-4 hover:underline disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900";
const errorMessage = (e: unknown, fallback: string) => e instanceof Error && e.name !== "AbortError" ? e.message : fallback;
async function change(body: Record<string, unknown>, signal: AbortSignal) {
  const result = await fetchClientJson<{ ok?: boolean; error?: string }>(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal,
  }, 15000);
  if (!result.response.ok || !result.body?.ok) throw Error(result.body?.error || "처리 결과를 확인하지 못했어요. 숨긴 후보에서 다시 확인해 주세요.");
}

export function CandidateHideButton({ enabled, sourceCardId, candidateId, ticket, disabled, onHidden }: {
  enabled: boolean; sourceCardId: string; candidateId: string; ticket?: string | null;
  disabled?: boolean; onHidden: (candidateId: string) => void;
}) {
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  if (!enabled) return null;
  return <span className="inline-flex flex-wrap items-center">
    <button type="button" className={smallButton} disabled={disabled || busy} onClick={async () => {
      if (request.current || disabled || !window.confirm("이 후보를 숨길까요? 빈자리는 바로 채워지지 않고, 다음 후보 새로고침 때 다시 추천해요. 상대에게 알리지 않으며 기존 요청·매칭은 유지돼요. ‘숨긴 후보’에서 해제할 수 있어요.")) return;
      const controller = new AbortController(); request.current = controller; setBusy(true); setError("");
      try { await change({ action: "hide", sourceCardId, candidateId, ticket }, controller.signal); if (!controller.signal.aborted) onHidden(candidateId); }
      catch (e) { if (!controller.signal.aborted) setError(errorMessage(e, "숨김 결과를 확인하지 못했어요. 숨긴 후보에서 다시 확인해 주세요.")); }
      finally { if (request.current === controller) { request.current = null; setBusy(false); } }
    }}>{busy ? "숨기는 중…" : "숨기기"}</button>
    {error ? <span role="alert" className="basis-full text-xs text-rose-700">{error}</span> : null}
  </span>;
}

type HiddenItem = { id: string; name: string; created_at: string };
export function CandidateHidesPanel({ enabled, revision, onRestored, availability }: {
  enabled: boolean; revision?: unknown; onRestored: () => Promise<void>; availability?: OneOnOneCandidateAvailability | null;
}) {
  const [open, setOpen] = useState(false); const [items, setItems] = useState<HiddenItem[] | null>(null);
  const [error, setError] = useState(""); const [busy, setBusy] = useState(false); const [limit, setLimit] = useState(20);
  const panelId = useId();
  const request = useRef<AbortController | null>(null);
  useEffect(() => { setItems(null); setOpen(false); setError(""); setBusy(false); setLimit(20); request.current?.abort(); request.current = null; }, [revision]);
  useEffect(() => () => { request.current?.abort(); request.current = null; }, []);
  const availabilityCopy = getOneOnOneCandidateAvailabilityCopy(availability);
  const showRestoreAction = enabled && availability?.state === "empty" && Boolean(availabilityCopy?.hidden);
  if (!enabled && !availabilityCopy) return null;
  const load = async () => {
    if (request.current) return;
    const controller = new AbortController(); request.current = controller; setBusy(true); setError("");
    try {
      const result = await fetchClientJson<{ enabled: boolean; items: HiddenItem[]; error?: string }>(endpoint, { cache: "no-store", signal: controller.signal }, 15000);
      if (!result.response.ok || !result.body?.enabled || !Array.isArray(result.body.items) || result.body.items.length > 500 ||
        !result.body.items.every(item => item && typeof item.id === "string" && typeof item.name === "string" && typeof item.created_at === "string")) throw Error(result.body?.error || "숨긴 후보를 불러오지 못했어요.");
      if (!controller.signal.aborted) setItems(result.body.items);
    } catch (e) { if (!controller.signal.aborted) setError(errorMessage(e, "조회가 늦어지고 있어요. 다시 확인해 주세요.")); }
    finally { if (request.current === controller) { request.current = null; setBusy(false); } }
  };
  const restoreButton = enabled ? <button type="button" aria-expanded={open} aria-controls={open ? panelId : undefined} disabled={busy}
    className={showRestoreAction
      ? "mt-3 inline-flex min-h-11 items-center rounded-lg border border-rose-200 bg-white px-3 text-sm font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-800"
      : smallButton}
    onClick={() => { setOpen(!open); if (!open) void load(); }}>숨긴 후보 {open ? "접기" : "보기"}</button> : null;
  return <div className="mt-2 text-xs text-neutral-500">
    {availabilityCopy ? <div data-testid="candidate-availability" className={showRestoreAction
      ? "rounded-xl border border-rose-100 bg-rose-50/60 px-3 py-3 text-sm leading-6 text-neutral-700"
      : "rounded-xl bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-600"}>
      <p className="font-medium text-neutral-700">{availabilityCopy.title}</p>
      <p>{availabilityCopy.detail}</p>
      {availabilityCopy.hidden ? <p>{availabilityCopy.hidden}</p> : null}
      {availabilityCopy.favorites ? <p>{availabilityCopy.favorites}</p> : null}
      {showRestoreAction ? <>
        {restoreButton}
        <p className="mt-1 text-xs leading-5 text-neutral-600">숨김을 해제해도 새로고침 횟수는 그대로예요.</p>
      </> : null}
    </div> : null}
    {showRestoreAction ? null : restoreButton}
    {enabled && open ? <div id={panelId} className="mt-2 rounded-xl border border-neutral-200 bg-white p-3">
      <p className="text-[11px] leading-5">숨긴 자리는 바로 채우지 않고, 다음 후보 새로고침 때 다시 추천해요. 상대에게 알리지 않으며 기존 요청·매칭은 유지돼요. 해제하면 조건에 맞는 후보가 다시 보여요.</p>
      {busy ? <p role="status">확인 중…</p> : null}
      {error ? <p role="alert" className="text-rose-700">{error}<button type="button" className={smallButton} disabled={busy} onClick={() => void load()}>다시 확인</button></p> : null}
      {items?.length === 0 ? <p className="mt-2">숨긴 후보가 없어요.</p> : null}
      {items?.slice(0, limit).map(item => <div key={item.id} className="flex items-center justify-between gap-3 border-b border-neutral-100 py-1">
        <span className="min-w-0 break-all">{item.name}</span>
        <button type="button" className={`${smallButton} shrink-0`} disabled={busy} onClick={async () => {
          if (request.current) return;
          const controller = new AbortController(); request.current = controller; setBusy(true); setError("");
          try { await change({ action: "restore", id: item.id }, controller.signal);
            if (!controller.signal.aborted) { setItems(prev => prev?.filter(row => row.id !== item.id) ?? null); await onRestored(); }
          } catch (e) { if (!controller.signal.aborted) setError(errorMessage(e, "해제 결과를 다시 확인해 주세요.")); }
          finally { if (request.current === controller) { request.current = null; setBusy(false); } }
        }}>숨김 해제</button>
      </div>)}
      {items && items.length > limit ? <button type="button" className={smallButton} onClick={() => setLimit(value => value + 20)}>20명 더 보기</button> : null}
    </div> : null}
  </div>;
}
