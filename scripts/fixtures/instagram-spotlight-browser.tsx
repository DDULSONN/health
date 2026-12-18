import { createRoot } from "react-dom/client";
import AdminInstagramSpotlightPanel from "@/components/admin/AdminInstagramSpotlightPanel";
import InstagramSpotlightCard from "@/components/dating/InstagramSpotlightCard";
import InstagramSpotlightFeed from "@/components/dating/InstagramSpotlightFeed";
import RomanceHint from "@/components/dating/RomanceHint";

const fixtureEpoch = Date.parse("2026-12-05T00:00:00Z");
const deadline = (seconds: number) => new Date(fixtureEpoch + seconds * 1000).toISOString();
const rows = [
  { id: "before", label: "일반 첫 카드", expires_at: null },
  { id: "rejoins", label: "일반으로 돌아가는 카드", expires_at: deadline(90), instagram_spotlight_until: deadline(20) },
  { id: "after", label: "일반 다음 카드", expires_at: null },
  { id: "card-expires-first", label: "카드 기간 먼저 종료", expires_at: deadline(30), instagram_spotlight_until: deadline(90) },
  { id: "stale", label: "캐시에서 이미 만료된 카드", expires_at: deadline(-1), instagram_spotlight_until: deadline(25) },
  { id: "pin-only", label: "고정에서만 나온 카드", expires_at: deadline(90), instagram_spotlight_until: deadline(25), instagram_spotlight_only: true },
];

function FeedFixture({ onlyPinned }: { onlyPinned: boolean }) {
  return <InstagramSpotlightFeed
    inlineHint={<RomanceHint kind={onlyPinned ? "saju" : "quiz"} />}
    items={onlyPinned ? [rows[5]] : rows}
    paidCards={onlyPinned ? null : <article className="mb-3 rounded-xl border border-neutral-200 p-3">대기 없이 등록 카드</article>}
    emptyNotice={<p>표시할 카드가 없어요.</p>}
    pagination={<button type="button" className="mt-4 min-h-12">더보기</button>}
    renderCard={(card) => <article key={card.id} data-card-id={card.id} className="min-w-0 rounded-xl border border-neutral-200 bg-white p-3 text-sm">
      <h4 className="break-keep font-semibold">{card.label}</h4>
      <a className="mt-2 block" href={`/community/dating/cards/${card.id}`}>상세보기</a>
      <a className="mt-1 block" href={`/community/dating/cards/${card.id}/apply`}>지원하기</a>
    </article>}
  />;
}

createRoot(document.getElementById("root")!).render(
  <main className="mx-auto max-w-5xl px-3 py-4">
    <header className="mb-3 text-lg font-semibold">오픈카드 · 가상 회원</header>
    {window.location.pathname === "/admin" ? <AdminInstagramSpotlightPanel /> : window.location.pathname.startsWith("/feed") ? <FeedFixture onlyPinned={window.location.pathname === "/feed/empty"} /> : <>
      <InstagramSpotlightCard />
      <article className="rounded-xl border border-neutral-200 bg-white px-3 py-4">가상 오픈카드 목록</article>
    </>}
  </main>,
);
