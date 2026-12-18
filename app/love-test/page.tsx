import type { Metadata } from "next";
import { typeForId } from "@/lib/love-test";
import LoveTest from "./LoveTest";

type Params = { searchParams: Promise<{ t?: string | string[] }> };

export async function generateMetadata({ searchParams }: Params): Promise<Metadata> {
  const friend = typeForId((await searchParams).t);
  const title = friend ? `${friend.name} · 운동 연애 성향 테스트` : "운동하는 사람 연애 성향 테스트";
  const description = friend ? `“${friend.quote}” 나도 테스트하고 서로의 연애 스타일을 비교해 봐요.`
    : "연애도 같이 운동하는 게 좋을까? 12가지 상황으로 알아보는 내 연애 스타일과 데이트 코스.";
  return {
    title,
    description,
    alternates: { canonical: "/love-test" },
    openGraph: { title, description, siteName: "짐툴", type: "website", locale: "ko_KR" },
    twitter: { card: "summary", title, description },
  };
}

export default async function Page({ searchParams }: Params) {
  const friend = typeForId((await searchParams).t);
  return <LoveTest key={friend?.id} sharedTypeId={friend?.id} />;
}
