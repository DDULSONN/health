import { calculateSaju, getSolarTermsByYear } from "@fullstackfamily/manseryeok";
import { branchRelation, stemRelation } from "./chart";
import type { MonthReading } from "./types";

// The ten-god theme is relative to the day master. The three prompts are
// reading modes, not additional customer attributes or separate purchases.
const themes: Record<ReturnType<typeof stemRelation>, [string, string, ...MonthReading["actions"]]> = {
  비견: ["맞춰 가는 속도", "비견은 나와 나란히 선 친구에 빗댈 수 있어요. 둘 다 원하는 걸 한 번씩 말할 수 있는지 보세요.",
    "서로 잘하는 운동을 한 종목씩 번갈아 알려 주는 약속을 제안해 보세요.",
    "이번 주에는 각자 원하는 데이트를 하나씩 고르고 순서만 정해 보세요.",
    "서로 양보하기 어려운 조건을 딱 하나씩 적고, 두 조건을 모두 지킬 대안을 찾아보세요."],
  겁재: ["다른 사람의 시선", "겁재를 비교와 경쟁이라는 관점에서 읽었어요. 주변 반응보다 만나고 집에 오는 길의 내 기분을 떠올려 보세요.",
    "소개 조건을 잠깐 내려놓고, 대화하면서 굳이 잘 보이려 애쓰지 않아도 됐는지 생각해 보세요.",
    "친구 커플의 이야기를 빼고 내가 원하는 연락 빈도를 내 말로 설명해 보세요.",
    "다른 집 사례를 꺼내기 전에 우리 둘이 꼭 챙길 일과 생략할 일을 정해 보세요."],
  식신: ["편안한 한 끼", "식신은 일상의 즐거움을 키우는 글자로 읽어요. 특별한 이벤트가 없을 때 편한지도 눈여겨보세요.",
    "운동이 끝나는 시간에 맞춰 가벼운 점심을 제안해 보세요. 한 시간 정도라면 부담이 작아요.",
    "각자 좋아하는 재료를 하나씩 사 와서 같이 저녁을 만들어 보세요.",
    "평일 저녁을 같이 보내 보고 식사 준비와 뒷정리 중 서로 편한 일을 찾아보세요."],
  상관: ["말로 풀어야 하는 오해", "상관은 하고 싶은 말을 밖으로 꺼내는 힘에 비유해요. 농담과 진심이 다르게 들린 순간을 돌아보세요.",
    "상대의 반응을 떠보는 농담 대신 다시 만나고 싶다는 뜻을 짧게 전해 보세요.",
    "서운했던 말을 그대로 인용하고 상대가 어떤 뜻으로 말했는지 먼저 들어보세요.",
    "양가에 전할 이야기 중 둘만 알고 싶은 내용부터 구분해 보세요."],
  편재: ["낯선 자리에서 보이는 매력", "편재를 사람과 경험의 폭을 넓히는 쪽으로 보았어요. 익숙한 역할에서 벗어나면 놓쳤던 모습도 보여요.",
    "평소와 다른 시간대의 러닝이나 초보자 체험 모임을 하나 골라 보세요.",
    "늘 일정을 짜던 사람이 이번엔 따라가 보세요. 상대의 취향을 새로 알 수 있어요.",
    "모임과 취미에 각자 얼마만큼의 주말을 쓰고 싶은지 이야기해 보세요."],
  정재: ["꾸준함이 보이는 약속", "정재는 작은 약속을 지키며 쌓는 신뢰로 읽었어요. 처음에 얼마나 많이 해 주는지보다 계속할 수 있는지가 중요해요.",
    "두 번째 약속을 정할 때 이동 시간과 장소를 같이 조율할 수 있는지 살펴보세요.",
    "한 사람이 꾸준히 부담해 온 수고를 한 가지 찾아 이번 주에 대신해 보세요.",
    "한 달치 달력을 펴고 출퇴근, 운동, 집안일을 합친 실제 생활 시간을 비교해 보세요."],
  편관: ["선택을 재촉받을 때", "편관은 압박 속에서 내 선을 정하는 문제로 읽어요. 빨리 가까워지는 것과 편안함은 서로 다른 문제예요.",
    "처음 만날 때는 편한 공개 장소와 헤어질 시간을 먼저 말하고 반응을 살펴보세요.",
    "갑작스러운 부탁을 받았을 때 가능한 부분과 어려운 부분을 나눠 말해 보세요.",
    "집이나 예식 일정을 서둘러 정하기 전에 보류해도 되는 결정을 함께 골라 보세요."],
  정관: ["관계를 부르는 이름", "정관은 서로 지킬 기준과 약속을 상징해요. 같은 단어를 서로 다르게 생각하고 있지는 않은지 살펴보세요.",
    "좋은 만남이란 어떤 모습인지 먼저 이야기하고 상대도 편하게 의견을 내도록 기다려 보세요.",
    "소개 자리나 SNS에서 우리 관계를 어디까지 공개할지 합의해 보세요.",
    "결혼 뒤에도 지키고 싶은 각자의 평일 일과와 함께 보낼 시간을 따로 정해 보세요."],
  편인: ["혼자 생각을 정리할 여유", "편인은 남들이 지나치는 단서를 오래 살피는 모습에 빗댈 수 있어요. 추측하는 데 쓰는 시간을 대화로 조금 옮겨 보세요.",
    "연락 한 줄을 여러 번 해석하기보다 다음에 언제 편한지 한 번만 물어보고 기다려 보세요.",
    "답이 늦은 이유를 단정하지 말고 집중하는 시간에는 어떤 방식으로 연락하면 좋을지 물어보세요.",
    "한집에서 각자 방해받지 않고 쉬고 싶을 때 어떻게 알릴지 정해 보세요."],
  정인: ["배려를 받는 법", "정인은 필요한 도움을 주고받는 관계로 읽어요. 나에게 편했던 방식이 상대에게도 편한지 물어보세요.",
    "상대가 챙겨 준 작은 행동 중 좋았던 걸 구체적으로 짚어 고맙다고 말해 보세요.",
    "지친 날에는 위로와 해결책 중 무엇이 필요한지 먼저 알려 주세요.",
    "가족의 도움을 받더라도 둘이 직접 결정하고 싶은 부분을 정해 보세요."],
};

const prompts: Record<string, string> = {
  자: "조용히 이야기하기 좋은 시간대가 언제예요?",
  축: "한 주가 바빠도 꼭 챙기고 싶은 일은 뭐예요?",
  인: "올해 처음 해 보고 싶은 운동이 있어요?",
  묘: "어떤 칭찬을 들었을 때 가장 오래 기억에 남았어요?",
  진: "다음 계절이 오기 전에 같이 해 보고 싶은 일 있어요?",
  사: "조금 더 친해졌다고 느끼는 건 어떤 순간이에요?",
  오: "최근에 누군가에게 바로 자랑하고 싶었던 일이 있어요?",
  미: "내가 아끼는 사람에게 꼭 소개해 주고 싶은 장소가 있어요?",
  신: "약속이 갑자기 바뀌면 뭘 먼저 정하는 게 편해요?",
  유: "사소해 보여도 꼭 지켜 줬으면 하는 예의가 있나요?",
  술: "힘든 날 어떤 말이 가장 위로가 돼요?",
  해: "일정이 없는 하루가 생기면 어떻게 보내고 싶어요?",
};

function peach(branch: string) {
  if ("신자진".includes(branch)) return "유";
  if ("인오술".includes(branch)) return "묘";
  if ("사유축".includes(branch)) return "오";
  return "자";
}

type Term = ReturnType<typeof getSolarTermsByYear>[number];
function stamp({ year, month, day, hour, minute }: Term) {
  return Date.UTC(year, month - 1, day, hour, minute);
}
function wallTime(term: Term) {
  return new Date(stamp(term)).toISOString().slice(0, 16).replace("T", " ");
}

// KST wall-clock minutes; half-open intervals [start, next). A purchase is a snapshot.
export function monthReadings(day: string, now: Date): MonthReading[] {
  const local = new Date(now.getTime() + 9 * 3600_000);
  const year = local.getUTCFullYear();
  const terms = [year - 1, year, year + 1].flatMap(y => getSolarTermsByYear(y)).filter(t => t.type === "jeolgi");
  const start = terms.findIndex(t => stamp(t) > local.getTime()) - 1;
  if (start < 0 || !terms[start + 12]) throw new RangeError("Incomplete solar terms");
  return terms.slice(start, start + 12).map((term, i) => {
    const next = terms[start + i + 1];
    // Sample within the interval, not near a cut-over. Every current-era 절 starts early in its civil month.
    const pair = calculateSaju(term.year, term.month, 15).monthPillar;
    const relation = stemRelation(day[0], pair[0]);
    const [topic, text, a, b, c] = themes[relation];
    const link = branchRelation(day[1], pair[1]);
    const signs: string[] = link ? [link] : [];
    if (peach(day[1]) === pair[1]) signs.push("도화");
    return {
      from: wallTime(term), until: wallTime(next), term: term.name, pair, relation,
      signs, topic, text, actions: [a, b, c], line: prompts[pair[1]],
    };
  });
}
