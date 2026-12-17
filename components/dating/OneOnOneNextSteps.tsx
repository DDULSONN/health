"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { canOfferOneOnOneContact, oneOnOneMatchHref, oneOnOneNextStep } from "@/lib/dating-1on1-match-navigation";
import OneOnOneContactList from "@/components/dating/OneOnOneContactList";
import {
  canFeatureOneOnOneExchange, contactPresentation, hasOneOnOneDecliningReply,
  ONE_ON_ONE_NEXT_STEPS_PREVIEW_COUNT, type ContactPresentationMatch,
} from "@/lib/dating-1on1-contact-presentation";

type Match = ContactPresentationMatch & {
  counterparty_card?: { name?: string | null; display_nickname?: string | null; nickname?: string | null; photo_signed_urls?: string[] } | null;
};

function CounterpartyPhoto({ src }: { src?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return src && src !== failedSrc ? (
    // Participant API returns the existing protected image proxy, never a public original.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="" width={40} height={48} loading="lazy" onError={() => setFailedSrc(src)} className="h-12 w-10 shrink-0 rounded-lg bg-neutral-100 object-cover" />
  ) : <span aria-hidden="true" className="flex h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-neutral-100 text-xs text-neutral-400">1:1</span>;
}

export default function OneOnOneNextSteps<T extends Match>({ matches, renderContact, homePreview = false, focusedMatchId, presentationNow }: {
  matches: readonly T[];
  renderContact?: (match: T) => ReactNode;
  homePreview?: boolean;
  focusedMatchId?: string;
  presentationNow?: number;
}) {
  const items = matches.filter((match) => match.counterparty_card && oneOnOneNextStep(match));
  if (!items.length) return null;
  const readyCount = items.filter(canFeatureOneOnOneExchange).length;
  return <section aria-label="이어서 진행할 1:1 매칭" className="mb-3 rounded-xl border border-rose-200 bg-white px-3 py-2">
    <p className="py-1 text-sm font-semibold text-neutral-800">{readyCount ? "연락처 교환 대기" : "이어서 진행하기"} <span className="text-[#f0003d]">{readyCount || items.length}건</span></p>
    <OneOnOneContactList matches={items} initialVisibleCount={ONE_ON_ONE_NEXT_STEPS_PREVIEW_COUNT} listClassName="divide-y divide-neutral-100"
      presentationNow={presentationNow} feature={homePreview && renderContact && !focusedMatchId ? canFeatureOneOnOneExchange : undefined}
      renderMatch={(match, isFeatured) => {
        // Keep one actionable offer visible on home. A focused match already
        // owns its full form, including any reply and the existing privacy choice.
        const { received } = contactPresentation(match);
        const offer = canFeatureOneOnOneExchange(match) && (!homePreview || isFeatured) ? renderContact?.(match) : null;
        let linkLabel = oneOnOneNextStep(match);
        if (offer) linkLabel = "프로필 보기";
        else if (canOfferOneOnOneContact(match)) {
          if (hasOneOnOneDecliningReply(match)) {
            linkLabel = match.contact_nudge?.available && match.contact_nudge.replies_available ? "답장 확인" : "프로필 보기";
          } else if (homePreview) linkLabel = "교환 안내 보기";
        }
        return <article key={match.id} className="min-w-0 py-2">
          <Link href={oneOnOneMatchHref(match.id)} className="flex min-h-[48px] items-center gap-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700">
            <CounterpartyPhoto src={match.counterparty_card?.photo_signed_urls?.[0]} />
            <span className="min-w-0 flex-1 break-words font-medium text-neutral-900">
              <span className="block">{match.counterparty_card?.name || match.counterparty_card?.display_nickname || match.counterparty_card?.nickname || "1:1 상대"}</span>
              {received ? <span className="mt-0.5 inline-block rounded-md bg-rose-50 px-1.5 py-0.5 text-[11px] font-semibold text-rose-700">
                {received === "reply" ? "받은 답장" : "받은 인사"}
              </span> : null}
            </span>
            <span className={offer ? "shrink-0 text-xs font-medium text-neutral-600" : "shrink-0 text-xs font-semibold text-rose-700"}>{linkLabel} ›</span>
          </Link>
          {offer}
        </article>;
      }} />
  </section>;
}
