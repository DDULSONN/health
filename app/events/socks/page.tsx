import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SocksEvent } from "@/components/events/SocksEvent";
import { SOCKS_TOTAL } from "@/lib/socks-event";

const title = "양말은 제가 짝 맞춰드릴게요 · 짐툴 연말 이벤트";
const description = `12월 25일부터 31일까지, 짐툴 회원 최대 ${SOCKS_TOTAL}분께 일반사람이 직접 만든 스포츠 양말을 한 켤레씩 선물해요.`;

export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, locale: "ko_KR", type: "website", url: "/events/socks" },
  twitter: { card: "summary", title, description },
};

export default function SocksEventPage() {
  if (process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED !== "1") notFound();
  return <SocksEvent />;
}
