import type { Metadata } from "next";
import Link from "next/link";
import css from "./saju.module.css";

export const metadata: Metadata = {
  title: "연애·결혼 사주",
  description: "내 연애의 시작부터 함께 살 때의 습관까지. 일주와 오행을 무료로 읽고 전체 풀이 예시도 살펴보세요.",
  alternates: { canonical: "/saju" },
  openGraph: { title: "나는 어떤 사람과 편안해질까?", description: "짐툴 연애·결혼 사주 · 내 일주와 오행을 무료로 살펴보세요.", url: "/saju" },
};

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <main className={css.scene} id="reading">
      <div className={css.sheet}>
        {children}
        <aside className={css.fine}>
          <p>전통 명리의 상징을 활용한 재미와 자기이해용 콘텐츠예요. 실제 성격이나 결혼 시기를 예측하지 않아요.</p>
          <details>
            <summary>계산 기준과 용어</summary>
            <p>한국 표준시(UTC+9) 기준이에요. 일주는 자정, 연주는 입춘, 월주는 절입 시각에 바뀌어요. 출생지별 경도·서머타임은 따로 보정하지 않아요.</p>
            <p>각 기둥 위의 글자는 천간, 아래는 지지예요. 태어난 날의 천간인 일간을 중심으로 다른 천간과의 오행·음양 관계를 십성으로 표시해요. 오행은 겉에 보이는 글자 수이며 강약이나 길흉 점수가 아니에요.</p>
            <p>음양력 변환 및 절기 계산: <a href="https://github.com/urstory/manseryeok-js" target="_blank" rel="noopener noreferrer">한국 만세력 라이브러리</a>. 관계에 관한 해석과 대화 예시는 짐툴에서 구성했어요.</p>
          </details>
        </aside>
        <Link className={css.alt} href="/love-test">운동하는 사람 연애 성향 테스트 <span>무료 →</span></Link>
      </div>
    </main>
  );
}
