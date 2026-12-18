"use client";
import { PRIVATE_CHAT_UPDATED } from "@/lib/private-chat-inbox-client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { OPEN_CARDS_HOME_HREF, ONE_ON_ONE_HOME_HREF, isDatingHomePath, isOneOnOneDestination } from "@/lib/dating-navigation";
import { useOneOnOneInboxCount } from "@/lib/use-one-on-one-inbox-badge";

type TabItem = {
  href: string;
  label: string;
  icon: ReactNode;
};

type ChatBadgeState = {
  unreadCount: number;
  availableCount: number;
};

const TOOL_PATHS = ["/tools", "/flirting-generator", "/lifts", "/1rm", "/certify"];
const CHAT_BADGE_CACHE_TTL_MS = 2 * 60_000;
let chatBadgeCache: { value: ChatBadgeState; expiresAt: number } | null = null;

const TABS: TabItem[] = [
  {
    href: OPEN_CARDS_HOME_HREF,
    label: "홈",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-5 w-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5Z" />
      </svg>
    ),
  },
  {
    href: "/chat",
    label: "채팅",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-5 w-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M7 10h10M7 14h6M6 20l-2 1V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H8l-2 2Z" />
      </svg>
    ),
  },
  {
    href: ONE_ON_ONE_HOME_HREF,
    label: "1:1",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-5 w-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20a5 5 0 0 1 10 0M11 20a5 5 0 0 1 10 0" />
      </svg>
    ),
  },
  {
    href: "/tools",
    label: "도구",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-5 w-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M4 4h7v7H4V4Zm9 0h7v7h-7V4ZM4 13h7v7H4v-7Zm9 0h7v7h-7v-7Z" />
      </svg>
    ),
  },
  {
    href: "/mypage",
    label: "마이",
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" className="h-5 w-5">
        <path strokeLinecap="round" strokeLinejoin="round" d="M20 21v-1.5A4.5 4.5 0 0 0 15.5 15h-7A4.5 4.5 0 0 0 4 19.5V21M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z" />
      </svg>
    ),
  },
];

function isActive(pathname: string, href: string, selectedTab: string | null) {
  const oneOnOne = isOneOnOneDestination(pathname, selectedTab);
  if (href === ONE_ON_ONE_HOME_HREF) return oneOnOne;
  if (href === OPEN_CARDS_HOME_HREF) {
    return !oneOnOne && (pathname === "/community/dating/cards" || pathname.startsWith("/community/dating/cards/"));
  }
  if (href === "/tools") {
    return TOOL_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function MobileBottomTabBar() {
  return <Suspense fallback={null}><MobileBottomTabBarContent /></Suspense>;
}

function MobileBottomTabBarContent() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const incoming = useOneOnOneInboxCount();
  const [chatBadge, setChatBadge] = useState<ChatBadgeState>({ unreadCount: 0, availableCount: 0 });

  const loadChatBadge = useCallback(async (options?: { force?: boolean }) => {
    if (!options?.force && chatBadgeCache && chatBadgeCache.expiresAt > Date.now()) {
      setChatBadge(chatBadgeCache.value);
      return;
    }

    try {
      const res = await fetch("/api/dating/chat/badge", { cache: "no-store" });

      if (res.status === 401) {
        const empty = { unreadCount: 0, availableCount: 0 };
        chatBadgeCache = { value: empty, expiresAt: Date.now() + CHAT_BADGE_CACHE_TTL_MS };
        setChatBadge(empty);
        return;
      }

      if (!res.ok) {
        throw new Error("chat badge load failed");
      }

      const body = (await res.json().catch(() => ({}))) as {
        unreadCount?: number;
        availableCount?: number;
      };

      const unreadCount = Math.max(0, Number(body.unreadCount ?? 0));
      const availableCount = Math.max(0, Number(body.availableCount ?? 0));
      const nextBadge = { unreadCount, availableCount };

      chatBadgeCache = { value: nextBadge, expiresAt: Date.now() + CHAT_BADGE_CACHE_TTL_MS };
      setChatBadge(nextBadge);
    } catch {
      // A transient load failure must not pretend all messages were read.
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadChatBadge();
    }, 0);

    return () => window.clearTimeout(timer);
  }, [loadChatBadge, pathname]);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      void loadChatBadge();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const onChatUpdated = () => { void loadChatBadge({ force: true }); };
    const timer = window.setInterval(onFocus, 60000);
    window.addEventListener(PRIVATE_CHAT_UPDATED, onChatUpdated);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(PRIVATE_CHAT_UPDATED, onChatUpdated);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [loadChatBadge]);

  if (pathname === "/" || pathname.startsWith("/landing")) return null;

  return (
    <nav className="fixed inset-x-0 bottom-0 z-50 border-t border-black/5 bg-white/95 shadow-[0_-10px_30px_rgba(15,23,42,0.06)] backdrop-blur-md md:hidden">
      <div className="grid h-[76px] grid-cols-5 px-2 pb-[max(10px,env(safe-area-inset-bottom))] pt-1.5">
        {TABS.map((tab) => {
          const active = isActive(pathname, tab.href, searchParams.get("tab"));
          const chatBadgeCount = tab.href === "/chat" ? chatBadge.unreadCount + chatBadge.availableCount : 0;
          const inbox = tab.href === ONE_ON_ONE_HOME_HREF && isDatingHomePath(pathname) ? incoming : 0;
          return (
            <Link
              key={tab.href}
              href={inbox ? `${ONE_ON_ONE_HOME_HREF}&focus=incoming#one-on-one-incoming` : tab.href}
              aria-current={active ? "page" : undefined}
              prefetch={inbox ? false : undefined}
              aria-label={inbox ? (inbox === "dot" ? "1:1, 받은 요청 있음" : `1:1, 받은 요청 ${inbox}건`) : undefined}
              onClick={inbox && active && searchParams.get("focus") === "incoming" && !searchParams.has("matchId") ? event => {
                if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                const section = document.getElementById("one-on-one-incoming");
                if (!section) return;
                event.preventDefault();
                section.querySelector<HTMLButtonElement>(':scope > section > button[aria-expanded="false"]')?.click();
                section.scrollIntoView({ block: "start" });
                section.focus({ preventScroll: true });
              } : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 rounded-2xl text-[11px] font-semibold transition ${
                active ? "text-rose-600" : "text-neutral-400 hover:text-neutral-700"
              }`}
            >
              {active ? <span className="absolute inset-x-4 top-0 h-1 rounded-full bg-rose-500" aria-hidden /> : null}
              <span
                className={`inline-flex h-9 w-9 items-center justify-center rounded-2xl transition ${
                  active ? "bg-rose-50 text-rose-600" : "bg-transparent"
                }`}
              >
                {chatBadgeCount > 0 ? (
                  <span className="absolute right-3 top-2 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white shadow-sm">
                    {chatBadgeCount > 99 ? "99+" : chatBadgeCount}
                  </span>
                ) : null}
                {inbox ? (
                  <span aria-hidden="true" className={`absolute left-[calc(50%+6px)] top-1.5 rounded-full bg-rose-600 ring-1 ring-white ${inbox === "dot"
                    ? "h-2.5 w-2.5"
                    : "min-w-[18px] px-1 text-center text-[10px] font-bold leading-[18px] text-white"}`}>
                    {inbox === "dot" ? null : inbox > 99 ? "99+" : inbox}
                  </span>
                ) : null}
                {tab.icon}
              </span>
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
