export default function InAppAuthNotice({ action, browserHref }: { action: "로그인" | "가입"; browserHref?: string }) {
  return (
    <aside aria-label="브라우저 안내" className="w-full rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
      <p className="font-semibold">{action === "로그인" ? "Google·Apple 로그인은 기본 브라우저에서 해 주세요" : "Google·Apple 가입이 안 열리면 기본 브라우저로 열어 주세요"}</p>
      <p className="mt-1 text-xs leading-5">
        앱 메뉴에서 ‘외부 브라우저로 열기’를 선택해 주세요. {action === "로그인" ? "이메일로 가입했다면 이 화면에서 로그인할 수 있어요." : "이 화면에서 이메일로 가입할 수도 있어요."}
      </p>
      {browserHref ? <a href={browserHref} className="mt-1 inline-flex min-h-11 items-center rounded-md text-xs font-semibold underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-900">Chrome에서 열기</a> : null}
    </aside>
  );
}
