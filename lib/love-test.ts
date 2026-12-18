// Each preference gets three independently worded votes. The positions of
// the two answers alternate, so the order on screen is not the score.
const preferences = {
  expression: ["말로 표현", "행동으로 표현"],
  plans: ["미리 계획", "그날 기분대로"],
  time: ["둘이 함께", "각자의 시간"],
  dates: ["움직이며 충전", "쉬면서 충전"],
} as const;
type Preference = keyof typeof preferences;
export type Choice = 0 | 1;
type Question = {
  scene: string;
  text: string;
  answers: [string, string];
  axis: Preference;
  first: Choice;
};

export const questions: readonly Question[] = [
  {
    scene: "첫 만남", text: "러닝 모임에서 만난 사람이 자꾸 생각난다. 다음 날 나는?",
    answers: ["“어제 같이 뛰어서 좋았어요” 하고 톡을 보낸다.", "어제 궁금해하던 러닝 코스를 찾아서 보내준다."],
    axis: "expression", first: 0,
  },
  {
    scene: "첫 데이트", text: "토요일에 보기로 했다. 어디서 뭘 할까?",
    answers: ["일단 만나서 날씨 보고 정하자!", "갈 만한 곳 두 군데를 골라서 미리 보내자."],
    axis: "plans", first: 1,
  },
  {
    scene: "운동 메이트", text: "드디어 같은 헬스장에 등록했다. 더 설레는 쪽은?",
    answers: ["각자 운동하고 끝나면 둘이 밥 먹기.", "세트 사이에 장난치며 번갈아 보조해 주기."],
    axis: "time", first: 1,
  },
  {
    scene: "휴일", text: "일주일 만에 만났는데 날씨까지 완벽하다. 첫 코스는?",
    answers: ["자전거를 빌려서 강 건너까지 달린다.", "돗자리 펴고 누워서 서로의 노래를 듣는다."],
    axis: "dates", first: 0,
  },
  {
    scene: "개인 기록", text: "연인이 첫 10km를 완주했다. 결승선에서 내가 먼저 할 일은?",
    answers: ["미리 챙겨 둔 시원한 물과 수건을 건넨다.", "“막판 오르막까지 뛰더라! 진짜 멋있었어.”"],
    axis: "expression", first: 1,
  },
  {
    scene: "주말 여행", text: "둘이 가는 첫 여행. 숙소 예약을 마치고 나면?",
    answers: ["일출 시간과 산책로, 아침 먹을 곳도 찾아본다.", "이제 준비 끝! 현지에서 끌리는 곳에 가야지."],
    axis: "plans", first: 0,
  },
  {
    scene: "평일 저녁", text: "야근이 취소돼 두 사람 모두 두 시간이 비었다.",
    answers: ["잠깐이라도 동네에서 만나 같이 걷고 싶다.", "각자 밀린 일을 하고 자기 전에 통화하고 싶다."],
    axis: "time", first: 0,
  },
  {
    scene: "기념일", text: "상대가 기념일 선물로 준비했다면 더 반가운 건?",
    answers: ["뷰 좋은 숙소에서 늦잠 자고 조식 먹기.", "둘 다 처음 해 보는 서핑 강습 받기."],
    axis: "dates", first: 1,
  },
  {
    scene: "유난히 긴 하루", text: "오늘따라 기운이 없다는 연인. 내게 더 익숙한 위로는?",
    answers: ["전화해서 한참 이야기를 듣고 고생했다고 말한다.", "저녁은 신경 안 써도 되게 좋아하는 걸 포장해 간다."],
    axis: "expression", first: 0,
  },
  {
    scene: "비 오는 날", text: "야외 운동을 하려는데 비 예보가 떴다. 어떻게 할까?",
    answers: ["아침에 일어나서 창밖 보고 결정하자.", "비 오면 갈 실내 데이트 장소를 정해 둔다."],
    axis: "plans", first: 1,
  },
  {
    scene: "새 취미", text: "연인이 요즘 푹 빠진 클라이밍. 나한테도 해 보자고 한다.",
    answers: ["“난 내 운동이 좋아. 대신 영상 찍으면 보여줘!”", "“같이 해 보면 재밌겠다. 다음에 나도 갈래!”"],
    axis: "time", first: 1,
  },
  {
    scene: "집에 가기 전", text: "저녁을 먹고도 헤어지기 아쉽다. 마지막 한마디는?",
    answers: ["“우리 한 정거장만 더 걸을까?”", "“저기 디저트 맛있대. 조금만 더 앉아 있자.”"],
    axis: "dates", first: 0,
  },
];

export type RomanceType = {
  id: string;
  name: string;
  quote: string;
  strength: string;
  caution: string;
  date: string;
  traits: string[];
};
type Portrait = Omit<RomanceType, "traits">;
type ProfileKey = `${Choice}${Choice}${Choice}${Choice}`;

// Keys follow expression, plans, time and dates, in that order.
const portraits: Record<ProfileKey, Portrait> = {
  "0000": {
    id: "captain", name: "두 사람의 러닝 캡틴", quote: "토요일 아침에 같이 뛸래? 너랑 가고 싶은 길이 있어.",
    strength: "둘이 하기로 한 작은 약속을 놓치지 않아요. 함께 세운 목표에 도착하는 날, 꼭 상대의 노력을 말로 짚어 주죠.",
    caution: "데이트까지 훈련표처럼 느껴지진 않는지 가끔 물어봐요. 끝나는 시간을 비워 두는 것도 좋아요.",
    date: "강변 왕복 코스를 반씩 맡아 고르고, 돌아오는 길엔 서로의 최애 간식을 사 주세요.",
  },
  "0001": {
    id: "picnic", name: "피크닉 설계자", quote: "그늘 좋은 자리 알아뒀어. 우리 거기서 하루 종일 얘기하자.",
    strength: "상대가 무심코 말한 취향을 기억해 다음 약속에 담아요. 함께 보내는 편안한 시간이 애정 표현이에요.",
    caution: "신경 쓴 만큼 반응이 크지 않아도 미리 실망하지 마세요. 어떤 순간이 가장 좋았는지 물어봐요.",
    date: "운동 뒤 들를 작은 빵집을 골라 두고, 공원에서 다음에 가고 싶은 곳을 하나씩 말해 보세요.",
  },
  "0010": {
    id: "coach", name: "따로 뛰는 응원단장", quote: "네 첫 대회 날 달력에 표시했어. 난 도착선에서 볼게!",
    strength: "각자가 자기 목표에 집중하는 사이에도 중요한 날엔 꼭 연락을 건네요. 떨어져 있어도 내 편이 있다는 느낌을 줘요.",
    caution: "응원이 조언으로만 들리는 날도 있어요. 일단 어땠는지부터 듣고 의견을 얹어 보세요.",
    date: "각자 원하는 속도로 다른 산책로를 돌고, 정해 둔 전망대에서 만나 사진을 남겨요.",
  },
  "0011": {
    id: "bench", name: "저녁 벤치의 대화가", quote: "낮엔 각자 운동하고, 저녁엔 네 얘기만 듣고 싶어.",
    strength: "혼자 보내는 시간도, 서로에게 집중할 시간도 미리 챙겨요. 바쁜 주간에도 다음 만남이 분명한 사람이에요.",
    caution: "정해진 약속 사이가 길어지면 보고 싶다는 짧은 말도 잊지 마세요.",
    date: "주중 저녁 한 시간을 비워 두고 조용한 찻집에서 이번 주 가장 웃겼던 일을 나눠요.",
  },
  "0100": {
    id: "spark", name: "번개 데이트 선수", quote: "지금 하늘 봤어? 운동화 신고 나와, 같이 노을 보러 가자.",
    strength: "좋은 순간을 발견하면 바로 상대를 떠올리고 표현해요. 평범한 퇴근길도 금방 둘만의 추억으로 바꿔요.",
    caution: "제안할 때는 오늘이 아니어도 좋다는 말을 더해 보세요. 편하게 거절할 수 있어야 다음 약속도 신나요.",
    date: "근처 공원에 가서 산책, 배드민턴, 자전거 중 그날 둘 다 끌리는 걸 골라 봐요.",
  },
  "0101": {
    id: "encore", name: "수다 연장전 MVP", quote: "우리 딱 5분만 더 얘기할까? 벌써 한 시간 됐네.",
    strength: "무계획으로 만나도 대화 하나면 시간이 금방 가요. 소소한 감정을 솔직하게 말해 어색한 첫 만남도 부드럽게 풀어내요.",
    caution: "즐거울수록 상대의 귀가 시간이나 내일 일정을 한 번 짚어 주세요.",
    date: "운동 끝나고 우연히 발견한 가게에 들어가 각자 상대에게 어울리는 음료를 골라 봐요.",
  },
  "0110": {
    id: "trail", name: "자유 코스 탐험가", quote: "오늘은 각자 모험하고, 밤에 제일 멋진 사진 한 장씩 보내자.",
    strength: "새로운 활동과 자기만의 세계가 있는 사람에게 끌려요. 혼자 다녀온 곳의 이야기가 둘의 다음 모험이 돼요.",
    caution: "각자 신나게 보내다 보면 둘만의 시간이 밀릴 수 있어요. 다음에 만날 날 하나는 골라 둬요.",
    date: "서로 자주 다니는 동네를 바꿔 걷다가 중간 지점에서 만나 각자의 발견을 소개해요.",
  },
  "0111": {
    id: "radio", name: "심야 라디오 DJ", quote: "이 노래 들으니까 네 생각났어. 시간 날 때 들어 봐.",
    strength: "각자의 일상을 존중하면서도 마음이 움직이는 순간은 말로 전해요. 부담 없이 대화를 이어 가는 재주가 있어요.",
    caution: "언제 한번 보자는 말만 반복되면 상대가 헷갈려요. 먼저 가능한 날을 두 개쯤 꺼내 봐요.",
    date: "각자 좋아하는 곡 세 곡을 가져와 조용한 음악 감상실에서 함께 들어 보세요.",
  },
  "1000": {
    id: "spotter", name: "믿음직한 보조 파트너", quote: "한 번 더 해 볼래? 내가 옆에서 잡아 줄게.",
    strength: "둘의 계획을 실제로 굴러가게 만드는 사람이에요. 준비물부터 끝난 뒤의 귀갓길까지 먼저 살피는 편이에요.",
    caution: "혼자 다 맡으면 지칠 수 있어요. 다음 코스를 고르는 즐거움은 상대에게 맡겨 봐요.",
    date: "초보자도 즐길 수 있는 실내 스포츠를 예약하고, 끝난 뒤 먹을 메뉴는 상대가 골라요.",
  },
  "1001": {
    id: "brunch", name: "브런치 예약왕", quote: "아침 운동 끝나면 배고프잖아. 네가 좋아하는 창가 자리로 잡았어.",
    strength: "말보다 준비한 한 끼로 마음이 전해지는 사람이에요. 둘이 편히 쉴 수 있도록 작은 불편부터 덜어 줘요.",
    caution: "행동에 담긴 뜻을 상대가 다 읽지는 못해요. 만나고 싶어서 준비했다는 말도 붙여 주세요.",
    date: "여유로운 시간에 브런치를 예약하고, 식사 후에는 근처 서점에서 서로 읽을 책을 골라 줘요.",
  },
  "1010": {
    id: "crew", name: "기록실의 숨은 크루", quote: "네 대회 날 챙길 거 여기 있어. 내 훈련 끝나고 데리러 올게.",
    strength: "상대의 목표를 대신 정하지 않고 필요한 순간에 힘을 보태요. 서로 다른 일정도 무리 없이 맞추는 편이에요.",
    caution: "일정 조율만 하다 보면 업무 대화 같을 수 있어요. 오늘 가장 기뻤던 순간도 물어봐요.",
    date: "각자 운동을 마친 뒤 볼링 한 게임을 예약해 두고, 점수보다 재밌는 세리머니를 남겨요.",
  },
  "1011": {
    id: "lounge", name: "회복 라운지 지킴이", quote: "혼자 좀 쉬고 나와. 저녁엔 내가 따뜻한 거 해 줄게.",
    strength: "조용히 쉬고 싶은 마음을 잘 이해해요. 약속한 시간에 변함없이 곁을 지켜 천천히 신뢰를 쌓아요.",
    caution: "혼자 있고 싶을 때 상대는 이유를 모를 수 있어요. 쉬고 나서 언제 연락할지 알려 주세요.",
    date: "주말 오후엔 각자 하고 싶은 일을 하고 저녁엔 한 편의 영화를 골라 나란히 봐요.",
  },
  "1100": {
    id: "relay", name: "찰떡 호흡 릴레이", quote: "네가 라켓 가져와. 공은 내가 챙길게!",
    strength: "갑작스러운 제안에도 기꺼이 손발을 맞춰요. 처음 해 보는 일도 같이 부딪쳐 보며 빠르게 가까워져요.",
    caution: "늘 상대에게 맞출 필요는 없어요. 오늘 정말 하고 싶은 걸 먼저 제안해 봐요.",
    date: "공원으로 나가 둘이 번갈아 종목을 정해요. 서툰 쪽이 다음 간식을 고르는 걸로!",
  },
  "1101": {
    id: "snack", name: "쉬는 시간 간식 요정", quote: "이거 마지막 한 입은 네 거야.",
    strength: "상대가 지친 날을 빨리 알아보고 그날 상황에 맞춰 챙겨요. 특별한 약속이 없어도 함께 있는 것만으로 편안해져요.",
    caution: "상대가 먼저 챙겨 주길 바라는 날엔 기다리기보다 원하는 걸 한 가지 말해 보세요.",
    date: "시장 골목을 천천히 돌며 서로가 좋아할 간식을 하나씩 사서 나눠 먹어요.",
  },
  "1110": {
    id: "rider", name: "바람 따라 라이더", quote: "먼저 한 바퀴 돌고 올게. 돌아오는 길에 네 자전거도 봐줄까?",
    strength: "각자 좋아하는 걸 하면서도 상대에게 필요한 일엔 몸이 먼저 움직여요. 서로의 취미가 달라도 신나게 지낼 줄 알아요.",
    caution: "도와주는 것과 같이 하고 싶다는 건 조금 달라요. 가끔은 함께하자는 말부터 건네 보세요.",
    date: "각자 좋아하는 길을 한 구간씩 골라 하나의 자전거 코스로 이어 봐요.",
  },
  "1111": {
    id: "rest", name: "느긋한 휴식일 파트너", quote: "답장은 천천히 해. 네가 찾던 간식, 오는 길에 사 놨어.",
    strength: "기분과 컨디션에 따라 일정을 바꾸는 데 너그러워요. 상대의 시간을 존중하면서도 작은 행동으로 곁에 있어 줘요.",
    caution: "편하게 해 주려는 배려가 무관심처럼 느껴질 수도 있어요. 만나서 좋았다는 말로 하루를 닫아 봐요.",
    date: "느지막이 만나 좋아하는 카페에 앉아 각자 책을 읽다가 마음에 드는 문장을 바꿔 읽어요.",
  },
};

const axes = ["expression", "plans", "time", "dates"] as const;
const types: RomanceType[] = Object.entries(portraits).map(([key, portrait]) => ({
  ...portrait,
  traits: axes.map((axis, i) => preferences[axis][key[i] === "0" ? 0 : 1]),
}));

export function typeForId(id: unknown): RomanceType | undefined {
  return types.find(type => type.id === id);
}

export function scoreQuiz(answers: readonly Choice[]): RomanceType {
  if (answers.length !== questions.length) throw new Error("모든 문항에 답해 주세요.");
  const votes = { expression: 0, plans: 0, time: 0, dates: 0 };
  questions.forEach(({ axis, first }, i) => {
    if (answers[i] !== 0 && answers[i] !== 1) throw new Error("답변을 다시 선택해 주세요.");
    votes[axis] += answers[i] === first ? 0 : 1;
  });
  const key = axes.map(axis => votes[axis] >= 2 ? 1 : 0).join("") as ProfileKey;
  return typeForId(portraits[key].id)!;
}

const balanceTips = [
  "한 사람은 말로, 한 사람은 행동으로 마음을 전해요. 평소 고마웠던 행동을 오늘 한 번 말로 짚어 주세요.",
  "약속을 잡는 방식이 달라요. 시간과 장소만 정해 두고 다음 코스는 만나서 정해 보면 어때요?",
  "함께 있고 싶은 시간이 달라요. 각자 운동을 마치고 밥은 같이 먹는 날을 정해 보세요.",
  "쉬는 방식이 달라요. 첫 코스는 짧은 산책으로, 다음 코스는 편히 앉을 수 있는 곳으로 잡아 봐요.",
];

export function compareTypes(mine: RomanceType, friend: RomanceType) {
  const common = mine.traits.filter((trait, i) => friend.traits[i] === trait);
  const different = mine.traits.findIndex((trait, i) => friend.traits[i] !== trait);
  return {
    common,
    tip: different < 0
      ? "네 가지 취향이 모두 같아요! 이번엔 서로 생각한 데이트 코스를 따로 적어 보고 얼마나 닮았는지 비교해 봐요."
      : balanceTips[different],
  };
}

export function resultPath(type: RomanceType) {
  return `/love-test?t=${encodeURIComponent(type.id)}`;
}
