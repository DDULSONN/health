import { generateText, Output } from "ai";
import { z } from "zod";
import { checkReading } from "@/lib/saju/ai-state";
import { elements, type SajuReport } from "@/lib/saju/types";

// Only these derived fields from the server-created purchase snapshot can
// leave the app. In particular, do not serialize pillars, notes or the order.
function theme(value: string) {
  if (typeof value !== "string" || !value || value.length > 300 || /[\d@<>]|https?:/i.test(value)) throw new Error("Invalid theme");
  return value;
}

function readingContext(report: SajuReport) {
  const counts = Object.fromEntries(elements.map(element => {
    const count = report.counts[element];
    if (!Number.isInteger(count) || count < 0 || count > 8) throw new Error("Invalid chart");
    return [element, count];
  }));
  const years = report.years.slice(0, 3).map(({ title }) => {
    const [year, topic] = title.split(" · ");
    if (!/^\d{4}$/.test(year)) throw new Error("Invalid cycle");
    return { period: year + "년", topic: theme(topic) };
  });
  const months = report.version === 2 ? report.months.slice(0, 12).map(({ from, topic }) => {
    const start = from.slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(start)) throw new Error("Invalid period");
    return { period: start.slice(0, 4) + "년 " + Number(start.slice(5)) + "월", topic: theme(topic) };
  }) : [];
  return {
    일간상징: theme(report.symbol),
    오행분포: counts,
    연애성향: theme(report.headline),
    ...(report.version === 2 && {
      첫인상: theme(report.affinity.spark),
      편안함: theme(report.affinity.steady),
      관계패턴: theme(report.affinity.pattern),
    }),
    갈등: theme(report.chapters[3].paragraphs[0]),
    함께사는모습: theme(report.chapters[4].paragraphs[0]),
    연도별주제: years,
    절기시작월별주제: months,
  };
}

const instructions = [
  "짐툴의 한국어 연애 상담 칼럼을 쓰세요. 아래 입력은 이미 계산된 사주 풀이입니다. 독자는 원문을 읽었고, 자기 상황에서 쓸 수 있는 말 한마디가 궁금합니다.",
  "입력의 구체적인 단서에서 벗어나지 마세요. 연애 여부, 성별, 나이, 생년월일, 상대의 마음과 과거 행적을 지어내지 마세요. 없는 단서는 건너뜁니다.",
  "사주를 다시 계산하지 마세요. 오행 수로 성격이나 결핍을 단정하지 말고 사건 예측, 길흉, 만남·결혼 시기 확정, 재물·건강 조언은 하지 마세요.",
  "각 항목은 짧은 해요체 세 문장입니다. 첫 문장은 입력에 나온 장면, 둘째는 그때 놓치기 쉬운 차이, 끝은 실제 카톡에 쓸 법한 한마디 또는 살펴볼 행동입니다.",
  "예시 말투: 연락을 자주 해도 대화가 늘 맛집 정보에서 끝난다면 마음이 잘 안 보일 수 있어요. 어디가 맛있다는 말과 함께 가고 싶다는 말은 다르니까요. “저기 다음에 우리 둘이 가 볼래?”",
  "이 예시의 소재와 문장은 사용하지 마세요. 당신, 그대, 진심의 온도, 마음의 벽, 여정, 소통, 균형, 운명 같은 표현이나 비유를 피하세요.",
  "love: 연애성향을 반영해 호의와 호감의 차이를 짚고 부담 없이 한 번 더 만나자는 짧은 문자로 끝내세요.",
  "partner: 입력의 첫인상과 편안함에 나온 구체적인 행동 두 가지를 비교하세요. 다음 만남에서 두 번째 행동을 어떻게 알아볼 수 있을까요?",
  "marriage: 함께사는모습에 있는 일상의 차이를 그대로 다루면서 관계패턴을 고려하세요. 둘이 정할 수 있는 구체적인 기준을 질문으로 제안하세요.",
  "timing: 서로 다른 절기 시작 월 둘을 선택하세요. 월이 없을 때만 연도 둘을 고르세요. 각 advice는 해당 주제와 성향을 연결한 실천 한 가지를 두 문장으로 씁니다. 기간은 본문 앞에 자동으로 붙습니다.",
  "caution: 갈등에 적힌 상황에서 서운한 이유를 짚고, 상대를 탓하지 않고 바라는 점을 직접 부탁하는 대사로 끝내세요.",
  "문장은 짧게, 대사에만 따옴표를 쓰세요. 항목마다 다른 한국어 한 문단, 제목·링크·마크다운 없이 씁니다. 날짜와 숫자는 period에만 적으세요.",
].join("\n");

export async function generateSajuReading(report: SajuReport) {
  const context = readingContext(report);
  const periods = (context.절기시작월별주제.length ? context.절기시작월별주제 : context.연도별주제)
    .map(({ period }) => period);
  if (periods.length < 2) return null;
  const point = z.strictObject({ period: z.enum(periods), advice: z.string() });
  const schema = z.strictObject({
    love: z.string(), partner: z.string(), marriage: z.string(), caution: z.string(),
    timing: z.strictObject({ first: point, second: point }),
  });
  const { output } = await generateText({
    model: "openai/gpt-4.1",
    temperature: 0.35,
    providerOptions: { gateway: { only: ["openai"], zeroDataRetention: true }, openai: { store: false } },
    system: instructions,
    prompt: JSON.stringify(context),
    output: Output.object({ schema }),
    maxOutputTokens: 1800,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(25_000),
  });
  // Only label periods from the paid calendar, never dates invented by the model.
  const { timing: { first, second }, ...sections } = output;
  if (first.period === second.period || [first, second].some(p => p.advice.trim().length < 15)) return null;
  const passages = [...Object.values(sections), first.advice, second.advice];
  if (passages.some(text => /\d/.test(text))) return null;
  // Reject recycled paragraphs on generation only; saved orders keep their original text.
  const seen = new Set<string>();
  for (const text of passages) {
    const key = text.replace(/[\s\p{P}]/gu, "");
    if (seen.has(key)) return null;
    seen.add(key);
  }
  const timing = [first, second].sort((a, b) => periods.indexOf(a.period) - periods.indexOf(b.period))
    .map(p => p.period + "에는 " + p.advice.trim()).join(" ");
  return checkReading({ ...sections, timing });
}
