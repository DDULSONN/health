import { branchRelation, chart } from "./chart";
import { yearlyReadings } from "./cycles";
import { habits } from "./habits";
import { partnership } from "./partnership";
import { affinity } from "./affinity";
import { monthReadings } from "./months";
import { stems, branches, openingScenes } from "./portraits";
import { elements, type SajuInput, type SajuPreview, type SajuReport, type Reading } from "./types";

function readChart(input: SajuInput) {
  const { year, month, day, hour, counts, notes } = chart(input);
  const stem = stems[day.name[0] as keyof typeof stems];
  const branch = branches[day.name[1] as keyof typeof branches];
  const preview: SajuPreview = {
    headline: stem.headline,
    symbol: day.name[0] + "(" + day.hanja[0] + ") · " + stem.symbol,
    intro: openingScenes[day.name as keyof typeof openingScenes],
    pillars: [hour, day, month, year],
    counts, notes: [...notes, day.name[0] + "(" + day.hanja[0] + ") · " + stem.image],
  };
  return { preview, day, month, hour, branch, stem };
}

export function buildSajuReport(input: SajuInput, now = new Date()): SajuReport {
  const { preview, day, month, hour, branch, stem } = readChart(input);
  const { counts } = preview;
  const max = Math.max(...Object.values(counts));
  const prominent = elements.filter(e => counts[e] === max);
  // A tie across several elements isn't evidence that any one dominates.
  const pattern = prominent.length <= 2
    ? prominent.map(e => habits[e].style)
    : ["여러 오행이 같은 횟수로 나와요. 여기선 나를 나타내는 일간의 오행인 " + day.top + "에 맞춰 한 장면을 골랐어요.", habits[day.top].style];
  const meeting = month ?? day;
  const tension = month && branchRelation(day.name[1], month.name[1]);
  const dynamic = tension === "충"
    ? "월지와 일지가 마주 보는 ‘충’이에요. 모임에선 누구와도 금세 어울리는 모습에 반했는데, 막상 사귀니 둘만의 시간이 아쉬울 수도 있죠. 처음 반한 이유가 가끔 서운해지는 이유이기도 해요."
    : tension === "육합"
      ? "월지와 일지가 짝을 이루는 ‘육합’이에요. 처음 마음에 든 모습이 가까워진 뒤에도 남아 있는지 궁금하다면, 둘 다 지친 평일 저녁엔 서로를 어떻게 대하는지 떠올려 보세요."
      : tension === "같은 지지"
        ? "월지와 일지에 같은 글자가 있어요. 익숙한 사람에겐 설명을 자꾸 생략하게 되죠. ‘너도 당연히 그럴 줄 알았어’라는 말이 나온 게 언제였나요?"
        : null;
  const chapters: Reading[] = [
    {
      title: "한 번 더 만나고 싶을 때",
      basis: (month ? "첫 만남의 분위기 · 월지 " : "월지가 미정이라 일지 ") + meeting.name[1] + "(" + meeting.bottom + ") · 호감 표현은 일간 " + day.name[0],
      paragraphs: [habits[meeting.bottom].first, stem.shadow],
      prompt: stem.line,
    },
    {
      title: branch.need,
      basis: "가까운 사이에 바라는 것 · 배우자궁인 일지 " + day.name[1] + "(" + day.hanja[1] + ")",
      paragraphs: [branch.attraction, ...(dynamic ? [dynamic] : [])],
    },
    {
      title: "내가 사랑을 표현하는 방식",
      basis: "표면에 보이는 오행 · " + prominent.join("·") + (prominent.length === 1 ? " " : " 각 ") + max + "개",
      paragraphs: pattern,
      prompt: "내가 별생각 없이 한 일 중에, 너한텐 유난히 좋았던 게 있어?",
    },
    {
      title: "말이 어긋나기 시작하는 순간",
      basis: "나를 나타내는 일간 · " + day.name[0] + "(" + day.top + ")",
      paragraphs: [habits[day.top].friction],
      prompt: habits[day.top].repair,
    },
    {
      title: "결혼을 생각한다면",
      basis: "함께 사는 모습 · 일지 " + day.name[1] + (hour ? " · 시지 " + hour.name[1] : " 중심"),
      paragraphs: hour ? [branch.home, habits[hour.bottom].ritual] : [branch.home],
      prompt: branch.question,
    },
    partnership(day.name),
  ];
  return {
    ...preview, version: 2, chapters, years: yearlyReadings(day.name, now),
    affinity: affinity(day, month), months: monthReadings(day.name, now),
  };
}
