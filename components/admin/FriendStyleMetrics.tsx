"use client";

import { useEffect, useState } from "react";

const labels = {
  visitors: "공유 방문 브라우저", fresh: "신규 브라우저 추정", signups: "실제 신규 가입",
  profiles: "프로필 등록", firstRequests: "첫 1:1 요청",
  start: "테스트 시작", create: "테스트 완료", link: "초대 링크 생성",
  share_kakao: "카톡 클릭", share_mobile: "모바일 공유 클릭", share_copy: "복사 클릭",
  share_story: "스토리 저장 클릭", visit: "초대 페이지 유입", friend_start: "친구 응답 시작", vote: "친구 응답 완료",
};

export default function FriendStyleMetrics({ days, version }: { days: number; version: number }) {
  const [stats, setStats] = useState<Record<string, number> | null>();
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/friend-style?days=" + days, { cache: "no-store", signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setStats(data); })
      .catch(() => { if (!controller.signal.aborted) setStats(null); });
    return () => controller.abort();
  }, [days, version]);
  return <section className="mt-5 border-t pt-4">
    <h4 className="font-bold">친구가 보는 내 연애 스타일 · 최근 {days}일</h4>
    {!stats ? <p role="status">{stats === null ? "친구 테스트 집계를 불러오지 못했어요." : "조회 중…"}</p> : <>
      <dl className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {Object.entries(labels).map(([key, label], i) => <div key={key}
          className={"rounded-xl p-3 " + (i < 5 ? "bg-rose-50 text-rose-950" : "bg-neutral-50 text-neutral-800")}>
          <dt className="text-xs">{label}</dt><dd className="text-lg font-bold">{(stats[key] ?? 0).toLocaleString("ko-KR")}</dd>
        </div>)}
      </dl>
      <p className="text-xs leading-relaxed text-neutral-600">첫 줄 다섯 지표는 기간 중 처음 초대로 유입된 브라우저와 그중 30일 안에 같은 브라우저에서 가입이 확인된 계정 기준이에요. 신규 여부는 기존 방문 쿠키로 추정해요. 프로필은 현재 오픈카드 또는 1:1 등록, 요청은 보낸 기록이 있는 가입자 수예요. 나머지는 기간 내 발생 횟수이며 공유 클릭은 발송 성공과 달라요.</p>
    </>}
  </section>;
}
