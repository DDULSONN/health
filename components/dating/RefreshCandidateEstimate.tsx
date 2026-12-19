"use client";

import { useEffect, useRef, useState } from "react";
import type { CandidateAgeRange } from "@/lib/dating-1on1-candidate-view";

// Read-only snapshot. Do not disable the real refresh on a failed or stale preview.
export default function RefreshCandidateEstimate({ source, range, resetAge }: {
  source: string;
  range?: CandidateAgeRange;
  resetAge?: () => void;
}) {
  const anchor = useRef<HTMLDivElement>(null);
  const [result, setResult] = useState<{ fresh: number; rotated: number } | null>(null);
  const body = JSON.stringify({ source_card_id: source, age_range: range });
  useEffect(() => {
    const node = anchor.current;
    if (!node || !source || typeof IntersectionObserver === "undefined") return;
    let visible = false;
    let controller: AbortController | undefined;
    let timer: number | undefined;
    let expires: number | undefined;
    let validUntil = 0;
    const schedule = () => {
      window.clearTimeout(timer);
      if (!visible || document.visibilityState !== "visible" || Date.now() < validUntil || controller) return;
      timer = window.setTimeout(async () => {
        const request = new AbortController();
        controller = request;
        const timeout = window.setTimeout(() => request.abort(), 6500);
        try {
          const res = await fetch("/api/dating/1on1/recommendations/refresh/preview", {
            method: "POST", headers: { "Content-Type": "application/json" }, body,
            cache: "no-store", signal: request.signal,
          });
          if (!res.ok) return;
          const data = await res.json();
          if (request.signal.aborted || data?.source_card_id !== source ||
            !Number.isSafeInteger(data.fresh_count) || data.fresh_count < 0 ||
            !Number.isSafeInteger(data.rotated_count) || data.rotated_count < 0) return;
          setResult({ fresh: data.fresh_count, rotated: data.rotated_count });
          validUntil = Date.now() + 60_000;
          expires = window.setTimeout(() => setResult(null), 60_000);
        } catch { /* Unknown is not zero. */ }
        finally { window.clearTimeout(timeout); controller = undefined; }
      }, 450);
    };
    const observer = new IntersectionObserver(([entry]) => {
      visible = Boolean(entry?.isIntersecting);
      schedule();
    }, { rootMargin: "100px" });
    observer.observe(node);
    document.addEventListener("visibilitychange", schedule);
    return () => {
      observer.disconnect();
      controller?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(expires);
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [source, body]);
  return <div ref={anchor} className={result ? "text-sm leading-5 text-neutral-700" : "h-px"} aria-live="polite">
    {result && (result.fresh > 0 ? (
      <p>지금 새로고침하면 <strong className="text-rose-700">새 후보 {result.fresh}명</strong> 예상</p>
    ) : <>
      <p>{range ? "이 나이대" : "현재 조건"}에 새로 보여드릴 후보가 없어요.</p>
      {result.rotated > 0 ? <p className="text-xs text-neutral-500">이전에 본 후보로만 바뀌면 횟수는 그대로예요.</p> : null}
      {range && resetAge ? <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={resetAge}>
        나이 필터 해제
      </button> : null}
    </>)}
  </div>;
}
