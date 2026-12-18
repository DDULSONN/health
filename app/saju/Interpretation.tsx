import { useEffect, useRef, useState } from "react";
import type { SajuAIState } from "@/lib/saju/ai-types";
import { OrderAccessError, readOrder, requestInterpretation } from "./orders";
import css from "./saju.module.css";

const topics = [
  ["love", "마음을 표현하는 방식"],
  ["partner", "나와 잘 맞는 사람"],
  ["marriage", "결혼 전에 나눠 볼 이야기"],
  ["timing", "시기별로 해 볼 일"],
  ["caution", "관계에서 놓치기 쉬운 점"],
] as const;

type Props = { orderId: string; initial: SajuAIState; onAccessLost: (reason: string) => void };

export default function Interpretation({ orderId, initial, onAccessLost }: Props) {
  const [ai, setAI] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);

  // If the response was lost, the first request might still have succeeded.
  // Only check the saved order until the server explicitly allows generation.
  const checkOnly = ai.status === "processing" || !!error;
  const action = checkOnly ? "결과 확인하기" : ai.status === "failed" ? "동의하고 다시 시도하기" : "동의하고 AI 해석 받기";
  async function handleClick() {
    if (pending.current || ai.status === "ready" || ai.status === "unavailable") return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    const timeout = window.setTimeout(() => controller.abort(), 45_000);
    try {
      const result = checkOnly
        ? await readOrder(orderId, controller.signal)
        : await requestInterpretation(orderId, controller.signal);
      if (pending.current !== controller) return;
      setAI(result.ai ?? { status: "unavailable" });
      setError("");
    } catch (err) {
      if (pending.current !== controller) return;
      if (err instanceof OrderAccessError) onAccessLost(err.message);
      else setError("AI 해석 상태를 확인하지 못했어요. 잠시 후 결과를 확인해 주세요.");
    } finally {
      window.clearTimeout(timeout);
      if (pending.current === controller) {
        pending.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <section className={css.panel + " " + css.interpretation} aria-labelledby="ai-heading">
      <h2 id="ai-heading">AI 맞춤 해석</h2>
      {ai.status === "ready" ? (
        <>
          <p className={css.hint} role="status">내 풀이와 함께 저장했어요. 궁금한 주제를 눌러 보세요.</p>
          {topics.map(([key, title]) => (
            <details key={key} open={key === "love"}>
              <summary>{title}</summary>
              <p>{ai.reading[key]}</p>
            </details>
          ))}
        </>
      ) : ai.status === "unavailable" ? (
        <p role="status">AI 해석은 지금 이용할 수 없어요. 아래 전체 풀이는 그대로 읽을 수 있어요.</p>
      ) : (
        <>
          {checkOnly || busy ? (
            <p role="status">{busy
              ? (checkOnly ? "저장된 결과를 확인하고 있어요…" : "AI가 해석을 쓰고 있어요. 아래 풀이부터 읽어 보세요.")
              : error || "AI가 해석을 쓰고 있어요. 잠시 후 결과를 확인해 주세요."}</p>
          ) : (
            <>
              {ai.status === "failed" ? <p role="status">AI 해석을 완성하지 못했어요. 한 번 더 시도할 수 있어요.</p> : null}
              <p>내가 건넨 호감이 다르게 전해진다면? 내 사주를 바탕으로 첫 만남부터 결혼 생활까지 다섯 가지 상황을 짚어 봐요.</p>
              <p className={css.hint} id="ai-disclosure">
                동의하면 일간의 상징, 오행 분포, 관계 성향과 월별·연도별 주제만 Vercel AI Gateway를 통해 OpenAI(GPT-4.1)에 보내요.
                생년월일과 태어난 시각, 계정 정보는 보내지 않아요. 추가 결제 없이 이 풀이에 결과를 저장해요.
              </p>
            </>
          )}
          <button type="button" className={css.cta} disabled={busy} onClick={handleClick}
            aria-describedby={checkOnly || busy ? undefined : "ai-disclosure"}>
            {busy ? (checkOnly ? "확인 중…" : "해석 중…") : action}
          </button>
        </>
      )}
    </section>
  );
}
