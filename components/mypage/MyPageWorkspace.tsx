import type { KeyboardEvent, ReactNode } from "react";

const panelId = "mypage-active-panel";
const tabId = (key: string) => `mypage-section-${key}`;

type SectionTab<T extends string> = { key: T; label: string; secondary?: boolean };

function handleTabKeys(event: KeyboardEvent<HTMLButtonElement>, index: number, total: number) {
  let next: number;
  if (event.key === "ArrowLeft") next = (index + total - 1) % total;
  else if (event.key === "ArrowRight") next = (index + 1) % total;
  else if (event.key === "Home") next = 0;
  else if (event.key === "End") next = total - 1;
  else return;
  event.preventDefault();
  event.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
}

export function MyPageNavigation<T extends string>({ tabs, activeTab, onSelect }: {
  tabs: readonly SectionTab<T>[];
  activeTab: T;
  onSelect: (key: T) => void;
}) {
  return (
    <header className="mb-5 sm:mb-6">
      <h1 className="mb-3 text-[1.65rem] font-bold tracking-tight text-neutral-950 sm:mb-4 sm:text-[1.85rem]">마이페이지</h1>
      <div role="tablist" aria-label="마이페이지 메뉴" className="grid grid-cols-4 gap-1 rounded-2xl border border-neutral-200 bg-white p-1.5 sm:flex sm:gap-1.5">
        {tabs.map((tab, index) => {
          const active = tab.key === activeTab;
          return (
            <button key={tab.key} id={tabId(tab.key)} role="tab" type="button" aria-selected={active} aria-controls={panelId}
              tabIndex={active ? 0 : -1} onKeyDown={(event) => handleTabKeys(event, index, tabs.length)} onClick={() => onSelect(tab.key)}
              className={`min-h-11 min-w-0 rounded-xl px-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#b41748] sm:flex-1 ${tab.secondary ? "col-span-2" : ""} ${
                active ? "bg-[#fceef2] text-[#9e1944]" : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
              }`}>
              {tab.label}
            </button>
          );
        })}
      </div>
    </header>
  );
}

export function MyPagePanel({ activeTab, children }: { activeTab: string; children: ReactNode }) {
  return <div id={panelId} role="tabpanel" aria-labelledby={tabId(activeTab)} tabIndex={0}
    className="min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b41748]">{children}</div>;
}

export function MyPageShortcut({ kind, label, onClick }: { kind: "voucher" | "payment" | "support"; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-12 w-full min-w-0 items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-2 text-left text-xs font-semibold text-neutral-800 transition-colors hover:border-rose-200 hover:bg-rose-50/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b41748] sm:gap-2 sm:px-3 sm:text-sm">
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0 text-[#9e1944]">
        {kind === "voucher" ? <path d="M3 7h18v3a2 2 0 0 0 0 4v3H3v-3a2 2 0 0 0 0-4V7Zm12 1v1m0 3v.1m0 2.9v1" /> :
          kind === "payment" ? <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 10h18m-14 4h4" /></> :
          <path d="M20 11.5a7.5 7.5 0 0 1-7.5 7.5H4l1.5-3A7.5 7.5 0 1 1 20 11.5ZM9 12h5" />}
      </svg>
      <span className="min-w-0 text-[11px] leading-tight [word-break:keep-all] min-[360px]:text-xs sm:text-sm">{label}</span>
      <span className="ml-auto hidden text-sm font-medium text-neutral-400 sm:inline" aria-hidden="true">›</span>
    </button>
  );
}
