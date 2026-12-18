import { calculateSaju, getIpchun } from "@fullstackfamily/manseryeok";
import { branchRelation, stemRelation } from "./chart";
import type { Reading } from "./types";

// Interpretive prompts, not forecasts of an event, spouse or date.
const themes = {
  비견: ["나란히 서는 연습", "비슷한 취미를 가진 사람과 가까워지는 과정을 돌아보세요. 운동 경력이나 기록이 달라도 서로의 방식에 참견하지 않을 때 친밀감이 더 자연스럽게 자라요.", "혼자 하고 싶은 일과 꼭 같이 하고 싶은 일을 하나씩 골라 볼까요?"],
  겁재: ["비교 대신 둘만의 기준", "친구들의 결혼 소식이 내 관계의 진도를 결정하고 있지는 않은가요? 집이나 예식 얘기보다 먼저, 서로 원하는 하루의 모습을 따로 적어 보고 겹치는 곳을 찾아보세요.", "남들 눈치를 안 봐도 된다면 우리는 뭘 선택할까요?"],
  식신: ["편한 일상에서 드러나는 호감", "큰 이벤트보다 자주 반복할 수 있는 작은 즐거움에 주목해 보세요. 좋아하는 아침 메뉴를 같이 먹는 날을 정해 보면 두 사람의 평소 속도가 보여요.", "우리가 매주 해도 질리지 않을 일은 뭘까요?"],
  상관: ["솔직함에 온기를 더할 때", "재치 있는 한마디가 긴장을 풀어 주기도 하지만 진지한 이야기를 피하는 습관이 될 수도 있어요. 농담으로 넘겼던 마음 한 가지를 담백하게 다시 꺼내 보세요.", "그때는 웃으면서 얘기했는데, 사실 조금 서운했어요. 들어 줄래요?"],
  편재: ["만남의 반경을 한 칸 넓히기", "익숙한 약속 대신 평소 안 가던 동네에서 모임에 참여해 보세요. 여러 사람 속에서 나를 대하는 모습과 둘만 있을 때의 차이도 살펴볼 만해요.", "같이 처음 도전해 보고 싶은 게 있어요?"],
  정재: ["작은 약속을 지키는 힘", "데이트 비용이나 이동 시간을 누가 더 부담하고 있는지 점검해 보세요. 늘 같은 사람이 먼 길을 오고 있다면 다음 세 번의 약속을 번갈아 정해 보는 것도 좋아요.", "시간과 비용 중 요즘 어떤 쪽이 더 부담돼요?"],
  편관: ["서두르지 않을 용기", "빠른 결정을 요구받을 때의 마음을 눈여겨보세요. 설렘과 부담이 함께 든다면 대답할 시간을 요청해 보고 그 시간을 상대가 존중하는지 확인하세요.", "중요한 얘기라 이번 주말까지 생각해 보고 같이 정해도 될까요?"],
  정관: ["서로의 기대를 약속으로", "관계를 부르는 이름보다 그 안에서 지키고 싶은 행동을 먼저 정해 보세요. 가족 행사에 함께 가는 범위처럼 당연하다고 여긴 일에서 기준이 다를 수 있어요.", "우리 사이에 꼭 지키고 싶은 약속이 하나 있다면 뭐예요?"],
  편인: ["혼자 쉴 때도 연결되기", "연락이 뜸한 날마다 마음을 추측하게 된다면 잠깐 멈춰 보세요. 각자 충전하는 시간과 다시 연락할 시점을 함께 알려 주면 불필요한 오해를 덜 수 있어요.", "오늘은 조용히 쉬고 싶어요. 내일 점심에 전화할까요?"],
  정인: ["돌봄을 주고받는 방식", "도움을 주기 전에 어떤 도움이 필요한지 물어보세요. 잘해 주고 싶은 마음이 클수록 해결책을 찾아 주는 것과 그저 들어 주는 것의 차이를 놓치기 쉬워요.", "지금은 같이 방법을 찾을까요, 아니면 그냥 들어 드릴까요?"],
};

export function yearlyReadings(day: string, now: Date): Reading[] {
  const local = new Date(now.getTime() + 9 * 3600_000);
  const year = local.getUTCFullYear();
  const t = getIpchun(year);
  const first = year - Number(local.getTime() < Date.UTC(year, t.month - 1, t.day, t.hour, t.minute));
  return [first, first + 1, first + 2].map(y => {
    const term = getIpchun(y);
    const pair = calculateSaju(y, 6, 1).yearPillar;
    const relation = stemRelation(day[0], pair[0]);
    const [title, theme, prompt] = themes[relation];
    const link = branchRelation(day[1], pair[1]);
    const paragraphs = [theme];
    if (link === "육합") paragraphs.push("일지와 해의 지지가 짝을 이루는 육합이에요. 합이 잘 맞아도, 어느 한쪽만 양보하고 있는 건 아닌지 확인해 보세요.");
    if (link === "충") paragraphs.push("일지와 해의 지지가 마주 보는 충이에요. 이별을 뜻하지 않아요. 이사나 근무 시간처럼 관계에 영향을 줄 만한 변화를 미리 나눠 보세요.");
    if (link === "같은 지지") paragraphs.push("일지와 같은 글자가 돌아와요. 이전 관계에서 반복했던 선택 중 이번에도 이어 갈 것과 바꿀 것을 나눠 보세요.");
    return { title: y + " · " + title, basis: term.month + "월 " + term.day + "일 입춘부터 · " + pair + "년 · " + relation + (link ? " · " + link : ""), paragraphs, prompt };
  });
}
