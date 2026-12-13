import Link from "next/link";
import CompactPaidOffer from "@/components/dating/CompactPaidOffer";

export default function InstantOpenCardHint() {
  return (
    <div className="mt-3">
      <CompactPaidOffer title="기다리지 않고 공개하려면" description="기존 대기 순번은 그대로 두고, 내 카드 한 장을 별도로 공개해요." itemId="paid_card" amount={10000} placement="open_card_waiting">
        <Link href="/dating/paid?apply=1&source=open_card" className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-neutral-300 px-3 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900">
          대기 없이 등록 · 10,000원
        </Link>
      </CompactPaidOffer>
    </div>
  );
}
