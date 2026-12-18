import { branchRelation, chart } from "./chart";
import { yearlyReadings } from "./cycles";
import { habits } from "./habits";
import { partnership } from "./partnership";
import { affinity } from "./affinity";
import { monthReadings } from "./months";
import { stems, branches } from "./portraits";
import { elements, type SajuInput, type SajuPreview, type SajuReport, type Reading } from "./types";

function readChart(input: SajuInput) {
  const { year, month, day, hour, counts, notes } = chart(input);
  const stem = stems[day.name[0] as keyof typeof stems];
  const branch = branches[day.name[1] as keyof typeof branches];
  const preview: SajuPreview = {
    headline: stem.headline,
    symbol: day.name[0] + "(" + day.hanja[0] + ") · " + stem.symbol,
    intro: stem.intro,
    pillars: [hour, day, month, year],
    counts, notes,
  };
  return { preview, day, month, hour, branch, stem };
}

export function buildSajuPreview(input: SajuInput) {
  return readChart(input).preview;
}

export function buildSajuReport(input: SajuInput, now = new Date()): SajuReport {
  const { preview, day, month, hour, branch, stem } = readChart(input);
  const { counts } = preview;
  const max = Math.max(...Object.values(counts));
  const prominent = elements.filter(e => counts[e] === max);
  const expressions = {
    목: "상대가 도전하고 싶다던 일을 기억하고 같이 시작해 주는 것",
    화: "헤어지는 길에 오늘 좋았던 순간을 구체적으로 말해 주는 것",
    토: "피곤한 날에도 평소의 약속과 안부를 챙기는 것",
    금: "애매했던 약속을 미리 정리해 상대가 마음 놓고 기다릴 수 있게 하는 것",
    수: "말수가 줄어든 날 무슨 일이 있는지 조용히 살피는 것",
  };
  const pattern = prominent.length <= 2
    ? prominent.map(e => habits[e].style + "을 떠올려 보세요. " + expressions[e] + "도 그중 하나예요.")
    : ["여러 기운이 같은 횟수로 나타나요. 상황에 따라 표현을 바꿔 볼까요? " + expressions[day.top] + "부터 시작해 보세요."];
  const meeting = month ?? day;
  const routine = hour ?? day;
  const tension = month && branchRelation(day.name[1], month.name[1]);
  const dynamic = tension === "충"
    ? "일지와 월지가 서로 마주 보는 충이에요. 바깥에서 보내는 시간과 둘만의 시간이 부딪힐 때가 이 관계의 점검 지점이에요. 각자 지키고 싶은 일정부터 나눠 보세요."
    : tension === "육합"
      ? "일지와 월지가 짝을 이루는 육합이에요. 평소 생활과 둘이 원하는 일상이 자연스럽게 겹치는 모습으로 읽어요. 취향이 비슷해도 동의가 필요한 일은 따로 물어보세요."
      : tension === "같은 지지"
        ? "월지와 일지에 같은 글자가 있어요. 평소 익숙한 방식이 연애에서도 편하게 느껴질 수 있어요. 상대에게도 같은 방식이 편한지는 별개의 질문이에요."
        : null;
  const chapters: Reading[] = [
    {
      title: "호감이 잘 전해지는 첫 만남",
      basis: month ? "만남의 배경을 보는 월지 · " + month.name[1] + "(" + month.bottom + ")" : "일지 · " + day.name[1],
      paragraphs: [habits[meeting.bottom].first, stem.shadow],
      prompt: stem.line,
    },
    {
      title: branch.need,
      basis: "배우자궁으로 보는 일지 · " + day.name[1] + "(" + day.hanja[1] + ")",
      paragraphs: [branch.attraction, ...(dynamic ? [dynamic] : [])],
    },
    {
      title: "내가 사랑을 표현하는 방식",
      basis: "표면에 보이는 오행 · " + prominent.join("·") + (prominent.length === 1 ? " " : " 각 ") + max + "개",
      paragraphs: [...pattern, "내가 자주 하는 표현과 상대가 받고 싶은 표현이 같은지 확인해 보세요."],
      prompt: "최근에 내가 한 일 중에서 어떤 순간이 가장 다정하게 느껴졌어요?",
    },
    {
      title: "서운할 때 먼저 건넬 한마디",
      basis: "나를 나타내는 일간 · " + day.name[0] + "(" + day.top + ")",
      paragraphs: [habits[day.top].friction],
      prompt: habits[day.top].repair,
    },
    {
      title: "결혼을 생각한다면",
      basis: "함께 사는 모습 · 일지 " + day.name[1] + (hour ? " · 시지 " + hour.name[1] : " 중심"),
      paragraphs: [branch.home, habits[routine.bottom].ritual],
      prompt: branch.question,
    },
    partnership(day.name),
  ];
  return {
    ...preview, version: 2, chapters, years: yearlyReadings(day.name, now),
    affinity: affinity(day, month), months: monthReadings(day.name, now),
  };
}
