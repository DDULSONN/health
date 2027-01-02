import type { Metadata } from "next";
import { BASE } from "@/lib/friend-style";
import FriendQuiz from "./FriendQuiz";

export const metadata: Metadata = {
  title: "친구가 보는 내 연애 스타일 | 짐툴",
  description: "나는 직진파, 친구 눈엔 철벽파? 6문항으로 짐냥이 연애 유형을 찾고 친구들이 고른 답과 비교해 보세요.",
  alternates: { canonical: BASE },
};

export default function Page() {
  return <FriendQuiz />;
}
