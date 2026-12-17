"use client";

import Link from "next/link";
import LovePassIcon from "@/components/dating/LovePassIcon";
import { useEffect, useState } from "react";
import { fetchClientJson } from "@/lib/client-json-request";

export default function LovePassLink({ placement = "inline" }: { placement?: "inline" | "open-card-home" }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void fetchClientJson<{ saleAvailable: boolean }>("/api/dating/love-pass?availability=1", { cache: "no-store", signal: controller.signal })
      .then(({ response, body }) => { if (!controller.signal.aborted && response.ok && body?.saleAvailable === true) setAvailable(true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!available) return null;
  return (
    <Link href="/dating/love-pass" prefetch={false}
      className="inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-xs font-medium text-neutral-700 underline-offset-4 hover:bg-neutral-50 hover:text-neutral-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-neutral-900">
      <LovePassIcon size={20} />
      {placement === "open-card-home" ? "대기 카드 먼저 보기" : "패스 혜택 보기"} <span aria-hidden="true">›</span>
    </Link>
  );
}
