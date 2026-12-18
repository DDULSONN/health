import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { sajuVisible } from "@/lib/saju/visibility";
import Link from "next/link";
import cover from "./jimnyang-saju.webp";
import css from "./saju.module.css";

const shareImage = { url: cover.src, width: cover.width, height: cover.height, alt: "매화 아래서 원앙 한 쌍을 보며 책을 쓰는 짐냥이" };

export const metadata: Metadata = sajuVisible ? {
  title: "연애·결혼 사주",
  description: "일주와 오행으로 보는 연애 성향, 잘 맞는 상대와 결혼 생활, 12개월 연애운과 3년의 흐름을 한 번에 살펴보세요. 1회 1,000원.",
  alternates: { canonical: "/saju" },
  openGraph: { title: "나는 누구와 오래갈까?", description: "짐냥이의 연애·결혼 사주 · 12개월 연애운과 3년의 흐름 · 1회 1,000원", url: "/saju", images: [shareImage] },
  twitter: { card: "summary_large_image", title: "나는 누구와 오래갈까? | 짐툴", images: [shareImage] },
} : { robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  if (!sajuVisible) notFound();
  return (
    <main className={css.scene} id="reading">
      <div className={css.sheet}>
        {children}
        <aside className={css.fine}>
          <p>명리의 상징으로 내 연애를 돌아보는 풀이예요. 만남이나 결혼 시기를 단정하지 않아요.</p>
          <details>
            <summary>사주는 어떻게 계산하나요?</summary>
            <p>한국 표준시(UTC+9) 기준이에요. 일주는 자정, 연주는 입춘, 월주는 절입 시각에 바뀌어요. 출생지별 경도·서머타임은 따로 보정하지 않아요.</p>
            <p>각 기둥 위의 글자는 천간, 아래는 지지예요. 태어난 날의 천간인 일간을 중심으로 다른 천간과의 오행·음양 관계를 십성으로 표시해요. 오행은 겉에 보이는 글자 수이며 강약이나 길흉 점수가 아니에요.</p>
            <p>음양력 변환 및 절기 계산: <a href="https://github.com/urstory/manseryeok-js" target="_blank" rel="noopener noreferrer">한국 만세력 라이브러리</a>. 기본 풀이와 대화 예시는 짐툴에서 구성했어요.</p>
          </details>
        </aside>
        <Link className={css.alt} href="/love-test">운동하는 사람 연애 성향 테스트 <span>무료 →</span></Link>
      </div>
    </main>
  );
}
