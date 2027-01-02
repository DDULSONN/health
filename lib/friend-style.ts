import { normalizeNickname, validateNickname } from "@/lib/nickname";

export const BASE = "/love-test/friends";
export const MANAGE = BASE + "/s/manage";
export const sharePath = (id: string) => BASE + "/s/" + id;
export const validId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id);
export const validKey = (key: unknown): key is string => typeof key === "string" && /^[0-9a-f]{64}$/.test(key);
export function nicknameError(value: string) {
  const name = normalizeNickname(value);
  return validateNickname(name) || (name.replace(/\D/g, "").length >= 7 ? "연락처 대신 별명을 써 주세요." : null);
}

export const scenes = [
  { topic: "연락", me: "연애를 시작하면 연락은 얼마나 해?", them: "연애하면 연락을 얼마나 할까?",
    options: ["별일 없어도 하루 종일 톡", "각자 일 보고 여유 생길 때 연락"] },
  { topic: "이상형", me: "마음이 제일 먼저 가는 사람은?", them: "어떤 사람한테 가장 먼저 반할까?",
    options: ["딱 내 취향인 얼굴", "운동한 티가 나는 몸", "성격이 잘 맞는 사람", "대화가 술술 통하는 사람"] },
  { topic: "운동", me: "연인이 매일 헬스장에 간다면?", them: "연인이 매일 헬스장에 간다면 뭐라고 할까?",
    options: ["꾸준한 거 진짜 멋있다", "나도 갈래! 오늘은 뭐 해?", "이번 주엔 나랑도 좀 놀자", "잘 다녀와, 나도 할 게 있어"] },
  { topic: "썸", me: "좋아하는 사람이 생기면?", them: "좋아하는 사람이 생기면 어떻게 할까?",
    options: ["먼저 만나자고 한다", "툭툭 장난치며 반응을 본다", "눈도 못 마주치고 뚝딱거린다", "톡 창만 열었다 닫았다 한다"] },
  { topic: "데이트", me: "둘 다 계획 없는 토요일, 뭐 할까?", them: "둘 다 계획 없는 토요일에 뭘 하자고 할까?",
    options: ["근처 공원에서 같이 달리기", "맛집부터 야경까지 풀코스", "카페에서 느긋하게 수다", "낮엔 각자 놀고 저녁만 같이"] },
  { topic: "애정 표현", me: "연인이 지친 목소리로 전화했어. 나는?", them: "지친 연인한테 전화가 오면 어떻게 할까?",
    options: ["간식 들고 만나러 간다", "오늘 있었던 일을 끝까지 듣는다", "어떻게 도와줄지 같이 고민한다", "웃긴 짤을 찾아서 보내준다"] },
];

export function validAnswers(value: unknown): value is number[] {
  return Array.isArray(value) && value.length === scenes.length && scenes.every((scene, i) =>
    Number.isInteger(value[i]) && value[i] >= 0 && value[i] < scene.options.length);
}

type Portrait = {
  name: string; line: string; strengths: [string, string, string]; partner: string;
  example: [number, number, number, number, number, number]; cat: string;
};
function cat(name: string, line: string, strengths: Portrait["strengths"], partner: string,
  example: Portrait["example"], art = "guide-v2"): Portrait {
  return { name: name + " 짐냥이", line, strengths, partner, example, cat: "/mascot/jimnyang-" + art + ".webp" };
}

export const portraits = [
  cat("운동보다 연애가 급한", "오늘 하체 하는 날인데… 네가 보고 싶다면 상체만 할게.",
    ["솔직한 애정 표현", "둘만의 시간 만들기", "빠른 약속 잡기"], "같이 보내고 싶은 시간을 먼저 말해주는 사람", [0,0,2,0,1,0]),
  cat("철벽 치는 순두부", "낯은 좀 가려도, 네가 흘려 말한 건 다 기억해.",
    ["세심한 관찰", "신중한 약속", "말보다 행동"], "답을 재촉하지 않고 편하게 기다려 주는 사람", [1,2,0,2,2,0], "rain"),
  cat("근육에 약한", "넓은 어깨에 한 번, 그걸 만든 꾸준함에 두 번 반해.",
    ["아낌없는 칭찬", "노력 알아보기", "자연스러운 응원"], "좋아하는 일에 꾸준히 시간을 쓰는 사람", [1,1,0,1,1,2], "summer"),
  cat("연락 기다리는 자존심", "먼저 톡 안 한다고 했지, 안 기다린다고는 안 했어.",
    ["말투 속 감정 읽기", "다정한 안부", "상대 페이스 존중"], "연락에 밀당 없이 마음을 자주 표현하는 사람", [0,0,0,3,2,1], "rain"),
  cat("혼자서도 행복한", "각자 신나게 놀다가 저녁에 무용담을 나누자.",
    ["취미 존중", "건강한 거리감", "흔들리지 않는 일상"], "혼자만의 시간도 약속만큼 소중히 여기는 사람", [1,2,3,3,3,2], "summer"),
  cat("썸만 타면 고장 나는", "단톡방에선 말이 많은데 네 앞에선 왜 이러지?",
    ["꾸밈없는 리액션", "작은 변화 발견", "진심 어린 웃음"], "어색한 순간까지 웃어넘겨 주는 사람", [0,0,1,2,2,3]),
  cat("알고 보면 직진형", "평소엔 느긋해도 좋아하는 마음엔 브레이크가 없어.",
    ["확실한 의사 표현", "빠른 결정", "약속을 지키는 힘"], "좋고 싫은 걸 분명하게 이야기해 주는 사람", [1,0,3,0,1,2], "summer"),
  cat("연애하면 한없이 다정한", "네가 오늘 잘 먹었는지, 그게 제일 궁금해.",
    ["안부 챙기기", "든든한 공감", "사소한 기념일 기억"], "고마운 마음을 말과 행동으로 돌려주는 사람", [0,2,2,2,2,1], "rain"),
  cat("커플 운동화부터 고르는", "좋아하면 같이 하고 싶은 운동이 하나씩 늘어나.",
    ["같이 도전하기", "기운 북돋기", "신나는 데이트 제안"], "처음 해보는 운동도 흔쾌히 따라나서는 사람", [0,1,1,0,0,0], "summer"),
  cat("밤샘 통화 예약한", "잘 자라고 말한 뒤에 시작하는 얘기가 제일 재밌어.",
    ["진짜 궁금해하기", "편안한 대화", "마음 풀어주기"], "시시콜콜한 얘기도 즐겁게 나누는 사람", [0,3,3,3,2,1], "rain"),
  cat("웃기고 싶어서 설레는", "좋아하는 사람이 웃으면 내 하루도 성공이야.",
    ["분위기 풀기", "둘만의 농담", "즐거운 일상 만들기"], "농담을 잘 받아주고 먼저 장난도 거는 사람", [0,3,2,1,1,3]),
  cat("조용히 내 편이 되는", "힘든 날이면 해결할 일부터 슬쩍 나눠 들어.",
    ["침착한 대화", "현실적인 배려", "꾸준한 신뢰"], "작은 도움도 알아보고 표현해 주는 사람", [1,2,0,1,3,2], "rain"),
];

// The weights also resolve distance ties by the most characteristic scenes.
export function styleOf(answers: number[]) {
  if (!validAnswers(answers)) throw new Error("Incomplete answers");
  const weights = [1, 2, 1.5, 2.5, 1.5, 2];
  let best = 0, max = -1;
  portraits.forEach((item, i) => {
    const score = item.example.reduce((sum, a, j) => sum + (a === answers[j] ? weights[j] : 0), 0);
    if (score > max) { max = score; best = i; }
  });
  return best;
}

export function compareVotes(mine: number[], votes: number[][]) {
  const stats = scenes.map(scene => scene.options.map(() => 0));
  const types = portraits.map(() => 0);
  const own = styleOf(mine);
  let same = 0;
  for (const vote of votes) {
    types[styleOf(vote)]++;
    vote.forEach((choice, i) => {
      stats[i][choice]++;
      if (mine[i] === choice) same++;
    });
  }
  const count = votes.length;
  const top = Math.max(...types);
  const leaders = types.flatMap((n, i) => n && n === top ? [i] : []);
  return { own, stats, count, same, leaders, top, percent: count ? Math.round(same * 100 / (count * scenes.length)) : null };
}

export type StyleResult = ReturnType<typeof compareVotes> & {
  id: string; nickname: string; answers: number[]; stopped: boolean;
};
export const channels = ["kakao", "copy", "mobile", "story"] as const;
export type Channel = typeof channels[number];
