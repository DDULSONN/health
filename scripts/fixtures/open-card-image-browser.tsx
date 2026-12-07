import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import Home from "../../app/community/dating/cards/page";
import PaidDetail from "../../app/dating/paid/[id]/page";
import PaidApply from "../../app/dating/paid/[id]/apply/page";

// Exercise the real cover, detail and application UI without any live accounts.
const Page = location.pathname.endsWith("/apply") ? PaidApply :
  location.pathname.startsWith("/dating/paid/") ? PaidDetail : Home;
createRoot(document.getElementById("root")!).render(<StrictMode><Page /></StrictMode>);
