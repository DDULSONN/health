import { createRoot } from "react-dom/client";
import Home from "@/app/community/dating/cards/page";
import MobileBottomTabBar from "@/components/MobileBottomTabBar";

createRoot(document.getElementById("root")!).render(<>
  <Home />
  <MobileBottomTabBar />
</>);
