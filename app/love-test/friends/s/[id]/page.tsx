import type { Metadata } from "next";
import { publicName } from "@/lib/friend-style-public";
import { sharePath } from "@/lib/friend-style";
import FriendQuiz from "../../FriendQuiz";

export const dynamic = "force-dynamic";
type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const name = await publicName(id);
  if (!name) return { title: "참여할 수 없는 초대 | 짐툴", openGraph: null, twitter: null };
  const title = name + "의 연애 스타일, 네 눈엔 어때?";
  const description = "친구만 아는 내 모습이 궁금해. 로그인 없이 익명으로 6문항!";
  const images = [{ url: "/api/friend-style/og/" + id, width: 1200, height: 630 }];
  return { title, description, openGraph: { title, description, images, url: sharePath(id) },
    twitter: { card: "summary_large_image", title, description, images } };
}
export default async function Page({ params }: Props) {
  const { id } = await params;
  const name = await publicName(id);
  return <FriendQuiz key={id} invite={{ id, name }} />;
}
