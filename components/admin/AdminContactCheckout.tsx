import type { ContactCheckoutDays } from "@/lib/admin-contact-checkout";

const metrics = [
  ["orders", "주문 생성"], ["redirected", "결제창 이동 시도"], ["left", "사이트에서 나감"],
  ["returned", "인증 후 복귀"], ["canceled", "취소 화면 복귀"], ["error", "오류 화면 복귀"],
  ["missingReturn", "30분 이상 복귀 기록 없음"], ["paid", "결제 완료"],
] as const;

export default function AdminContactCheckout({ days }: { days: ContactCheckoutDays }) {
  if (days.length !== 2) return null;
  return (
    <details className="rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-900">
      <summary className="cursor-pointer py-1 font-semibold">
        1:1 연락처 교환
        <span className="ml-2 inline-block text-xs font-medium text-neutral-600">
          오늘 주문한 {days[0].pairs}쌍 중 {days[0].paidPairs}쌍 결제
        </span>
      </summary>
      <table className="mt-3 w-full table-fixed text-right text-xs leading-5 tabular-nums">
        <caption className="sr-only">오늘과 어제 1:1 연락처 교환 결제 진행 비교</caption>
        <thead className="text-neutral-500">
          <tr>
            <th scope="col" className="w-1/2 py-2 text-left font-medium">주문일 기준</th>
            {days.map((d, i) => <th key={d.date} scope="col">{i ? "어제" : "오늘"} <span className="inline-block">{d.date.slice(5).replace("-", "/")}</span></th>)}
          </tr>
        </thead>
        <tbody>
          <tr className="border-t border-neutral-200 bg-neutral-50">
            <th scope="row" className="py-2 text-left">결제 / 주문한 쌍</th>
            {days.map(d => <td key={d.date} className="font-semibold">{d.paidPairs} / {d.pairs}</td>)}
          </tr>
          {metrics.map(([key, label]) => (
            <tr key={key} className="border-t border-neutral-100">
              <th scope="row" className="py-1.5 text-left font-normal">{label}</th>
              {days.map(d => <td key={d.date}>{d[key] ?? "—"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs leading-5 text-neutral-500">
        첫 줄은 같은 매칭을 한 번만, 나머지는 주문별로 집계해요. 이동·복귀는 브라우저 기록이라 누락될 수 있어요. 복귀 기록이 없다고 결제가 실패한 건 아니에요.
      </p>
      {days.some(d => d.orders && d.missingReturn === null) ? (
        <p className="mt-1 text-xs text-amber-800">— 표시된 단계는 기록을 불러오지 못했어요.</p>
      ) : null}
    </details>
  );
}
