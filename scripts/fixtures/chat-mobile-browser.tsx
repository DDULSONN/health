import { createRoot } from "react-dom/client";
import ChatPage from "../../app/chat/page";

const fixture = new URLSearchParams(location.search).get("fixture") ?? "filled";
const fetchLocally = window.fetch.bind(window);
window.fetch = (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, location.href);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (url.origin !== location.origin || (method !== "GET" && !(method === "POST" && url.pathname === "/api/dating/chat/read"))) {
    return Promise.reject(new Error("가상 채팅은 운영 요청이나 실제 변경을 하지 않아요."));
  }
  url.searchParams.set("fixture", fixture);
  return fetchLocally(url, init);
};
createRoot(document.getElementById("root")!).render(<>
  <aside className="bg-stone-100 px-3 py-2 text-center text-xs text-neutral-700">로컬 미리보기 · 가상 대화 · 실제 전송 없음</aside>
  <ChatPage />
</>);
