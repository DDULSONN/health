import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import LandingStories from "@/components/LandingStories";
import { SocksBanner } from "@/components/events/SocksBanner";
import RunningHeart from "@/components/RunningHeart";
import SajuArt from "@/app/saju/SajuArt";
import { sajuVisible } from "@/lib/saju/visibility";
import LandingSeenMarker from "./LandingSeenMarker";
import styles from "./LandingPage.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "짐툴 소개팅",
  description: "운동 좋아하는 사람들의 소개팅. 오픈카드를 둘러보거나 1:1 매칭에서 마음에 드는 사람에게 직접 요청해 보세요.",
};

const startSteps = ["가입", "번호 인증", "프로필 작성"];

export default function LandingPage() {
  return (
    <main className={`${styles.page} landing-page-active`}>
      <LandingSeenMarker />
      <header className={styles.header}>
        <div className={styles.container}>
          <div className={styles.brand}>
            <Image className={styles.brandIcon} src="/icon-96x96.png" alt="" width={96} height={96} />
            <span>짐툴</span>
          </div>
          <Link className={styles.login} href="/login?tab=password&amp;next=%2Fcommunity%2Fdating%2Fcards">로그인</Link>
        </div>
      </header>

      <div className={styles.container}>
        <section className={styles.hero} aria-labelledby="landing-title">
          <div className={styles.heroCopy}>
            <h1 id="landing-title">운동 좋아하는 사람,<br /><span>짐툴에서 만나봐요.</span></h1>
            <p>오픈카드를 둘러보거나, 1:1 추천에서 마음에 드는 사람에게 매칭을 요청해 보세요.</p>
            <div className={styles.actions}>
              <Link className={styles.primaryCta} href="/signup">
                가입하고 프로필 만들기
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4.5 12h14m-6-6 6 6-6 6" />
                </svg>
              </Link>
              <Link className={styles.browseLink} href="/community/dating/cards">먼저 둘러보기</Link>
            </div>
          </div>

          <div className={styles.heroArtwork} aria-hidden="true">
            <Image className={styles.heroPoster} src="/landing/jimtool-store-hero.webp" alt="" width={1200} height={2601} sizes="(max-width: 699px) 250px, 360px" preload />
          </div>
        </section>

        {process.env.NEXT_PUBLIC_YEAR_END_SOCKS_ENABLED === "1" && <SocksBanner />}
        <nav className={styles.explore} aria-label={sajuVisible ? "연애 성향 테스트와 사주" : "연애 성향 테스트"}>
          <Link href="/love-test" prefetch={false}>
            <span>
              <small>연애 성향 테스트 · 12문항</small>
              <strong>운동은 각자, 연애는 같이?</strong>
              <b>내 유형 알아보기 <span aria-hidden="true">→</span></b>
            </span>
            <RunningHeart className={styles.heart} />
          </Link>
          {sajuVisible ? <Link href="/saju" prefetch={false}>
            <span>
              <small>연애·결혼 사주</small>
              <strong>나는 누구와 오래갈까?</strong>
              <b>1회 1,000원 <span aria-hidden="true">→</span></b>
            </span>
            <SajuArt />
          </Link> : null}
        </nav>

        <section className={styles.startFlow} aria-labelledby="start-flow-title">
          <div className={styles.sectionCopy}>
            <h2 id="start-flow-title">시작은 프로필부터</h2>
            <p>공통 정보는 한 번만 적고, 이용할 서비스를 골라 등록해요.</p>
          </div>
          <ol className={styles.steps} role="list">
            {startSteps.map((label, index) => (
              <li key={label}><span aria-hidden="true">{index + 1}</span><strong>{label}</strong></li>
            ))}
          </ol>
        </section>

        <section className={styles.features} aria-labelledby="landing-features-title">
          <h2 id="landing-features-title">어떤 방식이 편하세요?</h2>
          <div className={styles.featureGrid}>
            <article className={styles.feature}>
              <div className={styles.openIcon} aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3" y="5" width="18" height="14" rx="3" /><circle cx="8.5" cy="10" r="1.5" /><path d="M6.5 15h4m3-5h4m-4 4h4" />
                </svg>
              </div>
              <div>
                <h3>오픈카드</h3>
                <p>공개된 카드를 보고 마음에 드는 사람에게 지원해요. 내 카드를 올리고 지원을 받을 수도 있어요.</p>
              </div>
            </article>
            <article className={styles.feature}>
              <div className={styles.matchIcon} aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 20s-8-4.5-8-10a4.5 4.5 0 0 1 8-2.8 4.5 4.5 0 0 1 8 2.8c0 5.5-8 10-8 10Z" />
                </svg>
              </div>
              <div>
                <h3>1:1 매칭</h3>
                <p>희망 나이와 지역을 바탕으로 추천받고, 마음에 드는 사람에게 먼저 매칭을 요청해요.</p>
              </div>
            </article>
          </div>
        </section>

        <section className={styles.reviews} aria-label="짐툴 이용자 후기">
          <LandingStories />
        </section>

        <footer className={styles.footer}>
          <span>짐툴</span>
          <nav aria-label="서비스 정책">
            <Link href="/terms">이용약관</Link>
            <Link href="/privacy">개인정보처리방침</Link>
          </nav>
        </footer>
      </div>
    </main>
  );
}
