import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import LandingPage from "../../app/landing/page";
import { MatchRecap } from "../../components/events/MatchRecap";
import PrivacyPage from "../../app/privacy/page";
import Signup from "../../app/signup/page";
import TermsPage from "../../app/terms/page";

// Render the actual public pages without a production connection.
function renderPreview() {
  const content = location.pathname === "/signup" ? <Signup /> :
    location.pathname === "/terms" ? <TermsPage /> :
    location.pathname === "/privacy" ? <PrivacyPage /> :
    location.pathname === "/login" ? <main><h1>기존 로그인 화면으로 연결</h1><p>{location.search}</p></main> :
    location.pathname === "/community/dating/cards" ? <main><h1>오픈카드 목록으로 연결</h1>
      {!location.search && <MatchRecap />}
    </main> : <LandingPage />;
  createRoot(document.getElementById("root")!).render(<StrictMode>{content}</StrictMode>);
}
renderPreview();
