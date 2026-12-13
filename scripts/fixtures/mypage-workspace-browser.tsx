import { createRoot } from "react-dom/client";
import MyPage from "../../app/mypage/page";
import MobileBottomTabBar from "../../components/MobileBottomTabBar";

// Only synthetic GET requests are allowed. Production auth, payments, member
// actions and analytics must never leave the preview.
const variant = new URLSearchParams(window.location.search).get("fixture") ?? "populated";
const originalFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  const method = init?.method ?? (input instanceof Request ? input.method : "GET");
  if (url.origin !== location.origin || method.toUpperCase() !== "GET")
    return Promise.reject(new Error("로컬 미리보기에서는 조회만 가능해요."));
  if (url.pathname.startsWith("/api/")) url.searchParams.set("fixture", variant);
  return originalFetch(url, init);
};

createRoot(document.getElementById("root")!).render(<>
  <aside className="bg-stone-100 px-3 py-2 text-center text-xs font-medium text-neutral-600">로컬 미리보기 · 가상 계정 · 실제 결제·저장 없음</aside>
  <MyPage />
  <MobileBottomTabBar />
</>);
