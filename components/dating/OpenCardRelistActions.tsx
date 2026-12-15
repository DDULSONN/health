"use client";

import { useRef, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";
import { useHomePassEligibility } from "@/lib/use-home-pass-eligibility";

type Checkout = {
  ok?: boolean; productType?: string; amount?: number; checkoutUrl?: string;
  message?: string; error?: string;
};

export default function OpenCardRelistActions({ cardId, offerPaid, reactivating, reactivate }: {
  cardId: string;
  offerPaid: boolean;
  reactivating: boolean;
  reactivate: (cardId: string) => Promise<void>;
}) {
  const member = useHomePassEligibility(offerPaid);
  const canReopen = member?.pass === null && member.ownCard === null;
  const busy = useRef(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");

  async function queue() {
    if (busy.current || reactivating) return;
    busy.current = true;
    setError("");
    try {
      await reactivate(cardId);
    } catch {
      setError("등록 상태를 확인하지 못했어요. 내 오픈카드를 다시 확인해 주세요.");
    } finally {
      busy.current = false;
    }
  }

  async function reopen() {
    if (!canReopen || busy.current || reactivating || !confirm("5,000원으로 이 카드를 대기 없이 24시간 공개할까요?")) return;
    busy.current = true;
    setPaying(true);
    setError("");
    try {
      const { response, body } = await fetchClientJson<Checkout>("/api/payments/toss/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productType: "paid_card", openCardId: cardId }),
      }, 15000);
      if (!response.ok || !body?.ok) {
        setError(body?.message || body?.error || "결제창을 열지 못했어요. 카드 상태를 다시 확인해 주세요.");
      } else {
        const url = new URL(body.checkoutUrl ?? "");
        if (body.productType !== "paid_card" || body.amount !== 5000 || url.protocol !== "https:" ||
            url.port || url.username || url.password || !/(^|\.)tosspayments\.com$/.test(url.hostname)) {
          throw new Error("INVALID_CHECKOUT");
        }
        window.location.assign(url.href);
        return; // Keep both actions locked until navigation or a Back restore.
      }
    } catch {
      setError("결제 정보를 확인하지 못했어요. 결제 내역을 먼저 확인해 주세요.");
    }
    busy.current = false;
    setPaying(false);
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <button type="button" disabled={reactivating || paying} onClick={() => void queue()}
        className="min-h-11 flex-auto rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-800 hover:bg-neutral-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2">
        {reactivating ? "등록 중..." : "무료 대기 등록"}
      </button>
      {canReopen ? (
        <button type="button" disabled={reactivating || paying} onClick={() => void reopen()}
          className="min-h-11 flex-auto rounded-lg bg-neutral-950 px-3 text-xs font-semibold text-white hover:bg-neutral-800 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2">
          {paying ? "결제 준비 중..." : "지금 24시간 공개 · 5,000원"}
        </button>
      ) : null}
      {error ? <p role="alert" className="basis-full break-keep text-xs leading-5 text-rose-700">{error}</p> : null}
    </div>
  );
}
