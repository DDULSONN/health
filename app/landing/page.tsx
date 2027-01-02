import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import LandingStories from "@/components/LandingStories";
import { MatchRecap } from "@/components/events/MatchRecap";
import { SocksBanner } from "@/components/events/SocksBanner";
import RunningHeart from "@/components/RunningHeart";
import SajuArt from "@/app/saju/SajuArt";
import { sajuVisible } from "@/lib/saju/visibility";
import LandingSeenMarker from "./LandingSeenMarker";
import styles from "./LandingPage.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "짐툴 소개팅",
  description: "운동하는 사람이 이상형이라면, 짐툴에서 만나보세요. 가입 전에는 오픈카드를 둘러보고, 가입 후에는 나이와 지역을 고려한 1:1 추천을 받아보세요.",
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
            <h1 id="landing-title">운동하는 사람이<br /><span>이상형이라면?
              <svg className={styles.underline} viewBox="0 0 252 14" fill="none" aria-hidden="true">
                <path d="M3 11Q98 -3 249 7Q130 4 3 13Z" fill="currentColor" />
              </svg>
            </span></h1>
            <p>운동 안 해도, 인스타 없어도 1:1로 만나요.</p>
          </div>

          <div className={styles.heroArtwork} aria-hidden="true">
            <Image className={styles.heroPoster} src="/landing/first-lap.webp" alt="" width={1536} height={1024} sizes="(max-width: 699px) 94vw, (max-width: 1140px) 50vw, 570px" preload />
            <span className={styles.pulse}>
              <svg viewBox="0 0 68 64" fill="none">
                <path d="M32 57C21 45 5 35 5 20 5 2 24 1 33 18 43 0 65 5 62 23 60 37 42 51 32 57Z" fill="currentColor" stroke="#fffaf0" strokeWidth="5" strokeLinejoin="round"/>
                <path d="M13 21q0-8 7-8" stroke="#fffaf0" strokeWidth="3" strokeLinecap="round"/>
              </svg>
            </span>
          </div>

          <div className={styles.actions}>
            <Link className={styles.primaryCta} href="/signup">
              가입하고 프로필 만들기
              <span aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M4.5 12h14m-6-6 6 6-6 6" />
                </svg>
              </span>
            </Link>
            <span className={styles.previewLabel}>가입 전에 먼저 둘러보기</span>
            <div className={styles.browseOptions} role="group" aria-label="가입 전에 오픈카드 둘러보기">
              <Link prefetch={false} className={styles.browseLink} href="/community/dating/cards#preview-men">남자 카드 보기</Link>
              <Link prefetch={false} className={styles.browseLink} href="/community/dating/cards#preview-women">여자 카드 보기</Link>
            </div>
          </div>
        </section>

        <MatchRecap landing />
        <section className={styles.reviews} aria-label="짐툴 이용자 후기">
          <LandingStories />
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
          <Link href="/love-test/friends" prefetch={false}>
            <span>
              <small>친구가 보는 내 연애 스타일</small>
              <strong>나, 연애하면 어떨 것 같아?</strong>
              <b>친구에게 물어보기 <span aria-hidden="true">→</span></b>
            </span>
            <Image className={styles.heart} src="/mascot/jimnyang-guide-v2.webp" alt="" width={110} height={120} />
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
            <h2 id="start-flow-title">내 사진은 언제 공개되나요?</h2>
            <p>가입만으로는 사진이 공개되지 않아요. 1:1 프로필만 등록하고 오픈카드에는 올리지 않아도 돼요.</p>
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
                <p>나이와 지역을 고려한 1:1 추천에서 마음에 드는 사람에게 매칭을 요청해요. 서로 수락한 뒤 한 분이 비용을 부담하면 연락처를 교환할 수 있어요.</p>
                <Link className={styles.matchLink} href="/signup?target=one_on_one" prefetch={false}>1:1만 시작하기 <span aria-hidden="true">→</span></Link>
              </div>
            </article>
          </div>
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
